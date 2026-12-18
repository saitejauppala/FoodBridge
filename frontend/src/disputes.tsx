import { useState } from "react";
import { Button } from "@mui/material";
import { Link } from "react-router-dom";
import { type Booking, type Query, Issue } from "./api";
import { interval, label, qty, stamp } from "./format";
import { Field, Heading, Load, Pager, useData, useDesk, useTask } from "./ui";

export function CorrectionHistory({ booking }: { booking: Booking }) {
  const { api } = useDesk();
  const [page, go] = useState(0);
  const result = useData(`${booking.id}:${booking.version}:${page}`, () =>
    api.corrections(booking.id, page),
  );
  return (
    <section className="paper stack" aria-label="Correction history">
      <h2>Correction history</h2>
      {!result.value ? (
        <Load {...result} />
      ) : (
        <>
          {!result.value.total && (
            <p>
              No correction proposed yet. Either participating organization can
              propose an amount with a supporting reason.
            </p>
          )}
          {result.value.items.map((c) => (
            <article key={c.revision} className="separate stack">
              <h3>
                Revision {c.revision} · {qty(c.quantity, booking.listing.unit)}
              </h3>
              <small>
                Proposed by {label(c.proposedBy).toLowerCase()} ·{" "}
                {stamp(c.createdAt)}
              </small>
              <p className="preserveText">{c.reason}</p>
              <p>
                {c.acceptedAt
                  ? `Accepted by the other organization · ${stamp(c.acceptedAt)}`
                  : c.revision ===
                        booking.evidence?.latestCorrection?.revision &&
                      booking.status === "DISPUTED"
                    ? "Awaiting the other organization"
                    : "Superseded by a later proposal"}
              </p>
            </article>
          ))}
          <Pager data={result.value} go={go} />
        </>
      )}
    </section>
  );
}

export function Disputes() {
  const { api } = useDesk();
  const [query, set] = useState<Query>({ status: "DISPUTED", page: 0 });
  const [status, choose] = useState("DISPUTED"),
    [from, start] = useState(""),
    [to, end] = useState("");
  const task = useTask();
  const result = useData(
    JSON.stringify(query),
    (s) => api.disputes(query, s),
    true,
  );
  return (
    <>
      <Heading
        title="Quantity disputes"
        sub="Review discrepancies and agree on corrected quantities"
      />
      <p>
        Original donor and recipient measurements are preserved. A correction
        becomes verified only when the other organization accepts it. Food
        experience complaints are in <Link to="/feedback">Feedback</Link>.
      </p>
      <form
        className="paper stack"
        onSubmit={task.run(async () => {
          if (!!from !== !!to)
            throw new Issue(
              "Choose both dates or leave both empty.",
              from ? "to" : "from",
            );
          set({
            status: status || undefined,
            page: 0,
            ...(from && to ? interval(from, to) : {}),
          });
        })}
      >
        <div className="disputeFilters">
          <label>
            Status
            <select
              name="status"
              value={status}
              onChange={(e) => choose(e.target.value)}
            >
              <option value="DISPUTED">Unresolved</option>
              <option value="VERIFIED">Resolved</option>
              <option value="">All disputes</option>
            </select>
          </label>
          <Field
            title="Opened from"
            name="from"
            type="date"
            value={from}
            onChange={(e) => start(e.target.value)}
          />
          <Field
            title="Opened through"
            name="to"
            type="date"
            value={to}
            onChange={(e) => end(e.target.value)}
          />
          <Button type="submit" variant="outlined">
            Apply filters
          </Button>
        </div>
        <small>
          Dates use your local time zone and refer to when the recipient
          recorded the discrepancy.
        </small>
        {task.feedback}
      </form>
      {!result.value ? (
        <Load {...result} />
      ) : (
        <>
          {!result.value.total && (
            <section className="paper">
              <h2>No disputes match these filters</h2>
              <p>
                Disagreements appear after the two organizations record
                different quantities.
              </p>
            </section>
          )}
          {result.value.items.map((b) => (
            <article key={b.id} className="paper stack">
              <div className="heading">
                <div>
                  <h2>{b.listing.name}</h2>
                  <p>
                    {b.recipientName} · Handover #{b.pickup?.id}
                  </p>
                </div>
                <strong>
                  {b.status === "DISPUTED" ? "Unresolved" : "Resolved"}
                </strong>
              </div>
              <div className="pair">
                <div>
                  <small>Donor recorded</small>
                  <h3>{qty(b.evidence!.donorQty!, b.listing.unit)}</h3>
                  <p>{b.evidence?.donorNote || "No donor note"}</p>
                </div>
                <div>
                  <small>Recipient recorded</small>
                  <h3>{qty(b.evidence!.recipientQty!, b.listing.unit)}</h3>
                  <p>{b.evidence?.recipientNote || "No recipient note"}</p>
                </div>
              </div>
              <p>
                The independently recorded quantities differ.
                {b.evidence?.verifiedQty !== undefined
                  ? ` Agreed quantity: ${qty(b.evidence.verifiedQty, b.listing.unit)}.`
                  : " No quantity is verified yet."}
              </p>
              {b.evidence?.latestCorrection && (
                <p>
                  Latest proposal:{" "}
                  {qty(b.evidence.latestCorrection.quantity, b.listing.unit)} ·{" "}
                  {b.evidence.latestCorrection.reason}
                </p>
              )}
              <div>
                <Button
                  component={Link}
                  to={`/disputes/${b.id}`}
                  variant="outlined"
                >
                  {b.status === "DISPUTED"
                    ? "Review dispute"
                    : "View resolution"}
                </Button>
              </div>
            </article>
          ))}
          <Pager
            data={result.value}
            go={(page) => set((old) => ({ ...old, page }))}
          />
        </>
      )}
    </>
  );
}
