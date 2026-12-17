// SAR register: spotting the same request entered twice (same EMIS number, today), the completion date, and sorting by due date, days left or completion date either way round.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PAUSING_REASONS, clockFrom, clockStopped, clockWords, daysStopped, pausesClock, resumePlan, sarDue } from "../src/modules/governance/sarClock.js";
import { AWAITING, ASK_REASONS, SORT_KEYS, askProblem, awaitingPlan, awaitingText, isAwaitingResponse, leavingAwaiting, waitingDays, completionProblem, dayAtNoon, duplicateWords, findLikelyDuplicates, isAwaitingSend, isDone, localDay, normaliseEmis, sortSars, sortValue, sortWords } from "../src/modules/governance/sarRegister.js";

let n = 0;
const t = (name, fn) => { fn(); n += 1; console.log(`ok  ${name}`); };
const NOW = new Date(2026, 10, 16, 15, 30); // 16 November 2026, afternoon
const at = (y, m, d, h = 10) => new Date(y, m - 1, d, h, 0);
const sar = (id, extra = {}) => ({ id, reference: `SAR-${id}`, emisNumber: "", status: "assigned", createdAt: at(2026, 11, 1), receivedDate: at(2026, 11, 1), dueDate: at(2026, 11, 29), ...extra });

t("an EMIS number is compared without spaces or case", () => {
  assert.equal(normaliseEmis(" 123 456 "), "123456");
  assert.equal(normaliseEmis("ab 12"), "AB12");
  assert.equal(normaliseEmis(null), "");
});

t("the same EMIS number entered today is flagged, and says why", () => {
  const rows = [sar("a", { emisNumber: "123456", createdAt: at(2026, 11, 16, 9), createdByName: "Sam" }), sar("b", { emisNumber: "999999", createdAt: at(2026, 11, 16, 9) })];
  const found = findLikelyDuplicates(rows, { emisNumber: "123 456", receivedDate: "2026-11-16", now: NOW });
  assert.equal(found.length, 1);
  assert.equal(found[0].reference, "SAR-a");
  assert.equal(found[0].enteredToday, true);
  assert.equal(duplicateWords(found[0]), "SAR-a for this EMIS number was entered today (entered by Sam).");
});

t("a different EMIS number, an empty one, or the SAR itself is not a duplicate", () => {
  const rows = [sar("a", { emisNumber: "123456", createdAt: at(2026, 11, 16, 9) })];
  assert.deepEqual(findLikelyDuplicates(rows, { emisNumber: "777", now: NOW }), []);
  assert.deepEqual(findLikelyDuplicates(rows, { emisNumber: "", now: NOW }), []);
  assert.deepEqual(findLikelyDuplicates(rows, { emisNumber: "123456", now: NOW, excludeId: "a" }), []);
});

t("an older request for the same patient is not flagged, unless it was received on the same day", () => {
  const rows = [sar("old", { emisNumber: "123456", createdAt: at(2026, 10, 2), receivedDate: at(2026, 10, 2) })];
  assert.deepEqual(findLikelyDuplicates(rows, { emisNumber: "123456", receivedDate: "2026-11-16", now: NOW }), [], "a month ago is a new request");
  const same = [sar("x", { emisNumber: "123456", createdAt: at(2026, 11, 13), receivedDate: at(2026, 11, 16) })];
  const found = findLikelyDuplicates(same, { emisNumber: "123456", receivedDate: "2026-11-16", now: NOW });
  assert.equal(found.length, 1);
  assert.equal(found[0].sameReceived, true);
  assert.equal(found[0].enteredToday, false);
  assert.match(duplicateWords(found[0]), /was received on the same day/);
});

t("works with database timestamps (toDate) as well as dates, and late-evening entries still count as today", () => {
  const stamp = (d) => ({ toDate: () => d });
  const rows = [sar("a", { emisNumber: "55", createdAt: stamp(at(2026, 11, 16, 23)) })];
  assert.equal(findLikelyDuplicates(rows, { emisNumber: "55", now: at(2026, 11, 16, 0) }).length, 1);
  assert.equal(findLikelyDuplicates(rows, { emisNumber: "55", now: at(2026, 11, 17, 0) }).length, 0);
});

