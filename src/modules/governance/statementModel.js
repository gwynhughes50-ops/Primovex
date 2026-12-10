// A statement for a concern, from any member of staff (clinical or not): the questions (from the practice's "Clinician statement: concern investigation" template), what a finished statement
// must contain, and how it is cleaned. A registration number is only asked for as a must from roles that have to be registered, and the non-clinical roles are not asked clinical questions.
// Pure, and shared: the page the clinician fills in, the server that keeps it and the tests all use this one copy (the server's is built from it: npm run build:statement-core).
// The patient is only ever shown by EMIS number, or initials and date of birth: never a name. The clinician is asked not to type one either.

export const MAX_TEXT = 8000; // one answer
export const MAX_SHORT = 120;
export const MAX_CONTACTS = 12;
export const MAX_CONCERNS = 10;
export const MAX_DATES = 40;

export const ROLES = ["GP Partner", "Salaried GP", "Locum GP", "GP Registrar", "Advanced Nurse Practitioner", "Practice Nurse", "Healthcare Assistant", "Mental Health Practitioner", "Clinical Pharmacist", "Pharmacy Technician", "Paramedic", "Physiotherapist", "Practice Manager", "Reception or Care Navigator", "Secretary or Administrator", "Other"];
// these must give a registration number; anyone else may give one if they have it
const REGISTERED_ROLES = new Set(["GP Partner", "Salaried GP", "Locum GP", "GP Registrar", "Advanced Nurse Practitioner", "Practice Nurse", "Clinical Pharmacist", "Paramedic", "Physiotherapist"]);
export const needsRegistration = (role) => REGISTERED_ROLES.has(role);
const NON_CLINICAL_ROLES = new Set(["Practice Manager", "Reception or Care Navigator", "Secretary or Administrator"]);
export const isNonClinical = (role) => NON_CLINICAL_ROLES.has(role);
export const CONTACT_TYPES = [
  { key: "face_to_face", label: "Face to face" },
  { key: "telephone", label: "Telephone" },
  { key: "video", label: "Video" },
  { key: "home_visit", label: "Home visit" },
  { key: "results", label: "Review of results or photographs" },
  { key: "message", label: "Online request, email or message" },
];

// What every step says to the clinician (the template's guidance, shortened to the point). `help` is shown above the question; `example` is shown as a model of the style.
export const GUIDANCE = [
  "Write in the first person (“I”), in plain English, and in date order.",
  "Stick to facts: what happened, what you did or found, what you decided and why.",
  "Make clear where each piece of information comes from: “My record states…”, “I recall…” or “It is my usual practice to…”. Never present memory or usual practice as if it were in the notes.",
  "Check every date, time and drug name against the records. For a recorded call, use the time the call started.",
  "If a call was recorded, your account must match the recording. The patient or family can ask to hear it, and the practice can let you listen first.",
  "Only describe what you did yourself. Do not comment on what colleagues did. Do not speculate about whether anything caused or changed the outcome.",
  "Spell out abbreviations the first time you use them. It is fine, and encouraged, to say you are sorry for the distress. This is not an admission of fault.",
  "Do not write the patient's name or anyone else's name. Say “the patient”, “the patient's daughter” and so on.",
  "You can ask your defence organisation or union for advice before you send this.",
];

