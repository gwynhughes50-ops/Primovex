// Builds the reception rota from the rules. Pure logic: rules, absences and what has already been worked go in, a week comes out. Same input, same rota, every time.
//
// How a day is filled:
//   1. Anything the person building the rota fixed by hand stays where it is ("locked").
//   2. Day rules (Karen L on a Wednesday), fixed people (Jack), usual-shift people and "only these shifts" people (Debbie, Karen B) go where their rules say.
//   3. Everyone else rotates through the remaining shifts. Someone who is normally only on certain shifts (Dave, the 8.00 and 8.30 ones) is fitted here too: they stay on one of them unless nobody else can take another.
//      The late finishes are planned over the rest of the week first, so nobody gets two. The best fit is found for the whole day at once (not one shift at a time), looking at:
//        - who is allowed (working that day, not off, not a shift they never do, within their earliest and latest times, not over a weekly limit);
//        - fairness (someone who has had a lot of lates recently is less likely to get another; the Friday late goes round in turn);
//        - not the same shift too often in a week or two days running, and not an early the morning after a late.
//   4. If an essential shift is still empty, someone with a usual shift who can cover it steps in, and the shift they leave is shown as empty.
//   5. Anything still empty is reported. An essential shift that can't be covered is a gap; a non-essential one that is dropped is a note. Nothing is left empty quietly.
import { DAYS, DAY_LABELS, LATE_GROUP, MIN_PART_MINUTES, ROTA_SITES, addDays, availabilityOn, closureNotes, dayClosures, essentialUsualShift, fitsWhole, isLastResort, isOwned, keptTo, latesAreTheirJob, mayTakeShift, onlyOwnersOf, oneLateEach, openPartOf, overlapMinutes, ownersOnDay, partTimes, ruleShiftsOf, shiftById, siteOfShift, toMinutes, weekDates } from "./rotaModel.js";

const BIG = 1e9;
const ESSENTIAL_EMPTY = 100000; // leaving an essential shift empty is always worse than anything else
const BENCH = 400; // a present person with no shift at all
const NO_SPARE = 600; // and who could not be given the morning desk instead
const FAIR_WEIGHT = 100;
const FRIDAY_LATE_WEIGHT = 80;
const REPEAT_WEIGHT = 60; // for each time they have already had this kind of shift this week
const SECOND_LATE = 20000; // a second late finish in a week: only when otherwise an essential shift would be empty
const MOVE_FROM_USUAL = 3000; // taking the supervisor off the shifts they are normally on: only when the day needs it
const OTHER_NORMAL = 5; // one of their normal shifts that is not their usual one
const PLAN_MISS = 300; // giving today's late to someone other than the one the week's plan has for today

export const slotKeyOf = (shift, i) => (Number(shift.count) > 1 ? `${shift.id}#${i + 1}` : shift.id);
export const shiftIdOfKey = (key) => String(key).split("#")[0];

// Minimum-cost assignment (Hungarian algorithm) on a square matrix. Returns, for each row, the column chosen.
export function assignMin(cost) {
  const n = cost.length;
  if (!n) return [];
  const u = new Array(n + 1).fill(0), v = new Array(n + 1).fill(0), p = new Array(n + 1).fill(0), way = new Array(n + 1).fill(0);
  for (let i = 1; i <= n; i += 1) {
    p[0] = i;
    let j0 = 0;
    const minv = new Array(n + 1).fill(Infinity);
    const used = new Array(n + 1).fill(false);
    do {
      used[j0] = true;
      const i0 = p[j0];
      let delta = Infinity, j1 = 0;
      for (let j = 1; j <= n; j += 1) {
        if (used[j]) continue;
        const cur = cost[i0 - 1][j - 1] - u[i0] - v[j];
        if (cur < minv[j]) { minv[j] = cur; way[j] = j0; }
        if (minv[j] < delta) { delta = minv[j]; j1 = j; }
      }
      for (let j = 0; j <= n; j += 1) {
        if (used[j]) { u[p[j]] += delta; v[j] -= delta; } else minv[j] -= delta;
      }
      j0 = j1;
    } while (p[j0] !== 0);
    do { const j1 = way[j0]; p[j0] = p[j1]; j0 = j1; } while (j0);
  }
  const result = new Array(n).fill(-1);
  for (let j = 1; j <= n; j += 1) if (p[j]) result[p[j] - 1] = j - 1;
  return result;
}

