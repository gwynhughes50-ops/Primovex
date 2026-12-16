// Audit and assurance calendar (Operations > Audit and assurance): the things the Health Board's desktop review (and the practice's own governance) expect the practice to keep watching, each with a
// named owner and deputy, how often it is looked at, a baseline figure, the latest figure, when it is next due and a line for every review. Pure (no Firestore, no screens) so it can be tested.
//
// Only totals are kept here ("12 patients", "63%"), never a patient: the patient searches stay in EMIS. Any note is checked for anything that looks like a patient's name, NHS number, phone number or
// address, and refused if it does. Where the evidence is kept ("the saved EMIS search, list on the shared drive") is a short sentence, not a copy of it.

import { checkText } from "../../ai/guard/patientGuard.js";
import { addDays, dayKey, daysBetween, isDay, ukDay } from "../laptops/laptops.js";

export { dayKey, ukDay };

export const FREQUENCY = { monthly: { label: "Monthly", months: 1 }, quarterly: { label: "Quarterly", months: 3 }, annually: { label: "Annually", months: 12 } };
export const AREAS = ["Prescribing safety", "Clinical governance", "Screening and recall", "Learning disability care", "Workforce", "Complaints", "Premises and safety", "Other"];
export const UNITS = { patients: "patients", percent: "%", count: "items", none: "" };
export const UNIT_NAMES = { patients: "Number of patients", percent: "Percentage", count: "Number of items", none: "No figure, just done" };
export const DIRECTION = { lower: "Lower is better", higher: "Higher is better" };
export const SOON_DAYS = 14;

// The Health Board's desktop review items for 2026 (indicator codes as on the action plan), so none has to be typed. The practice adds more of its own.
export const TEMPLATES = [
  { key: "ps04", title: "Asthma and beta-blockers", indicator: "PS04", area: "Prescribing safety", frequency: "quarterly", unit: "patients", direction: "lower", about: "Patients with asthma prescribed a beta-blocker: review each, check the diagnosis is right, and record the rationale and the counselling." },
  { key: "ps07", title: "Oestrogen-only HRT without a recorded hysterectomy", indicator: "PS07", area: "Prescribing safety", frequency: "quarterly", unit: "patients", direction: "lower", about: "Women on oestrogen-only HRT with no hysterectomy code: check the record, the endometrial protection and the HRT review template." },
  { key: "ps13", title: "Sodium valproate: women and girls aged 14 to 45", indicator: "PS13", area: "Prescribing safety", frequency: "monthly", unit: "patients", direction: "lower", about: "Patients with a missing or out-of-date risk acknowledgement form, or an outstanding specialist appointment." },
  { key: "opioids", title: "Opioid prescribing", indicator: "", area: "Prescribing safety", frequency: "quarterly", unit: "patients", direction: "lower", about: "High-dose and long-term opioid prescribing, and the measures to reduce it." },
  { key: "antibiotics", title: "Antibiotic prescribing and the CEPP audit", indicator: "", area: "Prescribing safety", frequency: "quarterly", unit: "none", direction: "lower", about: "The prescribing dashboard, individual prescribing patterns and the audit agreed with Medicines Management." },
  { key: "ld-checks", title: "Learning disability annual health checks", indicator: "", area: "Learning disability care", frequency: "monthly", unit: "patients", direction: "lower", about: "Patients on the register without a health check in the last 12 months, and the targeted recall." },
  { key: "cervical", title: "Cervical screening uptake", indicator: "", area: "Screening and recall", frequency: "monthly", unit: "percent", direction: "higher", about: "Uptake, outstanding invitations, registers, coding and templates, and the self-sampling programme." },
  { key: "pcwis", title: "Workforce reporting (PCWIS)", indicator: "", area: "Workforce", frequency: "monthly", unit: "none", direction: "lower", about: "The monthly review of the workforce data, with cover for absence and a record that it was done." },
  { key: "complaints", title: "Complaints: themes, learning and actions", indicator: "", area: "Complaints", frequency: "quarterly", unit: "none", direction: "lower", about: "Themes and trends, the learning, the actions and that it was shared with the team." },
  { key: "asbestos", title: "Asbestos management survey", indicator: "", area: "Premises and safety", frequency: "annually", unit: "none", direction: "lower", about: "The assessment date, and an updated review where one is needed." },
];
export const templateOf = (key) => TEMPLATES.find((t) => t.key === key) || null;

const text = (value, max) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const has = (map, key) => Object.prototype.hasOwnProperty.call(map, key);
const by = (actor) => ({ byUid: text(actor?.uid, 80), byName: text(actor?.displayName || actor?.name || actor?.email, 80) });
const person = (p) => (p?.uid ? { uid: String(p.uid), name: text(p.name || p.displayName, 80) } : null);

