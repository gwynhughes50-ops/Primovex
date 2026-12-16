import { addDoc, collection, doc, onSnapshot, query, serverTimestamp, where, writeBatch } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { isSafeSyntheticMode } from "@/config/platformMode";
import { recordAudit } from "@/modules/audit/recordAudit";
import { assuranceEvent } from "@/modules/audit/auditEvents";
import { buildDelete, buildEditItem, buildNewItem, buildReportRecord, buildRetire, buildReview, dayKey } from "./assurance";

// Reading and writing the audit and assurance calendar. assurance_items is the calendar (one record per thing to keep watching); assurance_events is a line for everything that happens to one, never edited;
// assurance_reports shows a quarterly report was made. Every change is one write of the record and its history line together. (Rules: firestore.rules, "AUDIT AND ASSURANCE CALENDAR".)
// In training and demo mode nothing goes to the server: the calendar is kept on this device only, so it can be shown and tried.

export const ITEMS = "assurance_items";
export const EVENTS = "assurance_events";
export const REPORTS = "assurance_reports";

const rowOf = (d) => ({ id: d.id, ...(d.data() || {}) });
const who = (actor) => ({ uid: actor?.uid || "", displayName: actor?.displayName || actor?.email || "" });
const time = (e) => e.createdAt?.toMillis?.() || e.createdMs || 0;

// ---- on this device only (training and demo) ----
const DEMO_KEY = "primovex.demo.assurance.v1";
const listeners = new Set();
const readDemo = () => { try { return { items: [], events: [], reports: [], ...(JSON.parse(localStorage.getItem(DEMO_KEY)) || {}) }; } catch { return { items: [], events: [], reports: [] }; } };
const writeDemo = (data) => { localStorage.setItem(DEMO_KEY, JSON.stringify(data)); listeners.forEach((fn) => fn()); };
const watchDemo = (pick, onData) => { const run = () => onData(pick(readDemo())); listeners.add(run); run(); return () => listeners.delete(run); };
let counter = 0;
const demoId = () => `demo-${Date.now().toString(36)}-${(counter += 1)}`;

// ---- reading ----
// `all` is for someone who may see every item (assurance.read or manage); anyone else sees only the items they own or are deputy for.
export function subscribeItems({ uid, all }, onData, onError) {
  if (isSafeSyntheticMode()) return watchDemo((d) => d.items.filter((i) => i.active !== false), onData);
  const q = all ? query(collection(db, ITEMS)) : query(collection(db, ITEMS), where("memberUids", "array-contains", uid || "none"));
  return onSnapshot(q, (snap) => onData(snap.docs.map(rowOf).filter((i) => i.active !== false)), onError);
}

// the history of one item, newest first (sorted here, so no database index is needed)
export function subscribeEvents(itemId, { uid, all }, onData, onError) {
  if (!itemId) { onData([]); return () => {}; }
  const newest = (rows) => rows.filter((e) => e.itemId === itemId).sort((a, b) => time(b) - time(a));
  if (isSafeSyntheticMode()) return watchDemo((d) => newest(d.events), onData);
  const q = all ? query(collection(db, EVENTS), where("itemId", "==", itemId)) : query(collection(db, EVENTS), where("memberUids", "array-contains", uid || "none"));
  return onSnapshot(q, (snap) => onData(newest(snap.docs.map(rowOf))), onError);
}

export function subscribeReports(onData, onError) {
  if (isSafeSyntheticMode()) return watchDemo((d) => [...d.reports].sort((a, b) => time(b) - time(a)), onData);
  return onSnapshot(query(collection(db, REPORTS)), (snap) => onData(snap.docs.map(rowOf).sort((a, b) => time(b) - time(a))), onError);
}

// ---- writing ----
const eventDoc = (event, actor) => ({ ...event, byUid: actor.uid, byName: event.byName || actor.displayName, createdAt: serverTimestamp() });

