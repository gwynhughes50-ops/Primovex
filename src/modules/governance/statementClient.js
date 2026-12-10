import { httpsCallable } from "firebase/functions";
import { collection, onSnapshot, query, where } from "firebase/firestore";
import { db, functions } from "@/lib/firebase";
import { moduleMode } from "@/core/identity/moduleAccess";
import { demoAsk, demoOpen, demoProofread, demoSave, demoSend, demoStatementsOn, demoSubscribe, demoWithdraw, isDemoToken } from "@/modules/governance/statementDemo";

// The calls behind clinician statements. The server does the real checking (who may ask, whether the link is good, what is kept); these only carry the words there and back.
const tryNow = async (fn) => fn();
const call = async (name, data) => (await httpsCallable(functions, name)(data)).data;

// the concerns team
// On for this person? In training and demo mode it is always on, on this device only (see statementDemo.js); otherwise the practice's own switch decides.
export const statementsOn = (toggles, uid) => demoStatementsOn() || moduleMode("statements", toggles?.statements, uid) !== "off";

export const askForStatement = ({ concernId, clinicianUid = "", clinicianName = "", concerns, dueOn = "", concern = null, askedBy = "" }) => demoStatementsOn() ? Promise.resolve(demoAsk({ concernId, clinicianUid, clinicianName, concerns, dueOn, concern: concern || {}, askedBy })) : call("createStatementRequest", { concernId, clinicianUid, clinicianName, concerns, dueOn });
export const withdrawStatement = (requestId) => isDemoToken(requestId) ? Promise.resolve(demoWithdraw(requestId)) : call("withdrawStatementRequest", { requestId });
export function subscribeStatements(concernId, onData, onError) {
  if (!concernId) { onData([]); return () => {}; }
  if (demoStatementsOn()) return demoSubscribe(concernId, onData);
  return onSnapshot(query(collection(db, "governance_statement_requests"), where("concernId", "==", concernId)), (snap) => {
    const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const at = (r) => r.createdAt?.toMillis?.() || 0;
    onData(rows.sort((a, b) => at(b) - at(a)));
  }, onError);
}

// the clinician, with the link (no sign-in for the first two)
export const openStatement = (token) => isDemoToken(token) ? tryNow(() => demoOpen(token)) : call("statementOpen", { token });
export const saveStatementDraft = (token, content) => isDemoToken(token) ? tryNow(() => demoSave(token, content)) : call("statementSave", { token, content });
// how: { method: "drawn", signature } or { method: "typed", typedName }
export const sendSignedStatement = (token, content, how, confirmedNoNames = false, signedBy = "") => isDemoToken(token) ? tryNow(() => demoSend(token, content, how, signedBy)) : call("statementSend", { token, content, ...how, confirmedNoNames });

// spelling and grammar only; the server refuses anything that changes what was said
export const proofreadStatement = (token, text) => isDemoToken(token) ? tryNow(() => demoProofread(text)) : call("statementProofread", { token, text });

// The words to show for a failed call: the server's own sentence, or a plain one.
export const statementError = (error) => {
  const text = String(error?.message || "");
  if (!text || /^(internal|unavailable|deadline-exceeded|functions\/)/i.test(text)) return "It could not be reached. Check your connection and try again.";
  return text.replace(/^[a-z-]+\/\s*/i, "");
};