// the steps, in order. kind: "text" is one long answer; "details", "contacts", "responses" and "sign" are their own screens.
export const STEPS = [
  { id: "start", title: "Before you begin", kind: "start" },
  { id: "details", title: "About you", kind: "details" },
  { id: "intro", title: "1. Introduction", kind: "text", field: "intro", required: true,
    help: "Say who you are, your role, and your role on the day (for example duty doctor, or on a routine clinic). Say that you are making the statement at the request of the practice for its investigation of a concern.",
    example: "I am a salaried GP at the practice. On the day of the consultation I was the duty doctor. I make this statement at the request of the practice, to assist its investigation of a concern raised by the patient's daughter." },
  { id: "sources", title: "2. Sources", kind: "text", field: "sources", required: true,
    help: "List what you have used to prepare this statement: your consultation notes, results, letters, photographs, call recordings, and your own memory. If you have little or no memory of the contact, say so. That is normal and acceptable.",
    example: "I have prepared this statement from my consultation note and the recording of the call. I have some recollection of the call itself." },
  { id: "background", title: "3. Background", kind: "text", field: "background", required: false,
    help: "Briefly set out what you knew about the patient at the time of your involvement, such as relevant conditions, living situation and recent events. Keep this to what you knew then, not what was found out later." },
  { id: "contacts", title: "4. Your contact with the patient", kind: "contacts" },
  { id: "reasoning", title: "5. Your clinical reasoning", kind: "text", field: "reasoning", required: true,
    help: "Explain why you made the decisions you did, based on what you knew at the time. Include the possibilities you considered and why you ruled them in or out. If your reasoning is not in the notes, say so clearly, for example “This is not recorded in my note, but…”.",
    example: "I considered a vascular cause. However, the history of a fall and the examination findings appeared more consistent with an injury, so I arranged an urgent podiatry referral as the usual pathway for specialist foot assessment." },
  { id: "responses", title: "6. Response to the concerns raised about your care", kind: "responses" },
  { id: "communication", title: "7. Communication with the patient and family", kind: "text", field: "communication", required: false,
    help: "Describe what was discussed, the concerns or requests the patient or family raised, and how you responded. If they asked for something you did not do (for example a home visit, a direct referral or a prescription), say what they asked for, what you said and why." },
  { id: "reflection", title: "8. Reflection and learning", kind: "text", field: "reflection", required: true,
    help: "This feeds into the significant event review. Reflect honestly, but focus on learning rather than blame. Useful phrasing includes “With the benefit of hindsight…”, “I have reflected on…” and “In future I will…”. Consider: what went well; what you might do differently, and why; learning about documentation, safety-netting, communication or referral pathways; any practice systems that made things harder; and what you will do with this learning (the significant event review, CPD, appraisal or revalidation).",
    example: "I am sorry for the distress the family experienced. With the benefit of hindsight, I have reflected on whether specialist advice could have been sought more directly once symptoms persisted. In future, where symptoms persist while a patient is waiting for a specialist appointment, I will reassess my working diagnosis and consider seeking advice directly." },
  { id: "anything", title: "9. Anything else", kind: "text", field: "anything", required: false,
    help: "Anything else you think is relevant that is not covered above. Leave this empty if there is nothing." },
  { id: "sign", title: "Check it, sign it and send it", kind: "sign" },
];

// the questions for one contact (the template's block): `kind` "pick" is chosen from a list, "date", "time", otherwise text
export const CONTACT_FIELDS = [
  { key: "type", label: "Type of contact", kind: "pick", required: true },
  { key: "date", label: "Date", kind: "date", required: true },
  { key: "time", label: "Start time (for a phone call, the time on the recording if there is one)", kind: "time", required: false },
  { key: "present", label: "Who was present, or who you spoke to (for example the patient, a daughter or a carer). Do not name family members.", kind: "text", required: false },
  { key: "why", label: "Why the contact happened: who requested it and how (for example an online request from the district nurse at 17:47)", kind: "text", required: false },
  { key: "history", label: "History: what you were told. Begin with “My record states…”, then add anything you recall that is not in the note, beginning “I also recall…”", kind: "text", required: true },
  { key: "examination", label: "Examination: what you examined and what you found. Only describe an examination you carried out. If something was not examined, say so.", kind: "text", required: false },
  { key: "investigations", label: "Investigations: tests ordered or reviewed, with results and dates", kind: "text", required: false },
  { key: "assessment", label: "Assessment: your working diagnosis and the other possibilities you considered", kind: "text", required: false },
  { key: "plan", label: "Plan: treatment, prescriptions (drug name, dose, frequency), referrals (to whom, how urgent, when sent) and follow-up", kind: "text", required: false },
  { key: "advice", label: "Advice and safety-netting: what you told the patient or family to do, when, and what to do if things got worse or the plan could not be followed", kind: "text", required: false },
];

