// The events Primovex writes to the governed audit ledger for compliance, PAT and concern work: who did what, when, to which
// record. Pure (no Firestore, no screens) so the same shapes can be tested, and so the server's cleaner can be shown to keep
// every field. Nothing typed by a person goes in (notes, fault descriptions, reasons): only choices, counts, dates and ids,
// because the ledger is read by people who do not need the detail, and the server drops fields whose names look personal.

const text = (value, max = 120) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const iso = (value) => {
  const date = value?.toDate ? value.toDate() : value instanceof Date ? value : value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? date.toISOString() : "";
};

const event = (action, module, targetType, targetId, summary, metadata = {}, classification = "operational") => ({
  action, module, targetType, targetId: targetId ? text(targetId, 160) : null, summary: text(summary, 300), metadata, classification,
});

const assetWords = (asset) => text(asset?.label || asset?.assetCode || asset?.tag || "an asset", 80);

// ---- compliance (fire, water, emergency equipment) ----

export function complianceCheckEvent({ asset = {}, check = {} } = {}) {
  const result = text(check.result || "", 20) || "recorded";
  const steps = Array.isArray(check.checklist) ? check.checklist : [];
  const meta = {
    assetType: text(asset.assetType || check.assetType, 60),
    result,
    mode: text(check.checkMode || asset.checkMode, 30),
    source: text(check.source, 30),
    savedOffline: check.savedOffline === true,
    manualEntry: check.manualEntry === true,
    performedAt: iso(check.performedAt),
  };
  if (steps.length) {
    meta.stepsDone = steps.filter((s) => s?.ok === true).length;
    meta.stepsTotal = steps.length;
  }
  if (typeof check.faultDetected === "boolean") meta.panelFault = check.faultDetected;
  const how = check.savedOffline === true ? " (done without a signal, filed afterwards)" : check.manualEntry === true ? " (entered by hand)" : "";
  return event("compliance.check.recorded", "compliance", "compliance_check", check.id, `${assetWords(asset)} checked: ${result}${how}`, meta);
}

export function complianceIncidentEvent(step, { incident = {}, choice = "", outcome = "" } = {}) {
  const what = { opened: "opened", action: "action recorded on", resolved: "closed" }[step] || step;
  const meta = { kind: text(incident.kind || "failed_check", 30), assetType: text(incident.assetType, 60) };
  if (choice) meta.choice = text(choice, 40);
  if (outcome) meta.outcome = text(outcome, 40);
  return event(`compliance.incident.${step}`, "compliance", "compliance_incident", incident.id, `Incident ${what}: ${text(incident.assetLabel || "an asset", 80)}`, meta);
}

export function complianceAssetEvent(step, { asset = {}, count = 0, reason = "" } = {}) {
  if (step === "imported") return event("compliance.asset.imported", "compliance", "compliance_asset", null, `${count} ${count === 1 ? "asset" : "assets"} added from a list`, { count });
  const verb = { created: "added", updated: "changed", retired: "retired", restored: "brought back" }[step] || step;
  const meta = { assetType: text(asset.assetType, 60) };
  if (reason) meta.reason = text(reason, 40);
  return event(`compliance.asset.${step}`, "compliance", "compliance_asset", asset.id, `${assetWords(asset)} ${verb}`, meta);
}

// ---- PAT ----

export function patTestEvent({ asset = {}, test = {} } = {}) {
  const result = text(test.result, 20) || "recorded";
  const meta = { result, category: text(asset.category || test.category, 30), outOfUse: result === "fail", nextDueOn: text(test.nextDueOn, 12) };
  return event("pat.test.recorded", "pat", "pat_test", test.id, `${assetWords(asset)} PAT tested: ${result}`, meta);
}

export function patAssetEvent(step, { asset = {}, count = 0 } = {}) {
  if (step === "imported") return event("pat.asset.imported", "pat", "pat_asset", null, `${count} ${count === 1 ? "appliance" : "appliances"} added from a list`, { count });
  const verb = { created: "added", returned: "put back in use" }[step] || step;
  return event(`pat.asset.${step}`, "pat", "pat_asset", asset.id, `${assetWords(asset)} ${verb}`, { category: text(asset.category, 30) });
}

export function patIntervalsEvent(intervals = {}) {
  const kinds = Object.keys(intervals).map((k) => text(k, 30)).filter(Boolean).sort();
  return event("pat.intervals.changed", "pat", "pat_settings", "main", "How often each kind of appliance is retested was changed", { kinds, months: kinds.map((k) => `${k}:${Number(intervals[k]) || 0}`) });
}

// ---- concerns (counts and choices only: the person it is about is never named here) ----

export function concernEvent(step, { concern = {}, party = "", action = "", round = 0, outcome = "", sentBeforeAccepted = false } = {}) {
  const ref = text(concern.reference || concern.id, 40);
  const labelled = ref ? `Concern ${ref}` : "A concern";
  const gov = (name, summary, meta = {}) => event(`governance.concern.${name}`, "governance", "concern", concern.id, summary, meta, "governance");
  switch (step) {
    case "created": return gov("created", `${labelled} logged`, { source: text(concern.source, 30) });
    case "step": return gov("step", `${labelled}: ${text(party, 20)} ${text(action, 20)}${round > 1 ? ` (round ${round})` : ""}`, { party: text(party, 20), action: text(action, 20), round: Number(round) || 0 });
    case "closed": return gov("closed", `${labelled} closed${sentBeforeAccepted ? " (final response sent before everyone had accepted it)" : ""}`, { outcome: text(outcome, 40), sentBeforeAccepted: sentBeforeAccepted === true });
    case "extended": return gov("deadline_extended", `${labelled}: response deadline extended`);
    case "deleted": return gov("deleted", `${labelled} deleted`);
    case "printed": return gov("printed", `${labelled}: case summary printed`);
    case "meeting_cancelled": return gov("meeting_cancelled", `${labelled}: a face-to-face meeting was cancelled`, { reason: text(action, 30) });
    case "audit_line_failed": return gov("audit_line_failed", `${labelled}: a change was saved but its audit line could not be written`);
    default: return gov(step, `${labelled}: ${step}`);
  }
}

