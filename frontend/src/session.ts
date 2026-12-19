import { client, problem, type S } from "./api";

export type AuthState = "INITIALIZING" | "AUTHENTICATED" | "UNAUTHENTICATED" | "TEMPORARILY_UNAVAILABLE";
type Snapshot = { state: AuthState; session?: S["Session"]; expired: boolean; signingOut: boolean };
const pendingKey = "foodbridge.logout-pending";
const eventKey = "foodbridge.auth-event";
// Browser storage contains only logout intent/events, never credentials or account data.
function readPending() { try { return !!localStorage.getItem(pendingKey); } catch { return false; } }
function pending(value: boolean) {
  try { if (value) localStorage.setItem(pendingKey, "1"); else localStorage.removeItem(pendingKey); } catch { /* storage may be disabled */ }
}

export function createSessionManager() {
  let snapshot: Snapshot = { state: "INITIALIZING", expired: false, signingOut: readPending() };
  let controller = new AbortController();
  let generation = 0;
  let initializing: Promise<void> | undefined;
  let loggingOut: Promise<void> | undefined;
  let disposed = false;
  const listeners = new Set<() => void>();
  const channel = typeof BroadcastChannel === "undefined" ? undefined : new BroadcastChannel("foodbridge-session-events");
  function publish(next: Snapshot) {
    if (disposed) return;
    snapshot = next;
    listeners.forEach(fn => fn());
  }
  function invalidate() {
    generation++;
    controller.abort();
    controller = new AbortController();
    initializing = undefined;
  }
  function expire() {
    invalidate();
    publish({ state: "UNAUTHENTICATED", expired: true, signingOut: false });
  }
  function accept(session: S["Session"]) {
    if (!snapshot.signingOut && !readPending())
      publish({ state: "AUTHENTICATED", session, expired: false, signingOut: false });
  }
  const api = client(() => snapshot.session, accept, expire, () => controller.signal,
    () => publish({ ...snapshot, state: "TEMPORARILY_UNAVAILABLE" }));
  function announce(type: string) {
    channel?.postMessage(type);
    try { localStorage.setItem(eventKey, JSON.stringify({ type, id: crypto.randomUUID() })); } catch { /* BroadcastChannel remains available */ }
  }
  function clearForLogout() {
    invalidate();
    publish({ state: "TEMPORARILY_UNAVAILABLE", expired: false, signingOut: true });
  }
  function logout(): Promise<void> {
    if (loggingOut) return loggingOut;
    pending(true);
    clearForLogout();
    announce("logout");
    const run = async () => {
      try {
        await api.logoutSession();
        pending(false);
        publish({ state: "UNAUTHENTICATED", expired: false, signingOut: false });
        announce("logged-out");
      } catch {
        publish({ state: "TEMPORARILY_UNAVAILABLE", expired: false, signingOut: true });
      }
    };
    loggingOut = Promise.resolve(navigator.locks ? navigator.locks.request("foodbridge-session", run) : run())
      .finally(() => { loggingOut = undefined; });
    return loggingOut;
  }
  function restore(): Promise<void> {
    if (readPending() || snapshot.signingOut) return logout();
    if (initializing) return initializing;
    const version = generation;
    const run = async () => {
      try { await api.restore(); }
      catch (error) {
        if (version !== generation || disposed) return;
        if (problem(error).status === 401) expire();
        else publish({ ...snapshot, state: "TEMPORARILY_UNAVAILABLE" });
      }
    };
    const request = run();
    initializing = request;
    void request.finally(() => { if (initializing === request) initializing = undefined; });
    return request;
  }
  function receive(type: string) {
    if (type === "logout") { pending(true); clearForLogout(); }
    if (type === "logged-out") {
      pending(false); invalidate();
      publish({ state: "UNAUTHENTICATED", expired: false, signingOut: false });
    }
    if (type === "login") { invalidate(); void restore(); }
  }
  if (channel) channel.onmessage = e => receive(e.data as string);
  const storage = (event: StorageEvent) => {
    if (!channel && event.key === eventKey && event.newValue) {
      try { receive((JSON.parse(event.newValue) as { type: string }).type); } catch { /* ignore unrelated values */ }
    }
  };
  const online = () => { if (snapshot.state === "TEMPORARILY_UNAVAILABLE") void restore(); };
  window.addEventListener("storage", storage);
  window.addEventListener("online", online);
  return {
    api,
    subscribe: (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
    getSnapshot: () => snapshot,
    restore,
    logout: () => { void logout(); },
    start: (session: S["Session"]) => { if (!snapshot.signingOut) { accept(session); announce("login"); } },
    update: (account: S["Account"]) => { if (snapshot.session) accept({ ...snapshot.session, account }); },
    dispose: () => {
      disposed = true; invalidate(); channel?.close(); listeners.clear();
      window.removeEventListener("storage", storage); window.removeEventListener("online", online);
    },
  };
}
