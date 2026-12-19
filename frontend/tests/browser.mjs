import {
  page,
  login,
  field,
  fill,
  link,
  click,
  btn,
  run,
  shot,
  browser,
  url,
} from "./helpers.mjs";
import { parse } from "csv-parse/sync";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { env } from "./test-env.mjs";
const marker = Date.now().toString(36);
const batch = " (batch " + new Date().toTimeString().slice(0, 8) + ")";
const date = (minutes) => {
  const d = new Date(Date.now() + minutes * 60000);
  return new Date(+d - d.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
};
const see = (p, text) =>
  p
    .getByText(text, { exact: typeof text === "string" })
    .first()
    .waitFor();
const choose = (p, name, value) => field(p, name).selectOption(value);
const key = async (p, name) => {
  await btn(p, name).focus();
  await p.keyboard.press("Enter");
};
async function access() {
  const a = await page(390);
  await link(a, "Request an organization account");
  for (const [k, v] of Object.entries({
    name: "Test coordinator",
    email: marker + "@example.test",
    password: env.DEMO_PASSWORD,
    organizationName:
      "Riverside Community Food Redistribution Network and Shared Kitchen " +
      marker,
    contact: "Synthetic desk",
    area: "Central",
  }))
    await fill(a, k, v);
  await a.locator("input[value=RECIPIENT]").check();
  await click(a, "Submit application");
  await see(a, /waiting for review/);
  const r = await page();
  await login(r, "reviewer");
  await r.locator(".application").filter({ hasText: marker }).press("Enter");
  await key(r, "Reject application");
  await fill(r, "reason", "Independent check pending");
  await r.keyboard.press("Escape");
  await r.locator("[role=dialog]").waitFor({ state: "hidden" });
  assert.ok(
    await btn(r, "Reject application").evaluate(
      (el) => el === document.activeElement,
    ),
  );
  await key(r, "Reject application");
  await key(r, "Confirm rejection");
  await see(r, /Rejected/);
  await click(a, "Check status");
  await see(a, "Independent check pending");
  await click(a, "Sign out");
  await a.goBack();
  await field(a, "password").waitFor();
  assert.equal(await a.locator("header").count(), 0);
  console.log(
    "PASS registration, keyboard rejection, Escape, status, logout and Back",
  );
  await a.close();
  await r.close();
}
async function publish(d, name, unit, n) {
  await link(d, "Listings");
  await link(d, "New listing");
  await fill(d, "name", name);
  await choose(d, "category", "BAKERY");
  await choose(d, "unit", unit);
  await fill(d, "quantity", n);
  await fill(d, "preparedAt", date(-30));
  await fill(d, "deadline", date(170));
  await fill(d, "bestBefore", date(250));
  await fill(d, "storage", "Keep sealed and dry.");
  await d.getByText("Declare specific allergens").click();
  for (const v of ["MILK", "SOY", "WHEAT", "SESAME"])
    await d.locator("input[value=" + v + "]").check();
  await fill(d, "address", "Synthetic pickup desk");
  await click(d, "Save draft");
  await click(d, "Edit listing");
  await fill(d, "bestBefore", "");
  const patch = d.waitForRequest((r) => r.method() === "PATCH");
  await click(d, "Save changes");
  assert.deepEqual(Object.keys((await patch).postDataJSON()).sort(), [
    "bestBefore",
    "version",
  ]);
  await click(d, "Publish listing");
  await d.locator(".AVAILABLE").waitFor();
}
async function offer(p, name, n) {
  await link(p, "Find food");
  await click(p, "Search and filter");
  await fill(p, "q", name);
  await click(p, "Apply filters");
  await p
    .locator(".offer")
    .filter({ hasText: name })
    .getByRole("link")
    .first()
    .click();
  await fill(p, "quantity", n);
  await fill(p, "proposedAt", date(40));
  await field(p, "quantity").focus();
  for (
    let i = 0;
    i < 16 &&
    !(await btn(p, /^Reserve /).evaluate(
      (el) => el === document.activeElement,
    ));
    i++
  )
    await p.keyboard.press("Tab");
  assert.ok(
    await btn(p, /^Reserve /).evaluate((el) => el === document.activeElement),
  );
}
async function booking(p, name) {
  await link(p, "Pickups");
  await p
    .locator("article.booking")
    .filter({ hasText: name })
    .filter({ hasText: "Reserved" })
    .first()
    .getByRole("link")
    .click();
}
async function handover(d, r, name, n, m, stale) {
  await booking(d, name);
  if (stale) {
    const second = await page();
    await login(second, "donor");
    await booking(second, name);
    await btn(second, /^Accept /).waitFor();
    await fill(d, "proposedAt", date(55));
    await click(d, "Propose another time");
    await see(d, "Waiting for a reply");
    await click(second, /^Accept /);
    await see(second, /Pickup changed/);
    await second.close();
    await click(r, "Refresh");
    await click(r, /^Accept /);
    await btn(r, "Reveal pickup code").waitFor();
    await click(d, "Refresh");
  } else {
    await click(d, /^Accept /);
    await field(d, "code").waitFor();
    await click(r, "Refresh");
  }
  const command = r.waitForRequest((req) => req.url().endsWith("/code"));
  await click(r, "Reveal pickup code");
  const code = await r.locator(".code").innerText();
  assert.ok(/^\d{6}$/.test(code));
  const pickup = (await command).url().split("/").at(-2);
  const id = r.url().split("/").at(-1);
  assert.notEqual(pickup, id);
  await fill(d, "code", code);
  await fill(d, "quantity", n);
  await click(d, "Record collection");
  await see(d, /You recorded/);
  await click(r, "Refresh");
  await see(r, "Record what you received");
  assert.equal(await field(r, "quantity").inputValue(), "");
  assert.equal(await r.locator(".code").count(), 0);
  await fill(r, "quantity", m);
  if (n !== m) await fill(r, "note", "Weighed again");
  await click(r, "Submit receipt");
  if (n !== m) {
    await see(r, "Quantities differ");
    await fill(r, "quantity", n);
    await fill(r, "reason", "Review first measurement");
    await click(r, "Propose correction");
    await see(r, /Revision 1/);
    await click(d, "Refresh");
    await fill(d, "quantity", m);
    await fill(d, "reason", "Agreed on reweighing");
    await click(d, "Counter with this amount");
    await see(d, /Revision 2/);
    await click(r, "Refresh");
    await click(r, "Accept " + m + " kg");
  }
  await see(r, "Verified collection");
  await click(d, "Refresh");
  await see(d, "Verified collection");
  console.log(
    "PASS verified",
    n === m ? "match" : "revision 2",
    "distinct pickup and reservation IDs",
  );
}
async function race(d, r, w, name) {
  await publish(d, name, "KG", "10");
  await Promise.all([offer(r, name, "7"), offer(w, name, "7")]);
  const keys = [],
    results = [];
  for (const p of [r, w])
    await p.route("**/reservations", async (route) => {
      const req = route.request();
      if (req.method() !== "POST") return route.continue();
      const key = req.headers()["idempotency-key"];
      const response = await route.fetch();
      results.push(response.status());
      if (response.status() === 201) {
        keys.push(key);
        if (keys.length === 1) return route.abort("failed");
      }
      return route.fulfill({ response });
    });
  await Promise.all([r.keyboard.press("Enter"), w.keyboard.press("Enter")]);
  const winner = await Promise.race(
    [r, w].map(async (p) => {
      await btn(p, "Retry same reservation").waitFor();
      return p;
    }),
  );
  const loser = winner === r ? w : r;
  await see(loser, /Offer updated/);
  await loser.screenshot({
    path:
      "../docs/evidence/screens/conflict-" +
      loser.viewportSize().width +
      ".png",
  });
  assert.equal(await field(loser, "quantity").inputValue(), "7");
  await click(winner, "Retry same reservation");
  await see(winner, /Reserved .*waiting/);
  assert.deepEqual(results.sort(), [201, 201, 409]);
  assert.ok(keys[0] && keys[0] === keys[1]);
  await click(loser, "I reviewed the updated offer");
  await btn(loser, "I reviewed the updated offer").waitFor({ state: "hidden" });
  await fill(loser, "quantity", "3");
  await click(loser, "Reserve 3 kg");
  await click(loser, "Cancel reservation");
  await fill(loser, "reason", "Changed capacity");
  await click(loser, "Confirm cancellation");
  await see(loser, "Cancelled");
  for (const p of [r, w]) await p.unroute("**/reservations");
  await link(d, "Listings");
  await d
    .locator("article.stock")
    .filter({ hasText: name })
    .getByText("3 kg", { exact: true })
    .waitFor();
  console.log(
    "PASS lost response replay, 7+7 race, spare 3 cancelled and restored",
  );
  return winner;
}
async function swagger() {
  const p = await browser.newPage();
  await p.goto("http://127.0.0.1:8080/swagger-ui/index.html");
  await p.locator(".opblock").nth(36).waitFor();
  assert.equal(await p.locator(".opblock").count(), 37);
  const me = p.locator("#operations-Access-getMe");
  await me.locator(".opblock-summary").click();
  await me.getByText("Try it out").click();
  const response = p.waitForResponse(
    (r) => new URL(r.url()).pathname === "/api/me",
    { timeout: 5000 },
  );
  await me.getByText("Execute", { exact: true }).click();
  assert.equal((await response).status(), 401);
  console.log("PASS Swagger 37 operations and /api/me");
  await p.close();
}
await run(async () => {
  await swagger();
  await access();
  const dContext = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    }),
    d = await dContext.newPage(),
    r = await page(390),
    w = await page(320);
  d.setDefaultTimeout(9000);
  await d.goto(url + "/login");
  await field(d, "password").waitFor();
  await w.clock.install();
  await Promise.all([login(d, "donor"), login(r, "north"), login(w, "west")]);
  const loaf = "Multigrain rolls" + batch;
  await publish(d, loaf, "PIECE", "12");
  await offer(w, loaf, "1");
  await w.keyboard.press("Enter");
  await click(w, "Cancel reservation");
  await fill(w, "reason", "Schedule changed");
  await click(w, "Confirm cancellation");
  await see(w, "Cancelled");
  await offer(r, loaf, "3");
  await r.keyboard.press("Enter");
  await see(r, /Reserved .*waiting/);
  await handover(d, r, loaf, "3", "3", false);
  const name = "Seeded bread" + batch;
  const winner = await race(d, r, w, name);
  await handover(d, winner, name, "7", "6", true);
  await click(d, /Inbox/);
  await d.getByText("Mark as read").first().click();
  await see(d, /^Read ·/);
  await d.keyboard.press("Escape");
  await d.locator(".inboxPanel").waitFor({ state: "hidden" });
  const report = d.waitForResponse(
    (r) => new URL(r.url()).pathname === "/api/reports/impact",
  );
  await link(d, "Reports");
  await d.locator("table").first().waitFor();
  const response = await report;
  const json = await response.json();
  await choose(d, "category", "PACKAGED");
  await d.route("**/impact.csv?*", (route) => route.abort(), { times: 1 });
  await click(d, "Download CSV");
  await see(d, /Connection interrupted/);
  const csvResponse = d.waitForResponse((r) =>
    new URL(r.url()).pathname.endsWith("/impact.csv"),
  );
  const download = d.waitForEvent("download");
  await click(d, "Download CSV");
  const csv = readFileSync(await (await download).path(), "utf8");
  assert.equal(
    new URL((await csvResponse).url()).search,
    new URL(response.url()).search,
  );
  const rows = parse(csv, { columns: true, skip_empty_lines: true });
  assert.equal(rows.length, 2);
  for (const [i, row] of rows.entries()) {
    assert.equal(Object.keys(row).length, 11);
    for (const [k, v] of Object.entries(row)) {
      const expected = json.rows[i][k];
      assert.equal(
        expected === undefined
          ? ""
          : typeof expected === "number"
            ? Number(v)
            : v,
        expected ?? "",
      );
      if (expected === undefined) assert.equal(v, "");
      else assert.ok(v.length > 0);
    }
  }
  // A recipient with a cancelled booking has neither inventory metrics nor an average.
  const since = w.waitForResponse(
    (r) => new URL(r.url()).pathname === "/api/reports/impact",
  );
  await link(w, "Reports");
  await since;
  await choose(w, "status", "CANCELLED");
  const filtered = w.waitForResponse((r) =>
    r.url().includes("status=CANCELLED"),
  );
  await click(w, "Apply");
  const subset = await (await filtered).json();
  assert.ok(subset.rows.length);
  const recipientDownload = w.waitForEvent("download");
  await click(w, "Download CSV");
  const recipientRows = parse(
    readFileSync(await (await recipientDownload).path(), "utf8"),
    { columns: true },
  );
  assert.equal(recipientRows.length, subset.rows.length);
  for (const [index, row] of recipientRows.entries()) {
    for (const [column, value] of Object.entries(row)) {
      const expected = subset.rows[index][column];
      if (expected === undefined) assert.equal(value, "");
      else
        assert.equal(
          typeof expected === "number" ? Number(value) : value,
          expected,
        );
    }
    for (const key of ["listedQty", "expiredQty", "avgMinutesToCollection"])
      assert.equal(row[key], "");
  }
  await d.reload();
  await d.locator("table").first().waitFor();
  assert.equal(new URL(d.url()).pathname, "/reports");
  const stored = await d.evaluate(() =>
    localStorage.getItem("foodbridge.session.v1"),
  );
  assert.ok(stored && !stored.includes(env.DEMO_PASSWORD));
  const secondTab = await dContext.newPage();
  await secondTab.goto(url + "/donor");
  await secondTab.locator("header").waitFor();
  assert.equal(new URL(secondTab.url()).pathname, "/donor");
  await click(secondTab, "Sign out");
  await field(secondTab, "password").waitFor();
  await field(d, "password").waitFor();
  assert.equal(
    await d.evaluate(() => localStorage.getItem("foodbridge.session.v1")),
    null,
  );
  await d.goBack();
  await field(d, "password").waitFor();
  assert.equal(await d.locator("table").count(), 0);
  await dContext.close();
  await w.clock.fastForward(31 * 60000);
  await see(w, /session expired/);
  console.log(
    "PASS inbox, CSV failure and retry, reload persistence, new-tab restore, cross-tab logout, expiry",
  );
});
