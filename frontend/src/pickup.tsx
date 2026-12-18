import { useEffect, useState } from "react";
import { Alert, Button } from "@mui/material";
import { useLocation } from "react-router-dom";
import { RefreshCw } from "lucide-react";
import { Issue, type Booking, type S } from "./api";
import { amount, label, proposed, qty, stamp, unit } from "./format";
import {
  Back,
  Confirm,
  Deadline,
  Field,
  FoodDetails,
  Heading,
  Load,
  Note,
  Tag,
  When,
  useData,
  useDeadline,
  useDesk,
  useId,
  useTask,
} from "./ui";
import { taskName } from "./register";
import { HandoverFeedback } from "./feedback";
import { CorrectionHistory } from "./disputes";

export function Pickup() {
  const id = useId(),
    { api, user } = useDesk(),
    loc = useLocation();
  const result = useData(String(id), () => api.booking(id), true);
  const b = result.value;
  useDeadline(b?.listing.deadline, result.reload);
  useDeadline(
    b?.status === "RESERVED" ? b.proposedAt : undefined,
    result.reload,
  );
  const [message, say] = useState("");
  if (!b) return <Load {...result} back="/pickups" />;
  const food = b.listing,
    e = b.evidence,
    c = e?.latestCorrection;
  const quantity = (n: number) => qty(n, food.unit);
  return (
    <>
      <Back
        to={loc.pathname.startsWith("/disputes/") ? "/disputes" : "/pickups"}
      >
        {loc.pathname.startsWith("/disputes/") ? "Disputes" : "Pickups"}
      </Back>
      <Heading
        title={food.name}
        sub={user?.role === "DONOR" ? b.recipientName : b.donorName}
      >
        <Button
          startIcon={<RefreshCw size={18} />}
          disabled={result.loading}
          onClick={() => {
            say("");
            void result.reload();
          }}
        >
          Refresh
        </Button>
      </Heading>
      {message && <Alert severity="warning">{message}</Alert>}
      {loc.state?.reserved && b.status === "RESERVED" && b.version === 0 && (
        <Alert severity="success">Reserved · waiting for the donor</Alert>
      )}
      <div className="paper summary">
        <div>
          <small>Booked quantity</small>
          <strong>{quantity(b.quantity)}</strong>
        </div>
        <div>
          <small>
            {b.pickup
              ? "Confirmed time"
              : "Proposed by " + label(b.proposedBy).toLowerCase()}
          </small>
          <time>{stamp(b.pickup?.scheduledAt || b.proposedAt)}</time>
        </div>
        <div>
          <small>Pickup deadline</small>
          <Deadline time={food.deadline} />
        </div>
        <Tag value={b.status} />
      </div>
      <div className="split pickup">
        <div className="stack">
          {b.status === "PICKUP_CONFIRMED" && !result.loading && (
            <section className="paper stack">
              <h2>Pickup details</h2>
              <p>{b.address}</p>
              <p>{b.contact}</p>
            </section>
          )}
          {e?.recipientQty !== undefined && e.donorQty !== undefined && (
            <section className="paper stack">
              <h2>
                {b.status === "DISPUTED"
                  ? "Quantities differ"
                  : "Recorded quantities"}
              </h2>
              <div className="pair">
                {[
                  ["Donor", quantity(e.donorQty), e.donorNote],
                  ["Recipient", quantity(e.recipientQty), e.recipientNote],
                ].map(([role, q, note]) => (
                  <div key={role}>
                    <small>{role}</small>
                    <h3>{q}</h3>
                    <p>{note}</p>
                  </div>
                ))}
              </div>
              {b.status === "DISPUTED" && (
                <p>
                  Both original entries are preserved. No quantity is verified
                  until both parties agree.
                </p>
              )}
              {c && (
                <div className="separate">
                  <small>
                    {c.acceptedAt ? "Accepted" : "Latest"} correction · Revision{" "}
                    {c.revision}
                  </small>
                  <h3>
                    {quantity(c.quantity)} proposed by{" "}
                    {label(c.proposedBy).toLowerCase()}
                  </h3>
                  <p>{c.reason}</p>
                </div>
              )}
            </section>
          )}
          <FoodDetails food={food} />
          {(b.status === "DISPUTED" || c) && <CorrectionHistory booking={b} />}
        </div>
        {result.loading ? (
          <p role="status">Checking current pickup…</p>
        ) : (
          <Task
            key={b.id + "-" + b.version}
            b={b}
            refresh={result.reload}
            say={say}
          />
        )}
      </div>
      {b.pickup && ["DISPUTED", "VERIFIED"].includes(b.status) && (
        <HandoverFeedback booking={b} />
      )}
    </>
  );
}
function Task({
  b,
  refresh,
  say,
}: {
  b: Booking;
  refresh: () => Promise<void>;
  say: (v: string) => void;
}) {
  const { api } = useDesk();
  const { actions, version, pickup, evidence: e, listing: f } = b;
  const c = e?.latestCorrection;
  const [code, show] = useState<S["CodeReceipt"]>(),
    [cancel, set] = useState(false),
    [raw, write] = useState("");
  const task = useTask(async (error) => {
    set(false);
    say(
      error.status === 409
        ? "Pickup changed. Review the latest details before continuing."
        : "Request interrupted. Check the updated status before trying again.",
    );
    await refresh();
  });
  useEffect(() => {
    if (!code) return;
    const timer = setTimeout(
      () => show(undefined),
      Math.max(0, Date.parse(code.expiresAt) - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [code]);
  const collect = actions.includes("COLLECT"),
    correct = actions.includes("CORRECT");
  const short = !!raw && Number(raw) < b.quantity;
  async function commit(req: Promise<Booking>) {
    await req;
    say("");
    show(undefined);
    await refresh();
  }
  async function record(data: FormData) {
    if (!pickup) return;
    const quantity = amount(raw, f.unit, b.quantity);
    const text = String(data.get(correct ? "reason" : "note") || "").trim();
    if ((short || correct) && !text)
      throw new Issue("Explain the difference.", correct ? "reason" : "note");
    const input = { quantity, version, ...(text ? { note: text } : {}) };
    if (correct)
      return commit(
        api.correct(pickup.id, { version, quantity, reason: text }),
      );
    if (collect)
      return commit(
        api.collect(pickup.id, { ...input, code: String(data.get("code")) }),
      );
    return commit(api.verify(pickup.id, input));
  }
  return (
    <aside className="paper stack task">
      {e?.verifiedQty !== undefined && e.verifiedAt ? (
        <>
          <h2>Verified collection</h2>
          <strong className="large">{qty(e.verifiedQty, f.unit)}</strong>
          <p>{stamp(e.verifiedAt)}</p>
        </>
      ) : (
        <h2>
          {actions.length || ["COLLECTED", "DISPUTED"].includes(b.status)
            ? taskName(b)
            : label(b.status)}
        </h2>
      )}
      {b.cancellationReason && <p>{b.cancellationReason}</p>}
      {pickup?.collectedAt && (
        <small>Collected {stamp(pickup.collectedAt)}</small>
      )}
      {b.status === "COLLECTED" && e?.donorQty !== undefined && (
        <p>
          You recorded {qty(e.donorQty, f.unit)}. Waiting for an independent
          receipt.
        </p>
      )}
      {actions.includes("ACCEPT") && (
        <Button
          variant="contained"
          disabled={task.busy}
          onClick={task.run(() =>
            commit(api.slot(b.id, { version, action: "ACCEPT" })),
          )}
        >
          Accept {stamp(b.proposedAt)}
        </Button>
      )}
      {actions.includes("PROPOSE") && (
        <form
          className="stack"
          onSubmit={(event) => {
            const raw = String(
              new FormData(event.currentTarget).get("proposedAt"),
            );
            void task.run(() =>
              commit(
                api.slot(b.id, {
                  version,
                  action: "PROPOSE",
                  proposedAt: proposed(raw, f.deadline),
                }),
              ),
            )(event);
          }}
        >
          <When title="Alternative pickup" name="proposedAt" required />
          <Button disabled={task.busy} type="submit" variant="outlined">
            Propose another time
          </Button>
        </form>
      )}
      {pickup && actions.includes("ISSUE_CODE") && (
        <>
          <p>
            Show the code only to the donor at handover. A new code replaces the
            previous one.
          </p>
          {code && (
            <div className="notice" role="status">
              <strong className="code">{code.code}</strong>
              <small>Expires {stamp(code.expiresAt)}</small>
            </div>
          )}
          <Button
            variant="contained"
            disabled={task.busy}
            onClick={task.run(async () => {
              show(undefined);
              show(await api.issue(pickup.id, version));
            })}
          >
            {code ? "Replace pickup code" : "Reveal pickup code"}
          </Button>
        </>
      )}
      {pickup && c && actions.includes("ACCEPT_CORRECTION") && (
        <Button
          variant="contained"
          disabled={task.busy}
          onClick={task.run(() =>
            commit(api.accept(pickup.id, c.revision, version)),
          )}
        >
          Accept {qty(c.quantity, f.unit)}
        </Button>
      )}
      {pickup && (collect || correct || actions.includes("VERIFY")) && (
        <form
          className="stack"
          autoComplete="off"
          onSubmit={(event) => {
            const data = new FormData(event.currentTarget);
            void task.run(() => record(data))(event);
          }}
        >
          {collect && (
            <Field
              title="Six-digit pickup code"
              name="code"
              required
              pattern="[0-9]{6}"
              inputMode="numeric"
              maxLength={6}
              autoComplete="off"
            />
          )}
          <Field
            title={
              (correct
                ? "Proposed correction"
                : collect
                  ? "Handed over"
                  : "Received quantity") +
              " (" +
              unit(f.unit) +
              ")"
            }
            inputMode="decimal"
            required
            name="quantity"
            value={raw}
            onChange={(e) => write(e.target.value)}
            hint={"Maximum " + qty(b.quantity, f.unit)}
          />
          <Note
            name={correct ? "reason" : "note"}
            required={correct || short}
            title={
              correct
                ? "Reason"
                : short
                  ? "Explain the shortfall"
                  : "Note (optional)"
            }
          />
          <Button
            disabled={task.busy}
            type="submit"
            variant={correct && c ? "outlined" : "contained"}
          >
            {collect
              ? "Record collection"
              : correct
                ? c
                  ? "Counter with this amount"
                  : "Propose correction"
                : "Submit receipt"}
          </Button>
        </form>
      )}
      {!cancel && task.feedback}
      {actions.includes("CANCEL") && (
        <div className="separate">
          <Button
            color="error"
            disabled={task.busy}
            onClick={() => {
              task.clear();
              set(true);
            }}
          >
            Cancel reservation
          </Button>
        </div>
      )}
      {cancel && (
        <Confirm
          title={"Cancel " + f.name + "?"}
          verb="Confirm cancellation"
          danger
          busy={task.busy}
          close={() => {
            set(false);
            task.clear();
          }}
          submit={(event) => {
            const reason = String(
              new FormData(event.currentTarget as HTMLFormElement).get(
                "reason",
              ),
            );
            void task.run(() => commit(api.cancel(b.id, { version, reason })))(
              event,
            );
          }}
        >
          <p>
            This ends the booking and invalidates any code. Stock returns only
            if the listing is still open.
          </p>
          <Note />
          {task.feedback}
        </Confirm>
      )}
    </aside>
  );
}
