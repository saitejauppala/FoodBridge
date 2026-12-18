import { useState, useRef, useEffect } from "react";
import { Link } from "react-router-dom";
import { Button, Alert } from "@mui/material";
import { Issue, type S } from "./api";
import { label, password, stamp } from "./format";
import {
  Confirm,
  Field,
  Heading,
  Load,
  Note,
  Pager,
  useData,
  useDesk,
  useTask,
} from "./ui";
export function Brand() {
  return (
    <span className="brand">
      <svg
        width="36"
        height="30"
        viewBox="0 0 36 30"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.6"
        strokeLinecap="round"
        aria-hidden
      >
        <path d="M2 19h32M8 7v18M28 7v18M2 16Q5 15 8 8Q18 23 28 8Q31 15 34 16" />
      </svg>
      FoodBridge
    </span>
  );
}
export function Access({ register = false }) {
  const { api, start, expired, logoutError } = useDesk();
  const [shown, reveal] = useState(false),
    [created, set] = useState(false);
  const task = useTask();
  const apply = register && !created;
  const unavailable =
    import.meta.env.PROD &&
    !import.meta.env.VITE_API_URL &&
    location.hostname.endsWith(".onrender.com");
  return (
    <main id="main" className="access">
      <section className="paper stack">
        <Brand />
        <div>
          <h1>
            {apply
              ? "Request an organization account"
              : "Sign in to FoodBridge"}
          </h1>
          {created && (
            <Alert severity="success">
              Application submitted. Sign in to check your decision.
            </Alert>
          )}
          {expired && !apply && (
            <Alert severity="info">
              Your session expired. Sign in again to continue.
            </Alert>
          )}
          {logoutError && !apply && (
            <Alert severity="error">{logoutError}</Alert>
          )}
        </div>
        <form
          className="stack"
          onSubmit={(e) => {
            if (unavailable) {
              e.preventDefault();
              return;
            }
            const form = e.currentTarget,
              values = Object.fromEntries(new FormData(form)) as Record<
                string,
                string
              >;
            void task.run(async () => {
              const credentials = {
                email: values.email.trim(),
                password: password(values.password),
              };
              if (apply) {
                await api.register({
                  ...credentials,
                  name: values.name,
                  organizationName: values.organizationName,
                  contact: values.contact,
                  area: values.area,
                  type: values.type as S["OrgType"],
                });
                set(true);
                reveal(false);
              }
              try {
                start(await api.login(credentials));
              } catch (err) {
                if (err instanceof Issue && err.status === 401)
                  throw new Issue(
                    "Email or password was incorrect. Try again.",
                    "email",
                  );
                throw err;
              }
            })(e);
          }}
        >
          {apply && (
            <>
              <h2>Your details</h2>
              <Field
                title="Full name"
                name="name"
                autoComplete="name"
                required
                maxLength={120}
              />
            </>
          )}
          <Field
            title="Email"
            name="email"
            type="email"
            autoComplete="email"
            required
            maxLength={254}
          />
          <div className="password">
            <Field
              title="Password"
              name="password"
              autoComplete={apply ? "new-password" : "current-password"}
              type={shown ? "text" : "password"}
              required
              hint={
                apply ? "12–72 characters, up to 72 UTF-8 bytes." : undefined
              }
            />
            <button
              type="button"
              aria-pressed={shown}
              aria-label="Show password"
              onClick={() => reveal(!shown)}
            >
              {shown ? "Hide" : "Show"}
            </button>
          </div>
          {apply && (
            <>
              <h2>Organization</h2>
              <Field
                title="Organization name"
                name="organizationName"
                required
                maxLength={120}
                autoComplete="organization"
              />
              <fieldset>
                <legend>How will you use FoodBridge?</legend>
                {["DONOR", "RECIPIENT"].map((t) => (
                  <label className="check" key={t}>
                    <input required name="type" type="radio" value={t} />
                    {t === "DONOR"
                      ? "Offer surplus food as a donor"
                      : "Collect food as a recipient"}
                  </label>
                ))}
              </fieldset>
              <Field
                title="Contact"
                name="contact"
                required
                minLength={3}
                maxLength={120}
                hint="For independent review and confirmed pickup coordination."
              />
              <Field title="Area" name="area" maxLength={80} required />
            </>
          )}
          {task.feedback}
          {task.busy && (
            <small role="status">
              Connecting to FoodBridge… The first request after a break can take
              a minute.
            </small>
          )}
          {unavailable && (
            <Alert severity="info">
              Account access is unavailable while the server is being
              configured.
            </Alert>
          )}
          <Button
            variant="contained"
            type="submit"
            disabled={task.busy || unavailable}
          >
            {apply ? "Submit application" : "Sign in"}
          </Button>
        </form>
        <Link to={apply ? "/login" : "/register"}>
          {apply ? "Return to sign in" : "Request an organization account"}
        </Link>
      </section>
    </main>
  );
}
export function Status() {
  const { api, user, update } = useDesk(),
    task = useTask(),
    o = user?.organization;
  const [checked, show] = useState(false);
  return (
    <section className="paper stack narrow">
      <Heading title={o?.name || "Application"} />
      <h2>
        {o?.decision === "PENDING"
          ? "Your application is waiting for review."
          : "Application rejected"}
      </h2>
      <p>{o?.reason}</p>
      {o?.decision === "PENDING" && (
        <Button
          onClick={task.run(async () => {
            update(await api.me());
            show(true);
          })}
          variant="contained"
          disabled={task.busy}
        >
          Check status
        </Button>
      )}
      {checked && <small role="status">Status checked</small>}
      {task.feedback}
    </section>
  );
}
export function Review() {
  const { api } = useDesk();
  const [page, go] = useState(0),
    [id, select] = useState(0),
    [decision, choose] = useState<S["Verdict"]>(),
    [reason, write] = useState(""),
    [message, say] = useState("");
  const q = useData(String(page), () => api.queue(page));
  const task = useTask(async () => {
    choose(undefined);
    select(0);
    say("The queue changed. Review the current application.");
    await q.reload();
  });
  const next = useRef<HTMLHeadingElement>(null);
  const a =
    q.value?.items.find((i) => i.organization.id === id) || q.value?.items[0];
  useEffect(() => {
    if (message && !q.loading) next.current?.focus();
  }, [message, q.loading]);
  if (!q.value) return <Load {...q} />;
  const reject = decision === "REJECTED";
  return (
    <>
      <Heading
        title="Organization review"
        sub="Pending applications · Oldest first"
      />
      {message && <Alert severity="info">{message}</Alert>}
      {a ? (
        <div className="split queue">
          <section className="paper flush">
            {q.value.items.map((i) => (
              <button
                className="application"
                key={i.organization.id}
                aria-pressed={a === i}
                onClick={() => {
                  select(i.organization.id);
                  write("");
                  say("");
                }}
              >
                <strong>{i.organization.name}</strong>
                <span>
                  {label(i.organization.type)} · {i.organization.area}
                </span>
                <small>
                  {i.applicant} · {stamp(i.requestedAt)}
                </small>
              </button>
            ))}
          </section>
          <section className="paper stack">
            <h2 ref={next} tabIndex={-1}>
              {a.organization.name}
            </h2>
            <p>
              {a.applicant}
              <br />
              {a.email}
              <br />
              {a.contact}
            </p>
            <p className="notice">
              Verify this request independently before making a decision.
            </p>
            <Button variant="contained" onClick={() => choose("APPROVED")}>
              Approve organization
            </Button>
            <Button color="error" onClick={() => choose("REJECTED")}>
              Reject application
            </Button>
          </section>
          {decision && (
            <Confirm
              title={
                (reject ? "Reject " : "Approve ") + a.organization.name + "?"
              }
              verb={reject ? "Confirm rejection" : "Confirm approval"}
              danger={reject}
              busy={task.busy}
              close={() => {
                choose(undefined);
                task.clear();
              }}
              submit={task.run(async () => {
                if (reject && !reason.trim())
                  throw new Issue("Enter a clear reason.", "reason");
                await api.decide(a.organization.id, {
                  version: a.version,
                  decision,
                  ...(reject ? { reason } : {}),
                });
                say(a.organization.name + " · " + label(decision));
                select(0);
                choose(undefined);
                write("");
                if (page && q.value?.items.length === 1) go(page - 1);
                else await q.reload();
              })}
            >
              <p>
                This decision is final.{" "}
                {reject
                  ? "The applicant will see your reason."
                  : "The organization can start work immediately."}
              </p>
              {reject && (
                <>
                  <Note
                    value={reason}
                    onChange={(e) => write(e.target.value)}
                  />
                  <p>Applicant preview · {reason}</p>
                </>
              )}
              {task.feedback}
            </Confirm>
          )}
        </div>
      ) : (
        <h2 ref={next} tabIndex={-1} className="paper">
          No applications are waiting for review.
        </h2>
      )}
      <Pager data={q.value} go={go} />
    </>
  );
}
