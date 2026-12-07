// The supervisor is mostly on 8 to 4.30, nobody has two late finishes in a week, the same shift does not keep coming round, and the changes Primovex suggests for a built week are safe ones.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DAYS, DEFAULT_SETTINGS, DEFAULT_SHIFTS, addDays, essentialUsualShift, keptTo, newPerson, oneLateEach, shiftById } from "../src/modules/rota/rotaModel.js";
import { generateWeek, generateWeeks, shiftIdOfKey } from "../src/modules/rota/rotaEngine.js";
import { checkWeek, historyBefore, setPlace, withNames } from "../src/modules/rota/rotaWeek.js";
import { swapPlaces, takeProblem } from "../src/modules/rota/rotaSwap.js";
import { suggestChanges } from "../src/modules/rota/rotaSuggest.js";

let n = 0;
const t = (name, fn) => { fn(); n += 1; console.log(`ok  ${name}`); };
const person = (uid, name, extra = {}) => ({ ...newPerson(uid, name), ...extra });
const LATEST = Object.fromEntries(DAYS.map((d) => [d, "18:30"]));
const makeRules = (daveExtra = {}, settings = {}) => ({
  shifts: DEFAULT_SHIFTS.map((s) => ({ ...s })),
  settings: { ...DEFAULT_SETTINGS, ...settings },
  people: [
    person("dave", "Dave", { mode: "usual", shift: "early1", coverShifts: ["mid", "late"], cannotDo: ["tyelan"], ...daveExtra }),
    person("jack", "Jack", { mode: "fixed", shift: "admin2" }),
    person("helen", "Helen", { earliest: { mon: "09:00", tue: "08:00", wed: "08:00", thu: "09:00", fri: "09:00" }, latest: LATEST, maxPerWeek: { late: 1 } }),
    person("emily", "Emily"), person("kim", "Kim"), person("lewis", "Lewis"), person("libby", "Libby"), person("lucy", "Lucy"),
    person("karenl", "Karen L", { dayRules: { wed: { shift: "group:early", until: "12:00" } } }),
    person("karenb", "Karen B", { mode: "only", onlyShifts: ["desk2"], days: ["wed", "thu", "fri"] }),
    person("debbie", "Debbie", { mode: "only", onlyShifts: ["desk2"], days: ["tue", "wed", "thu"] }),
  ],
});
const rules = makeRules();
const FIRST = "2026-11-16";
const places = (week, day) => Object.entries(week.days[day].slots).map(([key, a]) => ({ key, shiftId: shiftIdOfKey(key), ...a }));
const keyOf = (week, day, uid) => places(week, day).find((p) => p.uid === uid)?.key;
const lateCounts = (week, r = rules) => {
  const out = {};
  for (const day of DAYS) for (const p of places(week, day)) if (shiftById(r, p.shiftId).group === "late") out[p.uid] = (out[p.uid] || 0) + 1;
  return out;
};
const gapsOf = (r, week, absences = []) => checkWeek(r, week, absences).filter((i) => i.severity === "gap").map((i) => i.text);

// a year of random time off, the same every run
let seed = 7;
const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const WHO = ["dave", "helen", "emily", "kim", "lewis", "libby", "lucy", "karenl"];
const year = [];
for (let w = 0; w < 52; w += 1) {
  for (let i = Math.floor(random() * 3); i > 0; i -= 1) {
    const from = addDays(FIRST, 7 * w + Math.floor(random() * 5));
    year.push({ uid: WHO[Math.floor(random() * WHO.length)], from, to: random() < 0.3 ? addDays(from, 2) : from, reason: "leave" });
  }
}
const built = generateWeeks({ rules, firstMonday: FIRST, weeks: 52, absences: year });

t("the supervisor is on Early 1 (8 to 4.30) every day they are in, and the other Early still goes round the team", () => {
  assert.equal(essentialUsualShift(rules, rules.people[0]).id, "early1");
  assert.equal(essentialUsualShift(makeRules({ shift: "desk" }), makeRules({ shift: "desk" }).people[0]), null, "a usual shift that is not essential works as before");
  const others = new Set();
  for (const week of built) {
    for (const day of DAYS) {
      const dave = places(week, day).find((p) => p.uid === "dave");
      if (dave) assert.equal(dave.shiftId, "early1", `${week.mondayIso} ${day}`);
      const second = places(week, day).find((p) => p.shiftId === "early2");
      if (second) others.add(second.uid);
    }
  }
  assert.ok(others.size >= 6, `Early 2 is shared: ${[...others].join()}`);
});

t("when the supervisor is off, Early 1 goes round the team like any essential shift: no gap", () => {
  const absences = [{ uid: "dave", from: FIRST, to: addDays(FIRST, 4), reason: "leave" }];
  const week = generateWeek({ rules, mondayIso: FIRST, absences });
  for (const day of DAYS) {
    const early = places(week, day).find((p) => p.shiftId === "early1");
    assert.ok(early && early.uid !== "dave", day);
  }
  assert.deepEqual(gapsOf(rules, week, absences), []);
});

