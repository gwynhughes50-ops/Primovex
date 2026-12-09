// The letter or email that says a concern needs longer to investigate: to the patient, a relative, someone acting for them, or an organisation (the Health Board, say).
// Pure, so it can be tested. A case only holds initials, so the names are typed in when the letter is written, used on that letter and never saved. The organisation letter
// never carries the patient's name: it goes by the references. The person writing can change any of it before it is printed or copied.

export const LETTER_RECIPIENTS = [
  { key: "patient", label: "The patient", note: "The person the concern is about" },
  { key: "relative", label: "A relative", note: "A family member who raised it" },
  { key: "representative", label: "Their representative", note: "Someone acting for them, such as an advocate or a solicitor" },
  { key: "organisation", label: "An organisation", note: "For example the Health Board" },
];
export const LETTER_WAYS = [{ key: "letter", label: "A letter" }, { key: "email", label: "An email" }];

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const uk = (key) => (DATE.test(String(key || "")) ? String(key).split("-").reverse().join("/") : "");
const clean = (value) => String(value || "").replace(/\s+/g, " ").trim();

// what each reason for more time says, for the people it is going to
const REASON_TEXT = {
  investigation: () => "We want to be sure the concern is looked into properly and that our reply is complete and accurate, and this is taking longer than we expected.",
  indemnity: () => "We are waiting for advice from another organisation that is helping us look into this, and we want to have it before we reply.",
  gmpi: () => "We are waiting for advice from another organisation that is helping us look into this, and we want to have it before we reply.",
  healthboard: () => "We are waiting for information from the Health Board, and we want to have it before we reply.",
  patient: (to) => (to === "organisation" ? "More time was asked for, and we have agreed to it." : "You asked us for more time, and we are happy to give it."),
  other: () => "There are further steps we need to take before we can give a full and accurate reply.",
};
export const REASON_KEYS = Object.keys(REASON_TEXT);

// what the letter needs before it can be written, in words for the person writing it
export function letterProblems({ recipient, newDue, reason, today }) {
  const problems = [];
  if (!LETTER_RECIPIENTS.some((r) => r.key === recipient)) problems.push("Choose who you are writing to.");
  if (!DATE.test(String(newDue || ""))) problems.push("Choose the new date for the full reply.");
  else if (today && newDue < today) problems.push("The new date has already gone.");
  if (!REASON_KEYS.includes(reason)) problems.push("Say why more time is needed.");
  return problems;
}

// The text of the letter. previousDue = the date we had given for the full reply (yyyy-mm-dd or ""), newDue = the new one.
export function buildLongerLetter({ reference = "", recipient = "patient", name = "", patientName = "", theirRef = "", way = "letter", newDue = "", previousDue = "", reason = "investigation", from = "", today = "" } = {}) {
  const who = clean(name);
  const patient = clean(patientName) || "the patient";
  const to = LETTER_RECIPIENTS.some((r) => r.key === recipient) ? recipient : "patient";
  const reasonLine = (REASON_TEXT[reason] || REASON_TEXT.other)(to);
  const subject = to === "organisation"
    ? `A concern raised with the practice${clean(theirRef) ? `: your reference ${clean(theirRef)}` : ""}`
    : to === "patient" ? "Your concern" : to === "relative" ? `Your concern about the care of ${patient}` : `Your concern on behalf of ${patient}`;
  const opening = {
    patient: "Thank you for contacting us about your concerns. I am writing to let you know that we need longer to look into them than we first expected.",
    relative: `Thank you for contacting us about your concerns about the care of ${patient}. I am writing to let you know that we need longer to look into them than we first expected.`,
    representative: `Thank you for contacting us on behalf of ${patient}. I am writing to let you know that we need longer to look into the concerns you have raised than we first expected.`,
    organisation: "Thank you for contacting us about a concern. I am writing to let you know that we need longer to investigate it than we first expected.",
  }[to];
  const date = previousDue && DATE.test(previousDue) && previousDue !== newDue
    ? `We had hoped to send our full reply by ${uk(previousDue)}. We now expect to send it by ${uk(newDue)}. If that changes, we will write to you again.`
    : `We now expect to send our full reply by ${uk(newDue)}. If that changes, we will write to you again.`;
  const close = to === "organisation"
    ? "I am sorry for the delay. Please contact me if you have any questions."
    : "I am sorry for the delay and for any worry it causes. If you would like to talk to us about this, or have any questions, please contact me.";
  const faithfully = !who;
  const lines = [];
  if (way === "email") lines.push(`Subject: ${subject}${clean(reference) ? ` (our reference ${clean(reference)})` : ""}`, "");
  else if (DATE.test(String(today || ""))) lines.push(uk(today), "");
  if (way !== "email") {
    if (clean(reference)) lines.push(`Our reference: ${clean(reference)}`);
    if (to === "organisation" && clean(theirRef)) lines.push(`Your reference: ${clean(theirRef)}`);
    if (clean(reference) || (to === "organisation" && clean(theirRef))) lines.push("");
    lines.push(subject, "");
  } else if (to === "organisation" && clean(theirRef)) lines.push(`Your reference: ${clean(theirRef)}`, "");
  lines.push(`Dear ${who || "Sir or Madam"},`, "", opening, "", reasonLine, "", date, "", close, "", faithfully ? "Yours faithfully," : "Yours sincerely,", "", clean(from));
  return lines.join("\n").replace(/\n+$/, "");
}

const esc = (value) => String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");

// The text as a page to print: plain, on white, for printing on the practice's letterhead. Whatever was typed is escaped.
export const letterHtml = (text) => `<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><title>Letter</title><style>
@page { size: A4; margin: 25mm 22mm; }
body { font: 12pt/1.5 Arial, Helvetica, sans-serif; color: #111; margin: 0; }
.letter { white-space: pre-wrap; }
</style></head><body><div class="letter">${esc(text)}</div></body></html>`;
