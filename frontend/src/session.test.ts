import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  SESSION_KEY,
  clearSession,
  isExpired,
  msUntilExpiry,
  parseSession,
  readStoredSession,
  safeNextPath,
  saveSession,
} from "./session";
import type { S } from "./api";

const donorAccount: S["Account"] = {
  id: 7,
  name: "Market Coordinator",
  email: "donor@example.test",
  role: "DONOR",
  organization: {
    id: 2,
    name: "Market Kitchen",
    type: "DONOR",
    area: "Central",
    decision: "APPROVED",
  },
};

function makeSession(offsetMs = 30 * 60_000): S["Session"] {
  return {
    accessToken: "header.payload.signature",
    expiresAt: new Date(Date.now() + offsetMs).toISOString(),
    account: donorAccount,
  };
}

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? (map.get(key) as string) : null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
  };
}

describe("session persistence", () => {
  beforeEach(() => {
    vi.stubGlobal("localStorage", createMemoryStorage());
  });

  it("saves and restores a valid unexpired session without extra fields", () => {
    const raw = {
      ...makeSession(),
      password: "must-never-be-persisted",
    } as S["Session"];
    saveSession(raw);

    const storedText = localStorage.getItem(SESSION_KEY);
    expect(storedText).not.toBeNull();
    expect(storedText).not.toContain("password");
    expect(storedText).not.toContain("must-never-be-persisted");

    const restored = readStoredSession();
    expect(restored.status).toBe("valid");
    if (restored.status === "valid") {
      expect(restored.session.accessToken).toBe(raw.accessToken);
      expect(restored.session.account).toEqual(donorAccount);
    }
  });

  it("clears and reports an expired session", () => {
    const expired = makeSession(-5_000);
    localStorage.setItem(SESSION_KEY, JSON.stringify(expired));

    expect(isExpired(expired)).toBe(true);
    expect(msUntilExpiry(expired)).toBe(0);
    expect(readStoredSession()).toEqual({ status: "expired" });
    expect(localStorage.getItem(SESSION_KEY)).toBeNull();
  });

  it("allows reviewer accounts without an organization", () => {
    const reviewerSession: S["Session"] = {
      accessToken: "reviewer.token.value",
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      account: {
        id: 1,
        name: "Local reviewer",
        email: "reviewer@example.test",
        role: "REVIEWER",
      },
    };
    saveSession(reviewerSession);
    expect(readStoredSession()).toEqual({
      status: "valid",
      session: reviewerSession,
    });
  });

  it.each([
    "not-json",
    "{}",
    JSON.stringify({ accessToken: "", expiresAt: new Date(Date.now() + 60_000).toISOString(), account: donorAccount }),
    JSON.stringify({ accessToken: "tok", expiresAt: "invalid-date", account: donorAccount }),
    JSON.stringify({ accessToken: "tok", expiresAt: new Date(Date.now() + 60_000).toISOString(), account: { ...donorAccount, role: "ADMIN" } }),
    JSON.stringify({ accessToken: "tok", expiresAt: new Date(Date.now() + 60_000).toISOString(), account: { ...donorAccount, id: -1 } }),
    JSON.stringify({ accessToken: "tok", expiresAt: new Date(Date.now() + 60_000).toISOString(), account: { ...donorAccount, organization: undefined } }),
  ])("clears malformed persisted payload %#", (payload) => {
    expect(parseSession(payload)).toBeNull();
    localStorage.setItem(SESSION_KEY, payload);
    expect(readStoredSession()).toEqual({ status: "empty" });
    expect(localStorage.getItem(SESSION_KEY)).toBeNull();
  });

  it("removes the session on clearSession", () => {
    saveSession(makeSession());
    clearSession();
    expect(localStorage.getItem(SESSION_KEY)).toBeNull();
    expect(readStoredSession()).toEqual({ status: "empty" });
  });

  it("handles storage failures gracefully", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
      removeItem: () => {
        throw new Error("denied");
      },
    });
    expect(() => saveSession(makeSession())).not.toThrow();
    expect(() => clearSession()).not.toThrow();
    expect(readStoredSession()).toEqual({ status: "empty" });
  });

  it("sanitizes post-login return paths", () => {
    expect(safeNextPath("/donor/templates")).toBe("/donor/templates");
    expect(safeNextPath("/pickups/42")).toBe("/pickups/42");
    expect(safeNextPath("/")).toBe("/");
    expect(safeNextPath("/login")).toBe("/");
    expect(safeNextPath("/register")).toBe("/");
    expect(safeNextPath("//evil.example/donor")).toBe("/");
    expect(safeNextPath("https://evil.example")).toBe("/");
  });
});
