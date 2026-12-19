import { useEffect, useState, useMemo, lazy, Suspense, useRef, useCallback } from "react";
import { createRoot } from "react-dom/client";
import {
  BrowserRouter,
  Link,
  NavLink,
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from "react-router-dom";
import { createTheme, ThemeProvider, Button, Popover } from "@mui/material";
import { Bell, LogOut, X } from "lucide-react";
import { Issue, client, type S } from "./api";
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
import { allowed, home, label, stamp } from "./format";
import { Auth, Load, Pager, useData, useDesk, useTask } from "./ui";
import { Access, Brand, Review, Status } from "./access";
import { Register } from "./register";
import { Listing, Editor, Reserve } from "./listings";
import { Pickup } from "./pickup";
import Templates from "./templates";
import { FeedbackPage } from "./feedback";
import { Disputes } from "./disputes";
import "./style.css";
const Reports = lazy(() => import("./reports"));
const theme = createTheme({
  palette: {
    primary: { main: "#126044", dark: "#0B4935" },
    error: { main: "#942C2A" },
    text: { primary: "#162E26", secondary: "#4D6158" },
    background: { default: "#F6F7F3" },
  },
  typography: {
    fontFamily: '"Segoe UI",system-ui,sans-serif',
    button: { textTransform: "none", fontSize: 15, fontWeight: 600 },
  },
  shape: { borderRadius: 6 },
  components: {
    MuiButton: {
      defaultProps: { disableElevation: true },
      styleOverrides: {
        root: { minHeight: 44, lineHeight: 1.3 },
        contained: { paddingInline: 20 },
        outlined: { borderColor: "#81998e" },
      },
    },
    MuiDialog: { styleOverrides: { paper: { borderRadius: 10 } } },
    MuiDialogActions: { styleOverrides: { root: { padding: "0 24px 20px" } } },
  },
});
function Inbox() {
  const { api, user } = useDesk(),
    loc = useLocation(),
    task = useTask();
  const [anchor, open] = useState<HTMLElement | null>(null),
    [page, go] = useState(0);
  const panel = useRef<HTMLElement>(null);
  const list = useData(
    loc.key + ":" + page + !!anchor,
    () => api.inbox(page),
    true,
  );
  const refresh = list.reload;
  useEffect(() => {
    const timer = setInterval(() => {
      if (!document.hidden) void refresh();
    }, 60000);
    return () => clearInterval(timer);
  }, [refresh]);
  return (
    <>
      <button
        className="inbox inline"
        aria-label={"Inbox " + (list.value?.unreadCount ?? "…") + " unread"}
        aria-expanded={!!anchor}
        onClick={(e) => open(e.currentTarget)}
      >
        <Bell size={19} />
        <span>Inbox</span>{" "}
        {!!list.value?.unreadCount && <b>{list.value.unreadCount}</b>}
      </button>
      <Popover
        open={!!anchor}
        anchorEl={anchor}
        onClose={() => open(null)}
        anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
        transformOrigin={{ vertical: "top", horizontal: "right" }}
      >
        <section
          ref={panel}
          tabIndex={-1}
          className="inboxPanel"
          role="dialog"
          aria-label="Inbox"
        >
          <div className="heading">
            <h2>Inbox</h2>
            <Button aria-label="Close inbox" onClick={() => open(null)}>
              <X size={20} />
            </Button>
          </div>
          {task.feedback}
          {!list.value ? (
            <Load {...list} />
          ) : (
            <>
              {!list.value.total && <p>No notifications yet.</p>}
              {list.value.items.map((n) => {
                const path =
                  (n.resource === "RESERVATION"
                    ? "/pickups/"
                    : user?.role === "DONOR"
                      ? "/donor/"
                      : "/discover/") + n.resourceId;
                return (
                  <article key={n.id}>
                    <small>
                      {n.readAt ? "Read" : "Unread"} · {stamp(n.createdAt)}
                    </small>
                    <p>{n.message}</p>
                    <div className="actions">
                      {user && allowed(user, path) && (
                        <Link to={path} onClick={() => open(null)}>
                          Open record
                        </Link>
                      )}
                      {!n.readAt && (
                        <Button
                          disabled={task.busy}
                          onClick={task.run(async () => {
                            panel.current?.focus({ preventScroll: true });
                            await api.read(n.id);
                            await list.reload();
                          })}
                        >
                          Mark as read
                        </Button>
                      )}
                    </div>
                  </article>
                );
              })}
              <Pager data={list.value} go={go} />
            </>
          )}
        </section>
      </Popover>
    </>
  );
}
function Workspace() {
  const { user, logout } = useDesk(),
    loc = useLocation();
  if (!user)
    return (
      <Access key={loc.pathname} register={loc.pathname === "/register"} />
    );
  const dest = home(user),
    member = dest === "/donor" || dest === "/discover";
  if (!allowed(user, loc.pathname)) return <Navigate replace to={dest} />;
  return (
    <>
      <a className="skip" href="#main">
        Skip to content
      </a>
      <header>
        <div className="wrap">
          <Brand />
          {member && (
            <nav>
              <NavLink to={dest}>
                {dest === "/donor" ? "Listings" : "Find food"}
              </NavLink>
              {dest === "/donor" && <NavLink to="/donor/templates">Templates</NavLink>}
              <NavLink to="/pickups">Pickups</NavLink>
              <NavLink to="/feedback">Feedback</NavLink>
              {user.role === "DONOR" && (
                <NavLink to="/disputes">Disputes</NavLink>
              )}
              <NavLink to="/reports">Reports</NavLink>
            </nav>
          )}
          <div className="account">
            {member && <Inbox />}
            <div className="who">
              <b>{user.organization?.name || user.name}</b>
              <small>{label(user.role)}</small>
            </div>
            <button
              className="inline logout"
              aria-label="Sign out"
              onClick={logout}
            >
              <LogOut size={18} />
              <span>Sign out</span>
            </button>
          </div>
        </div>
      </header>
      <main className="wrap stack" id="main" tabIndex={-1} key={loc.pathname}>
        <Suspense fallback={<p role="status">Loading report…</p>}>
          <Routes>
            <Route path="/review" element={<Review />} />
            <Route path="/status" element={<Status />} />
            <Route path="/donor" element={<Register mode="donor" />} />
            <Route path="/donor/new" element={<Editor />} />
            <Route path="/donor/templates" element={<Templates />} />
            <Route path="/donor/:id" element={<Listing />} />
            <Route path="/discover" element={<Register mode="discover" />} />
            <Route path="/discover/:id" element={<Reserve />} />
            <Route path="/pickups" element={<Register mode="pickups" />} />
            <Route path="/pickups/:id" element={<Pickup />} />
            <Route path="/feedback" element={<FeedbackPage />} />
            <Route path="/disputes" element={<Disputes />} />
            <Route path="/disputes/:id" element={<Pickup />} />
            <Route path="/reports" element={<Reports />} />
          </Routes>
        </Suspense>
      </main>
    </>
  );
}
type AuthState = {
  status: "restoring" | "authenticated" | "unauthenticated" | "unavailable";
  session?: S["Session"];
  expired: boolean;
};

function initialAuthState(): AuthState {
  const stored = readStoredSession();
  if (stored.status === "valid")
    return { status: "restoring", session: stored.session, expired: false };
  return { status: "unauthenticated", expired: stored.status === "expired" };
}

function App() {
  const nav = useNavigate(),
    loc = useLocation(),
    next = useRef(safeNextPath(loc.pathname)),
    epoch = useRef(0),
    restoreAbort = useRef<AbortController | null>(null);
  const [authState, setAuthState] = useState<AuthState>(initialAuthState);
  const activeSession =
    authState.status === "authenticated" ? authState.session : undefined;

  const clearToLogin = useCallback(
    (expire = false) => {
      epoch.current += 1;
      restoreAbort.current?.abort();
      restoreAbort.current = null;
      clearSession();
      next.current = "/";
      setAuthState({ status: "unauthenticated", expired: expire });
      nav("/login", { replace: true });
    },
    [nav],
  );

  // Validate any persisted session once on startup (and on manual retry).
  useEffect(() => {
    if (authState.status !== "restoring" || !authState.session) return;
    const candidate = authState.session;
    if (isExpired(candidate)) {
      clearToLogin(true);
      return;
    }
    const runEpoch = ++epoch.current;
    const controller = new AbortController();
    restoreAbort.current?.abort();
    restoreAbort.current = controller;
    const verifier = client(candidate, () => {}, controller.signal);
    void verifier
      .me()
      .then((account) => {
        if (controller.signal.aborted || epoch.current !== runEpoch) return;
        const verified: S["Session"] = { ...candidate, account };
        saveSession(verified);
        setAuthState({
          status: "authenticated",
          session: verified,
          expired: false,
        });
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted || epoch.current !== runEpoch) return;
        if (err instanceof Issue && err.status === 401) {
          clearToLogin(true);
          return;
        }
        setAuthState({
          status: "unavailable",
          session: candidate,
          expired: false,
        });
      });
    return () => {
      controller.abort();
      if (restoreAbort.current === controller) restoreAbort.current = null;
    };
  }, [authState.status, authState.session, clearToLogin]);

  // Synchronize login, logout, and expiry across browser tabs.
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== null && event.key !== SESSION_KEY) return;
      if (event.newValue === null) {
        epoch.current += 1;
        restoreAbort.current?.abort();
        restoreAbort.current = null;
        next.current = "/";
        setAuthState({ status: "unauthenticated", expired: false });
        nav("/login", { replace: true });
        return;
      }
      const incoming = parseSession(event.newValue);
      if (!incoming) {
        epoch.current += 1;
        restoreAbort.current?.abort();
        restoreAbort.current = null;
        next.current = "/";
        setAuthState({ status: "unauthenticated", expired: false });
        nav("/login", { replace: true });
        return;
      }
      if (isExpired(incoming)) {
        epoch.current += 1;
        restoreAbort.current?.abort();
        restoreAbort.current = null;
        next.current = "/";
        setAuthState({ status: "unauthenticated", expired: true });
        nav("/login", { replace: true });
        return;
      }
      epoch.current += 1;
      restoreAbort.current?.abort();
      restoreAbort.current = null;
      setAuthState((prev) => {
        if (
          prev.status === "authenticated" &&
          prev.session?.accessToken === incoming.accessToken &&
          JSON.stringify(prev.session.account) ===
            JSON.stringify(incoming.account)
        ) {
          return prev;
        }
        return { status: "authenticated", session: incoming, expired: false };
      });
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [nav]);

  const auth = useMemo(() => {
    const controller = new AbortController();
    const logout = (expire = false) => {
      controller.abort();
      clearToLogin(expire);
    };
    const api = client(activeSession, () => logout(true), controller.signal);
    return {
      api,
      user: activeSession?.account,
      expired: authState.expired,
      logout: () => logout(false),
      expire: () => logout(true),
      clear: () => controller.abort(),
      start: (s: S["Session"]) => {
        if (controller.signal.aborted) return;
        epoch.current += 1;
        restoreAbort.current?.abort();
        restoreAbort.current = null;
        saveSession(s);
        setAuthState({ status: "authenticated", session: s, expired: false });
        const dest = allowed(s.account, next.current)
          ? next.current
          : home(s.account);
        next.current = "/";
        nav(dest, { replace: true });
      },
      update: (a: S["Account"]) => {
        if (controller.signal.aborted) return;
        setAuthState((prev) => {
          if (prev.status !== "authenticated" || !prev.session) return prev;
          const updated: S["Session"] = { ...prev.session, account: a };
          saveSession(updated);
          return { ...prev, session: updated };
        });
      },
    };
  }, [activeSession, authState.expired, clearToLogin, nav]);

  useEffect(() => {
    if (
      authState.status === "unauthenticated" &&
      loc.pathname !== "/login" &&
      loc.pathname !== "/register"
    ) {
      next.current = safeNextPath(loc.pathname);
      nav("/login", { replace: true });
    } else if (
      authState.status === "authenticated" &&
      authState.session &&
      (loc.pathname === "/login" || loc.pathname === "/register")
    ) {
      nav(home(authState.session.account), { replace: true });
    }
    window.scrollTo(0, 0);
  }, [authState.status, authState.session, loc.pathname, nav]);

  useEffect(() => {
    if (!activeSession) return () => auth.clear();
    let timer: number | undefined;
    const schedule = () => {
      const left = msUntilExpiry(activeSession);
      if (left <= 0) {
        auth.expire();
        return;
      }
      timer = window.setTimeout(
        () => (left > 2e9 ? schedule() : auth.expire()),
        Math.min(left, 2e9),
      );
    };
    const onVisibility = () => {
      if (!document.hidden && isExpired(activeSession)) auth.expire();
    };
    schedule();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      if (timer !== undefined) clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
      auth.clear();
    };
  }, [activeSession, auth]);

  const retryRestore = () => {
    if (!authState.session || isExpired(authState.session)) {
      clearToLogin(true);
      return;
    }
    setAuthState({
      status: "restoring",
      session: authState.session,
      expired: false,
    });
  };

  if (authState.status === "restoring") {
    return (
      <main id="main" className="access">
        <section className="paper stack">
          <Brand />
          <p role="status">Restoring your session…</p>
        </section>
      </main>
    );
  }

  if (authState.status === "unavailable") {
    return (
      <main id="main" className="access">
        <section className="paper stack">
          <Brand />
          <h1>Unable to verify your session</h1>
          <p>
            We could not reach FoodBridge to confirm your sign-in. Your session
            has not been cleared.
          </p>
          <div className="actions">
            <Button variant="contained" onClick={retryRestore}>
              Try again
            </Button>
            <Button onClick={() => clearToLogin(false)}>Sign out</Button>
          </div>
        </section>
      </main>
    );
  }

  return (
    <Auth.Provider value={auth}>
      <Workspace key={activeSession?.account.id || 0} />
    </Auth.Provider>
  );
}
createRoot(document.getElementById("root") as HTMLElement).render(
  <ThemeProvider theme={theme}>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </ThemeProvider>,
);
