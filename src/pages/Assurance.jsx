import { useEffect, useMemo, useState } from "react";
import { ClipboardCheck, Printer } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { isSafeSyntheticMode } from "@/config/platformMode";
import { listStaffDirectory } from "@/services/staffDirectoryService";
import {
  AREAS, DIRECTION, FREQUENCY, STATE_WORDS, TEMPLATES, TREND_WORDS, UNIT_NAMES, dayKey, dueState, figureText, filterItems, sortItems, summarise, trend, ukDay,
} from "@/modules/assurance/assurance";
import { addItems, deleteItem, editItem, recordReport, recordReview, retireItem, subscribeEvents, subscribeItems, subscribeReports } from "@/modules/assurance/assuranceService";
import { printAssuranceReport } from "@/modules/assurance/assuranceReport";
import ReadDocumentPanel from "@/modules/assurance/ReadDocumentPanel";
import { BUTTON, FIELD, Label, PRIMARY, PersonSelect } from "@/modules/assurance/assuranceUi";

// Audit and assurance (Operations > Audit and assurance): what the Health Board's desktop review and the practice's own governance expect to be kept under watch, each with a named owner and deputy,
// how often it is looked at, a baseline, the latest figure and when it is next due. The Practice Manager sets it up and makes the quarterly report for the partners; the owner or deputy of an item
// records each review on it. Only totals are kept here, never a patient: the patient searches stay in EMIS.
const TONE = {
  overdue: "border-rose-400/50 bg-rose-500/10 text-rose-700", unassigned: "border-rose-400/50 bg-rose-500/10 text-rose-700", soon: "border-amber-400/50 bg-amber-500/10 text-amber-700",
  ok: "border-emerald-400/50 bg-emerald-500/10 text-emerald-700", better: "border-emerald-400/50 bg-emerald-500/10 text-emerald-700", worse: "border-rose-400/50 bg-rose-500/10 text-rose-700",
};
const DEMO_STAFF = [{ uid: "demo-gp", displayName: "Dr Practice" }, { uid: "demo-nurse", displayName: "Nurse Practice" }, { uid: "demo-pharmacist", displayName: "Pharmacist Practice" }, { uid: "demo-admin", displayName: "Admin Practice" }];

const Chip = ({ tone = "", children }) => <span className={`rounded-full border px-2 py-0.5 text-xs ${TONE[tone] || "border-[var(--medtrak-border)]"}`}>{children}</span>;

function dueWords(item, today) {
  const { state, days } = dueState(item, today);
  if (days == null) return "";
  if (state === "overdue") return `next review was due ${ukDay(item.nextDueOn)}, ${-days} day${days === -1 ? "" : "s"} ago`;
  return `next review ${ukDay(item.nextDueOn)}${days === 0 ? " (today)" : ` (in ${days} day${days === 1 ? "" : "s"})`}`;
}

function History({ item, who }) {
  const [events, setEvents] = useState([]);
  useEffect(() => subscribeEvents(item.id, who, setEvents, () => setEvents([])), [item.id, who.uid, who.all]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!events.length) return <p className="mt-2 text-xs text-[var(--medtrak-muted)]">No history yet.</p>;
  return (
    <ul className="mt-2 space-y-1.5 text-xs">
      {events.slice(0, 30).map((e) => (
        <li key={e.id} className="rounded-lg border border-[var(--medtrak-border)] px-2 py-1.5">
          <div><b>{ukDay(e.onDay)}</b> · {e.text} <span className="text-[var(--medtrak-muted)]">({e.byName})</span></div>
          {e.note && <div className="mt-0.5">{e.note}</div>}
          {e.evidenceWhere && <div className="mt-0.5 text-[var(--medtrak-muted)]">Evidence: {e.evidenceWhere}</div>}
        </li>
      ))}
    </ul>
  );
}

