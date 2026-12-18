import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

if (process.env.FB_SYNTHETIC !== "1")
  throw Error("Run this browser test only with FB_SYNTHETIC=1.");
const { env } = await import("./test-env.mjs");
const profile = mkdtempSync(join(tmpdir(), "foodbridge-persistent-login-"));
let context;

const watchRestore = async (page) => {
  await page.addInitScript(() => {
    window.__watchAuthRestore = true;
    window.__loginFlash = false;
    new MutationObserver(() => {
      if (
        window.__watchAuthRestore &&
        document.querySelector('input[name="password"]')
      )
        window.__loginFlash = true;
    }).observe(document, { childList: true, subtree: true });
  });
};
const signIn = async (page) => {
  await page.goto("http://localhost:5173/login");
  await page.locator('[name="email"]').fill(env.REVIEWER_EMAIL);
  await page.locator('[name="password"]').fill(env.REVIEWER_PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.locator("header").waitFor();
};

try {
  context = await chromium.launchPersistentContext(profile, {
    channel: "chrome",
    headless: true,
    viewport: { width: 1280, height: 900 },
  });
  const first = await context.newPage();
  let protectedRequests = 0;
  await first.route("**/api/review/organizations**", async (route) => {
    protectedRequests++;
    if (protectedRequests === 1) {
      await route.fulfill({
        status: 401,
        contentType: "application/json",
        body: JSON.stringify({
          status: 401,
          code: "UNAUTHORIZED",
          message: "Expired test access token.",
          traceId: "test",
        }),
      });
    } else await route.continue();
  });
  await signIn(first);
  await first.getByRole("heading", { name: "Organization review" }).waitFor();
  assert.ok(protectedRequests >= 2, "401 should refresh and retry the request");
  const rotatedCookie = (await context.cookies()).find(
    (cookie) => cookie.name === "foodbridge_refresh",
  );
  assert.ok(rotatedCookie?.httpOnly, "refresh credential must be HttpOnly");
  assert.ok(rotatedCookie.value, "refresh credential should be present");
  assert.equal(await first.evaluate(() => localStorage.length), 0);
  assert.equal(await first.evaluate(() => sessionStorage.length), 0);

  await watchRestore(first);
  await first.reload();
  await first.locator("header").waitFor();
  assert.equal(await first.evaluate(() => window.__loginFlash), false);

  await context.close();
  context = await chromium.launchPersistentContext(profile, {
    channel: "chrome",
    headless: true,
    viewport: { width: 1280, height: 900 },
  });
  const reopened = await context.newPage();
  await watchRestore(reopened);
  await reopened.goto("http://localhost:5173/login");
  await reopened.locator("header").waitFor();
  assert.equal(await reopened.evaluate(() => window.__loginFlash), false);
  const screenshot = fileURLToPath(
    new URL("../../docs/evidence/screens/persistent-login-restored.png", import.meta.url),
  );
  mkdirSync(new URL("../../docs/evidence/screens/", import.meta.url), {
    recursive: true,
  });
  await reopened.screenshot({ path: screenshot, fullPage: true });

  const otherTab = await context.newPage();
  await watchRestore(otherTab);
  await otherTab.goto("http://localhost:5173/login");
  await otherTab.locator("header").waitFor();
  await reopened.getByRole("button", { name: "Sign out" }).click();
  await reopened.locator('[name="password"]').waitFor();
  await otherTab.locator('[name="password"]').waitFor();
  assert.equal(await otherTab.locator("header").count(), 0);
  console.log(
    "PASS refresh retry, HttpOnly cookie, no browser storage, reload, browser reopen and cross-tab logout",
  );
} finally {
  if (context) await context.close();
  rmSync(profile, { recursive: true, force: true });
}
