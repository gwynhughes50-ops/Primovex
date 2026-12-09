import { httpsCallable } from "firebase/functions";
import { collection, onSnapshot, query, where } from "firebase/firestore";
import { db, functions } from "@/lib/firebase";

// The calls behind clinician statements. The server does the real checking (who may ask, whether the link is good, what is kept); these only carry the words there and back.
const call = async (name, data) => (await httpsCallable(functions, name)(data)).data;

// the concerns team
export const askForStatement = ({ concernId, clinicianUid = "", clinicianName = "", concerns, dueOn = "" }) => call("createStatementRequest", { concernId, clinicianUid, clinicianName, concerns, dueOn });
export const withdrawStatement = (requestId) => call("withdrawStatementRequest", { requestId });
export function subscribeStatements(concernId, onData, onError) {
  if (!concernId) { onData([]); return () => {}; }
  return onSnapshot(query(collection(db, "governance_statement_requests"), where("concernId", "==", concernId)), (snap) => {
    const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const at = (r) => r.createdAt?.toMillis?.() || 0;
    onData(rows.sort((a, b) => at(b) - at(a)));
  }, onError);
}

// the clinician, with the link (no sign-in for the first two)
export const openStatement = (token) => call("statementOpen", { token });
export const saveStatementDraft = (token, content) => call("statementSave", { token, content });
// how: { method: "drawn", signature } or { method: "typed", typedName }
export const sendSignedStatement = (token, content, how, confirmedNoNames = false) => call("statementSend", { token, content, ...how, confirmedNoNames });

// The words to show for a failed call: the server's own sentence, or a plain one.
export const statementError = (error) => {
  const text = String(error?.message || "");
  if (!text || /^(internal|unavailable|deadline-exceeded|functions\/)/i.test(text)) return "It could not be reached. Check your connection and try again.";
  return text.replace(/^[a-z-]+\/\s*/i, "");
};
