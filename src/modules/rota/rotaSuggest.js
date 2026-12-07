// Changes Primovex can suggest for a built week, each one a click to apply. Worked out from the rota rules by plain logic (no AI, nothing leaves Primovex): every swap of two people's shifts on a day, and
// every move onto an empty shift, is tried; one is offered only when it makes something better, breaks no rule and leaves no new gap. Places fixed by hand are never moved.
import { DAYS, DAY_LABELS, LATE_GROUP, availabilityOn, groupLabel, keptTo, latesAreTheirJob, oneLateEach, partTimes, ruleCoversShift, shiftById, weekDates } from "./rotaModel.js";
import { shiftIdOfKey } from "./rotaEngine.js";
import { checkWeek, setPlace, slotsOfDay } from "./rotaWeek.js";
import { takeProblem } from "./rotaSwap.js";

const MAX_SHOWN = 6;
const PER_REASON = 2; // no more than this many ways of putting the same thing right
const UNEVEN = 3; // this many more lates than someone else over the earlier weeks before it is worth moving one
const WEIGHT = { gap: 1000, secondLate: 400, away: 150, lateEarly: 80, repeat: 40, running: 10, uneven: 5 };
const SECOND_LATE = /has a second late finish this week/; // counted on their own, not as gaps
const TIMES = ["", "once", "twice", "three times", "four times", "five times"];
const times = (n) => TIMES[n] || `${n} times`;

// what is not as good as it could be about a week
function measure(rules, week, absences, history) {
  const people = Object.fromEntries((rules.people || []).map((p) => [p.uid, p]));
  const issues = checkWeek(rules, week, absences);
  const m = { gaps: new Set(issues.filter((i) => i.severity === "gap" && !SECOND_LATE.test(i.text)).map((i) => i.text)), lates: {}, groups: {}, lateEarly: new Set(), running: new Set(), away: new Set(), uneven: 0 };
  let prev = {};
  for (const day of DAYS) {
    const now = {};
    const daySlots = slotsOfDay(rules, day, week.days?.[day]?.closed);
    for (const [key, place] of Object.entries(week.days?.[day]?.slots || {})) {
      const shift = shiftById(rules, shiftIdOfKey(key));
      const p = people[place.uid];
      if (!shift || !p) continue;
      now[p.uid] = shift.group;
      if (shift.group === LATE_GROUP && !latesAreTheirJob(rules, p)) {
        m.lates[p.uid] = (m.lates[p.uid] || 0) + 1;
        m.uneven += history?.counts?.[p.uid]?.[LATE_GROUP] || 0;
      }
      const kept = keptTo(rules, p);
      if (kept.length && !kept.includes(shift.id) && !p.dayRules?.[day] && daySlots.some((s) => kept.includes(s.shift.id))) m.away.add(`${p.uid}|${day}`);
      // someone who rotates: how often they have each kind of shift
      if ((p.mode || "pool") === "pool" && !kept.length) {
        const id = `${p.uid}|${shift.group}`;
        m.groups[id] = (m.groups[id] || 0) + 1;
        if (prev[p.uid] === shift.group) m.running.add(`${p.uid}|${day}`);
      }
      if (rules.settings?.avoidLateThenEarly !== false && prev[p.uid] === "late" && shift.group === "early") m.lateEarly.add(`${p.uid}|${day}`);
    }
    prev = now;
  }
  const extra = (table, over) => Object.values(table).reduce((sum, n) => sum + Math.max(0, n - over), 0);
  m.score = WEIGHT.gap * m.gaps.size + (oneLateEach(rules) ? WEIGHT.secondLate * extra(m.lates, 1) : 0) + WEIGHT.away * m.away.size + WEIGHT.lateEarly * m.lateEarly.size
    + WEIGHT.repeat * extra(m.groups, 2) + WEIGHT.running * m.running.size + WEIGHT.uneven * m.uneven;
  return m;
}

const strip = (text) => text.replace(/^([A-Za-z]+): /, "$1, ");
const dayOf = (id) => DAY_LABELS[id.split("|")[1]];

