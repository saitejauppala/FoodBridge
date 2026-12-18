// Requires an isolated synthetic demo. Never log credentials, codes, tokens or payloads.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
const [base, mode] = process.argv.slice(2);
const { REVIEWER_EMAIL, REVIEWER_PASSWORD, DEMO_PASSWORD, UI_ORIGINS } =
  process.env;
assert.ok(
  REVIEWER_EMAIL?.endsWith("@example.test") &&
    REVIEWER_PASSWORD &&
    DEMO_PASSWORD &&
    UI_ORIGINS,
);
assert.ok(
  /^https:\/\/[a-z0-9.-]+$/.test(base) ||
    /^http:\/\/127\.0\.0\.1:\d+$/.test(base),
);
assert.ok(["--create", "--verify"].includes(mode));
const state = ".local/demo-" + new URL(base).hostname + ".json";
const time = (min) => new Date(Date.now() + min * 60000).toISOString();
const call = async (
  token,
  path,
  body,
  status = 200,
  method = body ? "POST" : "GET",
  headers = {},
) => {
  const response = await fetch(base + "/api" + path, {
    method,
    redirect: "error",
    signal: AbortSignal.timeout(90000),
    headers: {
      Origin: UI_ORIGINS,
      ...(body && { "Content-Type": "application/json" }),
      ...(token && { Authorization: "Bearer " + token }),
      ...headers,
    },
    body: JSON.stringify(body),
  });
  assert.equal(
    response.status,
    status,
    method + " " + path + " HTTP " + response.status,
  );
  assert.equal(response.headers.get("access-control-allow-origin"), UI_ORIGINS);
  if (status >= 400) return;
  if (path.includes(".csv")) {
    assert.match(response.headers.get("content-type"), /^text\/csv/);
    assert.ok(
      response.headers.get("content-disposition")?.includes("attachment"),
    );
    return response.text();
  }
  return response.json();
};
const login = async (email, password = DEMO_PASSWORD) =>
  (await call(null, "/auth/login", { email, password })).accessToken;
const donor = await login("donor@example.test");
const north = await login("north@example.test");
if (mode === "--verify") {
  const saved = JSON.parse(readFileSync(state, "utf8"));
  assert.equal(saved.base, base);
  for (const id of saved.ids) {
    const booking = await call(donor, "/reservations/" + id);
    assert.equal(booking.status, "VERIFIED");
    assert.equal(booking.evidence.verifiedQty, 6);
  }
  assert.ok(
    (await call(north, "/notifications")).items.some(
      (n) => n.id === saved.notice && n.readAt,
    ),
  );
  assert.deepEqual((await call(donor, "/me/feedback")).items, saved.feedback);
  assert.deepEqual(await call(donor, "/me/feedback/summary"), saved.feedbackSummary);
  assert.deepEqual(await call(donor, "/me/disputes?status=VERIFIED"), saved.resolvedDisputes);
  assert.deepEqual(await call(north, "/reservations/" + saved.ids[1] + "/corrections"), saved.corrections);
  console.log("PASS feedback, donor responses, summaries, resolved disputes, correction history, verified receipts and read status after restart");
  process.exit(0);
}
await call(null, "/me", undefined, 401);
await call(
  null,
  "/auth/login",
  { email: "donor@example.test", password: randomUUID() },
  401,
);
const review = await login(REVIEWER_EMAIL, REVIEWER_PASSWORD);
const west = await login("west@example.test");
for (const actor of [review, north])
  await call(actor, "/me/listings", undefined, 403);