t("the supervisor is moved to the late only when nobody else can take it, and someone else covers their Early", () => {
  const tight = makeRules();
  for (const p of tight.people) if (!["dave", "jack", "karenb", "debbie"].includes(p.uid)) p.cannotDo = ["late"];
  const week = generateWeek({ rules: tight, mondayIso: FIRST });
  const lates = lateCounts(week, tight);
  assert.deepEqual(Object.keys(lates), ["dave"], "only Dave may do a late here");
  const day = DAYS.find((d) => places(week, d).find((p) => p.uid === "dave")?.shiftId === "late");
  assert.ok(places(week, day).some((p) => p.shiftId === "early1" && p.uid !== "dave"));
  assert.ok(week.issues.some((i) => /Dave is on Late instead of Early 1, because it was needed/.test(i.text)));
});

t("nobody has two late finishes in a week, over a year with random time off", () => {
  assert.equal(oneLateEach(rules), true);
  assert.equal(oneLateEach({ settings: {} }), true, "rules saved before the setting have it on");
  for (const week of built) {
    for (const [uid, count] of Object.entries(lateCounts(week))) assert.equal(count, 1, `${uid} in ${week.mondayIso}`);
    assert.equal(week.issues.filter((i) => i.severity === "gap").length, 0, week.mondayIso);
  }
});

t("when there is no other way, the late is still covered and the second one is said out loud", () => {
  const few = makeRules({ coverShifts: ["mid"] });
  // only three people may do a late, and there are five of them to cover
  for (const p of few.people) if (["helen", "libby", "lucy", "karenl"].includes(p.uid)) p.cannotDo = ["late"];
  const week = generateWeek({ rules: few, mondayIso: FIRST });
  for (const day of DAYS) assert.ok(places(week, day).some((p) => p.shiftId === "late"), `late covered on ${day}`);
  assert.ok(week.issues.some((i) => i.severity === "gap" && /has a second late finish this week/.test(i.text)));
  assert.ok(gapsOf(few, week).some((text) => /has a second late finish this week/.test(text)), "and the check says the same");
});

t("a late fixed by hand later in the week counts, so the same person is not given an earlier one", () => {
  for (const uid of ["kim", "lucy", "emily", "lewis", "libby"]) {
    const week = generateWeek({ rules, mondayIso: FIRST, locked: { fri: { late: uid } } });
    assert.equal(lateCounts(week)[uid], 1, uid);
  }
});

t("the rule can be switched off, and someone whose job is the late is not held to it", () => {
  const off = makeRules({}, { oneLateEach: false });
  let week = generateWeek({ rules: off, mondayIso: FIRST });
  week = setPlace(setPlace(week, off, "mon", "late", "kim"), off, "tue", "late", "kim");
  assert.ok(!gapsOf(off, week).some((text) => /second late/.test(text)));
  const lateOwner = makeRules();
  lateOwner.people.push(person("nina", "Nina", { mode: "fixed", shift: "late" }));
  const theirs = generateWeek({ rules: lateOwner, mondayIso: FIRST });
  assert.equal(lateCounts(theirs, lateOwner).nina, 5);
  assert.ok(!gapsOf(lateOwner, theirs).some((text) => /second late/.test(text)));
});

t("a second late put in by hand is flagged, and a phone swap that would make one is refused", () => {
  const week = { ...withNames(generateWeek({ rules, mondayIso: FIRST }), rules), edited: {} };
  const who = week.days.mon.slots.late.uid;
  const tueKey = keyOf(week, "tue", who);
  const result = swapPlaces({ rules, weeks: { [FIRST]: week }, a: { monday: FIRST, day: "tue", key: tueKey }, b: { monday: FIRST, day: "tue", key: "late" } });
  assert.equal(result.ok, false);
  assert.match(result.problems.join(" "), /second late finish|more than 1 late/);
});

t("the same kind of shift does not keep coming round in one week", () => {
  for (const week of built) {
    const seen = {};
    for (const day of DAYS) for (const p of places(week, day)) {
      if ((rules.people.find((x) => x.uid === p.uid).mode || "pool") !== "pool") continue;
      const id = `${p.uid}|${shiftById(rules, p.shiftId).group}`;
      seen[id] = (seen[id] || 0) + 1;
    }
    assert.ok(Math.max(...Object.values(seen)) <= 2, `${week.mondayIso}: ${JSON.stringify(seen)}`);
  }
});

