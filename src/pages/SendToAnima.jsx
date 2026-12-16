import { useCallback, useEffect, useRef, useState } from "react";
import { FolderOpen, Send } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { isSafeSyntheticMode } from "@/config/platformMode";
import { animaFolder, folderAvailable } from "@/modules/anima/animaFolder";
import { PROBLEM_WORDS, STATUS_WORDS, recentLetters, sendFile } from "@/modules/anima/animaService";
import { pickupWords } from "@/modules/anima/pickup";
import { getPickupStatus, subscribePickupStatus } from "@/modules/anima/pickupStatus";
import { textToPdf } from "@/modules/documents/textPdf";

const BUTTON = "min-h-10 rounded-xl border border-[var(--medtrak-border)] px-3 text-sm font-semibold hover:bg-[var(--medtrak-bg)] disabled:opacity-40";
const PRIMARY = "min-h-10 rounded-xl bg-[var(--medtrak-accent)] px-4 text-sm font-bold text-white disabled:opacity-40";
const CARD = "space-y-3 rounded-2xl border border-[var(--medtrak-border)] p-4";

const when = (ms) => (ms ? new Date(ms).toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "");

// Send to Anima on the desktop. Two jobs, for two kinds of person:
//   the work PC (anima.deliver): choose the "Send to Anima" folder on the shared drive; this app then saves each letter scanned on a phone into it, and says how it is going;
//   whoever sends (anima.send): send a PDF or photo from this computer, and see the recent letters and where each has got to.
// Letters are held in Primovex only until the work PC has saved them in the folder. Nothing is emailed. See modules/anima.
export default function SendToAnima() {
  const { can } = useAuth();
  const practice = isSafeSyntheticMode();
  const canSend = can("anima.send");
  const canDeliver = can("anima.deliver") && folderAvailable();
  const [folder, setFolder] = useState({ path: "", exists: false });
  const [pickup, setPickup] = useState(getPickupStatus());
  const [rows, setRows] = useState([]);
  const [logProblem, setLogProblem] = useState("");
  const [notice, setNotice] = useState("");
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmTest, setConfirmTest] = useState(false);
  const fileInput = useRef(null);

  const loadFolder = useCallback(async () => { if (folderAvailable()) setFolder(await animaFolder.get().catch(() => ({ path: "", exists: false }))); }, []);
  const loadLog = useCallback(async () => {
    try { setLogProblem(""); setRows((await recentLetters()).rows || []); } catch (error) { setLogProblem(error?.message || ""); }
  }, []);

  useEffect(() => { loadFolder(); loadLog(); }, [loadFolder, loadLog]);
  useEffect(() => subscribePickupStatus((s) => { setPickup(s); loadLog(); }), [loadLog]);

  async function choose() {
    setProblem(""); setNotice("");
    try { const path = await animaFolder.choose(); if (path) { setNotice("Folder chosen. Send a test page before you rely on it."); await loadFolder(); window.dispatchEvent(new Event("primovex-anima-check")); } } catch (error) { setProblem(error?.message || "That folder could not be chosen."); }
  }

  async function testPage() {
    setBusy(true); setProblem(""); setNotice(""); setConfirmTest(false);
    try {
      const bytes = textToPdf("This is a test page from Primovex. It holds no patient information. Send to Anima is set up and can save letters into this folder.", { title: "Primovex test page", source: "Send to Anima", reason: "Checking that letters can be saved here." });
      await animaFolder.save("Primovex test page", bytes);
      setNotice("A test page was saved into the folder. Open the folder to see it, then delete it.");
    } catch (error) { setProblem(String(error?.message || error).replace(/^[a-z-]+:\s*/, "")); } finally { setBusy(false); }
  }

  async function sendChosen(event) {
    const files = [...(event.target.files || [])];
    event.target.value = "";
    if (!files.length) return;
    setBusy(true); setProblem(""); setNotice("");
    try {
      for (const file of files) await sendFile(file);
      setNotice(practice ? "Practice mode: that was a trial run, nothing was sent." : `Sent ${files.length} letter${files.length === 1 ? "" : "s"}. ${canDeliver ? "It is saved into the folder within a minute." : "The work PC saves it into the folder within a minute or two."}`);
      await loadLog();
    } catch (error) { setProblem(error?.message || "That could not be sent."); } finally { setBusy(false); }
  }

  return (
    <div className="mx-auto max-w-4xl space-y-4 p-4 text-[var(--medtrak-text)]">
      <div>
        <h1 className="text-2xl font-black">Send to Anima</h1>
        <p className="text-sm text-[var(--medtrak-muted)]">Letters scanned on a phone are held here only until the work PC has saved them into the Send to Anima folder on the shared drive, where Anima reads them. Nothing is emailed, and Primovex keeps only who sent each letter, when, and how many pages: never the letter.</p>
        {practice && <p className="mt-2 rounded-xl border border-amber-400/50 bg-amber-500/10 px-3 py-2 text-xs text-amber-700">Practice mode: nothing is sent anywhere.</p>}
      </div>
      {notice && <p className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-700" role="status">{notice}</p>}
      {problem && <p className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-sm text-rose-700" role="alert">{problem}</p>}

      {can("anima.deliver") && (
        <section className={CARD}>
          <h2 className="text-lg font-bold">This computer saves letters into the folder</h2>
          {!folderAvailable() ? (
            <p className="text-sm text-[var(--medtrak-muted)]">Only the Primovex desktop app can save into a folder. Open it on the work PC that stays switched on and signed in.</p>
          ) : (
            <>
              <p className="text-sm"><b>Folder:</b> {folder.path ? <span className="break-all">{folder.path}</span> : "Not chosen yet"}{folder.path && !folder.exists ? <span className="ml-2 font-semibold text-rose-600">cannot be reached</span> : null}</p>
              <p className="text-sm text-[var(--medtrak-muted)]">{pickupWords(pickup) || "Checking for letters every minute while this app is open and you are signed in."}{pickup.at ? ` Last checked ${when(pickup.at)}.` : ""}</p>
              <div className="flex flex-wrap gap-2">
                <button type="button" className={PRIMARY} onClick={choose} disabled={busy}><FolderOpen className="mr-1 inline h-4 w-4" aria-hidden="true" />{folder.path ? "Choose a different folder" : "Choose the Send to Anima folder"}</button>
                <button type="button" className={BUTTON} disabled={busy || !folder.path} onClick={() => setConfirmTest(true)}>Send a test page into the folder</button>
                <button type="button" className={BUTTON} disabled={busy || !folder.path} onClick={() => window.dispatchEvent(new Event("primovex-anima-check"))}>Check for letters now</button>
              </div>
              {confirmTest && (
                <div className="space-y-2 rounded-xl border border-amber-400/60 bg-amber-500/10 p-3 text-sm">
                  <p>This saves one page called “Primovex test page” into <b className="break-all">{folder.path}</b>. If Anima reads that folder, it will read the test page too. Use a test folder first, and only point this at the real folder when you are ready.</p>
                  <div className="flex gap-2"><button type="button" className={PRIMARY} onClick={testPage}>Save the test page</button><button type="button" className={BUTTON} onClick={() => setConfirmTest(false)}>Cancel</button></div>
                </div>
              )}
            </>
          )}
        </section>
      )}

      {canSend && (
        <section className={CARD}>
          <h2 className="text-lg font-bold">Send a letter from this computer</h2>
          <p className="text-sm text-[var(--medtrak-muted)]">Choose a PDF or a photo of a letter. To scan a paper letter page by page with the camera guide, use Primovex on your phone.</p>
          <input ref={fileInput} type="file" accept="application/pdf,image/*" multiple className="hidden" onChange={sendChosen} />
          <button type="button" className={PRIMARY} disabled={busy} onClick={() => fileInput.current?.click()}><Send className="mr-1 inline h-4 w-4" aria-hidden="true" />{busy ? "Sending…" : "Choose a letter to send"}</button>
        </section>
      )}

      <section className={CARD}>
        <div className="flex items-center justify-between"><h2 className="text-lg font-bold">Recent letters</h2><button type="button" className={BUTTON} onClick={loadLog}>Refresh</button></div>
        {logProblem && <p className="text-sm text-rose-600">{logProblem}</p>}
        {!logProblem && rows.length === 0 && <p className="text-sm text-[var(--medtrak-muted)]">Nothing sent yet.</p>}
        {rows.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead><tr className="border-b border-[var(--medtrak-border)] text-xs uppercase tracking-wide text-[var(--medtrak-muted)]"><th className="py-2 pr-3">Sent</th><th className="py-2 pr-3">By</th><th className="py-2 pr-3">Pages</th><th className="py-2 pr-3">Where it has got to</th></tr></thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id} className="border-b border-[var(--medtrak-border)]/50">
                    <td className="py-2 pr-3 whitespace-nowrap">{when(row.createdAt)}</td>
                    <td className="py-2 pr-3">{row.byName}</td>
                    <td className="py-2 pr-3">{row.pages}</td>
                    <td className="py-2 pr-3">{STATUS_WORDS[row.status] || row.status}{row.problem ? `: ${PROBLEM_WORDS[row.problem] || PROBLEM_WORDS.other}` : ""}{row.status === "waiting" && row.attempts ? ` (tried ${row.attempts} time${row.attempts === 1 ? "" : "s"})` : ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