async function apply(item, { patch, event }, actor) {
  const me = who(actor);
  if (isSafeSyntheticMode()) {
    const d = readDemo();
    d.items = d.items.map((i) => (i.id === item.id ? { ...i, ...patch } : i));
    d.events.push({ ...event, id: demoId(), itemId: item.id, byUid: me.uid, byName: event.byName || me.displayName, createdMs: Date.now() });
    writeDemo(d);
    return;
  }
  const batch = writeBatch(db);
  batch.update(doc(db, ITEMS, item.id), { ...patch, updatedAt: serverTimestamp() });
  batch.set(doc(collection(db, EVENTS)), eventDoc({ ...event, itemId: item.id }, me));
  await batch.commit();
  recordAudit(assuranceEvent(event.type, { itemId: item.id, title: item.title, summary: event.text }));
}

export const recordReview = ({ item, reviewedOn, figure, note, evidenceWhere, actor, names }) => apply(item, buildReview({ item, reviewedOn, figure, note, evidenceWhere, today: dayKey(), actor: who(actor), names }), actor);
export const editItem = ({ item, changes, actor, names }) => apply(item, buildEditItem({ item, changes, today: dayKey(), actor: who(actor), names }), actor);
// Delete an item for good. The "deleted" history line is written first, in the same batch, so the record of who did it outlives the item.
export async function deleteItem({ item, actor }) {
  const me = who(actor);
  const { event } = buildDelete({ item, today: dayKey(), actor: me });
  if (isSafeSyntheticMode()) {
    const d = readDemo();
    d.items = d.items.filter((i) => i.id !== item.id);
    d.events.push({ ...event, id: demoId(), itemId: item.id, byUid: me.uid, byName: me.displayName, createdMs: Date.now() });
    writeDemo(d);
    return;
  }
  const batch = writeBatch(db);
  batch.set(doc(collection(db, EVENTS)), eventDoc({ ...event, itemId: item.id }, me));
  batch.delete(doc(db, ITEMS, item.id));
  await batch.commit();
  recordAudit(assuranceEvent("deleted", { itemId: item.id, title: item.title, summary: event.text }));
}
export const retireItem = ({ item, actor }) => apply(item, buildRetire({ item, today: dayKey(), actor: who(actor) }), actor);

// One item or several (the Health Board's list in one go). Each input carries its own owner and deputy.
export async function addItems(inputs, actor, { names = [] } = {}) {
  const me = who(actor);
  const made = inputs.map((input) => buildNewItem(input, { today: dayKey(), actor: me, names }));
  if (isSafeSyntheticMode()) {
    const d = readDemo();
    for (const { item, event } of made) { const id = demoId(); d.items.push({ ...item, id }); d.events.push({ ...event, id: demoId(), itemId: id, createdMs: Date.now() }); }
    writeDemo(d);
    return made.length;
  }
  for (let i = 0; i < made.length; i += 200) {
    const batch = writeBatch(db);
    for (const { item, event } of made.slice(i, i + 200)) {
      const ref = doc(collection(db, ITEMS));
      batch.set(ref, { ...item, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
      batch.set(doc(collection(db, EVENTS)), eventDoc({ ...event, itemId: ref.id }, me));
    }
    await batch.commit();
  }
  if (made.length === 1) recordAudit(assuranceEvent("added", { title: made[0].item.title, summary: made[0].event.text }));
  else recordAudit(assuranceEvent("added", { summary: `${made.length} items added to the audit and assurance calendar` }));
  return made.length;
}

// A quarterly report was made (counts only): kept so there is a record of when and by whom.
export async function recordReport({ items, actor }) {
  const me = who(actor);
  const record = buildReportRecord({ items, today: dayKey(), actor: me });
  if (isSafeSyntheticMode()) { const d = readDemo(); d.reports.push({ ...record, id: demoId(), createdMs: Date.now() }); writeDemo(d); return record; }
  await addDoc(collection(db, REPORTS), { ...record, createdAt: serverTimestamp() });
  recordAudit(assuranceEvent("reported", { quarter: record.quarter }));
  return record;
}
