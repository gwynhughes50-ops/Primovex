import { useState } from "react";
import { isSafeSyntheticMode } from "@/config/platformMode";
import { AREAS, FREQUENCY, ukDay } from "./assurance";
import { applyPlan, reviewRows } from "./actionPlan";
import { ACCEPT, readActionPlan } from "./actionPlanService";
import { addItems, editItem } from "./assuranceService";
import { BUTTON, FIELD, Label, PRIMARY, PersonSelect } from "./assuranceUi";

// Read a Health Board action plan, or an email about one, into the calendar: the AI lists each area and what is asked for it, beside the words it came from. Nothing is saved until the person has
// checked it, ticked that they have, and pressed Save.
export default function ReadDocumentPanel({ items, staff, actor, names, onDone }) {
  const [file, setFile] = useState(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [read, setRead] = useState(null); // { rows, warnings, sourceName }
  const [checked, setChecked] = useState(false);
  const setRow = (key, patch) => setRead((r) => ({ ...r, rows: r.rows.map((row) => (row.key === key ? { ...row, ...patch } : row)) }));

  async function readIt() {
    setBusy(true); setProblem(""); setRead(null); setChecked(false);
    try {
      const { result, sourceName } = await readActionPlan({ file, text });
      setRead({ rows: reviewRows(result, items), warnings: result.warnings || [], sourceName });
    } catch (e) { setProblem(e?.message || "That could not be read."); } finally { setBusy(false); }
  }

  async function save() {
    setBusy(true); setProblem("");
    try {
      const { adds, edits } = applyPlan(read.rows, items, { sourceName: read.sourceName });
      if (!adds.length && !edits.length) throw new Error("There is nothing new to save from what is ticked.");
      for (const { item, changes } of edits) await editItem({ item, changes, actor, names });
      if (adds.length) await addItems(adds, actor, { names });
      onDone(`${adds.length} item${adds.length === 1 ? "" : "s"} added and ${edits.length} updated from ${read.sourceName}.`);
    } catch (e) { setProblem(e?.message || "That could not be saved."); } finally { setBusy(false); }
  }

  const ticked = read?.rows.filter((r) => r.include).length || 0;

  return (
    <div className="space-y-3 rounded-2xl border border-[var(--medtrak-border)] p-3">
      <div>
        <h2 className="text-sm font-bold">Read in an action plan or email</h2>
        <p className="text-xs text-[var(--medtrak-muted)]">Choose the document (Word, PDF, a photo or a saved .eml email), or paste the email's wording. It is read by the practice's Azure AI, and nothing is saved until you have checked it. Do not use a document that lists patients.</p>
        {isSafeSyntheticMode() && <p className="mt-1 text-xs text-amber-700">Practice mode: you will get a made-up example, and nothing is sent.</p>}
      </div>
      <Label text="Document"><input type="file" accept={ACCEPT} className={FIELD} onChange={(e) => { setFile(e.target.files?.[0] || null); setRead(null); }} /></Label>
      {!file && <Label text="Or paste the email"><textarea rows={4} className={FIELD} value={text} onChange={(e) => { setText(e.target.value); setRead(null); }} /></Label>}
      <div className="flex gap-2">
        <button type="button" className={PRIMARY} disabled={busy || (!file && text.trim().length < 40)} onClick={readIt}>{busy && !read ? "Reading, this can take a minute…" : "Read it"}</button>
        <button type="button" className={BUTTON} onClick={() => onDone("")}>Cancel reading</button>
      </div>
      {problem && <p className="text-sm text-rose-600" role="alert">{problem}</p>}

      {read && (
        <div className="space-y-3 border-t border-[var(--medtrak-border)] pt-3">
          {read.warnings.map((w) => <p key={w} className="rounded-lg border border-amber-400/50 bg-amber-500/10 px-2 py-1 text-xs text-amber-700">{w}</p>)}
          {read.rows.map((row) => {
            const item = row.itemId ? items.find((i) => i.id === row.itemId) : null;
            return (
              <div key={row.key} className="space-y-2 rounded-xl border border-[var(--medtrak-border)] p-2" data-row={row.key}>
                <label className="flex items-start gap-2 text-sm font-bold"><input type="checkbox" className="mt-1" checked={row.include} onChange={(e) => setRow(row.key, { include: e.target.checked })} />
                  <span>{row.title}{row.indicator ? ` (${row.indicator})` : ""}<span className="ml-2 rounded-full border border-[var(--medtrak-border)] px-2 py-0.5 text-xs font-semibold">{item ? "Updates an item already on the calendar" : "New item"}</span></span></label>
                {row.quote && <p className="text-xs text-[var(--medtrak-muted)]">From the document: “{row.quote}”</p>}
                {row.include && (
                  <>
                    {!item && (
                      <div className="grid gap-2 sm:grid-cols-2">
                        <Label text="Name"><input className={FIELD} value={row.title} maxLength={120} onChange={(e) => setRow(row.key, { title: e.target.value })} /></Label>
                        <Label text="Area"><select className={FIELD} value={row.area} onChange={(e) => setRow(row.key, { area: e.target.value })}>{AREAS.map((a) => <option key={a}>{a}</option>)}</select></Label>
                        <Label text="How often"><select className={FIELD} value={row.frequency} onChange={(e) => setRow(row.key, { frequency: e.target.value })}>{Object.entries(FREQUENCY).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select></Label>
                        <Label text="Owner"><PersonSelect staff={staff} value={row.owner?.uid} onChange={(owner) => setRow(row.key, { owner })} none="No owner yet" /></Label>
                        <Label text="Deputy"><PersonSelect staff={staff} value={row.deputy?.uid} onChange={(deputy) => setRow(row.key, { deputy })} none="No deputy" /></Label>
                      </div>
                    )}
                    {item && (item.criteria || []).length > 0 && (
                      <div className="text-xs">
                        <p className="font-bold">What it says now</p>
                        <ul className="list-disc pl-5">{item.criteria.map((c) => <li key={c}>{c}</li>)}</ul>
                        <div className="mt-1 flex flex-wrap gap-3">
                          <label className="flex items-center gap-1"><input type="radio" name={`mode-${row.key}`} checked={row.mode === "replace"} onChange={() => setRow(row.key, { mode: "replace" })} /> Replace it with the new wording</label>
                          <label className="flex items-center gap-1"><input type="radio" name={`mode-${row.key}`} checked={row.mode === "add"} onChange={() => setRow(row.key, { mode: "add" })} /> Add the new to what is there</label>
                        </div>
                      </div>
                    )}
                    <Label text="What is asked (one requirement on each line)"><textarea rows={Math.min(10, Math.max(3, row.criteriaText.split("\n").length + 1))} className={FIELD} value={row.criteriaText} onChange={(e) => setRow(row.key, { criteriaText: e.target.value })} /></Label>
                    <div className="max-w-xs"><Label text={`Health Board deadline${row.requiredBy ? ` (${ukDay(row.requiredBy)})` : ""}`}><input type="date" className={FIELD} value={row.requiredBy} onChange={(e) => setRow(row.key, { requiredBy: e.target.value })} /></Label></div>
                  </>
                )}
              </div>
            );
          })}
          {read.rows.length > 0 && (
            <>
              <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" data-checked-box checked={checked} onChange={(e) => setChecked(e.target.checked)} /> <span>I have checked this against the document.</span></label>
              <button type="button" className={PRIMARY} disabled={busy || !checked || !ticked} onClick={save}>{busy ? "Saving…" : `Save ${ticked} to the calendar`}</button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