t("the completion date: blank is fine, and it must be a real day, not in the future, not before the SAR was received", () => {
  const today = "2026-11-16";
  assert.equal(completionProblem({ completedDate: "", receivedDate: "2026-11-01", today }), "");
  assert.equal(completionProblem({ completedDate: "2026-11-10", receivedDate: "2026-11-01", today }), "");
  assert.equal(completionProblem({ completedDate: "2026-11-16", receivedDate: "2026-11-01", today }), "", "today is allowed");
  assert.match(completionProblem({ completedDate: "2026-11-17", receivedDate: "2026-11-01", today }), /cannot be in the future/);
  assert.match(completionProblem({ completedDate: "2026-10-31", receivedDate: "2026-11-01", today }), /before the date the request was received/);
  assert.match(completionProblem({ completedDate: "16/11/2026", receivedDate: "2026-11-01", today }), /not a real date/);
  assert.equal(localDay(dayAtNoon("2026-11-16")), "2026-11-16", "a chosen day comes back as the same day");
  assert.equal(dayAtNoon("nonsense"), null);
});

// ---- sorting ----
const rows = [
  sar("late", { dueDate: at(2026, 11, 10), createdAt: at(2026, 10, 12) }),                       // 6 days overdue
  sar("soon", { dueDate: at(2026, 11, 18), createdAt: at(2026, 10, 20) }),                       // 2 days left
  sar("far", { dueDate: at(2026, 12, 20), createdAt: at(2026, 11, 14) }),                        // 34 days left
  sar("doneA", { status: "completed", dueDate: at(2026, 11, 5), completedAt: at(2026, 11, 3), createdAt: at(2026, 10, 1) }),
  sar("doneB", { status: "completed", dueDate: at(2026, 11, 30), completedAt: at(2026, 11, 12), createdAt: at(2026, 10, 25) }),
  sar("nodue", { dueDate: null, createdAt: at(2026, 11, 2) }),
];
const ids = (list) => list.map((r) => r.id);

t("by due date, earliest first or latest first, and one with no due date is always last", () => {
  assert.deepEqual(ids(sortSars(rows, { key: "due", dir: "asc" }, NOW)), ["doneA", "late", "soon", "doneB", "far", "nodue"]);
  assert.deepEqual(ids(sortSars(rows, { key: "due", dir: "desc" }, NOW)), ["far", "doneB", "soon", "late", "doneA", "nodue"]);
});

t("by days left, the most overdue and then the nearest come first; a completed SAR has no days left and goes last", () => {
  assert.deepEqual(ids(sortSars(rows, { key: "daysLeft", dir: "asc" }, NOW)), ["late", "soon", "far", "doneA", "doneB", "nodue"]);
  assert.deepEqual(ids(sortSars(rows, { key: "daysLeft", dir: "desc" }, NOW)), ["far", "soon", "late", "doneA", "doneB", "nodue"]);
  assert.equal(sortValue(rows[0], "daysLeft", NOW), -6);
  assert.equal(sortValue(rows[1], "daysLeft", NOW), 2);
  assert.equal(sortValue(rows[3], "daysLeft", NOW), null);
  assert.equal(sortValue(sar("today", { dueDate: at(2026, 11, 16, 9) }), "daysLeft", at(2026, 11, 16, 23)), 0, "due today is 0 days, whatever the time");
});

t("by completion date, either way round, with SARs that are not completed last", () => {
  assert.deepEqual(ids(sortSars(rows, { key: "completed", dir: "desc" }, NOW)).slice(0, 2), ["doneB", "doneA"]);
  assert.deepEqual(ids(sortSars(rows, { key: "completed", dir: "asc" }, NOW)).slice(0, 2), ["doneA", "doneB"]);
  assert.deepEqual(ids(sortSars(rows, { key: "completed", dir: "asc" }, NOW)).slice(2), ["late", "soon", "far", "nodue"], "the rest keep their order");
});

