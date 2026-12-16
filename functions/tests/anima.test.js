const test = require("node:test");
const assert = require("node:assert/strict");
const anima = require("../services/animaService");
const animaFunctions = require("../services/animaFunctions");
const { animaEnabledFor } = require("../services/moduleAccess");

const pdf = (pages = 1, extra = 0) => Buffer.from(`%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [] /Count ${pages} >> endobj\n${Array.from({ length: pages }, (_, i) => `${i + 3} 0 obj << /Type /Page /Parent 2 0 R >> endobj\n`).join("")}${"x".repeat(extra)}\n%%EOF\n`, "latin1");
const b64 = (buf) => buf.toString("base64");

test("what may be dropped: a PDF of a sensible size, counted by pages, never anything else", () => {
  assert.equal(anima.decodePdf(b64(pdf(2))).length, pdf(2).length);
  assert.equal(anima.decodePdf("data:application/pdf;base64," + b64(pdf(1))).length, pdf(1).length);
  assert.throws(() => anima.decodePdf(""), /could not be read/);
  assert.throws(() => anima.decodePdf("not base64!!"), /could not be read/);
  assert.throws(() => anima.decodePdf(b64(Buffer.from("<html>hello</html>"))), /Only a scanned letter/);
  assert.throws(() => anima.decodePdf(b64(pdf(1, anima.MAX_PDF_BYTES))), /too big/);
  assert.equal(anima.countPages(pdf(3)), 3, "page objects are counted, the Pages tree is not");
  assert.equal(anima.countPages(Buffer.from("%PDF-1.4 nothing")), 1);
});

test("the file name is made from the time and the record, never from anything typed", () => {
  const name = anima.folderName("AbCd1234efgh", new Date("2026-12-16T14:32:00Z"));
  assert.equal(name, "Letter 2026-12-16 14-32 abcd");
  assert.equal(anima.folderName("x", new Date("2026-07-01T10:05:00Z")), "Letter 2026-07-01 11-05 x", "in London time");
});

test("a letter nobody picks up is thrown away, and a failing save is tried a few times and then given up", () => {
  const now = Date.now();
  assert.equal(anima.isExpired({ status: "waiting", createdAt: now - 49 * 3600000 }, now), true);
  assert.equal(anima.isExpired({ status: "waiting", createdAt: now - 47 * 3600000 }, now), false);
  assert.equal(anima.isExpired({ status: "delivered", createdAt: now - 99 * 3600000 }, now), false);
  assert.deepEqual(anima.afterDelivery({ attempts: 0 }, { ok: true }), { status: "delivered", deleteFile: true, attempts: 0 });
  assert.deepEqual(anima.afterDelivery({ attempts: 0 }, { ok: false, problem: "folder-missing" }), { status: "waiting", deleteFile: false, attempts: 1, lastProblem: "folder-missing" });
  assert.equal(anima.afterDelivery({ attempts: 1 }, { ok: false, problem: "free words from a person" }).lastProblem, "other", "only a short code is ever kept");
  const last = anima.afterDelivery({ attempts: anima.MAX_ATTEMPTS - 1 }, { ok: false, problem: "save-failed" });
  assert.equal(last.status, "failed"); assert.equal(last.deleteFile, true, "a failed letter is not kept either");
});

test("the log shows who, when, pages and where it got to, and nothing from the letter", () => {
  const row = anima.logRow("id1", { status: "failed", pages: 3, createdByName: "Gwyn", createdAt: 1000, lastProblem: "save-failed", attempts: 5, fileName: "Smith J.pdf", base64: "AAAA", note: "patient John" });
  assert.deepEqual(row, { id: "id1", status: "failed", pages: 3, byName: "Gwyn", createdAt: 1000, deliveredAt: null, problem: "save-failed", attempts: 5 });
});

test("the switch is off unless it is deliberately turned on", () => {
  assert.equal(animaEnabledFor(undefined, "u1"), false);
  assert.equal(animaEnabledFor({ moduleToggles: {} }, "u1"), false);
  assert.equal(animaEnabledFor({ moduleToggles: { documents: { disabled: false } } }, "u1"), false, "Document reading does not turn it on");
  assert.equal(animaEnabledFor({ moduleToggles: { anima: { disabled: true, allowUids: ["u1"] } } }, "u1"), true, "only me");
  assert.equal(animaEnabledFor({ moduleToggles: { anima: { disabled: true, allowUids: ["u1"] } } }, "u2"), false);
  assert.equal(animaEnabledFor({ moduleToggles: { anima: { disabled: false } } }, "u2"), true);
});

