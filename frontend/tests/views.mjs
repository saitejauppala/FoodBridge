import { page, login, link, shot, run, click, btn } from "./helpers.mjs";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
await run(async () => {
  const p = await page();
  await shot(p, "login", 390, true);
  await shot(p, "login", 1440, true);
  await login(p, "north");
  await p.locator(".offer").first().waitFor();
  for (const w of [1440, 390, 320, 768, 1024])
    await shot(p, "discover", w, true);
  await link(p, /View offer.*Garden/);
  await btn(p, "Reserve").waitFor();
  await shot(p, "offer", 390, true);
  await shot(p, "offer", 1440, true);
  await link(p, "Reports");
  await p.locator(".chart,.empty").first().waitFor();
  await p.locator('select[name="category"]').selectOption("PACKAGED");
  await click(p, "Apply");
  await p.locator(".empty").waitFor();
  await shot(p, "empty", 390, true);
  await click(p, "Sign out");
  await login(p, "donor");
  await p.locator("article.stock").first().waitFor();
  for (const w of [1440, 390, 320, 768, 1024]) await shot(p, "donor", w, true);
  await link(p, "New listing");
  await shot(p, "new", 320);
  await shot(p, "new", 1440);
  await link(p, "Reports");
  await p.locator("table").first().waitFor();
  await shot(p, "reports", 1440, true);
  await shot(p, "reports", 320, true);
  await p.addScriptTag({
    content: readFileSync("node_modules/axe-core/axe.min.js", "utf8"),
  });
  const violations = await p.evaluate(async () =>
    (await window.axe.run()).violations.map(
      (x) => x.id + ":" + x.nodes[0].target,
    ),
  );
  assert.deepEqual(violations, []);
  console.log("PASS report accessibility scan");
  await p.getByRole("link", { name: "Pickups", exact: true }).press("Enter");
  await p.locator("article.booking,.empty").first().waitFor();
  await shot(p, "pickups", 1440, true);
  await shot(p, "pickups", 390, true);
});
