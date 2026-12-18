import { useState } from "react";
import { Alert, Button } from "@mui/material";
import { Link } from "react-router-dom";
import { type Booking, type S, Issue } from "./api";
import { stamp } from "./format";
import { Heading, Load, Pager, useData, useDesk, useTask } from "./ui";

export const ratingCategories = [
  ["foodQuality", "Food quality"],
  ["taste", "Taste"],
  ["freshness", "Freshness as you perceived it"],
  ["packaging", "Packaging condition"],
  ["quantityAccuracy", "Quantity accuracy"],
  ["pickupCoordination", "Pickup coordination"],
  ["overall", "Overall experience"],
] as const;
const disclaimer =
  "Ratings describe the recipient’s experience. They are not professional food safety certification and do not change verified quantities.";

export function StarRating({
  name,
  title,
  value,
  change,
  required = false,
}: {
  name: string;
  title: string;
  value: number | null;
  change: (v: number | null) => void;
  required?: boolean;
}) {
  return (
    <fieldset className="starField">
      <legend>
        {title}
        {required ? " (required)" : ""}
      </legend>
      <div className="starOptions">
        {[1, 2, 3, 4, 5].map((n) => (
          <label
            key={n}
            className={value !== null && n <= value ? "star selected" : "star"}
          >
            <input
              type="radio"
              name={name}
              value={n}
              required={required}
              checked={value === n}
              onChange={() => change(n)}
              aria-label={`${title}: ${n} ${n === 1 ? "star" : "stars"}`}
            />
            <span aria-hidden="true">★</span>
          </label>
        ))}
        {!required && (
          <label className="notApplicable">
            <input
              type="radio"
              name={name}
              value="NA"
              checked={value === null}
              onChange={() => change(null)}
            />
            Not applicable
          </label>
        )}
      </div>
    </fieldset>
  );
}

function FeedbackForm({
  pickup,
  saved,
}: {
  pickup: number;
  saved: () => Promise<void>;
}) {
  const { api } = useDesk();
  const [ratings, set] = useState<S["FeedbackInput"]>({ overall: 0 });
  const [comments, write] = useState("");
  const task = useTask(async () => {
    await saved();
  });
  return (
    <form
      className="stack"
      onSubmit={task.run(async () => {
        if (!ratings.overall)
          throw new Issue("Choose your overall experience rating.", "overall");
        await api.submitFeedback(pickup, {
          ...ratings,
          ...(comments.trim() ? { comments: comments.trim() } : {}),
        });
        await saved();
      })}
    >
      <p>
        Feedback is optional. Choose 1 star for a poor experience through 5
        stars for an excellent experience. Use Not applicable for anything you
        could not assess.
      </p>
      <div className="ratingGrid">
        {ratingCategories.map(([key, title]) => (
          <StarRating
            key={key}
            name={key}
            title={title}
            value={ratings[key] || null}
            required={key === "overall"}
            change={(v) => set((old) => ({ ...old, [key]: v }))}
          />
        ))}
      </div>
      <label>
        Comments (optional)
        <textarea
          name="comments"
          rows={4}
          maxLength={2000}
          value={comments}
          onChange={(e) => write(e.target.value)}
        />
        <small>{comments.length}/2000 characters</small>
      </label>
      <p>
        Review before submitting. Your feedback will be shared privately with
        the donor and cannot be edited.
      </p>
      {task.feedback}
      <div>
        <Button type="submit" variant="contained" disabled={task.busy}>
          Submit feedback
        </Button>
      </div>
    </form>
  );
}

export function FeedbackCard({
  feedback: f,
  refresh,
}: {
  feedback: S["Feedback"];
  refresh: () => Promise<void>;
}) {
  const { api, user } = useDesk();
  const [response, write] = useState("");
  const task = useTask(async () => {
    await refresh();
  });
  return (
    <article className="paper stack feedbackCard">
      <div className="heading">
        <div>
          <h3>{f.listingName}</h3>
          <p>{user?.role === "DONOR" ? f.recipientName : f.donorName}</p>
        </div>
        <strong aria-label={`Overall experience: ${f.overall} out of 5 stars`}>
          {f.overall} / 5 ★
        </strong>
      </div>
      <small>
        Submitted {stamp(f.createdAt)} · Handover #{f.pickupId}
      </small>
      <Link to={`/pickups/${f.reservationId}`}>View associated handover</Link>
      <section aria-label="Original recipient feedback" className="stack">
        <h4>Recipient feedback</h4>
        <dl className="ratingDetails">
          {ratingCategories.map(([key, title]) => (
            <div key={key}>
              <dt>{title}</dt>
              <dd>
                {f[key] === undefined ? "Not applicable" : `${f[key]} / 5`}
              </dd>
            </div>
          ))}
        </dl>
        {f.comments && <p className="preserveText">{f.comments}</p>}
      </section>
      <section className="separate stack" aria-label="Donor response">
        <h4>Donor response</h4>
        {f.donorResponse ? (
          <>
            <p className="preserveText">{f.donorResponse}</p>
            <small>{f.respondedAt && stamp(f.respondedAt)}</small>
          </>
        ) : user?.role === "DONOR" ? (
          <form
            className="stack"
            onSubmit={task.run(async () => {
              if (!response.trim())
                throw new Issue("Enter a response.", "response");
              await api.respondToFeedback(f.id, response.trim());
              await refresh();
            })}
          >
            <label>
              Respond professionally
              <textarea
                name="response"
                rows={3}
                required
                maxLength={2000}
                value={response}
                onChange={(e) => write(e.target.value)}
              />
            </label>
            <small>
              One response, up to 2000 characters. It will be recorded
              separately and cannot be edited.
            </small>
            {task.feedback}
            <div>
              <Button type="submit" variant="outlined" disabled={task.busy}>
                Post response
              </Button>
            </div>
          </form>
        ) : (
          <p>No donor response yet.</p>
        )}
      </section>
    </article>
  );
}

