import axios, { type InternalAxiosRequestConfig } from "axios";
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
  getSession: () => S["Session"] | undefined,
  accept: (session: S["Session"]) => void,
  expire: () => void,
  getSignal: () => AbortSignal,
  unavailable: () => void,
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
    withCredentials: true,
  });
  let refreshing: Promise<S["Session"]> | undefined;
  let refreshingSignal: AbortSignal | undefined;
  const refresh = () => {
    const signal = getSignal();
    if (refreshing && refreshingSignal === signal) return refreshing;
    const run = async () => {
      if (signal.aborted) throw new Issue("Session changed.");
      const result = await http.post<S["Session"]>("/auth/refresh", undefined, { signal });
      if (signal.aborted || signal !== getSignal()) throw new Issue("Session changed.");
      accept(result.data);
      return result.data;
    };
    const request = Promise.resolve(navigator.locks
      ? navigator.locks.request("foodbridge-session", { signal }, run)
      : run());
    refreshing = request;
    refreshingSignal = signal;
    void request.then(() => {
      if (refreshing === request) refreshing = undefined;
    }, () => {
      if (refreshing === request) refreshing = undefined;
    });
    return request;
  };
  http.interceptors.request.use((config) => {
    config.signal ??= getSignal();
    if (config.url?.startsWith("/auth/")) {
      config.headers.delete("Authorization");
      config.headers.set("X-FoodBridge-Session", "1");
    } else {
      const session = getSession();
      if (session) config.headers.set("Authorization", "Bearer " + session.accessToken);
      else config.headers.delete("Authorization");
    }
    return config;
  });
  http.interceptors.response.use(
    (r) => r,
    async (e) => {
      const config = e.config as (InternalAxiosRequestConfig & { sessionRetried?: boolean }) | undefined;
      if (config && !config.signal?.aborted && getSession() &&
          !config.url?.startsWith("/auth/") && e.response?.status === 401) {
        if (config.sessionRetried) { expire(); throw problem(e); }
        config.sessionRetried = true;
        try {
          // A late 401 for an older token must not start another refresh.
          if (config.headers.get("Authorization") === "Bearer " + getSession()?.accessToken)
            await refresh();
          if (config.signal?.aborted) throw new Issue("Session changed.");
          return await http.request(config);
        } catch (error) {
          if (!config.signal?.aborted) {
            if (problem(error).status === 401) expire();
            else unavailable();
          }
          throw problem(error);
        }
      }
      throw problem(e);
    },
  );
  const get = <T>(path: string, q?: Query, search?: AbortSignal) =>
    http
      .get<T>(path, {
        signal: search ? AbortSignal.any([search, getSignal()]) : getSignal(),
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
    restore: refresh,
    logoutSession: () => axios.post(new URL("auth/logout", base.href + "/").href, undefined, {
      timeout: 90000, withCredentials: true, headers: { "X-FoodBridge-Session": "1" },
    }),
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
      if (getSignal().aborted) return;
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
