import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { AlertTriangle, ArrowLeft, CheckCircle2, Plus, Trash2 } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import MobileAccountLogin from "@/mobile/auth/MobileAccountLogin";
import { openStatement, saveStatementDraft, sendSignedStatement, statementError } from "@/modules/governance/statementClient";
import { isDemoToken } from "@/modules/governance/statementDemo";
import ProofreadButton from "@/modules/governance/components/ProofreadButton";
import {
  CHECKLIST, CONTACT_TYPES, GUIDANCE, MAX_CONTACTS, ROLES, STEPS, allProblems, contactFieldsFor, emptyContact, emptyStatement, needsRegistration, stepFor, signatureProblem, stepProblems, typedNameProblem, ukDate,
} from "@/modules/governance/statementModel";

// The page a clinician opens from the link: write the statement one part at a time (no sign-in; it saves as you go and you can come back to the same link), then sign and send it in Primovex, signed in.
// Best on a phone, drawing the signature with a finger; on a computer the same pad works with a mouse; and if nothing can be drawn, the printed name is typed and Primovex records it with the date and the
// account, and adds it to the audit log. The patient is only ever shown by EMIS number, or initials and date of birth.

const INPUT = "mt-2 w-full rounded-2xl border border-[var(--medtrak-border)] bg-[var(--medtrak-panel)] px-4 py-3 text-base text-[var(--medtrak-text)] outline-none focus:border-[var(--medtrak-accent)]";
const LABEL = "block text-sm font-bold text-[var(--medtrak-text)]";
const PRIMARY = "min-h-12 w-full rounded-2xl bg-[var(--medtrak-accent)] px-4 text-base font-bold text-white disabled:opacity-40";
const SECONDARY = "min-h-12 w-full rounded-2xl border border-[var(--medtrak-border)] px-4 text-base font-semibold text-[var(--medtrak-text)] disabled:opacity-40";
const AUTOSAVE_MS = 20000;

