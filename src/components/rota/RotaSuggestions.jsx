import { Check, Lightbulb, Undo2 } from "lucide-react";
import { tint } from "./rotaStyle";

// "Suggested changes" under a built week: what Primovex would change, what each change puts right, and one click to make it. Worked out from the rota rules (rotaSuggest.js), not by an AI.
const CARD = "rounded-2xl border border-[var(--medtrak-border)] bg-[color:color-mix(in_srgb,var(--medtrak-panel,#0f172a)_60%,transparent)]";
const BTN = "inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-[var(--medtrak-border)] px-3 py-2 text-sm font-semibold text-[var(--medtrak-text)] hover:bg-[color:color-mix(in_srgb,var(--medtrak-accent)_10%,transparent)] disabled:opacity-40";
const APPLY = "inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-[var(--medtrak-accent)] px-4 py-2 text-sm font-semibold text-slate-950 hover:brightness-110 disabled:opacity-40";

export default function RotaSuggestions({ suggestions, busy, onApply, applied, onUndo }) {
  return (
    <section className={`${CARD} p-4`} aria-label="Suggested changes">
      <div className="flex flex-wrap items-center gap-3">
        <span className="grid h-9 w-9 place-items-center rounded-xl" style={{ background: tint("#8b5cf6", 16), color: "#8b5cf6" }}><Lightbulb className="h-5 w-5" aria-hidden="true" /></span>
        <div>
          <h3 className="text-sm font-black text-[var(--medtrak-text)]">Suggested changes to this week</h3>
          <p className="text-xs text-[var(--medtrak-muted)]">Worked out from the rota rules. Nothing changes until you press Apply, and places you fixed by hand are not moved.</p>
        </div>
      </div>
      {applied && (
        <p className="mt-3 flex flex-wrap items-center gap-3 rounded-xl px-3 py-2 text-sm text-[var(--medtrak-text)]" style={{ background: tint("#10b981", 12) }} role="status">
          <Check className="h-4 w-4 text-emerald-400" aria-hidden="true" /><span className="flex-1">Done: {applied.title}.</span>
          <button type="button" className={BTN} disabled={busy} onClick={onUndo}><Undo2 className="h-4 w-4" aria-hidden="true" />Undo</button>
        </p>
      )}
      {!suggestions.length ? (
        <p className="mt-3 text-sm text-[var(--medtrak-muted)]">Nothing to suggest: no swap would make this week better without breaking a rule.</p>
      ) : (
        <ul className="mt-3 space-y-2">
          {suggestions.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-[var(--medtrak-border)] px-3 py-2.5 text-sm">
              <div className="min-w-[220px] flex-1">
                <p className="font-bold text-[var(--medtrak-text)]">{s.title}</p>
                <p className="text-xs text-[var(--medtrak-muted)]">{s.moves.join(" · ")}</p>
                <ul className="mt-1 space-y-0.5">
                  {s.fixes.map((f) => <li key={f} className="text-[var(--medtrak-text)]"><span className="mr-1.5 font-bold text-emerald-500" aria-hidden="true">✓</span>{f}</li>)}
                  {s.costs.map((c) => <li key={c} className="text-[var(--medtrak-text)]"><span className="mr-1.5 font-bold text-amber-500" aria-hidden="true">!</span>But {c}</li>)}
                </ul>
              </div>
              <button type="button" className={APPLY} disabled={busy} onClick={() => onApply(s)}>Apply</button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