// IT equipment: the laptop register. The summary is the line that is also written to the laptop's own log (it never holds a BitLocker key, a note or a name beyond the person's own).
export function laptopEvent(type, { laptopId = "", assetCode = "", summary = "", count = 0 } = {}) {
  if (type === "imported") return event("it.laptop.imported", "it", "it_laptop", null, `${count} ${count === 1 ? "laptop" : "laptops"} added from a list`, { count });
  return event(`it.laptop.${text(type, 30)}`, "it", "it_laptop", laptopId, summary || `${text(assetCode, 40)}: ${text(type, 30)}`, { assetCode: text(assetCode, 40) });
}

// IT equipment: the PC register. Like the laptops: the summary is the line that is also written to the PC's own history, and it never holds a note or a name.
export function computerEvent(type, { computerId = "", assetNumber = "", summary = "", count = 0 } = {}) {
  if (type === "imported") return event("it.pc.imported", "it", "it_computer", null, `${count} ${count === 1 ? "PC" : "PCs"} added from a sheet`, { count });
  return event(`it.pc.${text(type, 30)}`, "it", "it_computer", computerId, summary || `PC ${text(assetNumber, 40)}: ${text(type, 30)}`, { assetNumber: text(assetNumber, 40) });
}

// Audit and assurance calendar. The ledger records that an item was added, changed, reviewed or taken off, and that the quarterly report was made. It never holds a figure's meaning, a note or where the evidence is kept.
export function assuranceEvent(type, { itemId = "", title = "", summary = "", quarter = "" } = {}) {
  if (type === "reported") return event("assurance.report.made", "governance", "assurance_report", null, `Audit and assurance report made for ${text(quarter, 20)}`, { quarter: text(quarter, 20) });
  return event(`assurance.item.${text(type, 30)}`, "governance", "assurance_item", itemId || null, summary || `${text(title, 120)}: ${text(type, 30)}`, {});
}

// A delivery note booked into stock (from Add a document / Book in a delivery). The summary holds the supplier, the note's number and how many products: no names and no quantities of anything clinical.
export function deliveryEvent(type, { deliveryId = "", supplier = "", noteNumber = "", count = 0 } = {}) {
  return event(`stock.delivery.${text(type, 30)}`, "inventory", "stock_delivery", deliveryId || null, `Delivery note ${text(noteNumber, 40) || "(no number)"} from ${text(supplier, 80) || "a supplier"} booked into stock (${count} product${count === 1 ? "" : "s"})`, { count });
}

// Reception rota. The ledger records that the rota was set up, built or changed, and that an absence was entered or removed. It never holds who was off, or why.
export function rotaEvent(type, { mondayIso = "" } = {}) {
  const week = text(mondayIso, 12);
  const lines = {
    rules_saved: "Reception rota rules saved",
    week_built: `Reception rota built for the week of ${week}`,
    week_changed: `Reception rota changed by hand for the week of ${week}`,
    week_removed: `Reception rota removed for the week of ${week}`,
    week_published: `Reception rota published to the team for the week of ${week}`,
    team_access_on: "Reception rota: the team's access on their phones was switched on",
    team_access_off: "Reception rota: the team's access on their phones was switched off",
    absence_added: "Reception rota: an absence was entered",
    absence_removed: "Reception rota: an absence was removed",
    absence_changed: "Reception rota: an absence was changed",
    closure_changed: "Reception rota: a surgery closure was changed",
    closure_added: "Reception rota: a surgery closure was entered",
    closure_removed: "Reception rota: a surgery closure was removed",
  };
  return event(`rota.${text(type, 30)}`, "rota", "reception_rota", week || null, lines[type] || "Reception rota changed", week ? { week } : {});
}

// ---- fridge temperature readings (archived with a reason, never deleted; the typed note is not copied here) ----
export function temperatureReadingEvent(step, { reading = {}, reasonKey = "" } = {}) {
  const unit = text(reading.unitName || "a fridge", 80);
  const when = iso(reading.measured_at) || iso(reading.created_at);
  const meta = { unitId: text(reading.unitId, 80), dateKey: text(reading.dateKey, 12), slot: text(reading.slot, 4) };
  if (when) meta.measuredAt = when;
  if (step === "archived") return event("temperature.reading.archived", "temperature", "temperature_log", reading.id, `Fridge reading archived: ${unit}${reading.dateKey ? `, ${text(reading.dateKey, 12)}` : ""}`, { ...meta, reason: text(reasonKey, 30) });
  return event("temperature.reading.restored", "temperature", "temperature_log", reading.id, `Fridge reading restored: ${unit}${reading.dateKey ? `, ${text(reading.dateKey, 12)}` : ""}`, meta);
}
