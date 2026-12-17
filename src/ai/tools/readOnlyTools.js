import { Timestamp, collection, doc, getDoc, getDocs, limit, orderBy, query, where } from 'firebase/firestore';
import { caseOutsideLine, concernsOverviewAnswer, lastCheckAnswer, lastLoginAnswer, sarOverviewAnswer, waterTempsAnswer, whoIsInAnswer } from '@/ai/management/managementAsk';
import { dueNowAnswer, incidentsAnswer, patStatusAnswer } from '@/ai/management/complianceAsk';
import { isOpen as incidentIsOpen, isPanelFault } from '@/modules/compliance/complianceIncidents';
import { CONCERN_STEPS_COLLECTION } from '@/modules/governance/services/concernService';
import { sarDue } from '@/modules/governance/sarClock';
import { summariseUsers } from '@/lib/usageReport';
import { httpsCallable } from 'firebase/functions';
import { db, functions } from '@/lib/firebase';
import { getFacilitiesSnapshot } from '@/modules/facilities/services/facilitiesStore';
import { listEquipment } from '@/modules/equipment/services/equipmentRegistry';
import { buildOperationsTimeline, changesSince } from '@/operations/engine/operationsTimeline';
import { getOperationsSummary } from '@/operations/tools/operationsSummaryTool';
import { registerTool } from './toolRegistry';
import { getLatestCheck, listActiveSites, listAnaphylaxisBoxes, listEmergencyAssets } from '@/lib/checklistsFirestore';
import { loadSpaceRegistry } from '@/modules/sense/services/sharedSpaceRegistry';
import { getOperationalEscalations } from '@/operations/escalations/operationalEscalationService';
import { createReconciliationProposal } from '@/orb/GovernedActionStore';
import { CONCERNS_COLLECTION, daysUntilDate as concernDaysUntil, friendly, getDeadlineTone } from '@/modules/governance/services/concernService';
import { SAR_CHECKLIST, SAR_COLLECTION, daysUntilDate as sarDaysUntil, getSarDeadlineTone, getStatusLabel, sarStatusLabel } from '@/modules/governance/services/sarService';
import { normalizeStockItemCategory } from '@/services/stockService';
import { STOCK_CATEGORIES, categoryLabel as taxonomyCategoryLabel, subcategoryLabel as taxonomySubcategoryLabel } from '@/data/stockCategories';
import { orbKnowledgeStore } from '@/orb/OrbKnowledgeStore';
import { CAPABILITY_CATALOG, ROLE_TEMPLATES, hasCapability } from '@/core/identity/capabilities';
import { describeSource, findHelp, formatHelpAnswer, relatedQuestions, sampleQuestions } from '@/ai/help/helpSearch';
import { buildLocateResult, buildReorderDraft, buildTeamDraft } from '@/ai/stock/stockTools';
import { needsCleaning } from '@/lib/cleaningFrequency';
import { buildSeAnswer } from '@/ai/governance/seAnswers';
import { signoffAnswer, signoffReply } from '@/ai/me/signoffs';
import { concernNext, myCasesNext, sarNext } from '@/ai/governance/nextSteps';
import { describeAbilities } from '@/ai/capabilities';
import { overtimeReply } from '@/ai/me/overtime';
import { certificatesAnswer, coshhAnswer, laptopsAnswer, trainingOverdueAnswer, wasteAnswer } from '@/ai/compliance/extras';
import { normaliseCertificate } from '@/modules/certificates/certificates';
import { normaliseSubstance } from '@/modules/coshh/coshh';
import { normaliseConsignment } from '@/modules/waste/waste';
import { buildSeReportDraft } from '@/ai/governance/seDraft';
import { buildAnyUseDraft } from '@/ai/stock/stockUse';
import { buildStockInDraft } from '@/ai/stock/stockIn';
import { buildStockCountDraft } from '@/ai/stock/stockCount';
import { buildExpiredDraft } from '@/ai/stock/expiryRound';
import { buildReminderDraft } from '@/ai/reminders/reminders';
import { resolveNavigation } from '@/ai/navigation/navigate';
import { BRIEFING_SECTIONS, composeBriefing, headlineOf, needsAttention } from '@/ai/briefing/briefing';
import { executeApprovedTool } from './toolExecutor';
import { dateKeyOf, expectedFridges, fridgeChecksAnswer, normaliseUnit } from '@/mobile/fridgeCheck';
import { buildPersonMessageDraft, parsePersonMessage } from '@/ai/people/personMessage';
import { ensureMedicineNames } from '@/ai/stock/medicineNamesLoader';
import { setProtectedWords } from '@/ai/stock/medicineNames';
import { loadVisibleSe } from '@/modules/governance/services/seService';
import { normaliseOrbScope } from '@/lib/orbScope';
import { listStaffDirectory } from '@/services/staffDirectoryService';
import { myCountsAnswer, myShiftsAnswer, swapCandidates, swapReply, whoIsOnAnswer } from '@/ai/rota/rotaAsk';
import { askRota } from '@/modules/rota/rotaTeamService';
import { explainPage } from '@/ai/pageGuide';
import { journeyReply, leaveAnswer, mileageAnswer, timesheetAnswer, timesheetSendReply, trainingAnswer } from '@/ai/me/myAdmin';
import { cleanYearSettings, leaveYearFor } from '@/modules/leave/leaveEntitlement';
import { placeOptions, dateKey as dayKey } from '@/modules/mileage/mileage';
import { daysUntilExpiry, expiryStatus, expiryWindowDays, normaliseExpirySettings, stockLevelStatus, summariseStockAlerts } from '@/lib/stockAlerts';
import {
  alertsAnswer, categoryAnswer, cleaningAnswer, coldChainOverview, coldChainUnitAnswer, complianceAnswer, expiryAnswer, lowStockAnswer,
  maintenanceAnswer, operationsAnswer, quickNotesAnswer, spacesAnswer, stockOverview, stockSearchAnswer, tasksAnswer, timelineAnswer, usersAnswer,
} from './answerWording';

const nowLabel = () => new Date().toLocaleString('en-GB');
const source = (title, detail, type = 'module') => ({ title, detail, type });
const activeItems = (docs) => docs.map((d) => ({ id: d.id, ...d.data() })).filter((item) => !item.archived_at);
const itemLabel = (item) => [item.name, item.strength, item.form].filter(Boolean).join(' ');

// The practice's own expiry windows (Settings > Alerts), the same ones the Alerts page and
// the stock cards use, so the Orb and the app never disagree about what is "close to expiry".
async function readExpirySettings() {
  try {
    const snap = await getDoc(doc(db, 'settings', 'alerts'));
    return normaliseExpirySettings(snap.exists() ? snap.data() : null);
  } catch {
    return normaliseExpirySettings(null);
  }
}

// Stock sorted into out / low / expired / close to expiry by those shared rules.
function stockPicture(items, settings, now = new Date()) {
  const rows = items.map((item) => {
    const categoryId = normalizeStockItemCategory(item).category;
    return { item, categoryId, level: stockLevelStatus(item), expiry: expiryStatus(item, { categoryId, settings, now }), days: daysUntilExpiry(item, now) };
  });
  const shape = (row) => ({ label: itemLabel(row.item), current: Number(row.item.current_stock || 0), min: Number(row.item.min_stock || 0), days: row.days, expiry: row.item.expiry_date || null, status: row.level });
  const byDays = (a, b) => (a.days ?? 0) - (b.days ?? 0);
  return {
    rows,
    out: rows.filter((r) => r.level === 'out').map(shape),
    low: rows.filter((r) => r.level === 'low').map(shape).sort((a, b) => (a.current - a.min) - (b.current - b.min)),
    expired: rows.filter((r) => r.expiry === 'expired').map(shape).sort(byDays),
    soon: rows.filter((r) => r.expiry === 'soon').map(shape).sort(byDays),
    shape,
  };
}

async function readStock() {
  const snap = await getDocs(collection(db, 'stock_items'));
  const items = activeItems(snap.docs);
  setProtectedWords(items); // the shelf's own words are never second-guessed when matching medicine names
  return items;
}

// Cleaning/stocking status lives in room_operational/cleaning_logs now (see
// cleaningRecordService.js), not on the facilities/space-registry snapshot —
// Orb needs a live one-shot read of both to answer cleaning questions
// correctly, and to build the rooms context the Operations engine expects.
async function readRoomOperational() {
  const snap = await getDocs(collection(db, 'room_operational'));
  const map = {};
  snap.docs.forEach((row) => { map[row.id] = row.data(); });
  return map;
}

async function readCleaningLogs() {
  const snap = await getDocs(collection(db, 'cleaning_logs'));
  return snap.docs.map((row) => ({ id: row.id, ...row.data() }));
}

async function buildRoomsContext() {
  const [operational, logs] = await Promise.all([readRoomOperational(), readCleaningLogs()]);
  return { operational, logs, loading: false };
}