t("someone who rotates may swap onto an essential shift that is somebody's usual one", () => {
  const kim = rules.people.find((p) => p.uid === "kim");
  assert.equal(takeProblem(rules, kim, shiftById(rules, "early1"), "mon"), "");
  assert.match(takeProblem(rules, kim, shiftById(rules, "admin2"), "mon"), /belongs to others/);
});

const saved = Object.fromEntries(generateWeeks({ rules, firstMonday: FIRST, weeks: 8 }).map((w) => [w.mondayIso, { ...withNames(w, rules), edited: {} }]));
const target = addDays(FIRST, 35);
const history = historyBefore(saved, target, rules);
const suggest = (week, extra = {}) => suggestChanges({ rules, week, history, ...extra });

t("a freshly built week has nothing to suggest", () => {
  for (const week of Object.values(saved)) assert.deepEqual(suggestChanges({ rules, week, history: historyBefore(saved, week.mondayIso, rules) }), [], week.mondayIso);
});

// the week as built, with Monday's late person given Wednesday's late as well, by hand
const secondLate = () => {
  const week = saved[target];
  const mon = week.days.mon.slots.late.uid;
  const wed = week.days.wed.slots.late.uid;
  return { who: mon, week: setPlace(setPlace(week, rules, "wed", keyOf(week, "wed", mon), wed), rules, "wed", "late", mon) };
};

t("a second late made by hand gets a suggestion that puts it right in one click, without moving what was fixed by hand", () => {
  const { who, week } = secondLate();
  assert.ok(gapsOf(rules, week).some((text) => /second late/.test(text)));
  const [first] = suggest(week);
  assert.ok(first, "something is suggested");
  assert.match(first.fixes.join(" "), /has a late once instead of twice/);
  assert.equal(first.day, "mon", "Wednesday was fixed by hand, so Monday is the one changed");
  assert.deepEqual(gapsOf(rules, first.week), []);
  assert.equal(lateCounts(first.week)[who], 1);
  assert.equal(first.week.days.wed.slots.late.uid, who, "the hand change stays");
  assert.ok(Object.keys(first.week.edited).length > Object.keys(week.edited).length, "the applied change is kept at the next build");
  assert.match(first.title, /^Monday: swap /);
});

t("no suggestion leaves a new gap or gives anyone a second late", () => {
  const { week } = secondLate();
  const holed = setPlace(week, rules, "thu", "tyelan", "");
  const list = suggest(holed);
  assert.ok(list.length);
  const before = new Set(gapsOf(rules, holed).filter((text) => !/second late/.test(text)));
  for (const s of list) {
    for (const text of gapsOf(rules, s.week)) if (!/second late/.test(text)) assert.ok(before.has(text), `${s.title}: ${text}`);
    assert.ok(Object.values(lateCounts(s.week)).filter((c) => c > 1).length <= 1, s.title);
  }
  assert.ok(list.some((s) => s.fixes.some((f) => /Ty Elan/.test(f))), "the empty Ty Elan is offered someone");
});

t("a supervisor moved off their Early by hand elsewhere is offered it back; days already gone are left alone", () => {
  const week = saved[target];
  const daveDay = "tue";
  const mid = week.days.tue.slots.mid.uid;
  // swapped without marking it as fixed, as a rebuild around other changes might leave it
  const moved = { ...setPlace(setPlace(week, rules, daveDay, "mid", "dave"), rules, daveDay, "early1", mid), edited: {} };
  const list = suggest(moved);
  assert.ok(list.some((s) => s.fixes.includes("Dave stays on their usual shift on Tuesday")), JSON.stringify(list.map((s) => s.fixes)));
  assert.deepEqual(suggest(moved, { todayIso: addDays(target, 2) }).filter((s) => s.day === "mon" || s.day === "tue"), []);
});

