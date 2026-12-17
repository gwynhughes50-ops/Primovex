// Management questions for the Orb: when a check was last done, water temperatures, when someone last
// signed in, what a person has outstanding, and where SARs and concerns are up to. Everything here is
// pure (no React, no Firestore): the lookups in readOnlyTools.js read the records and hand them in.
//
// Privacy: these answers name staff and reference numbers, never patients, and none of them is offered
// to the language assistant (see scripts/verify-orb-catalog.mjs NEVER_SENT).

import { parseComplianceQuestion } from "./complianceAsk.js";
import { sarDue } from "../../modules/governance/sarClock.js";
import { reviewStatus as caseReviewStatus } from "../../modules/governance/concernCase.js";

const DAY = 86400000;

// ---- dates ---------------------------------------------------------------------------------------

export function asDate(value) {
  if (!value) return null;
  if (typeof value?.toDate === "function") return value.toDate();
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

const startOfDay = (date) => { const d = new Date(date); d.setHours(0, 0, 0, 0); return d; };
export const daysBetween = (later, earlier) => Math.round((startOfDay(later) - startOfDay(earlier)) / DAY);

export function dayLabel(date, now = new Date()) {
  const options = { weekday: "long", day: "numeric", month: "long" };
  if (date.getFullYear() !== now.getFullYear()) options.year = "numeric";
  return date.toLocaleDateString("en-GB", options);
}
const shortDay = (date) => date.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
const timeLabel = (date) => date.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

export function agoLabel(date, now = new Date()) {
  const days = daysBetween(now, date);
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  if (days < 14) return `${days} days ago`;
  if (days < 60) return `${Math.round(days / 7)} weeks ago`;
  return `${Math.round(days / 30)} months ago`;
}

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const cap = (text) => (text ? text.charAt(0).toUpperCase() + text.slice(1) : text);

// ---- who: names and pronouns --------------------------------------------------------------------

const PRONOUNS = new Set(["he", "she", "they", "him", "her", "them", "his", "hers", "their"]);
const NOT_NAMES = new Set([
  "a", "an", "the", "i", "we", "you", "me", "my", "our", "us", "it", "is", "are", "was", "were", "be", "been", "do", "does", "did", "have", "has", "had",
  "when", "what", "whats", "where", "who", "how", "many", "much", "last", "latest", "recent", "recently", "ever", "again", "still", "currently", "now", "today",
  "sar", "sars", "subject", "access", "request", "requests", "concern", "concerns", "complaint", "complaints", "outstanding", "open", "overdue", "due", "assigned",
  "log", "logged", "login", "logins", "logon", "sign", "signed", "signin", "seen", "active", "online", "in", "on", "into", "to", "of", "for", "with", "at", "by",
  "primovex", "app", "system", "orb", "please", "can", "could", "tell", "show", "give", "got", "any", "all", "up", "left", "still", "yet", "anything", "this", "that",
  "week", "month", "year", "which", "got", "get", "gets", "and", "or", "not", "no", "yes", "tap", "water", "fire", "alarm",
]);

const tokensOf = (text) => String(text || "").toLowerCase().replace(/[’‘]/g, "'").replace(/'s\b/g, "").replace(/[^a-z'\s-]/g, " ").split(/\s+/).filter(Boolean);

// The name in a question: whatever is left once the question words are taken away.
export function nameFromQuestion(text) {
  const tokens = tokensOf(text).filter((word) => !NOT_NAMES.has(word));
  const name = tokens.filter((word) => !PRONOUNS.has(word));
  return { name: name.slice(0, 2).join(" "), pronoun: !name.length && tokens.some((word) => PRONOUNS.has(word)) };
}

// "he", "she" and "they" mean the last person mentioned earlier in the conversation.
export function lastPersonMentioned(conversation = []) {
  const earlier = [...(Array.isArray(conversation) ? conversation : [])].reverse().filter((message) => message?.role === "user");
  for (const message of earlier) {
    const asked = parseManagementQuestion(String(message.content || ""), []);
    if (asked?.input?.person) return asked.input.person;
    if (asked?.input?.name) return asked.input.name;
  }
  return "";
}

// ---- reading the question ------------------------------------------------------------------------

const hasCaseId = (text) => /\b(?:cn|sar)-\d{4}-\d+\b/i.test(text) || /\b\d{5,}\b/.test(text);