function cleanedAtDate(value) {
  if (!value) return null;
  if (typeof value?.toDate === 'function') return value.toDate();
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function isExpiringWithin(value, days = 60) {
  if (!value) return false;
  const expiry = new Date(`${value}T23:59:59`);
  if (Number.isNaN(expiry.getTime())) return false;
  const diff = expiry.getTime() - Date.now();
  return diff >= 0 && diff <= days * 86400000;
}

export function registerApprovedReadOnlyTools() {
  const registerClinicalReadinessTool = ({ id, label, collectionName, listEntities, route }) => registerTool({
    id, label, requiredCapability: 'inventory.kits',
    async execute({ mode = 'status' } = {}) {
      const entities = await listEntities();
      const checks = await Promise.allSettled(entities.map((entity) => getLatestCheck(collectionName, entity.id)));
      const rows = entities.map((entity, index) => {
        const check = checks[index]?.status === 'fulfilled' ? checks[index].value : null;
        const readiness = check?.readiness || {};
        return { id: entity.id, name: entity.name || entity.id, location: entity.location || null, score: Number.isFinite(readiness.score) ? readiness.score : null, status: readiness.status || (check ? 'recorded' : 'unknown'), missing: readiness.missing || 0, expired: readiness.expired || 0, expiringSoon: readiness.expiringSoon || 0, checkedAt: check?.createdAt?.toDate?.()?.toISOString?.() || null };
      });
      const action = rows.filter((row) => row.score == null || row.status === 'critical' || row.missing || row.expired);
      const summary = !rows.length
        ? `No ${label.toLowerCase()} are configured.`
        : action.length
          ? `${action.length} of ${rows.length} ${label.toLowerCase()} need verification or action: ${action.slice(0, 6).map((row) => `${row.name}${row.score == null ? ' has no verified readiness check' : ` is ${row.score}% ready`}`).join('; ')}.`
          : `All ${rows.length} ${label.toLowerCase()} have recorded checks with no missing or expired items.`;
      const target = action[0] || rows[0] || null;
      const proposal = mode === 'reconcile' && target ? createReconciliationProposal({ collectionName, entity: target, kind: id.startsWith('anaphylaxis') ? 'anaphylaxis' : 'emergency-drugs' }) : null;
      const checkedAt = target?.checkedAt ? new Date(target.checkedAt) : null;
      const checkedThisMonth = checkedAt && !Number.isNaN(checkedAt.getTime()) && checkedAt.getMonth() === new Date().getMonth() && checkedAt.getFullYear() === new Date().getFullYear();
      const clinicianSummary = proposal
        ? target.score == null || !checkedThisMonth
          ? `${target.name} needs its readiness check. I haven't found a verified check for this month. Would you like to start the reconciliation now?`
          : target.status === 'critical' || target.missing || target.expired
            ? `${target.name} needs attention before it can be considered ready. Its latest check recorded ${target.score}% readiness${target.missing ? ` with ${target.missing} missing item${target.missing === 1 ? '' : 's'}` : ''}${target.expired ? ` and ${target.expired} expired item${target.expired === 1 ? '' : 's'}` : ''}. Would you like to start the reconciliation now?`
            : `${target.name} has a verified check for this month. You can review it or start a fresh reconciliation.`
        : mode === 'reconcile'
          ? `I couldn't find a configured ${label.toLowerCase().replace(/s$/, '')} to check. A manager may need to review the asset register.`
          : summary;
      const tab = collectionName === 'anaphylaxis_boxes' ? 'anaphylaxis' : 'emergency';
      const actions = proposal
        ? [
            { label: 'Start Check', route: proposal.route },
            { label: 'Show Last Check', route: `/inventory?tab=${tab}&asset=${encodeURIComponent(target.id)}` },
          ]
        : [{ label: `Open ${label}`, route }];
      return { data: proposal ? { rows, proposal } : rows, summary: clinicianSummary, confidence: rows.length ? 0.96 : 0.7, sources: [source(label, `${rows.length} configured asset${rows.length === 1 ? '' : 's'} and latest checks read ${nowLabel()}`)], actions, warnings: [...(checks.some((result) => result.status === 'rejected') ? ['Some latest checks could not be read'] : []), ...(proposal ? ['Starting a check does not change readiness or stock. The completed checklist must still be reviewed and saved.'] : [])] };
    },
  });

  registerClinicalReadinessTool({ id: 'emergency.readiness', label: 'Emergency drugs and equipment', collectionName: 'emergency_assets', listEntities: listEmergencyAssets, route: '/inventory?tab=emergency' });
  registerClinicalReadinessTool({ id: 'anaphylaxis.readiness', label: 'Anaphylaxis boxes', collectionName: 'anaphylaxis_boxes', listEntities: listAnaphylaxisBoxes, route: '/inventory?tab=anaphylaxis' });

  registerTool({
    id: 'operations.summary', label: 'Operations summary', requiredCapability: 'operations.read',
    async execute() {
      const summary = getOperationsSummary({ rooms: await buildRoomsContext() });
      const priorities = summary.priorities?.slice(0, 5) || [];
      return {
        data: summary,
        ...(() => { const answer = operationsAnswer({ readiness: summary.readiness.overall ?? null, priorities: priorities.map((p) => p.title) }); return { summary: answer.text, followUps: answer.followUps }; })(),
        confidence: summary.connectedModules ? Math.min(0.98, 0.72 + summary.connectedModules * 0.06) : 0.55,
        sources: [source('Primovex Operations Engine', `${summary.connectedModules || 0} approved contributors · generated ${nowLabel()}`, 'system')],
        actions: [{ label: 'Open Dashboard', route: '/dashboard' }],
        warnings: summary.unconnectedModules?.length ? [`Not connected: ${summary.unconnectedModules.join(', ')}`] : [],
      };
    },
  });

  registerTool({
    id: 'operations.timeline', label: 'Operations timeline', requiredCapability: 'operations.read',
    async execute({ sinceYesterday = true } = {}) {
      const timeline = buildOperationsTimeline({ rooms: await buildRoomsContext() });
      const since = new Date();
      if (sinceYesterday) { since.setDate(since.getDate() - 1); since.setHours(0, 0, 0, 0); }
      const events = sinceYesterday ? changesSince(timeline, since) : timeline;
      return {
        data: events,
        ...(() => { const answer = timelineAnswer({ titles: events.map((e) => e.title) }); return { summary: answer.text, followUps: answer.followUps }; })(),
        confidence: 0.97,
        sources: [source('Primovex Operations Timeline', `${events.length} recorded event${events.length === 1 ? '' : 's'} · read ${nowLabel()}`, 'system')],
        actions: [{ label: 'Open Dashboard', route: '/dashboard' }],
      };
    },
  });


  registerTool({
    id: 'inventory.summary', label: 'Inventory summary', requiredCapability: 'inventory.read',
    async execute() {
      const [items, settings] = await Promise.all([readStock(), readExpirySettings()]);
      const picture = stockPicture(items, settings);
      const totalUnits = items.reduce((sum, item) => sum + Math.max(0, Number(item.current_stock || 0)), 0);
      const answer = stockOverview({ total: items.length, units: totalUnits, out: picture.out, low: picture.low, expired: picture.expired, soon: picture.soon });
      return {
        data: { items, counts: { active: items.length, totalUnits, low: picture.low.length, outOfStock: picture.out.length, expired: picture.expired.length, expiringSoon: picture.soon.length } },
        summary: answer.text,
        followUps: answer.followUps,
        confidence: 0.99,
        sources: [source('Inventory', `${items.length} active items checked · live read ${nowLabel()}`)],
        actions: [{ label: 'Open Inventory', route: '/inventory' }],
      };
    },
  });

  registerTool({
    id: 'inventory.search', label: 'Inventory search', requiredCapability: 'inventory.read',
    async execute({ query: search = '' } = {}) {
      const term = String(search).trim().toLowerCase();
      const [items, settings] = await Promise.all([readStock(), readExpirySettings()]);
      const matches = items.filter((item) => !term || [item.name, item.strength, item.form, item.brand, item.barcode, item.location, item.site].some((v) => String(v || '').toLowerCase().includes(term))).slice(0, 20);
      const picture = stockPicture(matches, settings);
      const answer = stockSearchAnswer({ term: search, matches: picture.rows.map((row) => picture.shape(row)) });
      return {
        data: matches,
        summary: answer.text,
        followUps: answer.followUps,
        confidence: 0.99,
        sources: [source('Inventory', `${items.length} active items checked · live read ${nowLabel()}`)],
        actions: [{ label: 'Open Inventory', route: '/inventory' }],
      };
    },
  });

  registerTool({
    id: 'inventory.lowStock', label: 'Low stock', requiredCapability: 'inventory.read',
    async execute() {
      const [items, settings] = await Promise.all([readStock(), readExpirySettings()]);
      const picture = stockPicture(items, settings);
      const answer = lowStockAnswer({ out: picture.out, low: picture.low });
      return {
        data: [...picture.out, ...picture.low],
        summary: answer.text,
        followUps: answer.followUps,
        confidence: 0.99,
        sources: [source('Inventory', `${items.length} active items checked against minimum stock · ${nowLabel()}`)],
        actions: [{ label: 'Open Inventory', route: '/inventory' }],
      };
    },
  });

  registerTool({
    id: 'inventory.expiring', label: 'Expiring stock', requiredCapability: 'inventory.read',
    // With no number of days given, this uses the practice's own expiry windows; a
    // number ("expiring in 14 days") overrides them.
    async execute({ days = null } = {}, context = {}) {
      const [items, settings] = await Promise.all([readStock(), readExpirySettings()]);
      const explicit = Number.isFinite(Number(days)) && Number(days) > 0;
      const picture = stockPicture(items, settings);
      let expired = picture.expired;
      let soon = picture.soon;
      if (explicit) {
        const limit = Number(days);
        soon = picture.rows.filter((r) => r.days !== null && r.days >= 0 && r.days <= limit).map((r) => picture.shape(r)).sort((a, b) => (a.days ?? 0) - (b.days ?? 0));
      }
      const upcoming = picture.rows.filter((r) => r.days !== null && r.days >= 0).map((r) => picture.shape(r)).sort((a, b) => a.days - b.days)[0] || null;
      const answer = expiryAnswer({ expired, soon, windowDays: explicit ? Number(days) : 30, explicitDays: explicit, next: upcoming });
      return {
        data: [...expired, ...soon],
        summary: answer.text,
        followUps: expired.length && hasCapability(context.capabilities || [], 'inventory.write') ? [{ label: 'Take the expired stock off', ask: 'take the expired stock off', color: '#ef4444' }, ...answer.followUps] : answer.followUps,
        confidence: 0.98,
        sources: [source('Inventory expiry register', `${items.length} active items checked · ${nowLabel()}`)],
        actions: [{ label: 'Open Inventory', route: '/inventory' }],
      };
    },
  });

  // Matches free text like "wound care" or "emergency drugs" against the
  // fixed Category -> Subcategory taxonomy (src/data/stockCategories.js).
  // Subcategory labels are checked first since they're more specific — "PPE"
  // should resolve to Clinical Consumables > PPE, not just Clinical
  // Consumables as a whole.
  function resolveCategoryQuery(term) {
    const q = String(term || '').trim().toLowerCase();
    if (!q) return null;
    for (const cat of STOCK_CATEGORIES) {
      for (const sub of cat.subcategories) {
        if (sub.label.toLowerCase().includes(q) || q.includes(sub.label.toLowerCase())) {
          return { category: cat.id, subcategory: sub.id };
        }
      }
    }
    for (const cat of STOCK_CATEGORIES) {
      if (cat.label.toLowerCase().includes(q) || q.includes(cat.label.toLowerCase())) {
        return { category: cat.id, subcategory: null };
      }
    }
    return null;
  }

  registerTool({
    id: 'inventory.categoryLookup', label: 'Inventory by category', requiredCapability: 'inventory.read',
    async execute({ category = '' } = {}) {
      const match = resolveCategoryQuery(category);
      const [items, settings] = await Promise.all([readStock(), readExpirySettings()]);
      if (!match) {
        const available = STOCK_CATEGORIES.filter((c) => c.id !== 'uncategorised').map((c) => c.label).join(', ');
        return {
          data: { matched: false },
          summary: `"${category}" didn't match a known stock category. Available categories: ${available}.`,
          confidence: 0.6,
          sources: [source('Inventory categories', `${STOCK_CATEGORIES.length} categories checked · ${nowLabel()}`)],
          actions: [{ label: 'Open Inventory', route: '/inventory' }],
        };
      }
      const matches = items.filter((item) => {
        const resolved = normalizeStockItemCategory(item);
        if (resolved.category !== match.category) return false;
        if (match.subcategory && resolved.subcategory !== match.subcategory) return false;
        return true;
      });
      const picture = stockPicture(matches, settings);
      const totalUnits = matches.reduce((sum, item) => sum + Math.max(0, Number(item.current_stock || 0)), 0);
      const label = match.subcategory ? taxonomySubcategoryLabel(match.category, match.subcategory) : taxonomyCategoryLabel(match.category);
      const answer = categoryAnswer({ label, total: matches.length, units: totalUnits, out: picture.out, low: picture.low, expired: picture.expired, soon: picture.soon, names: matches.slice(0, 10).map(itemLabel) });
      return {
        data: { matched: true, category: match.category, subcategory: match.subcategory, items: matches, counts: { total: matches.length, totalUnits, low: picture.low.length, outOfStock: picture.out.length, expired: picture.expired.length, expiring: picture.soon.length } },
        summary: answer.text,
        followUps: answer.followUps,
        confidence: 0.97,
        sources: [source('Inventory', `${items.length} active items checked against the Category/Subcategory taxonomy · ${nowLabel()}`)],
        actions: [{ label: 'Open Inventory', route: '/inventory' }],
      };
    },
  });

  registerTool({
    id: 'facilities.roomStatus', label: 'Room status', requiredCapability: 'operations.read',
    async execute({ room = '' } = {}) {
      const state = getFacilitiesSnapshot();
      const operational = await readRoomOperational();
      const term = String(room).trim().toLowerCase();
      const match = state.rooms.find((r) => r.name.toLowerCase().includes(term) || String(r.slug || '').replaceAll('-', ' ').includes(term));
      if (!match) return { data: null, summary: `I could not find a room matching “${room}”.`, confidence: 0.86, sources: [source('Facilities room registry', `${state.rooms.length} rooms checked · local read ${nowLabel()}`)], actions: [{ label: 'Open Facilities', route: '/facilities' }] };
      const lastCleanedAt = cleanedAtDate(operational[match.id]?.lastCleanedAt);
      const lastCleanedBy = operational[match.id]?.lastCleanedBy;
      const cleanedToday = lastCleanedAt && lastCleanedAt.toDateString() === new Date().toDateString();
      const enriched = { ...match, lastCleanedAt: lastCleanedAt?.toISOString() || null, lastCleanedBy: lastCleanedBy || null };
      return { data: enriched, summary: cleanedToday ? `${match.name} was cleaned today at ${lastCleanedAt.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })} by ${lastCleanedBy}.` : `${match.name} has not been marked as cleaned today. Last recorded clean: ${lastCleanedAt ? lastCleanedAt.toLocaleString('en-GB') : 'none'}.`, confidence: 0.99, sources: [source(match.name, `Facilities room record · live read ${nowLabel()}`)], actions: [{ label: 'Open Facilities', route: '/facilities' }] };
    },
  });

  registerTool({
    id: 'facilities.cleaningStatus', label: 'Cleaning status', requiredCapability: 'operations.read',
    async execute() {
      const state = getFacilitiesSnapshot();
      const operational = await readRoomOperational();
      const today = new Date().toDateString();
      // Spaces set to "Never" aren't on a cleaning schedule, so they aren't counted.
      const scheduled = state.rooms.filter((r) => needsCleaning(r));
      const overdue = scheduled.filter((r) => {
        const lastCleanedAt = cleanedAtDate(operational[r.id]?.lastCleanedAt);
        return !lastCleanedAt || lastCleanedAt.toDateString() !== today;
      });
      const cleaning = cleaningAnswer({ overdue: overdue.map((r) => r.name), total: scheduled.length });
      return { data: overdue, summary: cleaning.text, followUps: cleaning.followUps, confidence: 0.99, sources: [source('Facilities cleaning register', `${state.rooms.length} rooms checked · live read ${nowLabel()}`)], actions: [{ label: 'Open Facilities', route: '/facilities' }] };
    },
  });

  registerTool({
    id: 'facilities.equipmentLocation', label: 'Equipment location', requiredCapability: 'operations.read',
    async execute({ equipment = '' } = {}) {
      const term = String(equipment).trim().toLowerCase();
      const all = listEquipment();
      const byName = all.filter((item) => item.name?.toLowerCase().includes(term));
      const matches = byName.length ? byName : all.filter((item) => item.category?.toLowerCase().includes(term) || item.equipmentType?.toLowerCase().includes(term));

      if (!matches.length) {
        return { data: null, summary: `I could not find equipment matching “${equipment}”.`, confidence: 0.86, sources: [source('Equipment registry', `${all.length} assets checked · local read ${nowLabel()}`)], actions: [{ label: 'Open Equipment', route: '/spaces' }] };
      }
      if (matches.length > 1) {
        const names = matches.slice(0, 6).map((item) => item.name).join(', ');
        return { data: matches, summary: `${matches.length} items match “${equipment}”: ${names}. Ask about one by name to narrow it down.`, confidence: 0.85, sources: [source('Equipment registry', `${matches.length} matches · local read ${nowLabel()}`)], actions: [{ label: 'Open Equipment', route: '/spaces' }] };
      }

      const match = matches[0];
      let sighting = null;
      try {
        const snap = await getDoc(doc(db, 'equipment_sightings', match.id));
        sighting = snap.exists() ? snap.data() : null;
      } catch { sighting = null; }

      let seenLabel = 'not been detected by a BLE tag scan yet';
      let seenAt = null;
      try { seenAt = sighting?.lastSeenAt?.toDate?.() || null; } catch { seenAt = null; }
      if (seenAt) {
        const ageMinutes = Math.max(0, Math.round((Date.now() - seenAt.getTime()) / 60000));
        const ageLabel = ageMinutes < 1 ? 'just now' : ageMinutes < 60 ? `${ageMinutes} min ago` : ageMinutes < 1440 ? `${Math.round(ageMinutes / 60)}h ago` : `${Math.round(ageMinutes / 1440)}d ago`;
        seenLabel = `last seen ${ageLabel}${sighting?.lastSeenSpaceName ? ` near ${sighting.lastSeenSpaceName}` : ''}${sighting?.lastSeenBy ? ` (by ${sighting.lastSeenBy})` : ''}`;
      }

      const homeSpace = match.homeSpaceId ? `home location ${match.homeSpaceId}` : null;
      return {
        data: { equipment: match, sighting },
        summary: `${match.name} (${match.category || 'equipment'}) — ${seenLabel}.${homeSpace && !seenAt ? ` Registered ${homeSpace}.` : ''}`,
        confidence: seenAt ? 0.97 : 0.75,
        sources: [source('Equipment registry', `Asset record · local read ${nowLabel()}`), source('BLE sighting log', sighting ? `Last updated ${nowLabel()}` : 'No sighting recorded')],
        actions: [{ label: 'Open Equipment', route: '/spaces' }],
      };
    },
  });

  registerTool({
    id: 'facilities.maintenanceOpen', label: 'Open maintenance', requiredCapability: 'operations.read',
    execute() {
      const state = getFacilitiesSnapshot();
      const open = state.maintenance.filter((m) => m.status !== 'closed');
      const maintenance = maintenanceAnswer(open.map((m) => m.title || m.issue || 'Maintenance issue'));
      return { data: open, summary: maintenance.text, followUps: maintenance.followUps, confidence: 0.99, sources: [source('Facilities maintenance register', `Local read ${nowLabel()}`)], actions: [{ label: 'Open Facilities', route: '/facilities' }] };
    },
  });

  registerTool({
    id: 'coldChain.unitStatus', label: 'Cold-chain unit status', requiredCapability: 'temperature.read',
    async execute({ unit = '' } = {}) {
      const requested = String(unit || '').trim();
      const term = requested.toLowerCase().replace(/number\s+/g, '');
      const normalise = (value) => String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

      // Android WebView/Firestore cache failures must never be allowed to take down Orb.
      // Read each source independently and continue with whatever evidence is available.
      const [unitResult, logResult] = await Promise.allSettled([
        getDocs(collection(db, 'temperature_units')),
        getDocs(collection(db, 'temperature_logs')),
      ]);

      const units = unitResult.status === 'fulfilled'
        ? unitResult.value.docs.map((doc) => ({ id: doc.id, ...doc.data() }))
        : [];
      const logs = logResult.status === 'fulfilled'
        ? logResult.value.docs.map((doc) => ({ id: doc.id, ...doc.data() })).filter((row) => row.archived !== true)
        : [];

      const wanted = normalise(term);
      const target = units.find((candidate) => {
        const haystack = normalise([candidate.name, candidate.unitName, candidate.label, candidate.id].filter(Boolean).join(' '));
        return Boolean(haystack && wanted && (haystack.includes(wanted) || wanted.includes(haystack)));
      });

      const matchingLogs = logs
        .filter((record) => {
          const recordUnit = normalise([record.unitName, record.unit_name, record.unitId, record.unit_id, record.fridge, record.device].filter(Boolean).join(' '));
          const targetTerms = [term, target?.name, target?.unitName, target?.id].filter(Boolean).map(normalise);
          return Boolean(recordUnit && targetTerms.some((value) => value && (recordUnit.includes(value) || value.includes(recordUnit))));
        })
        .sort((a, b) => {
          const toMillis = (value) => {
            try {
              if (value?.toMillis) return value.toMillis();
              if (value?.toDate) return value.toDate().getTime();
              const parsed = new Date(value || 0).getTime();
              return Number.isFinite(parsed) ? parsed : 0;
            } catch { return 0; }
          };
          return toMillis(b.measured_at || b.created_at) - toMillis(a.measured_at || a.created_at);
        });

      const record = matchingLogs[0] || null;
      const sourceErrors = [];
      if (unitResult.status === 'rejected') sourceErrors.push('Temperature unit registry unavailable');
      if (logResult.status === 'rejected') sourceErrors.push('Temperature log unavailable');

      if (!target && !record) {
        const unavailable = sourceErrors.length === 2;
        return {
          data: null,
          summary: unavailable
            ? `I cannot retrieve ${requested || 'that cold-chain unit'} at the moment because the temperature data service is unavailable. Primovex has kept the app running safely.`
            : `I could not find a cold-chain unit matching “${requested}”.`,
          confidence: unavailable ? 0.35 : 0.82,
          warnings: sourceErrors,
          sources: [source('Temperature data', `${units.length} units and ${logs.length} readings safely checked · ${nowLabel()}`)],
          actions: [{ label: 'Open Temperatures', route: '/temperature' }],
        };
      }

      const value = Number(record?.temperature ?? record?.value ?? record?.currentValue ?? record?.current_value ?? target?.currentValue);
      const min = Number(record?.unitRange?.min ?? record?.min_temp ?? record?.min ?? target?.min ?? target?.minTempC ?? 2);
      const max = Number(record?.unitRange?.max ?? record?.max_temp ?? record?.max ?? target?.max ?? target?.maxTempC ?? 8);
      const within = Number.isFinite(value) && value >= min && value <= max;
      const name = String(target?.name || target?.unitName || record?.unitName || record?.unit_name || requested || 'Cold-chain unit');

      let measuredAt = null;
      try {
        measuredAt = record?.measured_at?.toDate?.() || record?.created_at?.toDate?.() || (record?.measured_at ? new Date(record.measured_at) : null);
      } catch { measuredAt = null; }
      const ageMinutes = measuredAt instanceof Date && !Number.isNaN(measuredAt.getTime())
        ? Math.max(0, Math.round((Date.now() - measuredAt.getTime()) / 60000))
        : null;
      const freshness = ageMinutes == null ? 'reading time unavailable' : ageMinutes < 2 ? 'just now' : `${ageMinutes} minutes ago`;

      return {
        // Keep data deliberately serialisable. Raw Firestore snapshots/timestamps are not
        // passed into the conversation layer because some Android WebViews fail on them.
        data: {
          unitId: String(target?.id || record?.unitId || record?.unit_id || ''),
          name,
          value: Number.isFinite(value) ? value : null,
          min: Number.isFinite(min) ? min : 2,
          max: Number.isFinite(max) ? max : 8,
          measuredAt: measuredAt instanceof Date && !Number.isNaN(measuredAt.getTime()) ? measuredAt.toISOString() : null,
        },
        summary: coldChainUnitAnswer({ name, value, min, max, ageMinutes }).text,
        followUps: coldChainUnitAnswer({ name, value, min, max, ageMinutes }).followUps,
        confidence: Number.isFinite(value) ? (ageMinutes != null && ageMinutes > 30 ? 0.76 : 0.97) : 0.58,
        warnings: [...sourceErrors, ...(!Number.isFinite(value) ? ['No valid temperature reading'] : within ? [] : ['Latest reading is outside range'])],
        sources: [
          source(name, `Temperature unit registry · ${nowLabel()}`),
          source('Temperature log', record ? `Latest matching reading · ${freshness}` : 'No matching reading found'),
        ],
        actions: [{ label: 'Open Temperatures', route: '/temperature' }],
      };
    },
  });

  registerTool({
    id: 'coldChain.latestStatus', label: 'Cold-chain status', requiredCapability: 'temperature.read',
    // The latest reading of every fridge and freezer. (This used to report the single
    // newest reading from anywhere, so "are the fridges OK" could be answered from
    // one unit.)
    async execute() {
      const snap = await getDocs(query(collection(db, 'temperature_logs'), orderBy('measured_at', 'desc'), limit(200)));
      const toMillis = (value) => { try { return value?.toMillis ? value.toMillis() : value?.toDate ? value.toDate().getTime() : value ? new Date(value).getTime() : 0; } catch { return 0; } };
      const latest = new Map();
      snap.docs.forEach((row) => {
        const record = { id: row.id, ...row.data() };
        if (record.archived === true) return; // an archived reading is not the latest
        const key = String(record.unitId || record.unit_id || record.unitName || record.unit_name || record.fridge || record.device || row.id);
        if (!latest.has(key)) latest.set(key, record);
      });
      if (!latest.size) return { data: null, summary: coldChainOverview({ units: [] }).text, confidence: 0.72, warnings: ['No temperature reading found'], sources: [source('Temperature log', `Live read ${nowLabel()}`)], actions: [{ label: 'Open Temperatures', route: '/temperature' }] };
      const units = [...latest.values()].map((record) => {
        const at = toMillis(record.measured_at || record.created_at);
        return {
          name: String(record.unitName || record.unit_name || record.fridge || record.device || 'A fridge'),
          value: Number(record.temperature ?? record.value ?? record.currentValue ?? record.current_value),
          min: Number(record.unitRange?.min ?? record.min_temp ?? record.min ?? 2),
          max: Number(record.unitRange?.max ?? record.max_temp ?? record.max ?? 8),
          ageMinutes: at ? Math.max(0, Math.round((Date.now() - at) / 60000)) : null,
        };
      });
      const answer = coldChainOverview({ units });
      const outOfRange = units.filter((u) => Number.isFinite(u.value) && (u.value < u.min || u.value > u.max));
      return {
        data: units,
        summary: answer.text,
        followUps: answer.followUps,
        confidence: units.some((u) => Number.isFinite(u.value)) ? 0.97 : 0.72,
        warnings: outOfRange.length ? ['A unit is outside its range'] : [],
        sources: [source('Temperature log', `Latest reading from each of ${units.length} unit${units.length === 1 ? '' : 's'} · live read ${nowLabel()}`)],
        actions: [{ label: 'Open Temperatures', route: '/temperature' }],
      };
    },
  });

  registerTool({
    id: 'spaces.summary', label: 'Spaces summary', requiredCapability: 'operations.read',
    execute() {
      const registry = loadSpaceRegistry();
      const spaces = (registry?.spaces || []).filter((space) => !space.archivedAt);
      const attention = spaces.filter((space) => !['ready', 'active', 'open'].includes(String(space.status || 'ready').toLowerCase()));
      return {
        domain: 'spaces',
        data: { spaces: spaces.map(({ id, spaceId, name, typeId, siteId, floorId, zoneId, status }) => ({ id, spaceId, name, typeId, siteId, floorId, zoneId, status })), counts: { active: spaces.length, attention: attention.length } },
        summary: spacesAnswer({ total: spaces.length, attention: attention.map((space) => space.name) }).text,
        followUps: spacesAnswer({ total: spaces.length, attention: attention.map((space) => space.name) }).followUps,
        confidence: spaces.length ? 0.97 : 0.45,
        knownState: spaces.length ? 'known' : 'unknown',
        observedAt: registry?.updatedAt,
        freshness: { state: document.documentElement.dataset.spaceSync === 'synced' ? 'synced' : 'cached', observedAt: registry?.updatedAt || null },
        sources: [source('Unified Space Registry', `${spaces.length} active Spaces; registry revision ${registry?.registryRevision || 'unknown'}`)],
        warnings: spaces.length ? [] : ['Space Registry contains no active Spaces'],
        actions: [{ label: 'Open Spaces', route: '/spaces' }],
      };
    },
  });

  registerTool({
    id: 'compliance.summary', label: 'Compliance summary', requiredCapability: 'compliance.read',
    async execute() {
      const collections = ['compliance_assets', 'compliance_checks', 'fire_weekly_checks', 'water_temp_rounds', 'pat_test_sessions'];
      const settled = await Promise.allSettled(collections.map((name) => getDocs(collection(db, name))));
      const rows = Object.fromEntries(collections.map((name, index) => [name, settled[index].status === 'fulfilled' ? settled[index].value.docs.map((item) => ({ id: item.id, ...item.data() })) : []]));
      const failures = collections.filter((_, index) => settled[index].status === 'rejected');
      const assets = rows.compliance_assets.filter((item) => item.active !== false && !item.archivedAt);
      const checks = rows.compliance_checks;
      const failed = checks.filter((item) => ['failed', 'fail', 'action-required', 'non-compliant'].includes(String(item.result || item.status || '').toLowerCase()));
      const evidenceCount = checks.length + rows.fire_weekly_checks.length + rows.water_temp_rounds.length + rows.pat_test_sessions.length;
      const known = failures.length < collections.length && (assets.length || evidenceCount);
      return {
        domain: 'compliance',
        data: { counts: { assets: assets.length, checks: evidenceCount, failedChecks: failed.length }, failedChecks: failed.slice(0, 10).map(({ id, assetId, result, status, createdAt }) => ({ id, assetId, result, status, createdAt })) },
        summary: complianceAnswer({ assets: assets.length, checks: evidenceCount, failed: failed.length, incomplete: failures.length > 0, known: Boolean(known) }).text,
        confidence: !known ? 0.35 : failures.length ? 0.68 : 0.94,
        knownState: !known ? 'unknown' : failures.length ? 'partial' : 'known',
        sources: collections.map((name) => source(name, failures.includes(name) ? 'Read unavailable' : `${rows[name].length} record${rows[name].length === 1 ? '' : 's'} checked`)),
        warnings: [...failures.map((name) => `${name} unavailable`), ...(!known ? ['Insufficient compliance evidence'] : [])],
        actions: [{ label: 'Open Compliance', route: '/compliance' }],
      };
    },
  });

  registerTool({
    id: 'tasks.summary', label: 'Operational tasks', requiredCapability: 'operations.read',
    execute() {
      const tasks = getOperationalEscalations().filter((item) => item.status !== 'resolved');
      const critical = tasks.filter((item) => ['critical', 'high'].includes(String(item.priority).toLowerCase()));
      return {
        domain: 'tasks', disclosureLevel: 'operational', data: { counts: { open: tasks.length, highPriority: critical.length }, tasks: tasks.slice(0, 15) },
        summary: tasksAnswer({ titles: tasks.map((item) => item.title), total: tasks.length, high: critical.length }).text,
        followUps: tasksAnswer({ titles: tasks.map((item) => item.title), total: tasks.length, high: critical.length }).followUps,
        confidence: 0.94, freshness: { state: 'local-live', observedAt: new Date().toISOString() },
        sources: [source('Operational escalation register', `${tasks.length} open task${tasks.length === 1 ? '' : 's'} checked`)],
        actions: [{ label: 'Open Alerts', route: '/alerts' }],
      };
    },
  });

  registerTool({
    id: 'alerts.summary', label: 'Active alerts', requiredCapability: 'operations.read',
    async execute() {
      const [stockResult, temperatureResult, deviceAlertResult] = await Promise.allSettled([
        readStock(), getDocs(query(collection(db, 'temperature_logs'), orderBy('measured_at', 'desc'), limit(50))), getDocs(collection(db, 'connect_device_alerts')),
      ]);
      const stock = stockResult.status === 'fulfilled' ? stockResult.value : [];
      const settings = await readExpirySettings();
      const stockAlerts = summariseStockAlerts(stock, { categoryOf: (item) => normalizeStockItemCategory(item).category, settings });
      const low = stock.filter((item) => stockLevelStatus(item));
      const deviceAlerts = deviceAlertResult.status === 'fulfilled' ? deviceAlertResult.value.docs.map((item) => ({ id: item.id, ...item.data() })).filter((item) => !['resolved', 'closed'].includes(String(item.status).toLowerCase())) : [];
      const unavailable = [stockResult, temperatureResult, deviceAlertResult].filter((item) => item.status === 'rejected').length;
      const total = stockAlerts.total + deviceAlerts.length;
      return {
        domain: 'alerts', data: { counts: { active: total, lowStock: low.length, device: deviceAlerts.length }, lowStock: low.slice(0, 10).map(({ id, name, current_stock, min_stock }) => ({ id, name, current_stock, min_stock })), deviceAlerts: deviceAlerts.slice(0, 10) },
        summary: alertsAnswer({ stock: stockAlerts.counts, device: deviceAlerts.length, unavailable }).text,
        followUps: alertsAnswer({ stock: stockAlerts.counts, device: deviceAlerts.length, unavailable }).followUps,
        confidence: unavailable ? 0.64 : 0.95, knownState: unavailable ? 'partial' : 'known',
        sources: [source('Inventory alerts', `${low.length} low-stock exception${low.length === 1 ? '' : 's'}`), source('Connected-device alerts', `${deviceAlerts.length} active alert${deviceAlerts.length === 1 ? '' : 's'}`), source('Temperature evidence', temperatureResult.status === 'fulfilled' ? `${temperatureResult.value.size} recent reading${temperatureResult.value.size === 1 ? '' : 's'} available` : 'Unavailable')],
        warnings: unavailable ? [`${unavailable} alert source${unavailable === 1 ? '' : 's'} unavailable`] : [], actions: [{ label: 'Open Alerts', route: '/alerts' }],
      };
    },
  });

  registerTool({
    id: 'tasks.quickNotes', label: 'Quick notes', requiredCapability: 'operations.read',
    async execute(_input = {}, context = {}) {
      if (!context.userId) return { data: null, summary: 'I need to know who is asking before I can read your quick notes.', confidence: 0.4, sources: [source('Quick Notes', 'No signed-in user in context')], actions: [] };
      const [ownSnap, practiceSnap] = await Promise.all([
        getDocs(query(collection(db, 'quick_notes'), where('authorUid', '==', context.userId))),
        getDocs(query(collection(db, 'quick_notes'), where('scope', '==', 'practice'))),
      ]);
      const merged = new Map();
      ownSnap.docs.forEach((row) => merged.set(row.id, { id: row.id, ...row.data() }));
      practiceSnap.docs.forEach((row) => merged.set(row.id, { id: row.id, ...row.data() }));
      const open = Array.from(merged.values()).filter((note) => note.status !== 'completed');
      const overdue = open.filter((note) => note.dueAt && new Date(note.dueAt) < new Date());
      open.sort((a, b) => new Date(a.dueAt || 0) - new Date(b.dueAt || 0));
      return {
        domain: 'tasks', data: { counts: { open: open.length, overdue: overdue.length }, notes: open.slice(0, 15) },
        summary: quickNotesAnswer({ notes: open.map((note) => note.text), overdue: overdue.length }).text,
        confidence: 0.95,
        sources: [source('Quick Notes', `${open.length} open note${open.length === 1 ? '' : 's'} checked · live read ${nowLabel()}`)],
        actions: [{ label: 'Open Dashboard', route: '/dashboard' }],
      };
    },
  });

  registerTool({
    id: 'admin.users', label: 'Team members', requiredCapability: 'admin.access',
    async execute({ name = '' } = {}) {
      const snap = await getDocs(collection(db, 'users'));
      const users = snap.docs.map((row) => ({ id: row.id, ...row.data() }));
      const term = String(name).trim().toLowerCase();
      if (term) {
        const match = users.find((u) => String(u.displayName || '').toLowerCase().includes(term) || String(u.email || '').toLowerCase().includes(term));
        if (!match) return { data: null, summary: `I could not find a user matching “${name}”.`, confidence: 0.8, sources: [source('Users', `${users.length} account${users.length === 1 ? '' : 's'} checked · live read ${nowLabel()}`)], actions: [{ label: 'Open Advanced Admin', route: '/admin/users' }] };
        return { data: match, summary: `${match.displayName || match.email} is ${match.role || 'not assigned a role'}.`, confidence: 0.97, sources: [source(match.displayName || match.email || match.id, `User record · live read ${nowLabel()}`)], actions: [{ label: 'Open Advanced Admin', route: '/admin/users' }] };
      }
      const byRole = {};
      users.forEach((u) => { const role = u.role || 'No role'; byRole[role] = (byRole[role] || 0) + 1; });
      return {
        domain: 'admin', data: { counts: { total: users.length }, byRole, users: users.map(({ id, displayName, email, role }) => ({ id, displayName, email, role })) },
        summary: usersAnswer({ total: users.length, byRole }).text,
        confidence: 0.97,
        sources: [source('Users', `${users.length} account${users.length === 1 ? '' : 's'} checked · live read ${nowLabel()}`)],
        actions: [{ label: 'Open Advanced Admin', route: '/admin/users' }],
      };
    },
  });

  registerTool({
    id: 'governance.concernLookup', label: 'Concern lookup', requiredCapability: 'governance.read',
    async execute({ reference = '', emisNumber = '' } = {}) {
      const ref = String(reference).trim().toUpperCase();
      const emis = String(emisNumber).trim();
      if (!ref && !emis) {
        return { data: null, summary: 'Give me a concern reference (e.g. CN-2026-...) or an EMIS number to look up.', confidence: 0.4, sources: [source('Governance concerns', 'No identifier provided')], actions: [{ label: 'Open Concerns', route: '/governance/concerns' }] };
      }
      const [byRef, byEmis] = await Promise.all([
        ref ? getDocs(query(collection(db, CONCERNS_COLLECTION), where('reference', '==', ref))) : Promise.resolve(null),
        emis ? getDocs(query(collection(db, CONCERNS_COLLECTION), where('emisNumber', '==', emis))) : Promise.resolve(null),
      ]);
      const rows = new Map();
      byRef?.docs.forEach((row) => rows.set(row.id, { id: row.id, ...row.data() }));
      byEmis?.docs.forEach((row) => rows.set(row.id, { id: row.id, ...row.data() }));
      const matches = Array.from(rows.values());

      if (!matches.length) {
        return { data: null, summary: `I could not find a concern matching ${ref || `EMIS ${emis}`}.`, confidence: 0.82, sources: [source('Governance concerns', `Searched by ${ref ? 'reference' : 'EMIS number'} · live read ${nowLabel()}`)], actions: [{ label: 'Open Concerns', route: '/governance/concerns' }] };
      }

      const describe = (concern) => {
        const deadline = getDeadlineTone(concern);
        return `${concern.reference}: ${friendly(concern.status)} case, ${friendly(concern.priority)} priority${concern.category ? `, category ${friendly(concern.category)}` : ''}. ${deadline.label}. Owned by ${concern.ownerName || 'Unassigned'}.`;
      };

      // for one case, where it is with the indemnity insurer, GMPI and a solicitor (the concerns team can read these)
      let outside = '';
      if (matches.length === 1) {
        const steps = await getDocs(query(collection(db, CONCERN_STEPS_COLLECTION), where('concernId', '==', matches[0].id))).then((snap) => snap.docs.map((row) => ({ id: row.id, ...row.data() }))).catch(() => []);
        outside = caseOutsideLine(matches[0], steps);
      }
      return {
        domain: 'governance', data: matches,
        summary: matches.length === 1 ? `${describe(matches[0])}${outside ? ` ${outside}` : ''}` : `${matches.length} concerns matched: ${matches.map(describe).join(' ')}`,
        confidence: 0.97,
        sources: [source('Governance concerns', `${matches.length} match${matches.length === 1 ? '' : 'es'} · live read ${nowLabel()}`)],
        actions: [{ label: 'Open Concerns', route: '/governance/concerns' }],
      };
    },
  });

  registerTool({
    id: 'governance.sarLookup', label: 'SAR lookup', requiredCapability: 'governance.read',
    async execute({ reference = '', emisNumber = '' } = {}) {
      const ref = String(reference).trim().toUpperCase();
      const emis = String(emisNumber).trim();
      if (!ref && !emis) {
        return { data: null, summary: 'Give me a SAR reference (e.g. SAR-2026-...) or an EMIS number to look up.', confidence: 0.4, sources: [source('Governance SARs', 'No identifier provided')], actions: [{ label: 'Open SARs', route: '/governance/sars' }] };
      }
      const [byRef, byEmis] = await Promise.all([
        ref ? getDocs(query(collection(db, SAR_COLLECTION), where('reference', '==', ref))) : Promise.resolve(null),
        emis ? getDocs(query(collection(db, SAR_COLLECTION), where('emisNumber', '==', emis))) : Promise.resolve(null),
      ]);
      const rows = new Map();
      byRef?.docs.forEach((row) => rows.set(row.id, { id: row.id, ...row.data() }));
      byEmis?.docs.forEach((row) => rows.set(row.id, { id: row.id, ...row.data() }));
      const matches = Array.from(rows.values());

      if (!matches.length) {
        return { data: null, summary: `I could not find a SAR matching ${ref || `EMIS ${emis}`}.`, confidence: 0.82, sources: [source('Governance SARs', `Searched by ${ref ? 'reference' : 'EMIS number'} · live read ${nowLabel()}`)], actions: [{ label: 'Open SARs', route: '/governance/sars' }] };
      }

      const describe = (sar) => {
        const deadline = getSarDeadlineTone(sar);
        return `${sar.reference}: ${sarStatusLabel(sar)}, ${sar.requestTypeLabel || 'record'} request${sar.urgent ? ' (urgent)' : ''}, assigned to ${sar.assignedToName || 'Unassigned'}. ${deadline.label}.`;
      };

      return {
        domain: 'governance', data: matches,
        summary: matches.length === 1 ? describe(matches[0]) : `${matches.length} SARs matched: ${matches.map(describe).join(' ')}`,
        confidence: 0.97,
        sources: [source('Governance SARs', `${matches.length} match${matches.length === 1 ? '' : 'es'} · live read ${nowLabel()}`)],
        actions: [{ label: 'Open SARs', route: '/governance/sars' }],
      };
    },
  });

  // ---- management questions: checks last done, water temperatures, sign-ins, SARs and concerns ---------------------
  // Read-only. They name staff and reference numbers (never patients) and are never offered to the
  // language assistant. Wording lives in src/ai/management/managementAsk.js.
  const readRows = async (name, constraints = []) => {
    const snap = await getDocs(query(collection(db, name), ...constraints));
    return snap.docs.map((row) => ({ id: row.id, ...row.data() }));
  };
  const noAccess = (domain, topic, route) => ({ domain, data: null, summary: `You don't have access to ${topic}, so I can't answer that.`, confidence: 1, sources: [source(topic, 'Access limited by your role', 'system')], actions: route ? [{ label: 'Open', route }] : [] });

  registerTool({
    id: 'coldChain.checksToday', label: 'Fridge checks today', requiredCapability: 'temperature.read',
    async execute() {
      const [unitRows, allLogs, incidents, equipment] = await Promise.all([
        readRows('temperature_units'),
        readRows('temperature_logs', [where('dateKey', '==', dateKeyOf(new Date()))]),
        readRows('temperature_incidents', [where('status', '==', 'open')]),
        Promise.resolve(listEquipment()).catch(() => []),
      ]);
      const logs = allLogs.filter((row) => row.archived !== true);
      const fridges = expectedFridges({ units: unitRows.map((row) => normaliseUnit(row.id, row)), assets: Array.isArray(equipment) ? equipment : [] });
      const answer = fridgeChecksAnswer({ fridges, logs, incidents });
      return {
        domain: 'temperature', data: { unchecked: answer.unchecked || 0, openIncidents: answer.openIncidents || 0 }, summary: answer.text, confidence: 0.93,
        sources: [source('Temperature checks', `${logs.length} reading${logs.length === 1 ? '' : 's'} today · live read ${nowLabel()}`)],
        actions: [{ label: 'Open Temperature', route: '/temperature' }],
      };
    },
  });

  registerTool({
    id: 'compliance.lastCheck', label: 'When a check was last done', requiredCapability: 'compliance.read',
    async execute({ kind = 'fire_alarm' } = {}) {
      const legacyName = kind === 'fire_alarm' ? 'fire_weekly_checks' : kind === 'water' ? 'water_temp_rounds' : null;
      const [checks, assets, legacy] = await Promise.all([
        readRows('compliance_checks', [orderBy('createdAt', 'desc'), limit(500)]),
        readRows('compliance_assets').catch(() => []),
        legacyName ? readRows(legacyName, [orderBy('createdAt', 'desc'), limit(5)]).catch(() => []) : Promise.resolve([]),
      ]);
      const answer = lastCheckAnswer({ kind, checks, assets, legacy });
      // a fault the alarm panel showed during a test stays an open incident until the engineer has dealt with it
      if (kind === 'fire_alarm') {
        const faults = (await readRows('compliance_incidents').catch(() => [])).filter((incident) => incidentIsOpen(incident) && isPanelFault(incident));
        if (faults.length) answer.text += ' The alarm panel is showing a fault from a test, and it has not been closed yet.';
      }
      return {
        domain: 'compliance', data: { kind, overdue: Boolean(answer.overdue) }, summary: answer.text, confidence: answer.found ? 0.95 : 0.75,
        sources: [source('Compliance checks', `${checks.length} recent check${checks.length === 1 ? '' : 's'} read · live read ${nowLabel()}`)],
        actions: [{ label: 'Open Compliance', route: '/compliance' }],
      };
    },
  });

  registerTool({
    id: 'compliance.waterTemps', label: 'Water temperatures', requiredCapability: 'compliance.read',
    async execute({ days = 30 } = {}) {
      const [checks, assets] = await Promise.all([
        readRows('compliance_checks', [orderBy('createdAt', 'desc'), limit(800)]),
        readRows('compliance_assets').catch(() => []),
      ]);
      const answer = waterTempsAnswer({ checks, assets, days: Math.min(Math.max(Number(days) || 30, 1), 365) });
      return {
        domain: 'compliance', data: { readings: answer.readings || 0, outOfRange: answer.outOfRange || 0 }, summary: answer.text, confidence: answer.found ? 0.95 : 0.75,
        warnings: answer.outOfRange ? [`${answer.outOfRange} reading${answer.outOfRange === 1 ? '' : 's'} outside the safe range`] : [],
        sources: [source('Compliance checks', `${checks.length} recent checks read · live read ${nowLabel()}`)],
        actions: [{ label: 'Open Compliance', route: '/compliance' }],
      };
    },
  });

  registerTool({
    id: 'compliance.dueNow', label: 'What is due in Compliance', requiredCapability: 'compliance.read',
    async execute() {
      const [assets, incidents, patAssets, patSessions] = await Promise.all([
        readRows('compliance_assets').catch(() => []),
        readRows('compliance_incidents').catch(() => []),
        readRows('pat_assets').catch(() => []),
        readRows('pat_test_sessions').catch(() => []),
      ]);
      const answer = dueNowAnswer({ assets, incidents, patAssets, patSessions });
      return {
        domain: 'compliance', data: { count: answer.count, urgent: answer.urgent }, summary: answer.text, confidence: 0.94,
        warnings: answer.urgent ? [`${answer.urgent} urgent`] : [],
        sources: [source('Compliance checks, incidents and PAT register', `${assets.length} asset${assets.length === 1 ? '' : 's'}, ${patAssets.length} appliance${patAssets.length === 1 ? '' : 's'} · live read ${nowLabel()}`)],
        actions: [{ label: 'Open Compliance', route: '/compliance' }],
      };
    },
  });

  registerTool({
    id: 'compliance.incidents', label: 'Open incidents in Compliance', requiredCapability: 'compliance.read',
    async execute() {
      let incidents;
      try { incidents = await readRows('compliance_incidents'); } catch { return noAccess('compliance', 'compliance incidents', '/compliance'); }
      const answer = incidentsAnswer({ incidents });
      return {
        domain: 'compliance', data: { count: answer.count }, summary: answer.text, confidence: 0.96,
        warnings: answer.count ? [`${answer.count} open`] : [],
        sources: [source('Compliance incidents', `${incidents.length} incident${incidents.length === 1 ? '' : 's'} on record · live read ${nowLabel()}`)],
        actions: [{ label: 'Open Compliance', route: '/compliance' }],
      };
    },
  });

  registerTool({
    id: 'pat.status', label: 'PAT testing', requiredCapability: 'compliance.read',
    async execute({ query: asked = '' } = {}) {
      const [patAssets, patTests] = await Promise.all([
        readRows('pat_assets').catch(() => []),
        readRows('pat_tests', [orderBy('testedOn', 'desc'), limit(1000)]).catch(() => []),
      ]);
      const answer = patStatusAnswer({ patAssets, patTests, query: asked });
      return {
        domain: 'compliance', data: { found: Boolean(answer.found), counts: answer.counts || null }, summary: answer.text, confidence: answer.found ? 0.95 : 0.75,
        warnings: answer.counts && (answer.counts.overdue || answer.counts.outOfUse) ? [`${answer.counts.overdue + answer.counts.outOfUse} need attention`] : [],
        sources: [source('PAT register', `${patAssets.length} appliance${patAssets.length === 1 ? '' : 's'}, ${patTests.length} test${patTests.length === 1 ? '' : 's'} · live read ${nowLabel()}`)],
        actions: [{ label: 'Open Compliance', route: '/compliance' }],
      };
    },
  });

  // ---- your own admin: timesheet, mileage, annual leave and training. Each reads only the person's own records, under their own permissions. ----
  const mineOnly = async (context, run) => {
    const uid = context.userId || '';
    if (!uid) return { domain: 'people', data: null, summary: 'I need to know who is asking before I can look at your records.', confidence: 0.4, sources: [source('Your records', 'Not signed in')] };
    try { return await run(uid); } catch (error) {
      return { domain: 'people', data: null, summary: error?.code === 'permission-denied' ? "I can't open those records with your permissions." : "I couldn't read your records just now. Try again in a moment.", confidence: 0.6, sources: [source('Your records', 'Access limited by your permissions')] };
    }
  };
  const mineSource = (label, detail) => [source(label, `${detail} · live read ${nowLabel()}`)];

  registerTool({
    id: 'my.timesheet', label: 'My timesheet',
    async execute(_input = {}, context = {}) {
      return mineOnly(context, async (uid) => {
        const [staff, periods, sheets] = await Promise.all([readRows('timesheet_staff', [where('uid', '==', uid)]), readRows('timesheet_periods'), readRows('timesheets', [where('uid', '==', uid)])]);
        const answer = timesheetAnswer({ periods, sheets, linked: staff.length > 0 });
        return { domain: 'people', data: { found: Boolean(answer.found), state: answer.state || null }, summary: answer.text, confidence: answer.found ? 0.95 : 0.8, sources: mineSource('Your timesheet', `${sheets.length} timesheet${sheets.length === 1 ? '' : 's'}`), followUps: answer.found && answer.state && ['draft', 'declined', 'returned'].includes(answer.state) ? [{ label: 'Send it, same hours as usual', ask: 'send my timesheet', color: '#0ea5e9' }] : undefined, actions: [{ label: 'Open Timesheet', route: '/my-timesheet' }] };
      });
    },
  });

  registerTool({
    id: 'my.timesheetDraft', label: 'Send my timesheet',
    async execute(_input = {}, context = {}) {
      return mineOnly(context, async (uid) => {
        const [staff, periods, sheets] = await Promise.all([readRows('timesheet_staff', [where('uid', '==', uid)]), readRows('timesheet_periods'), readRows('timesheets', [where('uid', '==', uid)])]);
        const reply = timesheetSendReply({ periods, sheets, me: staff[0] || null, uid });
        return { domain: 'people', data: { proposed: Boolean(reply.proposal) }, summary: reply.text, proposal: reply.proposal || null, confidence: reply.proposal ? 0.95 : 0.8, sources: mineSource('Your timesheet', 'Nothing is sent until you confirm'), actions: [{ label: 'Open Timesheet', route: '/my-timesheet' }] };
      });
    },
  });

  registerTool({
    id: 'my.overtimeDraft', label: 'Add overtime to my timesheet',
    async execute(input = {}, context = {}) {
      return mineOnly(context, async (uid) => {
        const [staff, periods, sheets] = await Promise.all([readRows('timesheet_staff', [where('uid', '==', uid)]), readRows('timesheet_periods'), readRows('timesheets', [where('uid', '==', uid)])]);
        const reply = overtimeReply({ question: input.question, periods, sheets, me: staff[0] || null, uid });
        return { domain: 'people', data: { proposed: Boolean(reply.proposal), pending: reply.pending || null }, summary: reply.text, proposal: reply.proposal || null, followUps: reply.followUps, confidence: reply.proposal ? 0.95 : 0.85, sources: mineSource('Your timesheet', 'Nothing is added until you confirm'), actions: [{ label: 'Open Timesheet', route: '/my-timesheet' }] };
      });
    },
  });

  registerTool({
    id: 'my.mileage', label: 'My mileage',
    async execute(_input = {}, context = {}) {
      return mineOnly(context, async (uid) => {
        const [claims, ratesSnap] = await Promise.all([readRows('mileage_claims', [where('uid', '==', uid)]), getDoc(doc(db, 'mileage_settings', 'rates')).catch(() => null)]);
        const answer = mileageAnswer({ claims, rates: ratesSnap?.exists?.() ? ratesSnap.data() : undefined });
        return { domain: 'people', data: { found: Boolean(answer.found), count: answer.count ?? 0 }, summary: answer.text, confidence: 0.95, sources: mineSource('Your mileage claims', `${claims.length} claim${claims.length === 1 ? '' : 's'}`), actions: [{ label: 'Open Mileage', route: '/mileage' }] };
      });
    },
  });

  registerTool({
    id: 'my.mileageDraft', label: 'Claim a journey',
    async execute(input = {}, context = {}) {
      return mineOnly(context, async (uid) => {
        const [staff, sites, places, routes] = await Promise.all([readRows('timesheet_staff', [where('uid', '==', uid)]), listActiveSites().catch(() => []), readRows('mileage_places'), readRows('mileage_routes')]);
        const reply = journeyReply({ question: input.question, options: placeOptions({ sites, places }), routes, me: staff[0] || null, uid });
        return { domain: 'people', data: { proposed: Boolean(reply.proposal) }, summary: reply.text, proposal: reply.proposal || null, confidence: reply.proposal ? 0.95 : 0.8, sources: mineSource('Your mileage', 'Nothing is sent until you confirm'), actions: [{ label: 'Open Mileage', route: '/mileage' }] };
      });
    },
  });

  registerTool({
    id: 'my.leave', label: 'My annual leave',
    async execute(_input = {}, context = {}) {
      return mineOnly(context, async (uid) => {
        const year = leaveYearFor(dayKey(new Date()));
        const lastKey = `${year.startYear - 1}-${String(year.startYear % 100).padStart(2, '0')}`;
        const [staff, mineSnap, lastSnap] = await Promise.all([readRows('timesheet_staff', [where('uid', '==', uid)]), getDoc(doc(db, 'leave_years', year.key)).catch(() => null), getDoc(doc(db, 'leave_years', lastKey)).catch(() => null)]);
        const mine = cleanYearSettings(mineSnap?.exists?.() ? mineSnap.data() : {});
        const last = cleanYearSettings(lastSnap?.exists?.() ? lastSnap.data() : {});
        const settings = mine.groups.length || !last.groups.length ? mine : { ...mine, groups: last.groups };
        const answer = leaveAnswer({ person: staff[0] || null, settings });
        return { domain: 'people', data: { found: Boolean(answer.found) }, summary: answer.text, confidence: answer.found ? 0.9 : 0.75, sources: mineSource('Annual leave', 'Worked out from your record and the practice\'s leave rules'), actions: [{ label: 'Open Annual leave', route: '/annual-leave' }] };
      });
    },
  });

  registerTool({
    id: 'my.training', label: 'My training',
    async execute(_input = {}, context = {}) {
      return mineOnly(context, async (uid) => {
        const [people, courses, records] = await Promise.all([readRows('training_people', [where('uid', '==', uid)]), readRows('training_courses'), readRows('training_records', [where('ownerUid', '==', uid)])]);
        const answer = trainingAnswer({ people, courses, records });
        return { domain: 'people', data: { found: Boolean(answer.found), count: answer.count ?? 0 }, summary: answer.text, confidence: answer.found ? 0.95 : 0.8, sources: mineSource('Your training', `${records.length} record${records.length === 1 ? '' : 's'}`), actions: [{ label: 'Open My training', route: '/my-training' }] };
      });
    },
  });

  // ---- sign-offs for a line manager: what is waiting, and a card to sign off or approve. Reads only what this login's permissions allow. ----
  const signoffData = async (context, uid) => {
    const canManage = hasCapability(context.capabilities || [], 'timesheets.manage');
    const [sheets, claims, periods, queries] = await Promise.all([
      readRows('timesheets', canManage ? [] : [where('managerUid', '==', uid)]),
      readRows('mileage_claims', canManage ? [] : [where('managerUid', '==', uid)]),
      readRows('timesheet_periods'),
      readRows('timesheet_queries', [where('toUid', '==', uid), where('to', '==', 'manager')]).catch(() => []),
    ]);
    return { sheets, claims, periods, queries, canManage };
  };

  registerTool({
    id: 'signoff.waiting', label: 'Waiting for my sign-off',
    async execute(input = {}, context = {}) {
      return mineOnly(context, async (uid) => {
        const data = await signoffData(context, uid);
        const answer = signoffAnswer({ ...data, uid, what: input.what || 'both' });
        return { domain: 'people', data: { count: answer.count ?? 0, sheets: answer.sheets ?? 0, claims: answer.claims ?? 0 }, summary: answer.text, confidence: 0.95, sources: mineSource('Sign-offs waiting for you', `${data.sheets.length} timesheet${data.sheets.length === 1 ? '' : 's'}, ${data.claims.length} claim${data.claims.length === 1 ? '' : 's'}`), actions: [{ label: 'Open Timesheet', route: '/my-timesheet' }, { label: 'Open Mileage', route: '/mileage' }] };
      });
    },
  });

  registerTool({
    id: 'signoff.draft', label: 'Sign off or approve',
    async execute(input = {}, context = {}) {
      return mineOnly(context, async (uid) => {
        const data = await signoffData(context, uid);
        const reply = signoffReply({ ...data, uid, what: input.what || 'both', name: input.name || '', all: input.all !== false });
        return { domain: 'people', data: { proposed: Boolean(reply.proposal) }, summary: reply.text, proposal: reply.proposal || null, followUps: reply.followUps, confidence: reply.proposal ? 0.95 : 0.8, sources: mineSource('Sign-offs waiting for you', 'Nothing is signed off until you confirm'), actions: [{ label: 'Open Timesheet', route: '/my-timesheet' }, { label: 'Open Mileage', route: '/mileage' }] };
      });
    },
  });

  // ---- what to do next on a concern or a SAR: written rules from where the case has got to. Read only. ----
  registerTool({
    id: 'governance.nextSteps', label: 'Next steps on a case', requiredCapability: 'governance.read',
    async execute(input = {}, context = {}) {
      const kind = input.kind === 'sar' ? 'sar' : 'concern';
      const back = kind === 'sar' ? [{ label: 'Open SARs', route: '/governance/sars' }] : [{ label: 'Open Concerns', route: '/governance/concerns' }];
      const stepsOf = (id) => readRows(CONCERN_STEPS_COLLECTION, [where('concernId', '==', id)]).catch(() => []);
      try {
        if (input.mine || input.practice) {
          const uid = context.userId || '';
          if (input.mine && !uid) return { domain: 'governance', data: null, summary: 'I need to know who is asking before I can find your cases.', confidence: 0.4, sources: [source('Governance', 'Not signed in')], actions: back };
          const collectionName = kind === 'sar' ? SAR_COLLECTION : CONCERNS_COLLECTION;
          const isOpen = (c) => !['closed', 'archived', 'completed'].includes(c.status);
          const deadlineOf = kind === 'sar' ? (c) => getSarDeadlineTone(c) : (c) => getDeadlineTone(c);
          // a number that sorts the most urgent first: how bad the deadline is, then how many days are left
          const toneRank = { critical: 0, high: 1, warning: 2, info: 3 };
          const keyOf = (c) => (toneRank[deadlineOf(c)?.status] ?? 4) * 10000 + ((kind === 'sar' ? sarDaysUntil(sarDue(c)) : concernDaysUntil(c.finalResponseDueAt)) ?? 9999);
          const ownerOf = (c) => (kind === 'sar' ? c.assignedToName : c.ownerName) || '';
          const everything = await readRows(collectionName).catch(() => []);
          // yours: the ones you own or are assigned, and for a concern the ones you are named on; all of them when you ask about the practice
          let mine = [];
          if (input.mine) {
            const owned = await readRows(collectionName, [where(kind === 'sar' ? 'assignedToUid' : 'ownerUid', '==', uid)]);
            const named = kind === 'concern' ? await readRows(collectionName, [where('involvedUserIds', 'array-contains', uid)]).catch(() => []) : [];
            mine = [...new Map([...owned, ...named].map((c) => [c.id, c])).values()];
          }
          const cases = input.mine ? mine : everything;
          const openCases = cases.filter(isOpen);
          const shownIds = new Set(openCases.sort((a, b) => keyOf(a) - keyOf(b)).slice(0, 8).map((c) => c.id));
          const steps = {};
          if (kind === 'concern') await Promise.all(openCases.filter((c) => shownIds.has(c.id)).map(async (c) => { steps[c.id] = await stepsOf(c.id); }));
          const mineIds = new Set(mine.map((c) => c.id));
          const answer = myCasesNext({
            kind, cases, deadlineOf, checklist: SAR_CHECKLIST, steps, keyOf, ownerOf, scope: input.mine ? 'mine' : 'practice',
            others: input.mine ? everything.filter((c) => !mineIds.has(c.id)) : [], closed: input.mine ? cases.filter((c) => !isOpen(c)).length : 0,
          });
          const noun = kind === 'sar' ? 'SAR' : 'concern';
          return { domain: 'governance', data: { count: answer.count ?? 0 }, summary: answer.text, confidence: 0.95, sources: [source(kind === 'sar' ? 'Governance SARs' : 'Governance concerns', `${input.mine ? `${openCases.length} open ${noun}${openCases.length === 1 ? '' : 's'} yours` : `${openCases.length} open ${noun}${openCases.length === 1 ? '' : 's'} in the practice`} · live read ${nowLabel()}`)], actions: back };
        }
        const ref = String(input.reference || '').trim().toUpperCase();
        if (!ref) return { domain: 'governance', data: null, summary: 'Give me a reference (for example CN-2026-... or SAR-2026-...), or ask about “my concerns” or “my SARs”.', confidence: 0.5, sources: [source('Governance', 'No reference provided')], actions: back };
        const snap = await getDocs(query(collection(db, kind === 'sar' ? SAR_COLLECTION : CONCERNS_COLLECTION), where('reference', '==', ref)));
        const found = snap.docs[0] ? { id: snap.docs[0].id, ...snap.docs[0].data() } : null;
        if (!found) return { domain: 'governance', data: null, summary: `I could not find ${ref}.`, confidence: 0.82, sources: [source(kind === 'sar' ? 'Governance SARs' : 'Governance concerns', `Searched by reference · live read ${nowLabel()}`)], actions: back };
        const answer = kind === 'sar'
          ? sarNext({ sar: found, checklist: SAR_CHECKLIST, deadline: getSarDeadlineTone(found) })
          : concernNext({ concern: found, steps: await stepsOf(found.id), deadline: getDeadlineTone(found) });
        return { domain: 'governance', data: { reference: ref, status: answer.status || null, done: Boolean(answer.done) }, summary: answer.text, confidence: 0.95, sources: [source(kind === 'sar' ? 'Governance SARs' : 'Governance concerns', `${ref} · live read ${nowLabel()}`)], actions: back };
      } catch (error) {
        return { domain: 'governance', data: null, summary: error?.code === 'permission-denied' ? "I can't open those cases with your permissions." : "I couldn't read the case just now. Try again in a moment.", confidence: 0.6, sources: [source('Governance', 'Access limited by your permissions')], actions: back };
      }
    },
  });

  // ---- equipment and compliance extras: laptops, certificates, COSHH, clinical waste and the training matrix. Read only; each needs the same permission as its page. ----
  const needAny = (context, capabilities, topic, route) => (capabilities.some((c) => hasCapability(context.capabilities || [], c)) ? null : noAccess('compliance', topic, route));
  const extraResult = (domain, answer, label, detail, route, routeLabel) => ({ domain, data: { found: Boolean(answer.found), count: answer.count ?? 0 }, summary: answer.text, confidence: answer.found ? 0.95 : 0.75, sources: [source(label, `${detail} · live read ${nowLabel()}`)], actions: [{ label: routeLabel, route }] });
  const extraFail = (domain, error, route) => ({ domain, data: null, summary: error?.code === 'permission-denied' ? "I can't open that register with your permissions." : "I couldn't read that just now. Try again in a moment.", confidence: 0.6, sources: [source('Register', 'Access limited by your permissions')], actions: [{ label: 'Open', route }] });

  registerTool({
    id: 'equipment.laptops', label: 'IT laptops',
    async execute(input = {}, context = {}) {
      const denied = needAny(context, ['itAssets.read', 'itAssets.manage'], 'IT equipment', '/it-equipment');
      if (denied) return denied;
      try {
        const laptops = await readRows('it_laptops');
        return extraResult('compliance', laptopsAnswer({ laptops, ask: input.ask, query: input.query }), 'IT equipment register', `${laptops.length} laptop${laptops.length === 1 ? '' : 's'}`, '/it-equipment', 'Open IT equipment');
      } catch (error) { return extraFail('compliance', error, '/it-equipment'); }
    },
  });

  registerTool({
    id: 'compliance.certificates', label: 'Certificates', requiredCapability: 'compliance.read',
    async execute(input = {}) {
      try {
        const rows = (await readRows('compliance_certificates')).map((row) => normaliseCertificate(row.id, row));
        return extraResult('compliance', certificatesAnswer({ certificates: rows, type: input.type || '' }), 'Certificates register', `${rows.length} certificate${rows.length === 1 ? '' : 's'}`, '/compliance', 'Open Compliance');
      } catch (error) { return extraFail('compliance', error, '/compliance'); }
    },
  });

  registerTool({
    id: 'compliance.coshh', label: 'COSHH register',
    async execute(input = {}, context = {}) {
      const denied = needAny(context, ['coshh.read', 'coshh.manage'], 'the COSHH register', '/compliance');
      if (denied) return denied;
      try {
        const rows = (await readRows('coshh_substances')).map((row) => normaliseSubstance(row.id, row));
        return extraResult('compliance', coshhAnswer({ substances: rows, query: String(input.query || '') }), 'COSHH register', `${rows.length} entr${rows.length === 1 ? 'y' : 'ies'}`, '/compliance', 'Open Compliance');
      } catch (error) { return extraFail('compliance', error, '/compliance'); }
    },
  });

  registerTool({
    id: 'waste.status', label: 'Clinical waste collections',
    async execute(_input = {}, context = {}) {
      const denied = needAny(context, ['waste.read', 'waste.manage'], 'clinical waste records', '/waste');
      if (denied) return denied;
      try {
        const rows = (await readRows('waste_consignments')).map((row) => normaliseConsignment(row.id, row));
        return extraResult('compliance', wasteAnswer({ consignments: rows }), 'Clinical waste notes', `${rows.length} note${rows.length === 1 ? '' : 's'}`, '/waste', 'Open Clinical waste');
      } catch (error) { return extraFail('compliance', error, '/waste'); }
    },
  });

  registerTool({
    id: 'training.overdue', label: 'Staff training that is due',
    async execute(input = {}, context = {}) {
      const denied = needAny(context, ['training.view', 'training.manage', 'training.manageClinical'], 'staff training', '/training');
      if (denied) return denied;
      try {
        const [people, courses, records] = await Promise.all([readRows('training_people'), readRows('training_courses'), readRows('training_records')]);
        return extraResult('people', trainingOverdueAnswer({ people: people.filter((p) => p.active !== false), courses, records, course: String(input.course || '') }), 'Staff training matrix', `${people.length} people, ${courses.length} courses`, '/training', 'Open Staff training');
      } catch (error) { return extraFail('people', error, '/training'); }
    },
  });

  // "What can you do for me?": written down in src/ai/capabilities.js, and only what this person's role can use. No data is read.
  registerTool({
    id: 'help.capabilities', label: 'What Ask Primovex can do',
    async execute(input = {}, context = {}) {
      const answer = describeAbilities({ can: (capability) => hasCapability(context.capabilities || [], capability), focus: input.focus || '', greeting: Boolean(input.greeting), page: context.page });
      return {
        domain: 'help', data: { areas: answer.areas }, summary: answer.text, followUps: answer.followUps, confidence: 0.95,
        sources: [source('Ask Primovex guide', 'Written guidance; nothing was read from your data', 'system')], actions: [],
      };
    },
  });

  // "Explain this page": written down in the page guide, so no data is read and nothing is sent anywhere.
  registerTool({
    id: 'page.explain', label: 'Explain this page',
    async execute(_input = {}, context = {}) {
      const answer = explainPage(context.page, {
        can: (capability) => hasCapability(context.capabilities || [], capability),
      });
      return {
        domain: 'help', data: { found: answer.found }, summary: answer.text, followUps: answer.followUps, confidence: answer.found ? 0.95 : 0.7,
        sources: [source('Primovex page guide', 'Written guidance for this page; nothing was read from your data', 'system')], actions: [],
      };
    },
  });

  // The reception team and the rota, from the weeks the coordinator has published to the person. Open to anyone (every answer is only what My rota already
  // shows them: their own shifts, and who is on a shift, never who is off), and the database only lets them read weeks that list them, and only while the
  // team's access to the rota is switched on.
  const rotaSource = (answer, extra = {}) => ({ domain: 'rota', data: { found: Boolean(answer.found), count: answer.count ?? 0 }, summary: answer.text, confidence: answer.found ? 0.95 : 0.85, actions: [{ label: 'Open My rota', route: '/my-rota' }], ...extra });
  const rotaNoAccess = { domain: 'rota', data: null, summary: "I can't open the rota for you. It may not be switched on for the reception team's phones yet, or you may not be on it.", confidence: 0.9, sources: [source('Reception rota', 'Access limited by your permissions')] };
  const readPublished = async (context) => {
    const uid = context.userId || '';
    if (!uid) return { error: { domain: 'rota', data: null, summary: 'I need to know who is asking before I can look at your rota.', confidence: 0.4, sources: [source('Reception rota', 'Not signed in')] } };
    try {
      const rows = await readRows('reception_rota_published', [where('teamUids', 'array-contains', uid)]);
      return { uid, rows, weeks: Object.fromEntries(rows.map((row) => [row.id, row])) };
    } catch {
      return { error: rotaNoAccess };
    }
  };
  const publishedSource = (rows) => [source('Reception rota', `${rows.length} published week${rows.length === 1 ? '' : 's'} that include you · live read ${nowLabel()}`)];

  registerTool({
    id: 'rota.myShifts', label: 'My shifts on the rota',
    async execute({ when = 'next' } = {}, context = {}) {
      const got = await readPublished(context);
      if (got.error) return got.error;
      return rotaSource(myShiftsAnswer({ weeks: got.weeks, uid: got.uid, when }), { sources: publishedSource(got.rows) });
    },
  });

  registerTool({
    id: 'rota.myCounts', label: 'How many lates and earlies I have',
    async execute({ kind = '', when = 'all' } = {}, context = {}) {
      const got = await readPublished(context);
      if (got.error) return got.error;
      return rotaSource(myCountsAnswer({ weeks: got.weeks, uid: got.uid, kind, when }), { sources: publishedSource(got.rows) });
    },
  });

  registerTool({
    id: 'rota.whoIsOn', label: 'Who is on the rota',
    async execute({ when = 'today', kind = '', withMe = false } = {}, context = {}) {
      const got = await readPublished(context);
      if (got.error) return got.error;
      return rotaSource(whoIsOnAnswer({ weeks: got.weeks, uid: got.uid, when, kind, withMe }), { sources: publishedSource(got.rows) });
    },
  });

  // "Swap my Tuesday late": which of their shifts, then the server's swaps that keep everyone's rules, then a card that asks the colleague. Nothing is
  // sent until they confirm, and the server checks the swap again when it is made.
  registerTool({
    id: 'rota.swapDraft', label: 'Ask a colleague to swap a shift',
    async execute(input = {}, context = {}) {
      const got = await readPublished(context);
      if (got.error) return got.error;
      const parsed = { day: input.day || '', kind: input.kind || '', withName: input.withName || '', theirDay: input.theirDay || '', theirKind: input.theirKind || '' };
      const candidates = swapCandidates({ weeks: got.weeks, uid: got.uid, day: parsed.day, kind: parsed.kind });
      let reply = swapReply({ parsed, candidates });
      if (reply.stage === 'need-options') {
        let options = null;
        try {
          const result = await askRota({ action: 'options', from: { monday: reply.shift.monday, day: reply.shift.day, key: reply.shift.key } });
          if (result?.enabled === false) return { domain: 'rota', data: { proposed: false }, summary: "Swap requests aren't switched on for the team yet, so I can't ask anyone. Ask your coordinator.", confidence: 0.9, sources: publishedSource(got.rows), actions: [] };
          options = Array.isArray(result?.options) ? result.options : [];
        } catch (error) {
          return { domain: 'rota', data: { proposed: false }, summary: error?.message ? `I couldn't look for swaps: ${error.message}` : "I couldn't look for swaps just now. Try again in a moment.", confidence: 0.6, sources: publishedSource(got.rows), actions: [] };
        }
        reply = swapReply({ parsed, candidates, options });
      }
      return {
        domain: 'rota', data: { proposed: Boolean(reply.proposal), stage: reply.stage }, summary: reply.text, followUps: reply.followUps, proposal: reply.proposal || null,
        confidence: reply.proposal ? 0.95 : 0.8, sources: publishedSource(got.rows), actions: [{ label: 'Open My rota', route: '/my-rota' }],
      };
    },
  });

  // Who has been in Primovex today and, for everyone else, the last time they signed in. Same records and same permission as "when did Craig last sign in".
  registerTool({
    id: 'security.whoIsIn', label: 'Who is in Primovex today', requiredCapability: 'audit.read',
    async execute(_input = {}, context = {}) {
      const days = 90;
      const practiceId = context.profile?.practiceId || context.profile?.organisationId || context.profile?.organizationId || 'primary';
      let sessions;
      try {
        sessions = await readRows('usage_sessions', [where('practiceId', '==', practiceId), where('startedAt', '>=', Timestamp.fromDate(new Date(Date.now() - days * 86400000))), orderBy('startedAt', 'desc'), limit(2000)]);
      } catch {
        return noAccess('security', 'the sign-in records', '/security-centre');
      }
      // everyone with an account, so people who have not signed in for a long time are listed too; if that list can't be read, only people seen in the records are
      let directory = null;
      try { directory = await listStaffDirectory(); } catch { directory = null; }
      const answer = whoIsInAnswer({ people: summariseUsers(sessions), directory, days });
      return {
        domain: 'security', data: { found: Boolean(answer.found), counts: answer.counts }, summary: answer.text, confidence: answer.found ? 0.95 : 0.7,
        warnings: directory ? [] : ['The full list of accounts could not be read, so only people who have signed in recently are shown.'],
        sources: [source('Sign-in records', `${sessions.length} session${sessions.length === 1 ? '' : 's'} in the last ${days} days · live read ${nowLabel()}`)],
        actions: [{ label: 'Open Security Centre', route: '/security-centre' }],
      };
    },
  });

  registerTool({
    id: 'security.lastLogin', label: 'When someone last signed in', requiredCapability: 'audit.read',
    async execute({ name = '' } = {}, context = {}) {
      const days = 90;
      const practiceId = context.profile?.practiceId || context.profile?.organisationId || context.profile?.organizationId || 'primary';
      let sessions;
      try {
        sessions = await readRows('usage_sessions', [where('practiceId', '==', practiceId), where('startedAt', '>=', Timestamp.fromDate(new Date(Date.now() - days * 86400000))), orderBy('startedAt', 'desc'), limit(2000)]);
      } catch {
        return noAccess('security', 'the sign-in records', '/security-centre');
      }
      const answer = lastLoginAnswer({ name, people: summariseUsers(sessions), days });
      return {
        domain: 'security', data: { found: Boolean(answer.found), choices: answer.choices || [] }, summary: answer.text,
        followUps: answer.ambiguous ? answer.choices.map((choice) => ({ label: choice, ask: `when did ${choice} last log in`, color: 'blue' })) : undefined,
        confidence: answer.found ? 0.95 : 0.7,
        sources: [source('Sign-in records', `${sessions.length} session${sessions.length === 1 ? '' : 's'} in the last ${days} days · live read ${nowLabel()}`)],
        actions: [{ label: 'Open Security Centre', route: '/security-centre' }],
      };
    },
  });

  registerTool({
    id: 'governance.sarOverview', label: 'SARs outstanding', requiredCapability: 'governance.read',
    async execute({ person = '' } = {}) {
      let sars;
      try { sars = await readRows(SAR_COLLECTION); } catch { return noAccess('governance', 'subject access requests', '/governance/sars'); }
      const answer = sarOverviewAnswer({ person, sars });
      return {
        domain: 'governance', data: { count: answer.count, overdue: answer.overdue || 0 }, summary: answer.text, confidence: 0.96,
        sources: [source('Governance SARs', `${sars.length} request${sars.length === 1 ? '' : 's'} you can see · live read ${nowLabel()}`)],
        actions: [{ label: 'Open SARs', route: '/governance/sars' }],
      };
    },
  });

  registerTool({
    id: 'governance.concernsOverview', label: 'Where concerns are up to', requiredCapability: 'governance.read',
    async execute() {
      let concerns;
      try { concerns = await readRows(CONCERNS_COLLECTION); } catch { return noAccess('governance', 'concerns', '/governance/concerns'); }
      // the steps with the indemnity insurer, GMPI and a solicitor (only the concerns team can read them)
      const steps = await readRows(CONCERN_STEPS_COLLECTION, [orderBy('createdAtMs', 'desc'), limit(2000)]).catch(() => null);
      const answer = concernsOverviewAnswer({ concerns, steps });
      return {
        domain: 'governance', data: { count: answer.count, overdue: answer.overdue || 0 }, summary: answer.text, confidence: 0.96,
        sources: [source('Governance concerns', `${concerns.length} case${concerns.length === 1 ? '' : 's'} you can see · live read ${nowLabel()}`)],
        actions: [{ label: 'Open Concerns', route: '/governance/concerns' }],
      };
    },
  });

  // ---- stock: where it is, and things the Orb can PREPARE for you to confirm ------------------------------------
  // The two "draft" lookups only read data and return a proposal card; nothing is sent, created
  // or changed until the person presses Confirm (see src/orb/actionProposals.js).
  const readKits = async () => {
    const [emergency, anaphylaxis] = await Promise.all([listEmergencyAssets().catch(() => []), listAnaphylaxisBoxes().catch(() => [])]);
    return [
      ...emergency.map((kit) => ({ collection: 'emergency_assets', kit })),
      ...anaphylaxis.map((kit) => ({ collection: 'anaphylaxis_boxes', kit })),
    ];
  };
  const readRoleNames = async () => {
    const custom = await getDocs(collection(db, 'roles')).then((snap) => snap.docs.map((d) => ({ ...d.data(), name: d.data().name || d.id }))).catch(() => []);
    return [...new Set([...Object.keys(ROLE_TEMPLATES), ...custom.filter((r) => r.active !== false).map((r) => r.name)])];
  };

  registerTool({
    id: 'inventory.locate', label: 'Stock location', requiredCapability: 'inventory.read',
    async execute(input = {}) {
      await ensureMedicineNames();
      const [items, kits] = await Promise.all([readStock(), readKits()]);
      const result = buildLocateResult(input, { items, kits });
      return {
        domain: 'inventory', data: { ambiguous: Boolean(result.ambiguous) }, summary: result.text, followUps: result.followUps,
        confidence: result.ambiguous ? 0.7 : 0.95,
        sources: [source('Inventory', `${items.length} active products and ${kits.length} kit${kits.length === 1 ? '' : 's'} checked · live read ${nowLabel()}`)],
        actions: [{ label: 'Open Inventory', route: '/inventory' }],
      };
    },
  });

  registerTool({
    id: 'team.messageDraft', label: 'Message a team', requiredCapability: 'inventory.write',
    async execute(input = {}) {
      await ensureMedicineNames();
      // Stock is only used to offer a matching reorder chip, so a failed read doesn't stop the draft.
      const [items, roleNames] = await Promise.all([readStock().catch(() => []), readRoleNames()]);
      const result = buildTeamDraft(input, { items, roleNames });
      return {
        domain: 'inventory', data: { proposed: Boolean(result.proposal) }, summary: result.text, followUps: result.followUps, proposal: result.proposal || null,
        confidence: result.proposal ? 0.95 : 0.6,
        sources: [source('Primovex teams', `${roleNames.length} roles known`, 'system')],
        actions: [],
      };
    },
  });

  registerTool({
    id: 'reorder.draft', label: 'Reorder or report missing stock', requiredCapability: 'inventory.write',
    async execute(input = {}) {
      await ensureMedicineNames();
      const [items, kits, roleNames, pendingSnap] = await Promise.all([
        readStock(), readKits(), readRoleNames(),
        getDocs(query(collection(db, 'reorder_requests'), where('status', '==', 'pending'))).catch(() => ({ docs: [] })),
      ]);
      const pending = pendingSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
      const result = buildReorderDraft(input, { items, kits, roleNames, pending });
      return {
        domain: 'inventory', data: { proposed: Boolean(result.proposal) }, summary: result.text, followUps: result.followUps, proposal: result.proposal || null,
        confidence: result.proposal ? 0.95 : result.ambiguous ? 0.7 : 0.8,
        sources: [source('Inventory', `${items.length} active products and ${pending.length} pending reorder${pending.length === 1 ? '' : 's'} checked · live read ${nowLabel()}`)],
        actions: result.actions || [{ label: 'Open Reorder Centre', route: '/reorder-centre' }],
      };
    },
  });

  // "I've just taken one adrenaline from the store cupboard": works out the product, place and batch
  // (asking about whatever is missing) and prepares a card. The stock only changes when they confirm.
  registerTool({
    id: 'stock.useDraft', label: 'Record stock used', requiredCapability: 'inventory.write',
    async execute(input = {}) {
      await ensureMedicineNames();
      const items = await readStock();
      const result = buildAnyUseDraft(input, { items });
      return {
        domain: 'inventory', data: { proposed: Boolean(result.proposal) }, summary: result.text, followUps: result.followUps, proposal: result.proposal || null,
        confidence: result.proposal ? 0.95 : 0.8,
        sources: [source('Inventory', `${items.length} active products checked · live read ${nowLabel()}`)],
        actions: [{ label: 'Open Inventory', route: '/inventory' }],
      };
    },
  });

  // "I've received two boxes of gauze, batch 4471, expires March 2028": works out the product, place,
  // batch and expiry (asking for what is missing) and prepares a card. Stock is added only on confirm.
  registerTool({
    id: 'stock.inDraft', label: 'Book stock in', requiredCapability: 'inventory.write',
    async execute(input = {}) {
      await ensureMedicineNames();
      const [items, kits] = await Promise.all([readStock(), readKits()]);
      const result = buildStockInDraft(input, { items, kits });
      return {
        domain: 'inventory', data: { proposed: Boolean(result.proposal), pending: result.pending ? { toolId: 'stock.inDraft', sentence: String(input.question || '') } : undefined },
        summary: result.text, followUps: result.followUps, proposal: result.proposal || null,
        confidence: result.proposal ? 0.95 : 0.8,
        sources: [source('Inventory', `${items.length} active products checked · live read ${nowLabel()}`)],
        actions: [{ label: 'Open Inventory', route: '/inventory' }],
      };
    },
  });

  // "What needs attention before I leave?": the headline of each lookup this person can use, together. Reads only.
  registerTool({
    id: 'briefing.daily', label: 'Daily briefing', requiredCapability: 'dashboard.read',
    async execute(_input = {}, context = {}) {
      const results = await Promise.allSettled(BRIEFING_SECTIONS.map((section) => executeApprovedTool(section.id, section.input || {}, context)));
      const sections = results.map((result, index) => {
        if (result.status !== 'fulfilled' || result.value?.denied) return null; // not allowed, or couldn't be read: left out
        const section = BRIEFING_SECTIONS[index];
        const text = headlineOf(result.value.summary, section.lines);
        return text ? { label: section.label, text, attention: needsAttention(text) } : null;
      }).filter(Boolean);
      const hour = new Date().getHours();
      const briefing = composeBriefing(sections, { when: hour < 12 ? 'morning' : 'now' });
      return {
        domain: 'operations', data: { sections: sections.length, attention: briefing.attention }, summary: briefing.text, confidence: sections.length ? 0.9 : 0.5,
        sources: [source('Primovex briefing', `${sections.length} area${sections.length === 1 ? '' : 's'} checked · live read ${nowLabel()}`, 'system')],
        followUps: briefing.attention ? ['active alerts'] : [],
        actions: [{ label: 'Open Dashboard', route: '/dashboard' }],
      };
    },
  });

  // "Go to the alerts": opens a screen the person is allowed into. Changes nothing.
  registerTool({
    id: 'app.navigate', label: 'Open a screen', requiredCapability: 'dashboard.read',
    execute(input = {}, context = {}) {
      const platform = typeof document !== 'undefined' ? document.documentElement.dataset.primovexClient || 'desktop' : 'desktop';
      const result = resolveNavigation(input, { capabilities: context.capabilities || [], platform: platform === 'android' || platform === 'mobile' ? 'mobile' : 'desktop' });
      return {
        domain: 'navigation', data: { opened: Boolean(result.action) }, summary: result.text, confidence: result.action ? 0.97 : 0.9,
        sources: [source('Primovex screens', 'Opens a screen; changes nothing', 'system')],
        actions: result.action ? [result.action] : [],
      };
    },
  });

  // "Remind me to check the fridge tomorrow at 9": a card; confirming saves it as a Quick note. Needs no permission
  // beyond being signed in, since it only ever writes the person's own note (or a shared practice note).
  registerTool({
    id: 'reminder.draft', label: 'Set a reminder', requiredCapability: 'dashboard.read',
    execute(input = {}) {
      const result = buildReminderDraft(input);
      return {
        domain: 'tasks', data: { proposed: Boolean(result.proposal) }, summary: result.text, followUps: result.followUps, proposal: result.proposal || null,
        confidence: result.proposal ? 0.95 : 0.8,
        sources: [source('Quick notes', 'Drafted from what you said; nothing saved yet', 'system')],
        actions: [{ label: 'Open Dashboard', route: '/dashboard' }],
      };
    },
  });

  // "Tell Ben the vaccine fridge needs checking": the server finds which colleague Ben is (names and roles only),
  // then a card shows who it goes to. Nothing is sent until they confirm.
  registerTool({
    id: 'person.messageDraft', label: 'Message a colleague', requiredCapability: 'inventory.write',
    async execute(input = {}) {
      const parsed = parsePersonMessage(input.question);
      let matches = null;
      if (parsed) {
        try {
          const found = await httpsCallable(functions, 'orbFindColleague')({ words: parsed.words });
          matches = Array.isArray(found?.data?.matches) ? found.data.matches : [];
        } catch (error) {
          console.warn('Orb colleague lookup failed', error?.code || error?.message);
        }
      }
      const result = buildPersonMessageDraft(input, matches);
      return {
        domain: 'inventory', data: { proposed: Boolean(result.proposal) }, summary: result.text, followUps: result.followUps, proposal: result.proposal || null,
        confidence: result.proposal ? 0.95 : 0.7,
        sources: [source('Primovex team', 'Colleague looked up by first name; nothing sent yet', 'system')],
        actions: [],
      };
    },
  });

  // "Take the expired stock off": one card listing every batch past its date; stock changes only on confirm.
  registerTool({
    id: 'stock.expiredDraft', label: 'Remove expired stock', requiredCapability: 'inventory.write',
    async execute(input = {}) {
      const items = await readStock();
      const result = buildExpiredDraft(input, { items });
      return {
        domain: 'inventory', data: { proposed: Boolean(result.proposal) }, summary: result.text, followUps: result.followUps, proposal: result.proposal || null,
        confidence: result.proposal ? 0.95 : 0.9,
        sources: [source('Inventory expiry register', `${items.length} active products checked · live read ${nowLabel()}`)],
        actions: [{ label: 'Open Inventory', route: '/inventory' }],
      };
    },
  });

  // "Count the nurses room: gloves 12, syringes 40": one card showing counted against recorded for that place.
  registerTool({
    id: 'stock.countDraft', label: 'Count stock', requiredCapability: 'inventory.write',
    async execute(input = {}) {
      await ensureMedicineNames();
      const [items, kits] = await Promise.all([readStock(), readKits()]);
      const result = buildStockCountDraft(input, { items, kits });
      return {
        domain: 'inventory', data: { proposed: Boolean(result.proposal), pending: result.pending ? { toolId: 'stock.countDraft', sentence: String(input.question || '') } : undefined },
        summary: result.text, followUps: result.followUps, proposal: result.proposal || null,
        confidence: result.proposal ? 0.95 : 0.8,
        sources: [source('Inventory', `${items.length} active products checked · live read ${nowLabel()}`)],
        actions: [{ label: 'Open Inventory', route: '/inventory' }],
      };
    },
  });

  // Significant events: what the person can already open, summarised. Everyone can report and follow
  // their own, so this needs no special permission; the database rules decide what comes back, and an
  // administrator's Orb limit for the person (SARs and concerns topic) is respected here.
  registerTool({
    id: 'governance.seLookup', label: 'Significant events', requiredCapability: 'dashboard.read',
    async execute(input = {}, context = {}) {
      const scope = normaliseOrbScope(context.profile?.orbScope);
      if (scope && !scope.includes('governance')) {
        return { domain: 'governance', data: null, summary: 'Significant events are not one of the topics Ask Primovex has been set up to answer for you.', confidence: 1, sources: [source('Orb topics', 'Limited by an administrator', 'system')], actions: [] };
      }
      const capabilities = context.capabilities || [];
      const seesAll = hasCapability(capabilities, 'governance.seTeam') || hasCapability(capabilities, 'governance.partnerAccess');
      const uid = context.userId || null;
      const data = await loadVisibleSe({ seesAll, uid });
      const answer = buildSeAnswer(input.question, { ...data, uid, seesAll });
      return {
        domain: 'governance', data: { kind: answer.kind }, summary: answer.text, followUps: answer.followUps, confidence: 0.95,
        sources: [source('Significant events', `${data.events.length} event${data.events.length === 1 ? '' : 's'} you can see · live read ${nowLabel()}`)],
        actions: [{ label: 'Open Significant events', route: '/governance/significant-events' }],
      };
    },
  });

  // Helping someone report a significant event. Only prepares a card; nothing is reported until they
  // confirm. Anyone can report one, so this needs no permission, and an administrator's Orb limit does
  // not stop it (reporting something that went wrong should never be blocked).
  registerTool({
    id: 'se.reportDraft', label: 'Report a significant event', requiredCapability: 'governance.reportEvents',
    async execute(input = {}) {
      let spaces = [];
      try { spaces = (loadSpaceRegistry()?.spaces || []).filter((s) => !s.archivedAt && s.status !== 'archived').map((s) => ({ id: s.id, name: s.name })); } catch { /* the room is optional */ }
      const result = buildSeReportDraft(input.question, { spaces });
      return {
        domain: 'governance', data: { proposed: Boolean(result.proposal) }, summary: result.text, followUps: result.followUps, proposal: result.proposal || null,
        confidence: result.proposal ? 0.95 : 0.8,
        sources: [source('Significant events', 'Drafted from what you said; nothing sent yet', 'system')],
        actions: [{ label: 'Open Significant events', route: '/governance/significant-events' }],
      };
    },
  });

  // Step-by-step "how do I...?" help from the practice's own help articles. Static text:
  // it reads no practice data and sends nothing anywhere.
  registerTool({
    id: 'help.howTo', label: 'How-to help', requiredCapability: 'dashboard.read',
    execute({ question = '', topic = '' } = {}, context = {}) {
      const asked = String(topic || question || '').trim();
      const found = findHelp(asked);
      const platform = typeof document !== 'undefined' ? document.documentElement.dataset.primovexClient || 'desktop' : 'desktop';
      const capabilityLabel = (id) => CAPABILITY_CATALOG.find((c) => c.id === id)?.label || id;
      const common = { domain: 'help', sources: [describeSource()] };
      if (found.match) {
        const article = found.match;
        return {
          ...common,
          data: { id: article.id, title: article.title, topic: article.topic },
          summary: formatHelpAnswer(article, { capabilities: context.capabilities || [], platform, hasCapability, capabilityLabel }),
          followUps: relatedQuestions(article),
          confidence: 0.95,
          actions: article.open ? [article.open] : [],
        };
      }
      if (found.alternatives.length) {
        return {
          ...common,
          data: { options: found.alternatives.map((a) => a.id) },
          summary: ['That could be a few different things. Which did you mean?', ...found.alternatives.map((a) => `• ${a.title}`)].join('\n'),
          followUps: found.alternatives.map((a) => a.asks[0]).slice(0, 3),
          confidence: 0.7,
          actions: [],
        };
      }
      return {
        ...common,
        data: { id: null },
        summary: "I don't have step-by-step help for that yet. I can show you how to do things like adding stock, checking a kit, logging a temperature or adding a member of staff. A colleague or an administrator can help with anything else.",
        followUps: sampleQuestions(3),
        confidence: 0.5,
        actions: [],
      };
    },
  });

  registerTool({
    id: 'knowledge.faqLookup', label: 'Practice knowledge lookup', requiredCapability: 'operations.read',
    execute({ entryId = '' } = {}) {
      const entry = orbKnowledgeStore.get(entryId);
      if (!entry) {
        return { data: null, summary: "I don't have an answer taught for that yet.", confidence: 0.3, sources: [source('Practice knowledge', 'No matching entry')], actions: [] };
      }
      return {
        domain: 'knowledge', data: entry,
        summary: entry.answer,
        confidence: 0.9,
        sources: [source('Practice knowledge', `Taught entry · ${entry.updatedAt ? new Date(entry.updatedAt).toLocaleDateString('en-GB') : 'date unknown'}`)],
        actions: [],
      };
    },
  });
}
