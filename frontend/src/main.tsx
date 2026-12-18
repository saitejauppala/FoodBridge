import {
  useCallback,
  useEffect,
  useState,
  lazy,
  Suspense,
  useRef,
} from "react";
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
import {
  createTheme,
  ThemeProvider,
  Button,
  Popover,
  Alert,
} from "@mui/material";
import { Bell, LogOut, X } from "lucide-react";
import { client, problem, type S } from "./api";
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
  const {
      user,
      logout,
      initializing,
      restoreError,
      restore,
      continueToSignIn,
    } = useDesk(),
    loc = useLocation();
  if (initializing)
    return (
      <main className="access">
        <p role="status">Restoring your FoodBridge session…</p>
      </main>
    );
  if (restoreError)
    return (
      <main className="access">
        <section className="paper stack">
          <Brand />
          <h1>Unable to restore your session</h1>
          <Alert severity="error">{restoreError.message}</Alert>
          <div className="actions">
            <Button variant="contained" onClick={restore}>
              Retry
            </Button>
            <Button onClick={continueToSignIn}>Continue to sign in</Button>
          </div>
        </section>
      </main>
    );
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
function App() {
  const nav = useNavigate(),
    loc = useLocation(),
    next = useRef(loc.pathname),
    path = useRef(loc.pathname);
  path.current = loc.pathname;
  const [session, set] = useState<S["Session"]>(),
    [expired, mark] = useState(false),
    [initializing, setInitializing] = useState(true),
    [restoreError, setRestoreError] = useState<ReturnType<typeof problem>>(),
    [logoutError, setLogoutError] = useState<string>();
  const sessionRef = useRef(session),
    controller = useRef(new AbortController()),
    generation = useRef(0),
    channel = useRef<BroadcastChannel | undefined>(undefined),
    localLogout = useRef<(expired?: boolean, broadcast?: boolean) => void>(
      () => undefined,
    );
  sessionRef.current = session;
  const updateSession = useCallback((value: S["Session"]) => {
    sessionRef.current = value;
    set(value);
    mark(false);
    setRestoreError(undefined);
  }, []);
  localLogout.current = (wasExpired = false, broadcast = true) => {
    generation.current++;
    controller.current.abort();
    controller.current = new AbortController();
    sessionRef.current = undefined;
    set(undefined);
    mark(wasExpired);
    setInitializing(false);
    setRestoreError(undefined);
    next.current = "/";
    if (broadcast) channel.current?.postMessage({ type: "logout" });
    nav("/login", { replace: true });
  };
  const [api] = useState(() =>
    client(
      () => sessionRef.current,
      updateSession,
      () => localLogout.current(true),
      () => controller.current.signal,
    ),
  );
  const restore = useCallback(async () => {
    const requestGeneration = generation.current;
    const hadSession = !!sessionRef.current;
    const activePath = path.current;
    setRestoreError(undefined);
    try {
      const restored = await api.restore();
      if (requestGeneration !== generation.current) return;
      updateSession(restored);
      let target: string | undefined;
      if (hadSession) {
        if (!allowed(restored.account, activePath))
          target = home(restored.account);
      } else {
        target = allowed(restored.account, next.current)
          ? next.current
          : home(restored.account);
      }
      if (target) nav(target, { replace: true });
    } catch (e) {
      if (requestGeneration !== generation.current) return;
      const issue = problem(e);
      sessionRef.current = undefined;
      set(undefined);
      if (issue.status !== 401) setRestoreError(issue);
    } finally {
      if (requestGeneration === generation.current) setInitializing(false);
    }
  }, [api, nav, updateSession]);
  const auth = {
    api,
    user: session?.account,
    expired,
    initializing,
    restoreError,
    logoutError,
    restore: () => {
      setInitializing(true);
      void restore();
    },
    continueToSignIn: () => {
      setRestoreError(undefined);
      setInitializing(false);
      nav("/login", { replace: true });
    },
    logout: () => {
      setLogoutError(undefined);
      const request = api.logoutSession();
      localLogout.current(false);
      void request.catch(() =>
        setLogoutError(
          "Unable to confirm sign out with the server. Check your connection and sign out again.",
        ),
      );
    },
    start: (value: S["Session"]) => {
      updateSession(value);
      setLogoutError(undefined);
      channel.current?.postMessage({ type: "login" });
      nav(
        allowed(value.account, next.current)
          ? next.current
          : home(value.account),
        { replace: true },
      );
    },
    update: (account: S["Account"]) => {
      const current = sessionRef.current;
      if (current) updateSession({ ...current, account });
    },
  };
  useEffect(() => {
    void restore();
  }, [restore]);
  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const authChannel = new BroadcastChannel("foodbridge-auth");
    channel.current = authChannel;
    authChannel.onmessage = ({ data }: MessageEvent<{ type?: string }>) => {
      if (data?.type === "logout") localLogout.current(false, false);
      if (data?.type === "login") void restore();
    };
    return () => {
      authChannel.close();
      channel.current = undefined;
    };
  }, [restore]);
  useEffect(() => {
    if (
      !initializing &&
      !session &&
      loc.pathname !== "/login" &&
      loc.pathname !== "/register"
    )
      nav("/login", { replace: true });
    if (!session && loc.pathname !== "/login" && loc.pathname !== "/register")
      next.current = loc.pathname;
    window.scrollTo(0, 0);
  }, [initializing, loc.pathname, nav, session]);
  return (
    <Auth.Provider value={auth}>
      <Workspace key={session?.account.id || 0} />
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