// A small steady number from text, so ties are broken the same way every time but not always in favour of the same person.
function jitter(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0) % 4;
}

const emptyCounts = () => ({});
const bump = (counts, uid, group) => { counts[uid] = counts[uid] || {}; counts[uid][group] = (counts[uid][group] || 0) + 1; };
const totalOf = (counts, uid) => Object.values(counts[uid] || {}).reduce((a, b) => a + b, 0);

// Can this person do this shift (for the whole of it, or until `until`) on this day?
export function canDo(person, shift, day, { until = null, from = null } = {}) {
  if ((person.cannotDo || []).includes(shift.id)) return false;
  const start = from ? Math.max(toMinutes(shift.start), toMinutes(from)) : toMinutes(shift.start);
  const end = until ? Math.min(toMinutes(shift.end), toMinutes(until)) : toMinutes(shift.end);
  const earliest = person.earliest?.[day];
  const latest = person.latest?.[day];
  if (earliest && start < toMinutes(earliest)) return false;
  if (latest && end > toMinutes(latest)) return false;
  return true;
}

// history = {
//   counts:      { uid: { group: n } }  what each person has worked in earlier weeks
//   friLate:     { uid: n }             Friday lates done in earlier weeks
//   previous:    { uid: { mon..fri: group } }  last week, so the same pattern is not repeated
//   lastFriday:  { uid: group }         what they did on the Friday before this week
// }
// locked = { mon: { slotKey: uid } }  places fixed by hand, which are kept.
// noCover = { mon: [slotKey] }  shifts the person building the rota said need nobody that day: they are left empty and are not reported.
// closures = surgery closures ({ site, from, to, fromTime, toTime, reason }): a shift at a closed surgery is not staffed, and one that runs into a closure is cut to the open hours.
export function generateWeek({ rules, mondayIso, absences = [], closures = [], history = {}, locked = {}, noCover = {} }) {
  const people = rules?.people || [];
  const byUid = Object.fromEntries(people.map((p) => [p.uid, p]));
  const settings = rules?.settings || {};
  const counts = JSON.parse(JSON.stringify(history.counts || emptyCounts()));
  const friLate = { ...(history.friLate || {}) };
  const previous = history.previous || {};
  const weekCounts = {};
  const issues = [];
  const out = {};
  let prevGroups = { ...(history.lastFriday || {}) }; // what each person did the day before

  const oneLate = oneLateEach(rules);
  const heldToOneLate = (p) => oneLate && Boolean(p) && !latesAreTheirJob(rules, p);
  const isLateKey = (key) => shiftById(rules, shiftIdOfKey(key))?.group === LATE_GROUP;
  // lates they already have this week, with those fixed by hand on later days
  const latesOf = (uid, dayIndex) => (weekCounts[uid]?.[LATE_GROUP] || 0) + DAYS.slice(dayIndex + 1).reduce((n, d) => n + Object.entries(locked[d] || {}).filter(([key, u]) => u === uid && isLateKey(key)).length, 0);
  const shareOf = (uid, group) => ((counts[uid]?.[group] || 0) + (weekCounts[uid]?.[group] || 0)) / (totalOf(counts, uid) + totalOf(weekCounts, uid) + 1);
  // may someone be put on a shift that is not one of their normal ones? Someone who rotates may; someone with a usual shift only where they step in.
  const mayLeave = (p, shift) => (p.mode || "pool") === "pool" || (p.coverShifts || []).includes(shift.id);
  const earlyTomorrow = (person, day) => {
    const tomorrow = DAYS[DAYS.indexOf(day) + 1];
    const rule = tomorrow ? person.dayRules?.[tomorrow] : null;
    return Boolean(rule && ruleShiftsOf(rules, rule.shift).some((x) => x.group === "early") && (person.days || []).includes(tomorrow));
  };

  // Who should have today's late: the lates of the rest of the week are shared out together, one each, so that Friday is not left with only people who have had one.
  const planLates = (dayIndex, todaySlots, busyToday) => {
    const rows = [];
    DAYS.slice(dayIndex).forEach((d, offset) => {
      const iso = addDays(mondayIso, dayIndex + offset);
      if (offset === 0) { for (const s of todaySlots) rows.push({ d, iso, today: true, shift: s.shift }); return; }
      for (const shift of rules.shifts || []) {
        if (shift.group !== LATE_GROUP || !shift.essential || !(shift.days || []).includes(d) || openPartOf(dayClosures(closures, iso), shift) === null) continue;
        for (let i = 0; i < Number(shift.count || 1); i += 1) { const key = slotKeyOf(shift, i); if (!(noCover[d] || []).includes(key) && !locked[d]?.[key]) rows.push({ d, iso, today: false, shift }); }
      }
    });
    if (!rows.some((r) => r.today)) return new Set();
    const team = people.filter((p) => ((p.mode || "pool") === "pool" || keptTo(rules, p).length) && heldToOneLate(p) && latesOf(p.uid, dayIndex) === 0);
    const n = rows.length + team.length;
    const cost = Array.from({ length: n }, (_, r) => Array.from({ length: n }, (_, c) => {
      if (r >= rows.length) return 0;
      if (c >= team.length) return 10000; // nobody has not had one: the day's own fill decides
      const { d, iso, today, shift } = rows[r];
      const p = team[c];
      const avail = availabilityOn(absences, p.uid, iso);
      const kept = keptTo(rules, p);
      if (!(p.days || []).includes(d) || !avail || !fitsWhole(avail, shift) || !canDo(p, shift, d) || !mayTakeShift(rules, p, shift) || p.dayRules?.[d] || (today && busyToday.has(p.uid))) return BIG;
      if (p.maxPerWeek?.[LATE_GROUP] != null && Number(p.maxPerWeek[LATE_GROUP]) < 1) return BIG;
      if (kept.length && !kept.includes(shift.id)) return mayLeave(p, shift) ? MOVE_FROM_USUAL : BIG;
      let v = Math.round(FAIR_WEIGHT * shareOf(p.uid, LATE_GROUP));
      if (settings.rollFridayLate !== false && d === "fri") v += 200 * (friLate[p.uid] || 0);
      if (previous[p.uid]?.[d] === LATE_GROUP) v += 15;
      if (settings.avoidLateThenEarly !== false && earlyTomorrow(p, d)) v += 200;
      return v + jitter(`${p.uid}|late|${iso}`);
    }));
    const pick = assignMin(cost);
    const planned = new Set();
    rows.forEach((row, r) => { const c = pick[r]; if (row.today && c >= 0 && c < team.length && cost[r][c] < BIG) planned.add(team[c].uid); });
    return planned;
  };

  // shifts that belong to someone by their rules (fixed, usual or "only"): the rotation does not touch them
  const reserved = new Set();
  for (const p of people) {
    if (p.mode === "fixed" || p.mode === "usual") reserved.add(p.shift);
    if (p.mode === "only") (p.onlyShifts || []).forEach((id) => reserved.add(id));
  }

  for (const [dayIndex, { day, iso }] of weekDates(mondayIso).entries()) {
    const slots = [];
    const dayClosed = dayClosures(closures, iso); // the surgery closures that fall on this day
    const left = []; // places the coordinator chose to leave empty
    const closedShifts = []; // shifts at a surgery that is shut for (nearly) all of the shift
    for (const shift of rules.shifts || []) {
      if (!(shift.days || []).includes(day)) continue;
      const open = openPartOf(dayClosed, shift);
      if (open === null) { closedShifts.push(shift); continue; }
      // a shift that runs into a closure is cut to the open hours; the cut is kept on the slot so it is shown and saved with the place
      const cut = open.from || open.until ? { ...shift, start: open.from || shift.start, end: open.until || shift.end } : shift;
      for (let i = 0; i < Number(shift.count || 1); i += 1) {
        const key = slotKeyOf(shift, i);
        if ((noCover[day] || []).includes(key)) { left.push(key); continue; }
        slots.push({ key, shift: cut, trim: open.from || open.until ? open : null });
      }
    }
    const assigned = {}; // slotKey -> { uid, until, source }
    const used = new Set();
    // who is in today, and for how much of the day (someone off for part of it is still in, for the rest)
    const availOf = {};
    const present = people.filter((p) => {
      if (!(p.days || []).includes(day)) return false;
      const a = availabilityOn(absences, p.uid, iso);
      if (!a) return false;
      availOf[p.uid] = a;
      return true;
    });
    const presentUids = new Set(present.map((p) => p.uid));
    const firstFree = (shiftId) => slots.find((s) => s.shift.id === shiftId && !assigned[s.key]);
    const laterOf = (a, b) => (a && b ? (toMinutes(a) >= toMinutes(b) ? a : b) : a || b || null);
    const put = (slot, uid, source, times = {}) => {
      const from = laterOf(times.from || null, slot.trim?.from || null);
      const until = (times.until || null) && slot.trim?.until ? (toMinutes(times.until) <= toMinutes(slot.trim.until) ? times.until : slot.trim.until) : (times.until || slot.trim?.until || null);
      assigned[slot.key] = { uid, name: byUid[uid]?.name || "", source, ...(from ? { from } : {}), ...(until ? { until } : {}) };
      used.add(uid);
      bump(weekCounts, uid, slot.shift.group);
    };
    const earlierOf = (a, b) => (a && b ? (toMinutes(a) <= toMinutes(b) ? a : b) : a || b || null);
    const partNote = (name, shift, from, until) => issues.push({ day, iso, severity: "note", text: `${DAY_LABELS[day]}: ${name} is on ${shift.label} ${from ? `from ${from}` : ""}${from && until ? " " : ""}${until ? `until ${until}` : ""} only, so ${from && until ? "the rest" : from ? "the first part" : "the rest"} of the shift is for the team to absorb.` });
    // place someone on a slot, with the times they are in for (their time off, and a rule's "until") and a note when it is only part of the shift
    const putPart = (slot, p, source, ruleUntil = null) => {
      const t = partTimes(availOf[p.uid], slot.shift);
      const until = earlierOf(t.until, ruleUntil && toMinutes(ruleUntil) < toMinutes(slot.shift.end) ? ruleUntil : null);
      put(slot, p.uid, source, { from: t.from, until });
      if (t.from || until) partNote(p.name, slot.shift, t.from, until);
    };

    // 1. places fixed by hand
    for (const [key, uid] of Object.entries(locked[day] || {})) {
      const slot = slots.find((s) => s.key === key);
      if (!slot) {
        const shut = closedShifts.find((x) => shiftIdOfKey(key) === x.id);
        if (shut) issues.push({ day, iso, severity: "note", text: `${DAY_LABELS[day]}: ${byUid[uid]?.name || "someone"} was placed on ${shut.label} by hand but the ${ROTA_SITES[siteOfShift(shut)].toLowerCase()} is closed then, so the place was cleared.` });
        continue;
      }
      if (byUid[uid] && !mayTakeShift(rules, byUid[uid], slot.shift)) {
        issues.push({ day, iso, severity: "note", text: `${DAY_LABELS[day]}: ${byUid[uid].name} was placed on ${slot.shift.label} by hand, but that shift is only for ${onlyOwnersOf(rules, slot.shift).map((o) => o.name).join(" and ")}, so the place was cleared.` });
        continue;
      }
      if (!presentUids.has(uid) || used.has(uid) || assigned[key]) {
        issues.push({ day, iso, severity: "note", text: `${DAY_LABELS[day]}: ${byUid[uid]?.name || "someone"} was placed on ${slot.shift.label} by hand but is not available that day, so the place was cleared.` });
        continue;
      }
      const t = partTimes(availOf[uid], slot.shift);
      put(slot, uid, "locked", t);
    }

    // someone who is normally only on certain shifts, and can do the whole of one today: fitted with the rotation in step 3, strongly preferring those
    const flex = present.filter((p) => {
      const kept = keptTo(rules, p);
      return !used.has(p.uid) && !p.dayRules?.[day] && slots.some((s) => kept.includes(s.shift.id) && fitsWhole(availOf[p.uid], s.shift) && canDo(p, s.shift, day));
    });
    const flexShifts = new Set(flex.map((p) => essentialUsualShift(rules, p)?.id).filter(Boolean));
    const openToPool = (s) => !reserved.has(s.shift.id) || s.shift.essential; // an essential shift whose own person is not in goes round the team

    // 2. day rules, fixed, usual and "only" people
    for (const p of present) {
      if (used.has(p.uid) || flex.includes(p)) continue;
      const dr = p.dayRules?.[day];
      const ruleShifts = dr ? ruleShiftsOf(rules, dr.shift) : [];
      if (dr && ruleShifts.length) {
        // one shift, or any shift of a kind (Early 1 or Early 2): a part shift goes on the later row, so the first row stays whole for someone working all day
        const all = slots.filter((s) => ruleShifts.some((x) => x.id === s.shift.id) && !assigned[s.key]);
        const clear = all.filter((s) => !flexShifts.has(s.shift.id)); // not the supervisor's own, where there is another
        const free = clear.length ? clear : all;
        const slot = dr.until ? free[free.length - 1] : free[0];
        if (slot) { putPart(slot, p, "rule", dr.until || null); continue; }
      }
      if (p.mode === "fixed" || p.mode === "usual") {
        const slot = firstFree(p.shift);
        if (slot) putPart(slot, p, "usual");
      } else if (p.mode === "only") {
        for (const id of p.onlyShifts || []) { const slot = firstFree(id); if (slot) { putPart(slot, p, "usual"); break; } }
      }
    }

    const tooLittle = new Set();
    // 2b. someone in for only part of the day, with no whole shift that fits: they take the shift they overlap most (an essential one first), for the part they are in; the rest is for the team to absorb
    for (const p of [...present].sort((x, y) => String(x.uid).localeCompare(String(y.uid)))) {
      const a = availOf[p.uid];
      if (used.has(p.uid) || flex.includes(p) || (p.mode || "pool") !== "pool" || (a.from === 0 && a.until === 1440)) continue;
      const open = slots.filter((s) => !assigned[s.key] && openToPool(s) && !flexShifts.has(s.shift.id));
      if (open.some((s) => fitsWhole(a, s.shift) && canDo(p, s.shift, day))) continue;
      let best = null;
      for (const s of open) {
        const ov = overlapMinutes(a, s.shift);
        if (ov < MIN_PART_MINUTES) continue;
        const limit = p.maxPerWeek?.[s.shift.group];
        if (limit != null && (weekCounts[p.uid]?.[s.shift.group] || 0) >= Number(limit)) continue;
        if (!canDo(p, s.shift, day, partTimes(a, s.shift))) continue;
        const score = ov + (s.shift.essential ? 30 : 0);
        if (!best || score > best.score) best = { slot: s, score };
      }
      if (best) putPart(best.slot, p, "part");
      else { tooLittle.add(p.uid); issues.push({ day, iso, severity: "note", text: `${DAY_LABELS[day]}: ${p.name} is in for too little of the day to take a shift.` }); }
    }

    // 3. everyone else rotates through the shifts nobody owns
    const rotating = slots.filter((s) => !assigned[s.key] && !isLastResort(s.shift) && (openToPool(s) || flex.some((p) => keptTo(rules, p).includes(s.shift.id))));
    const pool = present.filter((p) => !used.has(p.uid) && ((p.mode || "pool") === "pool" || flex.includes(p)));
    if (rotating.length && pool.length) {
      const planned = oneLate ? planLates(dayIndex, rotating.filter((s) => s.shift.group === LATE_GROUP && s.shift.essential), used) : new Set();
      const rows = rotating.length, cols = pool.length;
      const n = rows + cols;
      // someone left over can still be put on a last-resort shift (the morning desk) afterwards, if their hours allow: leaving over someone who cannot is worse
      const spareOpen = slots.filter((s) => !assigned[s.key] && isLastResort(s.shift));
      const canBeSpare = pool.map((p) => spareOpen.some((s) => fitsWhole(availOf[p.uid], s.shift) && canDo(p, s.shift, day)));
      const cost = Array.from({ length: n }, () => new Array(n).fill(0));
      for (let r = 0; r < n; r += 1) {
        for (let c = 0; c < n; c += 1) {
          if (r < rows && c < cols) {
            const slot = rotating[r], person = pool[c], group = slot.shift.group;
            const limit = person.maxPerWeek?.[group];
            if (!fitsWhole(availOf[person.uid], slot.shift) || !canDo(person, slot.shift, day) || !mayTakeShift(rules, person, slot.shift) || (limit != null && (weekCounts[person.uid]?.[group] || 0) >= Number(limit))) { cost[r][c] = BIG; continue; }
            const secondLate = group === LATE_GROUP && heldToOneLate(person) && latesOf(person.uid, dayIndex) >= 1;
            if (flex.includes(person)) {
              const late = secondLate ? SECOND_LATE : 0;
              if (keptTo(rules, person).includes(slot.shift.id)) cost[r][c] = late + (person.mode === "usual" && slot.shift.id !== person.shift ? OTHER_NORMAL : 0);
              else cost[r][c] = openToPool(slot) && mayLeave(person, slot.shift) ? MOVE_FROM_USUAL + late : BIG;
              continue;
            }
            if (!openToPool(slot)) { cost[r][c] = BIG; continue; }
            let v = Math.round(FAIR_WEIGHT * shareOf(person.uid, group));
            if (secondLate) v += SECOND_LATE;
            else if (group === LATE_GROUP && planned.size && !planned.has(person.uid)) v += PLAN_MISS;
            v += REPEAT_WEIGHT * (weekCounts[person.uid]?.[group] || 0);
            if (prevGroups[person.uid] === group) v += 40; // the same shift two days running
            if (previous[person.uid]?.[day] === group) v += 10; // the same shift on the same day last week
            if (settings.avoidLateThenEarly !== false && prevGroups[person.uid] === "late" && group === "early") v += 250; // weighed above any fairness or repeat
            // tomorrow is already fixed as an early for them (Karen L on a Wednesday), so a late today would be a late then an early
            if (settings.avoidLateThenEarly !== false && group === "late" && earlyTomorrow(person, day)) v += 200;
            if (settings.rollFridayLate !== false && day === "fri" && group === "late") v += FRIDAY_LATE_WEIGHT * (friLate[person.uid] || 0);
            v += jitter(`${person.uid}|${slot.key}|${iso}`);
            cost[r][c] = v;
          } else if (r < rows) {
            cost[r][c] = rotating[r].shift.essential ? ESSENTIAL_EMPTY : 50 + 10 * (Number(rotating[r].shift.dropOrder) || 5); // leave this shift empty: the lower its drop order, the sooner it is given up
          } else if (c < cols) {
            cost[r][c] = flex.includes(pool[c]) ? MOVE_FROM_USUAL + BENCH : canBeSpare[c] || !spareOpen.length ? BENCH : BENCH + NO_SPARE; // this person has no shift
          } else {
            cost[r][c] = 0;
          }
        }
      }
      const pick = assignMin(cost);
      for (let r = 0; r < rows; r += 1) {
        const c = pick[r];
        if (c < 0 || c >= cols || cost[r][c] >= BIG) continue;
        const person = pool[c], slot = rotating[r];
        if (!flex.includes(person)) { put(slot, person.uid, "auto"); continue; }
        const kept = keptTo(rules, person);
        const own = kept.includes(slot.shift.id);
        put(slot, person.uid, own ? (person.mode === "usual" ? "usual" : "auto") : "cover");
        if (!own) issues.push({ day, iso, severity: "note", text: `${DAY_LABELS[day]}: ${person.name} is on ${slot.shift.label} ${kept.length === 1 ? `instead of ${shiftById(rules, kept[0]).label}` : "rather than one of their normal shifts"}, because it was needed.` });
      }
    }

    // 4. cover for an essential shift that is still empty
    for (const slot of slots) {
      if (assigned[slot.key] || !slot.shift.essential) continue;
      const coverers = present.filter((p) => p.mode === "usual" && (p.coverShifts || []).includes(slot.shift.id) && mayTakeShift(rules, p, slot.shift) && fitsWhole(availOf[p.uid], slot.shift) && canDo(p, slot.shift, day) && !(p.maxPerWeek?.[slot.shift.group] != null && (weekCounts[p.uid]?.[slot.shift.group] || 0) >= Number(p.maxPerWeek[slot.shift.group]))
        // someone already on another essential shift stays there: moving them would only move the gap
        && !Object.keys(assigned).some((k) => assigned[k].uid === p.uid && slots.find((s) => s.key === k)?.shift.essential));
      const free = coverers.find((p) => !used.has(p.uid));
      const stepIn = free || coverers[0];
      if (!stepIn) continue;
      if (!free) {
        const leftKey = Object.keys(assigned).find((k) => assigned[k].uid === stepIn.uid);
        if (leftKey) {
          const left = slots.find((s) => s.key === leftKey);
          delete assigned[leftKey];
          issues.push({ day, iso, severity: "note", text: `${DAY_LABELS[day]}: ${stepIn.name} covers ${slot.shift.label}, so ${left.shift.label} is left unstaffed.` });
        }
        used.delete(stepIn.uid);
      }
      put(slot, stepIn.uid, "cover");
    }

    // 4b. the last-resort shifts (the morning desk): whoever the rules give it to (Debbie and Karen) took it in step 2. A place still open goes to someone who is in and has no other shift, only now that
    // every other shift has been filled, so it is never filled at the cost of another. Whoever has had it least goes first, and not someone who finished on a late yesterday.
    for (const slot of slots.filter((s) => !assigned[s.key] && isLastResort(s.shift))) {
      const group = slot.shift.group;
      const options = present
        .filter((p) => !used.has(p.uid) && !tooLittle.has(p.uid) && (p.mode || "pool") === "pool" && fitsWhole(availOf[p.uid], slot.shift) && canDo(p, slot.shift, day)
          && !(p.maxPerWeek?.[group] != null && (weekCounts[p.uid]?.[group] || 0) >= Number(p.maxPerWeek[group])))
        .map((p) => ({ p, score: (counts[p.uid]?.[group] || 0) + 2 * (weekCounts[p.uid]?.[group] || 0) + (prevGroups[p.uid] === "late" ? 5 : 0) + jitter(`${p.uid}|${slot.key}|${iso}`) / 10 }))
        .sort((a, b) => a.score - b.score || String(a.p.uid).localeCompare(String(b.p.uid)));
      if (!options.length) continue;
      put(slot, options[0].p.uid, "spare");
      issues.push({ day, iso, severity: "note", text: `${DAY_LABELS[day]}: ${options[0].p.name} is on ${slot.shift.label} because they are in and have no other shift: more people are in than the other shifts need.` });
    }

    // the closures: say what they did to the day, and who has no shift because of one
    issues.push(...closureNotes(rules, day, iso, dayClosed));
    for (const p of present) {
      if (used.has(p.uid) || p.mode === "pool" || !p.mode || flex.includes(p)) continue;
      const mine = p.mode === "only" ? (p.onlyShifts || []) : [p.shift];
      const lost = closedShifts.filter((x) => mine.includes(x.id));
      if (lost.length && lost.length === mine.filter((id) => (rules.shifts || []).some((x) => x.id === id && (x.days || []).includes(day))).length) issues.push({ day, iso, severity: "note", text: `${DAY_LABELS[day]}: ${p.name} would be on ${lost.map((x) => x.label).join(" or ")}, which is closed, so has no shift.` });
    }

    // 5. whatever is still empty
    const unfilled = [];
    for (const slot of slots) {
      if (assigned[slot.key]) continue;
      unfilled.push(slot.key);
      if (slot.shift.essential) issues.push({ day, iso, severity: "gap", text: `${DAY_LABELS[day]}: nobody is available for ${slot.shift.label} (${slot.shift.start}–${slot.shift.end}).` });
      else if (!issues.some((i) => i.day === day && i.text.includes(`${slot.shift.label} is left unstaffed`))) {
        const owners = ownersOnDay(rules, slot.shift, day);
        const place = slots.filter((s) => s.shift.id === slot.shift.id).indexOf(slot);
        const absentOwner = owners.find((o) => !presentUids.has(o.uid));
        // a shift that belongs to certain people is only worth a note when one of them who should be in is not (the morning desk on a day neither part-timer is due in is not a gap)
        if (isOwned(rules, slot.shift) && place >= owners.length) continue;
        const why = absentOwner ? `${absentOwner.name} is not in` : reserved.has(slot.shift.id) ? "nobody is on it" : "there are not enough people";
        issues.push({ day, iso, severity: "note", text: `${DAY_LABELS[day]}: ${slot.shift.label} is not staffed (${why}).` });
      }
    }
    // a second late finish is said out loud: it only happens when nobody else could take it, or it was put there by hand
    for (const [key, a] of Object.entries(assigned)) {
      if (!isLateKey(key) || !heldToOneLate(byUid[a.uid]) || (weekCounts[a.uid]?.[LATE_GROUP] || 0) < 2) continue;
      issues.push({ day, iso, severity: "gap", text: `${DAY_LABELS[day]}: ${byUid[a.uid].name} has a second late finish this week.` });
    }
    const benched = present.filter((p) => !used.has(p.uid) && !tooLittle.has(p.uid) && ((p.mode || "pool") === "pool" || flex.includes(p))).map((p) => p.uid);
    for (const uid of benched) issues.push({ day, iso, severity: "note", text: dayClosed.length ? `${DAY_LABELS[day]}: ${byUid[uid].name} is not needed because of the closure.` : `${DAY_LABELS[day]}: ${byUid[uid].name} has no shift (more people than shifts).` });

    out[day] = { iso, slots: assigned, unfilled, ...(dayClosed.length ? { closed: dayClosed } : {}), ...(left.length ? { noCover: left } : {}) };
    const nextPrev = {};
    for (const [key, a] of Object.entries(assigned)) {
      const shift = shiftById(rules, shiftIdOfKey(key));
      nextPrev[a.uid] = shift.group;
      if (day === "fri" && shift.group === "late") friLate[a.uid] = (friLate[a.uid] || 0) + 1;
    }
    prevGroups = nextPrev;
  }
  return { mondayIso, days: out, issues, counts: weekCounts };
}

