// Covers the audit and assurance calendar (src/modules/assurance/assurance.js): adding items (including the Health Board's own list), owners and deputies, a review and what it changes, the
// baseline, how overdue and due soon are worked out, better and worse against the baseline, who sees what, the quarterly report, and that a patient's details are refused.
import assert from "node:assert/strict";
import {
  TEMPLATES, addMonths, buildDelete, buildEditItem, buildNewItem, buildReportRecord, buildReview, buildRetire, dueState, filterItems, figureText, mineOf, quarterOf, reportRows, sortItems, summarise, trend,
} from "../src/modules/assurance/assurance.js";
import { applyPlan, mergeCriteria, reviewRows, sampleActionPlan } from "../src/modules/assurance/actionPlan.js";
import { criteriaLines } from "../src/modules/assurance/assurance.js";
import { assuranceReportHtml } from "../src/modules/assurance/assuranceReport.js";

let n = 0;
const t = (name, fn) => { fn(); n += 1; console.log(`ok  ${name}`); };
const TODAY = "2026-12-14";
const actor = { uid: "u1", displayName: "Gwyn Hughes" };
const jac = { uid: "u2", name: "Jacqueline" };
const alice = { uid: "u3", name: "Alice" };

t("the Health Board list is complete, and each template makes a good item", () => {
  assert.equal(TEMPLATES.length, 10);
  assert.deepEqual(TEMPLATES.map((x) => x.key), ["ps04", "ps07", "ps13", "opioids", "antibiotics", "ld-checks", "cervical", "pcwis", "complaints", "asbestos"]);
  for (const tpl of TEMPLATES) { const { item } = buildNewItem({ templateKey: tpl.key, owner: jac }, { today: TODAY, actor }); assert.equal(item.title, tpl.title); assert.equal(item.templateKey, tpl.key); }
  assert.equal(buildNewItem({ templateKey: "cervical" }, { today: TODAY }).item.direction, "higher");
});

t("an item is made with its owner, deputy and a first due date, and a line in its history", () => {
  const { item, event } = buildNewItem({ templateKey: "ps04", owner: jac, deputy: alice, firstDueOn: "2027-01-14" }, { today: TODAY, actor });
  assert.equal(item.ownerUid, "u2"); assert.equal(item.deputyName, "Alice"); assert.deepEqual(item.memberUids, ["u2", "u3"]);
  assert.equal(item.nextDueOn, "2027-01-14"); assert.equal(item.baselineFigure, null); assert.equal(item.reviews, 0);
  assert.equal(event.type, "added"); assert.equal(event.text, "Asthma and beta-blockers added to the calendar, owned by Jacqueline"); assert.equal(event.byName, "Gwyn Hughes");
  assert.equal(buildNewItem({ templateKey: "ps04" }, { today: TODAY }).item.nextDueOn, "2027-01-13", "no date given: 30 days on");
  assert.throws(() => buildNewItem({ title: "  " }), /Give the item a name/);
  assert.throws(() => buildNewItem({ templateKey: "ps04", owner: jac, deputy: jac }), /deputy must be someone other/);
  assert.equal(buildNewItem({ title: "Our own audit", area: "Nonsense" }).item.area, "Other");
});

t("a review records the figure, sets the next due date from the day it was done, and the first figure is the baseline", () => {
  const { item } = buildNewItem({ templateKey: "ps04", owner: jac }, { today: TODAY, actor });
  const a = buildReview({ item, reviewedOn: "2026-12-10", figure: "14", note: "Searched, 14 patients to review", evidenceWhere: "Saved EMIS search, list on the shared drive", today: TODAY, actor });
  assert.equal(a.patch.lastFigure, 14); assert.equal(a.patch.baselineFigure, 14); assert.equal(a.patch.baselineOn, "2026-12-10");
  assert.equal(a.patch.nextDueOn, "2027-03-10", "quarterly");
  assert.equal(a.patch.reviews, 1); assert.equal(a.event.type, "reviewed"); assert.equal(a.event.text, "Asthma and beta-blockers: reviewed 10/12/2026, 14 patients (the baseline)");
  assert.equal(a.event.note, "Searched, 14 patients to review");
  const second = buildReview({ item: { ...item, ...a.patch }, reviewedOn: "2027-03-10", figure: 6, today: "2027-03-10", actor });
  assert.equal(second.patch.baselineFigure, undefined, "the baseline is only ever the first figure");
  assert.equal(second.patch.reviews, 2); assert.equal(second.patch.lastFigure, 6);
});