function ReviewForm({ item, actor, names, onDone }) {
  const [on, setOn] = useState(dayKey());
  const [figure, setFigure] = useState("");
  const [note, setNote] = useState("");
  const [where, setWhere] = useState(item.evidenceWhere || "");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  async function save() {
    setBusy(true); setProblem("");
    try { await recordReview({ item, reviewedOn: on, figure, note, evidenceWhere: where, actor, names }); onDone(`Review recorded for ${item.title}.`); } catch (e) { setProblem(e?.message || "That could not be saved."); } finally { setBusy(false); }
  }
  return (
    <div className="mt-3 space-y-2 rounded-xl border border-[var(--medtrak-border)] p-3">
      <p className="text-xs text-[var(--medtrak-muted)]">Totals only. Do not type a patient's name, NHS number, EMIS number, phone number or address; keep those in EMIS.</p>
      <div className="grid gap-2 sm:grid-cols-2">
        <Label text="Date of the review"><input type="date" className={FIELD} value={on} max={dayKey()} onChange={(e) => setOn(e.target.value)} /></Label>
        {item.unit !== "none" && <Label text={`${UNIT_NAMES[item.unit]} found in this review${item.baselineFigure == null ? " (becomes the baseline)" : ""}`}><input type="number" min="0" step="any" inputMode="decimal" className={FIELD} value={figure} onChange={(e) => setFigure(e.target.value)} /></Label>}
      </div>
      <Label text="Where is the evidence kept? (optional)"><input className={FIELD} value={where} maxLength={200} onChange={(e) => setWhere(e.target.value)} placeholder="For example: the saved EMIS search, and the list in the shared drive folder" /></Label>
      <Label text="What was done or found (optional)"><textarea rows={3} className={FIELD} value={note} maxLength={400} spellCheck lang="en-GB" onChange={(e) => setNote(e.target.value)} /></Label>
      {problem && <p className="text-sm text-rose-600" role="alert">{problem}</p>}
      <div className="flex gap-2"><button type="button" className={PRIMARY} disabled={busy} onClick={save}>{busy ? "Saving…" : "Save the review"}</button><button type="button" className={BUTTON} onClick={() => onDone("")}>Cancel</button></div>
    </div>
  );
}