// kinds of check: the asset types in compliance_checks that count towards each
export const CHECK_KINDS = {
  fire_alarm: { label: "fire alarm test", types: ["fire_point"], legacy: "fire_weekly_checks" },
  fire_door: { label: "fire door check", types: ["fire_door"] },
  defibrillator: { label: "defibrillator check", types: ["aed"] },
  emergency_equipment: { label: "emergency equipment check", types: ["emergency_equipment"] },
  water: { label: "water temperature check", types: ["water_hot", "water_cold"], legacy: "water_temp_rounds" },
};

function checkKindOf(text) {
  if (/\b(?:fire\s*(?:alarm|point|call\s*point|test|drill|bell)s?|call\s*points?|alarm\s*test)\b/.test(text)) return "fire_alarm";
  if (/\bfire\s*doors?\b/.test(text)) return "fire_door";
  if (/\b(?:aed|defib|defibrillator)s?\b/.test(text)) return "defibrillator";
  if (/\bemergency\s*equipment\b/.test(text)) return "emergency_equipment";
  if (/\b(?:water|legionella|tap|taps|outlets?)\b/.test(text)) return "water";
  return null;
}

function daysFromQuestion(text, fallback = 30) {
  if (/\b(?:today)\b/.test(text)) return 1;
  if (/\b(?:this|past|last)\s+week\b|\bseven days\b|\b7 days\b/.test(text)) return 7;
  if (/\bfortnight\b/.test(text)) return 14;
  const months = text.match(/\b(?:last|past|previous)\s+(\d+|two|three|four|six)\s+months?\b/);
  if (months) { const n = { two: 2, three: 3, four: 4, six: 6 }[months[1]] || Number(months[1]); return Math.min(365, n * 30); }
  if (/\b(?:last|past|this)\s+(?:month|30 days|four weeks|4 weeks)\b/.test(text)) return 30;
  if (/\b(?:this|last|past)\s+year\b/.test(text)) return 365;
  return fallback;
}

// "Who's in today?" means who has been in Primovex, not who is on the rota. Rota and time-off questions are left alone.
const WHO = String.raw`who(?:'s|s)?\s+(?:is\s+|are\s+|has\s+|have\s+)?`;
export function looksLikeWhoIsIn(text) {
  const t = String(text || "").toLowerCase().replace(/[’‘]/g, "'").trim().replace(/[?.!]+$/g, "");
  if (/\b(?:rota|shifts?|reception|desk|holiday|leave|toil|off|away|absent|sick|patients?|how\s+(?:do|to|can))\b/.test(t)) return false;
  return [
    new RegExp(`\\b${WHO}(?:been\\s+)?(?:in|on)\\s+(?:primovex|the\\s+app|the\\s+system)\\b`),
    new RegExp(`\\b${WHO}(?:not\\s+|n't\\s*)?(?:been\\s+)?(?:logged|signed)\\s*(?:in|on)\\b`),
    new RegExp(`\\b${WHO}(?:hasn't|hasnt|haven't|havent|isn't|isnt|not)\\s+(?:been\\s+)?(?:logged|signed)\\s*(?:in|on)\\b`),
    new RegExp(`\\b${WHO}(?:in|online|using\\s+primovex|using\\s+the\\s+app)\\s+(?:today|now|right\\s+now|so\\s+far|this\\s+morning|at\\s+the\\s+moment)\\b`),
    new RegExp(`^${WHO}in$`),
  ].some((pattern) => pattern.test(t));
}