t("the register's usual order (newest entry first) is the default, and sorting never loses or changes a SAR", () => {
  assert.deepEqual(ids(sortSars(rows, undefined, NOW)), ["far", "nodue", "doneB", "soon", "late", "doneA"]);
  assert.deepEqual(ids(sortSars(rows, { key: "entered", dir: "asc" }, NOW)), ["doneA", "late", "soon", "doneB", "nodue", "far"]);
  for (const key of Object.keys(SORT_KEYS)) for (const dir of ["asc", "desc"]) assert.equal(sortSars(rows, { key, dir }, NOW).length, rows.length);
  const before = ids(rows);
  sortSars(rows, { key: "due", dir: "asc" }, NOW);
  assert.deepEqual(ids(rows), before, "the list passed in is not reordered");
});

t("ties keep the register's order, and the labels say which way round", () => {
  const tied = [sar("x", { dueDate: at(2026, 11, 20) }), sar("y", { dueDate: at(2026, 11, 20) }), sar("z", { dueDate: at(2026, 11, 20) })];
  assert.deepEqual(ids(sortSars(tied, { key: "due", dir: "asc" }, NOW)), ["x", "y", "z"]);
  assert.deepEqual(ids(sortSars(tied, { key: "due", dir: "desc" }, NOW)), ["x", "y", "z"]);
  assert.equal(sortWords({ key: "daysLeft", dir: "asc" }), "Days left to complete: Fewest days left first (most urgent)");
  assert.equal(sortWords({ key: "completed", dir: "desc" }), "Completion date: Most recently completed first");
});

t("the screen has the sort control, the completion date field, the completed column and the duplicate warning", () => {
  const page = readFileSync(new URL("../src/pages/GovernanceSARs.jsx", import.meta.url), "utf8");
  assert.match(page, /aria-label="Sort the register by"/);
  assert.match(page, /aria-label="Reverse the order"/);
  assert.match(page, /Date Completed/);
  assert.match(page, /<th className="py-3 pr-3">Completed<\/th>/);
  assert.match(page, /This is a different request, add it anyway/);
  assert.match(page, /rows=\{rows\}/);
  const phone = readFileSync(new URL("../src/mobile/MobileGovernanceSARs.jsx", import.meta.url), "utf8");
  assert.match(phone, /aria-label="Reverse the order"/);
  assert.match(phone, /Date completed/);
  assert.match(phone, /This is a different request, add it anyway/);
  assert.match(phone, /rows={rows}/);
  const service = readFileSync(new URL("../src/modules/governance/services/sarService.js", import.meta.url), "utf8");
  assert.match(service, /checkCompletionDate\(form\)/);
  assert.match(service, /updates\.completedAt = deleteField\(\)/);
});

