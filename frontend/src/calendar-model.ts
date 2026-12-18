import { Issue, type Booking, type S, type Query } from "./api";

type BookingLoader = (
  query: Query,
  signal?: AbortSignal,
) => Promise<S["BookingPage"]>;

const pageSize = 50;

export async function allBookings(
  load: BookingLoader,
  signal: AbortSignal,
): Promise<Booking[]> {
  const bookings = new Map<number, Booking>();
  let page = 0;
  let total = 0;
  do {
    const result = await load({ page, size: pageSize }, signal);
    if (
      result.page !== page ||
      result.size !== pageSize ||
      !Number.isSafeInteger(result.total) ||
      result.total < 0 ||
      result.total < page * pageSize ||
      result.items.length !==
        Math.min(pageSize, Math.max(0, result.total - page * pageSize))
    )
      throw new Issue("The reservation list returned an invalid page.");
    total = result.total;
    for (const booking of result.items) {
      if (bookings.has(booking.id))
        throw new Issue(
          "Reservations changed while the calendar was loading. Refresh and try again.",
        );
      bookings.set(booking.id, booking);
    }
    if (result.items.length === 0 && bookings.size < total)
      throw new Issue(
        "The reservation list changed while loading. Refresh and try again.",
      );
    page++;
  } while (page * pageSize < total);
  if (bookings.size < total)
    throw new Issue(
      "The reservation list changed while loading. Refresh and try again.",
    );
  return [...bookings.values()];
}

export const bookingStates = {
  RESERVED: {
    label: "Awaiting pickup agreement",
    className: "awaiting",
  },
  PICKUP_CONFIRMED: {
    label: "Confirmed pickup",
    className: "confirmed",
  },
  COLLECTED: {
    label: "Collection recorded",
    className: "collected",
  },
  VERIFIED: {
    label: "Verified handover",
    className: "verified",
  },
  CANCELLED: {
    label: "Cancelled",
    className: "cancelled",
  },
  EXPIRED: {
    label: "Expired",
    className: "expired",
  },
  DISPUTED: {
    label: "Disputed handover",
    className: "disputed",
  },
} satisfies Record<
  S["Booking"]["status"],
  { label: string; className: string }
>;

export function bookingTime(booking: Booking): string {
  switch (booking.status) {
    case "RESERVED":
      return booking.proposedAt;
    case "PICKUP_CONFIRMED":
      return booking.pickup?.scheduledAt || booking.proposedAt;
    case "COLLECTED":
      return (
        booking.pickup?.collectedAt ||
        booking.pickup?.scheduledAt ||
        booking.proposedAt
      );
    case "VERIFIED":
      return (
        booking.evidence?.verifiedAt ||
        booking.pickup?.collectedAt ||
        booking.pickup?.scheduledAt ||
        booking.proposedAt
      );
    case "DISPUTED":
      return (
        booking.pickup?.collectedAt ||
        booking.pickup?.scheduledAt ||
        booking.proposedAt
      );
    case "CANCELLED":
    case "EXPIRED":
      return booking.pickup?.scheduledAt || booking.proposedAt;
  }
}

export function localDateKey(
  value: string | Date,
  timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone,
): string {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime()))
    throw new Issue("A reservation contains an invalid date.");
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((value) => value.type === type)?.value;
  const year = part("year"),
    month = part("month"),
    day = part("day");
  if (!year || !month || !day)
    throw new Issue("Unable to determine the local reservation date.");
  return `${year}-${month}-${day}`;
}

function utcStamp(value: string | Date): string {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime()))
    throw new Issue("A confirmed pickup contains an invalid date.");
  return date
    .toISOString()
    .replaceAll("-", "")
    .replaceAll(":", "")
    .replace(/\.\d{3}Z$/, "Z");
}

function uid(): string {
  if (typeof crypto.randomUUID === "function")
    return crypto.randomUUID() + "@foodbridge.local";
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return (
    [...bytes].map((value) => value.toString(16).padStart(2, "0")).join("") +
    "@foodbridge.local"
  );
}

function foldLine(line: string): string {
  let folded = "",
    current = "",
    bytes = 0;
  for (const character of line) {
    const length = new TextEncoder().encode(character).length;
    if (bytes + length > 75) {
      folded += current + "\r\n ";
      current = "";
      bytes = 1;
    }
    current += character;
    bytes += length;
  }
  return folded + current;
}

export function calendarFile(booking: Booking, now = new Date()): string {
  const scheduledAt = booking.pickup?.scheduledAt;
  if (
    booking.status !== "PICKUP_CONFIRMED" ||
    !scheduledAt ||
    Date.parse(scheduledAt) <= now.getTime()
  )
    throw new Issue("Only confirmed upcoming pickups can be exported.");

  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//FoodBridge//Pickup Calendar//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    "UID:" + uid(),
    "DTSTAMP:" + utcStamp(now),
    "DTSTART:" + utcStamp(scheduledAt),
    "SUMMARY:FoodBridge pickup",
    "DESCRIPTION:Confirmed pickup. This exported event does not automatically update if pickup details change.",
    "END:VEVENT",
    "END:VCALENDAR",
    "",
  ]
    .map(foldLine)
    .join("\r\n");
}