// what a change puts right, and what it makes worse, in words
function compare(rules, before, after, history) {
  const name = (uid) => (rules.people || []).find((p) => p.uid === uid)?.name || "Someone";
  const fixes = [];
  const costs = [];
  const add = (list, kind, key, text) => list.push({ kind, key, text });
  for (const g of before.gaps) if (!after.gaps.has(g)) add(fixes, "gap", g, `Sorts out ${strip(g).replace(/\.$/, "")}`);
  for (const uid of new Set([...Object.keys(before.lates), ...Object.keys(after.lates)])) {
    const was = before.lates[uid] || 0, now = after.lates[uid] || 0;
    if (oneLateEach(rules) && was > 1 && now < was) add(fixes, "second-late", uid, `${name(uid)} has a late ${times(now) || "not at all"} instead of ${times(was)}`);
    if (oneLateEach(rules) && now > 1 && now > was) add(costs, "second-late", uid, `${name(uid)} would have a late ${times(now)}`);
  }
  const theirs = (uid) => (keptTo(rules, (rules.people || []).find((p) => p.uid === uid)).length === 1 ? "their usual shift" : "one of their normal shifts");
  for (const id of before.away) if (!after.away.has(id)) { const uid = id.split("|")[0]; add(fixes, "usual", id, `${name(uid)} stays on ${theirs(uid)} on ${dayOf(id)}`); }
  for (const id of after.away) if (!before.away.has(id)) { const uid = id.split("|")[0]; add(costs, "usual", id, `${name(uid)} would be off ${theirs(uid).replace("one of their", "their")} on ${dayOf(id)}`); }
  for (const id of before.lateEarly) if (!after.lateEarly.has(id)) add(fixes, "late-early", id, `No early after a late for ${name(id.split("|")[0])} on ${dayOf(id)}`);
  for (const id of after.lateEarly) if (!before.lateEarly.has(id)) add(costs, "late-early", id, `${name(id.split("|")[0])} would have an early after a late on ${dayOf(id)}`);
  for (const id of new Set([...Object.keys(before.groups), ...Object.keys(after.groups)])) {
    const [uid, group] = id.split("|");
    const was = before.groups[id] || 0, now = after.groups[id] || 0;
    if (was > 2 && now < was && group !== LATE_GROUP) add(fixes, "repeat", id, `${name(uid)} has ${groupLabel(rules, group)} ${times(now)} this week instead of ${times(was)}`);
    if (now > 2 && now > was && group !== LATE_GROUP) add(costs, "repeat", id, `${name(uid)} would have ${groupLabel(rules, group)} ${times(now)} this week`);
  }
  // a late passed from someone who has had many to someone who has had few
  const had = (uid) => history?.counts?.[uid]?.[LATE_GROUP] || 0;
  const lost = Object.keys(before.lates).filter((uid) => (after.lates[uid] || 0) < before.lates[uid]);
  const gained = Object.keys(after.lates).filter((uid) => after.lates[uid] > (before.lates[uid] || 0));
  if (lost.length === 1 && gained.length === 1 && had(lost[0]) - had(gained[0]) >= UNEVEN) add(fixes, "uneven", lost[0], `Shares the lates more evenly: ${name(lost[0])} has had ${had(lost[0])} in the earlier weeks, ${name(gained[0])} ${had(gained[0])}`);
  return { fixes, costs };
}