t("opening a SAR shows its details as the form: read and change in one place, with no separate Edit step (desktop and phone)", () => {
  const page = readFileSync(new URL("../src/pages/GovernanceSARs.jsx", import.meta.url), "utf8");
  const phone = readFileSync(new URL("../src/mobile/MobileGovernanceSARs.jsx", import.meta.url), "utf8");
  assert.match(page, /<SarFormPanel embedded open sar=\{sar\}/, "the SAR team see the form inside the SAR's own page");
  assert.doesNotMatch(page, /onClick=\{\(\) => setEditing\(sar\)\}/, "no separate edit button on the register");
  assert.doesNotMatch(page, /onEdit\?\.\(sar\)/, "no Edit button in the SAR's page");
  assert.match(page, /Open \/ edit/);
  assert.match(page, /Undo my changes/);
  assert.match(page, /You have changes that are not saved yet\./);
  assert.match(page, /if \(embedded\) \{ resync\.current = true;/, "saving in place keeps the page open");
  assert.match(page, /recordCompleted/, "reopening a SAR from the status buttons cannot be undone by the form's old completion date");
  assert.match(phone, /<SarFormSheet embedded sar=\{sar\}/);
  assert.doesNotMatch(phone, /Edit details/);
  assert.doesNotMatch(phone, /onEdit/);
  assert.match(phone, /Undo my changes/);
});

t("Completed waits for Sent: only a Sent (or archived) SAR is finished, and SARs completed before the Sent step existed stay finished", () => {
  assert.equal(isAwaitingSend(sar(1, { status: "completed", awaitingSend: true })), true);
  assert.equal(isDone(sar(1, { status: "completed", awaitingSend: true })), false, "completed but not sent is still on the live list");
  assert.equal(isDone(sar(2, { status: "sent" })), true);
  assert.equal(isDone(sar(3, { status: "archived" })), true);
  assert.equal(isDone(sar(4, { status: "completed" })), true, "an old completed SAR has no awaitingSend mark and stays in the completed pile");
  assert.equal(isAwaitingSend(sar(4, { status: "completed" })), false);
  assert.equal(isAwaitingSend(sar(5, { status: "sent", awaitingSend: true })), false);
  for (const status of ["new", "assigned", "in_progress", "quality_check"]) assert.equal(isDone(sar(6, { status })), false, status);
});

t("the service moves a SAR through Completed to Sent, and back out cleanly", () => {
  const service = readFileSync(new URL("../src/modules/governance/services/sarService.js", import.meta.url), "utf8");
  const status = service.slice(service.indexOf("export async function updateSarStatus"), service.indexOf("export async function updateSarChecklist"));
  assert.match(status, /status === SAR_STATUSES\.completed\) \{[\s\S]*?updates\.awaitingSend = true;/, "Completed marks it as waiting to be sent");
  assert.match(status, /status === SAR_STATUSES\.sent\) \{[\s\S]*?updates\.awaitingSend = deleteField\(\);[\s\S]*?updates\.sentAt = serverTimestamp\(\);[\s\S]*?updates\.sentByName/, "Sent clears the mark and records when and by whom");
  assert.match(status, /reopened[\s\S]*?updates\.awaitingSend = deleteField\(\);[\s\S]*?updates\.sentAt = deleteField\(\)/, "reopening clears both");
  assert.match(service, /sent: "Sent"/);
  assert.match(service, /awaitingSend: true, completedAt/, "a SAR created with a completion date also waits for Sent");
  assert.match(service, /updates\.status = SAR_STATUSES\.completed;\s*updates\.awaitingSend = true;/, "so does one completed from the edit form");
  assert.match(service, /isAwaitingSend\(sar\) \? "Completed, not yet sent"/);
});

t("the Sent button only works on a completed SAR and Sent ones are in the completed pile on both screens", () => {
  const desk = readFileSync(new URL("../src/pages/GovernanceSARs.jsx", import.meta.url), "utf8");
  const phone = readFileSync(new URL("../src/mobile/MobileGovernanceSARs.jsx", import.meta.url), "utf8");
  assert.match(desk, /SAR_STATUSES\.completed, SAR_STATUSES\.sent\]\.map/);
  assert.match(desk, /status === SAR_STATUSES\.sent && !isAwaitingSend\(sar\)/);
  assert.match(desk, /const openRows = rows\.filter\(\(r\) => !isDone\(r\)\)/);
  assert.match(desk, /const completed = isDone\(sar\);/);
  assert.match(phone, /status === SAR_STATUSES\.sent && !isAwaitingSend\(sar\)/);
  assert.match(phone, /const isOpen = \(sar\) => !isDone\(sar\);/);
});

