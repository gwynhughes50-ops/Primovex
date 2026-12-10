const test = require("node:test");
const assert = require("node:assert/strict");
const { mask, unmask, checkProofread } = require("../services/proofreadService");

const ok = (a, b) => { const r = checkProofread(a, b); assert.equal(r.ok, true, `${a} -> ${b}: ${r.reason}`); return r; };
const no = (a, b) => assert.equal(checkProofread(a, b).ok, false, `${a} -> ${b} should be refused`);

test("spelling, capitals, punctuation and small grammar fixes are allowed, and each change is listed", () => {
  const r = ok("i recieved the call at 10:15 and the pateint were upset", "I received the call at 10:15, and the patient was upset.");
  assert.ok(r.changes.some((c) => c.from === "recieved" && c.to === "received"));
  ok("I spoke to daughter on the phone", "I spoke to the daughter on the phone.");
  ok("She was seen alot", "She was seen a lot.");
  ok("I didnt examine them", "I didn't examine them.");
  ok("Nothing to change here.", "Nothing to change here.");
});

test("anything that changes what was said is refused", () => {
  no("I did examine the foot.", "I did not examine the foot.");
  no("There was no redness.", "There was redness.");
  no("I prescribed 10 mg daily.", "I prescribed 100 mg daily.");
  no("I prescribed 10 mg daily.", "I prescribed 10 mcg daily.");
  no("The left foot was swollen.", "The right foot was swollen.");
  no("They had hypertension.", "They had hypotension.");
  no("I called at 10:15.", "I called at 10:51.");
  no("He was in pain.", "She was in pain.");
  no("I saw the patient and gave advice.", "I carried out a thorough assessment of the patient and gave comprehensive safety netting advice.");
  no("Seen by me.", "Seen by me. I am very sorry for any distress caused to the family.");
  no("The rash had increased.", "The rash had decreased.");
  no("Something happened.", "");
});

test("names and numbers that identify people are swapped out before the model sees them, and put back", () => {
  const words = new Set(["Sam", "Gray"]);
  const text = "Mrs Jane Smith rang 07700 900123 and Sam Gray took the call.";
  const masked = mask(text, words);
  for (const hidden of ["Jane", "Smith", "07700", "Gray"]) assert.ok(!masked.text.includes(hidden), `${hidden} left in: ${masked.text}`);
  assert.equal(unmask(masked.text, masked.values), text);
  assert.equal(checkProofread("[[1]] rang me.", "Someone rang me.").ok, false, "a lost marker is refused");
});
