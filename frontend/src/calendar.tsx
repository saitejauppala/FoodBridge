import { useMemo, useState } from "react";
import { Alert, Button } from "@mui/material";
import { Link } from "react-router-dom";
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Download,
} from "lucide-react";
import type { Booking } from "./api";
import {
  allBookings,
  bookingStates,
  bookingTime,
  calendarFile,
  localDateKey,
} from "./calendar-model";
import { qty, stamp } from "./format";
import { Heading, Load, useData, useDesk } from "./ui";

const stateNames = Object.keys(bookingStates) as Booking["status"][];
const upcomingStatuses = new Set<Booking["status"]>([
  "RESERVED",
  "PICKUP_CONFIRMED",
]);
const weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const noBookings: Booking[] = [];

function dateLabel(key: string) {
  const [year, month, day] = key.split("-").map(Number);
  return new Date(year, month - 1, day).toLocaleDateString(undefined, {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

function monthLabel(date: Date) {
  return date.toLocaleDateString(undefined, { month: "long", year: "numeric" });
}

function eventDate(booking: Booking) {
  return localDateKey(bookingTime(booking));
}

function DownloadEvent({ booking }: { booking: Booking }) {
  const [error, setError] = useState("");
  function download() {
    setError("");
    try {
      const file = new Blob([calendarFile(booking)], {
        type: "text/calendar;charset=utf-8",
      });
      const url = URL.createObjectURL(file);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = "foodbridge-pickup.ics";
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (issue) {
      setError(
        issue instanceof Error
          ? issue.message
          : "Unable to create the calendar file. Try again.",
      );
    }
  }
  return (
    <>
      <Button
        variant="outlined"
        startIcon={<Download size={17} />}
        onClick={download}
      >
        Add to calendar (.ics)
      </Button>
      <p className="calendar-export-note">
        Exported events do not automatically update if pickup details change.
      </p>
      {error && <Alert severity="error">{error}</Alert>}
    </>
  );
}

function StatusMark({ booking }: { booking: Booking }) {
  const state = bookingStates[booking.status];
  return (
    <span className={"calendar-status " + state.className}>{state.label}</span>
  );
}

function EventButton({
  booking,
  selected,
  onClick,
}: {
  booking: Booking;
  selected?: boolean;
  onClick: () => void;
}) {
  const proposed = booking.status === "RESERVED";
  return (
    <button
      type="button"
      className={"calendar-event " + bookingStates[booking.status].className}
      aria-pressed={selected}
      aria-label={
        booking.listing.name +
        ", " +
        (proposed ? "proposed" : "pickup") +
        " " +
        stamp(bookingTime(booking)) +
        ", " +
        bookingStates[booking.status].label
      }
      onClick={onClick}
    >
      <span className="calendar-event-time">
        {new Date(bookingTime(booking)).toLocaleTimeString(undefined, {
          hour: "2-digit",
          minute: "2-digit",
        })}
      </span>
      <span className="calendar-event-name">{booking.listing.name}</span>
    </button>
  );
}

function EventDetails({
  booking,
  partner,
}: {
  booking?: Booking;
  partner: string;
}) {
  if (!booking)
    return (
      <section className="paper calendar-details">
        <h2>Pickup details</h2>
        <p>Select a pickup date or event to see its details.</p>
      </section>
    );
  const proposed = booking.status === "RESERVED";
  return (
    <section className="paper calendar-details">
      <h2>Pickup details</h2>
      <h3>{booking.listing.name}</h3>
      <StatusMark booking={booking} />
      <dl>
        <div>
          <dt>Reserved quantity</dt>
          <dd>{qty(booking.quantity, booking.listing.unit)}</dd>
        </div>
        <div>
          <dt>{proposed ? "Proposed pickup time" : "Pickup time"}</dt>
          <dd>{stamp(booking.pickup?.scheduledAt || booking.proposedAt)}</dd>
        </div>
        <div>
          <dt>Organization</dt>
          <dd>{partner}</dd>
        </div>
        {booking.pickup?.collectedAt && (
          <div>
            <dt>Collection recorded</dt>
            <dd>{stamp(booking.pickup.collectedAt)}</dd>
          </div>
        )}
        {booking.evidence?.verifiedAt && (
          <div>
            <dt>Handover verified</dt>
            <dd>{stamp(booking.evidence.verifiedAt)}</dd>
          </div>
        )}
      </dl>
      <Button
        component={Link}
        to={"/pickups/" + booking.id}
        variant="contained"
      >
        Open pickup details
      </Button>
      {booking.status === "PICKUP_CONFIRMED" &&
        Date.parse(booking.pickup?.scheduledAt || "") > Date.now() && (
          <DownloadEvent booking={booking} />
        )}
    </section>
  );
}

export function Calendar() {
  const { api, user } = useDesk();
  const data = useData(
    "pickup-calendar",
    (signal) => allBookings((query, s) => api.bookings(query, s), signal),
    true,
  );
  const now = new Date();
  const [month, setMonth] = useState(
    () => new Date(now.getFullYear(), now.getMonth(), 1),
  );
  const [selectedDate, setSelectedDate] = useState(() => localDateKey(now));
  const [selectedId, setSelectedId] = useState<number>();
  const [statusFilter, setStatusFilter] = useState("");
  const bookings = data.value || noBookings;
  const visible = useMemo(
    () =>
      bookings.filter(
        (booking) => !statusFilter || booking.status === statusFilter,
      ),
    [bookings, statusFilter],
  );
  const byDate = useMemo(() => {
    const map = new Map<string, Booking[]>();
    for (const booking of visible) {
      const key = eventDate(booking);
      map.set(key, [...(map.get(key) || []), booking]);
    }
    for (const day of map.values())
      day.sort(
        (a, b) => Date.parse(bookingTime(a)) - Date.parse(bookingTime(b)),
      );
    return map;
  }, [visible]);
  const selectedEvents = byDate.get(selectedDate) || [];
  const selected =
    selectedEvents.find((booking) => booking.id === selectedId) ||
    selectedEvents[0];
  const partner =
    user?.role === "DONOR"
      ? selected?.recipientName || ""
      : selected?.donorName || "";
  const upcoming = useMemo(
    () =>
      visible
        .filter(
          (booking) =>
            upcomingStatuses.has(booking.status) &&
            Date.parse(bookingTime(booking)) > Date.now(),
        )
        .sort(
          (a, b) => Date.parse(bookingTime(a)) - Date.parse(bookingTime(b)),
        ),
    [visible],
  );
  const firstDay = new Date(month.getFullYear(), month.getMonth(), 1);
  const gridStart = new Date(
    firstDay.getFullYear(),
    firstDay.getMonth(),
    1 - ((firstDay.getDay() + 6) % 7),
  );
  const days = Array.from({ length: 42 }, (_, index) => {
    const day = new Date(
      gridStart.getFullYear(),
      gridStart.getMonth(),
      gridStart.getDate() + index,
    );
    return { day, key: localDateKey(day) };
  });
  const weeks = Array.from({ length: 6 }, (_, index) =>
    days.slice(index * 7, index * 7 + 7),
  );

  function showDay(key: string) {
    setSelectedDate(key);
    setSelectedId(undefined);
  }
  function showBooking(booking: Booking) {
    const key = eventDate(booking);
    const [year, monthNo] = key.split("-").map(Number);
    setMonth(new Date(year, monthNo - 1, 1));
    setSelectedDate(key);
    setSelectedId(booking.id);
  }
  function moveMonth(amount: number) {
    const next = new Date(month.getFullYear(), month.getMonth() + amount, 1);
    setMonth(next);
    showDay(localDateKey(next));
  }
  function today() {
    const current = new Date();
    setMonth(new Date(current.getFullYear(), current.getMonth(), 1));
    showDay(localDateKey(current));
  }

  if (!data.value) return <Load {...data} />;
  return (
    <>
      <Heading
        title="Pickup calendar"
        sub={`${upcoming.length} upcoming pickup${upcoming.length === 1 ? "" : "s"} · Times shown in your local timezone`}
      >
        <CalendarDays size={23} aria-hidden="true" />
      </Heading>
      <div className="calendar-layout">
        <section
          className="paper calendar-main"
          aria-label="Monthly pickup calendar"
        >
          <div className="calendar-toolbar">
            <div className="calendar-month">
              <Button
                aria-label="Previous month"
                onClick={() => moveMonth(-1)}
                startIcon={<ChevronLeft size={18} />}
              >
                Previous
              </Button>
              <h2 aria-live="polite">{monthLabel(month)}</h2>
              <Button
                aria-label="Next month"
                onClick={() => moveMonth(1)}
                endIcon={<ChevronRight size={18} />}
              >
                Next
              </Button>
              <Button variant="outlined" onClick={today}>
                Today
              </Button>
            </div>
            <label className="calendar-filter">
              Filter by status
              <select
                value={statusFilter}
                onChange={(event) => setStatusFilter(event.target.value)}
              >
                <option value="">All statuses</option>
                {stateNames.map((status) => (
                  <option value={status} key={status}>
                    {bookingStates[status].label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div
            className="calendar-grid"
            role="grid"
            aria-label={monthLabel(month)}
          >
            <div className="calendar-weekdays" role="row">
              {weekdays.map((day) => (
                <span role="columnheader" key={day}>
                  {day}
                </span>
              ))}
            </div>
            {weeks.map((week, index) => (
              <div className="calendar-week" role="row" key={index}>
                {week.map(({ day, key }) => {
                  const isCurrentMonth = day.getMonth() === month.getMonth();
                  const dayEvents = byDate.get(key) || [];
                  return (
                    <div
                      className={
                        "calendar-day" +
                        (isCurrentMonth ? "" : " outside") +
                        (key === selectedDate ? " selected" : "")
                      }
                      role="gridcell"
                      key={key}
                    >
                      <button
                        className="calendar-day-number"
                        aria-label={dateLabel(key)}
                        aria-pressed={key === selectedDate}
                        onClick={() => showDay(key)}
                      >
                        {day.getDate()}
                      </button>
                      {dayEvents.slice(0, 3).map((booking) => (
                        <EventButton
                          key={booking.id}
                          booking={booking}
                          selected={booking.id === selected?.id}
                          onClick={() => showBooking(booking)}
                        />
                      ))}
                      {dayEvents.length > 3 && (
                        <button
                          className="calendar-more"
                          aria-label={
                            dayEvents.length -
                            3 +
                            " more pickups on " +
                            dateLabel(key)
                          }
                          onClick={() => showDay(key)}
                        >
                          +{dayEvents.length - 3} more
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
          <section
            className="calendar-mobile-agenda"
            aria-label="Selected day agenda"
          >
            <h2>{dateLabel(selectedDate)}</h2>
            {selectedEvents.length ? (
              selectedEvents.map((booking) => (
                <EventButton
                  key={booking.id}
                  booking={booking}
                  selected={booking.id === selected?.id}
                  onClick={() => setSelectedId(booking.id)}
                />
              ))
            ) : (
              <p>No pickups scheduled for this date.</p>
            )}
          </section>
          <div className="calendar-legend" aria-label="Pickup status legend">
            <h3>Status legend</h3>
            {stateNames.map((status) => (
              <span key={status}>
                <i
                  className={"legend-dot " + bookingStates[status].className}
                />
                {bookingStates[status].label}
              </span>
            ))}
          </div>
        </section>
        <aside className="calendar-aside">
          <EventDetails booking={selected} partner={partner} />
          <section className="paper upcoming-agenda">
            <h2>Upcoming pickups ({upcoming.length})</h2>
            {upcoming.length ? (
              upcoming.map((booking) => (
                <button
                  className="upcoming-item"
                  key={booking.id}
                  onClick={() => showBooking(booking)}
                >
                  <span>{stamp(bookingTime(booking))}</span>
                  <strong>{booking.listing.name}</strong>
                  <StatusMark booking={booking} />
                  {booking.status === "RESERVED" && (
                    <small>Proposed time · not yet confirmed</small>
                  )}
                </button>
              ))
            ) : (
              <p>No upcoming proposed or confirmed pickups.</p>
            )}
          </section>
        </aside>
      </div>
    </>
  );
}