t("Awaiting response keeps a SAR open and counts how long it has waited", () => {
  const waiting = sar(7, { status: AWAITING, awaitingAskedOn: "2026-11-10", awaitingReasons: ["identity"], awaitingRounds: 1 });
  assert.equal(isAwaitingResponse(waiting), true); assert.equal(isDone(waiting), false, "still open: it keeps its due date and is chased");
  assert.equal(waitingDays(waiting, NOW), 6); assert.equal(waitingDays(sar(8), NOW), null);
  assert.equal(awaitingText(waiting, NOW), "Waiting 6 days for a response (asked 10/11/2026): proof of identity");
  assert.equal(awaitingText({ ...waiting, awaitingRounds: 2, awaitingReasons: ["identity", "authority"] }, NOW), "Waiting 6 days for a response (asked 10/11/2026, 2 times): proof of identity, proof of authority or consent");
  assert.equal(awaitingText(sar(9), NOW), "");
  assert.ok(sortValue(waiting, "daysLeft", NOW) !== null, "it still has days left to the due date");
});

t("asking: a real day, not in the future, not before the request came in; the stage it came from is remembered; asking again is another round", () => {
  assert.match(askProblem({ askedOn: "", today: "2026-11-16" }), /Give the day/);
  assert.match(askProblem({ askedOn: "2026-11-17", today: "2026-11-16" }), /in the future/);
  assert.match(askProblem({ askedOn: "2026-10-30", receivedDate: "2026-11-01", today: "2026-11-16" }), /before the request was received/);
  assert.equal(askProblem({ askedOn: "2026-11-05", receivedDate: "2026-11-01", today: "2026-11-16" }), "");
  const first = awaitingPlan({ before: sar(1, { status: "quality_check" }), askedOn: "2026-11-05", reasons: ["identity", "bogus"], today: "2026-11-16" });
  assert.deepEqual(first.set, { awaitingAskedOn: "2026-11-05", awaitingReasons: ["identity"], awaitingRounds: 1, awaitingClockFrom: "2026-11-05", awaitingFromStatus: "quality_check" });
  assert.match(first.activity.message, /Asked for proof of identity on 05\/11\/2026.*time limit is stopped from 05\/11\/2026/);
  const again = awaitingPlan({ before: sar(1, { status: AWAITING, ...first.set }), askedOn: "2026-11-12", reasons: [], today: "2026-11-16" });
  assert.equal(again.set.awaitingRounds, 2); assert.equal(again.set.awaitingFromStatus, "quality_check", "asking again does not forget where it came from");
  assert.match(again.activity.message, /Asked again \(second time\) for more information on 12\/11\/2026/);
  assert.equal(awaitingPlan({ before: sar(2, { status: "new" }), askedOn: "2026-11-05", today: "2026-11-16" }).set.awaitingFromStatus, "in_progress", "a new SAR goes back to In progress");
  assert.throws(() => awaitingPlan({ before: sar(3, { status: "sent" }), askedOn: "2026-11-05", today: "2026-11-16" }), /already finished/);
  assert.throws(() => awaitingPlan({ before: sar(3, { status: "completed" }), askedOn: "2026-11-05", today: "2026-11-16" }), /already finished/);
  assert.equal(awaitingPlan({ before: sar(3, { status: "completed", awaitingSend: true }), askedOn: "2026-11-05", today: "2026-11-16" }).set.awaitingRounds, 1, "completed but not yet sent can still go back to waiting");
  assert.equal(ASK_REASONS.length, 4);
});

t("leaving Awaiting response says how long the reply took", () => {
  const waiting = sar(7, { status: AWAITING, awaitingAskedOn: "2026-11-15" });
  assert.equal(leavingAwaiting({ before: waiting, to: "in_progress", now: NOW }), "The response had been awaited for 1 day.");
  assert.equal(leavingAwaiting({ before: waiting, to: AWAITING, now: NOW }), null);
  assert.equal(leavingAwaiting({ before: sar(8), to: "in_progress", now: NOW }), null);
});

