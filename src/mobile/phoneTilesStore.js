import { deleteField, doc, updateDoc } from "firebase/firestore";
import { db } from "@/lib/firebase";

// The person's own tile arrangement, on their own record so it follows them to another phone. Nothing saved (null) is
// the standard screen for their role. The existing database rule lets a person change their own record.
export async function savePhoneTiles(uid, prefs) {
  if (!uid || String(uid).startsWith("synthetic-")) return;
  await updateDoc(doc(db, "users", uid), { phoneHome: prefs ? { order: prefs.order, hidden: prefs.hidden, added: prefs.added } : deleteField() });
}