// null when it isn't a management question. Otherwise { toolId, input }.
export function parseManagementQuestion(prompt, conversation = []) {
  const text = String(prompt || "").toLowerCase().replace(/[’‘]/g, "'").trim();
  if (!text) return null;

  // who is in Primovex today, and when the others last signed in ("who's in today?", "who has logged in?", "who hasn't logged in today?")
  if (looksLikeWhoIsIn(text)) return { toolId: "security.whoIsIn", input: {} };

  // when did <someone> last sign in?
  const loginWord = /\b(?:log(?:ged|ging)?\s*(?:in|on)|sign(?:ed|ing)?\s*(?:in|on)|logins?|logons?|last\s+seen|last\s+(?:been\s+)?(?:active|online)|been\s+(?:in|online|on)\s+(?:primovex|the\s+app|the\s+system))\b/.test(text);
  if (loginWord && /\b(?:when|last|latest|recently|has|did|was|since)\b/.test(text) && !/\b(?:how\s+(?:do|to|can)|reset|forgot|password|pin)\b/.test(text)) {
    let { name, pronoun } = nameFromQuestion(text);
    if (!name && pronoun) name = lastPersonMentioned(conversation);
    return { toolId: "security.lastLogin", input: { name } };
  }

  // which fridges have been checked today
  if (/\b(?:fridges?|freezers?)\b/.test(text) && /\b(?:checked|check|checks|logged|recorded|readings?)\b/.test(text) && /\b(?:today|yet|this morning|so far|missed|outstanding|not been)\b/.test(text)) {
    return { toolId: "coldChain.checksToday", input: {} };
  }

  // water temperatures
  if (/\b(?:water|tap|taps|legionella|hot\s+tap|cold\s+tap|outlets?)\b/.test(text) && /\b(?:temp|temps|temperatures?|degrees|readings?|legionella|results?)\b/.test(text)) {
    return { toolId: "compliance.waterTemps", input: { days: daysFromQuestion(text, 30) } };
  }

  // open incidents and the alarm panel, and PAT testing
  const beforeCheck = parseComplianceQuestion(prompt, { stage: "before-last-check" });
  if (beforeCheck) return beforeCheck;

  // when was the last <check> done?
  const kind = checkKindOf(text);
  if (kind && /\b(?:when|last|latest|most\s+recent|previous|overdue|due)\b/.test(text) && /\b(?:done|tested|test|checked|check|carried|completed|run|rung|did|happened|due|overdue|was|were)\b/.test(text)) {
    return { toolId: "compliance.lastCheck", input: { kind } };
  }

  // what is due or overdue in Compliance, or what the caretaker has to do
  const afterCheck = parseComplianceQuestion(prompt, { stage: "after-last-check" });
  if (afterCheck) return afterCheck;

  // SARs
  if ((/\bsars?\b/.test(text) || /subject access/.test(text)) && !hasCaseId(text)) {
    let { name, pronoun } = nameFromQuestion(text.replace(/\bsars?\b/g, " "));
    if (!name && pronoun) name = lastPersonMentioned(conversation);
    return { toolId: "governance.sarOverview", input: { person: name } };
  }

  // concerns: where are we up to
  if (/\b(?:concerns?|complaints?|listening to people)\b/.test(text) && !hasCaseId(text)
    && /\b(?:where|up\s+to|status|how\s+many|outstanding|open|overdue|progress|update|summary|overview|any|all|current|ongoing|live|waiting|with\s+(?:the\s+)?(?:indemnity|insurer|mddus|gmpi|solicitor)|indemnity|insurer|gmpi|nhs\s+resolution|solicitor)\b/.test(text)) {
    return { toolId: "governance.concernsOverview", input: {} };
  }

  return null;
}

// ---- when was the last check -----------------------------------------------------------------------

const FREQUENCY_DAYS = { daily: 1, weekly: 7, monthly: 30, quarterly: 91, annually: 365 };
const KIND_DEFAULT_FREQUENCY = { fire_alarm: "weekly", fire_door: "weekly", defibrillator: "weekly", emergency_equipment: "monthly", water: "monthly" };

const checkTime = (check) => asDate(check.performedAt) || asDate(check.createdAt);