// Build several weeks in a row, each one starting from what the earlier ones already gave out. `existing` holds weeks already saved (with their hand-fixed places) as { mondayIso: week }.
export function generateWeeks({ rules, firstMonday, weeks, absences = [], closures = [], history = {}, lockedByWeek = {}, noCoverByWeek = {} }) {
  const results = [];
  let hist = { counts: JSON.parse(JSON.stringify(history.counts || {})), friLate: { ...(history.friLate || {}) }, previous: history.previous || {}, lastFriday: history.lastFriday || {} };
  for (let w = 0; w < weeks; w += 1) {
    const mondayIso = addDays(firstMonday, 7 * w);
    const week = generateWeek({ rules, mondayIso, absences, closures, history: hist, locked: lockedByWeek[mondayIso] || {}, noCover: noCoverByWeek[mondayIso] || {} });
    results.push(week);
    hist = historyAfter(hist, week, rules);
  }
  return results;
}

// What the history looks like once this week has been worked.
export function historyAfter(history, week, rules) {
  const counts = JSON.parse(JSON.stringify(history.counts || {}));
  const friLate = { ...(history.friLate || {}) };
  const previous = {};
  const lastFriday = {};
  for (const day of DAYS) {
    for (const [key, a] of Object.entries(week.days[day]?.slots || {})) {
      const group = shiftById(rules, shiftIdOfKey(key))?.group;
      if (!group) continue;
      bump(counts, a.uid, group);
      previous[a.uid] = previous[a.uid] || {};
      previous[a.uid][day] = group;
      if (day === "fri") { lastFriday[a.uid] = group; if (group === "late") friLate[a.uid] = (friLate[a.uid] || 0) + 1; }
    }
  }
  return { counts, friLate, previous, lastFriday };
}

// The shift counter for one week (what the rota's counter columns show): { uid: { group: n, total } }. A part shift (until 12) counts as one, as on the current rota.
export function weekCounters(week, rules) {
  const table = {};
  for (const day of DAYS) {
    for (const [key, a] of Object.entries(week.days?.[day]?.slots || {})) {
      const shift = shiftById(rules, shiftIdOfKey(key));
      if (!shift) continue;
      table[a.uid] = table[a.uid] || { total: 0 };
      table[a.uid][shift.group] = (table[a.uid][shift.group] || 0) + 1;
      table[a.uid].total += 1;
    }
  }
  return table;
}
