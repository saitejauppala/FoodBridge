import { chromium } from "playwright-core";
import { parseEnv } from "node:util";
import { readFileSync, mkdirSync } from "node:fs";
import assert from "node:assert/strict";
const env = parseEnv(readFileSync("../.env", "utf8"));
export const url = "http://localhost:5173";
const dir = "../docs/evidence/screens";
mkdirSync(dir, { recursive: true });
export const browser = await chromium.launch({
  channel: "chrome",
  headless: true,
});
export const errors = [];
export const field = (p, key) =>
  p.locator('[name="' + key + '"]:visible').first();
export const fill = (p, key, value) => field(p, key).fill(value);
export const btn = (p, name) =>
  p.getByRole("button", { name, exact: typeof name === "string" });
export const click = (p, name) => btn(p, name).click();
export const link = (p, name) =>
  p
    .getByRole("link", { name, exact: typeof name === "string" })
    .first()
    .click();
export async function page(width = 1440) {
  const p = await browser.newPage({ viewport: { width, height: 900 } });
  p.setDefaultTimeout(9000);
  p.on("pageerror", (e) => {
    errors.push(e.name);
    console.log("browser error", e.name, e.message.slice(0, 70));
  });
  p.on("response", (r) => {
    if (r.status() >= 400 && r.url().includes("/api/"))
      console.log(
        "HTTP",
        r.request().method(),
        new URL(r.url()).pathname,
        r.status(),
      );
  });
  await p.goto(url + "/login");
  await field(p, "password").waitFor();
  return p;
}
export async function login(p, name) {
  await fill(
    p,
    "email",
    name === "reviewer" ? env.REVIEWER_EMAIL : name + "@example.test",
  );
  await fill(
    p,
    "password",
    name === "reviewer" ? env.REVIEWER_PASSWORD : env.DEMO_PASSWORD,
  );
  await field(p, "password").press("Enter");
  await p.locator("header").waitFor();
}
export async function shot(p, name, width = 1440, persist = false) {
  await p.setViewportSize({ width, height: width < 768 ? 844 : 900 });
  await p.evaluate(() => document.fonts.ready);
  await p.evaluate(
    () =>
      new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
  );
  const extra = await p.evaluate(
    () => document.documentElement.scrollWidth - innerWidth,
  );
  console.log(name, width, "overflow", extra);
  await p.screenshot({
    path: (persist ? dir : "../.local") + "/" + name + "-" + width + ".png",
    fullPage: true,
    animations: "disabled",
  });
  assert.equal(extra, 0);
}
export async function run(fn) {
  try {
    await fn();
    assert.equal(errors.length, 0);
  } catch (e) {
    console.error(
      e.name,
      e.stack
        .replace(/.*(?:waiting for|locator\.).*/g, "")
        .split("\n")
        .filter((l) => l.includes(".mjs:"))
        .slice(0, 4)
        .join("\n"),
    );
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
}
