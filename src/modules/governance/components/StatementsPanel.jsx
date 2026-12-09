import { useEffect, useState } from "react";
import { CheckCircle2, Clock, Printer } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { moduleMode } from "@/core/identity/moduleAccess";
import { subscribeStatements, statementError, withdrawStatement } from "@/modules/governance/statementClient";
import { printStatement, textOfRequest } from "@/modules/governance/statementPrint";
import { STATUS_LABELS, requestStatus, ukDate } from "@/modules/governance/statementModel";

// The clinician statements asked for on a case: who, how far they have got, and (once signed and sent) the statement itself to read or print. Shown to the concerns team, and only where the
// feature is on or a statement already exists. A link cannot be shown again after it was made (only its hash is kept): withdraw the request and ask again.
export default function StatementsPanel({ concern, canRead = false }) {
  const { moduleToggles, user } = useAuth();
  const on = moduleMode("statements", moduleToggles?.statements, user?.uid) !== "off";
  const [rows, setRows] = useState([]);
  const [open, setOpen] = useState("");
  const [sure, setSure] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  useEffect(() => (canRead ? subscribeStatements(concern?.id, setRows, () => setRows([])) : undefined), [canRead, concern?.id]);
  if (!canRead || (!rows.length && !on)) return null;
  if (!rows.length) return null;

  async function withdraw(id) {
    setBusy(true); setProblem("");
    try { await withdrawStatement(id); setSure(""); } catch (e) { setProblem(statementError(e)); } finally { setBusy(false); }
  }
  return (
    <section className="mt-4 rounded-2xl border border-[var(--medtrak-border)] p-4" aria-label="Clinician statements">
      <h3 className="text-sm font-black">Clinician statements</h3>
      <ul className="mt-2 divide-y divide-[var(--medtrak-border)] text-sm">
        {rows.map((r) => {
          const status = requestStatus({ status: r.status, expiresAtMs: r.expiresAt?.toMillis?.() || 0 });
          return (
            <li key={r.id} className="py-2">
              <p className="flex items-center gap-2 font-semibold">{status === "submitted" ? <CheckCircle2 className="h-4 w-4 text-emerald-600" aria-hidden="true" /> : <Clock className="h-4 w-4 text-[var(--medtrak-muted)]" aria-hidden="true" />}{r.clinicianName}: {STATUS_LABELS[status] || status}</p>
              <p className="text-xs text-[var(--medtrak-muted)]">Asked {r.createdAt?.toDate?.().toLocaleDateString("en-GB") || ""} by {r.createdByName}{r.dueOn ? ` · due ${ukDate(r.dueOn)}` : ""}{status === "submitted" && r.statementDate ? ` · sent ${ukDate(r.statementDate)}` : ""}</p>
              <div className="mt-1 flex flex-wrap gap-2">
                {status === "submitted" && <button type="button" onClick={() => setOpen(open === r.id ? "" : r.id)} className="rounded-xl border border-[var(--medtrak-border)] px-3 py-1.5 text-xs font-bold">{open === r.id ? "Hide it" : "Read it"}</button>}
                {status === "submitted" && <button type="button" onClick={() => printStatement(r).catch((e) => setProblem(e?.message || "It could not be printed."))} className="rounded-xl border border-[var(--medtrak-border)] px-3 py-1.5 text-xs font-bold"><Printer className="mr-1 inline h-3.5 w-3.5" />Print it</button>}
                {["asked", "opened", "draft"].includes(status) && sure !== r.id && <button type="button" onClick={() => setSure(r.id)} className="rounded-xl border border-[var(--medtrak-border)] px-3 py-1.5 text-xs font-bold">Withdraw the request</button>}
                {sure === r.id && <span className="flex flex-wrap items-center gap-2 text-xs"><span>The link will stop working. Withdraw it?</span><button type="button" disabled={busy} onClick={() => withdraw(r.id)} className="rounded-xl bg-[var(--medtrak-accent)] px-3 py-1.5 font-bold text-white disabled:opacity-40">Yes, withdraw</button><button type="button" onClick={() => setSure("")} className="rounded-xl border border-[var(--medtrak-border)] px-3 py-1.5 font-semibold">Keep it</button></span>}
              </div>
              {open === r.id && r.content && (
                <div className="mt-2 rounded-xl border border-[var(--medtrak-border)] p-3">
                  <pre className="whitespace-pre-wrap break-words font-sans text-sm">{textOfRequest(r)}</pre>
                  {/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(String(r.signature || "")) && <img alt="Signature" src={r.signature} className="mt-2 max-w-[260px] border-b border-[var(--medtrak-border)] bg-white" />}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {problem && <p className="mt-2 text-xs font-semibold text-rose-700" role="alert">{problem}</p>}
    </section>
  );
}
