import React, { useEffect, useMemo, useState } from "react";
import { Card } from "../components/ui/card";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import {
  Activity,
  Thermometer,
  Calendar,
  ChevronDown,
  Plus,
  MapPin,
  Printer,
  AlertTriangle,
  CheckCircle,
  Settings2,
  Trash2,
  RotateCcw,
} from "lucide-react";

import {
  collection,
  doc,
  onSnapshot,
  query,
  orderBy,
  serverTimestamp,
  updateDoc,
  limit,
  where,
  getDocs,
} from "firebase/firestore";
import { addDocResendSafe } from "@/lib/resendSafeWrites";
import { db } from "../lib/firebase";
import { TemperatureMonitoring } from "@/pages/Connect";
import { useAuth } from "@/contexts/AuthContext";
import StaffPicker from "@/components/ui/StaffPicker";
import FridgeSetup from "@/components/temperature/FridgeSetup";
import FridgeIncidentSheet from "@/components/temperature/FridgeIncidentSheet";
import { canSetUpFridges } from "@/modules/temperature/fridgeSetup";
import { isQuarantined } from "@/modules/temperature/fridgeIncidents";
import { ARCHIVE_REASONS, activeReadings, archivedLine, isArchived } from "@/modules/temperature/readingArchive";
import { alertSentText, buildDeskIncidentDoc, deskOutOfRange } from "@/mobile/fridgeCheck";
import { sendFridgeAlert } from "@/modules/temperature/fridgeAlertClient";
import { archiveReading, restoreReading } from "@/modules/temperature/readingArchiveService";

/* =========================================================
   Shared constants + helpers
   ========================================================= */

const TEMP_COLLECTION = "temperature_logs";
const UNITS_COLLECTION = "temperature_units";
const INCIDENTS_COLLECTION = "temperature_incidents";

// Labels only; actual siteId comes from your docs.
const SITES = [
  { id: "main_branch", name: "Main Branch" },
  { id: "branch_a", name: "Branch A" },
  { id: "branch_b", name: "Branch B" },
];

const DEFAULT_RANGES = {
  fridge: { min: 2, max: 8 },
  freezer20: { min: -25, max: -15 },
  freezer40: { min: -45, max: -35 },
};

// ✅ Dark-theme dropdown options fix
const SELECT_CLASS =
  "bg-transparent text-xs text-slate-100 outline-none cursor-pointer " +
  "[&>option]:bg-slate-900 [&>option]:text-slate-100 " +
  "[&>option:hover]:bg-slate-700";

function siteLabel(siteId) {
  return SITES.find((s) => s.id === siteId)?.name || siteId || "Site";
}

function safeNumber(v) {
  const n = Number(v);
  return Number.isNaN(n) ? null : n;
}

function normalizeUnitType(t) {
  const v = String(t || "").trim().toLowerCase();
  if (!v) return "fridge";
  if (v === "fridge") return "fridge";
  if (v === "freezer20" || v.includes("-20") || v.includes("20")) return "freezer20";
  if (v === "freezer40" || v.includes("-40") || v.includes("40")) return "freezer40";
  if (v === "freezer") return "freezer20";
  return v;
}

function getStatusForReading(unitRange, tempC) {
  const t = Number(tempC);
  if (Number.isNaN(t) || !unitRange) {
    return { label: "Unknown", className: "text-slate-400" };
  }

  const { min, max } = unitRange;

  if (t < min || t > max) {
    return { label: "Out of range", className: "text-rose-400" };
  }

  const span = max - min;
  const margin = span * 0.1;

  if (t < min + margin || t > max - margin) {
    return { label: "Borderline", className: "text-amber-300" };
  }

  return { label: "In range", className: "text-emerald-300" };
}

// "All time" has no natural bound — this caps it to the most recent N
// readings instead of ever loading full history. The other ranges are
// bounded by date instead (see getDateRangeCutoff).
const ALL_TIME_READING_LIMIT = 500;

function getDateRangeCutoff(range) {
  const days = { "24h": 1, "7d": 7, "30d": 30 }[range];
  if (!days) return null;
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000);
}

