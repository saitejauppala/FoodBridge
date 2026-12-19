import type { S } from "./api";

export const SESSION_KEY = "foodbridge.session.v1";

const ROLES = new Set(["DONOR", "RECIPIENT", "REVIEWER"]);
const ORG_TYPES = new Set(["DONOR", "RECIPIENT"]);
const DECISIONS = new Set(["PENDING", "APPROVED", "REJECTED"]);

export type StoredSession =
  | { status: "empty" }
  | { status: "expired" }
  | { status: "valid"; session: S["Session"] };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseOrganization(raw: unknown): S["Organization"] | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (!isRecord(raw)) return undefined;
  if (
    typeof raw.id !== "number" ||
    !Number.isSafeInteger(raw.id) ||
    raw.id <= 0 ||
    typeof raw.name !== "string" ||
    !raw.name ||
    typeof raw.type !== "string" ||
    !ORG_TYPES.has(raw.type) ||
    typeof raw.area !== "string" ||
    typeof raw.decision !== "string" ||
    !DECISIONS.has(raw.decision)
  ) {
    return undefined;
  }
  const org: S["Organization"] = {
    id: raw.id,
    name: raw.name,
    type: raw.type as S["OrgType"],
    area: raw.area,
    decision: raw.decision as S["ReviewState"],
  };
  if (typeof raw.reason === "string") org.reason = raw.reason;
  return org;
}

/**
 * Parses and strictly validates a persisted session payload.
 * Only known session and account fields are retained so sensitive values
 * (such as passwords) are never carried or persisted.
 */
export function parseSession(raw: string | null): S["Session"] | null {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(parsed)) return null;
  const { accessToken, expiresAt, account } = parsed;
  if (
    typeof accessToken !== "string" ||
    accessToken.trim().length === 0 ||
    typeof expiresAt !== "string" ||
    !Number.isFinite(Date.parse(expiresAt)) ||
    !isRecord(account)
  ) {
    return null;
  }
  if (
    typeof account.id !== "number" ||
    !Number.isSafeInteger(account.id) ||
    account.id <= 0 ||
    typeof account.name !== "string" ||
    !account.name ||
    typeof account.email !== "string" ||
    !account.email ||
    typeof account.role !== "string" ||
    !ROLES.has(account.role)
  ) {
    return null;
  }
  const hasOrg =
    account.organization !== undefined && account.organization !== null;
  const organization = hasOrg
    ? parseOrganization(account.organization)
    : undefined;
  if (hasOrg && !organization) return null;
  if (account.role !== "REVIEWER" && !organization) return null;

  const cleanAccount: S["Account"] = {
    id: account.id,
    name: account.name,
    email: account.email,
    role: account.role as S["Role"],
    ...(organization ? { organization } : {}),
  };
  return {
    accessToken,
    expiresAt,
    account: cleanAccount,
  };
}

export function isExpired(session: S["Session"], now = Date.now()): boolean {
  const expiry = Date.parse(session.expiresAt);
  return !Number.isFinite(expiry) || expiry <= now;
}

export function msUntilExpiry(session: S["Session"], now = Date.now()): number {
  const expiry = Date.parse(session.expiresAt);
  if (!Number.isFinite(expiry)) return 0;
  return Math.max(0, expiry - now);
}

export function readStoredSession(now = Date.now()): StoredSession {
  let raw: string | null;
  try {
    raw = localStorage.getItem(SESSION_KEY);
  } catch {
    return { status: "empty" };
  }
  if (raw === null) return { status: "empty" };
  const session = parseSession(raw);
  if (!session) {
    clearSession();
    return { status: "empty" };
  }
  if (isExpired(session, now)) {
    clearSession();
    return { status: "expired" };
  }
  return { status: "valid", session };
}

export function saveSession(session: S["Session"]): void {
  const clean = parseSession(JSON.stringify(session));
  if (!clean) return;
  try {
    localStorage.setItem(SESSION_KEY, JSON.stringify(clean));
  } catch {
    // Storage may be unavailable or full in restricted browsing modes; keep in-memory state.
  }
}

export function clearSession(): void {
  try {
    localStorage.removeItem(SESSION_KEY);
  } catch {
    // Ignore storage access errors when clearing session state.
  }
}

export function safeNextPath(pathname: string): string {
  if (
    !pathname ||
    pathname === "/" ||
    pathname === "/login" ||
    pathname === "/register" ||
    !pathname.startsWith("/") ||
    pathname.startsWith("//")
  ) {
    return "/";
  }
  return pathname;
}
