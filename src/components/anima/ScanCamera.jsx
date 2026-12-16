import { useCallback, useEffect, useRef, useState } from "react";
import { Camera, Check, RotateCw, X } from "lucide-react";
import { GUIDE_TEXT, cropInVideo, guideFrame, lightAdvice } from "@/modules/anima/scanGuide";
import { pageFromFile, pageFromSource } from "@/modules/anima/scanImage";

// The scanning camera for Send to Anima: a live view with a page-shaped frame to fit the letter inside, like the frame a banking app shows for a cheque. Only what is inside the lines is kept.
// After each shot the page is shown to check (Retake or Use this page), then the camera comes straight back for the next. If the camera cannot be opened (no permission, or an old browser) the
// phone's own camera is offered instead, without the guide. Nothing is saved on the device: the pages live in memory until they are sent.
export default function ScanCamera({ count, onAdd, onDone }) {
  const videoRef = useRef(null);
  const boxRef = useRef(null);
  const fallbackInput = useRef(null);
  const streamRef = useRef(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  const [landscape, setLandscape] = useState(false);
  const [ready, setReady] = useState(false);
  const [problem, setProblem] = useState("");
  const [shot, setShot] = useState(null); // the page just taken, being checked
  const [busy, setBusy] = useState(false);

  const stop = useCallback(() => { streamRef.current?.getTracks().forEach((t) => t.stop()); streamRef.current = null; }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!navigator.mediaDevices?.getUserMedia) { setProblem("This device will not open the camera here."); return; }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" }, width: { ideal: 2560 }, height: { ideal: 1440 } }, audio: false });
        if (cancelled) { stream.getTracks().forEach((t) => t.stop()); return; }
        streamRef.current = stream;
        const video = videoRef.current;
        if (video) { video.srcObject = stream; await video.play().catch(() => {}); }
        setReady(true);
      } catch (error) {
        setProblem(error?.name === "NotAllowedError" ? "The camera is blocked. Allow the camera for Primovex in your phone's settings, or use the phone's own camera below." : "The camera could not be opened. You can use the phone's own camera below.");
      }
    })();
    return () => { cancelled = true; stop(); };
  }, [stop]);

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return undefined;
    const measure = () => setBox({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const frame = box.w ? guideFrame({ boxW: box.w, boxH: box.h, landscape }) : null;

  async function capture() {
    const video = videoRef.current;
    if (!video || !frame || !video.videoWidth) return;
    setBusy(true);
    try {
      const region = cropInVideo({ videoW: video.videoWidth, videoH: video.videoHeight, boxW: box.w, boxH: box.h, frame });
      setShot(await pageFromSource(video, region));
    } catch (error) { setProblem(error?.message || "That photo could not be taken."); } finally { setBusy(false); }
  }

  async function fromFile(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setBusy(true);
    try { setShot(await pageFromFile(file)); } catch (error) { setProblem(error?.message || "That photo could not be read."); } finally { setBusy(false); }
  }

  const retake = () => { if (shot?.url) URL.revokeObjectURL(shot.url); setShot(null); };
  const keep = () => { onAdd(shot); setShot(null); };
  const finish = () => { stop(); onDone(); };
  const advice = shot ? lightAdvice(shot.brightness) : "";

  const mask = frame && (
    <svg className="pointer-events-none absolute inset-0 h-full w-full" viewBox={`0 0 ${box.w} ${box.h}`} aria-hidden="true">
      <path fillRule="evenodd" fill="rgba(0,0,0,0.55)" d={`M0 0H${box.w}V${box.h}H0Z M${frame.x} ${frame.y}H${frame.x + frame.w}V${frame.y + frame.h}H${frame.x}Z`} />
      <rect x={frame.x} y={frame.y} width={frame.w} height={frame.h} fill="none" stroke="rgba(255,255,255,0.85)" strokeWidth="1.5" strokeDasharray="6 6" />
      {[[frame.x, frame.y, 1, 1], [frame.x + frame.w, frame.y, -1, 1], [frame.x, frame.y + frame.h, 1, -1], [frame.x + frame.w, frame.y + frame.h, -1, -1]].map(([x, y, dx, dy]) => (
        <path key={`${x}-${y}`} d={`M${x + dx * 30} ${y}H${x}V${y + dy * 30}`} fill="none" stroke="#5eead4" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
      ))}
    </svg>
  );

  return (
    <div className="fixed inset-0 z-[200] flex flex-col bg-black !text-white" role="dialog" style={{ color: "#fff", colorScheme: "dark" }} aria-modal="true" aria-label="Scan a letter">
      <div className="flex items-center justify-between px-4 pt-[max(env(safe-area-inset-top),12px)] pb-2">
        <p className="text-sm font-bold !text-white">{`Page ${count + 1}`}{count > 0 ? ` · ${count} kept` : ""}</p>
        <button type="button" onClick={finish} className="inline-flex min-h-10 items-center gap-1 rounded-xl border border-white/30 px-3 text-sm font-semibold !text-white"><X className="h-4 w-4" aria-hidden="true" />{count > 0 ? "Done" : "Cancel"}</button>
      </div>

      <div ref={boxRef} className="relative min-h-0 flex-1 overflow-hidden bg-black">
        {!problem && <video ref={videoRef} playsInline muted autoPlay className="absolute inset-0 h-full w-full object-cover" />}
        {ready && !shot && mask}
        {ready && !shot && frame && <p className="pointer-events-none absolute inset-x-3 rounded-lg bg-black/60 px-3 py-1.5 text-center text-sm font-semibold !text-white" style={{ top: 8 }}>{GUIDE_TEXT}</p>}
        {shot && <img src={shot.url} alt="The page you just took" className="absolute inset-0 h-full w-full bg-black object-contain" />}
        {problem && (
          <div className="absolute inset-0 grid place-items-center p-6 text-center">
            <div className="max-w-sm space-y-3">
              <p className="text-sm !text-white">{problem}</p>
              {!shot && <button type="button" onClick={() => fallbackInput.current?.click()} className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-teal-500 px-4 text-sm font-bold !text-slate-950"><Camera className="h-4 w-4" aria-hidden="true" />Use the phone's own camera</button>}
            </div>
          </div>
        )}
        <input ref={fallbackInput} type="file" accept="image/*" capture="environment" className="hidden" onChange={fromFile} />
      </div>

      <div className="px-4 pt-3 pb-[max(env(safe-area-inset-bottom),16px)]">
        {shot ? (
          <div className="space-y-2">
            {advice && <p className="rounded-lg bg-amber-400/20 px-3 py-2 text-sm !text-amber-100" role="status">{advice}</p>}
            <p className="text-center text-xs !text-white/70">Can you read every line? If not, retake it.</p>
            <div className="flex gap-3">
              <button type="button" onClick={retake} className="min-h-12 flex-1 rounded-xl border border-white/30 text-sm font-bold !text-white">Retake</button>
              <button type="button" onClick={keep} className="inline-flex min-h-12 flex-1 items-center justify-center gap-2 rounded-xl bg-teal-400 text-sm font-black !text-slate-950"><Check className="h-4 w-4" aria-hidden="true" />Use this page</button>
            </div>
          </div>
        ) : (
          <div className="flex items-center justify-between">
            <button type="button" onClick={() => setLandscape((v) => !v)} disabled={!ready} className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-white/30 px-3 text-xs font-semibold !text-white disabled:opacity-40" aria-pressed={landscape}><RotateCw className="h-4 w-4" aria-hidden="true" />{landscape ? "Wide letter" : "Tall letter"}</button>
            <button type="button" onClick={capture} disabled={!ready || busy} aria-label="Take the photo" className="grid h-[72px] w-[72px] place-items-center rounded-full border-4 border-white bg-white/20 disabled:opacity-40"><span className="h-[52px] w-[52px] rounded-full bg-white" /></button>
            <span className="w-[92px]" aria-hidden="true" />
          </div>
        )}
      </div>
    </div>
  );
}
