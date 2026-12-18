// Read-only checks. Do not log form values, response bodies or browser state.
import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const [site, backend, listing, reservation] = process.argv.slice(2);
for (const value of [site, backend].filter(Boolean)) {
  const url = new URL(value);
  assert.equal(value, url.origin);
  assert.ok(
    url.protocol === "https:" ||
      ["localhost", "127.0.0.1"].includes(url.hostname),
  );
}
assert.ok(site);
const paths = [
  "/login",
  "/register",
  "/status",
  "/review",
  "/donor",
  "/donor/new",
  "/discover",
  "/pickups",
  "/reports",
];
if (listing && reservation) {
  for (const id of [listing, reservation]) assert.match(id, /^[1-9]\d*$/);
  paths.push(
    "/donor/" + listing,
    "/discover/" + listing,
    "/pickups/" + reservation,
  );
}

const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const page = await browser.newPage();
  const errors = [];
  const assets = new Set();
  page.on("pageerror", (e) => errors.push(e.name));
  page.on("response", (r) => {
    const type = r.request().resourceType();
    if (["script", "stylesheet", "font"].includes(type)) {
      if (r.status() === 304) return;
      if (!r.ok() || r.headers()["content-type"]?.includes("text/html"))
        errors.push(type + " HTTP " + r.status());
      else assets.add(type);
    }
  });
  for (const path of ["/", ...paths]) {
    const res = await page.goto(site + path, { timeout: 90000 });
    assert.equal(res.status(), 200, path);
    await page.locator('input[name="password"]').waitFor();
    assert.match(await page.title(), /FoodBridge/);
    assert.equal(
      new URL(page.url()).pathname,
      path === "/register" ? path : "/login",
    );
    for (const width of [360, 390, 768, 1024, 1440, 1920]) {
      await page.setViewportSize({ width, height: 844 });
      await page.evaluate(() => document.fonts.ready);
      assert.ok(
        await page.evaluate(
          () =>
            document.documentElement.scrollWidth <= innerWidth &&
            document.querySelector('button[type="submit"]').offsetWidth > 0,
        ),
        path + " at " + width,
      );
    }
    const refresh = await page.reload();
    assert.equal(refresh.status(), 200);
    await page.locator('input[name="password"]').waitFor();
    console.log(
      "PASS",
      path,
      "direct navigation, anonymous routing, six widths, reload",
    );
  }
  const icon = await page.request.get(site + "/bridge.svg");
  assert.ok(icon.ok() && icon.headers()["content-type"].includes("image/svg"));
  assert.ok(assets.has("script") && assets.has("stylesheet"));
  assert.deepEqual(errors, []);
  console.log(
    "PASS title, JS, CSS and SVG. Sign-in enabled",
    await page.locator('button[type="submit"]').isEnabled(),
  );
  if (backend) {
    const api = page.request;
    const health = await api.get(backend + "/health", { timeout: 120000 });
    assert.equal(health.status(), 200);
    assert.equal((await health.body()).length, 0);
    for (const path of ["/api/me", "/swagger-ui/index.html", "/v3/api-docs"]) {
      assert.equal((await api.get(backend + path)).status(), 401);
    }
    for (const origin of [site, "https://unapproved.example.test"]) {
      for (const method of ["GET", "POST", "PATCH"]) {
        const res = await api.fetch(backend + "/api/listings", {
          method: "OPTIONS",
          headers: {
            Origin: origin,
            "Access-Control-Request-Method": method,
            "Access-Control-Request-Headers":
              "Authorization,Content-Type,Accept,Idempotency-Key",
          },
        });
        assert.equal(res.status(), origin === site ? 200 : 403);
        assert.equal(
          res.headers()["access-control-allow-origin"],
          origin === site ? site : undefined,
        );
      }
    }
    console.log("PASS readiness, protected routes, docs and CORS");
  }
} finally {
  await browser.close();
}