// The changes worth making to one week. Returns [{ id, day, title, moves: [text], fixes: [text], costs: [text], week }] with the most useful first; `week` is the week with the change made (marked as
// fixed by hand, so a rebuild keeps it). history = what was worked before this week (historyBefore). Days before todayIso are left alone.
export function suggestChanges({ rules, week, absences = [], history = {}, todayIso = "", limit = MAX_SHOWN }) {
  if (!week?.days) return [];
  const people = Object.fromEntries((rules.people || []).map((p) => [p.uid, p]));
  const before = measure(rules, week, absences, history);
  const found = [];

  // the times someone is in for on a place: their own time off that day, and a day rule's "until"
  const timesFor = (uid, iso, day, shift) => {
    const t = partTimes(availabilityOn(absences, uid, iso), shift);
    const rule = people[uid].dayRules?.[day];
    const ruleUntil = rule && ruleCoversShift(rule.shift, shift) ? rule.until || null : null;
    return { from: t.from, until: ruleUntil && (!t.until || ruleUntil < t.until) ? ruleUntil : t.until };
  };

  for (const { day, iso } of weekDates(week.mondayIso)) {
    if (todayIso && iso < todayIso) continue;
    const slots = slotsOfDay(rules, day, week.days[day]?.closed);
    const placed = week.days[day]?.slots || {};
    const noCover = new Set(week.days[day]?.noCover || []);
    const fixed = (key) => Boolean(week.edited?.[`${day}|${key}`]);
    for (let i = 0; i < slots.length; i += 1) {
      for (let j = 0; j < slots.length; j += 1) {
        const a = slots[i], b = slots[j];
        const pa = placed[a.key], pb = placed[b.key];
        // a person put somewhere by hand stays there; an essential shift left empty may be offered someone however it came to be empty
        if (!pa || a.shift.id === b.shift.id || fixed(a.key) || (pb && fixed(b.key))) continue;
        if (pb ? j < i : noCover.has(b.key) || !b.shift.essential) continue; // a swap is tried once; a move only onto an empty essential shift
        if (!people[pa.uid] || (pb && !people[pb.uid])) continue;
        if (takeProblem(rules, people[pa.uid], b.shift, day) || (pb && takeProblem(rules, people[pb.uid], a.shift, day))) continue;
        let next = setPlace(week, rules, day, b.key, pa.uid, timesFor(pa.uid, iso, day, b.shift));
        next = setPlace(next, rules, day, a.key, pb ? pb.uid : "", pb ? timesFor(pb.uid, iso, day, a.shift) : null);
        const after = measure(rules, next, absences, history);
        if (after.score >= before.score || [...after.gaps].some((g) => !before.gaps.has(g))) continue;
        const { fixes, costs } = compare(rules, before, after, history);
        if (!fixes.length || costs.some((c) => c.kind === "second-late")) continue;
        const first = people[pa.uid].name, second = pb ? people[pb.uid].name : "";
        found.push({
          id: `${day}|${a.key}|${b.key}`, day, gain: before.score - after.score, reason: `${fixes[0].kind}|${fixes[0].key}`, uids: [pa.uid, pb?.uid].filter(Boolean), costCount: costs.length,
          title: pb ? `${DAY_LABELS[day]}: swap ${first} and ${second}` : `${DAY_LABELS[day]}: move ${first} to ${b.shift.label}`,
          moves: pb ? [`${first}: ${a.shift.label} to ${b.shift.label}`, `${second}: ${b.shift.label} to ${a.shift.label}`] : [`${first}: ${a.shift.label} to ${b.shift.label}`, `${a.shift.label} is left empty`],
          fixes: fixes.map((f) => f.text), costs: costs.map((c) => c.text), week: next,
        });
      }
    }
  }

  // someone who is in with no shift, offered an essential shift that is empty
  for (const { day, iso } of weekDates(week.mondayIso)) {
    if (todayIso && iso < todayIso) continue;
    const placed = week.days[day]?.slots || {};
    const busy = new Set(Object.values(placed).map((p) => p.uid));
    const noCover = new Set(week.days[day]?.noCover || []);
    for (const slot of slotsOfDay(rules, day, week.days[day]?.closed)) {
      if (placed[slot.key] || !slot.shift.essential || noCover.has(slot.key)) continue;
      for (const p of rules.people || []) {
        if (busy.has(p.uid) || !(p.days || []).includes(day) || !availabilityOn(absences, p.uid, iso) || takeProblem(rules, p, slot.shift, day)) continue;
        const next = setPlace(week, rules, day, slot.key, p.uid, timesFor(p.uid, iso, day, slot.shift));
        const after = measure(rules, next, absences, history);
        if (after.score >= before.score || [...after.gaps].some((g) => !before.gaps.has(g))) continue;
        const { fixes, costs } = compare(rules, before, after, history);
        if (!fixes.length || costs.some((c) => c.kind === "second-late")) continue;
        found.push({ id: `${day}|${p.uid}|${slot.key}`, day, gain: before.score - after.score, reason: `${fixes[0].kind}|${fixes[0].key}`, uids: [p.uid], costCount: costs.length, title: `${DAY_LABELS[day]}: put ${p.name} on ${slot.shift.label}`, moves: [`${p.name} has no shift that day: now ${slot.shift.label}`], fixes: fixes.map((x) => x.text), costs: costs.map((x) => x.text), week: next });
      }
    }
  }

  found.sort((x, y) => y.gain - x.gain || x.costCount - y.costCount || DAYS.indexOf(x.day) - DAYS.indexOf(y.day) || x.id.localeCompare(y.id));
  const perReason = {};
  return found.filter((s) => { perReason[s.reason] = (perReason[s.reason] || 0) + 1; return perReason[s.reason] <= PER_REASON; }).slice(0, limit);
}