// what non-clinical staff are asked instead, so nobody at the front desk is asked for an examination or a diagnosis
const NON_CLINICAL_STEPS = {
  intro: { help: "Say who you are, your job, and what you were doing on the day (for example on the front desk or the phones). Say that you are making the statement at the request of the practice for its investigation of a concern.", example: "I am a receptionist at the practice. On the day in question I was answering the telephones. I make this statement at the request of the practice, to assist its investigation of a concern raised by the patient's daughter." },
  sources: { help: "List what you have used to prepare this statement: your notes on the record, messages or tasks, call recordings, and your own memory. If you have little or no memory of the contact, say so. That is normal and acceptable.", example: "I have prepared this statement from the task I recorded and the recording of the call. I have some recollection of the call itself." },
  background: { help: "Briefly set out what you knew at the time, such as why the patient or family got in touch and anything already on the record that you saw. Keep this to what you knew then, not what was found out later." },
  reasoning: { title: "5. What you did and why", help: "Explain why you did what you did, based on what you knew at the time: the procedure or guidance you followed, who you passed it to, and why. If it is not recorded, say so clearly, for example “This is not recorded, but…”.", example: "I followed the practice's usual process for a same day request. I asked the questions on the care navigation guide and passed the request to the duty doctor." },
  reflection: { help: "Reflect honestly, but focus on learning rather than blame. Useful phrasing includes “With the benefit of hindsight…”, “I have reflected on…” and “In future I will…”. Consider: what went well; what you might do differently, and why; and any practice systems that made things harder.", example: "I am sorry for the distress the family experienced. With the benefit of hindsight, I have reflected on how I explained the next steps. In future I will confirm when to expect a call back." },
};
// A step as that role sees it
export const stepFor = (step, role) => (step && isNonClinical(role) ? { ...step, ...(NON_CLINICAL_STEPS[step.id] || {}) } : step);

const CLINICAL_ONLY = new Set(["examination", "investigations", "assessment", "plan"]);
const NON_CLINICAL_LABELS = {
  history: "What was said and done: what you were told and what you did. Begin with “My record states…”, then add anything you recall that is not written down, beginning “I also recall…”",
  advice: "What you told the patient or family would happen next, and who you passed it to and when",
};
// The questions for one contact as that role is asked them
export const contactFieldsFor = (role) => (isNonClinical(role) ? CONTACT_FIELDS.filter((f) => !CLINICAL_ONLY.has(f.key)).map((f) => (NON_CLINICAL_LABELS[f.key] ? { ...f, label: NON_CLINICAL_LABELS[f.key] } : f)) : CONTACT_FIELDS);

// the checks the clinician ticks before sending (the template's closing list)
export const CHECKLIST = [
  "I have checked the dates, times and drug names against the records.",
  "My account matches any call recording.",
  "I have made clear what comes from the records, from my memory and from my usual practice.",
  "I have responded to each concern listed for me.",
  "I have included a reflection.",
  "I have not written the patient's name, or the name of anyone else.",
];

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const tidyLine = (value, max = MAX_SHORT) => String(value ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
// a long answer keeps its line breaks
const tidyText = (value, max = MAX_TEXT) => String(value ?? "").replace(/\r\n?/g, "\n").replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, "").replace(/[ \t]+\n/g, "\n").replace(/\n{4,}/g, "\n\n\n").trim().slice(0, max);
const realDate = (value) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ""));
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]);
};
export const ukDate = (key) => (DATE.test(String(key || "")) ? String(key).split("-").reverse().join("/") : "");

export const TEXT_FIELDS = STEPS.filter((s) => s.kind === "text").map((s) => s.field);

export const emptyContact = () => ({ type: "", date: "", time: "", present: "", why: "", history: "", examination: "", investigations: "", assessment: "", plan: "", advice: "" });
// concernCount: how many concerns the practice listed for this clinician (one response box each)
export function emptyStatement(concernCount = 0) {
  return {
    details: { name: "", role: "", roleOther: "", registration: "", dates: [] },
    text: Object.fromEntries(TEXT_FIELDS.map((f) => [f, ""])),
    contacts: [emptyContact()],
    responses: Array.from({ length: Math.min(concernCount, MAX_CONCERNS) }, () => ""),
    sign: { agreed: false, checks: [] },
  };
}

