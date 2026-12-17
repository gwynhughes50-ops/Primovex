import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { collection, limit, onSnapshot, orderBy, query, where } from "firebase/firestore";
import { FolderOpen, Folder, FolderPlus, Trash2, X } from "lucide-react";

import PageHeader from "@/components/common/PageHeader";
import SectionCard from "@/components/common/SectionCard";
import StatusBadge from "@/components/common/StatusBadge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { identityLabel, identityProblems } from "@/modules/governance/patientIdentity";
import { DEFAULT_SORT, SORT_KEYS, completionProblem, duplicateWords, findLikelyDuplicates, isAwaitingResponse, isAwaitingSend, isDone, localDay, sortSars } from "@/modules/governance/sarRegister";
import SarAwaitingPanel from "@/modules/governance/components/SarAwaitingPanel";
import { clockStopped, sarDue } from "@/modules/governance/sarClock";
import { db } from "@/lib/firebase";
import { listStaffDirectory } from "@/services/staffDirectoryService";
import { useAuth } from "@/contexts/AuthContext";
import SarBell from "@/components/governance/SarBell";
import { useSarsToChase } from "@/modules/governance/useSarsToChase";
import { Icons } from "@/config/medtrakIcons";
import {
  SAR_CHECKLIST,
  SAR_COLLECTION,
  SAR_REQUEST_TYPES,
  SAR_STATUSES,
  addSarNote,
  calculateDueDate,
  createSar,
  createSarReference,
  createSarYearFolder,
  deleteSar,
  deleteSarYearFolder,
  daysUntilDate,
  formatDateInput,
  getRequestTypeLabel,
  getSarActivity,
  getSarDeadlineTone,
  getSarStatusBadge,
  getStatusLabel,
  sarStatusLabel,
  getRequestedByDisplay,
  isValidSarYear,
  normaliseRequestedBy,
  requestedBySearchText,
  SAR_REQUESTED_BY_OPTIONS,
  subscribeSarYearFolders,
  toDate,
  updateSarChecklist,
  updateSarDetails,
  updateSarStatus,
} from "@/modules/governance/services/sarService";

const receivedViaOptions = ["email", "letter", "in_person", "telephone", "solicitor", "other"];
const deliveryOptions = ["email", "collection", "other"];
const statusFilters = ["all", "open", "awaiting_response", "due_week", "overdue", "completed"];

function friendly(value) {
  return String(value || "")
    .replaceAll("_", " ")
    .replace(/\b\w/g, (m) => m.toUpperCase());
}

function actorFromUser(user, displayName) {
  return {
    uid: user?.uid || null,
    displayName: displayName || user?.email || "Unknown",
    email: user?.email || null,
  };
}

function formatDisplayDate(value) {
  const d = toDate(value);
  return d ? d.toLocaleDateString() : "—";
}

// `year` is the folder the person is looking at: a SAR added from inside
// another year's folder starts on 1 January of that year (change it as needed)
// rather than silently landing in this year's folder.
function getInitialForm(year) {
  const today = new Date();
  const received = year && year !== today.getFullYear() ? new Date(Date.UTC(year, 0, 1)) : today;
  return {
    reference: createSarReference(today),
    emisNumber: "",
    patientInitials: "",
    dateOfBirth: "",
    receivedDate: formatDateInput(received),
    dueDate: formatDateInput(calculateDueDate(received)),
    completedDate: "",
    requestedBy: "patient",
    requestedByOther: "",
    receivedVia: "email",
    solicitorReference: "",
    requestType: "summary",
    requestOptions: [],
    informationRequired: "",
    consentToEmail: false,
    urgent: false,
    deliveryMethod: "email",
    emailAddress: "",
    assignedToUid: "",
    assignedToName: "Unassigned",
    managerUid: "",
    managerName: "",
    notes: "",
  };
}

function getFormFromSar(sar) {
  return {
    ...getInitialForm(),
    reference: sar.reference || "",
    emisNumber: sar.emisNumber || "",
    patientInitials: sar.patientInitials || "",
    dateOfBirth: sar.dateOfBirth || "",
    receivedDate: formatDateInput(toDate(sar.receivedDate)),
    dueDate: formatDateInput(toDate(sar.dueDate)),
    completedDate: localDay(sar.completedAt),
    ...normaliseRequestedBy(sar),
    receivedVia: sar.receivedVia || "email",
    solicitorReference: sar.solicitorReference || "",
    requestType: sar.requestType || "summary",
    requestOptions: sar.requestOptions || [],
    informationRequired: sar.informationRequired || "",
    consentToEmail: !!sar.consentToEmail,
    urgent: !!sar.urgent,
    deliveryMethod: sar.deliveryMethod || "email",
    emailAddress: sar.emailAddress || "",
    assignedToUid: sar.assignedToUid || "",
    assignedToName: sar.assignedToName || "Unassigned",
    managerUid: sar.managerUid || "",
    managerName: sar.managerName || "",
    notes: sar.notes || "",
  };
}

// The "folder" a SAR lives in: the year it was received (falling back to when
// it was entered, for the odd record with no received date).
function sarYear(sar) {
  const d = toDate(sar.receivedDate) || toDate(sar.createdAt);
  return d ? d.getFullYear() : null;
}

function countMetrics(rows) {
  const now = new Date();
  const openRows = rows.filter((r) => !isDone(r));
  const completed = rows.filter((r) => isDone(r) && r.status !== SAR_STATUSES.archived);
  const overdue = openRows.filter((r) => (daysUntilDate(sarDue(r, now), now) ?? 999) < 0);
  const dueWeek = openRows.filter((r) => {
    const days = daysUntilDate(sarDue(r, now), now);
    return days !== null && days >= 0 && days <= 7;
  });
  const urgent = openRows.filter((r) => !!r.urgent);

  const completedThisMonth = completed.filter((r) => {
    const d = toDate(r.completedAt);
    if (!d) return false;
    const n = new Date();
    return d.getMonth() === n.getMonth() && d.getFullYear() === n.getFullYear();
  });

  return { open: openRows.length, overdue: overdue.length, dueWeek: dueWeek.length, urgent: urgent.length, awaiting: openRows.filter(isAwaitingResponse).length, completedThisMonth: completedThisMonth.length };
}