t("the page offers the setting and the suggestions, with Apply and Undo; no AI is involved", () => {
  const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
  assert.match(read("../src/components/rota/RotaRulesPanel.jsx"), /Nobody has more than one late finish in a week/);
  const panel = read("../src/components/rota/RotaWeekPanel.jsx");
  assert.match(panel, /<RotaSuggestions /);
  assert.match(panel, /canManage \? suggestChanges/);
  assert.match(read("../src/components/rota/RotaSuggestions.jsx"), />Apply<\/button>/);
  assert.match(read("../src/components/rota/RotaSuggestions.jsx"), />Undo<\/button>|\/>Undo<\/button>/);
  assert.doesNotMatch(read("../src/modules/rota/rotaSuggest.js"), /from "firebase|fetch\(|httpsCallable/);
});

// "Normally only on these shifts": Dave rotates, but is meant to be on the 8.00 and 8.30 shifts
const NORMAL = ["early1", "early2", "admin3", "desk"];
const keptRules = makeRules({ mode: "pool", shift: "", coverShifts: [], keepTo: NORMAL });
const keptYear = generateWeeks({ rules: keptRules, firstMonday: FIRST, weeks: 52, absences: year });
const daveDays = (weeks) => weeks.flatMap((week) => DAYS.map((day) => ({ week, day, place: places(week, day).find((p) => p.uid === "dave") })).filter((x) => x.place));

t("someone kept to the 8.00 and 8.30 shifts is on one of them unless nobody else can take another", () => {
  const away = daveDays(keptYear).filter((x) => !NORMAL.includes(x.place.shiftId));
  assert.ok(away.length / daveDays(keptYear).length < 0.03, `off their shifts on ${away.length} of ${daveDays(keptYear).length} days`);
  for (const { week, day, place } of away) {
    const dave = keptRules.people[0];
    for (const other of places(week, day).filter((p) => NORMAL.includes(p.shiftId))) {
      const who = keptRules.people.find((p) => p.uid === other.uid);
      const swap = swapPlaces({ rules: keptRules, weeks: { [week.mondayIso]: withNames(week, keptRules) }, absences: year, a: { monday: week.mondayIso, day, key: place.key }, b: { monday: week.mondayIso, day, key: other.key } });
      assert.ok(!swap.ok || takeProblem(keptRules, dave, shiftById(keptRules, other.shiftId), day) || takeProblem(keptRules, who, shiftById(keptRules, place.shiftId), day), `${week.mondayIso} ${day}: Dave on ${place.shiftId} could swap with ${who.name}`);
    }
  }
  const loose = generateWeeks({ rules: makeRules({ mode: "pool", shift: "", coverShifts: [] }), firstMonday: FIRST, weeks: 8 });
  assert.ok(daveDays(loose).some((x) => !NORMAL.includes(x.place.shiftId)), "without the setting they rotate like anyone else");
});

t("they still step onto another shift when the day needs it", () => {
  const monday = FIRST;
  const only = { ...keptRules, people: keptRules.people.filter((p) => ["dave", "emily", "kim", "lewis"].includes(p.uid)) };
  const week = generateWeek({ rules: only, mondayIso: monday });
  const dave = places(week, "mon").find((p) => p.uid === "dave");
  assert.ok(dave, "has a shift");
  assert.equal(places(week, "mon").filter((p) => shiftById(only, p.shiftId).essential).length, 4, "all four people are on essential shifts");
  const short = { ...keptRules, people: keptRules.people.filter((p) => p.uid === "dave") };
  const alone = generateWeek({ rules: { ...short, shifts: short.shifts.filter((x) => x.id === "admin2" || x.id === "desk") }, mondayIso: monday });
  assert.equal(places(alone, "mon").find((p) => p.uid === "dave").shiftId, "desk", "a normal shift when nothing essential needs them");
  const midOnly = generateWeek({ rules: { ...short, shifts: short.shifts.filter((x) => x.id === "mid") }, mondayIso: monday });
  assert.equal(places(midOnly, "mon").find((p) => p.uid === "dave").shiftId, "mid");
  assert.ok(midOnly.issues.every((i) => i.severity === "note" || !/Mid/.test(i.text)));
});

t("a week already built with them on Mid is offered the swap", () => {
  const week = withNames(generateWeek({ rules: keptRules, mondayIso: FIRST }), keptRules);
  const mid = places(week, "tue").find((p) => p.shiftId === "mid");
  const own = places(week, "tue").find((p) => p.uid === "dave");
  const slots = week.days.tue.slots;
  [slots[mid.key], slots[own.key]] = [slots[own.key], slots[mid.key]]; // Dave on Mid, the person who had it on Dave's shift
  assert.ok(checkWeek(keptRules, week).some((i) => /Dave is on Mid, which is not one of their normal shifts/.test(i.text)));
  const offered = suggestChanges({ rules: keptRules, week });
  const swap = offered.find((x) => x.day === "tue" && x.fixes.some((f) => /Dave stays on one of their normal shifts/.test(f)));
  assert.ok(swap, offered.map((x) => x.title).join("; "));
  assert.ok(NORMAL.includes(places(swap.week, "tue").find((p) => p.uid === "dave").shiftId));
});

t("it works with a usual shift too, and is ignored for fixed people", () => {
  const r = makeRules({ keepTo: ["early2", "admin3"] });
  const dave = r.people[0];
  assert.deepEqual(keptTo(r, dave), ["early1", "early2", "admin3"]);
  assert.equal(takeProblem(r, dave, shiftById(r, "admin3"), "tue"), "");
  assert.deepEqual(keptTo(r, { ...dave, mode: "fixed" }), []);
  for (const week of generateWeeks({ rules: r, firstMonday: FIRST, weeks: 8 })) {
    for (const x of daveDays([week])) assert.ok(keptTo(r, dave).includes(x.place.shiftId), `${week.mondayIso} ${x.day} ${x.place.shiftId}`);
  }
});

console.log(`\n${n} passed`);
