import { isSafeSyntheticMode } from "@/config/platformMode";
import { cleanStatement, requestStatus } from "@/modules/governance/statementModel";

// Clinician statements in training and demo mode: the whole thing works on this device only. Nothing is sent to the server, no email or notification goes anywhere, and nothing is kept
// in the practice's records. The practice's own switch is not read in these modes (the feature is simply on, so staff can practise it).
// A practice link made here starts "demo-", so it cannot be mistaken for a real one, and the page for it says it is practice.
const KEY = "primovex.demo.statements.v1";
const EVENT = "primovex-demo-statements";
export const DEMO_PREFIX = "demo-";
export const isDemoToken = (token) => String(token || "").startsWith(DEMO_PREFIX);
export const demoStatementsOn = () => isSafeSyntheticMode();

const read = () => { try { const v = JSON.parse(window.localStorage.getItem(KEY) || "[]"); return Array.isArray(v) ? v : []; } catch { return []; } };
const write = (rows) => { window.localStorage.setItem(KEY, JSON.stringify(rows.slice(-50))); window.dispatchEvent(new Event(EVENT)); };
const randomId = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, "0")).join("");
const dayKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const patientOf = (c = {}) => {
  const parts = [];
  if (String(c.emisNumber || "").trim()) parts.push(`EMIS ${String(c.emisNumber).trim()}`);
  const initials = String(c.patientInitials || "").replace(/[^A-Za-z]/g, "").toUpperCase().slice(0, 6);
  if (initials) parts.push(initials);
  const dob = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(c.dateOfBirth || ""));
  if (dob) parts.push(`born ${dob[3]}/${dob[2]}/${dob[1]}`);
  return parts.join(" · ") || "Practice patient";
};
const find = (token) => { const r = read().find((x) => x.token === token); if (!r) throw new Error("This practice link is not on this device. Make a new one from the concern."); return r; };
const patch = (token, change) => write(read().map((x) => (x.token === token ? { ...x, ...change } : x)));

export function demoAsk({ concernId, clinicianUid = "", clinicianName = "", concerns, dueOn = "", concern = {}, askedBy = "" }) {
  const token = `${DEMO_PREFIX}${randomId()}`;
  const expires = new Date(Date.now() + 14 * 86400000);
  write([...read(), {
    id: token, token, concernId, clinicianUid, clinicianName: clinicianName || "Practice clinician", concerns, dueOn, status: "asked", reference: concern.reference || "Practice concern",
    patientLabel: patientOf(concern), createdByName: askedBy || "You", createdAtMs: Date.now(), expiresAtMs: expires.getTime(), content: null,
  }]);
  return { requestId: token, url: `${window.location.origin}/statement/${token}`, expiresOn: dayKey(expires), told: false };
}

export function demoOpen(token) {
  const r = find(token);
  if (r.status === "withdrawn") throw new Error("This request has been withdrawn.");
  if (r.status === "asked") patch(token, { status: "opened" });
  return { reference: r.reference, patient: r.patientLabel, concerns: r.concerns, dueOn: r.dueOn, clinicianName: r.clinicianName, submitted: r.status === "submitted", content: r.content, training: true, aiHelp: true };
}

export function demoSave(token, content) { const r = find(token); patch(token, { content: cleanStatement(content, r.concerns.length), status: r.status === "submitted" ? "submitted" : "draft" }); return { saved: true }; }

export function demoSend(token, content, how, signedBy) {
  const r = find(token);
  const method = how?.method === "typed" ? "typed" : "drawn";
  patch(token, { content: cleanStatement(content, r.concerns.length), status: "submitted", statementDate: dayKey(new Date()), signMethod: method, signature: method === "drawn" ? String(how.signature || "") : "", signedTypedName: method === "typed" ? String(how.typedName || "") : "", signedByName: signedBy || r.clinicianName });
  return { sent: true, method };
}

// training and demo mode: a few fixes made on this device, to show how the helper works. Nothing is sent anywhere.
const SLIPS = { teh: "the", recieved: "received", recieve: "receive", seperate: "separate", definately: "definitely", occured: "occurred", adress: "address", untill: "until", wich: "which", alot: "a lot", wasnt: "wasn't", didnt: "didn't", dont: "don't", cant: "can't", im: "I'm", pateint: "patient", docter: "doctor", apointment: "appointment" };
export function demoProofread(text) {
  const original = String(text || "");
  const changes = [];
  const note = (from, to) => { if (from !== to) changes.push({ from, to }); return to; };
  const fixed = original
    .replace(/\b[A-Za-z]+\b/g, (w) => { const to = SLIPS[w.toLowerCase()]; return to ? note(w, w[0] === w[0].toUpperCase() ? to[0].toUpperCase() + to.slice(1) : to) : w; })
    .replace(/\bi\b(?![.'’]\w)/g, (w) => note(w, "I"))
    .replace(/(^|[.!?]\s+|\n\s*)([a-z])(\w*)/g, (all, lead, first, rest) => lead + note(first + rest, first.toUpperCase() + rest))
    .replace(/[ \t]{2,}/g, " ");
  return { ok: true, text: fixed, changes };
}

export function demoWithdraw(token) { patch(token, { status: "withdrawn" }); return { ok: true }; }

// the rows as the live list gives them, so the same panel shows them
export function demoSubscribe(concernId, onData) {
  const push = () => onData(read().filter((r) => r.concernId === concernId).reverse().map((r) => ({
    ...r, status: requestStatus({ status: r.status, expiresAtMs: r.expiresAtMs }) === "expired" ? "expired" : r.status,
    createdAt: { toDate: () => new Date(r.createdAtMs), toMillis: () => r.createdAtMs }, expiresAt: { toMillis: () => r.expiresAtMs },
  })));
  push();
  window.addEventListener(EVENT, push); window.addEventListener("storage", push);
  return () => { window.removeEventListener(EVENT, push); window.removeEventListener("storage", push); };
}
