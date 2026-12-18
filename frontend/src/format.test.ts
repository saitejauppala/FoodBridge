import { describe, it, expect } from "vitest";
import {
  amount,
  allowed,
  changes,
  donationTemplate,
  interval,
  qty,
  proposed,
  password,
  home,
} from "./format";
import { params, type S } from "./api";
describe("quantities", () => {
  it.each([
    "0",
    "0.0011",
    "-1",
    "1.0000",
    "1e2",
    "1000000000",
    "1,000",
    "NaN",
    "Infinity",
  ])("rejects %s", (v) => expect(() => amount(v, "KG")).toThrow());
  it("preserves the boundaries", () => {
    expect(qty(amount("0.001", "KG"), "KG")).toBe("0.001 kg");
    expect(amount("999999999.999", "KG")).toBe(999999999.999);
    expect(() => amount("0.5", "PIECE")).toThrow();
    expect(() => amount("4", "PIECE", 3)).toThrow();
  });
  it("keeps template-only details out of date-bound listing fields", () => {
    const input = donationTemplate(
      {
        templateName: "Morning bakery",
        name: "Sourdough",
        description: "Daily bread surplus",
        category: "BAKERY",
        storage: "Keep chilled",
        area: "Central",
        address: "11 Demo Place",
      },
      amount("5", "KG"),
      "KG",
      ["WHEAT"],
    );
    expect(input).toMatchObject({
      templateName: "Morning bakery",
      name: "Sourdough",
      description: "Daily bread surplus",
      quantity: 5,
      allergens: ["WHEAT"],
    });
    expect(input).not.toHaveProperty("deadline");
    expect(input).not.toHaveProperty("preparedAt");
    expect(input).not.toHaveProperty("bestBefore");
  });
});
it("keeps passwords intact and applies both bounds", () => {
  expect(password("   spaces remain  ")).toBe("   spaces remain  ");
  expect(() => password("🙂".repeat(11))).toThrow();
  expect(() => password("🙂".repeat(19))).toThrow();
  expect(password("🙂".repeat(18))).toHaveLength(36);
});
it("sends repeated exclusion keys", () => {
  expect(
    params({ excludeAllergens: ["SOY", "MILK"], page: 0, area: "" }).toString(),
  ).toBe("excludeAllergens=SOY&excludeAllergens=MILK&page=0");
});
it("uses one local midnight after the last date and checks actual duration", () => {
  expect(interval("2024-01-01", "2024-12-31").to).toEqual(
    new Date(2025, 0, 1).toISOString(),
  );
  expect(() => interval("2024-01-01", "2025-01-01")).toThrow();
  expect(() => interval("2024-02-02", "2024-01-01")).toThrow();
  const deadline = "2099-01-01T10:00";
  expect(() => proposed(deadline, new Date(deadline).toISOString())).toThrow();
});
it("sends minimal patches with explicit date clearing", () => {
  const input: S["ListingInput"] = {
    name: "Fruit",
    category: "PRODUCE",
    unit: "KG",
    quantity: 10,
    preparedAt: "2025-01-01T12:00Z",
    deadline: "2025-01-01T16:00Z",
    storage: "Chilled",
    area: "Central",
    allergens: ["UNKNOWN"],
    address: "Test location",
  };
  const old: S["OwnListing"] = {
    ...input,
    version: 4,
    id: 1,
    state: "DRAFT",
    remaining: 0,
    updatedAt: input.preparedAt,
    termsVersion: 0,
  };
  expect(changes(old, input)).toEqual({ version: 4 });
  expect(
    changes({ ...old, bestBefore: input.deadline }, { ...input, quantity: 9 }),
  ).toEqual({ version: 4, quantity: 9, bestBefore: null });
});
it("rechecks protected return destinations by decision and role", () => {
  const a: S["Account"] = {
    role: "RECIPIENT",
    email: "member@example.test",
    name: "Member",
    id: 5,
    organization: {
      id: 4,
      name: "Org",
      area: "Central",
      type: "RECIPIENT",
      decision: "APPROVED",
    },
  };
  expect(home(a)).toBe("/discover");
  expect(allowed(a, "/pickups/4")).toBe(true);
  expect(allowed(a, "/feedback")).toBe(true);
  expect(allowed(a, "/disputes")).toBe(false);
  expect(allowed({ ...a, role: "DONOR" }, "/disputes/4")).toBe(true);
  expect(allowed({ ...a, role: "DONOR" }, "/disputes/0")).toBe(false);
  expect(allowed({ ...a, organization: undefined }, "/feedback")).toBe(false);
  for (const path of [
    "//example.test",
    "/donor",
    "/review",
    "/discover/../review",
    "/pickups/0",
    "/discover/new",
  ])
    expect(allowed(a, path)).toBe(false);
  expect(allowed({ ...a, organization: undefined }, "/reports")).toBe(false);
});