// a day some months on, keeping the day of the month where there is one ("31 Jan + 1 month" is 28 Feb)
export function addMonths(key, months) {
  const [y, m, d] = String(key).split("-").map(Number);
  const target = new Date(Date.UTC(y, m - 1 + months, 1, 12));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0, 12)).getUTCDate();
  target.setUTCDate(Math.min(d, last));
  return target.toISOString().slice(0, 10);
}

// a note or a place the evidence is kept: short, and never something that looks like a patient. `names` are the practice's own staff, who may of course be named.
function clean(value, max, what, names = []) {
  const s = text(value, max);
  if (!s) return "";
  const guard = checkText(s, { allow: names });
  if (!guard.ok) throw new Error(`${what} looks as if it has a patient's details in it. Only totals belong here, never a name, NHS number, EMIS number, phone number or address.`);
  return s;
}
function figureOf(value, unit) {
  if (unit === "none" || value === "" || value == null) return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) throw new Error("The figure must be a number, zero or more.");
  if (unit === "percent" && n > 100) throw new Error("A percentage cannot be more than 100.");
  return Math.round(n * 10) / 10;
}
export const figureText = (item, figure) => (figure == null ? "None yet" : `${figure}${item?.unit === "percent" ? "%" : item?.unit && UNITS[item.unit] ? ` ${UNITS[item.unit]}` : ""}`);

const members = (owner, deputy) => [...new Set([owner?.uid, deputy?.uid].filter(Boolean))];
const line = (item, type, summary, today, actor, detail = {}) => ({ itemId: item.id || "", itemTitle: item.title || "", type, text: summary, onDay: today, ...by(actor), memberUids: item.memberUids || [], detail });

// What is asked of the practice for an item (the criteria): one requirement a line, from the Health Board's document or typed by hand.
export const MAX_CRITERIA = 25;
export function criteriaLines(value) {
  const lines = Array.isArray(value) ? value : String(value ?? "").split(/\r?\n/);
  return lines.map((l) => text(String(l).replace(/^\s*(?:[-*•▪]|\d{1,2}[.)])\s+/, ""), 300)).filter(Boolean).slice(0, MAX_CRITERIA);
}
const cleanCriteria = (value, names) => criteriaLines(value).map((l) => clean(l, 300, `The requirement "${l.slice(0, 40)}"`, names));
// the name of the document it came from, kept only if it does not itself look as if it names a patient
const sourceOf = (value, names) => { const s = text(value, 120); if (!s) return ""; return checkText(s.replace(/[_.-]+/g, " "), { allow: names }).ok ? s : "an uploaded document"; };

// ---- making and changing an item ----
// input: { templateKey?, title, indicator, area, frequency, unit, direction, owner: { uid, name }, deputy, firstDueOn, evidenceWhere }
export function buildNewItem(input = {}, { today = dayKey(), actor = {}, names = [] } = {}) {
  const template = templateOf(input.templateKey);
  const base = { ...(template || {}), ...input };
  const title = text(base.title, 120);
  if (!title) throw new Error("Give the item a name.");
  const frequency = has(FREQUENCY, base.frequency) ? base.frequency : "quarterly";
  const unit = has(UNIT_NAMES, base.unit) ? base.unit : "patients";
  const owner = person(input.owner);
  const deputy = person(input.deputy);
  if (owner && deputy && owner.uid === deputy.uid) throw new Error("The deputy must be someone other than the owner.");
  const firstDueOn = isDay(input.firstDueOn) ? input.firstDueOn : addDays(today, 30);
  const item = {
    templateKey: template?.key || "", title, indicator: text(base.indicator, 20), area: AREAS.includes(base.area) ? base.area : "Other",
    frequency, unit, direction: has(DIRECTION, base.direction) ? base.direction : "lower", about: text(base.about, 300),
    ownerUid: owner?.uid || "", ownerName: owner?.name || "", deputyUid: deputy?.uid || "", deputyName: deputy?.name || "", memberUids: members(owner, deputy),
    evidenceWhere: clean(input.evidenceWhere, 200, "Where the evidence is kept", names),
    criteria: cleanCriteria(input.criteria, names), requiredBy: isDay(input.requiredBy) ? input.requiredBy : "", sourceName: sourceOf(input.sourceName, names),
    baselineFigure: null, baselineOn: "", lastFigure: null, lastReviewedOn: "", lastNote: "", nextDueOn: firstDueOn, reviews: 0, active: true,
  };
  return { item, event: line({ title, memberUids: item.memberUids }, "added", `${title} added to the calendar${owner ? `, owned by ${owner.name}` : ""}`, today, actor) };
}

