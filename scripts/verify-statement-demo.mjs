// Clinician statements in training and demo mode: it works on this device only, is always on there, and cannot be mistaken for a real link.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DEMO_PREFIX, demoAsk, demoOpen, demoProofread, demoSave, demoSend, demoStatementsOn, demoSubscribe, demoWithdraw, isDemoToken } from "../src/modules/governance/statementDemo.js";
import { emptyStatement } from "../src/modules/governance/statementModel.js";

const store = new Map();
const events = new Map();
globalThis.window = {
  location: { origin: "https://practice.example" },
  localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) },
  addEventListener: (n, f) => events.set(n, [...(events.get(n) || []), f]),
  removeEventListener: (n, f) => events.set(n, (events.get(n) || []).filter((x) => x !== f)),
  dispatchEvent: (e) => { (events.get(e.type) || []).forEach((f) => f()); return true; },
};
globalThis.Event = class { constructor(type) { this.type = type; } };
let n = 0;
const t = (name, fn) => { fn(); n += 1; console.log(`ok  ${name}`); };
const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");

t("it is on in training, demo and staging, and not in live", () => {
  for (const [mode, expected] of [["training", true], ["demo", true], ["staging", true], ["live", false]]) { store.set("medtrak.platform.mode", mode); assert.equal(demoStatementsOn(), expected, mode); }
});

t("a practice request, written and signed, shows on the concern like a real one and goes nowhere", () => {
  store.set("medtrak.platform.mode", "training");
  const made = demoAsk({ concernId: "c1", clinicianUid: "gp", clinicianName: "Dr Practice", concerns: ["That the call was slow"], dueOn: "2099-01-01", concern: { reference: "CON-TRAIN-1", emisNumber: "5551234", patientInitials: "ab", dateOfBirth: "1980-02-01" }, askedBy: "Pat Manager" });
  const token = made.url.split("/statement/")[1];
  assert.ok(made.url.startsWith("https://practice.example/statement/demo-") && isDemoToken(token) && token.startsWith(DEMO_PREFIX));
  assert.equal(isDemoToken("a".repeat(43)), false, "a real link is never treated as practice");
  const seen = [];
  const stop = demoSubscribe("c1", (rows) => seen.push(rows));
  assert.equal(seen.at(-1).length, 1);
  assert.equal(seen.at(-1)[0].status, "asked");
  const view = demoOpen(token);
  assert.deepEqual([view.reference, view.patient, view.training, view.submitted], ["CON-TRAIN-1", "EMIS 5551234 · AB · born 01/02/1980", true, false]);
  assert.equal(seen.at(-1)[0].status, "opened");
  const content = emptyStatement(1); content.details.name = "Dr Practice";
  demoSave(token, content);
  assert.equal(seen.at(-1)[0].status, "draft");
  assert.equal(demoOpen(token).content.details.name, "Dr Practice");
  demoSend(token, content, { method: "typed", typedName: "Dr Practice" }, "Dr Practice");
  const row = seen.at(-1)[0];
  assert.deepEqual([row.status, row.signMethod, row.signedTypedName, row.createdByName], ["submitted", "typed", "Dr Practice", "Pat Manager"]);
  assert.equal(typeof row.createdAt.toDate().getTime(), "number");
  assert.equal(typeof row.expiresAt.toMillis(), "number");
  assert.equal(demoOpen(token).submitted, true);
  stop();
  const before = seen.length; demoAsk({ concernId: "c1", concerns: ["x"] });
  assert.equal(seen.length, before, "a stopped list no longer hears");
});

t("a practice request can be withdrawn, another concern's list is separate, and a missing one says so", () => {
  const a = demoAsk({ concernId: "c2", clinicianName: "Dr B", concerns: ["x"] }).url.split("/statement/")[1];
  let rows = []; demoSubscribe("c2", (r) => { rows = r; });
  assert.equal(rows.length, 1);
  demoWithdraw(a);
  assert.equal(rows[0].status, "withdrawn");
  assert.throws(() => demoOpen(a), /withdrawn/);
  assert.throws(() => demoOpen("demo-nope"), /not on this device/);
  let other = []; demoSubscribe("c1", (r) => { other = r; });
  assert.ok(other.every((r) => r.concernId === "c1"));
});

t("the practice spelling helper only fixes slips, lists them, and leaves a good sentence alone", () => {
  const r = demoProofread("i recieved teh call.  the pateint was upset.");
  assert.equal(r.text, "I received the call. The patient was upset.");
  assert.ok(r.changes.length >= 4);
  assert.deepEqual(demoProofread("I received the call.").changes, []);
});

t("the AI helper is off unless switched on, is only under the answers, and never changes anything by itself", () => {
  const service = read("../functions/services/proofreadService.js");
  assert.match(service, /config\.statementAiHelp !== true/);
  assert.match(service, /requestFor\(\{ db, token, now, write: true \}\)/, "only for a statement link that is still open");
  assert.match(service, /store: false/);
  const button = read("../src/modules/governance/components/ProofreadButton.jsx");
  assert.match(button, /Use these corrections/);
  assert.match(button, /Keep mine/);
  assert.match(read("../src/modules/governance/components/StatementPage.jsx"), /view\.aiHelp && <ProofreadButton/);
  assert.match(read("../src/pages/PracticeAdministration.jsx"), /statementAiHelp === true/);
});

t("the wiring: the switch is bypassed in practice modes, the page says it is practice, and real links never reach the practice store", () => {
  const client = read("../src/modules/governance/statementClient.js");
  assert.match(client, /statementsOn = \(toggles, uid\) => demoStatementsOn\(\) \|\| moduleMode\("statements"/);
  assert.match(client, /askForStatement = .*demoStatementsOn\(\) \? Promise\.resolve\(demoAsk/);
  for (const fn of ["openStatement", "saveStatementDraft", "sendSignedStatement", "withdrawStatement"]) assert.match(client, new RegExp(fn + " = .*isDemoToken[(]"), fn);
  assert.match(read("../src/modules/governance/components/StatementPage.jsx"), /Practice only\. This is a training statement\. Nothing is sent/);
  assert.match(read("../src/modules/governance/components/ConcernWizards.jsx"), /statementsSwitchedOn\(moduleToggles/);
  assert.match(read("../src/modules/governance/components/StatementsPanel.jsx"), /statementsOn\(moduleToggles/);
  assert.doesNotMatch(read("../src/modules/governance/statementDemo.js"), /httpsCallable|firebase/);
});

console.log(`\n${n} passed`);
