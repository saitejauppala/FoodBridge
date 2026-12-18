// Read-only checks. Do not log form values, response bodies or browser state.
import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const args = process.argv.slice(2);
const [site, backend, listing, reservation] = args.filter(
  (arg) => !arg.startsWith("--"),
);
const guarded = args.includes("--guarded");
const roles = args.includes("--roles");
assert.ok(
  !guarded || (!roles && !backend),
  "Use --guarded only before API configuration",
);
for (const value of [site, backend].filter(Boolean)) {
  const url = new URL(value);
  assert.equal(value, url.origin);
  assert.ok(
    url.protocol === "https:" ||
      ["localhost", "127.0.0.1"].includes(url.hostname),
  );
}
assert.ok(site);
if (roles && !backend) {
  assert.ok(
    ["localhost", "127.0.0.1"].includes(new URL(site).hostname),
    "Provide the verified backend origin for cloud login checks",
  );
}
if (roles && backend && new URL(site).protocol === "https:") {
  assert.equal(new URL(backend).protocol, "https:");
}
const paths = [
  "/login",
  "/register",
  "/status",
  "/review",
  "/donor",
  "/donor/new",
  "/discover",
  "/pickups",
  "/feedback",
  "/disputes",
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
    if (guarded || backend || roles) {
      const submit = page.locator('button[type="submit"]');
      assert.equal(
        await submit.isEnabled(),
        !guarded,
        "Account submission state",
      );
      assert.equal(
        await page.getByText(/Account access is unavailable/).isVisible(),
        guarded,
      );
    }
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
  if (guarded)
    console.log(
      "PASS setup notice and disabled submission on login and registration",
    );
  if (roles) {
    const { DEMO_PASSWORD, REVIEWER_EMAIL, REVIEWER_PASSWORD } = process.env;
    assert.ok(
      DEMO_PASSWORD &&
        REVIEWER_EMAIL?.endsWith("@example.test") &&
        REVIEWER_PASSWORD &&
        DEMO_PASSWORD !== REVIEWER_PASSWORD,
      "Missing synthetic demo credentials",
    );
    const api = backend || site;
    for (const [email, password, destination] of [
      ["donor@example.test", DEMO_PASSWORD, "/donor"],
      ["north@example.test", DEMO_PASSWORD, "/discover"],
      [REVIEWER_EMAIL, REVIEWER_PASSWORD, "/review"],
    ]) {
      const context = await browser.newContext({ serviceWorkers: "block" });
      try {
        // Restrict the test to site assets, API reads, preflight and the login POST.
        await context.route("**/*", (route) => {
          const request = route.request();
          const url = new URL(request.url());
          const allowed =
            (url.origin === site && request.method() === "GET") ||
            (url.origin === api &&
              url.pathname.startsWith("/api/") &&
              (request.method() === "GET" ||
                request.method() === "OPTIONS" ||
                (request.method() === "POST" &&
                  url.pathname === "/api/auth/login")));
          return allowed ? route.continue() : route.abort();
        });
        const tab = await context.newPage();
        await tab.goto(site + "/login");
        assert.equal(new URL(tab.url()).origin, site);
        await tab.locator('input[name="email"]').fill(email);
        await tab.locator('input[name="password"]').fill(password);
        const [response] = await Promise.all([
          tab.waitForResponse(
            (r) =>
              r.url() === api + "/api/auth/login" &&
              r.request().method() === "POST",
            { timeout: 95000 },
          ),
          tab.locator('button[type="submit"]').click(),
        ]);
        assert.equal(response.status(), 200);
        await tab.waitForURL(site + destination);
        await tab.getByRole("button", { name: "Sign out" }).click();
        await tab.waitForURL(site + "/login");
        console.log("PASS browser login, role landing and logout", destination);
      } catch {
        // Playwright errors can contain filled values and request details.
        throw new Error("Browser authentication failed for " + destination);
      } finally {
        await context.close();
      }
    }
  }
} finally {
  await browser.close();
}