function EditForm({ item, staff, actor, names, onDone }) {
  const [f, setF] = useState({ title: item.title, area: item.area, frequency: item.frequency, nextDueOn: item.nextDueOn || "", evidenceWhere: item.evidenceWhere || "", indicator: item.indicator || "", requiredBy: item.requiredBy || "", criteria: (item.criteria || []).join("\n") });
  const [owner, setOwner] = useState(item.ownerUid ? { uid: item.ownerUid, name: item.ownerName } : null);
  const [deputy, setDeputy] = useState(item.deputyUid ? { uid: item.deputyUid, name: item.deputyName } : null);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const [sure, setSure] = useState(false);
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  async function save() {
    setBusy(true); setProblem("");
    try { await editItem({ item, changes: { ...f, owner, deputy }, actor, names }); onDone(`${item.title} updated.`); } catch (e) { setProblem(e?.message || "That could not be saved."); } finally { setBusy(false); }
  }
  async function retire() {
    setBusy(true);
    try { await retireItem({ item, actor }); onDone(`${item.title} taken off the calendar.`); } catch (e) { setProblem(e?.message || "That could not be saved."); setBusy(false); }
  }
  return (
    <div className="mt-3 space-y-2 rounded-xl border border-[var(--medtrak-border)] p-3">
      <div className="grid gap-2 sm:grid-cols-2">
        <Label text="Name"><input className={FIELD} value={f.title} maxLength={120} onChange={set("title")} /></Label>
        <Label text="Area"><select className={FIELD} value={f.area} onChange={set("area")}>{AREAS.map((a) => <option key={a}>{a}</option>)}</select></Label>
        <Label text="Owner"><PersonSelect staff={staff} value={owner?.uid} onChange={setOwner} none="No owner yet" /></Label>
        <Label text="Deputy (covers absence)"><PersonSelect staff={staff} value={deputy?.uid} onChange={setDeputy} none="No deputy" /></Label>
        <Label text="How often"><select className={FIELD} value={f.frequency} onChange={set("frequency")}>{Object.entries(FREQUENCY).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select></Label>
        <Label text="Next review due"><input type="date" className={FIELD} value={f.nextDueOn} onChange={set("nextDueOn")} /></Label>
      </div>
      <Label text="What is asked (one requirement on each line)"><textarea rows={6} className={FIELD} value={f.criteria} onChange={set("criteria")} spellCheck lang="en-GB" /></Label>
      <div className="grid gap-2 sm:grid-cols-2">
        <Label text="Health Board indicator code (if it has one)"><input className={FIELD} value={f.indicator} maxLength={20} onChange={set("indicator")} /></Label>
        <Label text="Health Board deadline"><input type="date" className={FIELD} value={f.requiredBy} onChange={set("requiredBy")} /></Label>
      </div>
      <Label text="Where is the evidence kept?"><input className={FIELD} value={f.evidenceWhere} maxLength={200} onChange={set("evidenceWhere")} /></Label>
      {problem && <p className="text-sm text-rose-600" role="alert">{problem}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={PRIMARY} disabled={busy} onClick={save}>Save changes</button>
        <button type="button" className={BUTTON} onClick={() => onDone("")}>Cancel</button>
        {sure ? <button type="button" className={`${BUTTON} text-rose-700`} disabled={busy} onClick={retire}>Yes, take it off the calendar</button> : <button type="button" className={BUTTON} onClick={() => setSure(true)}>Take it off the calendar</button>}
      </div>
    </div>
  );
}

function ItemCard({ item, today, who, staff, actor, names, canManage, onNotice }) {
  const [panel, setPanel] = useState(""); // "" | "review" | "edit" | "history"
  const [deleting, setDeleting] = useState(false);
  const [deleteProblem, setDeleteProblem] = useState("");
  async function remove() {
    setDeleteProblem("");
    try { await deleteItem({ item, actor }); onNotice(`${item.title} deleted.`); } catch (e) { setDeleteProblem(e?.message || "That could not be deleted."); }
  }
  const state = dueState(item, today);
  const direction = trend(item);
  const close = (message) => { setPanel(""); if (message) onNotice(message); };
  return (
    <li className="rounded-2xl border border-[var(--medtrak-border)] p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-base font-bold">{item.title}{item.indicator && <span className="ml-2 rounded border border-[var(--medtrak-border)] px-1.5 py-0.5 text-xs font-semibold">{item.indicator}</span>}</h3>
          <p className="text-xs text-[var(--medtrak-muted)]">{item.area} · {FREQUENCY[item.frequency]?.label}{item.unit !== "none" ? ` · ${DIRECTION[item.direction]}` : ""}</p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <Chip tone={state.state}>{STATE_WORDS[state.state]}</Chip>
          {direction !== "none" && <Chip tone={direction}>{TREND_WORDS[direction]}</Chip>}
        </div>
      </div>
      {item.about && <p className="mt-1 text-sm">{item.about}</p>}
      {(item.criteria || []).length > 0 && (
        <details className="mt-1 text-sm" open={item.criteria.length <= 3}>
          <summary className="cursor-pointer font-bold">What is asked ({item.criteria.length})</summary>
          <ul className="mt-1 list-disc pl-5">{item.criteria.map((c) => <li key={c}>{c}</li>)}</ul>
        </details>
      )}
      {(item.requiredBy || item.sourceName) && <p className="mt-1 text-xs text-[var(--medtrak-muted)]">{item.requiredBy ? `Health Board deadline ${ukDay(item.requiredBy)}` : ""}{item.requiredBy && item.sourceName ? " · " : ""}{item.sourceName ? `from ${item.sourceName}` : ""}</p>}
      <p className="mt-1 text-sm"><b>Owner:</b> {item.ownerName || "not assigned"}{item.deputyName ? <> · <b>Deputy:</b> {item.deputyName}</> : null}</p>
      <p className="text-sm">
        {item.unit !== "none" && <><b>Baseline:</b> {item.baselineFigure == null ? "not yet" : `${figureText(item, item.baselineFigure)} (${ukDay(item.baselineOn)})`} · <b>Latest:</b> {item.lastFigure == null ? "not yet" : figureText(item, item.lastFigure)} · </>}
        <b>Last reviewed:</b> {item.lastReviewedOn ? ukDay(item.lastReviewedOn) : "not yet"}
      </p>
      <p className="text-xs text-[var(--medtrak-muted)]">{dueWords(item, today)}</p>
      {item.lastNote && <p className="mt-1 text-xs">Last note: {item.lastNote}</p>}
      <div className="mt-2 flex flex-wrap gap-2">
        <button type="button" className={PRIMARY} onClick={() => setPanel(panel === "review" ? "" : "review")}>Record a review</button>
        <button type="button" className={BUTTON} onClick={() => setPanel(panel === "history" ? "" : "history")}>History</button>
        {canManage && <button type="button" className={BUTTON} onClick={() => setPanel(panel === "edit" ? "" : "edit")}>Change details</button>}
        {canManage && <button type="button" className={`${BUTTON} text-rose-700`} onClick={() => setDeleting(true)}>Delete</button>}
      </div>
      {deleting && (
        <div className="mt-2 space-y-2 rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-sm" role="alertdialog" aria-label={`Delete ${item.title}`}>
          <p>Delete <b>{item.title}</b> from the calendar? This cannot be undone. Its history is kept in the audit trail, with a line saying who deleted it. To keep it but stop it showing, use Change details, then Take it off the calendar.</p>
          {deleteProblem && <p className="text-rose-600" role="alert">{deleteProblem}</p>}
          <div className="flex gap-2"><button type="button" className={`${BUTTON} text-rose-700`} onClick={remove}>Yes, delete it</button><button type="button" className={BUTTON} onClick={() => { setDeleting(false); setDeleteProblem(""); }}>Cancel</button></div>
        </div>
      )}
      {panel === "review" && <ReviewForm item={item} actor={actor} names={names} onDone={close} />}
      {panel === "edit" && <EditForm item={item} staff={staff} actor={actor} names={names} onDone={close} />}
      {panel === "history" && <History item={item} who={who} />}
    </li>
  );
}

function AddPanel({ items, staff, actor, names, onDone }) {
  const have = new Set(items.map((i) => i.templateKey).filter(Boolean));
  const left = TEMPLATES.filter((t) => !have.has(t.key));
  const [picked, setPicked] = useState({});
  const [firstDueOn, setFirstDueOn] = useState("");
  const [custom, setCustom] = useState({ title: "", area: "Clinical governance", frequency: "quarterly", unit: "patients", direction: "lower" });
  const [customOwner, setCustomOwner] = useState(null);
  const [customCriteria, setCustomCriteria] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const row = (key) => picked[key] || { on: false, owner: null, deputy: null };
  const setRow = (key, patch) => setPicked((p) => ({ ...p, [key]: { ...row(key), ...patch } }));
  const chosen = left.filter((t) => row(t.key).on);
  async function run(inputs, message) {
    setBusy(true); setProblem("");
    try { await addItems(inputs, actor, { names }); onDone(message); } catch (e) { setProblem(e?.message || "That could not be saved."); } finally { setBusy(false); }
  }
  return (
    <div className="space-y-4 rounded-2xl border border-[var(--medtrak-border)] p-3">
      <div>
        <h2 className="text-sm font-bold">The Health Board's desktop review list</h2>
        {left.length === 0 ? <p className="text-sm text-[var(--medtrak-muted)]">Everything on the Health Board's list is already on the calendar.</p> : (
          <>
            <p className="text-xs text-[var(--medtrak-muted)]">Tick what to add, and choose an owner and a deputy for each. You can add or change them later.</p>
            <ul className="mt-2 space-y-2">
              {left.map((t) => (
                <li key={t.key} className="rounded-xl border border-[var(--medtrak-border)] p-2">
                  <label className="flex items-start gap-2 text-sm font-semibold"><input type="checkbox" className="mt-1" checked={row(t.key).on} onChange={(e) => setRow(t.key, { on: e.target.checked })} />
                    <span>{t.title}{t.indicator ? ` (${t.indicator})` : ""}<span className="block text-xs font-normal text-[var(--medtrak-muted)]">{FREQUENCY[t.frequency].label} · {t.about}</span></span></label>
                  {row(t.key).on && (
                    <div className="mt-2 grid gap-2 sm:grid-cols-2">
                      <Label text="Owner"><PersonSelect staff={staff} value={row(t.key).owner?.uid} onChange={(owner) => setRow(t.key, { owner })} none="No owner yet" /></Label>
                      <Label text="Deputy"><PersonSelect staff={staff} value={row(t.key).deputy?.uid} onChange={(deputy) => setRow(t.key, { deputy })} none="No deputy" /></Label>
                    </div>
                  )}
                </li>
              ))}
            </ul>
            <div className="mt-2 max-w-xs"><Label text="First review due by (leave empty for 30 days from today)"><input type="date" className={FIELD} value={firstDueOn} onChange={(e) => setFirstDueOn(e.target.value)} /></Label></div>
            <div className="mt-2 flex flex-wrap gap-2">
              <button type="button" className={BUTTON} onClick={() => setPicked(Object.fromEntries(left.map((t) => [t.key, { ...row(t.key), on: true }])))}>Tick all</button>
              <button type="button" className={PRIMARY} disabled={busy || !chosen.length} onClick={() => run(chosen.map((t) => ({ templateKey: t.key, owner: row(t.key).owner, deputy: row(t.key).deputy, firstDueOn })), `${chosen.length} item${chosen.length === 1 ? "" : "s"} added to the calendar.`)}>
                {busy ? "Adding…" : `Add ${chosen.length || ""} selected`}</button>
            </div>
          </>
        )}
      </div>
      <div className="border-t border-[var(--medtrak-border)] pt-3">
        <h2 className="text-sm font-bold">Something of the practice's own</h2>
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          <Label text="Name"><input className={FIELD} value={custom.title} maxLength={120} onChange={(e) => setCustom({ ...custom, title: e.target.value })} /></Label>
          <Label text="Area"><select className={FIELD} value={custom.area} onChange={(e) => setCustom({ ...custom, area: e.target.value })}>{AREAS.map((a) => <option key={a}>{a}</option>)}</select></Label>
          <Label text="How often"><select className={FIELD} value={custom.frequency} onChange={(e) => setCustom({ ...custom, frequency: e.target.value })}>{Object.entries(FREQUENCY).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select></Label>
          <Label text="What the figure is"><select className={FIELD} value={custom.unit} onChange={(e) => setCustom({ ...custom, unit: e.target.value })}>{Object.entries(UNIT_NAMES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Label>
          <Label text="Which way is better"><select className={FIELD} value={custom.direction} onChange={(e) => setCustom({ ...custom, direction: e.target.value })}>{Object.entries(DIRECTION).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Label>
          <Label text="Owner"><PersonSelect staff={staff} value={customOwner?.uid} onChange={setCustomOwner} none="No owner yet" /></Label>
        </div>
        <div className="mt-2"><Label text="What is asked (optional, one requirement on each line)"><textarea rows={4} className={FIELD} value={customCriteria} onChange={(e) => setCustomCriteria(e.target.value)} spellCheck lang="en-GB" /></Label></div>
        <button type="button" className={`${PRIMARY} mt-2`} disabled={busy || !custom.title.trim()} onClick={() => run([{ ...custom, owner: customOwner, criteria: customCriteria }], `${custom.title.trim()} added to the calendar.`)}>Add it</button>
      </div>
      {problem && <p className="text-sm text-rose-600" role="alert">{problem}</p>}
      <button type="button" className={BUTTON} onClick={() => onDone("")}>Close</button>
    </div>
  );
}

export default function Assurance() {
  const { user, displayName, can } = useAuth();
  const canManage = can("assurance.manage");
  const canSeeAll = canManage || can("assurance.read");
  // reading documents with the AI has its own practice switch (Module Access > Document reading), which also takes this permission away while it is off
  const canRead = canManage && (isSafeSyntheticMode() || can("documents.intake"));
  const actor = useMemo(() => ({ uid: user?.uid || "", displayName: displayName || user?.email || "" }), [user, displayName]);
  const who = useMemo(() => ({ uid: user?.uid || "", all: canSeeAll }), [user, canSeeAll]);
  const [items, setItems] = useState([]);
  const [reports, setReports] = useState([]);
  const [staff, setStaff] = useState([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [adding, setAdding] = useState(false);
  const [reading, setReading] = useState(false);
  const [filter, setFilter] = useState("");
  const [area, setArea] = useState("");
  const [mineOnly, setMineOnly] = useState(false);
  const today = dayKey();

  useEffect(() => subscribeItems({ uid: who.uid, all: who.all }, setItems, (e) => setError(e?.code || e?.message || "unknown")), [who.uid, who.all]);
  useEffect(() => (canSeeAll ? subscribeReports(setReports, () => setReports([])) : () => {}), [canSeeAll]);
  // everyone on the page needs the staff list: to pick owners, and so that a colleague's name in a note is not taken for a patient's
  useEffect(() => {
    if (isSafeSyntheticMode()) { setStaff(DEMO_STAFF); return; }
    listStaffDirectory().then((rows) => setStaff(rows.map((r) => ({ uid: r.id, displayName: r.label })))).catch(() => setStaff([]));
  }, []);
  const names = useMemo(() => [...staff.map((s) => s.displayName), actor.displayName].filter(Boolean), [staff, actor]);

  const counts = useMemo(() => summarise(items, today), [items, today]);
  const shown = useMemo(() => sortItems(filterItems(items, { state: filter, area, uid: mineOnly ? user?.uid : "" }, today), today), [items, filter, area, mineOnly, user, today]);
  const areas = useMemo(() => [...new Set(items.map((i) => i.area).filter(Boolean))].sort(), [items]);
  const lastReport = reports[0];

  async function makeReport() {
    setNotice("");
    try {
      printAssuranceReport(items, { today, preparedBy: actor.displayName });
      await recordReport({ items, actor });
      setNotice("The report is ready to print or save as a PDF, and it has been recorded that it was made.");
    } catch (e) { setNotice(e?.message || "The report could not be recorded."); }
  }

  const tile = (key, label, n) => (
    <button key={key} type="button" aria-pressed={filter === key} onClick={() => setFilter(filter === key ? "" : key)} className={`min-h-10 rounded-xl border px-3 text-left text-sm ${filter === key ? "border-[var(--medtrak-accent)] bg-[var(--medtrak-accent)]/10 font-bold" : "border-[var(--medtrak-border)]"}`}>
      <span className="text-lg font-black">{n}</span> {label}
    </button>
  );

  return (
    <div className="space-y-4">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-black text-slate-50"><ClipboardCheck className="h-6 w-6 text-teal-300" aria-hidden="true" /> Audit and assurance</h1>
        <p className="max-w-3xl text-sm text-slate-400">{canSeeAll
          ? "What the Health Board's desktop review expects the practice to keep watching: who owns each item, how often it is reviewed, the baseline and latest figures, and when it is next due. Only totals are kept here, never a patient."
          : "The items you are the owner or deputy of. Record each review here when you have done it. Only totals are kept here, never a patient."}</p>
        {isSafeSyntheticMode() && <p className="mt-1 rounded-lg border border-amber-400/50 bg-amber-500/10 px-2 py-1 text-xs text-amber-700">Practice mode: what you add here is kept on this device only, to try it out.</p>}
      </div>

      {error && <p className="rounded-lg border border-rose-400/50 bg-rose-500/10 px-3 py-2 text-sm text-rose-700" role="alert">The calendar could not be read ({error}).</p>}
      {notice && <p className="rounded-lg border border-emerald-400/50 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-700" role="status">{notice}</p>}

      <div className="flex flex-wrap gap-2" role="group" aria-label="Show">
        {tile("overdue", "overdue", counts.overdue)}{tile("soon", "due soon", counts.soon)}{tile("unassigned", "with no owner", counts.unassigned)}{tile("ok", "on track", counts.ok)}
      </div>

      <div className="flex flex-wrap items-end gap-2">
        {areas.length > 1 && <label className="text-xs font-bold">Area<select className={`${FIELD} mt-1 min-w-48`} value={area} onChange={(e) => setArea(e.target.value)}><option value="">All areas</option>{areas.map((a) => <option key={a}>{a}</option>)}</select></label>}
        {canSeeAll && <label className="flex min-h-10 items-center gap-2 text-sm"><input type="checkbox" checked={mineOnly} onChange={(e) => setMineOnly(e.target.checked)} /> Only mine</label>}
        <div className="flex-1" />
        {canRead && <button type="button" className={BUTTON} onClick={() => { setReading(!reading); setAdding(false); }}>{reading ? "Close" : "Read in a document or email"}</button>}
        {canManage && <button type="button" className={BUTTON} onClick={() => { setAdding(!adding); setReading(false); }}>{adding ? "Close" : "Add by hand"}</button>}
        {canSeeAll && <button type="button" className={PRIMARY} disabled={!items.length} onClick={makeReport}><Printer className="mr-1 inline h-4 w-4" aria-hidden="true" />Quarterly report for the partners</button>}
      </div>
      {canSeeAll && <p className="text-xs text-slate-400">{lastReport ? `Last report: ${lastReport.quarter}, made ${ukDay(lastReport.onDay)} by ${lastReport.byName}.` : "No report has been made yet."}</p>}

      {reading && canRead && <ReadDocumentPanel items={items} staff={staff} actor={actor} names={names} onDone={(m) => { setReading(false); if (m) setNotice(m); }} />}
      {canManage && !canRead && <p className="text-xs text-slate-400">To read an action plan or email in with AI, switch on Document reading in Practice Admin &gt; Module Access.</p>}
      {adding && canManage && <AddPanel items={items} staff={staff} actor={actor} names={names} onDone={(m) => { setAdding(false); if (m) setNotice(m); }} />}

      {shown.length === 0 ? (
        <p className="rounded-2xl border border-[var(--medtrak-border)] p-4 text-sm">{items.length === 0
          ? (canManage ? "Nothing is on the calendar yet. Read in the action plan, or choose Add by hand and start with the Health Board's list." : canSeeAll ? "Nothing is on the calendar yet." : "You are not the owner or deputy of anything on the calendar.")
          : "Nothing matches that."}</p>
      ) : (
        <ul className="space-y-3">
          {shown.map((item) => <ItemCard key={item.id} item={item} today={today} who={who} staff={staff} actor={actor} names={names} canManage={canManage} onNotice={setNotice} />)}
        </ul>
      )}
    </div>
  );
}