function Frame({ children, title, step, total, onBack }) {
  const { token } = useParams();
  const navigate = useNavigate();
  // someone already using Primovex (they opened it from a notification, or are practising) needs a way back: the desktop app has no address bar
  const inApp = Boolean(useAuth().user) || isDemoToken(token);
  return (
    <div className="min-h-[100dvh] bg-[var(--medtrak-bg)] px-4 py-5 text-[var(--medtrak-text)]">
      <div className="mx-auto max-w-2xl">
        {inApp && <button type="button" onClick={() => navigate("/")} className="mb-3 text-sm font-bold text-[var(--medtrak-accent)] underline">Close and go back to Primovex</button>}
        {isDemoToken(token) && <p className="mb-3 rounded-2xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm font-bold text-amber-900" role="note">Practice only. This is a training statement. Nothing is sent and nothing is kept in the practice's records.</p>}
        <p className="text-xs font-bold uppercase tracking-[.14em] text-[var(--medtrak-accent)]">Statement for a concern · Private and confidential</p>
        <div className="mt-2 flex items-start gap-2">
          {onBack && <button type="button" onClick={onBack} aria-label="Back" className="mt-0.5 grid h-10 w-10 shrink-0 place-items-center rounded-full border border-[var(--medtrak-border)]"><ArrowLeft className="h-5 w-5" /></button>}
          <h1 className="text-2xl font-black">{title}</h1>
        </div>
        {total > 0 && (
          <div className="mt-3" aria-label={`Part ${step} of ${total}`}>
            <div className="flex gap-1">{Array.from({ length: total }).map((_, i) => <span key={i} className={`h-1.5 flex-1 rounded-full ${i < step ? "bg-[var(--medtrak-accent)]" : "bg-[color:color-mix(in_srgb,var(--medtrak-text)_15%,transparent)]"}`} />)}</div>
            <p className="mt-1 text-xs text-[var(--medtrak-muted)]">Part {step} of {total}</p>
          </div>
        )}
        <div className="mt-4 pb-10">{children}</div>
      </div>
    </div>
  );
}

const Problems = ({ list }) => (list.length ? <ul className="mt-3 space-y-1 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-sm text-rose-700" role="alert">{list.map((p) => <li key={p}>{p}</li>)}</ul> : null);

// the signature, drawn with a finger or a pen; kept as a small PNG picture
function SignaturePad({ onChange }) {
  const canvas = useRef(null);
  const drawing = useRef(false);
  const [inked, setInked] = useState(false);
  const point = (event) => { const r = canvas.current.getBoundingClientRect(); return [(event.clientX - r.left) * (canvas.current.width / r.width), (event.clientY - r.top) * (canvas.current.height / r.height)]; };
  const start = (event) => { event.preventDefault(); canvas.current.setPointerCapture?.(event.pointerId); drawing.current = true; const c = canvas.current.getContext("2d"); const [x, y] = point(event); c.beginPath(); c.moveTo(x, y); };
  const move = (event) => {
    if (!drawing.current) return;
    event.preventDefault();
    const c = canvas.current.getContext("2d");
    const [x, y] = point(event);
    c.lineWidth = 3; c.lineCap = "round"; c.lineJoin = "round"; c.strokeStyle = "#111";
    c.lineTo(x, y); c.stroke();
    if (!inked) setInked(true);
  };
  const end = () => { if (!drawing.current) return; drawing.current = false; onChange(canvas.current.toDataURL("image/png")); };
  const clear = () => { canvas.current.getContext("2d").clearRect(0, 0, canvas.current.width, canvas.current.height); setInked(false); onChange(""); };
  return (
    <div>
      <canvas ref={canvas} width={560} height={220} aria-label="Draw your signature here" onPointerDown={start} onPointerMove={move} onPointerUp={end} onPointerCancel={end} onPointerLeave={end}
        className="mt-2 w-full touch-none rounded-2xl border-2 border-dashed border-[var(--medtrak-border)] bg-white" style={{ aspectRatio: "560 / 220" }} />
      <div className="mt-2 flex items-center justify-between text-xs text-[var(--medtrak-muted)]"><span>{inked ? "Drawn" : "Draw your signature with your finger"}</span><button type="button" onClick={clear} className="font-bold underline">Clear</button></div>
    </div>
  );
}

export default function StatementPage({ onPhone = false }) {
  const { token } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const auth = useAuth();
  // a practice link (training and demo mode) works on this device only, so it needs no real sign-in
  const training = isDemoToken(token);
  const user = auth.user || (training ? { uid: "training", displayName: "You (training)" } : null);
  const authLoading = auth.loading && !training;
  const [view, setView] = useState(null);
  const [error, setError] = useState("");
  const [content, setContent] = useState(null);
  const [index, setIndex] = useState(0);
  const [problems, setProblems] = useState([]);
  const [saveNote, setSaveNote] = useState("");
  const [signature, setSignature] = useState("");
  const [method, setMethod] = useState("drawn");
  const [typedName, setTypedName] = useState("");
  const [busy, setBusy] = useState(false);
  const [namesFound, setNamesFound] = useState(null);
  const [sent, setSent] = useState(false);
  const [showLogin, setShowLogin] = useState(false);
  const dirty = useRef(false);
  const latest = useRef(null);
  latest.current = content;

  useEffect(() => {
    let live = true;
    openStatement(token)
      .then((v) => { if (!live) return; setView(v); setContent(v.content ? { ...emptyStatement(v.concerns.length), ...v.content } : emptyStatement(v.concerns.length)); if (v.submitted) setSent(true); })
      .catch((e) => live && setError(statementError(e)));
    return () => { live = false; };
  }, [token]);

  const save = useCallback(async () => {
    if (!dirty.current || !latest.current) return;
    dirty.current = false;
    try { await saveStatementDraft(token, latest.current); setSaveNote("Saved"); } catch (e) { dirty.current = true; setSaveNote(statementError(e)); }
  }, [token]);
  useEffect(() => { const t = setInterval(save, AUTOSAVE_MS); return () => clearInterval(t); }, [save]);
  // leaving the page keeps what was typed since the last save
  useEffect(() => () => { save(); }, [save]);

  const change = (updater) => { dirty.current = true; setSaveNote(""); setProblems([]); setContent((c) => updater(c)); };
  const setDetails = (patch) => change((c) => ({ ...c, details: { ...c.details, ...patch } }));
  const setText = (field, value) => change((c) => ({ ...c, text: { ...c.text, [field]: value } }));
  const setContact = (i, patch) => change((c) => ({ ...c, contacts: c.contacts.map((x, n) => (n === i ? { ...x, ...patch } : x)) }));
  const setSign = (patch) => change((c) => ({ ...c, sign: { ...c.sign, ...patch } }));

  if (error) {
    return <Frame title="This link can't be used"><p className="flex items-start gap-2 rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-amber-900"><AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />{error}</p></Frame>;
  }
  if (!view || !content) return <Frame title="Opening your statement…"><p className="text-sm text-[var(--medtrak-muted)]">One moment.</p></Frame>;
  if (sent) {
    return <Frame title="Thank you"><p className="flex items-start gap-2 rounded-2xl border border-emerald-500/40 bg-emerald-500/10 p-4 text-sm font-semibold text-emerald-800" role="status"><CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />Your signed statement for concern {view.reference} has gone to the concerns team. You do not need to do anything else.</p></Frame>;
  }

  // signing needs an account: the usual phone sign-in, then straight back here with everything as it was
  if (showLogin && !user) {
    return (
      <div>
        <div className="bg-[var(--medtrak-bg)] px-4 pt-4"><button type="button" onClick={() => setShowLogin(false)} className="text-sm font-bold text-[var(--medtrak-accent)] underline">Back to my statement</button></div>
        <MobileAccountLogin />
      </div>
    );
  }

  const opts = { concerns: view.concerns };
  const role = content.details.role;
  const step = stepFor(STEPS[index], role);
  const parts = STEPS.length - 1;
  const go = async (to) => { await save(); setProblems([]); setIndex(Math.max(0, Math.min(STEPS.length - 1, to))); };
  const next = async () => {
    const found = step.kind === "start" ? [] : stepProblems(step.id, content, opts);
    // a part that has to be finished is checked at the end; moving on is allowed so it can be written in any order
    if (step.kind === "details" && found.length) { setProblems(found); return; }
    await go(index + 1);
  };

  async function send(confirmedNoNames = false) {
    const missing = allProblems(content, opts);
    if (missing.length) { setProblems([`${missing[0].title}: ${missing[0].problems[0]}`]); return; }
    const sigProblem = method === "drawn" ? signatureProblem(signature) : typedNameProblem(typedName);
    if (sigProblem) { setProblems([sigProblem]); return; }
    setBusy(true); setProblems([]);
    try {
      await sendSignedStatement(token, content, method === "drawn" ? { method, signature } : { method, typedName }, confirmedNoNames, auth.profile?.displayName || auth.user?.displayName || "");
      setSent(true);
    } catch (e) {
      if (e?.message === "NAMES_CHECK" || e?.details?.found) setNamesFound(e.details?.found || []);
      else setProblems([statementError(e)]);
    } finally { setBusy(false); }
  }

  const nav = (label = "Next") => (
    <div className="mt-6 grid gap-3">
      <button type="button" onClick={next} className={PRIMARY}>{label}</button>
      <p className="text-center text-xs text-[var(--medtrak-muted)]" role="status">{saveNote || "Your answers save as you go. You can leave and come back to this link."}</p>
    </div>
  );
  const helper = (value, onChange) => view.aiHelp && <ProofreadButton token={token} value={value} onUse={onChange} training={training} />;
  const textArea = (value, onChange, rows = 8, label = "") => (
    <>
      <label className={LABEL}>{label}<textarea rows={rows} value={value} onChange={(e) => onChange(e.target.value)} maxLength={8000} spellCheck lang="en-GB" className={INPUT} /></label>
      {helper(value, onChange)}
    </>
  );
  const helpBox = (s) => (
    <>
      {s.help && <p className="text-sm text-[var(--medtrak-muted)]">{s.help}</p>}
      {s.example && <details className="mt-2 text-sm"><summary className="cursor-pointer font-semibold">See an example</summary><p className="mt-1 rounded-xl border border-[var(--medtrak-border)] p-3 text-[var(--medtrak-muted)]">{s.example}</p></details>}
    </>
  );

  return (
    <Frame title={step.title} step={step.kind === "start" ? 0 : index} total={step.kind === "start" ? 0 : parts} onBack={index > 0 ? () => go(index - 1) : null}>
      {step.kind === "start" && (
        <>
          <div className="rounded-2xl border border-[var(--medtrak-border)] p-4 text-sm">
            <p><b>Concern:</b> {view.reference}</p>
            <p className="mt-1"><b>Patient:</b> {view.patient}</p>
            {view.dueOn && <p className="mt-1"><b>Please send it by:</b> {ukDate(view.dueOn)}</p>}
          </div>
          <p className="mt-4 text-sm">The practice has asked you for a statement to help its investigation of this concern. You will write it one part at a time. It saves as you go, so you can stop and come back to this link. When it is finished you sign and send it in Primovex on your phone.</p>
          <p className={`${LABEL} mt-4`}>The practice asks you to respond to:</p>
          <ol className="mt-1 list-decimal space-y-1 pl-5 text-sm">{view.concerns.map((c) => <li key={c}>{c}</li>)}</ol>
          <p className={`${LABEL} mt-4`}>How to write it</p>
          <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-[var(--medtrak-muted)]">{GUIDANCE.map((g) => <li key={g}>{g}</li>)}</ul>
          <p className="mt-4 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-900">This page shows a patient's details. Do not forward the link. Only use it on a device you trust.</p>
          {nav("Start")}
        </>
      )}

      {step.kind === "details" && (
        <>
          <label className={LABEL}>Your full name<input value={content.details.name} onChange={(e) => setDetails({ name: e.target.value })} maxLength={120} className={INPUT} autoComplete="name" /></label>
          <label className={`${LABEL} mt-4`}>Your role
            <select value={content.details.role} onChange={(e) => setDetails({ role: e.target.value })} className={INPUT}><option value="">Choose…</option>{ROLES.map((r) => <option key={r} value={r}>{r}</option>)}</select>
          </label>
          {content.details.role === "Other" && <label className={`${LABEL} mt-4`}>What is your role?<input value={content.details.roleOther} onChange={(e) => setDetails({ roleOther: e.target.value })} maxLength={120} className={INPUT} /></label>}
          <label className={`${LABEL} mt-4`}>Professional registration number (GMC, NMC, HCPC or similar){needsRegistration(role) ? "" : " (leave empty if you do not have one)"}<input value={content.details.registration} onChange={(e) => setDetails({ registration: e.target.value })} maxLength={30} className={INPUT} /></label>
          <p className={`${LABEL} mt-4`}>Date(s) you were involved with this patient</p>
          <p className="text-xs text-[var(--medtrak-muted)]">Add every date you were involved in relation to the concern.</p>
          <ul className="mt-2 space-y-2">{content.details.dates.map((d) => <li key={d} className="flex items-center justify-between rounded-xl border border-[var(--medtrak-border)] px-3 py-2 text-sm"><span>{ukDate(d)}</span><button type="button" aria-label={`Remove ${ukDate(d)}`} onClick={() => setDetails({ dates: content.details.dates.filter((x) => x !== d) })}><Trash2 className="h-4 w-4" /></button></li>)}</ul>
          <label className={`${LABEL} mt-2`}>Add a date<input type="date" value="" onChange={(e) => e.target.value && setDetails({ dates: [...new Set([...content.details.dates, e.target.value])].sort() })} className={INPUT} /></label>
          <Problems list={problems} />
          {nav()}
        </>
      )}

      {step.kind === "text" && (
        <>
          {helpBox(step)}
          <div className="mt-3">{textArea(content.text[step.field], (v) => setText(step.field, v), 10, step.required ? "" : "(optional)")}</div>
          <Problems list={problems} />
          {nav()}
        </>
      )}

      {step.kind === "contacts" && (
        <>
          <p className="text-sm text-[var(--medtrak-muted)]">Complete one block for each contact with the patient, in date order.</p>
          {content.contacts.map((contact, i) => (
            <div key={i} className="mt-4 rounded-2xl border border-[var(--medtrak-border)] p-4">
              <div className="flex items-center justify-between"><p className="font-black">Contact {i + 1}</p>{content.contacts.length > 1 && <button type="button" aria-label={`Remove contact ${i + 1}`} onClick={() => change((c) => ({ ...c, contacts: c.contacts.filter((_, n) => n !== i) }))}><Trash2 className="h-4 w-4" /></button>}</div>
              {contactFieldsFor(role).map((f) => (
                <div key={f.key}>
                <label className={`${LABEL} mt-3`}>{f.label}{f.required ? "" : " (optional)"}
                  {f.kind === "pick" ? <select value={contact[f.key]} onChange={(e) => setContact(i, { [f.key]: e.target.value })} className={INPUT}><option value="">Choose…</option>{CONTACT_TYPES.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}</select>
                    : f.kind === "date" ? <input type="date" value={contact[f.key]} onChange={(e) => setContact(i, { [f.key]: e.target.value })} className={INPUT} />
                    : f.kind === "time" ? <input type="time" value={contact[f.key]} onChange={(e) => setContact(i, { [f.key]: e.target.value })} className={INPUT} />
                    : <textarea rows={f.key === "history" ? 6 : 3} value={contact[f.key]} onChange={(e) => setContact(i, { [f.key]: e.target.value })} maxLength={8000} spellCheck lang="en-GB" className={INPUT} />}
                </label>
                {f.kind === "text" && helper(contact[f.key], (v) => setContact(i, { [f.key]: v }))}
                </div>
              ))}
            </div>
          ))}
          {content.contacts.length < MAX_CONTACTS && <button type="button" onClick={() => change((c) => ({ ...c, contacts: [...c.contacts, emptyContact()] }))} className={`${SECONDARY} mt-4`}><Plus className="mr-1 inline h-4 w-4" />Add another contact</button>}
          {nav()}
        </>
      )}

      {step.kind === "responses" && (
        <>
          <p className="text-sm text-[var(--medtrak-muted)]">Respond to each concern in turn. If your recollection differs from the family&rsquo;s, say so respectfully and explain what you recall or what your usual practice is. Do not suggest that the family are mistaken or dishonest.</p>
          {view.concerns.map((text, i) => (
            <div key={text} className="mt-4">
              <p className="rounded-xl bg-[color:color-mix(in_srgb,var(--medtrak-text)_6%,transparent)] p-3 text-sm"><b>Concern {i + 1}:</b> {text}</p>
              {textArea(content.responses[i] || "", (v) => change((c) => ({ ...c, responses: c.responses.map((r, n) => (n === i ? v : r)) })), 7, "Your response")}
            </div>
          ))}
          {nav()}
        </>
      )}

      {step.kind === "sign" && (() => {
        const missing = allProblems({ ...content, sign: { ...content.sign, agreed: true, checks: CHECKLIST.map((_, i) => i) } }, opts);
        return (
          <>
            {missing.length > 0 && (
              <div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-amber-900">
                <p className="font-bold">Still to do before you can send it</p>
                <ul className="mt-1 space-y-1">{missing.map((m) => <li key={m.step}><button type="button" onClick={() => go(STEPS.findIndex((s) => s.id === m.step))} className="text-left underline">{m.title}</button>: {m.problems[0]}</li>)}</ul>
              </div>
            )}
            <p className={`${LABEL} mt-4`}>Before you send it, check:</p>
            <ul className="mt-2 space-y-2">{CHECKLIST.map((text, i) => (
              <li key={text}><label className="flex items-start gap-3 text-sm"><input type="checkbox" className="mt-1 h-5 w-5" checked={content.sign.checks.includes(i)} onChange={(e) => setSign({ checks: e.target.checked ? [...content.sign.checks, i] : content.sign.checks.filter((n) => n !== i) })} />{text}</label></li>
            ))}</ul>
            <div className="mt-4 rounded-2xl border border-[var(--medtrak-border)] p-4">
              <p className="font-black">Statement of truth</p>
              <label className="mt-2 flex items-start gap-3 text-sm"><input type="checkbox" className="mt-1 h-5 w-5" checked={content.sign.agreed} onChange={(e) => setSign({ agreed: e.target.checked })} />I believe that the facts stated in this statement are true.</label>
            </div>
            {!user && !authLoading && (
              <div className="mt-4 rounded-2xl border border-[var(--medtrak-border)] p-4 text-sm">
                <p className="font-black">Sign in to Primovex to sign</p>
                <p className="mt-1 text-[var(--medtrak-muted)]">Signing proves it is you. Sign in with your Primovex account. If you do not have one, ask the practice. Your statement is saved and will be here when you come back.</p>
                <button type="button" onClick={async () => { await save(); if (onPhone) setShowLogin(true); else navigate("/login", { state: { from: location.pathname } }); }} className={`${PRIMARY} mt-3`}>Sign in to Primovex</button>
              </div>
            )}
            {user && (
              <div className="mt-4">
                <p className={LABEL}>How do you want to sign?</p>
                <div className="mt-2 grid gap-2" role="radiogroup" aria-label="How to sign">
                  {[["drawn", "Draw my signature", onPhone ? "With your finger, on this phone" : "With your mouse, or on a phone with your finger"], ["typed", "Type my name instead", "If you cannot draw one. Your name and today's date are recorded in Primovex, with your account, and added to the audit log"]].map(([key, label, note]) => (
                    <button key={key} type="button" role="radio" aria-checked={method === key} onClick={() => { setMethod(key); setProblems([]); }} className={`rounded-2xl border px-4 py-3 text-left ${method === key ? "border-[var(--medtrak-accent)] bg-[var(--medtrak-accent)] text-white" : "border-[var(--medtrak-border)] bg-[var(--medtrak-panel)]"}`}>
                      <span className="block text-sm font-bold">{label}</span><span className={`mt-0.5 block text-xs ${method === key ? "text-white/85" : "text-[var(--medtrak-muted)]"}`}>{note}</span>
                    </button>
                  ))}
                </div>
                {method === "drawn" ? (
                  <div className="mt-4">
                    <p className={LABEL}>Your signature</p>
                    <SignaturePad onChange={(v) => { setProblems([]); setSignature(v); }} />
                  </div>
                ) : (
                  <div className="mt-4">
                    <label className={LABEL}>Your full name, printed<input value={typedName} onChange={(e) => { setProblems([]); setTypedName(e.target.value); }} maxLength={80} autoComplete="name" className={INPUT} /></label>
                    <p className="mt-2 text-sm text-[var(--medtrak-muted)]">Date: {ukDate(new Date().toISOString().slice(0, 10))}. This is recorded with your Primovex account and added to the audit log.</p>
                  </div>
                )}
                <Problems list={problems} />
                {namesFound && (
                  <div className="mt-3 rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-amber-900">
                    <p className="font-bold">This looks as if it may contain a name or personal detail{namesFound.length ? `: ${namesFound.map((n) => `\u201c${n}\u201d`).join(", ")}` : ""}.</p>
                    <p className="mt-1">Go back and take it out, or, if you have checked and it is fine (a clinician or a drug name, say), send it as it is.</p>
                    <button type="button" disabled={busy} onClick={() => { setNamesFound(null); send(true); }} className={`${SECONDARY} mt-3`}>I have checked: send it</button>
                  </div>
                )}
                <button type="button" disabled={busy} onClick={() => send(false)} className={`${PRIMARY} mt-4`}>{busy ? "Sending…" : method === "drawn" ? "Sign and send" : "Sign with my name and send"}</button>
              </div>
            )}
            <p className="mt-3 text-center text-xs text-[var(--medtrak-muted)]" role="status">{saveNote}</p>
          </>
        );
      })()}
    </Frame>
  );
}
