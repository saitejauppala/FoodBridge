import { useState } from "react";
import { Button } from "@mui/material";
import { Link, useSearchParams } from "react-router-dom";
import { Plus, SlidersHorizontal } from "lucide-react";
import {
  params,
  type Booking,
  type Lot,
  type Offer,
  type Query,
  Issue,
} from "./api";
import {
  label,
  qty,
  stamp,
  states,
  statuses,
  categories,
  allergens,
  amount,
  instant,
  local,
} from "./format";
import {
  Deadline,
  Heading,
  Field,
  Select,
  When,
  Pager,
  Next,
  Load,
  Tag,
  useData,
  useDesk,
  useDeadline,
  useTask,
  inspection,
} from "./ui";

function filter(form: HTMLFormElement) {
  const data = new FormData(form),
    q = Object.fromEntries(data) as Record<string, string>;
  const min = q.minQty;
  if (min && !q.unit)
    throw new Issue("Choose a unit before entering a minimum.", "unit");
  if (min) amount(min, q.unit, undefined, "minQty");
  if (q.deadlineBefore)
    q.deadlineBefore = instant(q.deadlineBefore, "deadlineBefore");
  return params({
    ...q,
    q: q.q?.trim(),
    area: q.area?.trim(),
    excludeAllergens: data.getAll("excludeAllergens") as string[],
  });
}
function Filters({ mode }: { mode: "discover" | "donor" | "pickups" }) {
  const [p, set] = useSearchParams(),
    task = useTask();
  const [expanded, toggle] = useState(false);
  const [more, open] = useState(
    ["unit", "deadlineBefore", "excludeAllergens"].some((k) => p.has(k)),
  );
  const active = [...p].filter(([k]) => k !== "page");
  return (
    <form
      className="filters"
      onSubmit={(e) => {
        const form = e.currentTarget;
        void task.run(async () => set(filter(form)))(e);
      }}
    >
      <Button
        className="compactFilters"
        variant="outlined"
        aria-expanded={expanded}
        onClick={() => toggle(!expanded)}
        startIcon={<SlidersHorizontal size={18} />}
      >
        {expanded
          ? "Hide filters"
          : mode === "pickups"
            ? "Filter bookings"
            : "Search and filter"}
      </Button>
      <div className={expanded ? "filterBody expanded" : "filterBody"}>
        <div className="line">
          {mode === "pickups" ? (
            <Select
              name="status"
              title="Booking status"
              options={statuses}
              defaultValue={p.get("status") || ""}
              empty="All statuses"
            />
          ) : (
            <>
              <Field
                title="Food name"
                type="search"
                name="q"
                placeholder="Search food"
                defaultValue={p.get("q") || ""}
                maxLength={120}
              />
              {mode === "donor" ? (
                <Select
                  title="Listing state"
                  name="state"
                  options={states}
                  empty="All states"
                  defaultValue={p.get("state") || ""}
                />
              ) : (
                <Field
                  title="Area"
                  name="area"
                  placeholder="Any area"
                  maxLength={80}
                  defaultValue={p.get("area") || ""}
                />
              )}
              <Select
                title="Category"
                name="category"
                options={categories}
                empty="All categories"
                defaultValue={p.get("category") || ""}
              />
              {mode === "discover" && (
                <Button
                  variant="outlined"
                  startIcon={<SlidersHorizontal size={18} />}
                  aria-expanded={more}
                  onClick={() => open(!more)}
                >
                  More filters
                </Button>
              )}
            </>
          )}
          <Button
            variant={mode === "donor" ? "outlined" : "contained"}
            type="submit"
          >
            Apply filters
          </Button>
        </div>
        {mode === "discover" && (
          <div hidden={!more} className="advanced">
            <div className="line">
              <Select
                title="Unit"
                name="unit"
                options={["KG", "PIECE"]}
                empty="All units"
                defaultValue={p.get("unit") || ""}
              />
              <Field
                title="Minimum quantity"
                name="minQty"
                inputMode="decimal"
                defaultValue={p.get("minQty") || ""}
              />
              <When
                title="Deadline before"
                name="deadlineBefore"
                defaultValue={
                  Date.parse(p.get("deadlineBefore") || "")
                    ? local(new Date(p.get("deadlineBefore") || ""))
                    : ""
                }
              />
            </div>
            <fieldset>
              <legend>Exclude declared allergens</legend>
              <small>
                Any selection also excludes unknown and other declarations.
              </small>
              <div className="checks">
                {allergens.map((x) => (
                  <label className="check" key={x}>
                    <input
                      type="checkbox"
                      name="excludeAllergens"
                      value={x}
                      defaultChecked={p.getAll("excludeAllergens").includes(x)}
                    />
                    {label(x)}
                  </label>
                ))}
              </div>
            </fieldset>
          </div>
        )}
        {task.feedback}
      </div>
      {!!active.length && (
        <div className="checks">
          {active.map(([k, v]) => (
            <Button
              key={k + v}
              onClick={() => {
                p.delete(k, v);
                if (k === "unit") p.delete("minQty");
                p.delete("page");
                set(p);
              }}
            >
              {k === "excludeAllergens" ? "Exclude " : ""}
              {k === "deadlineBefore" ? stamp(v) : v} ×
            </Button>
          ))}
          <Button onClick={() => set({})}>Clear filters</Button>
        </div>
      )}
    </form>
  );
}
export function taskName(b: Booking) {
  const has = (a: SAction) => b.actions.includes(a);
  if (has("ACCEPT") || has("PROPOSE")) return "Review proposed time";
  if (has("VERIFY")) return "Record what you received";
  if (has("COLLECT")) return "Confirm collection";
  if (has("ISSUE_CODE")) return "Show pickup code";
  if (has("ACCEPT_CORRECTION")) return "Review correction";
  if (has("CORRECT")) return "Propose correction";
  return ["RESERVED", "DISPUTED", "COLLECTED"].includes(b.status)
    ? "Waiting for a reply"
    : "View record";
}
type SAction = Booking["actions"][number];
export function BookingRow({ b }: { b: Booking }) {
  const { user } = useDesk();
  return (
    <article className="row booking">
      <div>
        <h2>{b.listing.name}</h2>
        <p>{user?.role === "DONOR" ? b.recipientName : b.donorName}</p>
      </div>
      <strong>{qty(b.quantity, b.listing.unit)}</strong>
      <div>
        <small>{b.pickup ? "Confirmed" : "Proposed"}</small>
        <time>{stamp(b.pickup?.scheduledAt || b.proposedAt)}</time>
      </div>
      <Tag value={b.status} />
      <Next to={"/pickups/" + b.id} title={taskName(b)} name={b.listing.name} />
    </article>
  );
}
function ListingRow({ l, search }: { l: Lot | Offer; search: string }) {
  if ("state" in l)
    return (
      <article className="row stock">
        <div>
          <h2>{l.name}</h2>
          <p>{label(l.category)}</p>
        </div>
        <div className="balance">
          {l.publishedAt ? (
            <>
              <strong>{qty(l.remaining, l.unit)}</strong> of{" "}
              {qty(l.quantity, l.unit)}
              <progress
                aria-label="Remaining"
                max={l.quantity}
                value={l.remaining}
              />
            </>
          ) : (
            <>
              <strong>{qty(l.quantity, l.unit)}</strong>
              <small>Unpublished</small>
            </>
          )}
        </div>
        <div className="stockTime">
          <small className="mobile">Pickup deadline</small>
          {l.state === "CLOSED" ? (
            <time>{stamp(l.deadline)}</time>
          ) : (
            <Deadline time={l.deadline} />
          )}
        </div>
        <Tag value={l.state} />
        <Next to={"/donor/" + l.id + search} title="Details" name={l.name} />
      </article>
    );
  return (
    <article className="row offer">
      <div className="identity">
        <small>
          {label(l.category)} · {l.area}
        </small>
        <h2>{l.name}</h2>
        <p>{l.donorName}</p>
      </div>
      <div className="amount">
        <strong>{qty(l.remaining, l.unit)}</strong>
        <small>available</small>
      </div>
      <div className="details">
        <p>
          <b>Storage</b> {l.storage}
        </p>
        <p>
          <b>Declared allergens</b> {l.allergens.map(label).join(", ")}
        </p>
      </div>
      <div className="due">
        <small>Pickup deadline</small>
        <Deadline time={l.deadline} />
        <Next
          to={"/discover/" + l.id + search}
          title="View offer"
          name={l.name}
        />
      </div>
    </article>
  );
}
export function Register({ mode }: { mode: "discover" | "donor" | "pickups" }) {
  const { api } = useDesk(),
    [p, set] = useSearchParams();
  const query: Query = Object.fromEntries(p);
  if (p.has("excludeAllergens"))
    query.excludeAllergens = p.getAll("excludeAllergens");
  const donor = mode === "donor",
    find = mode === "discover";
  const result = useData<{
    items: (Lot | Offer | Booking)[];
    page: number;
    total: number;
    size: number;
  }>(
    mode + p.toString(),
    (s) =>
      donor
        ? api.inventory(query, s)
        : find
          ? api.discover(query, s)
          : api.bookings(query, s),
    true,
  );
  const page = result.value;
  const deadline = page?.items
    .map((v) => ("listing" in v ? v.listing.deadline : v.deadline))
    .filter((t) => Date.parse(t) > Date.now())
    .sort()[0];
  useDeadline(deadline, result.reload);
  const filtered = [...p.keys()].some((k) => k !== "page");
  return (
    <>
      <Heading
        title={donor ? "Your listings" : find ? "Available food" : "Pickups"}
        sub={
          find
            ? "Earliest pickup deadline first"
            : "Most recently updated first"
        }
      >
        {donor && (
          <Button
            component={Link}
            to="/donor/new"
            variant="contained"
            startIcon={<Plus size={18} />}
          >
            New listing
          </Button>
        )}
      </Heading>
      <section className="paper flush">
        <Filters mode={mode} key={p.toString()} />
        {!page ? (
          <Load {...result} />
        ) : !page.items.length ? (
          <div className="empty">
            <h2>
              {filtered
                ? "No matching records"
                : donor
                  ? "Save your first draft"
                  : find
                    ? "No food available right now"
                    : "No pickups yet"}
            </h2>
            <p>
              {filtered
                ? "Try removing a filter."
                : donor
                  ? "Add food details and review them before publishing."
                  : find
                    ? "Check back when donors have published new listings."
                    : "Reservations and their next steps will appear here."}
            </p>
          </div>
        ) : (
          <>
            {!find && (
              <div
                aria-hidden
                className={"row columns " + (donor ? "stock" : "booking")}
              >
                {(donor
                  ? [
                      "Food",
                      "Remaining / offered",
                      "Pickup deadline",
                      "State",
                      "",
                    ]
                  : [
                      "Food and partner",
                      "Booked",
                      "Pickup time",
                      "Status",
                      "Next step",
                    ]
                ).map((x) => (
                  <span key={x}>{x}</span>
                ))}
              </div>
            )}
            {page.items.map((item) =>
              "listing" in item ? (
                <BookingRow key={item.id} b={item} />
              ) : (
                <ListingRow
                  key={item.id}
                  l={item}
                  search={p.size ? "?" + p : ""}
                />
              ),
            )}
          </>
        )}
        {page && (
          <Pager
            data={page}
            go={(n) => {
              p.set("page", String(n));
              set(p);
              window.scrollTo(0, 0);
            }}
          />
        )}
      </section>
      {find && inspection}
    </>
  );
}
