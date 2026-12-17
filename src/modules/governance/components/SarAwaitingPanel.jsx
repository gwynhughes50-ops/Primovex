import { useState } from "react";
import { ASK_REASONS, awaitingText, isAwaitingResponse, localDay } from "@/modules/governance/sarRegister";
import { clockFrom, clockWords, pausesClock } from "@/modules/governance/sarClock";
import { SAR_STATUSES, getStatusLabel, updateSarStatus } from "@/modules/governance/services/sarService";

// The Awaiting response stage of a SAR: the team has asked the requester for something more and is waiting for the reply. Shown when the stage is chosen (`open`) or the SAR is already waiting.
// Pick what was asked for (no typing) and the day; later, "Response received" puts the SAR back where it was, and "Asked again" counts another round. `dark` is the desktop's dark panel;
// otherwise it takes the phone's theme colours.
export default function SarAwaitingPanel({ sar, actor, open, onClose, onChanged, dark = false }) {
  const waiting = isAwaitingResponse(sar);
  const [reasons, setReasons] = useState([]);
  const [askedOn, setAskedOn] = useState(localDay(new Date()));
  const [asking, setAsking] = useState(false); // asking again while already waiting
  const [receivedOn, setReceivedOn] = useState(localDay(new Date())); // the day the reply actually arrived
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  if (!waiting && !open) return null;

  const box = dark ? "border-slate-700 bg-slate-950 text-slate-200" : "border-[var(--medtrak-border)] bg-[var(--medtrak-panel)]";
  const muted = dark ? "text-slate-400" : "text-[var(--medtrak-muted)]";
  const btn = dark ? "rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-sm font-semibold text-slate-100 hover:bg-slate-800 disabled:opacity-40" : "rounded-xl border border-[var(--medtrak-border)] px-3 py-2 text-sm font-semibold disabled:opacity-40";
  const primary = dark ? "rounded-xl bg-teal-400 px-3 py-2 text-sm font-bold text-slate-950 hover:bg-teal-300 disabled:opacity-40" : "rounded-xl bg-[var(--medtrak-accent)] px-3 py-2 text-sm font-bold text-white disabled:opacity-40";
  const field = dark ? "rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-sm text-slate-100" : "rounded-lg border border-[var(--medtrak-border)] bg-transparent px-2 py-1 text-sm";

  const run = async (work) => {
    setBusy(true); setProblem("");
    try { await work(); onChanged?.(); } catch (err) { setProblem(err?.message || "That could not be saved."); } finally { setBusy(false); }
  };
  const ask = () => run(async () => {
    await updateSarStatus(sar.id, SAR_STATUSES.awaiting_response, actor, { before: sar, reasons, askedOn });
    setAsking(false); setReasons([]); onClose?.();
  });
  const received = () => run(() => updateSarStatus(sar.id, sar.awaitingFromStatus || SAR_STATUSES.in_progress, actor, { before: sar, responseReceived: true, receivedOn }));

  const form = (!waiting && open) || asking;
  return (
    <div className={`mt-2 space-y-2 rounded-xl border p-3 text-sm ${box}`} data-awaiting-panel>
      {waiting && <p className="font-semibold">{awaitingText(sar)}</p>}
      {waiting && <p className={`text-xs ${muted}`}>{clockWords(sar)} When the reply comes in, enter the day it arrived and press Response received: it goes back to {getStatusLabel(sar.awaitingFromStatus || SAR_STATUSES.in_progress)}.</p>}
      {form && (
        <div className="space-y-2">
          <p className="text-xs font-bold uppercase tracking-wide">What has the requester been asked for?</p>
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {ASK_REASONS.map((r) => (
              <label key={r.key} className="flex items-center gap-1.5"><input type="checkbox" checked={reasons.includes(r.key)} onChange={(e) => setReasons((list) => (e.target.checked ? [...list, r.key] : list.filter((k) => k !== r.key)))} /> {r.label}</label>
            ))}
          </div>
          <label className="flex items-center gap-2">Asked on <input type="date" className={field} value={askedOn} max={localDay(new Date())} onChange={(e) => setAskedOn(e.target.value)} /></label>
          <p className={`text-xs ${muted}`}>
            {pausesClock(reasons)
              ? "This stops the time limit from the day they were asked until the day they reply, and the due date moves on by the days waited. Only ask for what you genuinely need, and ask as soon as you can: asking late, or for something you could find yourself, is not a reason to stop the clock."
              : "Asking for something else does not stop the time limit. Only proof of identity, proof of authority, or what exactly is wanted does. The due date stays as it is."}
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={primary} disabled={busy || !askedOn} onClick={ask}>{asking ? "Save asking again" : "Save: awaiting response"}</button>
            <button type="button" className={btn} disabled={busy} onClick={() => { setAsking(false); setProblem(""); onClose?.(); }}>Cancel</button>
          </div>
        </div>
      )}
      {waiting && !form && (
        <div className="flex flex-wrap items-center gap-2">
          {clockFrom(sar) && <label className="flex items-center gap-2 text-xs">Reply arrived on <input type="date" className={field} value={receivedOn} min={clockFrom(sar)} max={localDay(new Date())} onChange={(e) => setReceivedOn(e.target.value)} /></label>}
          <button type="button" className={primary} disabled={busy || (!!clockFrom(sar) && !receivedOn)} onClick={received}>Response received</button>
          <button type="button" className={btn} disabled={busy} onClick={() => { setAsking(true); setReasons(sar.awaitingReasons || []); setAskedOn(localDay(new Date())); }}>Asked again</button>
        </div>
      )}
      {problem && <p className="text-xs text-rose-500" role="alert">{problem}</p>}
    </div>
  );
}
