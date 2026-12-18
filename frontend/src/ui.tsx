import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type FormEvent,
  type InputHTMLAttributes,
} from "react";
import {
  Button,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Alert,
} from "@mui/material";
import { Link, useParams } from "react-router-dom";
import { type client, type S, type Account, Issue, problem } from "./api";
import { label, stamp, zone } from "./format";
import { ArrowLeft, ChevronRight } from "lucide-react";
export const Auth = createContext<{
  api: ReturnType<typeof client>;
  user?: Account;
  start: (s: S["Session"]) => void;
  update: (a: Account) => void;
  logout: () => void;
  expired: boolean;
  initializing: boolean;
  restoreError?: Issue;
  logoutError?: string;
  restore: () => void;
  continueToSignIn: () => void;
} | null>(null);
export function useDesk() {
  const value = useContext(Auth);
  if (!value) throw Error();
  return value;
}
export function useId() {
  return Number(useParams().id);
}
export function useData<T>(
  key: string,
  fetcher: (signal: AbortSignal) => Promise<T>,
  watch = false,
) {
  const [state, set] = useState<{
    key: string;
    value?: T;
    error?: Issue;
    loading: boolean;
  }>({ key, loading: true });
  const fn = useRef(fetcher);
  useEffect(() => {
    fn.current = fetcher;
  });
  const serial = useRef(0),
    pending = useRef<AbortController | undefined>(undefined);
  const reload = useCallback(async () => {
    const n = ++serial.current;
    pending.current?.abort();
    pending.current = new AbortController();
    set((s) => ({
      key,
      value: s.key === key ? s.value : undefined,
      loading: true,
    }));
    try {
      const value = await fn.current(pending.current.signal);
      if (n === serial.current) set({ key, value, loading: false });
    } catch (e) {
      if (n === serial.current) set({ key, error: problem(e), loading: false });
    }
  }, [key]);
  useEffect(() => {
    const invalidate = () => {
      ++serial.current;
      pending.current?.abort();
    };
    void reload();
    return () => {
      invalidate();
    };
  }, [reload]);
  useEffect(() => {
    const focus = () => {
      if (!document.hidden) void reload();
    };
    if (watch) document.addEventListener("visibilitychange", focus);
    return () => {
      document.removeEventListener("visibilitychange", focus);
    };
  }, [reload, watch]);
  return {
    ...(state.key === key
      ? state
      : { loading: true, value: undefined, error: undefined }),
    reload,
  };
}
export function useDeadline(time: string | undefined, refresh: () => void) {
  useEffect(() => {
    if (!time) return;
    const ms = Date.parse(time) - Date.now();
    if (ms <= 0) return;
    let timer: number;
    function schedule(left: number) {
      timer = window.setTimeout(
        () => (left > 2e9 ? schedule(left - 2e9) : refresh()),
        Math.min(left + 100, 2e9),
      );
    }
    schedule(ms);
    return () => clearTimeout(timer);
  }, [time, refresh]);
}
export function Load({
  error,
  reload,
  back,
}: {
  error?: Issue;
  reload: () => void;
  back?: string;
}) {
  return error ? (
    <section className="paper stack">
      <Alert severity="error">{error.message}</Alert>
      <div>
        <Button onClick={reload}>Try again</Button>
        {back && <Link to={back}>Back to records</Link>}
      </div>
    </section>
  ) : (
    <p role="status" className="loading">
      Loading records…
    </p>
  );
}
export function useTask(onConflict?: (error: Issue) => Promise<void>) {
  const [busy, set] = useState(false),
    [error, fail] = useState<Issue>();
  const lock = useRef(false);
  function run(action: () => Promise<unknown>) {
    return async (event?: FormEvent) => {
      event?.preventDefault();
      if (lock.current) return;
      lock.current = true;
      set(true);
      fail(undefined);
      try {
        await action();
      } catch (e) {
        const issue = problem(e);
        if (
          onConflict &&
          (issue.status === 409 || issue.status >= 500 || issue.status === 404)
        )
          await onConflict(issue);
        fail(issue);
        requestAnimationFrame(() => {
          const root = document.querySelector("[role=dialog]") || document;
          const input = root.querySelector<HTMLElement>(
            '[name="' + CSS.escape(issue.field) + '"]',
          );
          (input || root.querySelector<HTMLElement>("[role=alert]"))?.focus();
        });
      } finally {
        lock.current = false;
        set(false);
      }
    };
  }
  return {
    busy,
    run,
    error,
    clear: () => fail(undefined),
    feedback: (
      <>
        {busy && <span role="status">Working…</span>}
        {error && (
          <Alert tabIndex={-1} severity="error">
            {error.field && error.field !== "body"
              ? error.field.replace(/[A-Z]/g, (m) => " " + m.toLowerCase()) +
                " · "
              : ""}
            {error.message}
          </Alert>
        )}
      </>
    ),
  };
}
export function Field({
  title,
  hint,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { title: string; hint?: string }) {
  return (
    <label>
      {title}
      <input {...props} />
      {hint && <small>{hint}</small>}
    </label>
  );
}
export function When({
  title,
  name,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { title: string }) {
  return (
    <Field
      type="datetime-local"
      step="any"
      name={name}
      title={title}
      hint={zone}
      {...props}
    />
  );
}
export function Select({
  title,
  options,
  empty,
  ...props
}: React.SelectHTMLAttributes<HTMLSelectElement> & {
  title: string;
  options: readonly string[];
  empty?: string;
}) {
  return (
    <label>
      {title}
      <select {...props}>
        {empty && <option value="">{empty}</option>}
        {options.map((v) => (
          <option value={v} key={v}>
            {v === "KG" ? "Kilograms" : v === "PIECE" ? "Pieces" : label(v)}
          </option>
        ))}
      </select>
    </label>
  );
}
export function Note({
  title = "Reason",
  name = "reason",
  required = true,
  ...props
}: React.TextareaHTMLAttributes<HTMLTextAreaElement> & { title?: string }) {
  return (
    <label>
      {title}
      <textarea
        rows={3}
        name={name}
        maxLength={500}
        required={required}
        {...props}
      />
    </label>
  );
}
export function Heading({
  title,
  sub,
  children,
}: {
  title: string;
  sub?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="heading">
      <div>
        <h1>{title}</h1>
        {sub && <p>{sub}</p>}
      </div>
      {children}
    </div>
  );
}
export function Pager({
  data,
  go,
}: {
  data: { page: number; size: number; total: number };
  go: (page: number) => void;
}) {
  const { page, size, total } = data;
  return total > size || page > 0 ? (
    <div className="pager">
      <Button disabled={!page} onClick={() => go(page - 1)}>
        Previous
      </Button>
      <span>
        Page {page + 1} · {total} records
      </span>
      <Button
        disabled={(page + 1) * size >= total}
        onClick={() => go(page + 1)}
      >
        Next
      </Button>
    </div>
  ) : null;
}
export function Back({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link className="inline back" to={to}>
      <ArrowLeft size={18} />
      {children}
    </Link>
  );
}
export function Next({
  to,
  title,
  name,
}: {
  to: string;
  title: string;
  name: string;
}) {
  return (
    <Link className="inline next" to={to} aria-label={title + " · " + name}>
      {title}
      <ChevronRight size={18} />
    </Link>
  );
}
export function Tag({ value }: { value: string }) {
  return <span className={"tag " + value}>{label(value)}</span>;
}
export function Deadline({ time }: { time: string }) {
  return (
    <time
      className={
        Date.parse(time) > Date.now() &&
        Date.parse(time) - Date.now() <= 7200000
          ? "urgent"
          : ""
      }
      dateTime={time}
    >
      {stamp(time)}
    </time>
  );
}
export const inspection = (
  <p className="notice">
    Donors provide food information. Recipients must inspect food at pickup.
  </p>
);
export function FoodDetails({ food: f }: { food: S["BookedFood"] }) {
  return (
    <section className="paper stack">
      <h2>Food details</h2>
      <dl>
        {[
          ["Category", label(f.category)],
          ["Area", f.area],
          ["Prepared", stamp(f.preparedAt)],
          ["Best before", f.bestBefore ? stamp(f.bestBefore) : "Not provided"],
          ["Storage", f.storage],
          ["Declared allergens", f.allergens.map(label).join(", ")],
        ].map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      {inspection}
    </section>
  );
}
export function Confirm({
  title,
  verb,
  close,
  submit,
  children,
  busy,
  danger = false,
}: {
  title: string;
  verb: string;
  close: () => void;
  submit: (e: FormEvent) => void;
  children: ReactNode;
  busy: boolean;
  danger?: boolean;
}) {
  return (
    <Dialog
      open
      onClose={() => !busy && close()}
      aria-labelledby="confirm-title"
      fullWidth
      maxWidth="xs"
    >
      <form onSubmit={submit}>
        <DialogTitle id="confirm-title">{title}</DialogTitle>
        <DialogContent className="stack">{children}</DialogContent>
        <DialogActions>
          <Button disabled={busy} onClick={close}>
            Go back
          </Button>
          <Button
            type="submit"
            color={danger ? "error" : "primary"}
            variant="contained"
            disabled={busy}
          >
            {verb}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