// What is kept: the right shape and sizes, whatever was sent. `concernCount` fixes the number of responses.
export function cleanStatement(input = {}, concernCount = 0) {
  const d = input.details || {};
  const t = input.text || {};
  const contacts = (Array.isArray(input.contacts) ? input.contacts : []).slice(0, MAX_CONTACTS).map((c) => {
    const out = {};
    for (const f of CONTACT_FIELDS) {
      if (f.kind === "pick") out[f.key] = CONTACT_TYPES.some((x) => x.key === c?.[f.key]) ? c[f.key] : "";
      else if (f.kind === "date") out[f.key] = realDate(c?.[f.key]) ? c[f.key] : "";
      else if (f.kind === "time") out[f.key] = TIME.test(String(c?.[f.key] || "")) ? c[f.key] : "";
      else out[f.key] = tidyText(c?.[f.key]);
    }
    return out;
  });
  const responses = Array.from({ length: Math.min(concernCount, MAX_CONCERNS) }, (_, i) => tidyText(Array.isArray(input.responses) ? input.responses[i] : ""));
  const role = ROLES.includes(d.role) ? d.role : "";
  return {
    details: {
      name: tidyLine(d.name), role, roleOther: role === "Other" ? tidyLine(d.roleOther) : "",
      registration: tidyLine(d.registration, 30),
      dates: [...new Set((Array.isArray(d.dates) ? d.dates : []).filter(realDate))].sort().slice(0, MAX_DATES),
    },
    text: Object.fromEntries(TEXT_FIELDS.map((f) => [f, tidyText(t[f])])),
    contacts: contacts.length ? contacts : [emptyContact()],
    responses,
    sign: { agreed: input.sign?.agreed === true, checks: [...new Set((Array.isArray(input.sign?.checks) ? input.sign.checks : []).map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n < CHECKLIST.length))].sort() },
  };
}

// what is missing from one step, in words for the clinician
export function stepProblems(stepId, content, { concerns = [] } = {}) {
  const c = content || emptyStatement(concerns.length);
  const step = STEPS.find((s) => s.id === stepId);
  const out = [];
  if (!step) return out;
  if (step.kind === "details") {
    if (!c.details.name) out.push("Give your full name.");
    if (!c.details.role) out.push("Choose your role.");
    else if (c.details.role === "Other" && !c.details.roleOther) out.push("Say what your role is.");
    const registration = c.details.registration;
    if (!registration && needsRegistration(c.details.role)) out.push("Give your professional registration number (GMC, NMC, HCPC or similar).");
    else if (registration && !/^[A-Za-z0-9 /-]{4,30}$/.test(registration)) out.push("Check the registration number, or leave it empty if you do not have one.");
    if (!c.details.dates.length) out.push("Add at least one date you were involved with this patient.");
  } else if (step.kind === "text") {
    if (step.required && !c.text[step.field]) out.push("Write something here. This part has to be completed.");
  } else if (step.kind === "contacts") {
    const used = c.contacts.filter((x) => Object.values(x).some(Boolean));
    if (!used.length) out.push("Describe at least one contact with the patient.");
    used.forEach((x, i) => {
      for (const f of CONTACT_FIELDS) if (f.required && !x[f.key]) out.push(`Contact ${i + 1}: ${f.kind === "pick" ? "choose the type of contact" : f.kind === "date" ? "give the date" : isNonClinical(c.details.role) ? "say what was said and done" : "complete the history"}.`);
    });
  } else if (step.kind === "responses") {
    concerns.forEach((_, i) => { if (!c.responses[i]) out.push(`Concern ${i + 1}: write your response.`); });
  } else if (step.kind === "sign") {
    if (c.sign.checks.length < CHECKLIST.length) out.push("Tick every box in the list before you send it.");
    if (!c.sign.agreed) out.push("Tick the statement of truth.");
  }
  return out;
}

// everything that is missing: [{ step, problems }]
export function allProblems(content, opts = {}) {
  return STEPS.filter((s) => s.kind !== "start").map((s) => ({ step: s.id, title: stepFor(s, content?.details?.role).title, problems: stepProblems(s.id, content, opts) })).filter((x) => x.problems.length);
}

// ---- the request that goes with it ----