// ---- the functions, against an in-memory database and drop box ----
class HttpsError extends Error { constructor(code, message) { super(message); this.code = code; } }
function world({ toggle = { disabled: true, allowUids: ["gwyn", "pc"] }, caps = { gwyn: ["anima.send", "anima.deliver"], pc: ["anima.deliver"], sender: ["anima.send"], nobody: [] } } = {}) {
  const store = new Map(); // "collection/id" -> data
  const files = new Map();
  let n = 0;
  const key = (c, id) => `${c}/${id}`;
  const stamp = (v) => (v && v.__server ? Date.now() : v);
  const docRef = (c, id) => ({
    id, async get() { const d = store.get(key(c, id)); return { exists: Boolean(d), id, ref: docRef(c, id), data: () => d }; },
    async set(d) { store.set(key(c, id), Object.fromEntries(Object.entries(d).map(([k, v]) => [k, stamp(v)]))); },
    async update(d) { store.set(key(c, id), { ...store.get(key(c, id)), ...Object.fromEntries(Object.entries(d).map(([k, v]) => [k, stamp(v)])) }); },
  });
  const query = (c, filters = [], max = 1000, order = null) => ({
    where: (f, op, v) => query(c, [...filters, [f, v]], max, order),
    limit: (m) => query(c, filters, m, order), orderBy: (f, dir) => query(c, filters, max, [f, dir]),
    count: () => ({ get: async () => ({ data: () => ({ count: rows().length }) }) }),
    get: async () => ({ size: rows().length, docs: rows().map(([id, d]) => ({ id, ref: docRef(c, id), data: () => d })) }),
  });
  const rows = () => [];
  const makeQuery = (c, filters = [], max = 1000, order = null) => {
    const rowsOf = () => { let list = [...store.entries()].filter(([k]) => k.startsWith(`${c}/`)).map(([k, d]) => [k.slice(c.length + 1), d]).filter(([, d]) => filters.every(([f, v]) => d[f] === v)); if (order) list.sort((a, b) => (order[1] === "desc" ? -1 : 1) * ((a[1][order[0]] || 0) - (b[1][order[0]] || 0))); return list.slice(0, max); };
    return {
      where: (f, op, v) => makeQuery(c, [...filters, [f, v]], max, order), limit: (m) => makeQuery(c, filters, m, order), orderBy: (f, dir) => makeQuery(c, filters, max, [f, dir]),
      count: () => ({ get: async () => ({ data: () => ({ count: rowsOf().length }) }) }),
      get: async () => ({ size: rowsOf().length, docs: rowsOf().map(([id, d]) => ({ id, ref: docRef(c, id), data: () => d })) }),
    };
  };
  const db = { collection: (c) => ({ doc: (id) => docRef(c, id || `auto${String(++n).padStart(12, "0")}`), ...makeQuery(c) }) };
  store.set("practice_config/main", { moduleToggles: { anima: toggle } });
  for (const uid of Object.keys(caps)) store.set(`users/${uid}`, { role: "Practice Manager", displayName: `Person ${uid}`, uid });
  const bucketOf = () => ({ file: (name) => ({ async save(bytes) { files.set(name, Buffer.from(bytes)); }, async delete() { files.delete(name); }, async download() { return [files.get(name)]; } }) });
  const fns = animaFunctions({
    db, onCall: (opts, fn) => fn, onSchedule: (opts, fn) => fn, HttpsError, bucketOf,
    assertSignedIn: (r) => { if (!r.auth) throw new HttpsError("unauthenticated", "Sign in"); },
    getEffectiveCapabilities: async (_db, _role, profile) => caps[profile.uid] || [],
    hasCapability: (have, need) => have.includes("*") || have.includes(need),
  });
  const as = (uid, data) => ({ auth: uid ? { uid } : null, data });
  return { fns, store, files, as, FieldValue: null };
}
// serverTimestamp placeholders become real times in the fake
const FV = require("firebase-admin/firestore").FieldValue;
const realStamp = () => FV.serverTimestamp();

test("the whole trip: sent, waiting, fetched, saved, and the held copy is deleted", async () => {
  const w = world();
  const sent = await w.fns.animaDropOff(w.as("gwyn", { base64: b64(pdf(3)) }));
  assert.equal(sent.pages, 3);
  assert.equal(w.files.size, 1, "held while it waits");
  const [{ id }] = (await w.fns.animaWaiting(w.as("pc", {}))).rows;
  assert.equal(id, sent.id);
  const got = await w.fns.animaFetch(w.as("pc", { id }));
  assert.match(got.name, /^Letter \d{4}-\d{2}-\d{2} \d{2}-\d{2} /); assert.equal(Buffer.from(got.base64, "base64").length, pdf(3).length);
  const done = await w.fns.animaDelivered(w.as("pc", { id, ok: true }));
  assert.equal(done.row.status, "delivered"); assert.equal(w.files.size, 0, "deleted once it is in the folder");
  const record = w.store.get(`anima_drop/${id}`);
  assert.deepEqual(Object.keys(record).sort(), ["attempts", "bytes", "createdAt", "createdByName", "createdByUid", "dayKey", "deliveredAt", "deliveredByName", "deliveredByUid", "pages", "schemaVersion", "status"]);
  assert.equal(JSON.stringify(record).includes("JVBER"), false, "nothing of the letter is kept in the record");
  assert.equal((await w.fns.animaWaiting(w.as("pc", {}))).rows.length, 0);
  assert.equal((await w.fns.animaDelivered(w.as("pc", { id, ok: true }))).ok, true, "telling it twice does nothing twice");
});

