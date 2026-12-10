import { useState } from "react";
import { Sparkles } from "lucide-react";
import { proofreadStatement, statementError } from "@/modules/governance/statementClient";

// The little AI helper under an answer: spelling, punctuation and grammar only. It never changes anything by itself: it lists each correction and the writer chooses. If the suggestion would
// change what was said, the server throws it away and this says so.
const WHY_NOT = "The suggestion changed more than spelling and grammar, so it has not been used. Your words are as you wrote them.";

export default function ProofreadButton({ token, value, onUse, training = false }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [note, setNote] = useState("");

  async function check() {
    setBusy(true); setNote(""); setResult(null);
    try {
      const r = await proofreadStatement(token, value);
      if (!r.ok) setNote(r.reason === "unavailable" ? "Spelling and grammar help is not available just now. Try again later." : WHY_NOT);
      else if (!r.changes.length && r.text === value) setNote("Nothing to correct.");
      else setResult({ ...r, of: value });
    } catch (error) {
      setNote(statementError(error));
    } finally { setBusy(false); }
  }

  // a suggestion belongs to the words it was made from: if they have since been edited it is dropped
  const current = result && result.of === value ? result : null;

  return (
    <div className="mt-2">
      <button type="button" onClick={check} disabled={busy || !String(value || "").trim()} className="inline-flex items-center gap-1.5 rounded-full border border-[var(--medtrak-border)] px-3 py-1.5 text-xs font-bold disabled:opacity-40">
        <Sparkles className="h-3.5 w-3.5 text-[var(--medtrak-accent)]" aria-hidden="true" />{busy ? "Checking…" : "Check spelling and grammar"}
      </button>
      {note && <p className="mt-2 text-xs text-[var(--medtrak-muted)]" role="status">{note}</p>}
      {current && (
        <div className="mt-2 rounded-2xl border border-[var(--medtrak-border)] p-3 text-sm" role="status">
          <p className="font-bold">Suggested corrections</p>
          {training && <p className="mt-1 text-xs text-[var(--medtrak-muted)]">Practice: only a few simple fixes are shown here. Nothing is sent.</p>}
          {current.changes.length > 0 && <ul className="mt-1 list-disc pl-5 text-xs">{current.changes.slice(0, 20).map((c, i) => <li key={i}><span className="line-through opacity-70">{c.from || "(nothing)"}</span> → <b>{c.to || "(removed)"}</b></li>)}</ul>}
          <p className="mt-2 whitespace-pre-wrap break-words rounded-xl border border-[var(--medtrak-border)] p-2">{current.text}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" onClick={() => { onUse(current.text); setResult(null); setNote("Corrections used. Read it through to check."); }} className="rounded-xl bg-[var(--medtrak-accent)] px-3 py-2 text-xs font-bold text-white">Use these corrections</button>
            <button type="button" onClick={() => setResult(null)} className="rounded-xl border border-[var(--medtrak-border)] px-3 py-2 text-xs font-bold">Keep mine</button>
          </div>
        </div>
      )}
    </div>
  );
}