export function lastCheckAnswer({ kind, checks = [], assets = [], legacy = [], now = new Date() }) {
  const info = CHECK_KINDS[kind];
  if (!info) return { text: "I'm not sure which check you mean. I can tell you about the fire alarm, fire doors, defibrillator, emergency equipment and water temperatures." };
  const mine = checks.filter((check) => info.types.includes(check.assetType)).map((check) => ({ check, at: checkTime(check) })).filter((row) => row.at).sort((a, b) => b.at - a.at);
  const legacyRows = legacy.map((row) => ({ legacy: row, at: asDate(row.performedAt) || asDate(row.createdAt) || asDate(row.date) })).filter((row) => row.at).sort((a, b) => b.at - a.at);
  const assetStamps = assets.filter((asset) => info.types.includes(asset.assetType) && asset.active !== false).map((asset) => ({ asset, at: asDate(asset.lastCheckAt) })).filter((row) => row.at).sort((a, b) => b.at - a.at);
  const best = [mine[0], assetStamps[0], legacyRows[0]].filter(Boolean).sort((a, b) => b.at - a.at)[0];
  if (!best) return { text: `I can't find any ${info.label}s recorded yet.`, found: false };

  const who = best.check?.actor?.displayName || best.asset?.lastCheckedByName || best.legacy?.actor?.displayName || best.legacy?.createdByName || "";
  const what = best.check ? best.check.assetLabel || best.check.assetCode : best.asset ? best.asset.label || best.asset.assetCode : "";
  const where = best.check?.location || best.asset?.location || "";
  const result = best.check?.result || best.asset?.lastCheckResult || "";
  const failed = result === "fail";

  const frequency = (best.check && assets.find((a) => a.id === best.check.assetId)?.frequency) || KIND_DEFAULT_FREQUENCY[kind];
  // Fire points and outlets are tested in rotation, so "due" is measured from the latest test of any of them.
  const everyDays = FREQUENCY_DAYS[frequency] || FREQUENCY_DAYS[KIND_DEFAULT_FREQUENCY[kind]];
  const dueOn = new Date(best.at.getTime() + everyDays * DAY);
  const overdue = daysBetween(now, dueOn);

  const parts = [`The last ${info.label} was ${dayLabel(best.at, now)} (${agoLabel(best.at, now)})${what ? `: ${what}${where && !String(what).includes(where) ? `, ${where}` : ""}` : ""}${failed ? ", and it failed" : result === "pass" ? ", and it passed" : ""}${who ? `, done by ${who}` : ""}.`];
  if (kind === "water") {
    const recent = mine.filter((row) => daysBetween(now, row.at) <= 30).length;
    if (recent) parts.push(`${plural(recent, "outlet reading")} in the last 30 days.`);
  }
  parts.push(overdue > 0
    ? `The next one was due ${plural(overdue, "day")} ago, so it is overdue.`
    : overdue === 0 ? "The next one is due today." : `The next one is due by ${dayLabel(dueOn, now)}.`);
  return { text: parts.join(" "), found: true, overdue: overdue > 0, failed, lastAt: best.at };
}

// ---- water temperatures ---------------------------------------------------------------------------------

const rangeLabel = (min, max) => {
  if (min != null && max != null && Number(min) > 0) return `${min}–${max}°C`;
  if (max != null) return `under ${max}°C`;
  if (min != null) return `over ${min}°C`;
  return "";
};

export function waterTempsAnswer({ checks = [], assets = [], days = 30, now = new Date() }) {
  const since = now.getTime() - days * DAY;
  const readings = checks
    .filter((check) => ["water_hot", "water_cold"].includes(check.assetType) && Number.isFinite(Number(check.tempC)))
    .map((check) => ({ ...check, at: checkTime(check), temp: Number(check.tempC) }))
    .filter((check) => check.at && check.at.getTime() >= since)
    .sort((a, b) => b.at - a.at);
  const window = days === 1 ? "today" : days === 7 ? "in the last week" : days === 30 ? "in the last month" : days === 14 ? "in the last fortnight" : `in the last ${plural(days, "day")}`;
  const outlets = assets.filter((asset) => ["water_hot", "water_cold"].includes(asset.assetType) && asset.active !== false);
  if (!readings.length) {
    return { text: outlets.length ? `There are no water temperature readings ${window}. ${plural(outlets.length, "outlet")} ${outlets.length === 1 ? "is" : "are"} set up to be checked.` : "I can't find any water outlets or readings set up yet.", found: false };
  }
  const latest = new Map();
  readings.forEach((reading) => { if (!latest.has(reading.assetId)) latest.set(reading.assetId, reading); });
  const rows = [...latest.values()].sort((a, b) => String(a.assetLabel).localeCompare(String(b.assetLabel), undefined, { numeric: true }));
  const hot = readings.filter((r) => r.assetType === "water_hot");
  const cold = readings.filter((r) => r.assetType === "water_cold");
  const spread = (list) => { const t = list.map((r) => r.temp); return `${Math.min(...t).toFixed(1)}–${Math.max(...t).toFixed(1)}°C`; };
  const outOfRange = readings.filter((r) => r.result === "fail" || (r.maxTempC != null && r.temp > Number(r.maxTempC)) || (r.minTempC != null && r.temp < Number(r.minTempC)));
  const checkedIds = new Set(readings.map((r) => r.assetId));
  const missed = outlets.filter((asset) => !checkedIds.has(asset.id));

  const lines = [`Water temperatures ${window}: ${plural(readings.length, "reading")} across ${plural(latest.size, "outlet")}.`];
  if (hot.length) lines.push(`Hot: ${spread(hot)}${rangeLabel(hot[0].minTempC, hot[0].maxTempC) ? ` (should be ${rangeLabel(hot[0].minTempC, hot[0].maxTempC)})` : ""}.`);
  if (cold.length) lines.push(`Cold: ${spread(cold)}${rangeLabel(cold[0].minTempC, cold[0].maxTempC) ? ` (should be ${rangeLabel(cold[0].minTempC, cold[0].maxTempC)})` : ""}.`);
  lines.push(outOfRange.length
    ? `Outside the safe range: ${outOfRange.slice(0, 5).map((r) => `${r.assetLabel} ${r.temp.toFixed(1)}°C on ${shortDay(r.at)}`).join("; ")}${outOfRange.length > 5 ? ` and ${outOfRange.length - 5} more` : ""}.`
    : "Every reading was inside the safe range.");
  if (missed.length) lines.push(`Not checked ${window}: ${missed.slice(0, 6).map((a) => a.label || a.assetCode).join(", ")}${missed.length > 6 ? ` and ${missed.length - 6} more` : ""}.`);
  lines.push("Latest at each outlet:", ...rows.slice(0, 12).map((r) => `• ${r.assetLabel}: ${r.temp.toFixed(1)}°C (${shortDay(r.at)})`));
  if (rows.length > 12) lines.push(`…and ${rows.length - 12} more outlets.`);
  return { text: lines.join("\n"), found: true, outOfRange: outOfRange.length, missed: missed.length, readings: readings.length };
}