test("a failed save keeps the letter and counts the try; five failures drop it", async () => {
  const w = world();
  const { id } = await w.fns.animaDropOff(w.as("gwyn", { base64: b64(pdf(1)) }));
  for (let i = 1; i < anima.MAX_ATTEMPTS; i += 1) { const r = await w.fns.animaDelivered(w.as("pc", { id, ok: false, problem: "folder-missing" })); assert.equal(r.row.status, "waiting"); assert.equal(w.files.size, 1); }
  const last = await w.fns.animaDelivered(w.as("pc", { id, ok: false, problem: "folder-missing" }));
  assert.equal(last.row.status, "failed"); assert.equal(w.files.size, 0);
});

test("the switch and the permission are checked on every call", async () => {
  const off = world({ toggle: { disabled: true, allowUids: [] } });
  await assert.rejects(() => off.fns.animaDropOff(off.as("gwyn", { base64: b64(pdf(1)) })), /switched off/);
  await assert.rejects(() => off.fns.animaLog(off.as("gwyn", {})), /switched off/);
  const w = world({ toggle: { disabled: false, allowUids: [] } });
  await assert.rejects(() => w.fns.animaDropOff(w.as(null, { base64: b64(pdf(1)) })), /Sign in/);
  await assert.rejects(() => w.fns.animaDropOff(w.as("nobody", { base64: b64(pdf(1)) })), /permission/);
  await assert.rejects(() => w.fns.animaDropOff(w.as("pc", { base64: b64(pdf(1)) })), /permission/, "the pickup PC cannot send");
  await assert.rejects(() => w.fns.animaWaiting(w.as("nobody", {})), /permission/);
  const onlyMe = world();
  await assert.rejects(() => onlyMe.fns.animaDropOff(onlyMe.as("nobody", { base64: b64(pdf(1)) })), /switched off/, "\"only me\" does not let anyone else in");
  const other = world({ toggle: { disabled: false, allowUids: [] } });
  const sent = await other.fns.animaDropOff(other.as("sender", { base64: b64(pdf(1)) }));
  await assert.rejects(() => other.fns.animaWaiting(other.as("sender", {})), /permission/, "a sender cannot list what is waiting");
  await assert.rejects(() => other.fns.animaFetch(other.as("sender", { id: sent.id })), /permission/, "a sender cannot fetch a letter");
  await assert.rejects(() => other.fns.animaDelivered(other.as("sender", { id: sent.id, ok: true })), /permission/);
});

test("something that is not a PDF, or not a letter's id, is refused", async () => {
  const w = world();
  await assert.rejects(() => w.fns.animaDropOff(w.as("gwyn", { base64: b64(Buffer.from("hello world")) })), /Only a scanned letter/);
  assert.equal(w.files.size, 0);
  await assert.rejects(() => w.fns.animaFetch(w.as("pc", { id: "../../etc/passwd" })), /not a letter/);
  await assert.rejects(() => w.fns.animaFetch(w.as("pc", { id: "doesnotexist1" })), /no longer waiting/);
});

test("the log is yours if you can only send, everyone's on the work PC", async () => {
  const w = world({ toggle: { disabled: false, allowUids: [] }, caps: { a: ["anima.send"], b: ["anima.send"], pc: ["anima.deliver"] } });
  await w.fns.animaDropOff(w.as("a", { base64: b64(pdf(1)) }));
  await w.fns.animaDropOff(w.as("b", { base64: b64(pdf(2)) }));
  const mine = await w.fns.animaLog(w.as("a", {}));
  assert.equal(mine.rows.length, 1); assert.equal(mine.canDeliver, false);
  const all = await w.fns.animaLog(w.as("pc", {}));
  assert.equal(all.rows.length, 2); assert.equal(all.canDeliver, true);
});

test("the sweep throws away a letter that has waited too long, and leaves a fresh one", async () => {
  const w = world();
  const old = await w.fns.animaDropOff(w.as("gwyn", { base64: b64(pdf(1)) }));
  const fresh = await w.fns.animaDropOff(w.as("gwyn", { base64: b64(pdf(1)) }));
  w.store.set(`anima_drop/${old.id}`, { ...w.store.get(`anima_drop/${old.id}`), createdAt: Date.now() - 50 * 3600000 });
  await w.fns.scheduledAnimaSweep();
  assert.equal(w.store.get(`anima_drop/${old.id}`).status, "expired"); assert.equal(w.files.has(`anima_dropbox/${old.id}.pdf`), false);
  assert.equal(w.store.get(`anima_drop/${fresh.id}`).status, "waiting"); assert.equal(w.files.has(`anima_dropbox/${fresh.id}.pdf`), true);
});
