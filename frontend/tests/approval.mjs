import {
  page,
  login,
  field,
  fill,
  click,
  link,
  btn,
  run,
  shot,
} from "./helpers.mjs";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
await run(async () => {
  const p = await page(390),
    r = await page();
  await fill(p, "email", "pending@example.test");
  await fill(p, "password", randomUUID());
  await click(p, "Sign in");
  await p.getByText(/incorrect/).waitFor();
  assert.ok((await field(p, "email").inputValue()).endsWith("@example.test"));
  await login(p, "pending");
  await btn(p, "Check status").waitFor();
  await login(r, "reviewer");
  const sample = r
    .locator(".application")
    .filter({ hasText: "New Neighbours" });
  await sample.press("Enter");
  await btn(r, "Approve organization").press("Enter");
  await btn(r, "Confirm approval").press("Enter");
  await r.getByText("No applications are waiting for review.").waitFor();
  await click(p, "Check status");
  await p.locator(".offer").first().waitFor();
  await link(p, "Reports");
  await p.locator(".empty").waitFor();
  await shot(p, "empty", 390, true);
  await click(p, "Sign out");
  await p.goBack();
  await field(p, "password").waitFor();
  assert.equal(await p.locator("table,header").count(), 0);
  console.log(
    "PASS invalid credentials, approval, empty queue, getMe, empty report and private history",
  );
});
