import axios from "axios";
import type { components } from "./schema";
export type S = components["schemas"];
export type Account = S["Account"];
export type Lot = S["OwnListing"];
export type Offer = S["Offer"];
export type Booking = S["Booking"];
export type Query = Record<string, string | string[] | number | undefined>;
export function params(values: Query) {
  const p = new URLSearchParams();
  for (const [key, value] of Object.entries(values))
    for (const v of Array.isArray(value) ? value : [value])
      if (v !== undefined && v !== "") p.append(key, String(v));
  return p;
}
export class Issue extends Error {
  constructor(
    message: string,
    public field = "",
    public status = 0,
  ) {
    super(message);
  }
}
export function problem(e: unknown) {
  if (e instanceof Issue) return e;
  if (axios.isAxiosError<S["Problem"]>(e)) {
    const r = e.response;
    if (!r)
      return new Issue(
        "Connection interrupted. Check the current record before retrying.",
        "",
        503,
      );
    const detail = r.data?.fieldErrors?.[0];
    const message =
      r.status === 429
        ? "Too many attempts. Try again in " +
          (r.headers["retry-after"] || 60) +
          " seconds."
        : r.status === 403
          ? "Your account does not have access to this task."
          : r.status === 404
            ? "This record is unavailable or no longer shared with you."
            : detail?.message ||
              r.data?.message ||
              "Unable to complete this request. Please try again.";
    return new Issue(message, detail?.field, r.status);
  }
  return new Issue("Unable to complete this request. Please try again.");
}
export function client(
  session: S["Session"] | undefined,
  expire: () => void,
  signal: AbortSignal,
) {
  const base = new URL(import.meta.env.VITE_API_URL || "/api", location.origin);
  if (
    (base.origin !== location.origin && base.protocol !== "https:") ||
    base.pathname !== "/api" ||
    base.username ||
    base.password ||
    base.search ||
    base.hash
  )
    throw Error("Use /api or the configured HTTPS API ending in /api");
  const http = axios.create({
    baseURL: base.href,
    allowAbsoluteUrls: false,
    timeout: 90000,
    signal,
    headers: session ? { Authorization: "Bearer " + session.accessToken } : {},
  });
  http.interceptors.response.use(
    (r) => r,
    (e) => {
      if (!signal.aborted && session && e.response?.status === 401) expire();
      throw problem(e);
    },
  );
  const get = <T>(path: string, q?: Query, search?: AbortSignal) =>
    http
      .get<T>(path, {
        signal: search ? AbortSignal.any([search, signal]) : signal,
        params: params(q || {}),
      })
      .then((r) => r.data);
  const post = <T>(path: string, data: unknown, key?: string) =>
    http
      .post<T>(path, data, { headers: key ? { "Idempotency-Key": key } : {} })
      .then((r) => r.data);
  const patch = <T>(path: string, data?: unknown) =>
    http.patch<T>(path, data).then((r) => r.data);
  const put = <T>(path: string, data: unknown) =>
    http.put<T>(path, data).then((r) => r.data);
  const lot = (id: number) => "/listings/" + id;
  const book = (id: number) => "/reservations/" + id;
  const pickup = (id: number) => "/pickups/" + id;
  return {
    login: (v: S["Credentials"]) => post<S["Session"]>("/auth/login", v),
    register: async (v: S["Registration"]) => {
      const r = await http.post<Account>("/auth/register", v);
      if (r.status !== 201)
        throw new Issue("Check your application before continuing.");
      return r.data;
    },
    me: () => get<Account>("/me"),
    queue: (page: number) =>
      get<S["ApplicationPage"]>("/review/organizations", { page }),
    decide: (id: number, v: S["Decision"]) =>
      post<S["Organization"]>("/review/organizations/" + id + "/decision", v),
    inventory: (q: Query, s: AbortSignal) =>
      get<S["OwnListingPage"]>("/me/listings", q, s),
    templates: (s?: AbortSignal) =>
      get<S["DonationTemplate"][]>("/me/templates", undefined, s),
    createTemplate: (v: S["TemplateInput"]) =>
      post<S["DonationTemplate"]>("/me/templates", v),
    updateTemplate: (id: number, v: S["TemplateInput"]) =>
      put<S["DonationTemplate"]>("/me/templates/" + id, v),
    deleteTemplate: (id: number) =>
      http.delete("/me/templates/" + id).then(() => undefined),
    discover: (q: Query, s: AbortSignal) =>
      get<S["OfferPage"]>("/listings", q, s),
    listing: (id: number) => get<S["ListingDetail"]>(lot(id)),
    draft: (v: S["ListingInput"]) => post<Lot>("/listings", v),
    edit: (id: number, v: S["ListingPatch"]) => patch<Lot>(lot(id), v),
    publish: (id: number, version: number) =>
      post<Lot>(lot(id) + "/publish", { version }),
    close: (id: number, v: S["Reason"]) => post<Lot>(lot(id) + "/close", v),
    reserve: (id: number, v: S["Reserve"], key: string) =>
      post<Booking>(lot(id) + "/reservations", v, key),
    bookings: (q: Query, s?: AbortSignal) =>
      get<S["BookingPage"]>("/reservations", q, s),
    booking: (id: number) => get<Booking>(book(id)),
    feedback: (q: Query, s?: AbortSignal) =>
      get<S["FeedbackPage"]>("/me/feedback", q, s),
    feedbackSummary: () => get<S["FeedbackSummary"]>("/me/feedback/summary"),
    submitFeedback: (id: number, v: S["FeedbackInput"]) =>
      post<S["Feedback"]>(pickup(id) + "/feedback", v),
    respondToFeedback: (id: number, response: string) =>
      post<S["Feedback"]>("/feedback/" + id + "/response", { response }),
    disputes: (q: Query, s?: AbortSignal) =>
      get<S["BookingPage"]>("/me/disputes", q, s),
    corrections: (id: number, page: number) =>
      get<S["CorrectionPage"]>(book(id) + "/corrections", { page }),
    slot: (id: number, v: S["SlotAction"]) =>
      patch<Booking>(book(id) + "/pickup-slot", v),
    cancel: (id: number, v: S["Reason"]) =>
      post<Booking>(book(id) + "/cancel", v),
    issue: (id: number, version: number) =>
      post<S["CodeReceipt"]>(pickup(id) + "/code", { version }),
    collect: (id: number, v: S["Collection"]) =>
      post<Booking>(pickup(id) + "/confirm-collection", v),
    verify: (id: number, v: S["Receipt"]) =>
      post<Booking>(pickup(id) + "/verify", v),
    correct: (id: number, v: S["CorrectionInput"]) =>
      post<Booking>(pickup(id) + "/corrections", v),
    accept: (id: number, revision: number, version: number) =>
      post<Booking>(pickup(id) + "/corrections/" + revision + "/accept", {
        version,
      }),
    inbox: (page: number) => get<S["Inbox"]>("/notifications", { page }),
    read: (id: number) => patch<S["Notice"]>("/notifications/" + id + "/read"),
    report: (q: Query) => get<S["Impact"]>("/reports/impact", q),
    csv: async (q: Query) => {
      // Keep Axios JSON decoding available for Problem responses on this route.
      const r = await http.get<string>("/reports/impact.csv", {
        params: params(q),
      });
      if (
        typeof r.data !== "string" ||
        !/^text\/csv\b/i.test(String(r.headers["content-type"]))
      )
        throw new Issue("Download unavailable. Retry the CSV export.");
      if (signal.aborted) return;
      const a = document.createElement("a");
      a.href = URL.createObjectURL(
        new Blob([r.data], { type: "text/csv;charset=utf-8" }),
      );
      a.download = "foodbridge-impact.csv";
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    },
  };
}
