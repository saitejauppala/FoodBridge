import { Issue, type S } from "./api";
export const categories = [
  "PREPARED",
  "PRODUCE",
  "BAKERY",
  "PACKAGED",
  "OTHER",
];
export const states = ["DRAFT", "AVAILABLE", "ALLOCATED", "CLOSED", "EXPIRED"];
export const statuses = [
  "RESERVED",
  "PICKUP_CONFIRMED",
  "COLLECTED",
  "DISPUTED",
  "VERIFIED",
  "CANCELLED",
  "EXPIRED",
];
export const allergens = [
  "MILK",
  "EGG",
  "FISH",
  "SHELLFISH",
  "TREE_NUT",
  "PEANUT",
  "WHEAT",
  "SOY",
  "SESAME",
] as const;
export function label(v: string) {
  return v[0] + v.slice(1).replaceAll("_", " ").toLowerCase();
}
export const unit = (u: string, n?: number) =>
  u === "KG" ? "kg" : n === 1 ? "piece" : "pieces";
export const qty = (n: number, u: string) =>
  n.toLocaleString("en-US", { maximumFractionDigits: 3 }) + " " + unit(u, n);
export function amount(
  v: string,
  u: string,
  max = 999999999.999,
  field = "quantity",
) {
  if (
    !/^\d+(\.\d{1,3})?$/.test(v) ||
    Number(v) <= 0 ||
    Number(v) > max ||
    (u === "PIECE" && !Number.isInteger(Number(v)))
  )
    throw new Issue(
      "Enter a positive " +
        (u === "PIECE"
          ? "whole number"
          : "amount with up to three decimal places") +
        " up to " +
        qty(max, u) +
        ".",
      field,
    );
  return Number(v);
}
export function password(p: string) {
  if (
    !p.trim() ||
    [...p].length < 12 ||
    new TextEncoder().encode(p).length > 72
  )
    throw new Issue("Use 12–72 characters within 72 UTF-8 bytes.", "password");
  return p;
}
export const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
export const stamp = (time: string) =>
  new Date(time).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    timeZone: zone,
    timeZoneName: "short",
  });
export function local(d: Date) {
  return new Date(+d - d.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
}
export function instant(raw: string, field: string) {
  const d = new Date(raw);
  if (!Number.isFinite(+d) || local(d) !== raw.slice(0, 16))
    throw new Issue("Choose a valid local date and time.", field);
  return d.toISOString();
}
export function proposed(raw: string, deadline: string) {
  const v = instant(raw, "proposedAt");
  if (Date.parse(v) <= Date.now() || Date.parse(v) >= Date.parse(deadline))
    throw new Issue(
      "Choose a future pickup before the deadline.",
      "proposedAt",
    );
  return v;
}
export function interval(from: string, to: string) {
  const a = new Date(from + "T00:00"),
    b = new Date(to + "T00:00");
  b.setDate(b.getDate() + 1);
  if (!(+b > +a && +b - +a <= 366 * 86400000))
    throw new Issue("Choose an inclusive period of 1 to 366 days.", "to");
  return { from: a.toISOString(), to: b.toISOString() };
}
export function changes(
  old: S["OwnListing"],
  data: S["ListingInput"],
): S["ListingPatch"] {
  return {
    version: old.version,
    ...Object.fromEntries(
      Object.entries(data).filter(
        ([k, v]) =>
          JSON.stringify(old[k as keyof typeof old]) !== JSON.stringify(v),
      ),
    ),
    ...(old.bestBefore && !data.bestBefore ? { bestBefore: null } : {}),
  };
}
export function donationTemplate(
  v: Record<string, string>,
  quantity: number,
  unit: S["Unit"],
  declared: string[],
): S["TemplateInput"] {
  return {
    templateName: v.templateName.trim(),
    name: v.name.trim(),
    description: v.description.trim(),
    category: v.category as S["Category"],
    quantity,
    unit,
    storage: v.storage.trim(),
    allergens: declared as S["Allergens"],
    area: v.area.trim(),
    address: v.address.trim(),
  };
}
export function home(a: S["Account"]) {
  return a.role === "REVIEWER"
    ? "/review"
    : a.organization?.decision !== "APPROVED"
      ? "/status"
      : a.role === "DONOR"
        ? "/donor"
        : "/discover";
}
export function allowed(a: S["Account"], path: string) {
  const dest = home(a);
  if (dest === path) return true;
  const id = path.split("/")[2];
  if (id && !["new", "templates"].includes(id) && !Number.isSafeInteger(Number(id))) return false;
  if (dest !== "/donor" && dest !== "/discover") return false;
  return (
    /^\/(pickups(\/[1-9]\d*)?|reports|feedback)$/.test(path) ||
    (dest === "/donor" && /^\/disputes(\/[1-9]\d*)?$/.test(path)) ||
    (path === "/donor/templates" && dest === "/donor") ||
    (path === dest + "/new" && dest === "/donor") ||
    (path.startsWith(dest + "/") &&
      /^[1-9]\d*$/.test(path.slice(dest.length + 1)))
  );
}
