// Clinician statements: the questions follow the practice's template, a finished statement needs what it should, nothing odd can be kept, and the server's switches and links are as intended.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  CHECKLIST, CONTACT_FIELDS, MAX_CONTACTS, ROLES, contactFieldsFor, needsRegistration, stepFor, STEPS, TEXT_FIELDS, allProblems, cleanConcernLines, cleanStatement, emptyContact, emptyStatement, requestStatus, signatureProblem, statementText, stepProblems, typedNameProblem,
} from "../src/modules/governance/statementModel.js";
import { updateChoices } from "../src/modules/governance/concernCase.js";
import { moduleMode } from "../src/core/identity/moduleAccess.js";

let n = 0;
const t = (name, fn) => { fn(); n += 1; console.log(`ok  ${name}`); };
const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
const concerns = ["That the call was not taken seriously", "That no home visit was offered"];
const finished = () => {
  const c = emptyStatement(concerns.length);
  c.details = { name: "Dr Sam Gray", role: "Salaried GP", roleOther: "", registration: "1234567", dates: ["2026-11-03"] };
  for (const f of TEXT_FIELDS) c.text[f] = "I recall it.";
  c.contacts = [{ ...emptyContact(), type: "telephone", date: "2026-11-03", history: "My record states a cough." }];
  c.responses = ["One.", "Two."];
  c.sign = { agreed: true, checks: CHECKLIST.map((_, i) => i) };
  return c;
};

t("the parts are the template's, in its order", () => {
  assert.deepEqual(STEPS.map((s) => s.title.replace(/^\d\. /, "")), ["Before you begin", "About you", "Introduction", "Sources", "Background", "Your contact with the patient", "Your clinical reasoning", "Response to the concerns raised about your care", "Communication with the patient and family", "Reflection and learning", "Anything else", "Check it, sign it and send it"]);
  assert.deepEqual(CONTACT_FIELDS.map((f) => f.key), ["type", "date", "time", "present", "why", "history", "examination", "investigations", "assessment", "plan", "advice"]);
  assert.equal(CHECKLIST.length, 6);
});

t("a finished statement has nothing missing, and each part says what is missing when it is not", () => {
  assert.deepEqual(allProblems(finished(), { concerns }), []);
  const c = finished();
  c.text.reflection = ""; c.responses[1] = ""; c.details.registration = "x"; c.contacts[0].history = ""; c.sign.checks = [0]; c.sign.agreed = false;
  const missing = Object.fromEntries(allProblems(c, { concerns }).map((m) => [m.step, m.problems]));
  assert.ok(missing.details[0].includes("registration"));
  assert.ok(missing.reflection[0].includes("has to be completed"));
  assert.ok(missing.contacts[0].includes("Contact 1"));
  assert.ok(missing.responses[0].includes("Concern 2"));
  assert.equal(missing.sign.length, 2);
  const optional = finished(); optional.text.background = ""; optional.text.communication = ""; optional.text.anything = "";
  assert.deepEqual(allProblems(optional, { concerns }), [], "background, communication and anything else are optional");
});

t("whatever is sent is cut to the right shape and size", () => {
  const dirty = cleanStatement({ details: { name: "  A   B ", role: "Wizard", registration: "x".repeat(99), dates: ["2026-02-30", "2026-11-03", "2026-11-03", "nope"] }, text: { intro: `a\r\n\r\n\r\n\r\n\r\nb${"z".repeat(9000)}` }, contacts: Array.from({ length: 30 }, () => ({ type: "carrier pigeon", date: "tomorrow", time: "25:99", history: "h" })), responses: ["a", "b", "c", "d"], sign: { agreed: "yes", checks: [0, 0, 9, "2", -1] }, extra: 1 }, 2);
  assert.equal(dirty.details.name, "A B");
  assert.equal(dirty.details.role, "");
  assert.equal(dirty.details.registration.length, 30);
  assert.deepEqual(dirty.details.dates, ["2026-11-03"]);
  assert.ok(dirty.text.intro.length <= 8000 && !dirty.text.intro.includes("\n\n\n\n"));
  assert.equal(dirty.contacts.length, MAX_CONTACTS);
  assert.deepEqual([dirty.contacts[0].type, dirty.contacts[0].date, dirty.contacts[0].time], ["", "", ""]);
  assert.equal(dirty.responses.length, 2);
  assert.equal(dirty.sign.agreed, false);
  assert.deepEqual(dirty.sign.checks, [0, 2]);
  assert.equal(Object.hasOwn(dirty, "extra"), false);
  assert.ok(ROLES.includes("Salaried GP"));
});