function SarMetric({ label, value, tone = "slate" }) {
  const tones = {
    emerald: "border-emerald-400/30 bg-emerald-500/10 text-emerald-100",
    amber: "border-amber-400/30 bg-amber-500/10 text-amber-100",
    rose: "border-rose-400/30 bg-rose-500/10 text-rose-100",
    sky: "border-sky-400/30 bg-sky-500/10 text-sky-100",
    slate: "border-slate-800 bg-slate-900/70 text-slate-100",
  };
  return (
    <div className={`rounded-2xl border p-4 ${tones[tone] || tones.slate}`}>
      <p className="text-xs font-semibold uppercase tracking-wide opacity-80">{label}</p>
      <p className="mt-1 text-3xl font-black">{value}</p>
    </div>
  );
}

// `embedded`: the form is shown inside the SAR's own page (open a SAR and it is all there to read and change in one place) instead of in a window of its own.
export function SarFormPanel({ open, onClose, users, usersError = "", onRetryUsers, actor, onSaved, sar, defaultYear = null, rows = [], embedded = false }) {
  const isEdit = !!sar;
  const [form, setForm] = useState(() => (sar ? getFormFromSar(sar) : getInitialForm())); // an existing SAR's own values from the first paint
  const [busy, setBusy] = useState(false);
  const [differentRequest, setDifferentRequest] = useState(false); // ticked when the person says a matching request today really is a different one
  const [savedNote, setSavedNote] = useState("");
  const resync = useRef(false); // after a save in the SAR's own page, take the values back from the saved record so "unsaved changes" is honest
  // another SAR for the same EMIS number entered today, or received the same day: probably the same request entered twice (only asked for a new SAR)
  const duplicates = useMemo(() => (open && !isEdit ? findLikelyDuplicates(rows, { emisNumber: form.emisNumber, receivedDate: form.receivedDate }) : []), [open, isEdit, rows, form.emisNumber, form.receivedDate]);

  // Keyed on the SAR's id, not the object: live snapshots hand back a new
  // object whenever anything on the register changes, which must not wipe
  // what someone is halfway through typing.
  useEffect(() => {
    if (open) { setForm(isEdit ? getFormFromSar(sar) : getInitialForm(defaultYear)); setDifferentRequest(false); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, sar?.id]);

  // In the SAR's own page the status buttons (and the completion date they set) live beside the form: keep the form's completion date in step with the record, so reopening a SAR there cannot
  // quietly complete it again the next time the form is saved. And after a save, show the record as it was saved.
  const recordCompleted = isEdit ? localDay(sar.completedAt) : "";
  useEffect(() => {
    if (!embedded || !isEdit) return;
    setForm((current) => (current.completedDate === recordCompleted ? current : { ...current, completedDate: recordCompleted }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recordCompleted, sar?.status]);
  useEffect(() => {
    if (embedded && isEdit && resync.current) { resync.current = false; setForm(getFormFromSar(sar)); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sar]);
  const dirty = embedded && isEdit && JSON.stringify(form) !== JSON.stringify(getFormFromSar(sar));

  if (!open) return null;

  const selectedType = SAR_REQUEST_TYPES.find((type) => type.key === form.requestType) || SAR_REQUEST_TYPES[0];

  const update = (patch) => setForm((current) => ({ ...current, ...patch }));

  const toggleOption = (option) => {
    setForm((current) => {
      const currentOptions = current.requestOptions || [];
      const next = currentOptions.includes(option)
        ? currentOptions.filter((item) => item !== option)
        : [...currentOptions, option];
      return { ...current, requestOptions: next };
    });
  };

  const chooseAssignedUser = (uid) => {
    const selected = users.find((u) => u.id === uid);
    update({ assignedToUid: uid, assignedToName: selected?.label || "Unassigned" });
  };

  const chooseManager = (uid) => {
    const selected = users.find((u) => u.id === uid);
    update({ managerUid: uid, managerName: selected?.label || "" });
  };

  // Changing the received date moves the due date with it — unless this is an
  // edit and the due date has been set by hand (e.g. an agreed extension), in
  // which case it's left alone.
  const changeReceivedDate = (value) => {
    const received = value ? new Date(value) : new Date();
    const currentDefaultDue = formatDateInput(calculateDueDate(form.receivedDate ? new Date(form.receivedDate) : new Date()));
    if (isEdit && form.dueDate !== currentDefaultDue) {
      update({ receivedDate: value });
      return;
    }
    update({ receivedDate: value, dueDate: formatDateInput(calculateDueDate(received)) });
  };

  const submit = async () => {
    // initials and date of birth are asked for on every new SAR; an older SAR that never had them can still be edited without
    const problems = identityProblems(form, { emisRequired: true, needed: !isEdit || Boolean(sar.patientInitials || sar.dateOfBirth) });
    if (problems.length) {
      alert(`${problems[0]} The patient's name is deliberately not stored.`);
      return;
    }

    if (form.requestedBy === "company" && !form.requestedByOther.trim()) {
      alert("Enter the company name.");
      return;
    }

    if (duplicates.length && !differentRequest) {
      alert("There is already a SAR for this EMIS number today. If this really is a different request, tick the box under the EMIS number; otherwise cancel.");
      return;
    }

    const dateProblem = completionProblem({ completedDate: form.completedDate, receivedDate: form.receivedDate, today: localDay(new Date()) });
    if (dateProblem) {
      alert(dateProblem);
      return;
    }

    try {
      setBusy(true);
      if (isEdit) await updateSarDetails(sar.id, form, actor, sar);
      else await createSar(form, actor);
      onSaved?.();
      if (embedded) { resync.current = true; setSavedNote("Saved."); window.setTimeout(() => setSavedNote(""), 4000); } else onClose?.();
    } catch (err) {
      console.error(err);
      alert(err?.message || `Failed to ${isEdit ? "save" : "create"} SAR`);
    } finally {
      setBusy(false);
    }
  };

  const inner = (
    <>
        {!embedded && <div className="mb-5 flex items-start justify-between gap-3">
          <div>
            <div className="inline-flex items-center gap-2 rounded-full border border-teal-400/30 bg-teal-400/10 px-3 py-1 text-xs font-semibold text-teal-200">
              <Icons.governance className="h-3.5 w-3.5" /> Governance
            </div>
            <h2 className="mt-3 text-2xl font-black text-white">{isEdit ? `Edit ${sar.reference}` : "New Subject Access Request"}</h2>
            <p className="mt-1 text-sm text-slate-400">Only operational information is stored. Patient name and DOB stay out of Primovex.</p>
          </div>
          <button type="button" onClick={onClose} className="rounded-full bg-slate-900 px-3 py-2 text-sm text-slate-200 hover:bg-slate-800">
            Close
          </button>
        </div>}

        <div className="grid gap-4 lg:grid-cols-2">
          <div className="space-y-3">
            <label className="block text-sm font-semibold text-slate-200">Reference</label>
            <Input value={form.reference} disabled title="Assigned automatically, for the audit trail." />
          </div>

          <div className="space-y-3">
            <label className="block text-sm font-semibold text-slate-200">EMIS Number</label>
            <Input value={form.emisNumber} onChange={(e) => { update({ emisNumber: e.target.value }); setDifferentRequest(false); }} placeholder="EMIS number" />
            {duplicates.length > 0 && (
              <div className="space-y-2 rounded-xl border border-amber-400/40 bg-amber-500/10 p-3 text-sm text-amber-100" role="alert">
                <p className="font-bold">This looks like a request that has already been entered.</p>
                {duplicates.map((match) => <p key={match.id}>{duplicateWords(match)}</p>)}
                <label className="flex items-center gap-2 font-semibold"><input type="checkbox" checked={differentRequest} onChange={(e) => setDifferentRequest(e.target.checked)} /> This is a different request, add it anyway</label>
              </div>
            )}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-3">
              <label className="block text-sm font-semibold text-slate-200">Patient initials</label>
              <Input value={form.patientInitials} onChange={(e) => update({ patientInitials: e.target.value.toUpperCase() })} placeholder="e.g. AB" maxLength={8} autoComplete="off" />
            </div>
            <div className="space-y-3">
              <label className="block text-sm font-semibold text-slate-200">Date of birth</label>
              <Input type="date" value={form.dateOfBirth} onChange={(e) => update({ dateOfBirth: e.target.value })} max={new Date().toISOString().slice(0, 10)} />
            </div>
          </div>
          <p className="-mt-1 text-xs text-slate-500">Initials and date of birth, never the name. {isEdit && !sar.patientInitials && !sar.dateOfBirth ? "This SAR was logged before they were asked for; add them when you can." : ""}</p>

          <div className="space-y-3">
            <label className="block text-sm font-semibold text-slate-200">Date Received</label>
            <Input type="date" value={form.receivedDate} onChange={(e) => changeReceivedDate(e.target.value)} />
          </div>

          <div className="space-y-3">
            <label className="block text-sm font-semibold text-slate-200">Due Date</label>
            <Input type="date" value={form.dueDate} onChange={(e) => update({ dueDate: e.target.value })} />
          </div>

          <div className="space-y-3">
            <label className="block text-sm font-semibold text-slate-200">Date Completed</label>
            <Input type="date" value={form.completedDate} onChange={(e) => update({ completedDate: e.target.value })} min={form.receivedDate || undefined} max={localDay(new Date())} />
            <p className="text-xs text-slate-500">Leave blank until the response has gone. Filling it in marks the SAR as completed on that day.</p>
          </div>

          <div className="space-y-3">
            <label className="block text-sm font-semibold text-slate-200">Requested By</label>
            <select value={form.requestedBy} onChange={(e) => update({ requestedBy: e.target.value })} className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-3 text-white">
              {SAR_REQUESTED_BY_OPTIONS.map((option) => <option key={option} value={option}>{friendly(option)}</option>)}
            </select>
          </div>

          {form.requestedBy === "company" && (
            <div className="space-y-3 lg:col-span-2">
              <label className="block text-sm font-semibold text-slate-200">Company name</label>
              <Input
                value={form.requestedByOther}
                onChange={(e) => update({ requestedByOther: e.target.value })}
                maxLength={120}
                placeholder="e.g. Smith & Co Solicitors, Northern Insurance Ltd"
              />
              <p className="text-xs text-slate-500">Use the company or firm name only. Keep patient names out of Primovex.</p>
            </div>
          )}

          <div className="space-y-3">
            <label className="block text-sm font-semibold text-slate-200">Received Via</label>
            <select value={form.receivedVia} onChange={(e) => update({ receivedVia: e.target.value })} className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-3 text-white">
              {receivedViaOptions.map((option) => <option key={option} value={option}>{friendly(option)}</option>)}
            </select>
          </div>

          <div className="space-y-3">
            <label className="block text-sm font-semibold text-slate-200">Solicitor Reference</label>
            <Input value={form.solicitorReference} onChange={(e) => update({ solicitorReference: e.target.value })} placeholder="Their file/case reference, if requested via a solicitor" />
          </div>

          <div className="space-y-3 lg:col-span-2">
            <label className="block text-sm font-semibold text-slate-200">Information Requested</label>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {SAR_REQUEST_TYPES.map((type) => (
                <button
                  key={type.key}
                  type="button"
                  onClick={() => update({ requestType: type.key, requestOptions: [] })}
                  className={`rounded-xl border px-3 py-3 text-left text-sm font-semibold transition ${
                    form.requestType === type.key ? "border-teal-400 bg-teal-400/10 text-teal-100" : "border-slate-800 bg-slate-900 text-slate-300 hover:bg-slate-800"
                  }`}
                >
                  {type.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-3 lg:col-span-2">
            <label className="block text-sm font-semibold text-slate-200">Common options for {selectedType.label}</label>
            <div className="flex flex-wrap gap-2">
              {selectedType.options.map((option) => (
                <button
                  key={option}
                  type="button"
                  onClick={() => toggleOption(option)}
                  className={`rounded-full border px-3 py-2 text-sm font-semibold transition ${
                    form.requestOptions.includes(option) ? "border-teal-400 bg-teal-400/10 text-teal-100" : "border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800"
                  }`}
                >
                  {option}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-3 lg:col-span-2">
            <label className="block text-sm font-semibold text-slate-200">Additional Details</label>
            <textarea
              value={form.informationRequired}
              onChange={(e) => update({ informationRequired: e.target.value })}
              placeholder="Optional free-text detail, e.g. include ADHD referral and recent mental health letters."
              rows={3}
              className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-3 text-white placeholder:text-slate-500"
            />
          </div>

          <div className="space-y-3">
            <label className="block text-sm font-semibold text-slate-200">Assigned To</label>
            <select value={form.assignedToUid} onChange={(e) => chooseAssignedUser(e.target.value)} className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-3 text-white">
              <option value="">Unassigned</option>
              {/* Whoever is already chosen stays selectable even if they're no longer on the list (e.g. deactivated). */}
              {form.assignedToUid && !users.some((u) => u.id === form.assignedToUid) && <option value={form.assignedToUid}>{form.assignedToName || form.assignedToUid}</option>}
              {users.map((u) => <option key={u.id} value={u.id}>{u.label}</option>)}
            </select>
            {usersError && (
              <p role="alert" className="text-xs text-amber-300">
                {usersError} <button type="button" onClick={onRetryUsers} className="underline">Try again</button>
              </p>
            )}
          </div>

          <div className="space-y-3">
            <label className="block text-sm font-semibold text-slate-200">Manager for Escalation</label>
            <select value={form.managerUid} onChange={(e) => chooseManager(e.target.value)} className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-3 text-white">
              <option value="">None selected yet</option>
              {form.managerUid && !users.some((u) => u.id === form.managerUid) && <option value={form.managerUid}>{form.managerName || form.managerUid}</option>}
              {users.map((u) => <option key={u.id} value={u.id}>{u.label}</option>)}
            </select>
            {usersError && (
              <p role="alert" className="text-xs text-amber-300">
                {usersError} <button type="button" onClick={onRetryUsers} className="underline">Try again</button>
              </p>
            )}
          </div>

          <div className="space-y-3">
            <label className="block text-sm font-semibold text-slate-200">Delivery Method</label>
            <select value={form.deliveryMethod} onChange={(e) => update({ deliveryMethod: e.target.value })} className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-3 text-white">
              {deliveryOptions.map((option) => <option key={option} value={option}>{friendly(option)}</option>)}
            </select>
          </div>

          <div className="space-y-3">
            <label className="block text-sm font-semibold text-slate-200">Email Address</label>
            <Input value={form.emailAddress} onChange={(e) => update({ emailAddress: e.target.value })} placeholder="Only if consent to email is recorded" />
          </div>

          <label className="flex items-center gap-2 rounded-xl border border-slate-800 bg-slate-900 p-3 text-sm text-slate-200">
            <input type="checkbox" checked={form.consentToEmail} onChange={(e) => update({ consentToEmail: e.target.checked })} />
            Consent to email recorded
          </label>

          <label className="flex items-center gap-2 rounded-xl border border-slate-800 bg-slate-900 p-3 text-sm text-slate-200">
            <input type="checkbox" checked={form.urgent} onChange={(e) => update({ urgent: e.target.checked })} />
            Mark as urgent
          </label>

          <div className="space-y-3 lg:col-span-2">
            <label className="block text-sm font-semibold text-slate-200">Internal Notes</label>
            <textarea value={form.notes} onChange={(e) => update({ notes: e.target.value })} rows={3} className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-3 text-white" />
          </div>
        </div>

        {embedded ? (
          <div className="sticky bottom-0 z-10 mt-4 flex flex-wrap items-center gap-3 rounded-2xl border border-[var(--medtrak-border)] bg-[var(--medtrak-panel)] p-3 text-[var(--medtrak-text)] shadow-lg">
            <button type="button" onClick={submit} disabled={busy || !dirty} className="rounded-full bg-[var(--medtrak-accent)] px-5 py-2.5 text-sm font-bold text-white transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40">
              {busy ? "Saving..." : "Save changes"}
            </button>
            {dirty && <button type="button" onClick={() => setForm(getFormFromSar(sar))} disabled={busy} className="rounded-full border border-[var(--medtrak-border)] px-4 py-2.5 text-sm font-semibold hover:bg-[color:color-mix(in_srgb,var(--medtrak-accent)_10%,transparent)] disabled:opacity-40">Undo my changes</button>}
            <span className={`flex items-center gap-2 text-sm ${dirty ? "font-semibold" : "text-[var(--medtrak-muted)]"}`} role="status">{dirty && <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-amber-500" aria-hidden="true" />}{savedNote || (dirty ? "You have changes that are not saved yet." : "No changes to save: everything here is saved.")}</span>
          </div>
        ) : (
          <div className="sticky bottom-0 -mx-5 mt-5 flex flex-col gap-2 border-t border-slate-800 bg-slate-950/95 p-5 backdrop-blur sm:flex-row sm:justify-end">
            <Button type="button" variant="outline" className="rounded-full border-slate-700 bg-slate-900 text-slate-100 hover:bg-slate-800" onClick={onClose} disabled={busy}>Cancel</Button>
            <Button type="button" className="rounded-full bg-teal-400 px-5 font-bold text-slate-950 hover:bg-teal-300" onClick={submit} disabled={busy || (duplicates.length > 0 && !differentRequest)}>
              {busy ? (isEdit ? "Saving..." : "Creating...") : (isEdit ? "Save changes" : "Create SAR")}
            </Button>
          </div>
        )}
    </>
  );

  if (embedded) return <div>{inner}</div>;
  return (
    <div className="fixed inset-0 z-[90] flex items-end bg-black/60 p-0 sm:items-center sm:justify-center sm:p-4">
      <div className="max-h-[92vh] w-full overflow-y-auto rounded-t-3xl border border-slate-800 bg-slate-950 p-5 shadow-2xl sm:max-w-4xl sm:rounded-3xl">
        {inner}
      </div>
    </div>
  );
}

export function SarDetailPanel({ sar, actor, isTeam, canDelete, chase, onChased, onDelete, onClose, users = [], usersError = "", onRetryUsers }) {
  const [activity, setActivity] = useState([]);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [checklist, setChecklist] = useState(sar?.checklist || {});
  const [askOpen, setAskOpen] = useState(false); // the "what was the requester asked for" form of Awaiting response

  useEffect(() => {
    setChecklist(sar?.checklist || {});
    if (!sar?.id) return;
    getSarActivity(sar.id).then(setActivity).catch((err) => console.error(err));
  }, [sar]);

  if (!sar) return null;

  const refreshActivity = async () => {
    const rows = await getSarActivity(sar.id);
    setActivity(rows);
  };

  const saveChecklist = async (nextChecklist) => {
    setChecklist(nextChecklist);
    await updateSarChecklist(sar.id, nextChecklist, actor);
    await refreshActivity();
  };

  const setStatus = async (status) => {
    try {
      setBusy(true);
      await updateSarStatus(sar.id, status, actor, { before: sar });
      await refreshActivity();
    } catch (err) {
      console.error(err);
      alert("Failed to update SAR");
    } finally {
      setBusy(false);
    }
  };

  const addNote = async () => {
    if (!note.trim()) return;
    try {
      setBusy(true);
      await addSarNote(sar.id, note, actor);
      setNote("");
      await refreshActivity();
    } catch (err) {
      console.error(err);
      alert("Failed to add note");
    } finally {
      setBusy(false);
    }
  };

  const tone = getSarDeadlineTone(sar);
  const completedChecks = SAR_CHECKLIST.filter((item) => checklist?.[item.key]).length;

  return (
    <div className="fixed inset-0 z-[90] flex items-end bg-black/60 p-0 sm:items-center sm:justify-center sm:p-4">
      <div className="max-h-[92vh] w-full overflow-y-auto rounded-t-3xl border border-slate-800 bg-slate-950 p-5 shadow-2xl sm:max-w-5xl sm:rounded-3xl">
        <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge status={getSarStatusBadge(sar.status)}>{sarStatusLabel(sar)}</StatusBadge>
              <StatusBadge status={tone.status}>{tone.label}</StatusBadge>
              {sar.urgent && <StatusBadge status="critical">Urgent</StatusBadge>}
            </div>
            <h2 className="mt-3 text-2xl font-black text-white">{sar.reference}</h2>
            <p className="mt-1 text-sm text-slate-400">{identityLabel(sar, { withDob: true })} · {sar.requestTypeLabel || getRequestTypeLabel(sar.requestType)}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <SarBell row={chase} onSent={onChased} />
            {canDelete && (
              <button type="button" onClick={() => onDelete?.(sar)} title="Delete SAR" aria-label="Delete SAR" className="inline-flex items-center rounded-full border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-rose-200 hover:bg-rose-500/20">
                <Trash2 className="h-4 w-4" />
              </button>
            )}
            <button type="button" onClick={onClose} className="rounded-full bg-slate-900 px-3 py-2 text-sm text-slate-200 hover:bg-slate-800">Close</button>
          </div>
        </div>

        <div className="grid gap-4 lg:grid-cols-3">
          <SectionCard title={isTeam ? "Details (change anything here and save)" : "Request Summary"} className="lg:col-span-2">
            {isTeam ? (
              <SarFormPanel embedded open sar={sar} users={users} usersError={usersError} onRetryUsers={onRetryUsers} actor={actor} />
            ) : (<>
            <div className="grid gap-3 text-sm sm:grid-cols-2">
              <div><span className="text-slate-500">Received</span><div className="font-semibold text-white">{formatDisplayDate(sar.receivedDate)}</div></div>
              <div><span className="text-slate-500">Due</span><div className="font-semibold text-white">{formatDisplayDate(sarDue(sar))}{clockStopped(sar) ? <span className="ml-1 text-xs font-normal text-sky-300">clock stopped</span> : null}</div></div>
              {sar.completedAt && <div><span className="text-slate-500">Completed</span><div className="font-semibold text-white">{formatDisplayDate(sar.completedAt)}{sar.completedByName ? ` · ${sar.completedByName}` : ""}</div></div>}
              {sar.sentAt && <div><span className="text-slate-500">Sent</span><div className="font-semibold text-white">{formatDisplayDate(sar.sentAt)}{sar.sentByName ? ` · ${sar.sentByName}` : ""}</div></div>}
              <div><span className="text-slate-500">Requested by</span><div className="font-semibold text-white">{(() => { const r = getRequestedByDisplay(sar); return r.tag ? `${r.label} (${r.tag.toLowerCase()})` : r.label; })()}</div></div>
              <div><span className="text-slate-500">Received via</span><div className="font-semibold text-white">{friendly(sar.receivedVia)}</div></div>
              <div><span className="text-slate-500">Solicitor ref</span><div className="font-semibold text-white">{sar.solicitorReference || "—"}</div></div>
              <div><span className="text-slate-500">Assigned to</span><div className="font-semibold text-white">{sar.assignedToName || "Unassigned"}</div></div>
              <div><span className="text-slate-500">Manager</span><div className="font-semibold text-white">{sar.managerName || "Not set"}</div></div>
              <div><span className="text-slate-500">Delivery</span><div className="font-semibold text-white">{friendly(sar.deliveryMethod || "email")}{sar.consentToEmail ? " · consent to email recorded" : ""}</div></div>
              {sar.emailAddress && <div><span className="text-slate-500">Email address</span><div className="font-semibold text-white">{sar.emailAddress}</div></div>}
            </div>

            <div className="mt-4">
              <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">Information requested: {sar.requestTypeLabel || getRequestTypeLabel(sar.requestType)}</span>
              {(sar.requestOptions || []).length > 0 && (
                <div className="mt-2 flex flex-wrap gap-2">
                  {(sar.requestOptions || []).map((option) => <span key={option} className="rounded-full border border-slate-700 bg-slate-950 px-3 py-1 text-xs text-slate-200">{option}</span>)}
                </div>
              )}
            </div>

            {sar.informationRequired && (
              <div className="mt-4"><span className="text-xs font-semibold uppercase tracking-wide text-slate-500">Additional details</span><p className="mt-1 whitespace-pre-wrap rounded-xl border border-slate-800 bg-slate-950 p-3 text-sm text-slate-300">{sar.informationRequired}</p></div>
            )}
            {sar.notes && (
              <div className="mt-3"><span className="text-xs font-semibold uppercase tracking-wide text-slate-500">Internal notes</span><p className="mt-1 whitespace-pre-wrap rounded-xl border border-slate-800 bg-slate-950 p-3 text-sm text-slate-400">{sar.notes}</p></div>
            )}
            </>)}
          </SectionCard>

          <SectionCard title="Workflow">
            <div className="space-y-2">
              {[SAR_STATUSES.assigned, SAR_STATUSES.in_progress, SAR_STATUSES.quality_check, SAR_STATUSES.awaiting_response, SAR_STATUSES.completed, SAR_STATUSES.sent].map((status) => (
                <Button key={status} type="button" variant="outline" disabled={busy || !isTeam || (status === SAR_STATUSES.sent && !isAwaitingSend(sar)) || (status === SAR_STATUSES.awaiting_response && (isDone(sar) || isAwaitingResponse(sar)))} onClick={() => (status === SAR_STATUSES.awaiting_response ? setAskOpen(true) : setStatus(status))} className="w-full justify-start rounded-xl border-slate-700 bg-slate-950 text-slate-100 hover:bg-slate-800">
                  {getStatusLabel(status)}
                </Button>
              ))}
              {isTeam && <SarAwaitingPanel dark sar={sar} actor={actor} open={askOpen} onClose={() => setAskOpen(false)} onChanged={() => { setAskOpen(false); refreshActivity(); }} />}
            </div>
          </SectionCard>
        </div>

        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <SectionCard title={`Completion Checklist (${completedChecks}/${SAR_CHECKLIST.length})`}>
            <div className="space-y-2">
              {SAR_CHECKLIST.map((item) => (
                <label key={item.key} className="flex items-center gap-2 rounded-xl border border-slate-800 bg-slate-950 p-3 text-sm text-slate-200">
                  <input
                    type="checkbox"
                    checked={!!checklist?.[item.key]}
                    disabled={!isTeam}
                    onChange={(e) => saveChecklist({ ...checklist, [item.key]: e.target.checked })}
                  />
                  {item.label}
                </label>
              ))}
            </div>
          </SectionCard>

          <SectionCard title="Timeline">
            <div className="space-y-3">
              <div className="flex gap-2">
                <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Add internal note" disabled={!isTeam} />
                <Button type="button" onClick={addNote} disabled={busy || !note.trim() || !isTeam} className="rounded-xl bg-teal-400 font-bold text-slate-950 hover:bg-teal-300">Add</Button>
              </div>
              {activity.length === 0 ? <p className="text-sm text-slate-400">No activity yet.</p> : activity.map((row) => (
                <div key={row.id} className="rounded-xl border border-slate-800 bg-slate-950 p-3 text-sm">
                  <div className="flex items-center justify-between gap-3">
                    <div className="font-semibold text-white">{row.title}</div>
                    <div className="text-xs text-slate-500">{formatDisplayDate(row.createdAt)}</div>
                  </div>
                  <p className="mt-1 text-slate-400">{row.message}</p>
                  <p className="mt-1 text-xs text-slate-500">{row.actorName}</p>
                </div>
              ))}
            </div>
          </SectionCard>
        </div>
      </div>
    </div>
  );
}

export default function GovernanceSARs() {
  const { user, displayName, can } = useAuth();
  const isTeam = can("governance.manageSars");
  // the SAR team and partners see every request; anyone else sees only the ones assigned to them (the rules say the same)
  const seesAll = isTeam || can("governance.partnerAccess");
  const actor = useMemo(() => actorFromUser(user, displayName), [user, displayName]);
  const [rows, setRows] = useState([]);
  const [users, setUsers] = useState([]);
  const [usersError, setUsersError] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState("open");
  const [search, setSearch] = useState("");
  const [showNew, setShowNew] = useState(false);
  const [selectedId, setSelectedId] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  // Defaults to every year: an overdue SAR from last year must never be
  // hidden inside another year's folder by default.
  const [yearFilter, setYearFilter] = useState("all");
  const [folderYears, setFolderYears] = useState([]);
  const [addingYear, setAddingYear] = useState(false);
  const [newYear, setNewYear] = useState("");
  const [yearError, setYearError] = useState("");
  const [sort, setSort] = useState(DEFAULT_SORT); // { key, dir } from sarRegister.js; the register has always shown the newest entry first
  const canDelete = isTeam;
  // the reminder bell: the server says which SARs this person may remind about (the Practice Manager: any; a line manager: their team's)
  const chase = useSarsToChase();

  useEffect(() => {
    if (!user?.uid) return undefined;
    const qSars = seesAll
      ? query(collection(db, SAR_COLLECTION), orderBy("createdAt", "desc"), limit(2000))
      : query(collection(db, SAR_COLLECTION), where("assignedToUid", "==", user.uid));
    const unsub = onSnapshot(
      qSars,
      (snap) => {
        setRows(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
        setLoading(false);
      },
      (err) => {
        console.error(err);
        setError(err?.message || String(err));
        setLoading(false);
      }
    );
    return () => unsub();
  }, [seesAll, user?.uid]);

  // The names for "Assigned To" / "Manager for Escalation". Read through a
  // server function: the users collection itself is private to administrators
  // and the concerns team, so a SAR team member reading it directly just got an
  // empty list (and no one to pick). A failure is shown, not swallowed.
  const loadStaff = useCallback(async () => {
    try {
      setUsers(await listStaffDirectory());
      setUsersError("");
    } catch (err) {
      console.error("Could not load the staff list", err);
      setUsersError("The staff list couldn't be loaded, so you can't pick people yet.");
    }
  }, []);
  useEffect(() => { if (isTeam) loadStaff(); }, [loadStaff, isTeam]);

  useEffect(() => (seesAll ? subscribeSarYearFolders(setFolderYears, (err) => console.error("SAR year folders", err)) : undefined), [seesAll]);

  const metrics = useMemo(() => countMetrics(rows), [rows]);
  const selected = useMemo(() => rows.find((row) => row.id === selectedId) || null, [rows, selectedId]);

  const yearOptions = useMemo(() => {
    const counts = new Map();
    rows.forEach((row) => {
      const year = sarYear(row);
      if (year) counts.set(year, (counts.get(year) || 0) + 1);
    });
    const thisYear = new Date().getFullYear();
    if (!counts.has(thisYear)) counts.set(thisYear, 0);
    folderYears.forEach((year) => { if (!counts.has(year)) counts.set(year, 0); });
    return [...counts.entries()].sort((a, b) => b[0] - a[0]);
  }, [rows, folderYears]);

  const addYearFolder = async () => {
    const year = Number(String(newYear).trim());
    if (!isValidSarYear(year)) {
      setYearError(`Enter a four-digit year between 2000 and ${new Date().getFullYear() + 10}.`);
      return;
    }
    try {
      await createSarYearFolder(year, actor);
      setYearFilter(String(year));
      setAddingYear(false);
      setNewYear("");
      setYearError("");
    } catch (err) {
      console.error(err);
      setYearError(err?.message || "Couldn't add that year.");
    }
  };

  const removeYearFolder = async (year) => {
    try {
      await deleteSarYearFolder(year);
      if (yearFilter === String(year)) setYearFilter("all");
    } catch (err) {
      console.error(err);
      alert(err?.message || "Couldn't remove that year.");
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      setDeleteBusy(true);
      await deleteSar(deleteTarget, actor);
      if (selectedId === deleteTarget.id) setSelectedId(null);
      setDeleteTarget(null);
    } catch (err) {
      console.error(err);
      alert(err?.message || "Failed to delete SAR");
    } finally {
      setDeleteBusy(false);
    }
  };

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    return sortSars(rows, sort).filter((sar) => {
      const status = sar.status || SAR_STATUSES.new;
      const days = daysUntilDate(sarDue(sar));
      const completed = isDone(sar);
      if (yearFilter !== "all" && String(sarYear(sar)) !== yearFilter) return false;
      if (filter === "open" && completed) return false;
      if (filter === "awaiting_response" && !isAwaitingResponse(sar)) return false;
      if (filter === "completed" && !completed) return false;
      if (filter === "overdue" && !(days !== null && days < 0 && !completed)) return false;
      if (filter === "due_week" && !(days !== null && days >= 0 && days <= 7 && !completed)) return false;
      if (!term) return true;
      return [sar.reference, sar.emisNumber, sar.patientInitials, sar.requestTypeLabel, requestedBySearchText(sar), sar.assignedToName, sar.informationRequired, sar.solicitorReference]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(term));
    });
  }, [rows, filter, search, yearFilter, sort]);

  return (
    <div className="space-y-6">
      <PageHeader
        icon={Icons.sar}
        eyebrow="Governance Suite"
        title="Subject Access Requests"
        description="Track SARs without storing patient names or dates of birth. EMIS number only, clear ownership, countdowns, audit trail and Inbox reminders."
        actions={isTeam && <Button type="button" onClick={() => setShowNew(true)} className="rounded-full bg-teal-400 px-4 font-bold text-slate-950 hover:bg-teal-300"><Icons.add className="mr-2 h-4 w-4" />New SAR</Button>}
      />

      {error && <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 p-3 text-sm text-rose-100">{error}</div>}

      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
        <SarMetric label="Open" value={metrics.open} tone="sky" />
        <SarMetric label="Due This Week" value={metrics.dueWeek} tone="amber" />
        <SarMetric label="Overdue" value={metrics.overdue} tone="rose" />
        <SarMetric label="Awaiting Response" value={metrics.awaiting} tone="sky" />
        <SarMetric label="Urgent" value={metrics.urgent} tone="amber" />
        <SarMetric label="Completed This Month" value={metrics.completedThisMonth} tone="emerald" />
      </section>

      <SectionCard
        title="SAR Register"
        description="Use structured request types for reporting, but keep a free-text detail field for unusual requests."
        actions={<Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search reference, EMIS, assigned user..." className="w-full sm:w-80" />}
      >
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <span className="mr-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Year</span>
          <button
            type="button"
            onClick={() => setYearFilter("all")}
            className={`inline-flex items-center gap-2 rounded-full px-4 py-2 text-sm font-semibold transition ${yearFilter === "all" ? "bg-teal-400 text-slate-950" : "bg-slate-900 text-slate-300 hover:bg-slate-800"}`}
          >
            <FolderOpen className="h-4 w-4" /> All years <span className="opacity-70">{rows.length}</span>
          </button>
          {yearOptions.map(([year, count]) => {
            const active = yearFilter === String(year);
            const removable = isTeam && count === 0 && folderYears.includes(year) && year !== new Date().getFullYear();
            return (
              <span key={year} className={`inline-flex items-center rounded-full text-sm font-semibold transition ${active ? "bg-teal-400 text-slate-950" : "bg-slate-900 text-slate-300 hover:bg-slate-800"}`}>
                <button type="button" onClick={() => setYearFilter(String(year))} className={`inline-flex items-center gap-2 py-2 pl-4 ${removable ? "pr-2" : "pr-4"}`}>
                  <Folder className="h-4 w-4" /> {year} <span className="opacity-70">{count}</span>
                </button>
                {removable && (
                  <button type="button" onClick={() => removeYearFolder(year)} title={`Remove the empty ${year} folder`} aria-label={`Remove the empty ${year} folder`} className="mr-2 rounded-full p-1 hover:bg-black/10">
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </span>
            );
          })}
          {isTeam && !addingYear && (
            <button type="button" onClick={() => { setAddingYear(true); setYearError(""); }} className="inline-flex items-center gap-2 rounded-full border border-dashed border-slate-600 px-4 py-2 text-sm font-semibold text-slate-300 hover:bg-slate-800">
              <FolderPlus className="h-4 w-4" /> Add year
            </button>
          )}
          {isTeam && addingYear && (
            <span className="inline-flex items-center gap-2">
              <Input
                autoFocus
                inputMode="numeric"
                maxLength={4}
                value={newYear}
                onChange={(e) => { setNewYear(e.target.value.replace(/\D/g, "")); setYearError(""); }}
                onKeyDown={(e) => { if (e.key === "Enter") addYearFolder(); if (e.key === "Escape") { setAddingYear(false); setNewYear(""); } }}
                placeholder={`e.g. ${new Date().getFullYear() + 1}`}
                aria-label="Year for the new folder"
                className="h-9 w-28"
              />
              <Button type="button" size="sm" onClick={addYearFolder} className="rounded-full bg-teal-400 font-bold text-slate-950 hover:bg-teal-300">Add</Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => { setAddingYear(false); setNewYear(""); setYearError(""); }} className="rounded-full">Cancel</Button>
            </span>
          )}
          {yearError && <span className="text-xs text-rose-300">{yearError}</span>}
        </div>

        <div className="mb-4 flex flex-wrap gap-2">
          {statusFilters.map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilter(key)}
              className={`rounded-full px-4 py-2 text-sm font-semibold transition ${filter === key ? "bg-teal-400 text-slate-950" : "bg-slate-900 text-slate-300 hover:bg-slate-800"}`}
            >
              {key === "due_week" ? "Due This Week" : friendly(key)}
            </button>
          ))}
        </div>

        <div className="mb-4 flex flex-wrap items-center gap-2">
          <span className="mr-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Sort by</span>
          <select value={sort.key} onChange={(e) => setSort({ key: e.target.value, dir: e.target.value === "entered" || e.target.value === "completed" ? "desc" : "asc" })} aria-label="Sort the register by" className="rounded-full border border-slate-700 bg-slate-900 px-4 py-2 text-sm font-semibold text-slate-100">
            {Object.entries(SORT_KEYS).map(([key, value]) => <option key={key} value={key}>{value.label}</option>)}
          </select>
          <button type="button" onClick={() => setSort({ ...sort, dir: sort.dir === "asc" ? "desc" : "asc" })} aria-label="Reverse the order" className="rounded-full bg-slate-900 px-4 py-2 text-sm font-semibold text-slate-200 hover:bg-slate-800">{sort.dir === "asc" ? "↑ " : "↓ "}{SORT_KEYS[sort.key][sort.dir]}</button>
        </div>

        {loading ? (
          <div className="rounded-2xl border border-slate-800 bg-slate-950 p-6 text-sm text-slate-400">Loading SARs...</div>
        ) : filtered.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-800 bg-slate-950 p-6 text-sm text-slate-400">No SARs match this view.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[980px] text-left text-sm">
              <thead className="text-xs uppercase tracking-wide text-slate-500">
                <tr className="border-b border-slate-800">
                  <th className="py-3 pr-3">Reference</th>
                  <th className="py-3 pr-3">Patient</th>
                  <th className="py-3 pr-3">Requested by</th>
                  <th className="py-3 pr-3">Type</th>
                  <th className="py-3 pr-3">Assigned</th>
                  <th className="py-3 pr-3">Due</th>
                  <th className="py-3 pr-3">Countdown</th>
                  <th className="py-3 pr-3">Completed</th>
                  <th className="py-3 pr-3">Status</th>
                  <th className="py-3 pr-3">Action</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((sar) => {
                  const tone = getSarDeadlineTone(sar);
                  // an urgent request that is still being dealt with stands out: a red bar, a tint and a badge
                  const urgent = sar.urgent === true && !isDone(sar);
                  return (
                    <tr key={sar.id} className={`border-b border-slate-900 text-slate-200 ${urgent ? "bg-rose-500/10 shadow-[inset_4px_0_0_0_rgb(244,63,94)] hover:bg-rose-500/15" : "hover:bg-[color-mix(in_srgb,var(--medtrak-accent)_9%,transparent)]"}`}>
                      <td className="py-3 pr-3 pl-3 font-bold text-white">{sar.reference}{urgent && <span className="ml-2 rounded-full bg-rose-600 px-2 py-0.5 align-middle text-[10px] font-black uppercase tracking-wide text-white">Urgent</span>}</td>
                      <td className="py-3 pr-3">{identityLabel(sar)}</td>
                      <td className="py-3 pr-3">
                        {(() => {
                          // Just the name (or Patient / Parent / ...), one line, cut off with an ellipsis if long; the full text shows on hover.
                          const requester = getRequestedByDisplay(sar);
                          return (
                            <div className={`max-w-[11rem] truncate ${requester.isCompany ? "font-semibold text-white" : ""}`} title={requester.label}>
                              {requester.label}
                            </div>
                          );
                        })()}
                      </td>
                      <td className="py-3 pr-3">{sar.requestTypeLabel || getRequestTypeLabel(sar.requestType)}</td>
                      <td className="py-3 pr-3">{sar.assignedToName || "Unassigned"}</td>
                      <td className="py-3 pr-3">{formatDisplayDate(sarDue(sar))}{clockStopped(sar) ? <span className="ml-1 text-xs text-sky-300">(clock stopped)</span> : null}</td>
                      <td className={`py-3 pr-3 font-semibold ${tone.className}`}>{tone.label}</td>
                      <td className="py-3 pr-3">{sar.completedAt && [SAR_STATUSES.completed, SAR_STATUSES.sent, SAR_STATUSES.archived].includes(sar.status) ? formatDisplayDate(sar.completedAt) : "—"}</td>
                      <td className="py-3 pr-3 whitespace-nowrap"><StatusBadge className="whitespace-nowrap" status={getSarStatusBadge(sar.status)}>{sarStatusLabel(sar)}</StatusBadge></td>
                      <td className="py-3 pr-3 whitespace-nowrap">
                        <div className="flex items-center gap-2">
                          <SarBell row={chase.byId.get(sar.id)} onSent={() => chase.reload()} />
                          <Button type="button" size="sm" variant="outline" onClick={() => setSelectedId(sar.id)} title={isTeam ? "Open the SAR: read it and change anything" : "Open the SAR"} className="rounded-full border-slate-700 bg-slate-950 text-slate-100 hover:bg-slate-800">{isTeam ? "Open / edit" : "Open"}</Button>
                          {canDelete && (
                            <button type="button" onClick={() => setDeleteTarget(sar)} title="Delete SAR" aria-label={`Delete ${sar.reference}`} className="rounded-full border border-rose-500/40 bg-rose-500/10 p-2 text-rose-200 hover:bg-rose-500/20">
                              <Trash2 className="h-4 w-4" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>

      <SarFormPanel open={showNew} rows={rows} onClose={() => setShowNew(false)} users={users} usersError={usersError} onRetryUsers={loadStaff} actor={actor} defaultYear={yearFilter === "all" ? null : Number(yearFilter)} onSaved={() => { setFilter("open"); setYearFilter("all"); }} />
      <SarDetailPanel sar={selected} actor={actor} isTeam={isTeam} canDelete={canDelete} chase={selected ? chase.byId.get(selected.id) : undefined} onChased={() => chase.reload()} onDelete={setDeleteTarget} onClose={() => setSelectedId(null)} users={users} usersError={usersError} onRetryUsers={loadStaff} />

      {deleteTarget && (
        <div className="fixed inset-0 z-[95] flex items-center justify-center bg-black/60 p-4">
          <div role="alertdialog" aria-modal="true" className="w-full max-w-md rounded-3xl border border-rose-500/30 bg-slate-950 p-5 shadow-2xl">
            <h3 className="text-lg font-black text-rose-200">Delete {deleteTarget.reference}?</h3>
            <p className="mt-2 text-sm text-slate-300">Are you sure you want to delete this SAR? It will be removed from the register and can't be brought back. A record that it was deleted, and by whom, is kept in the audit log.</p>
            <div className="mt-5 flex justify-end gap-2">
              <Button variant="ghost" className="rounded-full" disabled={deleteBusy} onClick={() => setDeleteTarget(null)}>Cancel</Button>
              <Button disabled={deleteBusy} onClick={confirmDelete} className="rounded-full bg-rose-500 text-white hover:bg-rose-600">
                {deleteBusy ? "Deleting..." : "Yes, delete it"}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