// changes: any of { title, indicator, area, frequency, unit, direction, owner, deputy, nextDueOn, evidenceWhere }; owner/deputy are { uid, name } or null to clear
export function buildEditItem({ item, changes = {}, today = dayKey(), actor = {}, names = [] } = {}) {
  const patch = {}; const said = [];
  const set = (field, value, label) => { if (value !== item[field]) { patch[field] = value; said.push(label); } };
  if (has(changes, "title")) { const v = text(changes.title, 120); if (!v) throw new Error("Give the item a name."); set("title", v, "name"); }
  if (has(changes, "indicator")) set("indicator", text(changes.indicator, 20), "indicator");
  if (has(changes, "area")) { if (!AREAS.includes(changes.area)) throw new Error("Choose an area."); set("area", changes.area, "area"); }
  if (has(changes, "frequency")) { if (!has(FREQUENCY, changes.frequency)) throw new Error("Choose how often it is reviewed."); set("frequency", changes.frequency, "how often"); }
  if (has(changes, "unit")) { if (!has(UNIT_NAMES, changes.unit)) throw new Error("Choose what the figure counts."); set("unit", changes.unit, "figure"); }
  if (has(changes, "direction")) { if (!has(DIRECTION, changes.direction)) throw new Error("Choose which way is better."); set("direction", changes.direction, "which way is better"); }
  if (has(changes, "evidenceWhere")) set("evidenceWhere", clean(changes.evidenceWhere, 200, "Where the evidence is kept", names), "where the evidence is kept");
  if (has(changes, "criteria")) { const v = cleanCriteria(changes.criteria, names); if (JSON.stringify(v) !== JSON.stringify(item.criteria || [])) { patch.criteria = v; said.push("what is asked"); } }
  if (has(changes, "requiredBy")) { const v = isDay(changes.requiredBy) ? changes.requiredBy : ""; if (v !== (item.requiredBy || "")) { patch.requiredBy = v; said.push("Health Board deadline"); } }
  if (has(changes, "sourceName") && Object.keys(patch).length) patch.sourceName = sourceOf(changes.sourceName, names);
  if (has(changes, "nextDueOn")) { if (!isDay(changes.nextDueOn)) throw new Error("Choose the date it is next due."); set("nextDueOn", changes.nextDueOn, "next due date"); }
  const owner = has(changes, "owner") ? person(changes.owner) : { uid: item.ownerUid, name: item.ownerName };
  const deputy = has(changes, "deputy") ? person(changes.deputy) : { uid: item.deputyUid, name: item.deputyName };
  if (owner?.uid && deputy?.uid && owner.uid === deputy.uid) throw new Error("The deputy must be someone other than the owner.");
  if (has(changes, "owner")) { set("ownerUid", owner?.uid || "", "owner"); set("ownerName", owner?.name || "", "owner"); }
  if (has(changes, "deputy")) { set("deputyUid", deputy?.uid || "", "deputy"); set("deputyName", deputy?.name || "", "deputy"); }
  if (!Object.keys(patch).length) throw new Error("Nothing was changed.");
  if (has(patch, "ownerUid") || has(patch, "deputyUid")) patch.memberUids = members(owner?.uid ? owner : null, deputy?.uid ? deputy : null);
  const label = [...new Set(said)].join(", ");
  // what was asked before is kept in the history, so a later document never loses it
  const detail = patch.criteria ? { previousCriteria: item.criteria || [], ...(patch.sourceName ? { from: patch.sourceName } : {}) } : {};
  return { patch, event: line({ ...item, memberUids: patch.memberUids || item.memberUids }, "edited", `${item.title}: ${label} changed${patch.sourceName ? ` (from ${patch.sourceName})` : ""}`, today, actor, detail) };
}

// A review was done: the figure then, where the evidence is, and a line. The next one falls due a month, quarter or year after the day it was done. The first figure becomes the baseline.
export function buildReview({ item, reviewedOn, figure, note, evidenceWhere, today = dayKey(), actor = {}, names = [] } = {}) {
  const on = isDay(reviewedOn) ? reviewedOn : today;
  if (daysBetween(today, on) > 0) throw new Error("A review cannot be dated in the future.");
  const value = figureOf(figure, item.unit);
  if (item.unit !== "none" && value == null) throw new Error(`Enter the figure from this review (${UNIT_NAMES[item.unit].toLowerCase()}).`);
  const patch = {
    lastReviewedOn: on, lastFigure: value, lastNote: clean(note, 400, "The note", names), nextDueOn: addMonths(on, FREQUENCY[item.frequency]?.months || 3), reviews: Number(item.reviews || 0) + 1,
  };
  if (text(evidenceWhere, 200)) patch.evidenceWhere = clean(evidenceWhere, 200, "Where the evidence is kept", names);
  if (value != null && item.baselineFigure == null) { patch.baselineFigure = value; patch.baselineOn = on; }
  const first = value != null && item.baselineFigure == null;
  const words = `${item.title}: reviewed ${ukDay(on)}${value != null ? `, ${figureText(item, value)}` : ""}${first ? " (the baseline)" : ""}`;
  return { patch, event: { ...line(item, "reviewed", words, today, actor, { figure: value, reviewedOn: on }), note: patch.lastNote, evidenceWhere: patch.evidenceWhere || item.evidenceWhere || "" } };
}