function toDateKey(isoOrLocal) {
  const d = new Date(isoOrLocal);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function getAmPmSlot(isoOrLocal) {
  const d = new Date(isoOrLocal);
  const h = d.getHours();
  return h < 12 ? "AM" : "PM";
}

function formatDateTime(ts) {
  if (!ts) return "—";
  const d =
    ts?.toDate?.() ||
    (typeof ts === "string" ? new Date(ts) : ts instanceof Date ? ts : new Date(ts));
  if (!d || Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/* =========================================================
   Tab Button UI
   ========================================================= */

function TabButton({ active, onClick, icon: Icon, label }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={
        active
          ? "inline-flex items-center gap-2 rounded-full bg-gradient-to-r from-teal-500 to-emerald-400 px-3 py-2 text-xs font-medium text-slate-950"
          : "inline-flex items-center gap-2 rounded-full border border-white/10 bg-slate-800/70 px-3 py-2 text-xs text-slate-200 hover:bg-slate-800"
      }
    >
      <Icon className="h-4 w-4" />
      {label}
    </button>
  );
}

/* =========================================================
   MAIN PAGE (Tabs: Log + Incidents)
   ========================================================= */

export default function TemperatureLog() {
  const [tab, setTab] = useState("monitoring"); // monitoring | log | incidents | fridges
  const { role, capabilities = [], isAdmin } = useAuth();
  // who may set fridges up: admins, the Practice Manager, and the roles ticked for fridge alerts
  const [alertRoles, setAlertRoles] = useState([]);
  useEffect(() => onSnapshot(doc(db, "settings", "fridgeAlerts"), (snap) => { const roles = snap.exists() ? snap.data()?.roles : null; setAlertRoles(Array.isArray(roles) ? roles : []); }, () => setAlertRoles([])), []);
  const canSetUp = canSetUpFridges({ role, capabilities, isAdmin, alertRoles });

  return (
    <div className="space-y-6">
      {/* Top header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-teal-500/15 text-teal-200 border border-white/10">
            <Thermometer className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-2xl font-semibold text-slate-100">Temperature</h1>
            <p className="text-sm text-slate-400">Live monitoring, logs and incident workflow (practice-wide)</p>
          </div>
        </div>
      </div>

      {/* Tabs */}
      <Card className="border border-white/10 bg-slate-900/70 backdrop-blur p-2 shadow-lg">
        <div className="flex flex-wrap gap-2">
          <TabButton active={tab === "monitoring"} onClick={() => setTab("monitoring")} icon={Activity} label="Monitoring" />
          <TabButton active={tab === "log"} onClick={() => setTab("log")} icon={Thermometer} label="Log" />
          <TabButton active={tab === "incidents"} onClick={() => setTab("incidents")} icon={AlertTriangle} label="Incidents" />
          {canSetUp && <TabButton active={tab === "fridges"} onClick={() => setTab("fridges")} icon={Settings2} label="Fridges" />}
        </div>
      </Card>

      {tab === "monitoring" && <TemperatureMonitoring />}
      {tab === "log" && <TemperatureLogTab />}
      {tab === "incidents" && <TemperatureIncidentsTab />}
      {tab === "fridges" && canSetUp && <FridgeSetup sites={SITES} />}
    </div>
  );
}

/* =========================================================
   TAB: Temperature Log (reads temperature_logs + units)
   ========================================================= */

function TemperatureLogTab() {
  const [readings, setReadings] = useState([]);
  const [units, setUnits] = useState([]);

  // Filters
  const [siteFilter, setSiteFilter] = useState("all");
  const [unitFilter, setUnitFilter] = useState("all");
  const [dateRange, setDateRange] = useState("7d");

  // Modal
  const [isLogOpen, setIsLogOpen] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [alertNotice, setAlertNotice] = useState("");
  const [newReading, setNewReading] = useState({
    datetime: "",
    siteId: "main_branch",
    unitId: "",
    temp: "",
    recordedBy: "",
    recordedByUid: "",
    notes: "",
  });

  const { can, isAdmin: isAdminUser, user: signedInUser, displayName: signedInName } = useAuth();
  const canLog = can("temperature.write");
  // the bin: archive a reading with a reason (the Practice Manager and admins), never a permanent delete
  const canArchive = isAdminUser === true || can("temperature.archive");
  const [showArchived, setShowArchived] = useState(false);
  const [archiving, setArchiving] = useState(null); // { reading, reasonKey, note, busy, error }
  const actor = { uid: signedInUser?.uid || "", displayName: signedInName || signedInUser?.email || "" };

  // Units
  useEffect(() => {
    const qy = query(collection(db, UNITS_COLLECTION), orderBy("site", "asc"));
    return onSnapshot(
      qy,
      (snap) => {
        const rows = snap.docs.map((d) => {
          const data = d.data();

          const siteId = data.site ?? data.siteId ?? "";
          const unitType = normalizeUnitType(data.unitType);
          const fallback = DEFAULT_RANGES[unitType] || DEFAULT_RANGES.fridge;

          const rangeMin = safeNumber(data.rangeMin);
          const rangeMax = safeNumber(data.rangeMax);

          return {
            id: d.id,
            siteId,
            name: data.unitName ?? data.name ?? d.id,
            type: unitType,
            active: data.active !== false,
            range: {
              min: rangeMin !== null ? rangeMin : fallback.min,
              max: rangeMax !== null ? rangeMax : fallback.max,
            },
            sortOrder: safeNumber(data.sortOrder) ?? 9999,
          };
        });

        rows.sort((a, b) => {
          const s = String(a.siteId).localeCompare(String(b.siteId));
          if (s !== 0) return s;
          const o = (a.sortOrder ?? 9999) - (b.sortOrder ?? 9999);
          if (o !== 0) return o;
          return String(a.name).localeCompare(String(b.name));
        });

        setUnits(rows);

        // Ensure modal unit is valid for chosen site
        setNewReading((prev) => {
          const options = rows.filter((u) => u.active && u.siteId === prev.siteId);
          const stillValid = options.some((u) => u.id === prev.unitId);
          if (stillValid) return prev;
          return { ...prev, unitId: options[0]?.id || "" };
        });
      },
      (err) => console.error("temperature_units subscribe error:", err)
    );
  }, []);

  // Logs — scoped by date range at the query level (not just filtered after
  // loading everything), so the default 7-day view stays fast and small no
  // matter how much history has accumulated. "All time" has no date bound,
  // so it's capped to the most recent ALL_TIME_READING_LIMIT readings
  // instead of ever loading the full history.
  useEffect(() => {
    const cutoff = getDateRangeCutoff(dateRange);
    const qy = cutoff
      ? query(collection(db, TEMP_COLLECTION), where("created_at", ">=", cutoff), orderBy("created_at", "desc"))
      : query(collection(db, TEMP_COLLECTION), orderBy("created_at", "desc"), limit(ALL_TIME_READING_LIMIT));
    return onSnapshot(
      qy,
      (snap) => {
        const rows = snap.docs.map((d) => {
          const data = d.data();

          const dt =
            data.measured_at?.toDate?.() ||
            data.created_at?.toDate?.() ||
            (data.datetime ? new Date(data.datetime) : null);

          return {
            id: d.id,
            datetime: dt ? dt.toISOString() : "",

            siteId: data.siteId ?? data.site ?? "",
            siteName: data.siteName ?? "",

            unitId: data.unitId ?? data.unit ?? "",
            unitName: data.unitName ?? "",
            unitType: normalizeUnitType(data.unitType ?? "fridge"),

            unitRange: data.unitRange ?? null,

            temp: data.temp ?? data.temperature ?? "",
            recordedBy: data.recordedBy ?? data.recorded_by ?? "",
            notes: data.notes ?? "",

            dateKey: data.dateKey ?? data.date_key ?? "",
            slot: data.slot ?? "",

            // archived readings are kept but not counted
            archived: data.archived === true,
            archivedAt: data.archivedAt ?? null,
            archivedBy: data.archivedBy ?? "",
            archiveReason: data.archiveReason ?? "",
            archiveNote: data.archiveNote ?? "",
            measured_at: data.measured_at ?? null,
            created_at: data.created_at ?? null,
          };
        });

        setReadings(rows);
      },
      (err) => console.error("temperature_logs subscribe error:", err)
    );
  }, [dateRange]);

  const unitsForSite = useMemo(() => {
    return units.filter((u) => u.active && u.siteId === newReading.siteId);
  }, [units, newReading.siteId]);

  const filteredUnitsForFilterBar = useMemo(() => {
    const list = units.filter((u) => u.active);
    if (siteFilter === "all") return list;
    return list.filter((u) => u.siteId === siteFilter);
  }, [units, siteFilter]);

  // Date range is now applied at the query level (see the Logs effect above)
  // — `readings` only ever contains what's already in range, so this just
  // narrows by site/unit.
  const siteUnitReadings = useMemo(() => {
    let list = [...readings];

    if (siteFilter !== "all") list = list.filter((r) => r.siteId === siteFilter);
    if (unitFilter !== "all") list = list.filter((r) => r.unitId === unitFilter);

    return list;
  }, [readings, siteFilter, unitFilter]);
  // what counts (the out-of-range banner, the latest reading of each fridge): archived readings do not
  const filteredReadings = useMemo(() => activeReadings(siteUnitReadings), [siteUnitReadings]);
  // what the table lists: the same, plus the archived ones when "Show archived" is on
  const shownReadings = showArchived ? siteUnitReadings : filteredReadings;
  const archivedCount = siteUnitReadings.length - filteredReadings.length;

  async function confirmArchive() {
    if (!archiving) return;
    setArchiving((a) => ({ ...a, busy: true, error: "" }));
    try {
      await archiveReading(archiving.reading, { reasonKey: archiving.reasonKey, note: archiving.note, actor });
      setArchiving(null);
    } catch (e) {
      setArchiving((a) => ({ ...a, busy: false, error: e?.message || "That could not be archived." }));
    }
  }
  async function restore(reading) {
    try { await restoreReading(reading, { actor }); } catch (e) { window.alert(e?.message || "That could not be restored."); }
  }

  const outOfRangeLatest = useMemo(() => {
    const latestByUnit = new Map();
    for (const r of filteredReadings) {
      if (!r.unitId) continue;
      if (!latestByUnit.has(r.unitId)) latestByUnit.set(r.unitId, r);
    }

    const bad = [];
    for (const r of latestByUnit.values()) {
      const unit = units.find((u) => u.id === r.unitId);
      const range = r.unitRange || unit?.range || null;
      const status = getStatusForReading(range, r.temp);
      if (status.label === "Out of range") bad.push(r);
    }

    return bad.sort((a, b) => new Date(b.datetime || 0) - new Date(a.datetime || 0));
  }, [filteredReadings, units]);

  const handleNewChange = (field, value) => setNewReading((prev) => ({ ...prev, [field]: value }));

  const handleSiteChangeInModal = (siteId) => {
    const firstUnit = units.find((u) => u.active && u.siteId === siteId);
    setNewReading((prev) => ({
      ...prev,
      siteId,
      unitId: firstUnit ? firstUnit.id : "",
    }));
  };

  const handlePrint = () => window.print();

  const handleSaveReading = async () => {
    setSaveError("");

    if (!newReading.datetime || !newReading.temp || !newReading.unitId) {
      setSaveError("Please fill Date & Time, Unit and Temperature.");
      return;
    }

    const measuredAt = new Date(newReading.datetime);
    if (Number.isNaN(measuredAt.getTime())) {
      setSaveError("Invalid Date & Time.");
      return;
    }

    const unit = units.find((u) => u.id === newReading.unitId);
    const site = SITES.find((s) => s.id === newReading.siteId);

    if (!unit) {
      setSaveError("Selected unit not found. Check temperature_units in Firestore.");
      return;
    }

    const dateKey = toDateKey(newReading.datetime);
    const slot = getAmPmSlot(newReading.datetime);

    // AM/PM lock per unit/day — checked against Firestore directly rather
    // than the currently-loaded `readings` list, since that list is now
    // scoped to whatever date range is selected on screen (e.g. "24h").
    // Logging a catch-up reading for an earlier day — after a bank holiday
    // or a closed weekend, say — must still correctly detect an existing
    // reading for that day even if it's outside the current view.
    const dupSnap = await getDocs(query(
      collection(db, TEMP_COLLECTION),
      where("unitId", "==", newReading.unitId),
      where("dateKey", "==", dateKey),
      where("slot", "==", slot)
    ));
    // an archived reading no longer holds the slot (that is how a wrong one is put right)
    if (dupSnap.docs.some((d) => d.data().archived !== true)) {
      setSaveError(`AM/PM lock: a ${slot} reading already exists for this unit on ${dateKey}.`);
      return;
    }

    const tempNum = Number(newReading.temp);
    if (Number.isNaN(tempNum)) {
      setSaveError("Temperature must be a number (e.g. 4.1).");
      return;
    }

    try {
      await addDocResendSafe(collection(db, TEMP_COLLECTION), {
        created_at: serverTimestamp(),
        measured_at: measuredAt,

        temp: tempNum,
        recordedBy: newReading.recordedBy || "",
        recordedByUid: newReading.recordedByUid || "",
        notes: newReading.notes || "",

        siteId: newReading.siteId,
        siteName: site?.name || siteLabel(newReading.siteId),

        unitId: newReading.unitId,
        unitName: unit?.name || "Unknown unit",
        unitType: unit?.type || "fridge",

        // snapshot unit range at time of reading
        unitRange: unit?.range || null,

        dateKey,
        slot,
        source: "manual",
      });

      setNewReading((prev) => ({
        ...prev,
        datetime: "",
        temp: "",
        recordedBy: "",
        recordedByUid: "",
        notes: "",
      }));
      setIsLogOpen(false);
    } catch (err) {
      console.error("TemperatureLog save error:", err);
      setSaveError("Failed to save reading. Check Firestore rules and try again.");
      return;
    }

    // out of range: open an incident and tell the fridge alert people, as the phone check does
    setAlertNotice("");
    if (!deskOutOfRange(tempNum, unit?.range)) return;
    try {
      const incident = await addDocResendSafe(collection(db, INCIDENTS_COLLECTION), {
        ...buildDeskIncidentDoc({ unit, temp: tempNum, recordedBy: newReading.recordedBy, actor, measuredAt }),
        openedAt: serverTimestamp(),
      });
      setAlertNotice(`${unit.name} is out of range. ${alertSentText(await sendFridgeAlert(incident.id))}`);
    } catch (err) {
      console.error("Fridge incident could not be saved", err);
      setAlertNotice(`${unit.name} is out of range. The reading was saved, but the incident could not be raised. Tell the Practice Manager now.`);
    }
  };

  return (
    <div className="space-y-6">
      {/* Actions row */}
      <div className="flex flex-wrap gap-2 justify-end">
        <Button
          variant="outline"
          className="rounded-full border-white/10 bg-slate-900/40 text-xs text-slate-200 hover:bg-slate-900/60"
          onClick={handlePrint}
        >
          <Printer className="mr-1.5 h-4 w-4" />
          Print / PDF
        </Button>

        <Button
          className="rounded-full bg-gradient-to-r from-teal-500 to-emerald-400 px-4 py-2 text-xs font-medium text-slate-950 shadow-sm hover:from-teal-400 hover:to-emerald-300"
          onClick={() => canLog && setIsLogOpen(true)}
          disabled={!canLog}
          title={!canLog ? "You don’t have permission to log temperatures." : ""}
        >
          <Plus className="mr-1.5 h-4 w-4" />
          Log Temperature
        </Button>
      </div>

      {alertNotice && (
        <Card className="border border-amber-400/40 bg-amber-500/10 p-4" role="alert">
          <div className="flex items-start justify-between gap-3 text-sm font-semibold text-amber-50">
            <span>{alertNotice}</span>
            <button type="button" className="text-xs underline" onClick={() => setAlertNotice("")}>Dismiss</button>
          </div>
        </Card>
      )}

      {/* Out-of-range banner */}
      {outOfRangeLatest.length > 0 && (
        <Card className="border border-rose-500/30 bg-rose-500/10 backdrop-blur p-4 shadow-lg">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-9 w-9 items-center justify-center rounded-2xl bg-rose-500/20 text-rose-200 border border-rose-500/20">
              <AlertTriangle className="h-5 w-5" />
            </div>
            <div className="flex-1">
              <p className="text-sm font-semibold text-rose-100">
                Temperature alert: one or more units are out of range
              </p>
              <div className="mt-3 grid gap-2 md:grid-cols-2">
                {outOfRangeLatest.slice(0, 6).map((r) => {
                  const unit = units.find((u) => u.id === r.unitId);
                  const range = r.unitRange || unit?.range;
                  return (
                    <div key={r.id} className="rounded-xl border border-rose-500/20 bg-slate-950/30 px-3 py-2">
                      <p className="text-xs font-medium text-slate-100">
                        {r.siteName || r.siteId || "Unknown site"} —{" "}
                        {r.unitName || unit?.name || r.unitId || "Unknown unit"}{" "}
                        <span className="text-slate-400">({r.unitType})</span>
                      </p>
                      <p className="text-xs text-rose-200">
                        {r.temp} °C •{" "}
                        {r.datetime ? new Date(r.datetime).toLocaleString("en-GB") : "Unknown time"}
                      </p>
                      {range ? (
                        <p className="text-[0.7rem] text-rose-100/70">
                          Range: {range.min} to {range.max}°C
                        </p>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </Card>
      )}

      {/* Filters */}
      <Card className="border border-white/10 bg-slate-900/70 backdrop-blur p-4 shadow-lg">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap gap-3">
            {/* Site filter */}
            <div className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-slate-800/80 px-3 py-1.5 text-xs text-slate-200">
              <MapPin className="h-4 w-4 text-slate-400 pointer-events-none" />
              <select
                className={SELECT_CLASS}
                value={siteFilter}
                onChange={(e) => {
                  const site = e.target.value;
                  setSiteFilter(site);
                  if (site !== "all") {
                    const stillValid = units.some((u) => u.id === unitFilter && u.siteId === site);
                    if (!stillValid) setUnitFilter("all");
                  }
                }}
              >
                <option value="all">All Sites</option>
                {Array.from(
                  new Set([...SITES.map((s) => s.id), ...units.map((u) => u.siteId).filter(Boolean)])
                ).map((sid) => (
                  <option key={sid} value={sid}>
                    {siteLabel(sid)}
                  </option>
                ))}
              </select>
              <ChevronDown className="h-3 w-3 text-slate-400 pointer-events-none" />
            </div>

            {/* Unit filter */}
            <div className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-slate-800/80 px-3 py-1.5 text-xs text-slate-200">
              <Thermometer className="h-4 w-4 text-slate-400 pointer-events-none" />
              <select className={SELECT_CLASS} value={unitFilter} onChange={(e) => setUnitFilter(e.target.value)}>
                <option value="all">All Units</option>
                {filteredUnitsForFilterBar.map((u) => (
                  <option key={u.id} value={u.id}>
                    {siteLabel(u.siteId)} — {u.name} ({u.type}) — {u.range?.min} to {u.range?.max}°C
                  </option>
                ))}
              </select>
              <ChevronDown className="h-3 w-3 text-slate-400 pointer-events-none" />
            </div>

            {/* Date range */}
            <div className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-slate-800/80 px-3 py-1.5 text-xs text-slate-200">
              <Calendar className="h-4 w-4 text-slate-400 pointer-events-none" />
              <select className={SELECT_CLASS} value={dateRange} onChange={(e) => setDateRange(e.target.value)}>
                <option value="24h">Last 24 hours</option>
                <option value="7d">Last 7 days</option>
                <option value="30d">Last 30 days</option>
                <option value="all">All time</option>
              </select>
              <ChevronDown className="h-3 w-3 text-slate-400 pointer-events-none" />
            </div>
          </div>
        </div>
      </Card>

      {/* Table */}
      <Card className="border border-white/10 bg-slate-900/60 backdrop-blur shadow-lg">
        <div className="border-b border-white/10 px-4 py-3">
          <p className="text-sm font-semibold text-slate-100">Recent Readings</p>
          <p className="mt-0.5 text-[0.7rem] text-slate-400">
            Tip: AM/PM lock is enabled (max one AM + one PM reading per unit per day).
          </p>
          {canArchive && (archivedCount > 0 || showArchived) && (
            <label className="mt-2 inline-flex items-center gap-2 text-xs text-slate-300">
              <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} /> Show archived readings ({archivedCount})
            </label>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="min-w-full text-left text-sm">
            <thead>
              <tr className="border-b border-white/10 bg-slate-900/60 text-xs font-medium text-slate-300">
                <th className="px-4 py-2">Date &amp; Time</th>
                <th className="px-4 py-2">Site</th>
                <th className="px-4 py-2">Unit</th>
                <th className="px-4 py-2">Temperature</th>
                <th className="px-4 py-2">Status</th>
                <th className="px-4 py-2">Recorded By</th>
                <th className="px-4 py-2">Notes</th>
                {canArchive && <th className="px-4 py-2 text-right">Archive</th>}
              </tr>
            </thead>
            <tbody>
              {shownReadings.length === 0 ? (
                <tr>
                  <td colSpan={canArchive ? 8 : 7} className="px-4 py-8 text-center text-xs text-slate-400">
                    No temperature readings found. Click{" "}
                    <span className="font-medium text-slate-200">"Log Temperature"</span> to add one.
                  </td>
                </tr>
              ) : (
                shownReadings.map((r) => {
                  const unit = units.find((u) => u.id === r.unitId);
                  const range = r.unitRange || unit?.range || null;
                  const status = getStatusForReading(range, r.temp);
                  const dt = r.datetime ? new Date(r.datetime) : null;

                  return (
                    <tr key={r.id} className={`border-b border-white/10 last:border-0 ${isArchived(r) ? "opacity-60" : ""}`}>
                      <td className="px-4 py-2 text-xs text-slate-200">
                        {dt
                          ? dt.toLocaleString("en-GB", {
                              day: "2-digit",
                              month: "short",
                              year: "numeric",
                              hour: "2-digit",
                              minute: "2-digit",
                            })
                          : "—"}{" "}
                        {r.slot ? <span className="text-slate-400">({r.slot})</span> : null}
                      </td>
                      <td className="px-4 py-2 text-xs text-slate-200">
                        {r.siteName || siteLabel(r.siteId) || "—"}
                      </td>
                      <td className="px-4 py-2 text-xs text-slate-200">
                        {(r.unitName || unit?.name || r.unitId || "—")}{" "}
                        <span className="text-slate-400">({r.unitType})</span>
                        {range ? (
                          <div className="text-[0.7rem] text-slate-400">
                            Range: {range.min} to {range.max}°C
                          </div>
                        ) : null}
                      </td>
                      <td className="px-4 py-2 text-xs text-slate-200">{r.temp} °C</td>
                      <td className="px-4 py-2 text-xs">
                        <span className={status.className}>{status.label}</span>
                      </td>
                      <td className="px-4 py-2 text-xs text-slate-200">{r.recordedBy || "—"}</td>
                      <td className="px-4 py-2 text-xs text-slate-200">
                        {r.notes || "—"}
                        {isArchived(r) && <div className="mt-1 text-[0.7rem] font-semibold text-amber-300">{archivedLine(r)}</div>}
                      </td>
                      {canArchive && (
                        <td className="px-4 py-2 text-right">
                          {isArchived(r) ? (
                            <button type="button" onClick={() => restore(r)} className="inline-flex items-center gap-1 rounded-lg border border-white/15 px-2 py-1 text-[0.7rem] text-slate-200 hover:bg-white/10" title="Bring this reading back">
                              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" /> Restore
                            </button>
                          ) : (
                            <button type="button" onClick={() => setArchiving({ reading: r, reasonKey: "", note: "", busy: false, error: "" })} className="rounded-lg border border-white/15 p-1.5 text-slate-300 hover:bg-rose-500/20 hover:text-rose-200" title="Archive this reading (with a reason). It is kept on record, not deleted." aria-label="Archive this reading">
                              <Trash2 className="h-4 w-4" aria-hidden="true" />
                            </button>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {archiving && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur" role="dialog" aria-modal="true" aria-label="Archive this reading">
          <div className="w-full max-w-md rounded-2xl border border-white/10 bg-slate-900/95 p-5 shadow-2xl">
            <h2 className="text-sm font-semibold text-slate-50">Archive this reading</h2>
            <p className="mt-1 text-xs text-slate-300">
              {archiving.reading.unitName || "Fridge"}, {archiving.reading.temp} °C{archiving.reading.dateKey ? ", " + archiving.reading.dateKey : ""}{archiving.reading.slot ? " (" + archiving.reading.slot + ")" : ""}.
              It is taken out of the list, today's status and the reports, but kept on record with who archived it and why. It is not deleted, and can be restored.
            </p>
            <fieldset className="mt-3 space-y-1.5">
              <legend className="text-xs font-semibold text-slate-200">Why? (required)</legend>
              {ARCHIVE_REASONS.map((r) => (
                <label key={r.key} className="flex items-center gap-2 text-xs text-slate-100">
                  <input type="radio" name="archive-reason" checked={archiving.reasonKey === r.key} onChange={() => setArchiving((a) => ({ ...a, reasonKey: r.key, error: "" }))} /> {r.label}
                </label>
              ))}
            </fieldset>
            {archiving.reasonKey === "other" && (
              <textarea value={archiving.note} maxLength={200} rows={2} onChange={(e) => setArchiving((a) => ({ ...a, note: e.target.value }))} placeholder="What was the reason?" className="mt-2 w-full rounded-lg border border-white/15 bg-slate-950/60 px-2 py-1.5 text-xs text-slate-100" />
            )}
            {archiving.error && <p className="mt-2 text-xs font-semibold text-rose-300" role="alert">{archiving.error}</p>}
            <div className="mt-4 flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setArchiving(null)} disabled={archiving.busy}>Cancel</Button>
              <Button type="button" onClick={confirmArchive} disabled={archiving.busy || !archiving.reasonKey}>{archiving.busy ? "Archiving…" : "Archive reading"}</Button>
            </div>
          </div>
        </div>
      )}

      {/* Log Temperature modal */}
      {isLogOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur">
          <div className="w-full max-w-md rounded-2xl border border-white/10 bg-slate-900/95 p-5 shadow-2xl max-h-[calc(100dvh-2rem)] overflow-y-auto">
            <h2 className="text-sm font-semibold text-slate-50">Log temperature</h2>

            {saveError && (
              <div className="mt-3 rounded-xl border border-rose-500/20 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                {saveError}
              </div>
            )}

            <div className="mt-4 space-y-3 text-sm">
              <div>
                <label className="text-xs text-slate-300">Date &amp; time</label>
                <input
                  type="datetime-local"
                  className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
                  value={newReading.datetime}
                  onChange={(e) => handleNewChange("datetime", e.target.value)}
                />
                {newReading.datetime && (
                  <p className="mt-1 text-[0.7rem] text-slate-500">
                    Slot: <span className="text-slate-300">{getAmPmSlot(newReading.datetime)}</span>{" "}
                    (AM/PM lock enabled)
                  </p>
                )}
              </div>

              <div>
                <label className="text-xs text-slate-300">Site</label>
                <select
                  className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100
                             [&>option]:bg-slate-900 [&>option]:text-slate-100 [&>option:hover]:bg-slate-700"
                  value={newReading.siteId}
                  onChange={(e) => handleSiteChangeInModal(e.target.value)}
                >
                  {Array.from(
                    new Set([...SITES.map((s) => s.id), ...units.map((u) => u.siteId).filter(Boolean)])
                  ).map((sid) => (
                    <option key={sid} value={sid}>
                      {siteLabel(sid)}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="text-xs text-slate-300">Unit (fridge/freezer)</label>
                <select
                  className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100
                             [&>option]:bg-slate-900 [&>option]:text-slate-100 [&>option:hover]:bg-slate-700"
                  value={newReading.unitId}
                  onChange={(e) => handleNewChange("unitId", e.target.value)}
                >
                  {unitsForSite.length === 0 ? (
                    <option value="">No units found for this site (check temperature_units)</option>
                  ) : (
                    unitsForSite.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name} ({u.type}) — {u.range?.min} to {u.range?.max}°C
                      </option>
                    ))
                  )}
                </select>
              </div>

              <div>
                <label className="text-xs text-slate-300">Temperature (°C)</label>
                <Input
                  value={newReading.temp}
                  onChange={(e) => handleNewChange("temp", e.target.value)}
                  placeholder="e.g. 4.1"
                />
              </div>

              <StaffPicker
                id="reading-recorded-by"
                label="Recorded by"
                value={{ uid: newReading.recordedByUid }}
                onChange={(person) => setNewReading((prev) => ({ ...prev, recordedBy: person.name, recordedByUid: person.uid }))}
              />

              <div>
                <label className="text-xs text-slate-300">Notes</label>
                <Input
                  value={newReading.notes}
                  onChange={(e) => handleNewChange("notes", e.target.value)}
                  placeholder="Optional"
                />
              </div>
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                className="rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-200"
                onClick={() => {
                  setSaveError("");
                  setIsLogOpen(false);
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                className="rounded-xl bg-gradient-to-r from-teal-500 to-emerald-400 px-3 py-1.5 text-xs font-medium text-slate-950"
                onClick={handleSaveReading}
              >
                Save reading
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* =========================================================
   TAB: Temperature Incidents (with in-app Resolve modal)
   ========================================================= */

function TemperatureIncidentsTab() {
  const [units, setUnits] = useState([]);
  const [incidents, setIncidents] = useState([]);
  const [actionId, setActionId] = useState(null); // an incident being acted on (quarantine, stock, clear)
  const [alertNotice, setAlertNotice] = useState("");
  const { user: signedInUser, displayName: signedInName } = useAuth();

  const [siteFilter, setSiteFilter] = useState("__ALL__");
  const [statusFilter, setStatusFilter] = useState("open"); // open | resolved | all

  const [isOpenModal, setIsOpenModal] = useState(false);
  const [modalError, setModalError] = useState("");

  // ✅ Resolve modal state (NO window.prompt)
  const [resolveOpen, setResolveOpen] = useState(false);
  const [resolveTarget, setResolveTarget] = useState(null);
  const [resolveBy, setResolveBy] = useState({ uid: "", name: "" });
  const [resolveNotes, setResolveNotes] = useState("");
  const [resolveErr, setResolveErr] = useState("");

  const [newIncident, setNewIncident] = useState({
    unitId: "",
    observedTemp: "",
    summary: "",
    details: "",
    actionsTaken: "",
    quarantined: false,
    discarded: false,
    movedToBackupUnit: false,
    stockNotes: "",
    openedBy: "",
    openedByUid: "",
  });

  // Load units
  useEffect(() => {
    const qy = query(collection(db, UNITS_COLLECTION), orderBy("site", "asc"));
    return onSnapshot(
      qy,
      (snap) => {
        const rows = snap.docs.map((d) => {
          const data = d.data();
          const type = normalizeUnitType(data.unitType);
          const fallback = DEFAULT_RANGES[type] || DEFAULT_RANGES.fridge;

          const min = safeNumber(data.rangeMin);
          const max = safeNumber(data.rangeMax);

          return {
            id: d.id,
            siteId: data.site ?? data.siteId ?? "",
            name: data.unitName ?? data.name ?? d.id,
            type,
            active: data.active !== false,
            range: {
              min: min !== null ? min : fallback.min,
              max: max !== null ? max : fallback.max,
            },
          };
        });

        rows.sort((a, b) => {
          const s = String(a.siteId).localeCompare(String(b.siteId));
          if (s !== 0) return s;
          return String(a.name).localeCompare(String(b.name));
        });

        setUnits(rows);

        // Default unit selection
        setNewIncident((prev) => {
          if (prev.unitId && rows.some((u) => u.id === prev.unitId)) return prev;
          const first = rows.find((u) => u.active) || rows[0];
          return { ...prev, unitId: first?.id || "" };
        });
      },
      (err) => console.error("temperature_units subscribe error:", err)
    );
  }, []);

  // Load incidents
  useEffect(() => {
    const qy = query(collection(db, INCIDENTS_COLLECTION), orderBy("openedAt", "desc"));
    return onSnapshot(
      qy,
      (snap) => {
        const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        setIncidents(rows);
      },
      (err) => console.error("temperature_incidents subscribe error:", err)
    );
  }, []);

  const siteOptions = useMemo(() => {
    const vals = Array.from(new Set(units.map((u) => u.siteId).filter(Boolean)));
    vals.sort((a, b) => a.localeCompare(b));
    return [
      { value: "__ALL__", label: "All Sites" },
      ...vals.map((v) => ({ value: v, label: siteLabel(v) })),
    ];
  }, [units]);

  const filteredIncidents = useMemo(() => {
    return incidents.filter((i) => {
      const siteOk = siteFilter === "__ALL__" ? true : String(i.siteId || "") === siteFilter;
      const statusOk = statusFilter === "all" ? true : String(i.status || "open") === statusFilter;
      return siteOk && statusOk;
    });
  }, [incidents, siteFilter, statusFilter]);

  const openCount = useMemo(
    () => incidents.filter((i) => String(i.status || "open") === "open").length,
    [incidents]
  );
  const resolvedCount = useMemo(
    () => incidents.filter((i) => String(i.status || "open") === "resolved").length,
    [incidents]
  );

  const handleNewChange = (field, value) => setNewIncident((p) => ({ ...p, [field]: value }));

  const resetModal = () => {
    setModalError("");
    setNewIncident((prev) => ({
      ...prev,
      observedTemp: "",
      summary: "",
      details: "",
      actionsTaken: "",
      quarantined: false,
      discarded: false,
      movedToBackupUnit: false,
      stockNotes: "",
      openedBy: "",
      openedByUid: "",
    }));
  };

  const createIncident = async () => {
    setModalError("");

    const unit = units.find((u) => u.id === newIncident.unitId);
    if (!unit) return setModalError("Please select a unit.");
    if (!newIncident.summary.trim()) return setModalError("Please add a short summary.");

    const tempNum = newIncident.observedTemp === "" ? null : Number(newIncident.observedTemp);
    if (newIncident.observedTemp !== "" && Number.isNaN(tempNum)) {
      return setModalError("Observed temperature must be a number.");
    }

    try {
      const incident = await addDocResendSafe(collection(db, INCIDENTS_COLLECTION), {
        unitId: unit.id,
        unitName: unit.name,
        unitType: unit.type,
        siteId: unit.siteId || "",
        expectedRange: unit.range,

        observedTemp: tempNum,

        summary: newIncident.summary.trim(),
        details: newIncident.details.trim(),

        actionsTaken: newIncident.actionsTaken.trim(),
        affectedStock: {
          quarantined: !!newIncident.quarantined,
          discarded: !!newIncident.discarded,
          movedToBackupUnit: !!newIncident.movedToBackupUnit,
          stockNotes: newIncident.stockNotes.trim(),
        },

        status: "open",
        openedAt: serverTimestamp(),
        openedBy: newIncident.openedBy.trim() || signedInName || "",
        // the signed-in person sends the alert (the server checks it); the person picked is kept beside it
        openedByUid: signedInUser?.uid || "",
        reportedByUid: newIncident.openedByUid || "",

        resolvedAt: null,
        resolvedBy: null,
        resolutionNotes: "",
      });

      resetModal();
      setIsOpenModal(false);
      setAlertNotice(alertSentText(await sendFridgeAlert(incident.id)));
    } catch (e) {
      console.error("Create incident error:", e);
      setModalError("Failed to create incident. Check Firestore rules.");
    }
  };

  // ✅ Open resolve modal
  const openResolve = (incident) => {
    setResolveErr("");
    setResolveTarget(incident);
    setResolveBy({ uid: "", name: "" });
    setResolveNotes("");
    setResolveOpen(true);
  };

  // ✅ Submit resolve
  const submitResolve = async () => {
    setResolveErr("");

    if (!resolveTarget?.id) return setResolveErr("No incident selected.");
    if (!resolveNotes.trim()) return setResolveErr("Please add resolution notes.");

    try {
      await updateDoc(doc(db, INCIDENTS_COLLECTION, resolveTarget.id), {
        status: "resolved",
        resolvedAt: serverTimestamp(),
        resolvedBy: resolveBy.name || "",
        resolvedByUid: resolveBy.uid || "",
        resolutionNotes: resolveNotes.trim(),
      });

      setResolveOpen(false);
      setResolveTarget(null);
    } catch (e) {
      console.error("Resolve incident error:", e);
      setResolveErr("Could not resolve incident. Check permissions/rules.");
    }
  };

  const reopenIncident = async (incidentId) => {
    if (!window.confirm("Re-open this incident?")) return;
    try {
      await updateDoc(doc(db, INCIDENTS_COLLECTION, incidentId), {
        status: "open",
        resolvedAt: null,
        resolvedBy: null,
        resolutionNotes: "",
      });
    } catch (e) {
      console.error("Reopen incident error:", e);
      alert("Could not re-open incident. Check permissions/rules.");
    }
  };

  return (
    <div className="space-y-6">
      {/* Header row */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-rose-500/15 text-rose-200 border border-white/10">
            <AlertTriangle className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-xl font-semibold text-slate-100">Incidents</h2>
            <p className="text-sm text-slate-400">Log out-of-range events and track resolution.</p>
          </div>
        </div>

        <Button
          className="rounded-full bg-gradient-to-r from-rose-400 to-amber-300 px-4 py-2 text-xs font-medium text-slate-950 shadow-sm hover:from-rose-300 hover:to-amber-200"
          onClick={() => setIsOpenModal(true)}
        >
          <Plus className="mr-1.5 h-4 w-4" />
          New Incident
        </Button>
      </div>

      {alertNotice && (
        <Card className="border border-amber-400/40 bg-amber-500/10 p-4" role="alert">
          <div className="flex items-start justify-between gap-3 text-sm font-semibold text-amber-50">
            <span>{alertNotice}</span>
            <button type="button" className="text-xs underline" onClick={() => setAlertNotice("")}>Dismiss</button>
          </div>
        </Card>
      )}

      {/* Mini stats */}
      <div className="grid gap-3 sm:grid-cols-2">
        <Card className="border border-white/10 bg-slate-900/60 p-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-rose-500/15 text-rose-200 border border-white/10">
              <AlertTriangle className="h-5 w-5" />
            </div>
            <div>
              <div className="text-xl font-semibold text-slate-100">{openCount}</div>
              <div className="text-xs text-slate-400">Open</div>
            </div>
          </div>
        </Card>

        <Card className="border border-white/10 bg-slate-900/60 p-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-emerald-500/15 text-emerald-200 border border-white/10">
              <CheckCircle className="h-5 w-5" />
            </div>
            <div>
              <div className="text-xl font-semibold text-slate-100">{resolvedCount}</div>
              <div className="text-xs text-slate-400">Resolved</div>
            </div>
          </div>
        </Card>
      </div>

      {/* Filters */}
      <Card className="border border-white/10 bg-slate-900/70 backdrop-blur p-4 shadow-lg">
        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-slate-800/70 px-3 py-2 text-xs text-slate-200">
            <MapPin className="h-4 w-4 text-slate-400 pointer-events-none" />
            <select className={SELECT_CLASS} value={siteFilter} onChange={(e) => setSiteFilter(e.target.value)}>
              {siteOptions.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
            <ChevronDown className="h-3 w-3 text-slate-400 pointer-events-none" />
          </div>

          <div className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-slate-800/70 px-3 py-2 text-xs text-slate-200">
            <CheckCircle className="h-4 w-4 text-slate-400 pointer-events-none" />
            <select className={SELECT_CLASS} value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="open">Open</option>
              <option value="resolved">Resolved</option>
              <option value="all">All</option>
            </select>
            <ChevronDown className="h-3 w-3 text-slate-400 pointer-events-none" />
          </div>
        </div>
      </Card>

      {/* List */}
      <Card className="border border-white/10 bg-slate-900/60 backdrop-blur shadow-lg">
        <div className="border-b border-white/10 px-4 py-3">
          <p className="text-sm font-semibold text-slate-100">Incidents</p>
        </div>

        <div className="divide-y divide-white/10">
          {filteredIncidents.length === 0 ? (
            <div className="px-4 py-10 text-center text-xs text-slate-400">No incidents match the current filters.</div>
          ) : (
            filteredIncidents.map((i) => {
              const status = String(i.status || "open");
              const range = i.expectedRange || null;

              return (
                <div key={i.id} className="px-4 py-4">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={
                            status === "open"
                              ? "inline-flex items-center rounded-full border border-rose-500/20 bg-rose-500/15 px-2 py-0.5 text-[11px] text-rose-200"
                              : "inline-flex items-center rounded-full border border-emerald-500/20 bg-emerald-500/15 px-2 py-0.5 text-[11px] text-emerald-200"
                          }
                        >
                          {status === "open" ? "OPEN" : "RESOLVED"}
                        </span>

                        <span className="text-xs font-semibold text-slate-100 truncate">{i.summary || "Incident"}</span>
                      </div>

                      <div className="mt-1 text-xs text-slate-300">
                        <span className="font-medium">{siteLabel(i.siteId)}</span> —{" "}
                        <span className="text-slate-100">{i.unitName || i.unitId}</span>{" "}
                        <span className="text-slate-400">({i.unitType || "unit"})</span>
                      </div>

                      <div className="mt-1 text-[0.7rem] text-slate-400">
                        Opened: {formatDateTime(i.openedAt)} {i.openedBy ? `• ${i.openedBy}` : ""}
                      </div>

                      <div className="mt-2 grid gap-2 sm:grid-cols-2">
                        <Card className="border border-white/10 bg-slate-950/30 p-3">
                          <div className="flex items-center gap-2 text-xs text-slate-200">
                            <Thermometer className="h-4 w-4 text-slate-400" />
                            Observed:{" "}
                            <span className="text-slate-100 font-semibold">
                              {i.observedTemp === null || i.observedTemp === undefined
                                ? "—"
                                : `${i.observedTemp} °C`}
                            </span>
                          </div>
                          {range ? (
                            <div className="mt-1 text-[0.7rem] text-slate-400">
                              Expected: {range.min} to {range.max} °C
                            </div>
                          ) : null}
                        </Card>

                        <Card className="border border-white/10 bg-slate-950/30 p-3">
                          <div className="text-xs font-medium text-slate-100">Affected stock</div>
                          <div className="mt-1 text-[0.7rem] text-slate-400">
                            {i.affectedStock?.quarantined ? "• Quarantined " : ""}
                            {i.affectedStock?.discarded ? "• Discarded " : ""}
                            {i.affectedStock?.movedToBackupUnit ? "• Moved " : ""}
                            {!i.affectedStock?.quarantined &&
                            !i.affectedStock?.discarded &&
                            !i.affectedStock?.movedToBackupUnit
                              ? "None recorded"
                              : ""}
                          </div>
                        </Card>
                      </div>

                      {i.details ? (
                        <div className="mt-2 text-xs text-slate-200 whitespace-pre-wrap">{i.details}</div>
                      ) : null}

                      {i.actionsTaken ? (
                        <div className="mt-2 text-xs text-slate-200">
                          <span className="text-slate-400">Actions:</span>{" "}
                          <span className="whitespace-pre-wrap">{i.actionsTaken}</span>
                        </div>
                      ) : null}

                      {status === "resolved" ? (
                        <div className="mt-2 text-xs text-emerald-200">
                          <span className="text-slate-400">Resolved:</span> {formatDateTime(i.resolvedAt)}{" "}
                          {i.resolvedBy ? `• ${i.resolvedBy}` : ""}
                          {i.resolutionNotes ? (
                            <div className="mt-1 text-xs text-slate-200 whitespace-pre-wrap">{i.resolutionNotes}</div>
                          ) : null}
                        </div>
                      ) : null}
                    </div>

                    <div className="flex gap-2 shrink-0">
                      {status === "open" ? (
                        <Button
                          className="rounded-full bg-rose-500 text-white hover:bg-rose-400 text-xs"
                          onClick={() => setActionId(i.id)}
                        >
                          {isQuarantined(i) ? "Quarantined: manage" : "Take action"}
                        </Button>
                      ) : null}
                      {status === "open" ? (
                        <Button
                          className="rounded-full bg-emerald-400 text-slate-950 hover:bg-emerald-300 text-xs"
                          onClick={() => openResolve(i)}
                        >
                          <CheckCircle className="mr-1.5 h-4 w-4" />
                          Resolve
                        </Button>
                      ) : (
                        <Button
                          variant="outline"
                          className="rounded-full border-white/10 bg-slate-900/40 text-xs text-slate-200 hover:bg-slate-900/60"
                          onClick={() => reopenIncident(i.id)}
                        >
                          Re-open
                        </Button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </Card>

      {/* New Incident modal */}
      {isOpenModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur">
          <div className="w-full max-w-lg rounded-2xl border border-white/10 bg-slate-900/95 p-5 shadow-2xl max-h-[calc(100dvh-2rem)] overflow-y-auto">
            <div className="flex items-start justify-between">
              <h3 className="text-sm font-semibold text-slate-100">New incident</h3>
              <button
                className="text-slate-400 hover:text-slate-200"
                onClick={() => {
                  resetModal();
                  setIsOpenModal(false);
                }}
              >
                ✕
              </button>
            </div>

            {modalError && (
              <div className="mt-3 rounded-xl bg-rose-500/10 border border-rose-500/20 px-3 py-2 text-xs text-rose-200">
                {modalError}
              </div>
            )}

            <div className="mt-4 space-y-3 text-sm">
              <div>
                <label className="text-xs text-slate-300">Unit</label>
                <select
                  className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100
                             [&>option]:bg-slate-900 [&>option]:text-slate-100 [&>option:hover]:bg-slate-700"
                  value={newIncident.unitId}
                  onChange={(e) => handleNewChange("unitId", e.target.value)}
                >
                  {units.filter((u) => u.active).map((u) => (
                    <option key={u.id} value={u.id}>
                      {siteLabel(u.siteId)} — {u.name} ({u.type})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="text-xs text-slate-300">Observed temperature (optional)</label>
                <Input
                  value={newIncident.observedTemp}
                  onChange={(e) => handleNewChange("observedTemp", e.target.value)}
                  placeholder="e.g. 12.5"
                />
              </div>

              <div>
                <label className="text-xs text-slate-300">Summary</label>
                <Input
                  value={newIncident.summary}
                  onChange={(e) => handleNewChange("summary", e.target.value)}
                  placeholder="Short title"
                />
              </div>

              <div>
                <label className="text-xs text-slate-300">Details</label>
                <textarea
                  className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
                  rows={3}
                  value={newIncident.details}
                  onChange={(e) => handleNewChange("details", e.target.value)}
                />
              </div>

              <div>
                <label className="text-xs text-slate-300">Actions taken</label>
                <textarea
                  className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
                  rows={3}
                  value={newIncident.actionsTaken}
                  onChange={(e) => handleNewChange("actionsTaken", e.target.value)}
                />
              </div>

              <StaffPicker
                id="incident-opened-by"
                label="Opened by"
                value={{ uid: newIncident.openedByUid }}
                onChange={(person) => setNewIncident((p) => ({ ...p, openedBy: person.name, openedByUid: person.uid }))}
              />
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <Button
                variant="outline"
                className="rounded-full border-white/10 bg-slate-900/40 text-xs text-slate-200 hover:bg-slate-900/60"
                onClick={() => {
                  resetModal();
                  setIsOpenModal(false);
                }}
              >
                Cancel
              </Button>

              <Button
                className="rounded-full bg-rose-400 text-slate-950 hover:bg-rose-300 text-xs"
                onClick={createIncident}
              >
                Create
              </Button>
            </div>
          </div>
        </div>
      )}

      {actionId && <FridgeIncidentSheet incidentId={actionId} onClose={() => setActionId(null)} />}

      {/* ✅ Resolve modal */}
      {resolveOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur">
          <div className="w-full max-w-lg rounded-2xl border border-white/10 bg-slate-900/95 p-5 shadow-2xl max-h-[calc(100dvh-2rem)] overflow-y-auto">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-50">Resolve incident</h2>
                <p className="mt-0.5 text-[0.7rem] text-slate-400">{resolveTarget?.summary || "Incident"}</p>
              </div>
              <button
                type="button"
                className="rounded-xl border border-white/10 bg-slate-900/40 p-2 text-slate-200 hover:bg-slate-900/60"
                onClick={() => {
                  setResolveOpen(false);
                  setResolveTarget(null);
                  setResolveErr("");
                }}
                aria-label="Close"
              >
                ✕
              </button>
            </div>

            {resolveErr && (
              <div className="mt-3 rounded-xl border border-rose-500/20 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                {resolveErr}
              </div>
            )}

            <div className="mt-4 space-y-3">
              <StaffPicker id="incident-resolved-by" label="Resolved by" value={resolveBy} onChange={setResolveBy} />

              <div>
                <label className="text-xs text-slate-300">Resolution notes (required)</label>
                <textarea
                  className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
                  rows={4}
                  value={resolveNotes}
                  onChange={(e) => setResolveNotes(e.target.value)}
                  placeholder="What was done / outcome?"
                />
              </div>
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <Button
                variant="outline"
                className="rounded-full border-white/10 bg-slate-900/40 text-xs text-slate-200 hover:bg-slate-900/60"
                onClick={() => {
                  setResolveOpen(false);
                  setResolveTarget(null);
                  setResolveErr("");
                }}
              >
                Cancel
              </Button>

              <Button
                className="rounded-full bg-emerald-400 text-slate-950 hover:bg-emerald-300 text-xs"
                onClick={submitResolve}
              >
                Resolve
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

