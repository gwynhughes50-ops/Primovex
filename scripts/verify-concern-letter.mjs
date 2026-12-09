// The "we need longer to investigate" letter in Update this case: who it can go to, what it says, and that the patient's name stays out of the organisation's copy.
import assert from "node:assert/strict";
import { LETTER_RECIPIENTS, REASON_KEYS, buildLongerLetter, letterHtml, letterProblems } from "../src/modules/governance/concernLetter.js";
import { updateChoices } from "../src/modules/governance/concernCase.js";

let n = 0;
const t = (name, fn) => { fn(); n += 1; console.log(`ok  ${name}`); };
const base = { reference: "CON-2026-0042", newDue: "2027-01-14", previousDue: "2026-12-17", reason: "investigation", from: "A Manager", today: "2026-12-09" };

t("the update wizard offers it, and it can go to the patient, a relative, a representative or an organisation", () => {
  assert.deepEqual(LETTER_RECIPIENTS.map((r) => r.key), ["patient", "relative", "representative", "organisation"]);
  const choice = updateChoices({}, []).find((c) => c.key === "longer_letter");
  assert.ok(choice, "offered");
  assert.match(choice.label, /longer to investigate/);
});

t("each letter is addressed to its reader and says the old and the new date", () => {
  for (const recipient of ["patient", "relative", "representative", "organisation"]) {
    const text = buildLongerLetter({ ...base, recipient, name: "Mrs Jones", patientName: "Mr Jones" });
    assert.match(text, /^09\/12\/2026\n\nOur reference: CON-2026-0042/);
    assert.match(text, /Dear Mrs Jones,/);
    assert.match(text, /by 17\/12\/2026/);
    assert.match(text, /by 14\/01\/2027/);
    assert.match(text, /Yours sincerely,\n\nA Manager$/);
    assert.doesNotMatch(text, /undefined|\[object/);
  }
  assert.match(buildLongerLetter({ ...base, recipient: "relative", name: "Mrs Jones", patientName: "Mr Jones" }), /the care of Mr Jones/);
  assert.match(buildLongerLetter({ ...base, recipient: "representative", name: "Ms Ahmed", patientName: "Mr Jones" }), /on behalf of Mr Jones/);
});

t("the organisation's letter goes by the references and never carries the patient's name", () => {
  const text = buildLongerLetter({ ...base, recipient: "organisation", name: "the Complaints Team", patientName: "Mr Jones", theirRef: "HB/771" });
  assert.match(text, /Your reference: HB\/771/);
  assert.doesNotMatch(text, /Mr Jones/);
});

t("no name means Sir or Madam and Yours faithfully; an email has a subject and no date or address block", () => {
  const text = buildLongerLetter({ ...base, recipient: "patient", name: "", way: "email" });
  assert.match(text, /^Subject: Your concern \(our reference CON-2026-0042\)\n\nDear Sir or Madam,/);
  assert.match(text, /Yours faithfully,/);
  assert.doesNotMatch(text, /09\/12\/2026/);
  assert.doesNotMatch(buildLongerLetter({ ...base, previousDue: "" }), /We had hoped/);
});

t("every reason gives a sentence, and the one about the patient asking reads differently for an organisation", () => {
  for (const reason of REASON_KEYS) assert.ok(buildLongerLetter({ ...base, reason }).length > 300, reason);
  assert.match(buildLongerLetter({ ...base, reason: "patient" }), /You asked us for more time/);
  assert.match(buildLongerLetter({ ...base, reason: "patient", recipient: "organisation" }), /More time was asked for/);
  assert.doesNotMatch(buildLongerLetter({ ...base, reason: "indemnity" }), /indemnity|GMPI/i);
});

t("the letter will not be written without who, a date that has not passed, and a reason", () => {
  assert.equal(letterProblems({ recipient: "patient", newDue: "2027-01-14", reason: "other", today: "2026-12-09" }).length, 0);
  assert.equal(letterProblems({ today: "2026-12-09" }).length, 3);
  assert.match(letterProblems({ recipient: "patient", newDue: "2026-12-01", reason: "other", today: "2026-12-09" })[0], /already gone/);
});

t("typed text cannot run as markup when it is printed", () => {
  const html = letterHtml(buildLongerLetter({ ...base, name: "<script>alert(1)</script>" }));
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /&lt;script&gt;/);
});

console.log(`\n${n} passed`);