export function buildRetire({ item, today = dayKey(), actor = {} } = {}) {
  return { patch: { active: false, retiredOn: today }, event: line(item, "retired", `${item.title} taken off the calendar`, today, actor) };
}

// Deleting an item takes it off the calendar for good. Its history lines stay (they are never removed), and one more is added saying who deleted it and when.
export function buildDelete({ item, today = dayKey(), actor = {} } = {}) {
  return { event: line(item, "deleted", `${item.title} deleted from the calendar`, today, actor) };
}

// ---- reading the calendar ----
export function dueState(item, today = dayKey()) {
  if (!item || item.active === false) return { state: "none", days: null };
  if (!item.ownerUid) return { state: "unassigned", days: isDay(item.nextDueOn) ? daysBetween(today, item.nextDueOn) : null };
  if (!isDay(item.nextDueOn)) return { state: "ok", days: null };
  const days = daysBetween(today, item.nextDueOn);
  return { state: days < 0 ? "overdue" : days <= SOON_DAYS ? "soon" : "ok", days };
}
const RANK = { overdue: 0, unassigned: 1, soon: 2, ok: 3, none: 4 };

// better, worse, same or none: the latest figure against the baseline, and which way counts as better
export function trend(item) {
  if (item?.baselineFigure == null || item?.lastFigure == null || item.reviews < 2) return "none";
  const diff = item.lastFigure - item.baselineFigure;
  if (diff === 0) return "same";
  return (item.direction === "higher" ? diff > 0 : diff < 0) ? "better" : "worse";
}

export const sortItems = (items, today = dayKey()) => [...items].sort((a, b) => RANK[dueState(a, today).state] - RANK[dueState(b, today).state] || String(a.nextDueOn || "").localeCompare(String(b.nextDueOn || "")) || a.title.localeCompare(b.title));
export const mineOf = (items, uid) => items.filter((i) => i.active !== false && (i.ownerUid === uid || i.deputyUid === uid));

export function summarise(items, today = dayKey()) {
  const out = { total: 0, overdue: 0, soon: 0, unassigned: 0, ok: 0 };
  for (const item of items) { const { state } = dueState(item, today); if (state === "none") continue; out.total += 1; out[state] += 1; }
  return out;
}

export function filterItems(items, { state = "", area = "", uid = "" } = {}, today = dayKey()) {
  return items.filter((i) => i.active !== false && (!state || dueState(i, today).state === state) && (!area || i.area === area) && (!uid || i.ownerUid === uid || i.deputyUid === uid));
}

// ---- the quarterly report to the partners ----
export function quarterOf(key) {
  const [y, m] = String(key).split("-").map(Number);
  return `Q${Math.floor((m - 1) / 3) + 1} ${y}`;
}
export function reportRows(items, today = dayKey()) {
  return sortItems(items.filter((i) => i.active !== false), today).map((i) => ({
    title: i.title, indicator: i.indicator, area: i.area, owner: i.ownerName || "Not assigned", deputy: i.deputyName || "", frequency: FREQUENCY[i.frequency]?.label || "",
    baseline: i.baselineFigure == null ? "" : figureText(i, i.baselineFigure), latest: i.lastFigure == null ? "" : figureText(i, i.lastFigure), lastReviewed: i.lastReviewedOn ? ukDay(i.lastReviewedOn) : "Not yet",
    nextDue: i.nextDueOn ? ukDay(i.nextDueOn) : "", criteria: i.criteria || [], requiredBy: i.requiredBy ? ukDay(i.requiredBy) : "", state: dueState(i, today).state, trend: trend(i), note: i.lastNote || "", evidenceWhere: i.evidenceWhere || "",
  }));
}
// what is kept to show the report was made: how many items and how they stood, never the rows
export function buildReportRecord({ items, today = dayKey(), actor = {} } = {}) {
  const s = summarise(items, today);
  return { quarter: quarterOf(today), onDay: today, total: s.total, overdue: s.overdue, soon: s.soon, unassigned: s.unassigned, ok: s.ok, ...by(actor) };
}
export const STATE_WORDS = { overdue: "Overdue", soon: "Due soon", ok: "On track", unassigned: "No owner", none: "" };
export const TREND_WORDS = { better: "Improving", worse: "Getting worse", same: "No change", none: "" };