// ---- when did someone last sign in -----------------------------------------------------------------------

const clientLabel = (session) => {
  const bits = [];
  const platform = String(session.platform || session.client || "").toLowerCase();
  if (/android|mobile|phone/.test(platform)) bits.push("on the phone app");
  else if (/desktop|windows|tauri|electron/.test(platform)) bits.push("on the desktop app");
  else if (platform) bits.push(`on ${session.platform || session.client}`);
  return bits.join(" ");
};

// people: [{ uid, name, role, lastSignIn, lastSeen, sessionCount, sessions: [...] }] from usageReport.summariseUsers
export function lastLoginAnswer({ name = "", people = [], days = 90, now = new Date() }) {
  const wanted = tokensOf(name);
  if (!wanted.length) return { text: "Whose sign-in do you want to know about? Ask me something like “when did Craig last log in?”.", found: false };
  const matches = people.filter((person) => {
    const words = tokensOf(person.name);
    return wanted.every((w) => words.some((word) => word.startsWith(w)));
  });
  if (!matches.length) return { text: `I can't find a sign-in for “${name}” in the last ${days} days. They may not have used Primovex in that time, or the name is spelt differently on their account.`, found: false };
  if (matches.length > 1) {
    return { text: `More than one person matches “${name}”: ${matches.slice(0, 5).map((p) => p.name).join(", ")}. Which one do you mean?`, found: false, ambiguous: true, choices: matches.slice(0, 4).map((p) => p.name) };
  }
  const person = matches[0];
  const latest = person.sessions?.[0];
  const signedIn = asDate(person.lastSignIn);
  const seen = asDate(person.lastSeen);
  const active = latest?.status === "active";
  const parts = [`${person.name} last signed in on ${dayLabel(signedIn, now)} at ${timeLabel(signedIn)} (${agoLabel(signedIn, now)})${latest ? ` ${clientLabel(latest)}`.trimEnd() : ""}.`];
  if (active) parts.push("They are in Primovex right now.");
  else if (seen && seen - signedIn > 5 * 60000) parts.push(`They were last active at ${timeLabel(seen)}${daysBetween(seen, signedIn) ? ` on ${shortDay(seen)}` : ""}.`);
  if (person.sessionCount > 1) parts.push(`${plural(person.sessionCount, "session")} in the last ${days} days.`);
  return { text: parts.join(" "), found: true, person: person.name };
}