export const REQUEST_DAYS = 14; // how long the link works
export const requestStatus = ({ status = "", expiresAtMs = 0 } = {}, nowMs = Date.now()) => {
  if (status === "submitted" || status === "withdrawn") return status;
  return expiresAtMs && nowMs > expiresAtMs ? "expired" : status || "asked";
};
export const STATUS_LABELS = { asked: "Asked for", opened: "Opened", draft: "Being written", submitted: "Received", withdrawn: "Withdrawn", expired: "Link has expired" };

// the concerns listed for the clinician: short lines, no names
export function cleanConcernLines(lines) {
  return (Array.isArray(lines) ? lines : []).map((l) => tidyText(l, 600).replace(/\n+/g, " ").trim()).filter(Boolean).slice(0, MAX_CONCERNS);
}

// The statement as plain text, in the order of the template (for printing and for the case).
export function statementText(content, { reference = "", patient = "", concerns = [], submittedOn = "", signedBy = "", signMethod = "drawn", typedName = "" } = {}) {
  const c = content;
  const lines = ["Statement: concern investigation", "Private and confidential", ""];
  lines.push(`Concern reference: ${reference}`, `Patient: ${patient}`, `Name: ${c.details.name}`, `Role: ${c.details.role === "Other" ? c.details.roleOther : c.details.role}`, `Professional registration: ${c.details.registration || "none"}`, `Date(s) of involvement: ${c.details.dates.map(ukDate).join(", ")}`, `Date of this statement: ${ukDate(submittedOn)}`, "");
  const fields = contactFieldsFor(c.details.role);
  for (const step of STEPS) {
    const s = stepFor(step, c.details.role);
    if (s.kind === "text" && c.text[s.field]) lines.push(s.title, c.text[s.field], "");
    if (s.kind === "contacts") {
      lines.push(s.title);
      c.contacts.filter((x) => Object.values(x).some(Boolean)).forEach((x, i) => {
        lines.push(`Contact ${i + 1}: ${ukDate(x.date)}${x.time ? ` ${x.time}` : ""}`, `Type of contact: ${CONTACT_TYPES.find((t) => t.key === x.type)?.label || ""}`);
        for (const f of fields.filter((f) => f.kind === "text" && x[f.key])) lines.push(`${f.label.split(/[:(,]/)[0].trim()}: ${x[f.key]}`);
        lines.push("");
      });
    }
    if (s.kind === "responses") {
      lines.push(s.title);
      concerns.forEach((text, i) => lines.push(`Concern ${i + 1}: ${text}`, `Response: ${c.responses[i] || ""}`, ""));
    }
  }
  lines.push("Statement of truth", "I believe that the facts stated in this statement are true.", signMethod === "typed" ? `Signed electronically by: ${signedBy || c.details.name}, in Primovex, by typing their name: ${typedName}` : `Signed electronically by: ${signedBy || c.details.name}, in Primovex, with a drawn signature`, `Date: ${ukDate(submittedOn)}`);
  return lines.join("\n");
}

// ---- the drawn signature ----
// It is drawn on the phone, in Primovex, by someone who is signed in, and kept as a small PNG picture. This checks it is one: the right kind of text, a modest size and the PNG signature bytes.
export const SIGN_METHODS = { drawn: "Drawn signature", typed: "Typed name and date" };
export const MAX_SIGNATURE_CHARS = 120000;
// The fallback when nothing can be drawn (no touch screen, no mouse): the printed name, which Primovex records with the date and the signed-in account, and adds to the audit log.
export function typedNameProblem(value) {
  const name = String(value ?? "").replace(/\s+/g, " ").trim();
  if (name.length < 3 || !/[A-Za-z]{2}/.test(name)) return "Type your full name.";
  if (name.length > 80 || /[<>@]/.test(name)) return "That does not look like a name. Type your full name.";
  return "";
}
export function signatureProblem(dataUrl) {
  const text = String(dataUrl || "");
  if (!text) return "Draw your signature in the box.";
  if (!text.startsWith("data:image/png;base64,") || text.length > MAX_SIGNATURE_CHARS) return "The signature could not be used. Clear it and draw it again.";
  const head = text.slice(22, 22 + 16);
  if (!/^iVBORw0KGgo/.test(head)) return "The signature could not be used. Clear it and draw it again.";
  return "";
}