const marker = randomUUID().slice(0, 10);
const email = marker + "@example.test";
const password = randomUUID();
const applicant = await call(
  null,
  "/auth/register",
  {
    name: "Synthetic coordinator",
    type: "RECIPIENT",
    email,
    password,
    organizationName: "Demo " + marker,
    contact: "Synthetic desk",
    area: "Central",
  },
  201,
);
assert.equal(applicant.organization.decision, "PENDING");
const pending = await login(email, password);
await call(pending, "/listings", undefined, 403);
const queue = "/review/organizations";
const item = (await call(review, queue + "?size=50")).items.find(
  (x) => x.organization.id === applicant.organization.id,
);
assert.ok(item);
await call(review, queue + "/" + item.organization.id + "/decision", {
  decision: "APPROVED",
  version: item.version,
});
await call(pending, "/listings");
console.log(
  "PASS authentication, role boundaries, registration and reviewer approval",
);
const range = "?" + new URLSearchParams({ from: time(-5), to: time(90) });
const report = "/reports/impact";
const before = (await call(donor, report + range)).rows;
const ids = [];
let listing;
for (const unit of ["PIECE", "KG"]) {
  const pieces = unit === "PIECE",
    quantity = pieces ? 6 : 7;
  const name = (pieces ? "Multigrain rolls " : "Bread assortment ") + marker;
  const draft = await call(
    donor,
    "/listings",
    {
      name,
      quantity: 9,
      unit,
      category: "BAKERY",
      area: "Central",
      storage: "Keep sealed and dry.",
      preparedAt: time(-30),
      deadline: time(150),
      allergens: ["WHEAT"],
      address: "Synthetic desk",
    },
    201,
  );
  const path = "/listings/" + draft.id;
  if (pieces) listing = draft.id;
  await call(donor, path + "/publish", { version: draft.version });
  const offer = (await call(north, "/listings?q=" + marker)).items.find(
    (x) => x.id === draft.id,
  );
  assert.ok(
    offer && offer.allergens.includes("WHEAT") && offer.remaining === 9,
  );
  let booking = await call(
    north,
    path + "/reservations",
    { quantity, proposedAt: time(40), termsVersion: offer.termsVersion },
    201,
    "POST",
    { "Idempotency-Key": randomUUID() },
  );
  assert.equal(booking.status, "RESERVED");
  assert.equal((await call(donor, path)).remaining, 9 - quantity);
  ids.push(booking.id);
  const book = "/reservations/" + booking.id;
  booking = await call(
    donor,
    book + "/pickup-slot",
    { version: booking.version, action: "ACCEPT" },
    200,
    "PATCH",
  );
  assert.equal(booking.status, "PICKUP_CONFIRMED");
  await call(west, book, undefined, 404);
  const pickup = "/pickups/" + booking.pickup.id;
  const { code } = await call(north, pickup + "/code", {
    version: booking.version,
  });
  assert.ok(/^\d{6}$/.test(code));
  booking = await call(donor, pickup + "/confirm-collection", {
    version: booking.version,
    code,
    quantity,
  });
  assert.equal(booking.status, "COLLECTED");
  booking = await call(north, pickup + "/verify", {
    version: booking.version,
    quantity: 6,
    ...(!pieces && { note: "Measured six" }),
  });
  if (!pieces) {
    assert.equal(booking.status, "DISPUTED");
    booking = await call(
      donor,
      pickup + "/corrections",
      { version: booking.version, quantity: 6, reason: "Reweighed" },
      201,
    );
    booking = await call(north, pickup + "/corrections/1/accept", {
      version: booking.version,
    });
  }
  assert.equal(booking.status, "VERIFIED");
  assert.equal(booking.evidence.verifiedQty, 6);
  const feedback = await call(north, pickup + "/feedback", {overall: pieces ? 2 : 4, foodQuality: 3, taste: null, comments: "Synthetic recipient experience"}, 201);
  await call(donor, "/feedback/" + feedback.id + "/response", {response: "Thank you for the feedback."}, 201);
  console.log(
    "PASS",
    unit,
    "publication, stock, reservation, confirmation, collection and verification",
  );
}
const inbox = await call(north, "/notifications");
const notice = inbox.items.find(
  (n) =>
    n.resource === "RESERVATION" && ids.includes(n.resourceId) && !n.readAt,
);
assert.ok(notice && inbox.unreadCount > 0);
await call(
  north,
  "/notifications/" + notice.id + "/read",
  undefined,
  200,
  "PATCH",
);
assert.equal(
  (await call(north, "/notifications")).unreadCount,
  inbox.unreadCount - 1,
);
const after = (await call(donor, report + range)).rows;
for (const row of after) {
  const prior = before.find((x) => x.unit === row.unit);
  assert.equal(row.verifiedQty - (prior?.verifiedQty ?? 0), 6);
  assert.equal(
    row.shortfallQty - (prior?.shortfallQty ?? 0),
    row.unit === "KG" ? 1 : 0,
  );
}
assert.equal(after.length, 2);
const filtered = range + "&status=VERIFIED";
assert.equal((await call(north, report + filtered)).rows.length, 2);
const csv = await call(north, report + ".csv" + filtered);
assert.ok(
  csv.includes("PIECE") &&
    csv.includes("KG") &&
    !/example\.test|password|code|address|contact|Synthetic desk/i.test(csv),
);
mkdirSync(".local", { recursive: true });
writeFileSync(state, JSON.stringify({ base, ids, listing, notice: notice.id,
  feedback: (await call(donor, "/me/feedback")).items,
  feedbackSummary: await call(donor, "/me/feedback/summary"),
  resolvedDisputes: await call(donor, "/me/disputes?status=VERIFIED"),
  corrections: await call(north, "/reservations/" + ids[1] + "/corrections") }));
console.log(
  "PASS dispute settlement, notification, report totals, filters and CSV. Listing and bookings",
  listing,
  ids,
);