t("the concerns listed are short single lines", () => {
  assert.deepEqual(cleanConcernLines(["  a\n\nb  ", "", "c"]), ["a b", "c"]);
  assert.equal(cleanConcernLines(Array.from({ length: 30 }, () => "x")).length, 10);
});

t("the drawn signature must be a small PNG", () => {
  assert.match(signatureProblem(""), /Draw your signature/);
  assert.match(signatureProblem("data:image/jpeg;base64,AAAA"), /could not be used/);
  assert.match(signatureProblem("data:image/png;base64,AAAAAAAAAAAAAAAAAAAA"), /could not be used/);
  assert.match(signatureProblem(`data:image/png;base64,iVBORw0KGgo${"A".repeat(200000)}`), /could not be used/);
  assert.equal(signatureProblem(`data:image/png;base64,iVBORw0KGgo${"A".repeat(200)}`), "");
});

t("a typed name is the fallback when nothing can be drawn, and the statement says which way it was signed", () => {
  assert.match(typedNameProblem(""), /full name/);
  assert.match(typedNameProblem("A"), /full name/);
  assert.match(typedNameProblem("<b>Sam Gray</b>"), /does not look like a name/);
  assert.equal(typedNameProblem("  Sam   Gray "), "");
  const text = statementText(finished(), { reference: "CON-1", patient: "EMIS 1", concerns, submittedOn: "2026-12-09", signedBy: "Dr Sam Gray", signMethod: "typed", typedName: "Sam Gray" });
  assert.match(text, /Signed electronically by: Dr Sam Gray, in Primovex, by typing their name: Sam Gray/);
});

t("the statement reads in the template's order and says who signed it", () => {
  const text = statementText(finished(), { reference: "CON-1", patient: "EMIS 5551234", concerns, submittedOn: "2026-12-09", signedBy: "Dr Sam Gray" });
  const order = ["Concern reference: CON-1", "1. Introduction", "2. Sources", "4. Your contact with the patient", "Contact 1: 03/11/2026", "5. Your clinical reasoning", "6. Response to the concerns raised about your care", "Concern 2: That no home visit was offered", "8. Reflection and learning", "Statement of truth", "Signed electronically by: Dr Sam Gray"];
  let at = -1;
  for (const part of order) { const i = text.indexOf(part); assert.ok(i > at, part); at = i; }
  assert.ok(text.includes("Date: 09/12/2026"));
});

t("a link stops being usable when it expires, and the statuses are plain", () => {
  assert.equal(requestStatus({ status: "opened", expiresAtMs: 1000 }, 2000), "expired");
  assert.equal(requestStatus({ status: "submitted", expiresAtMs: 1000 }, 2000), "submitted");
  assert.equal(requestStatus({ status: "draft", expiresAtMs: 9000 }, 2000), "draft");
});

t("the case only offers to ask for a statement when the module is on, and the module is off unless it was deliberately switched on", () => {
  assert.equal(updateChoices({}, []).some((c) => c.key === "statement_request"), false);
  assert.equal(updateChoices({}, [], new Date(), { statements: true }).some((c) => c.key === "statement_request"), true);
  assert.equal(moduleMode("statements", undefined, "u1"), "off");
  assert.equal(moduleMode("statements", { disabled: false, allowUids: [] }, "u1"), "everyone");
});