export function HandoverFeedback({ booking }: { booking: Booking }) {
  const { api, user } = useDesk();
  const result = useData(
    String(booking.pickup?.id),
    (s) => api.feedback({ pickupId: booking.pickup?.id }, s),
    true,
  );
  if (!result.value) return <Load {...result} />;
  return (
    <section className="stack" aria-label="Handover feedback">
      <h2>Food experience feedback</h2>
      <p>{disclaimer}</p>
      {result.value.items.length ? (
        <FeedbackCard
          feedback={result.value.items[0]}
          refresh={result.reload}
        />
      ) : (
        <div className="paper stack">
          {user?.role === "RECIPIENT" && booking.pickup ? (
            <FeedbackForm pickup={booking.pickup.id} saved={result.reload} />
          ) : (
            <p>No recipient feedback yet. Feedback is optional.</p>
          )}
        </div>
      )}
    </section>
  );
}

function DonorSummary() {
  const { api } = useDesk();
  const data = useData("summary", () => api.feedbackSummary(), true);
  if (!data.value) return <Load {...data} />;
  const s = data.value;
  return (
    <section className="paper stack" aria-label="Feedback summary">
      <div className="pair">
        <div>
          <small>Overall average</small>
          <strong className="large">
            {s.overallAverage === undefined
              ? "No ratings yet"
              : `${s.overallAverage.toFixed(1)} / 5`}
          </strong>
        </div>
        <div>
          <small>Total feedback received</small>
          <strong className="large">{s.total}</strong>
        </div>
      </div>
      <div className="ratingGrid">
        <section className="stack">
          <h2>Rating distribution</h2>
          {[...s.distribution].reverse().map((d) => (
            <div className="distribution" key={d.rating}>
              <span>{d.rating} stars</span>
              <progress
                aria-label={`${d.rating} stars: ${d.count} feedback`}
                value={d.count}
                max={Math.max(1, s.total)}
              />
              <span>{d.count}</span>
            </div>
          ))}
        </section>
        <section>
          <h2>Category averages</h2>
          <dl className="ratingDetails">
            {s.categories.map((c) => (
              <div key={c.category}>
                <dt>
                  {ratingCategories.find(([key]) => key === c.category)?.[1]}
                </dt>
                <dd>
                  {c.average === undefined
                    ? "Not rated"
                    : `${c.average.toFixed(1)} / 5`}{" "}
                  <small>({c.count} ratings)</small>
                </dd>
              </div>
            ))}
          </dl>
          <small>
            Not applicable answers are excluded from category averages.
          </small>
        </section>
      </div>
    </section>
  );
}

export function FeedbackPage() {
  const { api, user } = useDesk();
  const [page, go] = useState(0);
  const result = useData(String(page), (s) => api.feedback({ page }, s), true);
  return (
    <>
      <Heading
        title={
          user?.role === "DONOR"
            ? "Organization feedback"
            : "Your feedback history"
        }
        sub="Private to the participating organizations"
      />
      <Alert severity="info">{disclaimer}</Alert>
      {user?.role === "DONOR" ? (
        <DonorSummary />
      ) : (
        <p>
          To leave optional feedback, open a handover after recording your
          receipt. <Link to="/pickups">View pickups</Link>
        </p>
      )}
      <h2>
        {user?.role === "DONOR" ? "Recent feedback" : "Submitted feedback"}
      </h2>
      {!result.value ? (
        <Load {...result} />
      ) : (
        <>
          {!result.value.total && (
            <section className="paper">
              <h3>No feedback yet</h3>
              <p>
                {user?.role === "DONOR"
                  ? "Recipient feedback will appear here after a completed handover."
                  : "Your submitted feedback and donor responses will appear here."}
              </p>
            </section>
          )}
          {result.value.items.map((f) => (
            <FeedbackCard key={f.id} feedback={f} refresh={result.reload} />
          ))}
          <Pager data={result.value} go={go} />
        </>
      )}
    </>
  );
}
