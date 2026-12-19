import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import axios, { AxiosError, AxiosHeaders, type AxiosResponse, type InternalAxiosRequestConfig } from "axios";
import { client, type S } from "./api";

const account: S["Account"] = { id: 1, name: "Reviewer", email: "reviewer@example.test", role: "REVIEWER" };
const session = (token: string): S["Session"] => ({ account, accessToken: token, expiresAt: "2030-01-01T00:00:00Z" });
const original = axios.defaults.adapter;
const response = (c: InternalAxiosRequestConfig, data: unknown, status = 200): AxiosResponse => ({ data, status, statusText: "", headers: new AxiosHeaders(), config: c });
const fail = (c: InternalAxiosRequestConfig, status: number) => Promise.reject(new AxiosError("Failure", "ERR_BAD_RESPONSE", c, undefined, response(c, {}, status)));
beforeEach(() => { vi.stubGlobal("location", { origin: "http://localhost:5173" }); vi.stubGlobal("navigator", {}); });
afterEach(() => { axios.defaults.adapter = original; vi.unstubAllGlobals(); });

describe("controlled renewal", () => {
  it("deduplicates simultaneous 401s and retries each rejected request once", async () => {
    let current = session("old"), refreshes = 0, transactions = 0;
    axios.defaults.adapter = async c => {
      if (c.url === "/auth/refresh") { refreshes++; await new Promise(r => setTimeout(r, 10)); return response(c, session("new")); }
      if (c.headers.get("Authorization") === "Bearer old") return fail(c, 401);
      transactions++; return response(c, account);
    };
    const api = client(() => current, s => { current = s; }, vi.fn(), () => new AbortController().signal, vi.fn());
    // The lifecycle uses one signal for the entire authentication generation.
    const signal = new AbortController().signal;
    const stable = client(() => current, s => { current = s; }, vi.fn(), () => signal, vi.fn());
    expect(api).toBeDefined();
    await Promise.all([stable.me(), stable.me(), stable.me()]);
    expect(refreshes).toBe(1); expect(transactions).toBe(3);
  });
  it("retains authentication on renewal outage and never retries an uncertain write", async () => {
    const expire = vi.fn(), unavailable = vi.fn();
    let writes = 0;
    axios.defaults.adapter = c => {
      if (c.url === "/auth/refresh") return fail(c, 503);
      if (c.url === "/me") return fail(c, 401);
      writes++; return fail(c, 503);
    };
    const signal = new AbortController().signal;
    const api = client(() => session("old"), vi.fn(), expire, () => signal, unavailable);
    await expect(api.me()).rejects.toMatchObject({ status: 503 });
    expect(expire).not.toHaveBeenCalled(); expect(unavailable).toHaveBeenCalledOnce();
    await expect(api.decide(1, { version: 0, decision: "APPROVED" })).rejects.toMatchObject({ status: 503 });
    expect(writes).toBe(1);
  });
  it("does not accept a stale refresh response after logout", async () => {
    const controller = new AbortController(), accept = vi.fn();
    let release: (() => void) | undefined;
    axios.defaults.adapter = async c => { await new Promise<void>(r => { release = r; }); return response(c, session("stale")); };
    const api = client(() => undefined, accept, vi.fn(), () => controller.signal, vi.fn());
    const request = api.restore();
    await vi.waitFor(() => expect(release).toBeDefined());
    controller.abort(); release?.();
    await expect(request).rejects.toBeDefined(); expect(accept).not.toHaveBeenCalled();
  });
  it("stops after one refresh if the retried request is still unauthorized", async () => {
    let current = session("old"), renewals = 0;
    const expire = vi.fn(), signal = new AbortController().signal;
    axios.defaults.adapter = c => c.url === "/auth/refresh"
      ? (renewals++, Promise.resolve(response(c, session("new")))) : fail(c, 401);
    const api = client(() => current, s => { current = s; }, expire, () => signal, vi.fn());
    await expect(api.me()).rejects.toMatchObject({ status: 401 });
    expect(renewals).toBe(1); expect(expire).toHaveBeenCalled();
  });
});