t("a review is refused when the figure is missing or wrong, dated in the future, or has a patient's details in it", () => {
  const { item } = buildNewItem({ templateKey: "cervical", owner: jac }, { today: TODAY });
  assert.throws(() => buildReview({ item, figure: "", today: TODAY }), /Enter the figure/);
  assert.throws(() => buildReview({ item, figure: "-3", today: TODAY }), /zero or more/);
  assert.throws(() => buildReview({ item, figure: "120", today: TODAY }), /more than 100/);
  assert.throws(() => buildReview({ item, figure: "60", reviewedOn: "2026-12-20", today: TODAY }), /future/);
  assert.throws(() => buildReview({ item, figure: "60", note: "Mrs Jane Smith still to be invited", today: TODAY }), /patient's details/);
  assert.throws(() => buildReview({ item, figure: "60", note: "NHS number 943 476 5919 outstanding", today: TODAY }), /patient's details/);
  assert.throws(() => buildReview({ item, figure: "60", evidenceWhere: "Call 07700 900123", today: TODAY }), /patient's details/);
  assert.equal(buildReview({ item, figure: "63.46", note: "Uptake from the Welsh screening report", today: TODAY }).patch.lastFigure, 63.5);
  const none = buildNewItem({ templateKey: "pcwis", owner: jac }, { today: TODAY }).item;
  assert.equal(buildReview({ item: none, figure: "", today: TODAY }).patch.lastFigure, null, "an item with no figure only needs to be done");
  assert.equal(buildReview({ item: none, today: TODAY }).patch.baselineFigure, undefined);
});

t("overdue, due soon, on track and no owner are worked out from the next due date", () => {
  const mk = (extra) => ({ ...buildNewItem({ templateKey: "ps04", owner: jac }, { today: TODAY }).item, ...extra });
  assert.equal(dueState(mk({ nextDueOn: "2026-12-13" }), TODAY).state, "overdue");
  assert.equal(dueState(mk({ nextDueOn: "2026-12-13" }), TODAY).days, -1);
  assert.equal(dueState(mk({ nextDueOn: "2026-12-14" }), TODAY).state, "soon");
  assert.equal(dueState(mk({ nextDueOn: "2026-12-28" }), TODAY).state, "soon");
  assert.equal(dueState(mk({ nextDueOn: "2026-12-29" }), TODAY).state, "ok");
  assert.equal(dueState(mk({ ownerUid: "", ownerName: "" }), TODAY).state, "unassigned");
  assert.equal(dueState(mk({ active: false }), TODAY).state, "none");
});

t("better or worse is against the baseline and depends on which way is better", () => {
  const lower = { baselineFigure: 14, lastFigure: 6, reviews: 2, direction: "lower" };
  assert.equal(trend(lower), "better"); assert.equal(trend({ ...lower, lastFigure: 20 }), "worse"); assert.equal(trend({ ...lower, lastFigure: 14 }), "same");
  const higher = { baselineFigure: 60, lastFigure: 66, reviews: 3, direction: "higher" };
  assert.equal(trend(higher), "better"); assert.equal(trend({ ...higher, lastFigure: 50 }), "worse");
  assert.equal(trend({ ...lower, reviews: 1 }), "none", "one figure is only the baseline");
  assert.equal(trend({ baselineFigure: null, lastFigure: null, reviews: 0 }), "none");
});

t("the owner and deputy can change, and the people who may see the item follow them", () => {
  const { item } = buildNewItem({ templateKey: "ps07", owner: jac }, { today: TODAY });
  const a = buildEditItem({ item, changes: { deputy: alice, frequency: "monthly" }, today: TODAY, actor });
  assert.deepEqual(a.patch.memberUids, ["u2", "u3"]); assert.equal(a.patch.frequency, "monthly"); assert.match(a.event.text, /how often|deputy/);
  const kate = { uid: "u4", name: "Kate" };
  const b = buildEditItem({ item: { ...item, ...a.patch }, changes: { owner: kate }, today: TODAY, actor });
  assert.equal(b.patch.ownerUid, "u4"); assert.deepEqual(b.patch.memberUids, ["u4", "u3"]);
  assert.throws(() => buildEditItem({ item: { ...item, ...a.patch }, changes: { owner: alice } }), /deputy must be someone other/, "the deputy cannot also be made the owner");
  assert.throws(() => buildEditItem({ item, changes: { owner: jac } }), /Nothing was changed/);
  assert.throws(() => buildEditItem({ item, changes: { deputy: jac } }), /deputy must be someone other/);
  assert.throws(() => buildEditItem({ item, changes: { frequency: "weekly" } }), /Choose how often/);
  assert.throws(() => buildEditItem({ item, changes: { nextDueOn: "soon" } }), /next due/);
  const cleared = buildEditItem({ item: { ...item, ...a.patch }, changes: { deputy: null }, today: TODAY, actor });
  assert.deepEqual(cleared.patch.memberUids, ["u2"]);
});

t("the list is most urgent first, a lead sees only their own items, and the counts add up", () => {
  const made = [
    buildNewItem({ templateKey: "ps04", owner: jac, firstDueOn: "2026-12-01" }, { today: TODAY }).item,
    buildNewItem({ templateKey: "ps07", owner: alice, firstDueOn: "2026-12-20" }, { today: TODAY }).item,
    buildNewItem({ templateKey: "ps13", firstDueOn: "2027-03-01" }, { today: TODAY }).item,
    buildNewItem({ templateKey: "asbestos", owner: jac, deputy: alice, firstDueOn: "2027-06-01" }, { today: TODAY }).item,
  ].map((x, i) => ({ ...x, id: `i${i}` }));
  assert.deepEqual(sortItems(made, TODAY).map((x) => x.id), ["i0", "i2", "i1", "i3"]);
  assert.deepEqual(mineOf(made, "u3").map((x) => x.id), ["i1", "i3"]);
  assert.deepEqual(summarise(made, TODAY), { total: 4, overdue: 1, soon: 1, unassigned: 1, ok: 1 });
  assert.deepEqual(filterItems(made, { state: "overdue" }, TODAY).map((x) => x.id), ["i0"]);
  assert.deepEqual(filterItems(made, { area: "Premises and safety" }, TODAY).map((x) => x.id), ["i3"]);
  assert.deepEqual(filterItems(made, { uid: "u2" }, TODAY).map((x) => x.id), ["i0", "i3"]);
  const retired = buildRetire({ item: made[0], today: TODAY, actor });
  assert.equal(retired.patch.active, false); assert.equal(summarise([{ ...made[0], ...retired.patch }], TODAY).total, 0);
  const deleted = buildDelete({ item: made[0], today: TODAY, actor });
  assert.equal(deleted.event.type, "deleted"); assert.equal(deleted.event.itemId, made[0].id); assert.ok(deleted.event.itemTitle && deleted.event.byUid, "the history line says what and who");
  assert.equal(deleted.patch, undefined, "deleting writes a line, not a change to the item");
});

t("the quarterly report lists every item with its figures, and what is kept is only the counts", () => {
  const base = buildNewItem({ templateKey: "cervical", owner: alice }, { today: TODAY }).item;
  const first = buildReview({ item: base, reviewedOn: "2026-09-10", figure: 60, note: "Welsh report", today: TODAY, actor }).patch;
  const second = buildReview({ item: { ...base, ...first }, reviewedOn: "2026-12-10", figure: 66, evidenceWhere: "Screening report on the shared drive", today: TODAY, actor }).patch;
  const rows = reportRows([{ ...base, ...first, ...second, id: "a" }, { ...buildNewItem({ templateKey: "ps13" }, { today: TODAY }).item, id: "b" }], TODAY);
  const cervical = rows.find((r) => r.title.startsWith("Cervical"));
  assert.equal(cervical.baseline, "60%"); assert.equal(cervical.latest, "66%"); assert.equal(cervical.trend, "better"); assert.equal(cervical.owner, "Alice"); assert.equal(cervical.lastReviewed, "10/12/2026");
  assert.equal(rows.find((r) => r.title.startsWith("Sodium")).owner, "Not assigned");
  const record = buildReportRecord({ items: [{ ...base, ...first, ...second }], today: TODAY, actor });
  assert.deepEqual(Object.keys(record).sort(), ["byName", "byUid", "ok", "onDay", "overdue", "quarter", "soon", "total", "unassigned"]);
  assert.equal(record.quarter, "Q4 2026");
});

t("dates: months added keep the day or fall back to the end of a short month; quarters are calendar quarters; figures read in words", () => {
  assert.equal(addMonths("2026-01-31", 1), "2026-02-28"); assert.equal(addMonths("2026-11-30", 3), "2027-02-28"); assert.equal(addMonths("2026-12-10", 12), "2027-12-10"); assert.equal(addMonths("2028-01-31", 1), "2028-02-29");
  assert.equal(quarterOf("2027-01-14"), "Q1 2027"); assert.equal(quarterOf("2026-09-30"), "Q3 2026");
  assert.equal(figureText({ unit: "patients" }, 14), "14 patients"); assert.equal(figureText({ unit: "percent" }, 63.5), "63.5%"); assert.equal(figureText({ unit: "patients" }, null), "None yet");
});

t("the printed report shows every item, escapes what was typed, and holds no patient information", () => {
  const item = { ...buildNewItem({ templateKey: "ps04", owner: { uid: "u2", name: "Jac <b>x</b>" } }, { today: TODAY }).item, id: "a" };
  const html = assuranceReportHtml([item, { ...buildNewItem({ templateKey: "cervical" }, { today: TODAY }).item, id: "b" }], { today: TODAY, preparedBy: "Gwyn" });
  assert.match(html, /Audit and assurance report: Q4 2026/); assert.match(html, /Asthma and beta-blockers/); assert.match(html, /Cervical screening uptake/); assert.match(html, /No owner|Not assigned/);
  assert.ok(!html.includes("<b>x</b>"), "typed text is escaped"); assert.match(html, /Jac &lt;b&gt;x&lt;\/b&gt;/); assert.match(html, /holds no patient information/);
  assert.match(assuranceReportHtml([], { today: TODAY }), /Nothing is on the calendar yet/);
});

t("criteria are one requirement a line, typed or read, and a change keeps what was asked before in the history", () => {
  assert.deepEqual(criteriaLines("- Review each patient\n\n2) Update the coding \n\u2022 Produce a list\n14 to 45 year olds"), ["Review each patient", "Update the coding", "Produce a list", "14 to 45 year olds"]);
  const { item } = buildNewItem({ templateKey: "ps07", criteria: "Review each patient", requiredBy: "2027-01-14", sourceName: "Desktop Review Action Plan W91003.docx" }, { today: TODAY });
  assert.deepEqual(item.criteria, ["Review each patient"]); assert.equal(item.requiredBy, "2027-01-14"); assert.equal(item.sourceName, "Desktop Review Action Plan W91003.docx");
  const edit = buildEditItem({ item, changes: { criteria: "Review each patient\nAdd missing codes" }, today: TODAY, actor });
  assert.deepEqual(edit.patch.criteria, ["Review each patient", "Add missing codes"]); assert.deepEqual(edit.event.detail.previousCriteria, ["Review each patient"]);
  assert.match(edit.event.text, /what is asked changed/);
  assert.throws(() => buildEditItem({ item, changes: { criteria: "Review each patient" } }), /Nothing was changed/);
  assert.throws(() => buildEditItem({ item, changes: { criteria: "Ring Mrs Jane Smith" } }), /patient's details/);
});

t("a colleague may be named in a note or a requirement; a patient still may not", () => {
  const { item } = buildNewItem({ templateKey: "cervical", owner: jac }, { today: TODAY });
  const names = ["Alice Morgan", "Jacqueline Price"];
  assert.equal(buildReview({ item, figure: 60, note: "I asked Alice Morgan to send the invitations", today: TODAY, names }).patch.lastNote, "I asked Alice Morgan to send the invitations");
  assert.throws(() => buildReview({ item, figure: 60, note: "Mrs Jane Smith declined", today: TODAY, names }), /patient's details/);
});

t("what was read updates an item already on the calendar, adds what is new, and leaves out what is unticked", () => {
  const onCalendar = [{ ...buildNewItem({ templateKey: "ps07", criteria: ["Old requirement"] }, { today: TODAY }).item, id: "i1" }];
  const result = { returnBy: "2027-01-14", items: [
    { match: "template:ps07", title: "HRT", criteria: [{ text: "Add missing codes" }, { text: "Old requirement" }] },
    { match: "item:i1", title: "HRT again", criteria: [{ text: "x" }] },
    { match: "template:ps13", title: "Valproate", criteria: [{ text: "Annual form" }] },
    { match: "", title: "Asthma action plans", area: "Clinical governance", unit: "percent", direction: "higher", criteria: [{ text: "Show the numbers" }] },
  ] };
  const rows = reviewRows(result, onCalendar);
  assert.equal(rows[0].itemId, "i1", "a list entry already added is updated, not added twice"); assert.equal(rows[1].itemId, "i1"); assert.equal(rows[2].templateKey, "ps13"); assert.equal(rows[3].itemId, "");
  assert.equal(rows[0].requiredBy, "2027-01-14");
  rows[1].include = false; rows[0].mode = "add";
  const { adds, edits } = applyPlan(rows, onCalendar, { sourceName: "plan.docx", today: TODAY });
  assert.equal(edits.length, 1); assert.deepEqual(edits[0].changes.criteria, ["Old requirement", "Add missing codes"]); assert.equal(edits[0].changes.requiredBy, "2027-01-14"); assert.equal(edits[0].changes.sourceName, "plan.docx");
  assert.deepEqual(adds.map((a) => a.templateKey), ["ps13", ""]); assert.equal(adds[0].firstDueOn, "2027-01-14", "first review by the Health Board's date");
  for (const add of adds) buildNewItem(add, { today: TODAY });
  rows[0].mode = "replace"; assert.deepEqual(applyPlan(rows, onCalendar, { today: TODAY }).edits[0].changes.criteria, ["Add missing codes", "Old requirement"]);
  assert.deepEqual(mergeCriteria(["A thing."], ["a thing", "Another"]), ["A thing.", "Another"]);
  assert.equal(reviewRows(sampleActionPlan(), []).length, 2);
  assert.equal(reviewRows(result, [...onCalendar, { id: "i9", title: "Asthma Action Plans" }])[3].itemId, "i9", "the same name is the same item");
});

console.log(`\n${n} passed`);
