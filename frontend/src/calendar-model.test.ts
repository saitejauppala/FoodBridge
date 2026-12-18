import { describe, expect, it } from "vitest";
import type { Booking, Query, S } from "./api";
import {
  allBookings,
  bookingStates,
  bookingTime,
  calendarFile,
  localDateKey,
} from "./calendar-model";

function booking(
  id: number,
  status: Booking["status"] = "PICKUP_CONFIRMED",
): Booking {
  return {
    id,
    listing: {
      id: 8,
      name: "Seasonal produce",
      category: "PRODUCE",
      unit: "KG",
      preparedAt: "2026-01-01T10:00:00Z",
      deadline: "2026-01-03T10:00:00Z",
      storage: "Chilled",
      allergens: [],
      area: "Central",
    },
    donorName: "Donor Organization",
    recipientName: "Recipient Organization",
    quantity: 3,
    status,
    proposedAt: "2026-01-02T10:00:00Z",
    proposedBy: "DONOR",
    pickup: {
      id: 18,
      scheduledAt: "2026-01-02T11:00:00Z",
      collectedAt: "2026-01-02T10:15:00Z",
    },
    actions: [],
    createdAt: "2026-01-01T10:00:00Z",
    updatedAt: "2026-01-01T10:00:00Z",
    version: 1,
  };
}

describe("pickup calendar model", () => {
  it("maps every backend booking state to a distinct user-facing status", () => {
    expect(Object.keys(bookingStates).sort()).toEqual(
      [
        "RESERVED",
        "PICKUP_CONFIRMED",
        "COLLECTED",
        "VERIFIED",
        "CANCELLED",
        "EXPIRED",
        "DISPUTED",
      ].sort(),
    );
    expect(bookingStates).toMatchObject({
      RESERVED: { label: "Awaiting pickup agreement" },
      PICKUP_CONFIRMED: { label: "Confirmed pickup" },
      COLLECTED: { label: "Collection recorded" },
      VERIFIED: { label: "Verified handover" },
      CANCELLED: { label: "Cancelled" },
      EXPIRED: { label: "Expired" },
      DISPUTED: { label: "Disputed handover" },
    });
    expect(
      new Set(Object.values(bookingStates).map((state) => state.className))
        .size,
    ).toBe(7);
  });

  it("uses local dates around UTC midnight and milestone times for completed pickups", () => {
    expect(localDateKey("2026-01-01T00:30:00Z", "America/Los_Angeles")).toBe(
      "2025-12-31",
    );
    expect(localDateKey("2026-01-01T00:30:00Z", "Asia/Kolkata")).toBe(
      "2026-01-01",
    );
    expect(bookingTime(booking(1, "COLLECTED"))).toBe("2026-01-02T10:15:00Z");
    expect(bookingTime(booking(2, "RESERVED"))).toBe("2026-01-02T10:00:00Z");
    expect(bookingTime(booking(3, "PICKUP_CONFIRMED"))).toBe(
      "2026-01-02T11:00:00Z",
    );
  });

  it("loads every page and rejects a reservation list that changes mid-load", async () => {
    const pages = [
      {
        items: Array.from({ length: 50 }, (_, index) => booking(index + 1)),
        page: 0,
        size: 50,
        total: 51,
      },
      {
        items: [booking(51)],
        page: 1,
        size: 50,
        total: 51,
      },
    ] as S["BookingPage"][];
    const load = async (query: Query) => pages[Number(query.page)];
    await expect(
      allBookings(load, new AbortController().signal),
    ).resolves.toHaveLength(51);
    await expect(
      allBookings(
        async (query) =>
          Number(query.page) === 0
            ? pages[0]
            : { ...pages[1], items: [booking(1)] },
        new AbortController().signal,
      ),
    ).rejects.toThrow("Reservations changed");
  });

  it("exports only a confirmed upcoming pickup with UTC time and generic details", () => {
    const upcoming = booking(7);
    upcoming.pickup = {
      id: 18,
      scheduledAt: "2027-01-02T03:04:05Z",
    };
    upcoming.address = "Private address";
    upcoming.contact = "Private phone";
    const result = calendarFile(upcoming, new Date("2026-12-01T00:00:00Z"));
    expect(result).toContain("BEGIN:VCALENDAR\r\nVERSION:2.0");
    expect(result).toContain("DTSTART:20270102T030405Z");
    expect(result).toContain("SUMMARY:FoodBridge pickup");
    expect(result).not.toContain("Private address");
    expect(result).not.toContain("Private phone");
    expect(result).not.toContain("Seasonal produce");
    expect(result).not.toContain("Donor Organization");
    expect(result.replaceAll("\r\n ", "")).toContain(
      "does not automatically update",
    );
    expect(
      result
        .split("\r\n")
        .every((line) => new TextEncoder().encode(line).length <= 75),
    ).toBe(true);
    expect(() =>
      calendarFile(booking(8, "RESERVED"), new Date("2026-12-01T00:00:00Z")),
    ).toThrow("Only confirmed upcoming pickups");
  });
});
