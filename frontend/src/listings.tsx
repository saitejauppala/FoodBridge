import { useState, useRef } from "react";
import { Button, Alert } from "@mui/material";
import { useNavigate, useLocation, Link } from "react-router-dom";
import { Issue, type S, type Lot, type Offer } from "./api";
import {
  amount,
  changes,
  categories,
  allergens,
  label,
  local,
  instant,
  stamp,
  unit,
  qty,
  proposed,
} from "./format";
import {
  Back,
  Confirm,
  Deadline,
  Field,
  FoodDetails,
  Heading,
  Load,
  Note,
  Pager,
  Select,
  Tag,
  When,
  useData,
  useDesk,
  useId,
  useTask,
  useDeadline,
} from "./ui";
import { BookingRow } from "./register";

export function Editor({ lot, back }: { lot?: Lot; back?: () => void }) {
  const { api, user } = useDesk(),
    nav = useNavigate(),
    location = useLocation();
  const seed = !lot
    ? (location.state as { template?: S["DonationTemplate"] } | null)?.template
    : undefined;
  const [u, set] = useState(lot?.unit || seed?.unit || "KG");
  type DateField = "preparedAt" | "deadline" | "bestBefore";
  function initial(field: DateField) {
    const t = lot?.[field];
    return t ? local(new Date(t)) : "";
  }
  const [dates, update] = useState({
    preparedAt: initial("preparedAt"),
    deadline: initial("deadline"),
    bestBefore: initial("bestBefore"),
  });
  const [mode, choose] = useState(
    lot
      ? ["UNKNOWN", "NONE_DECLARED"].includes(lot.allergens[0])
        ? lot.allergens[0]
        : "SPECIFIC"
      : seed
        ? ["UNKNOWN", "NONE_DECLARED"].includes(seed.allergens[0])
          ? seed.allergens[0]
          : "SPECIFIC"
        : "",
  );
  const [latest, compare] = useState<Lot>(),
    [uncertain, block] = useState(false);
  const task = useTask(async () => {
    block(true);
    if (lot) {
      try {
        const current = await api.listing(lot.id);
        if ("state" in current) compare(current);
      } catch {
        return;
      }
    }
  });
  function time(field: DateField) {
    const value = dates[field];
    return lot?.[field] && value === initial(field)
      ? lot[field]
      : instant(value, field);
  }
  async function save(form: HTMLFormElement) {
    const fd = new FormData(form),
      v = Object.fromEntries(fd) as Record<string, string>;
    const preparedAt = time("preparedAt"),
      deadline = time("deadline"),
      bestBefore = dates.bestBefore ? time("bestBefore") : undefined;
    if (Date.parse(preparedAt) > Date.now())
      throw new Issue("Preparation cannot be in the future.", "preparedAt");
    if (Date.parse(deadline) <= Date.now())
      throw new Issue("Choose a future deadline.", "deadline");
    if (bestBefore && Date.parse(bestBefore) < Date.parse(deadline))
      throw new Issue(
        "Best before must be at or after the deadline.",
        "bestBefore",
      );
    const declared = mode === "SPECIFIC" ? fd.getAll("specific") : [mode];
    if (!declared.length)
      throw new Issue("Select at least one declaration.", "specific");
    const data: S["ListingInput"] = {
      name: v.name.trim(),
      category: v.category as S["Category"],
      quantity: amount(v.quantity, u),
      unit: u as S["Unit"],
      preparedAt,
      deadline,
      ...(bestBefore ? { bestBefore } : {}),
      storage: v.storage.trim(),
      area: v.area.trim(),
      address: v.address.trim(),
      allergens: declared as S["Allergens"],
    };
    if (!lot) {
      const result = await api.draft(data);
      nav("/donor/" + result.id, { replace: true });
      return;
    }
    const patch = changes(lot, data);
    if (Object.keys(patch).length < 2)
      throw new Issue("Change a field before saving.");
    await api.edit(lot.id, patch);
    back?.();
  }
  return (
    <>
      <Heading
        title={lot ? "Edit listing" : "New listing"}
        sub="Review a complete draft before publication."
      />
      {seed && (
        <Alert severity="info">
          Review the food and quantity, then enter a fresh preparation date and
          pickup deadline. A template never publishes a listing.
        </Alert>
      )}
      <form
        className="stack editor"
        onSubmit={(e) => {
          const form = e.currentTarget;
          void task.run(() => save(form))(e);
        }}
      >
        <section className="paper stack">
          <h2>Food and quantity</h2>
          <div className="pair">
            <Field
              title="Food name"
              name="name"
              required
              maxLength={120}
              defaultValue={lot?.name || seed?.name}
            />
            <Select
              name="category"
              title="Category"
              options={categories}
              empty="Choose category"
              required
              defaultValue={lot?.category || seed?.category}
            />
          </div>
          <div className="pair">
            <Field
              title="Quantity"
              name="quantity"
              required
              inputMode="decimal"
              defaultValue={lot?.quantity ?? seed?.quantity}
            />
            <Select
              title="Unit"
              name="unit"
              options={["KG", "PIECE"]}
              value={u}
              onChange={(e) => set(e.target.value as S["Unit"])}
            />
          </div>
          <div className="times">
            {(["preparedAt", "bestBefore", "deadline"] as const).map((f, i) => (
              <When
                key={f}
                name={f}
                title={
                  ["Prepared at", "Best before (optional)", "Pickup deadline"][
                    i
                  ]
                }
                required={i !== 1}
                value={dates[f]}
                onChange={(e) => update({ ...dates, [f]: e.target.value })}
              />
            ))}
          </div>
          <p className="notice">
            {dates.preparedAt
              ? "Prepared " + stamp(dates.preparedAt)
              : "Prepared by now"}{" "}
            →{" "}
            {dates.deadline
              ? "Pick up before " + stamp(dates.deadline)
              : "Future pickup deadline"}
            {dates.bestBefore
              ? " → Best before " + stamp(dates.bestBefore)
              : ""}
          </p>
        </section>
        <section className="paper stack">
          <h2>Storage and allergens</h2>
          <Note
          title="Storage instructions"
          name="storage"
          defaultValue={lot?.storage || seed?.storage}
          />
          <fieldset>
            <legend>Allergen declaration</legend>
            {["SPECIFIC", "NONE_DECLARED", "UNKNOWN"].map((v) => (
              <label key={v} className="check">
                <input
                  type="radio"
                  required
                  name="allergens"
                  checked={mode === v}
                  onChange={() => choose(v)}
                />
                {v === "SPECIFIC" ? "Declare specific allergens" : label(v)}
              </label>
            ))}
            <div hidden={mode !== "SPECIFIC"}>
              <div className="checks">
                {[...allergens, "OTHER"].map((v) => (
                  <label className="check" key={v}>
                    <input
                      type="checkbox"
                      name="specific"
                      value={v}
                      defaultChecked={(lot?.allergens || seed?.allergens || []).some(
                        (a) => a === v,
                      )}
                    />
                    {label(v)}
                  </label>
                ))}
              </div>
            </div>
          </fieldset>
        </section>
        <section className="paper stack">
          <h2>Pickup location</h2>
          <Field
            title="Area"
            name="area"
            required
            maxLength={80}
            defaultValue={lot?.area || seed?.area || user?.organization?.area}
          />
          <Note
            title="Exact pickup address"
            name="address"
            minLength={5}
            maxLength={300}
            defaultValue={lot?.address || seed?.address}
          />
          <p>
            Recipients see the area on the offer. The address is shared only
            during a confirmed pickup.
          </p>
        </section>
        {task.feedback}
        {uncertain && (
          <Alert severity="warning">
            Check your inventory before trying again.{" "}
            {latest && (
              <>
                Current record · {latest.name},{" "}
                {qty(latest.quantity, latest.unit)}, {stamp(latest.deadline)}.{" "}
                {latest.storage} · {latest.allergens.map(label).join(", ")}.
                Reopen the latest record to edit.
              </>
            )}
          </Alert>
        )}
        <div className="actions">
          <Button
            variant="contained"
            disabled={uncertain || task.busy}
            type="submit"
          >
            {lot ? "Save changes" : "Save draft"}
          </Button>
          <Button onClick={() => (back ? back() : nav("/donor"))}>
            {uncertain ? "Review current record" : "Cancel"}
          </Button>
        </div>
      </form>
    </>
  );
}
export function Listing() {
  const id = useId(),
    { api } = useDesk(),
    { search } = useLocation();
  const result = useData(String(id), () => api.listing(id), true);
  const [page, go] = useState(0);
  const bookings = useData(
    id + "-" + page,
    () => api.bookings({ listingId: id, page }),
    true,
  );
  const [edit, set] = useState<Lot>(),
    [closing, close] = useState(false);
  const task = useTask(async () => {
    close(false);
    await result.reload();
  });
  const l = result.value;
  useDeadline(l?.deadline, result.reload);
  if (!l || !("state" in l)) return <Load {...result} back="/donor" />;
  if (edit)
    return (
      <Editor
        lot={edit}
        back={() => {
          set(undefined);
          void result.reload();
        }}
      />
    );
  const active =
    l.state === "DRAFT" || l.state === "AVAILABLE" || l.state === "ALLOCATED";
  return (
    <>
      <Back to={"/donor" + search}>Your listings</Back>
      <Heading title={l.name} sub={<Tag value={l.state} />} />
      <div className="split">
        <div className="stack">
          <Summary l={l} />
          <details>
            <summary>Owner pickup address</summary>
            <p>{l.address}</p>
          </details>
          <h2>Recipient preview</h2>
          <FoodDetails food={l} />
        </div>
        <aside className="paper stack">
          <h2>Manage listing</h2>
          <p>
            The first reservation locks food details, even after cancellation.
          </p>
          {active && bookings.value?.total === 0 && (
            <Button variant="outlined" onClick={() => set(l)}>
              Edit listing
            </Button>
          )}
          {l.state === "DRAFT" && (
            <>
              <p>
                Review the food details and pickup deadline. Publishing makes
                this offer visible to approved recipients.
              </p>
              <Button
                variant="contained"
                disabled={task.busy}
                onClick={task.run(async () => {
                  await api.publish(id, l.version);
                  await result.reload();
                })}
              >
                Publish listing
              </Button>
            </>
          )}
          {!closing && task.feedback}
          {active && (
            <div className="separate">
              <p>
                Closing stops new reservations. Existing bookings and deadlines
                remain in effect.
              </p>
              <Button
                color="error"
                onClick={() => {
                  task.clear();
                  close(true);
                }}
              >
                Close listing
              </Button>
            </div>
          )}
        </aside>
      </div>
      {closing && (
        <Confirm
          title={"Close " + l.name + "?"}
          close={() => {
            close(false);
            task.clear();
          }}
          busy={task.busy}
          verb="Withdraw listing"
          danger
          submit={(e) => {
            const reason = String(
              new FormData(e.currentTarget as HTMLFormElement).get("reason"),
            );
            void task.run(async () => {
              await api.close(id, { version: l.version, reason });
              close(false);
              await result.reload();
            })(e);
          }}
        >
          <p>
            This permanently withdraws unallocated stock. Existing reservations
            continue.
          </p>
          <Note />
          {task.feedback}
        </Confirm>
      )}
      <h2>Related pickups</h2>
      {bookings.value ? (
        <section className="paper flush">
          {!bookings.value.total && (
            <p className="empty">No reservations yet.</p>
          )}
          {bookings.value.items.map((b) => (
            <BookingRow key={b.id} b={b} />
          ))}
          <Pager data={bookings.value} go={go} />
        </section>
      ) : (
        <Load {...bookings} />
      )}
    </>
  );
}
function Summary({ l }: { l: Lot | Offer }) {
  return (
    <div className="paper summary">
      <div>
        <small>
          {"state" in l && !l.publishedAt ? "Proposed" : "Available"}
        </small>
        <strong>
          {"state" in l && !l.publishedAt
            ? qty(l.quantity, l.unit)
            : qty(l.remaining, l.unit)}
        </strong>
        {"state" in l && l.publishedAt && (
          <small>of {qty(l.quantity, l.unit)} offered</small>
        )}
      </div>
      <div>
        <small>Pickup must be before</small>
        <Deadline time={l.deadline} />
      </div>
    </div>
  );
}
export function Reserve() {
  const id = useId(),
    { api } = useDesk(),
    nav = useNavigate(),
    { search } = useLocation();
  const [raw, write] = useState(""),
    [when, pick] = useState(""),
    [old, review] = useState<Offer>(),
    [retry, retryMode] = useState(false);
  const intent = useRef<{ key: string; body: S["Reserve"] } | undefined>(
    undefined,
  );
  const result = useData(String(id), () => api.listing(id), !retry);
  const l = result.value,
    back = "/discover" + search;
  useDeadline(retry ? undefined : l?.deadline, result.reload);
  const task = useTask(async (e) => {
    if (e.status >= 500) {
      retryMode(true);
      return;
    }
    intent.current = undefined;
    retryMode(false);
    await result.reload();
  });
  if (!l || !("donorName" in l)) return <Load {...result} back={back} />;
  const changed =
    !retry &&
    old &&
    (old.termsVersion !== l.termsVersion || old.remaining !== l.remaining);
  const terms = {
    name: "food name",
    category: "category",
    unit: "unit",
    preparedAt: "preparation",
    bestBefore: "best before",
    deadline: "deadline",
    storage: "storage",
    allergens: "allergens",
    area: "area",
    remaining: "available quantity",
  };
  const updates = old
    ? (Object.keys(terms) as (keyof typeof terms)[])
        .filter((key) => JSON.stringify(old[key]) !== JSON.stringify(l[key]))
        .map((key) => terms[key])
    : [];
  function reset() {
    intent.current = undefined;
    retryMode(false);
    review(l as Offer);
    task.clear();
  }
  let valid = false;
  try {
    amount(raw, l.unit, l.remaining);
    proposed(when, l.deadline);
    valid = true;
  } catch {
    valid = false;
  }
  return (
    <>
      <Back to={back}>Available food</Back>
      <Heading title={l.name} sub={l.donorName + " · " + l.area} />
      <div className="split">
        <div className="stack">
          <Summary l={l} />
          <FoodDetails food={l} />
        </div>
        <form
          className="paper stack"
          onSubmit={task.run(async () => {
            if (!intent.current)
              intent.current = {
                key: crypto.randomUUID(),
                body: {
                  quantity: amount(raw, l.unit, l.remaining),
                  proposedAt: proposed(when, l.deadline),
                  termsVersion: l.termsVersion,
                },
              };
            const booking = await api.reserve(
              id,
              intent.current.body,
              intent.current.key,
            );
            nav("/pickups/" + booking.id, {
              replace: true,
              state: { reserved: true },
            });
          })}
        >
          <h2>Reserve food</h2>
          {changed && (
            <>
              <Alert severity="warning">
                Offer updated. Review {updates.join(", ") || "the latest terms"}
                . Previously {qty(old.remaining, old.unit)} available, pickup
                before {stamp(old.deadline)}. Check the current quantity and
                terms.
              </Alert>
              <Button variant="outlined" type="button" onClick={reset}>
                I reviewed the updated offer
              </Button>
            </>
          )}
          <Field
            title={"Requested amount (" + unit(l.unit) + ")"}
            name="quantity"
            required
            inputMode="decimal"
            value={raw}
            disabled={retry || task.busy}
            onChange={(e) => {
              write(e.target.value);
              if (!changed) reset();
            }}
          />
          <When
            title="Proposed pickup"
            name="proposedAt"
            required
            value={when}
            disabled={retry || task.busy}
            onChange={(e) => {
              pick(e.target.value);
              if (!changed) reset();
            }}
          />
          {task.feedback}
          {retry && (
            <p>
              The reservation may already be saved. Retry this exact request
              safely or <Link to="/pickups">check pickups</Link>.
            </p>
          )}
          <Button
            variant="contained"
            type="submit"
            disabled={task.busy || !!changed || result.loading}
          >
            {retry
              ? "Retry same reservation"
              : valid
                ? "Reserve " + qty(Number(raw), l.unit)
                : "Reserve"}
          </Button>
        </form>
      </div>
    </>
  );
}
