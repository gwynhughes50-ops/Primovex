// The SAR register's own logic, kept apart from the screens and the database so it can be tested: spotting a request that has probably been entered twice, how a completion date is checked,
// and the order the register is shown in. Pure: nothing here reads or writes anything.

// A SAR is finished when it has been Sent (or archived). "Completed" is the step before: the work is done but it has not gone yet, so it stays on the live list with its due date until
// someone presses Sent. Requests completed before the Sent step existed have no awaitingSend mark: they are already finished and stay in the completed pile.
import { clockFrom, clockWords, pausesClock, sarDue } from "./sarClock.js";

export const isAwaitingSend = (sar) => sar?.status === "completed" && sar?.awaitingSend === true;
export const isDone = (sar) => sar?.status === "archived" || sar?.status === "sent" || (sar?.status === "completed" && sar?.awaitingSend !== true);

const asDate = (value) => {
  if (!value) return null;
  const d = value?.toDate ? value.toDate() : value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
};
const pad = (n) => String(n).padStart(2, "0");
// the calendar day as the practice sees it (the person's own day, not UTC), "yyyy-mm-dd"
export const localDay = (value) => { const d = asDate(value); return d ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` : ""; };
// a "yyyy-mm-dd" from a date box, as a date at midday that same day, so it never slips to the day before or after
export const dayAtNoon = (day) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(day || "")); return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0) : null; };

// ---- awaiting a response ----
// Between Quality Check and Completed there is a stage for when the team has asked the requester for something more (proof of identity, proof of authority, what exactly is wanted) and is waiting for the
// reply. The SAR stays open and keeps its due date: only the person can move the date, in the details. How long it has waited, and how many times it has been asked, are kept like the concerns
// screen keeps "with them since", so a reply that never comes is seen and chased.
export const AWAITING = "awaiting_response";
export const ASK_REASONS = [
  { key: "identity", label: "Proof of identity" },
  { key: "authority", label: "Proof of authority or consent" },
  { key: "clarify", label: "What exactly is wanted" },
  { key: "other", label: "Something else" },
];
export const isAwaitingResponse = (sar) => sar?.status === AWAITING;
const AWAIT_RETURN = ["assigned", "in_progress", "quality_check"];
export const AWAIT_FIELDS = ["awaitingAskedOn", "awaitingReasons", "awaitingRounds", "awaitingFromStatus", "awaitingClockFrom"];
const ukDate = (day) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(day || "")); return m ? `${m[3]}/${m[2]}/${m[1]}` : ""; };
const reasonWords = (keys = []) => { const names = ASK_REASONS.filter((r) => keys.includes(r.key)).map((r) => r.label.toLowerCase()); return names.length ? names.join(", ") : "more information"; };
const whole = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

// whole days from the day it was asked to today
export function waitingDays(sar, now = new Date()) {
  const asked = dayAtNoon(sar?.awaitingAskedOn);
  if (!asked) return null;
  const a = Math.round(new Date(asked.getFullYear(), asked.getMonth(), asked.getDate()).getTime() / 86400000);
  return Math.max(0, dayNumber(now) - a);
}

// What is wrong with the date it was asked ("" when nothing): a real day, not in the future, not before the request was received.
export function askProblem({ askedOn = "", receivedDate = "", today = localDay(new Date()) } = {}) {
  if (!dayAtNoon(askedOn)) return "Give the day the requester was asked.";
  if (askedOn > today) return "That day is in the future. The requester has to have been asked already.";
  if (receivedDate && askedOn < String(receivedDate)) return "The requester cannot have been asked before the request was received.";
  return "";
}

// Putting a SAR into (or asking again while in) Awaiting response. Throws a sentence for the person when it cannot be.
// Returns { set, activity }: the fields to save and the line for the timeline.
export function awaitingPlan({ before = {}, askedOn = "", reasons = [], today = localDay(new Date()) } = {}) {
  if (["sent", "archived"].includes(before.status) || (before.status === "completed" && before.awaitingSend !== true)) throw new Error("This SAR is already finished, so there is nothing to wait for.");
  const problem = askProblem({ askedOn, receivedDate: localDay(before.receivedDate), today });
  if (problem) throw new Error(problem);
  const again = isAwaitingResponse(before);
  const keys = ASK_REASONS.filter((r) => reasons.includes(r.key)).map((r) => r.key);
  const rounds = (again ? Number(before.awaitingRounds) || 1 : 0) + 1;
  // The clock stops on the first day the requester was asked for identity, authority or what is wanted, and stays stopped while still waiting (asking again does not restart it).
  const stoppedFrom = again && clockFrom(before) ? clockFrom(before) : pausesClock(keys) ? askedOn : "";
  const clockLine = stoppedFrom ? ` The time limit is stopped from ${ukDate(stoppedFrom)}; the due date moves on by the days waited when the reply is recorded.` : " This does not stop the time limit: only asking for proof of identity, proof of authority or what exactly is wanted does.";
  return {
    set: { awaitingAskedOn: askedOn, awaitingReasons: keys, awaitingRounds: rounds, ...(stoppedFrom ? { awaitingClockFrom: stoppedFrom } : {}), awaitingFromStatus: again ? before.awaitingFromStatus || "in_progress" : AWAIT_RETURN.includes(before.status) ? before.status : "in_progress" },
    activity: { title: again ? "Asked again" : "Awaiting a response", message: `${again ? `Asked again (${rounds === 2 ? "second time" : `time ${rounds}`})` : "Asked"} for ${reasonWords(keys)} on ${ukDate(askedOn)}. The SAR is now waiting for a response.${clockLine}` },
  };
}

// The words for a SAR that is waiting, on the register and in the case: "Waiting 4 days for a response (asked 12/12/2026, twice): proof of identity".
export { clockWords };
export function awaitingText(sar, now = new Date()) {
  if (!isAwaitingResponse(sar)) return "";
  const days = waitingDays(sar, now);
  const rounds = Number(sar.awaitingRounds) || 1;
  const reasons = ASK_REASONS.filter((r) => (sar.awaitingReasons || []).includes(r.key)).map((r) => r.label.toLowerCase());
  return `${days === null ? "Waiting for a response" : `Waiting ${whole(days, "day")} for a response`}${sar.awaitingAskedOn ? ` (asked ${ukDate(sar.awaitingAskedOn)}${rounds > 1 ? `, ${rounds} times` : ""})` : ""}${reasons.length ? `: ${reasons.join(", ")}` : ""}`;
}

// What the timeline says when a SAR leaves Awaiting response (null when it was not waiting)
export function leavingAwaiting({ before = {}, to = "", now = new Date() } = {}) {
  if (!isAwaitingResponse(before) || to === AWAITING) return null;
  const days = waitingDays(before, now);
  return days === null ? "The response had been awaited." : `The response had been awaited for ${whole(days, "day")}.`;
}

// ---- the same request entered twice ----
// An EMIS number is compared without spaces or case ("123 456" and "123456" are the same).
export const normaliseEmis = (value) => String(value ?? "").replace(/\s+/g, "").toUpperCase();

// Other SARs for the same EMIS number that were entered today, or that were received on the same day as this one. Not a block: two requests for one patient on one day can be genuine (the
// patient and a solicitor), so the person is told and says whether this is a different request. `rows` are the SARs already on the register.
export function findLikelyDuplicates(rows, { emisNumber = "", receivedDate = "", now = new Date(), excludeId = "" } = {}) {
  const emis = normaliseEmis(emisNumber);
  if (!emis) return [];
  const today = localDay(now);
  const out = [];
  for (const sar of rows || []) {
    if (!sar || sar.id === excludeId || normaliseEmis(sar.emisNumber) !== emis) continue;
    const enteredToday = localDay(sar.createdAt) === today;
    const sameReceived = Boolean(receivedDate) && localDay(sar.receivedDate) === String(receivedDate);
    if (!enteredToday && !sameReceived) continue;
    out.push({ id: sar.id, reference: sar.reference || "A SAR", enteredToday, sameReceived, requestedBy: sar.requestedBy || "", assignedToName: sar.assignedToName || "", createdByName: sar.createdByName || "" });
  }
  return out;
}

export function duplicateWords(match) {
  const when = match.enteredToday && match.sameReceived ? "was entered today and received on the same day" : match.enteredToday ? "was entered today" : "was received on the same day";
  return `${match.reference} for this EMIS number ${when}${match.createdByName ? ` (entered by ${match.createdByName})` : ""}.`;
}

// ---- the completion date ----
// What is wrong with a completion date typed on the form ("" when nothing is): a real day, not in the future, and not before the request was received. Blank is fine: it means not completed.
export function completionProblem({ completedDate = "", receivedDate = "", today = localDay(new Date()) } = {}) {
  if (!completedDate) return "";
  if (!dayAtNoon(completedDate)) return "The completion date is not a real date.";
  if (completedDate > today) return "The completion date cannot be in the future.";
  if (receivedDate && completedDate < receivedDate) return "The completion date cannot be before the date the request was received.";
  return "";
}

// ---- the order of the register ----
// "entered" is the order the register has always had (newest entry first). "due" and "completed" sort on those dates; "daysLeft" on the days remaining for a SAR still being dealt with (a late
// one has a negative number, so the most overdue comes first). A SAR with no value for the chosen sort (a completed one has no days left; an open one has no completion date) goes last, whichever way round.
export const SORT_KEYS = {
  entered: { label: "Date entered", asc: "Oldest first", desc: "Newest first" },
  due: { label: "Due date", asc: "Earliest due first", desc: "Latest due first" },
  daysLeft: { label: "Days left to complete", asc: "Fewest days left first (most urgent)", desc: "Most days left first" },
  completed: { label: "Completion date", asc: "Earliest completed first", desc: "Most recently completed first" },
};
export const DEFAULT_SORT = { key: "entered", dir: "desc" };

const dayNumber = (value) => { const d = asDate(value); return d ? Math.round(new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() / 86400000) : null; };

export function sortValue(sar, key, now = new Date()) {
  if (key === "entered") return asDate(sar.createdAt)?.getTime() ?? asDate(sar.receivedDate)?.getTime() ?? null;
  if (key === "due") return asDate(sarDue(sar, now))?.getTime() ?? null;
  if (key === "completed") return asDate(sar.completedAt)?.getTime() ?? null;
  if (key === "daysLeft") {
    if (isDone(sar)) return null;
    const due = dayNumber(sarDue(sar, now));
    return due === null ? null : due - dayNumber(now);
  }
  return null;
}

export function sortSars(rows, { key, dir } = DEFAULT_SORT, now = new Date()) {
  const sign = dir === "asc" ? 1 : -1;
  return (rows || [])
    .map((sar, index) => ({ sar, index, value: sortValue(sar, key, now) }))
    .sort((a, b) => {
      if (a.value === null && b.value === null) return a.index - b.index;
      if (a.value === null) return 1;
      if (b.value === null) return -1;
      return (a.value - b.value) * sign || a.index - b.index;
    })
    .map((x) => x.sar);
}

export const sortWords = ({ key, dir }) => `${SORT_KEYS[key]?.label || ""}: ${SORT_KEYS[key]?.[dir === "asc" ? "asc" : "desc"] || ""}`;
