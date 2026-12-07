const test = require("node:test");
const assert = require("node:assert/strict");
const { AREAS, HOURLY_LIMIT, sendTeamReport } = require("../services/teamReportService");
const { buildPush } = require("../services/pushService");

const NOW = new Date(Date.UTC(2026, 11, 7, 9, 0, 0));

function fakeDb(initial = {}) {
  const store = new Map(Object.entries(initial));
  const sent = [];
  let counter = 0;
  const docRef = (path) => ({ path, get: async () => ({ exists: store.has(path), data: () => store.get(path) }), collection: (sub) => collectionRef(`${path}/${sub}`) });
  const rows = (path, keep) => ({
    docs: [...store.entries()]
      .filter(([key]) => key.startsWith(`${path}/`) && !key.slice(path.length + 1).includes("/"))
      .filter(([, data]) => keep(data))
      .map(([key, data]) => ({ id: key.slice(path.length + 1), data: () => data })),
  });
  const collectionRef = (path) => ({
    doc: (id) => docRef(`${path}/${id ?? `auto${(counter += 1)}`}`),
    get: async () => rows(path, () => true),
    where: (field, op, value) => ({ get: async () => rows(path, (data) => data[field] === value) }),
  });
  return {
    sent,
    collection: (name) => collectionRef(name),
    batch: () => {
      const ops = [];
      return { set: (ref, data) => ops.push([ref, data]), commit: async () => ops.forEach(([ref, data]) => { store.set(ref.path, data); sent.push({ path: ref.path, ...data }); }) };
    },
    runTransaction: async (fn) => fn({ get: async (ref) => ref.get(), set: (ref, value) => store.set(ref.path, value) }),
  };
}

const people = {
  "users/nurse": { role: "Nurse" },
  "users/hca": { role: "HCA" },
  "users/gone": { role: "Nurse", active: false },
  "users/pm": { role: "Practice Manager" },
  "users/admin": { role: "System Admin" },
  "users/reception": { role: "Reception" },
  "users/lead": { role: "Reception", permissionExceptions: { allow: ["governance.concernsTeam"] } },
};
const send = (db, data, callerUid = "reception") => sendTeamReport({ db, callerUid, callerName: "Sam Test", data, now: NOW, capsForRole: async (role) => (role === "System Admin" ? ["*"] : role === "Practice Manager" ? ["governance.concernsTeam"] : []) });
const told = (db) => db.sent.map((n) => n.recipientUid).sort();

test("a stock report goes to the nurses and HCAs who are still active", async () => {
  const db = fakeDb(people);
  const result = await send(db, { area: "inventory", title: "No blue needles in Room 2" });
  assert.deepEqual(told(db), ["hca", "nurse"]);
  assert.equal(result.sent, 2);
  assert.equal(result.team, "Nursing Team");
  assert.equal(db.sent[0].title, "Stock issue: No blue needles in Room 2");
  assert.match(db.sent[0].message, /Reported by Sam Test to the Nursing Team\./);
  assert.equal(db.sent[0].read, false);
});

test("cold chain also tells the Practice Manager, as urgent", async () => {
  const db = fakeDb(people);
  await send(db, { area: "cold_chain", title: "Fridge door seal is split" });
  assert.deepEqual(told(db), ["hca", "nurse", "pm"]);
  assert.equal(db.sent[0].priority, "high");
});

test("governance goes to the concerns team, not to someone who merely has everything", async () => {
  const db = fakeDb(people);
  await send(db, { area: "governance", title: "Post tray left unattended" });
  assert.deepEqual(told(db), ["lead", "pm"]);
});

test("an empty team, or only the reporter, falls back so the report is not lost", async () => {
  const empty = fakeDb(people);
  const result = await send(empty, { area: "cleaning", title: "Spill kit used" });
  assert.deepEqual(told(empty), ["pm"]);
  assert.equal(result.team, "Practice Manager");
  const self = fakeDb(people);
  await send(self, { area: "workforce", title: "Cover needed" }, "pm");
  assert.deepEqual(told(self), ["admin"]);
});

test("patient names and personal details are refused and nothing is sent", async () => {
  for (const title of ["Mr Jones left his bag", "call 07700 900123 about it"]) {
    const db = fakeDb(people);
    await assert.rejects(send(db, { area: "it", title }), /take out names/);
    assert.equal(db.sent.length, 0);
  }
});

test("a barcode number is not mistaken for a phone number", async () => {
  const db = fakeDb(people);
  await send(db, { area: "inventory", title: "Unknown barcode 012345678905" });
  assert.equal(db.sent.length, 2);
});

test("an unknown area or an empty report is refused", async () => {
  await assert.rejects(send(fakeDb(people), { area: "constructor", title: "x" }), /which area/);
  await assert.rejects(send(fakeDb(people), { area: "it", title: "   " }), /what the issue is/);
});

test("there is a limit per person", async () => {
  const db = fakeDb(people);
  for (let i = 0; i < HOURLY_LIMIT; i += 1) await send(db, { area: "it", title: "Printer jam" });
  await assert.rejects(send(db, { area: "it", title: "Printer jam" }));
});

test("what was typed never shows on a phone's lock screen", async () => {
  const db = fakeDb(people);
  for (const area of Object.keys(AREAS)) await send(db, { area, title: "Something wrong", note: "Details here" });
  for (const note of db.sent) assert.equal(buildPush(note, "n1").body, "You have a new notification.");
});
