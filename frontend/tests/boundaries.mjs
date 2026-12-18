import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  page,
  shot,
  login,
  link,
  click,
  btn,
  fill,
  field,
  url,
  run,
} from "./helpers.mjs";
await run(async () => {
  const p = await page(320);
  await login(p, "donor");
  await link(p, "New listing");
  await fill(
    p,
    "name",
    "Whole grain bread with sunflower seeds and oats for the community kitchen",
  );
  await field(p, "category").selectOption("BAKERY");
  await fill(p, "quantity", "999999999.999");
  const date = (min) => {
    const d = new Date(Date.now() + min * 60000);
    return new Date(+d - d.getTimezoneOffset() * 60000)
      .toISOString()
      .slice(0, 16);
  };
  await fill(p, "preparedAt", date(-30));
  await fill(p, "deadline", date(90));
  await fill(p, "storage", "Keep in a sealed container.");
  await p.getByText("Declare specific allergens").click();
  for (const v of ["MILK", "SOY", "WHEAT", "SESAME", "TREE_NUT"])
    await p.locator("input[value=" + v + "]").check();
  await fill(p, "address", "Example collection desk");
  await click(p, "Save draft");
  await btn(p, "Publish listing").waitFor();
  await shot(p, "maximum", 320);
  await click(p, "Close listing");
  await fill(p, "reason", "End boundary check");
  await click(p, "Withdraw listing");
  await p.locator(".CLOSED").waitFor();
  await click(p, "Sign out");
  await login(p, "west");
  await p.locator(".offer").first().waitFor();
  await p.addScriptTag({
    content: readFileSync("node_modules/axe-core/axe.min.js", "utf8"),
  });
  const violations = await p.evaluate(async () =>
    (await window.axe.run()).violations.map((x) => x.id),
  );
  console.log("discovery accessibility", violations);
  assert.deepEqual(violations, []);
  await click(p, "Search and filter");
  await click(p, "More filters");
  await fill(p, "minQty", "1");
  await click(p, "Apply filters");
  await p.waitForFunction(
    () => document.activeElement?.getAttribute("name") === "unit",
  );
  await field(p, "unit").selectOption("KG");
  await p.locator("input[value=MILK]").check();
  await p.locator("input[value=EGG]").check();
  const request = p.waitForRequest((req) =>
    req.url().includes("excludeAllergens"),
  );
  await click(p, "Apply filters");
  assert.equal(
    new URL((await request).url()).searchParams.getAll("excludeAllergens")
      .length,
    2,
  );
  await p.locator(".offer").first().waitFor();
  await link(p, /View offer.*Garden/);
  await fill(p, "quantity", "0.0011");
  await fill(p, "proposedAt", date(20));
  await click(p, "Reserve");
  await p.waitForFunction(
    () => document.activeElement?.getAttribute("name") === "quantity",
  );
  let release;
  const blocked = new Promise((r) => {
    release = r;
  });
  await p.route(
    "**/api/reservations",
    async (r) => {
      await blocked;
      await r.abort();
    },
    { times: 1 },
  );
  await link(p, "Pickups");
  await p.getByText("Loading records…").waitFor();
  await shot(p, "loading", 320);
  release();
  await p.getByText(/Connection interrupted/).waitFor();
  await shot(p, "unavailable", 320);
  await click(p, "Try again");
  await p.locator("article.booking,.empty").first().waitFor();
  console.log(
    "PASS maximum, close, exclusions, focus, network failure and retry",
  );
  const profile = mkdtempSync(resolve("../.local/chrome-"));
  mkdirSync(profile + "/Default");
  writeFileSync(
    profile + "/Default/Preferences",
    JSON.stringify({
      partition: { default_zoom_level: { x: Math.log(2) / Math.log(1.2) } },
    }),
  );
  const context = await chromium.launchPersistentContext(profile, {
    channel: "chrome",
    headless: true,
    viewport: null,
    args: ["--window-size=1440,950", "--force-device-scale-factor=1"],
  });
  try {
    const z = context.pages()[0];
    await z.goto(url);
    await login(z, "north");
    await z.locator(".offer").first().waitFor();
    console.log(
      "Zoom",
      await z.evaluate(() => [devicePixelRatio, innerWidth, outerWidth]),
    );
    assert.equal(
      await z.evaluate(() => document.documentElement.scrollWidth - innerWidth),
      0,
    );
    await z.screenshot({ path: "../.local/zoom.png", fullPage: true });
    assert.equal(
      await z.evaluate(() => Math.round(devicePixelRatio * 100)),
      200,
    );
  } finally {
    await context.close();
  }
});