t("the server's entry points: asking and withdrawing need the concerns team, writing needs only the link, signing needs a signed-in user, and the rules keep clients out", () => {
  const index = read("../functions/index.js");
  const block = (name) => index.slice(index.indexOf(`exports.${name} =`), index.indexOf("});", index.indexOf(`exports.${name} =`)));
  assert.match(block("createStatementRequest"), /requireStatementsTeam/);
  assert.match(block("withdrawStatementRequest"), /requireStatementsTeam/);
  for (const open of ["statementOpen", "statementSave"]) { assert.doesNotMatch(block(open), /assertSignedIn/, open); assert.match(block(open), /requireStatementsOn/, open); }
  assert.match(block("statementSend"), /assertSignedIn/);
  assert.match(block("statementSend"), /callerUid: request\.auth\.uid/);
  assert.match(block("statementSend"), /governance\.statement\.signed/);
  assert.match(block("statementSend"), /appendGovernedAuditEvent/);
  assert.match(index.slice(index.indexOf("async function requireStatementsTeam"), index.indexOf("async function requireStatementsOn")), /governance\.concernsTeam/);
  const rules = read("../firestore.rules");
  assert.match(rules, /match \/governance_statement_requests\/\{requestId\}[\s\S]*?allow create, update, delete: if false;/);
});

t("the page is on the phone and the PC routes, signing is drawn (phone or mouse) or typed, always signed in, and the case shows the panel", () => {
  assert.match(read("../src/apps/MobileApp.jsx"), /\/statement\/:token" element=\{<StatementPage onPhone \/>\}/);
  assert.match(read("../src/apps/DesktopApp.jsx"), /\/statement\/:token" element=\{<StatementPage \/>\}/);
  const page = read("../src/modules/governance/components/StatementPage.jsx");
  assert.match(page, /Type my name instead/);
  assert.match(page, /added to the audit log/);
  assert.match(page, /\{user && \(/);
  assert.match(page, /navigate\("\/login", \{ state: \{ from: location\.pathname \} \}\)/);
  assert.match(read("../src/pages/GovernanceConcerns.jsx"), /<StatementsPanel /);
  assert.match(read("../src/mobile/MobileGovernanceConcerns.jsx"), /<StatementsPanel /);
});

t("staff without a registration can finish: the number is a must only for roles that have to be registered", () => {
  for (const role of ["Healthcare Assistant", "Mental Health Practitioner", "Pharmacy Technician", "Practice Manager", "Reception or Care Navigator", "Secretary or Administrator", "Other"]) {
    const c = finished(); c.details.role = role; c.details.roleOther = "Something"; c.details.registration = "";
    assert.deepEqual(stepProblems("details", c), [], role);
  }
  for (const role of ["GP Partner", "Salaried GP", "Practice Nurse", "Clinical Pharmacist", "Paramedic"]) assert.equal(needsRegistration(role), true, role);
  const nurse = finished(); nurse.details.role = "Practice Nurse"; nurse.details.registration = "";
  assert.match(stepProblems("details", nurse)[0], /registration/);
  const odd = finished(); odd.details.role = "Healthcare Assistant"; odd.details.registration = "!!";
  assert.match(stepProblems("details", odd)[0], /leave it empty/);
});

t("reception, admin and management are not asked clinical questions, and their statement reads in their words", () => {
  const keys = contactFieldsFor("Reception or Care Navigator").map((f) => f.key);
  assert.deepEqual(keys, ["type", "date", "time", "present", "why", "history", "advice"]);
  assert.equal(contactFieldsFor("Healthcare Assistant").length, CONTACT_FIELDS.length);
  assert.equal(contactFieldsFor("Mental Health Practitioner").length, CONTACT_FIELDS.length);
  const reasoning = STEPS.find((s) => s.id === "reasoning");
  assert.equal(stepFor(reasoning, "Practice Manager").title, "5. What you did and why");
  assert.equal(stepFor(reasoning, "Salaried GP").title, "5. Your clinical reasoning");
  const c = finished(); c.details.role = "Practice Manager"; c.details.registration = ""; c.contacts[0].examination = "typed before the role was changed";
  assert.deepEqual(allProblems(c, { concerns }), []);
  const text = statementText(c, { reference: "CON-1", patient: "EMIS 1", concerns, submittedOn: "2026-12-10" });
  assert.match(text, /Professional registration: none/);
  assert.match(text, /5\. What you did and why/);
  assert.match(text, /What was said and done: My record states/);
  assert.doesNotMatch(text, /typed before the role was changed|clinical reasoning/);
});

console.log(`\n${n} passed`);