// Who has been in Primovex today, and for everyone else the last time they signed in.
//   people: summariseUsers(...) from the sign-in records (the last `days` days); directory: every active account as { id, label, role }
//   (null when the list of accounts couldn't be read, in which case only people seen in the records are listed)
const MAX_LISTED = 30;
export function whoIsInAnswer({ people = [], directory = null, now = new Date(), days = 90 }) {
  const seenBy = new Map(people.map((p) => [p.uid, p]));
  const roster = Array.isArray(directory) && directory.length
    ? directory.map((d) => ({ uid: d.id, name: d.label }))
    : people.map((p) => ({ uid: p.uid, name: p.name }));
  if (!roster.length) return { text: "I can't see any sign-in records, so I can't say who is in Primovex.", found: false, counts: { in: 0, out: 0, total: 0 } };

  const rows = roster.map(({ uid, name }) => {
    const p = seenBy.get(uid);
    const signedIn = p ? asDate(p.lastSignIn) : null;
    const latest = p?.sessions?.[0];
    const active = latest?.status === "active";
    return { uid, name: name || p?.name || "Unnamed", signedIn, seen: p ? asDate(p.lastSeen) : null, active, inToday: Boolean(signedIn && (daysBetween(now, signedIn) === 0 || active)) };
  });
  const byName = (a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" });
  const inRows = rows.filter((r) => r.inToday).sort((a, b) => a.signedIn - b.signedIn || byName(a, b));
  const outRows = rows.filter((r) => !r.inToday).sort((a, b) => (b.signedIn ? b.signedIn.getTime() : 0) - (a.signedIn ? a.signedIn.getTime() : 0) || byName(a, b));
  const counts = { in: inRows.length, out: outRows.length, total: rows.length };

  const inLine = (r) => {
    const bits = [`since ${timeLabel(r.signedIn)}`];
    if (r.active) bits.push("in now");
    else if (r.seen && r.seen - r.signedIn > 5 * 60000) bits.push(`last active ${timeLabel(r.seen)}`);
    return `${r.name} (${bits.join(", ")})`;
  };
  const outLine = (r) => (r.signedIn ? `${r.name}: ${shortDay(r.signedIn)} at ${timeLabel(r.signedIn)} (${agoLabel(r.signedIn, now)})` : `${r.name}: no sign-in in the last ${days} days`);
  const cut = (list, make) => {
    const shown = list.slice(0, MAX_LISTED).map(make).join("\n");
    return list.length > MAX_LISTED ? `${shown}\nand ${list.length - MAX_LISTED} more` : shown;
  };

  const parts = [counts.in === 0 ? "Nobody has signed in to Primovex today yet." : `${counts.in} of ${plural(counts.total, "person", "people")} ${counts.in === 1 ? "has" : "have"} been in Primovex today.`];
  if (inRows.length) parts.push(`In today:\n${cut(inRows, inLine)}`);
  if (outRows.length) parts.push(`Not in today, and when they last signed in:\n${cut(outRows, outLine)}`);
  return { text: parts.join("\n\n"), found: true, counts };
}

// ---- SARs ----------------------------------------------------------------------------------------------

const SAR_LABELS = { new: "New", assigned: "Assigned", in_progress: "In progress", quality_check: "Quality check", awaiting_response: "Awaiting response", completed: "Completed", sent: "Sent", archived: "Archived" };
// open until it has been Sent: a SAR marked Completed but not yet sent (awaitingSend) is still open. Ones completed before the Sent step existed have no mark and are finished.
export const sarOpen = (sar) => !(["sent", "archived"].includes(sar.status) || (sar.status === "completed" && sar.awaitingSend !== true));
export const sarDays = (sar, now) => { const due = asDate(sarDue(sar, now)); return due ? daysBetween(due, now) : null; };
const sarWhen = (days) => (days === null ? "no due date" : days < 0 ? `overdue by ${plural(Math.abs(days), "day")}` : days === 0 ? "due today" : `${plural(days, "day")} left`);

export function sarOverviewAnswer({ person = "", sars = [], now = new Date() }) {
  const open = sars.filter(sarOpen).map((sar) => ({ sar, days: sarDays(sar, now) }));
  const byDue = (a, b) => (a.days ?? 9999) - (b.days ?? 9999);
  const line = ({ sar, days }) => `• ${sar.reference || "SAR"}: ${SAR_LABELS[sar.status] || sar.status || "New"}, ${sarWhen(days)}${sar.urgent ? ", urgent" : ""}${person ? "" : sar.assignedToName ? `, with ${sar.assignedToName}` : ", not assigned"}`;

  if (person) {
    const wanted = tokensOf(person);
    const mine = open.filter(({ sar }) => { const words = tokensOf(sar.assignedToName); return wanted.length && wanted.every((w) => words.some((word) => word.startsWith(w))); }).sort(byDue);
    const known = sars.some((sar) => { const words = tokensOf(sar.assignedToName); return wanted.every((w) => words.some((word) => word.startsWith(w))); });
    if (!mine.length) {
      return { text: known ? `${cap(person)} has no outstanding SARs.` : `I can't find any SARs assigned to “${person}”, so none are outstanding for them. If they go by another name on the register, try that.`, count: 0 };
    }
    const overdue = mine.filter((row) => row.days !== null && row.days < 0).length;
    const name = mine[0].sar.assignedToName;
    return {
      text: [`${name} has ${plural(mine.length, "outstanding SAR")}${overdue ? `, ${overdue} of them overdue` : ""}.`, ...mine.slice(0, 8).map(line), ...(mine.length > 8 ? [`…and ${mine.length - 8} more.`] : [])].join("\n"),
      count: mine.length, overdue,
    };
  }

  if (!open.length) return { text: "There are no outstanding SARs.", count: 0 };
  const overdue = open.filter((row) => row.days !== null && row.days < 0);
  const soon = open.filter((row) => row.days !== null && row.days >= 0 && row.days <= 7);
  const unassigned = open.filter(({ sar }) => !sar.assignedToName && !sar.assignedToUid);
  const byStatus = {};
  open.forEach(({ sar }) => { const label = SAR_LABELS[sar.status] || sar.status || "New"; byStatus[label] = (byStatus[label] || 0) + 1; });
  const byPerson = {};
  open.forEach(({ sar }) => { const who = sar.assignedToName || "Not assigned"; byPerson[who] = (byPerson[who] || 0) + 1; });
  const lines = [
    `${plural(open.length, "SAR")} outstanding: ${Object.entries(byStatus).map(([label, n]) => `${n} ${label.toLowerCase()}`).join(", ")}.`,
    overdue.length ? `${overdue.length} overdue${soon.length ? `, ${soon.length} more due within a week` : ""}.` : soon.length ? `None overdue; ${soon.length} due within a week.` : "None overdue or due within a week.",
    `By person: ${Object.entries(byPerson).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([who, n]) => `${who} ${n}`).join(", ")}.`,
  ];
  if (unassigned.length) lines.push(`${plural(unassigned.length, "SAR")} not assigned to anyone.`);
  const urgent = [...open].sort(byDue).slice(0, 4);
  lines.push("Closest to the deadline:", ...urgent.map(line));
  return { text: lines.join("\n"), count: open.length, overdue: overdue.length };
}

// ---- concerns ------------------------------------------------------------------------------------------

const CONCERN_STAGE_LABELS = { received: "received", acknowledged: "acknowledged", listening: "listening discussion", early_resolution: "early resolution", investigation: "being investigated", response: "response being written", learning: "learning", closed: "closed", archived: "archived" };
export const concernOpen = (concern) => !["closed", "archived"].includes(concern.status || "received");

export function concernDeadline(concern, now) {
  const final = asDate(concern.finalResponseDueAt);
  const ack = asDate(concern.acknowledgementDueAt);
  if (!concern.acknowledgedAt && ack && concern.status === "received") {
    const d = daysBetween(ack, now);
    if (d < 0) return { days: d, label: `acknowledgement overdue by ${plural(Math.abs(d), "day")}`, overdue: true };
  }
  if (!final) return { days: null, label: "no final response date", overdue: false };
  const d = daysBetween(final, now);
  return { days: d, label: d < 0 ? `final response overdue by ${plural(Math.abs(d), "day")}` : d === 0 ? "final response due today" : `final response in ${plural(d, "day")}`, overdue: d < 0 };
}

// Where the open cases are with the indemnity insurer, GMPI (NHS Resolution in England) and a solicitor. Counts and waits only:
// no names, no notes. steps are the case steps for any concern (null when this person cannot read them).
export function outsidePartyLines(openConcerns = [], steps = null, now = new Date()) {
  if (!Array.isArray(steps)) return [];
  const byCase = new Map();
  for (const step of steps) byCase.set(step.concernId, [...(byCase.get(step.concernId) || []), step]);
  const waiting = {};
  const backToUs = {};
  let ready = 0;
  let involved = 0;
  for (const concern of openConcerns) {
    const review = caseReviewStatus(concern, byCase.get(concern.id) || [], now);
    if (!review.parties.length) continue;
    involved += 1;
    if (review.ready) ready += 1;
    for (const party of review.parties) {
      if (party.state === "with-them") waiting[party.short] = { n: (waiting[party.short]?.n || 0) + 1, days: Math.max(waiting[party.short]?.days || 0, party.waitingDays || 0) };
      if (party.state === "back-to-us") backToUs[party.short] = (backToUs[party.short] || 0) + 1;
    }
  }
  if (!involved) return [];
  const lines = [];
  const withThem = Object.entries(waiting).map(([who, w]) => `${w.n} with the ${who.toLowerCase()} (longest wait ${plural(w.days, "day")})`);
  if (withThem.length) lines.push(`Waiting for a reply: ${withThem.join(", ")}.`);
  const back = Object.entries(backToUs).map(([who, n]) => `${n} back from the ${who.toLowerCase()}`);
  if (back.length) lines.push(`Back with us to change or add to: ${back.join(", ")}.`);
  if (ready) lines.push(`${plural(ready, "case")} ${ready === 1 ? "has" : "have"} everyone's agreement and ${ready === 1 ? "is" : "are"} ready for the final response.`);
  return lines;
}

// One case: where it is with the outside parties, in a sentence or two (empty when none is involved).
export function caseOutsideLine(concern = {}, steps = [], now = new Date()) {
  const review = caseReviewStatus(concern, steps, now);
  if (!review.parties.length) return "";
  return review.ready ? "Everyone involved has accepted it, so it is ready for the final response." : `Still open with others: ${review.blockers.join(" ")}`;
}

export function concernsOverviewAnswer({ concerns = [], steps = null, now = new Date() }) {
  const open = concerns.filter(concernOpen).map((concern) => ({ concern, deadline: concernDeadline(concern, now) }));
  const yearStart = new Date(now.getFullYear(), 0, 1);
  const closedThisYear = concerns.filter((c) => !concernOpen(c) && (asDate(c.closedAt) || asDate(c.updatedAt) || yearStart) >= yearStart).length;
  if (!open.length) return { text: `There are no open concerns.${closedThisYear ? ` ${closedThisYear} closed so far this year.` : ""}`, count: 0 };
  const byStage = {};
  open.forEach(({ concern }) => { const label = CONCERN_STAGE_LABELS[concern.status] || concern.status; byStage[label] = (byStage[label] || 0) + 1; });
  const overdue = open.filter((row) => row.deadline.overdue);
  const soon = open.filter((row) => !row.deadline.overdue && row.deadline.days !== null && row.deadline.days <= 5);
  const unacknowledged = open.filter(({ concern }) => !concern.acknowledgedAt);
  const lines = [
    `${plural(open.length, "open concern")}: ${Object.entries(byStage).map(([label, n]) => `${n} ${label}`).join(", ")}.`,
    overdue.length ? `${overdue.length} ${overdue.length === 1 ? "is" : "are"} overdue.` : "None are overdue.",
  ];
  if (soon.length) lines.push(`${plural(soon.length, "concern")} due within 5 days.`);
  if (unacknowledged.length) lines.push(`${plural(unacknowledged.length, "concern")} not yet acknowledged.`);
  if (closedThisYear) lines.push(`${closedThisYear} closed so far this year.`);
  lines.push(...outsidePartyLines(open.map((row) => row.concern), steps, now));
  const worst = [...open].sort((a, b) => (a.deadline.days ?? 9999) - (b.deadline.days ?? 9999)).slice(0, 4);
  lines.push("Closest to a deadline:", ...worst.map(({ concern, deadline }) => `• ${concern.reference || "Concern"}: ${CONCERN_STAGE_LABELS[concern.status] || concern.status}, ${deadline.label}${concern.ownerName ? `, owner ${concern.ownerName}` : ", no owner"}`));
  return { text: lines.join("\n"), count: open.length, overdue: overdue.length };
}
