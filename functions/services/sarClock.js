"use strict";

// The SAR clock while a request waits for the requester's reply (server copy of src/modules/governance/sarClock.js: keep the two in step; a test compares them).
// The clock stops only when the requester was asked for proof of identity, proof of authority or what exactly is wanted (ICO right of access guidance, 8 December 2025).
// While it is stopped the due date moves on one day for every day waited, so a stopped SAR is not reminded about or called overdue because of the wait.

const PAUSING_REASONS = ["identity", "authority", "clarify"];
const pausesClock = (reasons) => (Array.isArray(reasons) ? reasons : []).some((r) => PAUSING_REASONS.includes(r));

const asDate = (value) => {
  if (!value) return null;
  const d = typeof value.toDate === "function" ? value.toDate() : value instanceof Date ? value : typeof value === "object" && value.seconds !== undefined ? new Date(value.seconds * 1000) : typeof value === "object" && value._seconds !== undefined ? new Date(value._seconds * 1000) : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
};
const pad = (n) => String(n).padStart(2, "0");
// the calendar day in London (the practice's own day), "yyyy-mm-dd"
const dayOf = (value) => {
  const d = asDate(value);
  if (!d) return "";
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(d).map((p) => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
};
const dayNo = (day) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(day || "")); return m ? Math.round(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 86400000) : null; };
const plusDays = (date, days) => { const d = new Date(date); d.setUTCDate(d.getUTCDate() + days); return d; };

function clockFrom(sar) {
  if (sar?.status !== "awaiting_response") return "";
  if (dayNo(sar.awaitingClockFrom) !== null) return sar.awaitingClockFrom;
  return pausesClock(sar.awaitingReasons) && dayNo(sar.awaitingAskedOn) !== null ? sar.awaitingAskedOn : "";
}
const clockStopped = (sar) => clockFrom(sar) !== "";
function daysStopped(from, until) {
  const a = dayNo(from); const b = dayNo(until);
  return a === null || b === null ? 0 : Math.max(1, b - a + 1);
}
// The due date to use: the stored one, or while the clock is stopped, that plus the days waited so far.
function sarDue(sar, now = new Date()) {
  const stored = sar?.dueDate || sar?.due_date;
  const from = clockFrom(sar);
  if (!from) return stored;
  const base = asDate(stored);
  return base ? plusDays(base, daysStopped(from, dayOf(now))) : stored;
}

module.exports = { PAUSING_REASONS, pausesClock, clockFrom, clockStopped, daysStopped, sarDue };
