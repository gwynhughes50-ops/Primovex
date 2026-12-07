import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { alertSentText, buildDeskIncidentDoc, deskOutOfRange } from "../src/mobile/fridgeCheck.js";
import { EMPTY_ALERT_STATE, afterDismiss, afterShown, afterSnooze, buildAlertPayload, shouldShowAlert, summariseDueItems } from "../src/desktop/alerts/alertRules.js";
import { keptByClearAll } from "../src/services/notificationCentreService.js";
import { DOMAIN_ROUTING } from "../src/operations/escalations/operationalEscalationService.js";

let n = 0;
const t = (name, fn) => { fn(); n += 1; console.log(`ok  ${name}`); };
const read = (path) => readFileSync(path, "utf8");
const NOW = new Date(2026, 11, 7, 10, 0).getTime(); // Monday 10am

t("a desktop reading outside the safe range is noticed, one on the edge or missing is not", () => {
  const range = { min: 2, max: 8 };
  assert.equal(deskOutOfRange(9.1, range), true);
  assert.equal(deskOutOfRange(1.9, range), true);
  assert.equal(deskOutOfRange(8, range), false);
  assert.equal(deskOutOfRange(2, range), false);
  assert.equal(deskOutOfRange("", range), false);
  assert.equal(deskOutOfRange(20, null), false);
  assert.equal(deskOutOfRange(-10, { min: -25, max: -15 }), true);
});

t("its incident has nothing missing, and no minimum or maximum that was never read", () => {
  const doc = buildDeskIncidentDoc({ unit: { id: "u1", name: "Vaccine fridge", type: "fridge", siteId: "main_branch", range: { min: 2, max: 8 } }, temp: 11, recordedBy: "Sam Test", actor: { uid: "me", displayName: "Desk" }, measuredAt: new Date(2026, 11, 7, 8, 5) });
  assert.equal(Object.values(doc).includes(undefined), false);
  assert.equal("observedMin" in doc, false);
  assert.equal(doc.openedByUid, "me", "the server only lets whoever saved it send the alert");
  assert.equal(doc.openedBy, "Sam Test");
  assert.equal(doc.status, "open");
  assert.match(doc.details, /11°C .*07\/12\/2026 at 08:05/);
});

t("the desk is told plainly when nobody could be alerted", () => {
  assert.match(alertSentText({ sent: 2, roles: ["Practice Manager"] }), /2 people have been alerted \(Practice Manager\)/);
  assert.match(alertSentText({ sent: 0 }), /Tell the Practice Manager now/);
  assert.match(alertSentText(null), /Tell the Practice Manager now/);
});

t("both desktop ways of recording a fridge problem send the alert", () => {
  const page = read("src/pages/TemperatureLog.jsx");
  assert.equal(page.match(/await sendFridgeAlert\(/g).length, 2);
});

const stock = [{ id: "stock-low-a", state: "low" }];
const fridge = { id: "n1", priority: "critical", act: true };

t("a fridge alert heads the pop-up and opens the Inbox", () => {
  const summary = summariseDueItems({ stock, notifications: [fridge], now: NOW });
  assert.equal(summary.counts.actUrgent, 1);
  assert.equal(summary.counts.notificationUrgent, 0, "counted once");
  const payload = buildAlertPayload({ displayName: "Sam Test", counts: summary.counts });
  assert.equal(payload.lines[0].text, "1 fridge or compliance alert to act on");
  assert.equal(payload.title, "Hi Sam, an alert needs action now");
  assert.equal(payload.openPath, "/notifications");
});

t("a new fridge alert gets through a snooze once, and the snooze carries on", () => {
  const quiet = summariseDueItems({ stock, now: NOW });
  const snoozed = afterSnooze(afterShown(EMPTY_ALERT_STATE, quiet, NOW), "snooze_tomorrow", NOW);
  assert.equal(shouldShowAlert({ summary: quiet, state: snoozed, now: NOW + 60000 }), false);
  const withAlert = summariseDueItems({ stock, notifications: [fridge], now: NOW });
  assert.equal(shouldShowAlert({ summary: withAlert, state: snoozed, now: NOW + 60000 }), true);
  const after = afterShown(snoozed, withAlert, NOW + 60000);
  assert.equal(after.snoozedUntil, snoozed.snoozedUntil);
  assert.equal(shouldShowAlert({ summary: withAlert, state: after, now: NOW + 120000 }), false);
});

t("a dismissed fridge alert stays dismissed, and nothing shows at night", () => {
  const summary = summariseDueItems({ notifications: [fridge], now: NOW });
  assert.equal(shouldShowAlert({ summary, state: afterDismiss(EMPTY_ALERT_STATE, summary), now: NOW }), false);
  assert.equal(shouldShowAlert({ summary, state: EMPTY_ALERT_STATE, now: new Date(2026, 11, 7, 23, 0).getTime() }), false);
});

t("fridge and compliance alerts reach the pop-up; messages from people keep their card", () => {
  const host = read("src/desktop/alerts/DesktopAlertsHost.jsx");
  assert.match(host, /!isPersonMessage\(row\)/);
  assert.match(host, /act: isActionAlert\(row\)/);
});

t("Clear all keeps unread urgent notifications, including overdue ones", () => {
  const past = new Date(NOW - 86400000);
  assert.equal(keptByClearAll({ read: false, priority: "critical" }, new Date(NOW)), true);
  assert.equal(keptByClearAll({ read: false, priority: "high" }, new Date(NOW)), true);
  assert.equal(keptByClearAll({ read: false, priority: "routine", dueDate: past }, new Date(NOW)), true);
  assert.equal(keptByClearAll({ read: true, priority: "critical" }, new Date(NOW)), false);
  assert.equal(keptByClearAll({ read: false, priority: "critical", status: "completed" }, new Date(NOW)), false);
  assert.equal(keptByClearAll({ read: false, priority: "routine" }, new Date(NOW)), false);
});

t("no switches for things Primovex does not do", () => {
  for (const path of ["src/pages/Notifications.jsx", "src/pages/AdminDashboard.jsx"]) {
    assert.doesNotMatch(read(path), /Email alerts|Low stock emails|Incident emails|Push notifications/, path);
  }
});

t("the phone names the same teams the server sends to", () => {
  const { AREAS } = createRequire(`${process.cwd()}/package.json`)("./functions/services/teamReportService.js");
  for (const [area, { team }] of Object.entries(AREAS)) assert.equal(DOMAIN_ROUTING[area]?.team, team, area);
  assert.deepEqual(Object.keys(DOMAIN_ROUTING).filter((area) => area !== "facilities").sort(), Object.keys(AREAS).sort());
});

t("a report is only called sent once the server or the maintenance list has it", () => {
  const sheet = read("src/mobile/OperationalEscalationSheet.jsx");
  assert.match(sheet, /await sendReport\(/);
  assert.doesNotMatch(sheet, /createOperationalEscalation/);
});

console.log(`\n${n} passed`);
