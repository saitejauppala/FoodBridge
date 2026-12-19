import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { S } from "./api";
import { createSessionManager } from "./session";
const mocked = vi.hoisted(() => ({ restore: vi.fn(), logout: vi.fn(), accept: undefined as undefined | ((s: unknown) => void) }));
vi.mock("./api", () => ({
  client: (_get: unknown, accept: (s: unknown) => void) => {
    mocked.accept = accept;
    return { restore: mocked.restore, logoutSession: mocked.logout };
  },
  problem: (e: unknown) => e,
}));
const value = { accessToken: "in-memory", expiresAt: "2030-01-01T00:00:00Z", account: { id: 1, name: "Test", email: "test@example.test", role: "REVIEWER" } } satisfies S["Session"];
beforeEach(() => {
  const storage = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (k: string) => storage.get(k), setItem: (k: string,v: string) => storage.set(k,v), removeItem: (k: string) => storage.delete(k) });
  vi.stubGlobal("navigator", {}); vi.stubGlobal("window", new EventTarget()); vi.stubGlobal("BroadcastChannel", undefined);
  mocked.restore.mockReset(); mocked.logout.mockReset();
});
afterEach(() => vi.unstubAllGlobals());
it("deduplicates initialization and retains the session during a temporary outage", async () => {
  let release: (() => void) | undefined;
  mocked.restore.mockImplementation(() => new Promise<void>(r => { release = () => { mocked.accept?.(value); r(); }; }));
  const manager = createSessionManager();
  const a = manager.restore(), b = manager.restore();
  expect(a).toBe(b); expect(manager.getSnapshot().state).toBe("INITIALIZING");
  release?.(); await a;
  expect(manager.getSnapshot().state).toBe("AUTHENTICATED");
  mocked.restore.mockRejectedValue({ status: 503 }); await manager.restore();
  expect(manager.getSnapshot().state).toBe("TEMPORARILY_UNAVAILABLE");
  expect(manager.getSnapshot().session).toEqual(value);
  manager.dispose();
});
it("persists failed logout intent across reload until server revocation succeeds", async () => {
  mocked.logout.mockRejectedValue(new Error("Offline"));
  const first = createSessionManager(); first.start(value); first.logout();
  await vi.waitFor(() => expect(mocked.logout).toHaveBeenCalledOnce());
  expect(first.getSnapshot().session).toBeUndefined(); first.dispose();
  const reopened = createSessionManager();
  await reopened.restore(); expect(mocked.restore).not.toHaveBeenCalled();
  expect(reopened.getSnapshot().signingOut).toBe(true);
  mocked.logout.mockResolvedValue(undefined); await reopened.restore();
  expect(reopened.getSnapshot().state).toBe("UNAUTHENTICATED"); reopened.dispose();
});