t("the service and both screens wire the stage in: it sits before Completed, keeps the due date, and clears its marks on leaving", () => {
  const service = readFileSync(new URL("../src/modules/governance/services/sarService.js", import.meta.url), "utf8");
  const desk = readFileSync(new URL("../src/pages/GovernanceSARs.jsx", import.meta.url), "utf8");
  const phone = readFileSync(new URL("../src/mobile/MobileGovernanceSARs.jsx", import.meta.url), "utf8");
  assert.ok(service.indexOf("awaiting_response:") < service.indexOf("completed:"), "listed before Completed");
  assert.match(service, /status === SAR_STATUSES\.awaiting_response\) \{[\s\S]*?awaitingPlan\([\s\S]*?\} else \{\s*for \(const key of AWAIT_FIELDS\) updates\[key\] = deleteField\(\);/);
  const update = service.slice(service.indexOf("export async function updateSarStatus"));
  assert.ok(!/dueDate/.test(update.slice(0, update.indexOf("resume = resumePlan("))), "asking never touches the due date: it moves only when the reply is recorded");
  assert.match(update, /resume = resumePlan\(\{ before, receivedOn: options\.receivedOn \|\| "", today: localDay\(new Date\(\)\) \}\);\s*if \(resume\?\.newDue\) \{\s*updates\.dueDate = Timestamp\.fromDate\(resume\.newDue\);/, "the days waited are added to the due date, and kept");
  for (const screen of [desk, phone]) { assert.match(screen, /SarAwaitingPanel/); assert.match(screen, /before: sar/); }
  assert.match(desk, /SAR_STATUSES\.quality_check, SAR_STATUSES\.awaiting_response, SAR_STATUSES\.completed/);
  const functionsDue = readFileSync(new URL("../functions/services/dueNotificationService.js", import.meta.url), "utf8");
  assert.match(functionsDue, /SAR_OPEN = \[[^\]]*"awaiting_response"/, "it is still read, so a SAR waiting on something that does not stop the clock is chased");
  assert.match(functionsDue, /if \(clockStopped\(sar\)\) return \[\];/, "but one whose clock is stopped is not reminded about");
  assert.match(readFileSync(new URL("../src/desktop/alerts/DesktopAlertsHost.jsx", import.meta.url), "utf8"), /OPEN_SAR_STATUSES = \[[^\]]*awaiting_response/);
});

// ---- the clock ----
t("the clock stops only for proof of identity, proof of authority or what is wanted (the ICO's rule), not for anything else", () => {
  assert.deepEqual(PAUSING_REASONS, ["identity", "authority", "clarify"]);
  assert.equal(pausesClock(["other"]), false); assert.equal(pausesClock([]), false); assert.equal(pausesClock(["other", "clarify"]), true);
  const none = awaitingPlan({ before: sar(1, { status: "in_progress" }), askedOn: "2026-11-05", reasons: ["other"], today: "2026-11-16" });
  assert.equal(none.set.awaitingClockFrom, undefined); assert.match(none.activity.message, /does not stop the time limit/);
  const waitingOther = sar(1, { status: AWAITING, ...none.set });
  assert.equal(clockStopped(waitingOther), false); assert.equal(sarDue(waitingOther, NOW), waitingOther.dueDate, "the stored date, untouched");
});

t("the days stopped are counted as the ICO does: the day asked to the day the reply arrived, a same-day reply is one day", () => {
  assert.equal(daysStopped("2026-05-15", "2026-05-18"), 4, "the ICO's own example: asked 15 May, received 18 May, the deadline moves 4 days");
  assert.equal(daysStopped("2026-07-02", "2026-07-02"), 1, "asked and answered the same day: one day, not none");
  assert.equal(daysStopped("2026-12-30", "2027-01-02"), 4, "across the new year");
  assert.equal(daysStopped("", "2026-05-18"), 0);
});

t("while the clock is stopped the due date moves a day for each day waited, so the SAR is never overdue because of the wait", () => {
  const waiting = sar(2, { status: AWAITING, awaitingAskedOn: "2026-11-10", awaitingReasons: ["identity"], awaitingClockFrom: "2026-11-10", dueDate: at(2026, 11, 14) });
  assert.equal(clockStopped(waiting), true);
  const day = (d) => sarDue(waiting, d).getDate();
  assert.equal(day(new Date(2026, 10, 10, 9)), 15, "asked today: one day stopped, due 14th becomes 15th");
  assert.equal(day(new Date(2026, 10, 16, 15)), 21, "seven days stopped (10th to 16th inclusive): the 14th has become the 21st");
  assert.equal(sortValue(waiting, "daysLeft", new Date(2026, 10, 16)), 5, "still 5 days left, not overdue by 2");
  assert.equal(sortValue(waiting, "daysLeft", new Date(2026, 10, 16)), sortValue(waiting, "daysLeft", new Date(2026, 10, 12)), "the days left do not shrink while it waits");
  assert.match(clockWords(waiting, NOW), /clock is stopped \(since 10\/11\/2026, 7 days so far\)/);
  const legacy = { ...waiting }; delete legacy.awaitingClockFrom; assert.equal(clockFrom(legacy), "2026-11-10", "a SAR waiting from before the clock was added uses its day asked");
  assert.equal(clockFrom(sar(3, { status: "in_progress", awaitingClockFrom: "2026-11-10" })), "", "only while awaiting");
});

t("asking again does not restart the clock, and recording the reply saves the new due date and says how it moved", () => {
  const first = awaitingPlan({ before: sar(1, { status: "in_progress" }), askedOn: "2026-11-05", reasons: ["identity"], today: "2026-11-16" });
  const again = awaitingPlan({ before: sar(1, { status: AWAITING, ...first.set }), askedOn: "2026-11-12", reasons: ["other"], today: "2026-11-16" });
  assert.equal(again.set.awaitingClockFrom, "2026-11-05", "still stopped from the first day");
  const waiting = sar(1, { status: AWAITING, ...first.set, dueDate: at(2026, 11, 29) });
  const plan = resumePlan({ before: waiting, receivedOn: "2026-11-09", today: "2026-11-16" });
  assert.equal(plan.days, 5); assert.equal(plan.newDue.getDate(), 4); assert.equal(plan.newDue.getMonth(), 11, "29 November plus 5 days is 4 December");
  assert.match(plan.message, /stopped for 5 days \(05\/11\/2026 to 09\/11\/2026\)\. The due date moved from 29\/11\/2026 to 04\/12\/2026/);
  assert.equal(resumePlan({ before: waiting, today: "2026-11-16" }).days, 12, "left out: the reply is taken as today");
  assert.equal(resumePlan({ before: sar(1, { status: AWAITING, awaitingAskedOn: "2026-11-05", awaitingReasons: ["other"] }), today: "2026-11-16" }), null, "nothing to move when the clock was running");
  assert.throws(() => resumePlan({ before: waiting, receivedOn: "2026-11-17", today: "2026-11-16" }), /in the future/);
  assert.throws(() => resumePlan({ before: waiting, receivedOn: "2026-11-01", today: "2026-11-16" }), /before the requester was asked/);
  assert.throws(() => resumePlan({ before: waiting, receivedOn: "soon", today: "2026-11-16" }), /Give the day/);
});

t("the screens and the reminders use the clock, and the panel tells the team the rule", () => {
  const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
  const panel = read("src/modules/governance/components/SarAwaitingPanel.jsx");
  assert.match(panel, /Reply arrived on/); assert.match(panel, /receivedOn \}\)|receivedOn }/);
  assert.match(panel, /Only ask for what you genuinely need, and ask as soon as you can/); assert.match(panel, /does not stop the time limit/);
  for (const path of ["src/pages/GovernanceSARs.jsx", "src/mobile/MobileGovernanceSARs.jsx"]) assert.match(read(path), /sarDue\(/, `${path} shows the clock-aware due date`);
  assert.match(read("src/desktop/alerts/alertRules.js"), /if \(clockStopped\(sar\)\) return null;/, "no corner alert for a stopped SAR");
  assert.match(read("src/modules/governance/services/sarService.js"), /label: "Clock stopped"/);
  for (const path of ["functions/services/sarReminderService.js", "functions/services/notificationService.js"]) assert.match(read(path), /sarDue\(/);
});

console.log(`\n${n} checks passed`);
