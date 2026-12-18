import {
  page,
  login,
  link,
  shot,
  run,
  click,
  btn,
  field,
  fill,
} from "./helpers.mjs";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
const date = (minutes) => {
  const d = new Date(Date.now() + minutes * 60000);
  return new Date(+d - d.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
};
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
  const templateName = "Recurring bakery " + Date.now().toString(36);
  await link(p, "Templates");
  await click(p, "Create template");
  await fill(p, "templateName", templateName);
  await fill(p, "name", "Seeded sourdough");
  await fill(p, "description", "Daily surplus from the bakery.");
  await field(p, "category").selectOption("BAKERY");
  await fill(p, "quantity", "5");
  await fill(p, "storage", "Keep chilled.");
  await p.getByText("Declare specific allergens").click();
  await p.locator('input[name="specific"][value="WHEAT"]').check();
  await fill(p, "area", "Central");
  await fill(p, "address", "Synthetic bakery pickup desk");
  await click(p, "Save template");
  let templateCard = p
    .locator(".templateGrid article")
    .filter({ hasText: templateName });
  await templateCard.waitFor();
  await shot(p, "donor-templates", 1440, true);
  await shot(p, "donor-templates", 390, true);
  await p.locator('input[type="search"]').fill("not a saved template");
  await p.getByRole("heading", { name: "No matching templates" }).waitFor();
  await click(p, "Clear search");
  await templateCard.getByRole("button", { name: "Edit" }).click();
  const editedName = templateName + " edited";
  await fill(p, "templateName", editedName);
  await click(p, "Save changes");
  templateCard = p
    .locator(".templateGrid article")
    .filter({ hasText: editedName });
  await templateCard.waitFor();
  await templateCard.getByRole("button", { name: "Use template" }).click();
  assert.equal(await field(p, "preparedAt").inputValue(), "");
  assert.equal(await field(p, "deadline").inputValue(), "");
  assert.equal(await field(p, "name").inputValue(), "Seeded sourdough");
  await shot(p, "template-review", 390, true);
  await fill(p, "quantity", "4");
  await fill(p, "preparedAt", date(-30));
  await fill(p, "deadline", date(170));
  const draftRequest = p.waitForRequest(
    (request) =>
      request.method() === "POST" && request.url().endsWith("/api/listings"),
  );
  await click(p, "Save draft");
  assert.equal((await draftRequest).postDataJSON().quantity, 4);
  await p.locator(".DRAFT").waitFor();
  await link(p, "Templates");
  templateCard = p
    .locator(".templateGrid article")
    .filter({ hasText: editedName });
  await templateCard.getByRole("button", { name: "Delete" }).click();
  await click(p, "Delete template");
  await p.getByRole("heading", { name: "No templates yet" }).waitFor();
  console.log("PASS template create, search, edit, reviewed draft and delete");
  await link(p, "Listings");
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
