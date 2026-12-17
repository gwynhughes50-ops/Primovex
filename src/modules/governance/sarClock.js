// The SAR clock while a request is waiting for the requester's reply. Pure: nothing here reads or writes anything.
//
// The law (UK GDPR, ICO right of access guidance, updated 8 December 2025): the one-month limit stops when the practice asks the requester to clarify WHAT INFORMATION they want, and the
// guidance says it stops "on the day you request clarification and resumes on the day after you receive it". The deadline then moves by the number of days it was stopped. A reply on the same
// day still counts as one day. Proof of identity or of authority is the same in effect: the time does not begin until it is received. Asking for anything else (the format, a fee, a general chase) does
// NOT stop the clock, and clarification must be genuinely needed and asked for as soon as possible.
// So the clock stops only when the reasons include proof of identity, proof of authority, or what exactly is wanted. "Something else" alone leaves it running.
//
// The register keeps working out the due date from the date stored on the SAR. While the clock is stopped, the due date moves on one day for every day waited (so a stopped SAR is never
// "overdue" or "due soon" because of the wait), and when the reply is recorded the new due date is saved for good.

export const PAUSING_REASONS = ["identity", "authority", "clarify"];
export const pausesClock = (reasons = []) => (Array.isArray(reasons) ? reasons : []).some((r) => PAUSING_REASONS.includes(r));

const asDate = (value) => {
  if (!value) return null;
  const d = value?.toDate ? value.toDate() : value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
};
const pad = (n) => String(n).padStart(2, "0");
const dayOf = (value) => { const d = asDate(value); return d ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` : ""; };
const dayNo = (day) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(day || "")); return m ? Math.round(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 86400000) : null; };
const ukDay = (day) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(day || "")); return m ? `${m[3]}/${m[2]}/${m[1]}` : ""; };
const plusDays = (date, days) => { const d = new Date(date); d.setDate(d.getDate() + days); return d; };

// The day the clock stopped ("yyyy-mm-dd"), or "" when it is running. A SAR waiting since before this was added has no stored day: its day asked is used.
export function clockFrom(sar) {
  if (sar?.status !== "awaiting_response") return "";
  if (dayNo(sar.awaitingClockFrom) !== null) return sar.awaitingClockFrom;
  return pausesClock(sar.awaitingReasons) && dayNo(sar.awaitingAskedOn) !== null ? sar.awaitingAskedOn : "";
}
export const clockStopped = (sar) => clockFrom(sar) !== "";

// Days stopped, counting the day it was asked and the day the reply came: 15 May to 18 May is 4 days, and a same-day reply is 1 day. Never less than 1.
export function daysStopped(from, until) {
  const a = dayNo(from); const b = dayNo(until);
  return a === null || b === null ? 0 : Math.max(1, b - a + 1);
}

// The due date to use in the register, the alerts and the reminders. While the clock is stopped it is the stored date plus the days waited so far; otherwise the stored date, untouched.
export function sarDue(sar, now = new Date()) {
  const stored = sar?.dueDate || sar?.due_date;
  const from = clockFrom(sar);
  if (!from) return stored;
  const base = asDate(stored);
  return base ? plusDays(base, daysStopped(from, dayOf(now))) : stored;
}

// What happens when the reply is recorded (or the SAR is moved on): the days stopped and the new due date to save. null when the clock was not stopped.
// receivedOn: "yyyy-mm-dd", the day the reply actually arrived (today when left out).
export function resumePlan({ before = {}, receivedOn = "", today = dayOf(new Date()) } = {}) {
  const from = clockFrom(before);
  if (!from) return null;
  const until = receivedOn || today;
  if (dayNo(until) === null) throw new Error("Give the day the reply was received.");
  if (until > today) throw new Error("That day is in the future. Use the day the reply actually arrived.");
  if (until < from) throw new Error("The reply cannot have arrived before the requester was asked.");
  const days = daysStopped(from, until);
  const base = asDate(before.dueDate || before.due_date);
  if (!base) return { days, from, until, oldDue: null, newDue: null, message: `The clock was stopped for ${days} day${days === 1 ? "" : "s"} (${ukDay(from)} to ${ukDay(until)}).` };
  const newDue = plusDays(base, days);
  return {
    days, from, until, oldDue: base, newDue,
    message: `The clock was stopped for ${days} day${days === 1 ? "" : "s"} (${ukDay(from)} to ${ukDay(until)}). The due date moved from ${ukDay(dayOf(base))} to ${ukDay(dayOf(newDue))}.`,
  };
}

// Words for the panel and the case, for a SAR that is waiting.
export function clockWords(sar, now = new Date()) {
  if (sar?.status !== "awaiting_response") return "";
  const from = clockFrom(sar);
  if (!from) return "The clock is still running: only asking for proof of identity, proof of authority or what exactly is wanted stops it.";
  const days = daysStopped(from, dayOf(now));
  return `The clock is stopped (since ${ukDay(from)}, ${days} day${days === 1 ? "" : "s"} so far). The due date moves on by the days waited when the reply is recorded.`;
}
