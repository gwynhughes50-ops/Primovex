import { useEffect, useState } from "react";
import { useAuth } from "@/contexts/AuthContext";
import { DOMAIN_ROUTING, getUnsentReports, removeOperationalEscalation } from "@/operations/escalations/operationalEscalationService";
import { sendReport } from "@/operations/escalations/sendTeamReport";

// Reports an older version of Primovex kept on this phone without sending them. Shown until each is sent or removed.
export default function UnsentReports() {
  const { displayName, user } = useAuth();
  const [rows, setRows] = useState(() => getUnsentReports());
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    const refresh = () => setRows(getUnsentReports());
    window.addEventListener("primovex:operational-escalations-changed", refresh);
    return () => window.removeEventListener("primovex:operational-escalations-changed", refresh);
  }, []);

  if (!rows.length && !message) return null;

  const send = async (row) => {
    setBusy(row.id); setMessage("");
    try {
      const text = await sendReport({ domain: row.domain, title: row.title, note: row.note || "", dueOn: row.dueAt || "", actor: { uid: user?.uid, displayName, email: user?.email } });
      removeOperationalEscalation(row.id);
      setMessage(text);
    } catch (problem) {
      setMessage(problem?.message || "Could not send this. Check your connection and try again.");
    } finally { setBusy(""); }
  };

  return (
    <div className="rounded-2xl border border-amber-400/50 bg-amber-500/10 p-3 text-left text-[var(--medtrak-text)]">
      {rows.length > 0 && <p className="text-sm font-bold">{rows.length === 1 ? "1 earlier report was" : `${rows.length} earlier reports were`} never sent</p>}
      {rows.length > 0 && <p className="mt-1 text-xs text-[var(--medtrak-muted)]">An older version kept these on this phone only. Send the ones that still matter.</p>}
      {rows.map((row) => (
        <div key={row.id} className="mt-3 border-t border-[var(--medtrak-border)] pt-2">
          <p className="text-sm font-semibold">{row.title}</p>
          <p className="text-xs text-[var(--medtrak-muted)]">To the {DOMAIN_ROUTING[row.domain]?.team || "team"} · {new Date(row.createdAt).toLocaleDateString("en-GB")}</p>
          <div className="mt-2 flex gap-2">
            <button type="button" disabled={Boolean(busy)} onClick={() => send(row)} className="rounded-xl bg-[var(--medtrak-accent)] px-4 py-2 text-sm font-bold text-white disabled:opacity-50">{busy === row.id ? "Sending…" : "Send"}</button>
            <button type="button" disabled={Boolean(busy)} onClick={() => removeOperationalEscalation(row.id)} className="rounded-xl border border-[var(--medtrak-border)] px-4 py-2 text-sm font-semibold disabled:opacity-50">Remove</button>
          </div>
        </div>
      ))}
      {message && <p className="mt-2 text-sm font-semibold" role="status">{message}</p>}
    </div>
  );
}
