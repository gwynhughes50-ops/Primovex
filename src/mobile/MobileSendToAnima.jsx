import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowLeft, Camera, Loader2, Send, Trash2 } from "lucide-react";
import { isSafeSyntheticMode } from "@/config/platformMode";
import ScanCamera from "@/components/anima/ScanCamera";
import { PROBLEM_WORDS, STATUS_WORDS, recentLetters, sendLetter } from "@/modules/anima/animaService";
import { MAX_PAGES } from "@/modules/anima/animaPdf";

const BUTTON = "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-[var(--medtrak-border)] px-4 text-sm font-bold disabled:opacity-40";
const PRIMARY = "inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-[var(--medtrak-accent)] px-4 text-sm font-black text-white disabled:opacity-40";

const when = (ms) => (ms ? new Date(ms).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "");

// The phone's Send to Anima: scan the pages of a letter with the guide-line camera, check them, and send. The work PC then saves the letter into the "Send to Anima" folder on the shared drive.
// The pages stay in this phone's memory only until they are sent: nothing is saved on the phone and nothing is emailed.
export default function MobileSendToAnima() {
  const navigate = useNavigate();
  const practice = isSafeSyntheticMode();
  const [pages, setPages] = useState([]);
  const [scanning, setScanning] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [done, setDone] = useState("");
  const [rows, setRows] = useState([]);
  const [logProblem, setLogProblem] = useState("");

  const load = useCallback(async () => {
    try { setLogProblem(""); setRows((await recentLetters()).rows || []); } catch (error) { setLogProblem(error?.message || ""); }
  }, []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => () => pages.forEach((p) => p.url && URL.revokeObjectURL(p.url)), []); // eslint-disable-line react-hooks/exhaustive-deps

  const clear = () => { pages.forEach((p) => p.url && URL.revokeObjectURL(p.url)); setPages([]); setConfirming(false); };
  const remove = (index) => { URL.revokeObjectURL(pages[index].url); setPages((list) => list.filter((_, i) => i !== index)); setConfirming(false); };

  async function send() {
    setBusy(true); setProblem(""); setDone("");
    try {
      const result = await sendLetter(pages);
      setDone(result.practice ? "Practice mode: that was a trial run, nothing was sent." : `Sent: ${pages.length} page${pages.length === 1 ? "" : "s"}. It is saved into the Anima folder within a minute or two, as long as the work PC is on.`);
      clear();
      await load();
    } catch (error) { setProblem(error?.message || "That could not be sent. Try again."); } finally { setBusy(false); }
  }

  return (
    <main className="pvx-mobile-page pvx-mobile-stack min-w-0">
      {scanning && <ScanCamera count={pages.length} onAdd={(page) => { setPages((list) => [...list, page].slice(0, MAX_PAGES)); setDone(""); setProblem(""); setConfirming(false); }} onDone={() => setScanning(false)} />}
      <button type="button" onClick={() => navigate("/", { replace: true })} className="inline-flex min-h-10 items-center gap-1.5 self-start text-sm font-semibold"><ArrowLeft className="h-4 w-4" aria-hidden="true" />Back</button>
      <h1 className="text-xl font-black">Send to Anima</h1>
      <p className="text-sm text-[var(--medtrak-muted)]">Scan a letter page by page. It is sent to the work PC, which saves it into the Send to Anima folder for Anima to read. Nothing is kept on this phone.</p>
      {practice && <p className="rounded-xl border border-amber-400/50 bg-amber-500/10 px-3 py-2 text-xs text-amber-700">Practice mode: nothing is sent anywhere.</p>}
      {done && <p className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-700" role="status">{done}</p>}
      {problem && <p className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-sm text-rose-700" role="alert">{problem}</p>}

      <section className="space-y-3 rounded-2xl border border-[var(--medtrak-border)] p-3">
        {pages.length > 0 && (
          <ul className="grid grid-cols-3 gap-2" aria-label="The pages so far">
            {pages.map((page, index) => (
              <li key={page.url} className="relative overflow-hidden rounded-lg border border-[var(--medtrak-border)]">
                <img src={page.url} alt={`Page ${index + 1}`} className="aspect-[3/4] w-full bg-white object-cover" />
                <span className="absolute left-1 top-1 rounded bg-black/70 px-1.5 text-[10px] font-bold text-white">{index + 1}</span>
                <button type="button" onClick={() => remove(index)} aria-label={`Remove page ${index + 1}`} className="absolute right-1 top-1 grid h-7 w-7 place-items-center rounded-full bg-black/70 text-white"><Trash2 className="h-3.5 w-3.5" aria-hidden="true" /></button>
              </li>
            ))}
          </ul>
        )}
        <button type="button" className={pages.length ? BUTTON : PRIMARY} disabled={busy || pages.length >= MAX_PAGES} onClick={() => setScanning(true)}><Camera className="h-5 w-5" aria-hidden="true" />{pages.length ? "Scan another page" : "Scan the first page"}</button>

        {pages.length > 0 && !confirming && <button type="button" className={PRIMARY + " w-full"} disabled={busy} onClick={() => setConfirming(true)}><Send className="h-4 w-4" aria-hidden="true" />{`Send this letter (${pages.length} page${pages.length === 1 ? "" : "s"})`}</button>}
        {confirming && (
          <div className="space-y-2 rounded-xl border border-[var(--medtrak-border)] p-3">
            <p className="text-sm font-semibold">Send {pages.length} page{pages.length === 1 ? "" : "s"} to Anima?</p>
            <p className="text-xs text-[var(--medtrak-muted)]">Check every page can be read. Once sent, it goes into the Send to Anima folder and cannot be called back from here.</p>
            <div className="flex gap-2">
              <button type="button" className={PRIMARY + " flex-1"} disabled={busy} onClick={send}>{busy ? <><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />Sending</> : "Yes, send it"}</button>
              <button type="button" className={BUTTON} disabled={busy} onClick={() => setConfirming(false)}>Not yet</button>
            </div>
          </div>
        )}
        {pages.length > 0 && !confirming && <button type="button" className="text-xs font-semibold underline" disabled={busy} onClick={clear}>Start again and throw these pages away</button>}
      </section>

      <section className="space-y-2" style={{ paddingBottom: "calc(env(safe-area-inset-bottom, 0px) + 6rem)" }}>
        <div className="flex items-center justify-between"><h2 className="text-sm font-bold uppercase tracking-wide text-[var(--medtrak-muted)]">Recent letters</h2><button type="button" onClick={load} className="text-xs font-semibold underline">Refresh</button></div>
        {logProblem && <p className="text-xs text-rose-600">{logProblem}</p>}
        {!logProblem && rows.length === 0 && <p className="text-sm text-[var(--medtrak-muted)]">Nothing sent yet.</p>}
        <ul className="space-y-1.5">
          {rows.map((row) => (
            <li key={row.id} className="rounded-xl border border-[var(--medtrak-border)] px-3 py-2 text-sm">
              <p className="font-semibold">{when(row.createdAt)} · {row.pages} page{row.pages === 1 ? "" : "s"}</p>
              <p className={row.status === "delivered" ? "text-emerald-700" : row.status === "waiting" ? "text-[var(--medtrak-muted)]" : "text-rose-600"}>{STATUS_WORDS[row.status] || row.status}{row.problem ? `: ${PROBLEM_WORDS[row.problem] || PROBLEM_WORDS.other}` : ""}</p>
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}
