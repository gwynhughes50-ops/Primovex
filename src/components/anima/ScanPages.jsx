import { useEffect, useRef, useState } from "react";
import { Camera, Trash2 } from "lucide-react";
import ScanCamera from "@/components/anima/ScanCamera";

// The pages of one document scanned on a phone with the guide-line camera: the thumbnails (each can be removed) and the button that opens the camera for the next page.
// It holds nothing itself: the pages live in the screen that uses it (so Send to Anima and Add a document share one way to scan), and stay in the phone's memory only.
// pages: [{ jpeg, width, height, url }]; setPages: the screen's setter; onChange: called when the list changes (to cancel a confirm, clear a message).
export default function ScanPages({ pages, setPages, max = 30, disabled = false, firstLabel = "Scan the first page", onChange }) {
  const [scanning, setScanning] = useState(false);
  const latest = useRef(pages);
  latest.current = pages;
  useEffect(() => () => latest.current.forEach((p) => p.url && URL.revokeObjectURL(p.url)), []);

  const add = (page) => { setPages((list) => [...list, page].slice(0, max)); onChange?.(); };
  const remove = (index) => { URL.revokeObjectURL(pages[index].url); setPages((list) => list.filter((_, i) => i !== index)); onChange?.(); };

  return (
    <div className="space-y-3">
      {scanning && <ScanCamera count={pages.length} onAdd={add} onDone={() => setScanning(false)} />}
      {pages.length > 0 && (
        <ul className="grid grid-cols-3 gap-2" aria-label="The pages so far">
          {pages.map((page, index) => (
            <li key={page.url} className="relative overflow-hidden rounded-lg border border-[var(--medtrak-border)]">
              <img src={page.url} alt={`Page ${index + 1}`} className="aspect-[3/4] w-full bg-white object-cover" />
              <span className="absolute left-1 top-1 rounded bg-black/70 px-1.5 text-[10px] font-bold !text-white">{index + 1}</span>
              <button type="button" onClick={() => remove(index)} aria-label={`Remove page ${index + 1}`} disabled={disabled} className="absolute right-1 top-1 grid h-7 w-7 place-items-center rounded-full bg-black/70 !text-white"><Trash2 className="h-3.5 w-3.5" aria-hidden="true" /></button>
            </li>
          ))}
        </ul>
      )}
      <button type="button" disabled={disabled || pages.length >= max} onClick={() => setScanning(true)}
        className={pages.length ? "inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-white/25 px-4 text-sm font-bold disabled:opacity-40" : "inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-teal-500/90 px-4 text-sm font-black !text-slate-950 disabled:opacity-40"}>
        <Camera className="h-5 w-5" aria-hidden="true" />{pages.length ? (pages.length >= max ? `That is the most pages (${max})` : "Scan another page") : firstLabel}
      </button>
    </div>
  );
}
