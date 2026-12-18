import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync, mkdirSync } from "node:fs";
import { page, login, link, click, field, fill, run, url } from "./helpers.mjs";
import { env } from "./test-env.mjs";

const evidence = "../docs/evidence/feedback";
mkdirSync(evidence, { recursive: true });
const api = "http://127.0.0.1:8080/api";
const call = async (
  token,
  path,
  body,
  method = body ? "POST" : "GET",
  status = 200,
) => {
  const res = await fetch(api + path, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: "Bearer " + token } : {}),
      "Idempotency-Key": randomUUID(),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  assert.equal(res.status, status, method + " " + path);
  return res.json();
};
const token = async (name) =>
  (
    await call(null, "/auth/login", {
      email: name + "@example.test",
      password: env.DEMO_PASSWORD,
    })
  ).accessToken;
const time = (min) => new Date(Date.now() + min * 60000).toISOString();
async function completed(donor, recipient) {
  const lot = await call(
    donor,
    "/listings",
    {
      name: "Community vegetable boxes",
      category: "PRODUCE",
      quantity: 8,
      unit: "KG",
      preparedAt: time(-30),
      deadline: time(120),
      storage: "Keep chilled",
      allergens: ["NONE_DECLARED"],
      area: "Central",
      address: "Synthetic pickup desk",
    },
    "POST",
    201,
  );
  await call(donor, `/listings/${lot.id}/publish`, { version: 0 });
  let b = await call(
    recipient,
    `/listings/${lot.id}/reservations`,
    { quantity: 8, termsVersion: 0, proposedAt: time(20) },
    "POST",
    201,
  );
  b = await call(
    donor,
    `/reservations/${b.id}/pickup-slot`,
    { action: "ACCEPT", version: b.version },
    "PATCH",
  );
  const base = `/pickups/${b.pickup.id}`;
  const { code } = await call(recipient, base + "/code", {
    version: b.version,
  });
  b = await call(donor, base + "/confirm-collection", {
    version: b.version,
    code,
    quantity: 8,
  });
  return call(recipient, base + "/verify", {
    version: b.version,
    quantity: 7,
    note: "Our scale recorded seven kilograms after removing the packaging.",
  });
}
async function scan(p) {
  await p.addScriptTag({
    content: readFileSync("node_modules/axe-core/axe.min.js", "utf8"),
  });
  const issues = await p.evaluate(async () =>
    (await window.axe.run()).violations.map(
      (v) => v.id + ":" + v.nodes[0].target,
    ),
  );
  if (issues.length) console.log("Accessibility violations:", issues);
  assert.deepEqual(issues, []);
}
async function capture(p, name, widths = [1440, 390, 320]) {
  for (const width of widths) {
    await p.setViewportSize({ width, height: 900 });
    await p.evaluate(() => document.fonts.ready);
    assert.equal(
      await p.evaluate(() => document.documentElement.scrollWidth - innerWidth),
      0,
      name + " overflow at " + width,
    );
    await p.screenshot({
      path: `${evidence}/${name}-${width}.png`,
      fullPage: true,
      animations: "disabled",
    });
  }
}
await run(async () => {
  const d = await page(),
    r = await page(390);
  await login(d, "donor");
  await login(r, "north");
  await link(d, "Feedback");
  await d.getByText("No feedback yet", { exact: true }).waitFor();
  await scan(d);
  const donor = await token("donor"),
    recipient = await token("north");
  const b = await completed(donor, recipient);
  const reports =
    "/reports/impact?" + new URLSearchParams({ from: time(-5), to: time(180) });
  const before = await call(donor, reports);
  // Navigate within the SPA to preserve its in-memory session.
  await link(r, "Pickups");
  await r.locator(`a[href="/pickups/${b.id}"]`).first().click();
  await r
    .getByRole("button", { name: "Submit feedback", exact: true })
    .waitFor();
  const overall = r.getByRole("radio", {
    name: "Overall experience: 1 star",
    exact: true,
  });
  await overall.focus();
  await r.keyboard.press("Space");
  await r.keyboard.press("ArrowRight");
  assert.equal(
    await r
      .getByRole("radio", { name: "Overall experience: 2 stars", exact: true })
      .isChecked(),
    true,
  );
  for (const [label, stars] of [
    ["Food quality", 2],
    ["Freshness as you perceived it", 3],
    ["Packaging condition", 1],
    ["Quantity accuracy", 2],
    ["Pickup coordination", 4],
  ])
    await r
      .getByRole("radio", {
        name: `${label}: ${stars} ${stars === 1 ? "star" : "stars"}`,
        exact: true,
      })
      .check();
  assert.equal(
    await r.locator('input[name="taste"][value="NA"]').isChecked(),
    true,
  );
  await fill(
    r,
    "comments",
    "The vegetables were useful, but two boxes arrived with damaged packaging. We could not assess taste at pickup.",
  );
  await scan(r);
  await capture(r, "recipient-form");
  await click(r, "Submit feedback");
  await r
    .getByRole("heading", { name: "Recipient feedback", exact: true })
    .waitFor();
  assert.equal(
    await r
      .getByRole("button", { name: "Submit feedback", exact: true })
      .count(),
    0,
  );
  assert.deepEqual(await call(donor, reports), before);
  await link(r, "Feedback");
  await r
    .getByRole("heading", { name: "Your feedback history", exact: true })
    .waitFor();
  await r.locator(".feedbackCard").waitFor();
  await capture(r, "recipient-history", [390]);
  await link(d, "Pickups");
  await link(d, "Feedback");
  await d.locator(".feedbackCard").waitFor();
  await fill(
    d,
    "response",
    "Thank you for explaining what happened. We will reinforce the boxes and check packaging with recipients at collection.",
  );
  await click(d, "Post response");
  await d
    .locator("p.preserveText")
    .filter({ hasText: "Thank you for explaining what happened." })
    .waitFor();
  assert.equal(
    await d.getByRole("button", { name: "Post response", exact: true }).count(),
    0,
  );
  await scan(d);
  await capture(d, "donor-feedback");
  await link(d, "Disputes");
  await d.getByRole("link", { name: "Review dispute", exact: true }).waitFor();
  await capture(d, "donor-disputes");
  await d.getByRole("link", { name: "Review dispute", exact: true }).click();
  await fill(d, "quantity", "7");
  await fill(
    d,
    "reason",
    "The packaging was included in our initial measurement. We agree with the recipient’s net weight.",
  );
  await click(d, "Propose correction");
  await d
    .getByText("Awaiting the other organization", { exact: true })
    .waitFor();
  await scan(d);
  await capture(d, "correction-history", [1440, 390]);
  await r
    .getByRole("link", { name: "View associated handover", exact: true })
    .click();
  await click(r, "Accept 7 kg");
  await r
    .getByRole("heading", { name: "Verified collection", exact: true })
    .waitFor();
  await link(d, "Disputes");
  await d
    .getByRole("heading", {
      name: "No disputes match these filters",
      exact: true,
    })
    .waitFor();
  await field(d, "status").selectOption("VERIFIED");
  await click(d, "Apply filters");
  await d.getByRole("link", { name: "View resolution", exact: true }).waitFor();
  await capture(d, "resolved-disputes", [1440]);
  const after = await call(donor, `/reservations/${b.id}`);
  assert.equal(after.evidence.verifiedQty, 7);
  assert.equal(after.evidence.donorQty, 8);
  assert.equal(after.evidence.recipientQty, 7);
  assert.equal((await call(recipient, "/me/feedback")).items[0].overall, 2);
  // A failed fetch is recoverable and does not expose a previous page's data.
  await d.route("**/api/me/feedback?*", (route) => route.abort());
  await link(d, "Feedback");
  await d.getByRole("button", { name: "Try again", exact: true }).waitFor();
  await d.unroute("**/api/me/feedback?*");
  await click(d, "Try again");
  await d.locator(".feedbackCard").waitFor();
  console.log(
    "PASS keyboard ratings, Not applicable, immutable feedback and response, private summary, dispute proposal and acceptance, history, empty/error states, accessibility and 320/390/1440px layouts",
  );
});
