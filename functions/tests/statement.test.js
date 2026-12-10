const test = require("node:test");
const assert = require("node:assert/strict");
const svc = require("../services/statementService");
const core = require("../services/statementCore.cjs");

const NOW = new Date(Date.UTC(2026, 11, 9, 9, 0, 0));
const PNG = `data:image/png;base64,iVBORw0KGgo${"A".repeat(200)}`;

function fakeDb(initial = {}) {
  const store = new Map(Object.entries(initial));
  let counter = 0;
  const makeRef = (path) => ({
    id: path.split("/").pop(), path,
    get: async () => ({ exists: store.has(path), id: path.split("/").pop(), data: () => store.get(path) }),
    set: async (data) => { store.set(path, data); },
    update: async (patch) => { store.set(path, { ...store.get(path), ...patch }); },
    collection: (sub) => collectionRef(`${path}/${sub}`),
  });
  const rows = (path, keep) => [...store.entries()].filter(([key]) => key.startsWith(`${path}/`) && !key.slice(path.length + 1).includes("/") && keep(store.get(key)))
    .map(([key, data]) => ({ id: key.slice(path.length + 1), ref: makeRef(key), data: () => data }));
  const collectionRef = (path) => ({
    doc: (id) => makeRef(`${path}/${id ?? `auto${(counter += 1)}`}`),
    add: async (data) => { const ref = makeRef(`${path}/auto${(counter += 1)}`); store.set(ref.path, data); return ref; },
    where: (field, op, value) => ({ limit: () => ({ get: async () => { const docs = rows(path, (d) => d[field] === value); return { empty: !docs.length, docs }; } }) }),
  });
  return {
    store,
    collection: (name) => collectionRef(name),
    batch: () => { const ops = []; return { set: (ref, data) => ops.push([ref, data]), commit: async () => ops.forEach(([ref, data]) => store.set(ref.path, data)) }; },
    runTransaction: async (fn) => fn({ get: async (ref) => ref.get(), set: (ref, value) => store.set(ref.path, value) }),
    inbox: (uid) => rows(`users/${uid}/notifications`, () => true).map((r) => r.data()),
    timeline: () => rows("governance_concern_timeline", () => true).map((r) => r.data()),
    requests: () => rows("governance_statement_requests", () => true),
  };
}
const world = () => fakeDb({
  "governance_concerns/c1": { reference: "CON-2026-0042", emisNumber: "5551234", patientInitials: "ab", dateOfBirth: "1980-02-01", ownerUid: "owner" },
  "users/gp": { displayName: "Dr Sam Gray", role: "Salaried GP" },
  "users/other": { displayName: "Someone Else", role: "Practice Nurse" },
  "users/gone": { displayName: "Gone", active: false },
});
const ask = (db, extra = {}) => svc.createRequest({ db, callerUid: "pm", callerName: "Pat Manager", now: NOW, data: { concernId: "c1", clinicianUid: "gp", concerns: ["That the call on the evening of the 3rd was not taken seriously"], dueOn: "2026-12-23", ...extra } });
const tokenOf = (url) => url.split("/statement/")[1];

const finished = () => {
  const c = core.emptyStatement(1);
  c.details = { name: "Dr Sam Gray", role: "Salaried GP", roleOther: "", registration: "1234567", dates: ["2026-11-03"] };
  for (const f of core.TEXT_FIELDS) c.text[f] = f === "anything" || f === "background" || f === "communication" ? "" : "I recall the call.";
  c.contacts = [{ ...core.emptyContact(), type: "telephone", date: "2026-11-03", history: "My record states a cough." }];
  c.responses = ["I understand why the family feel this way."];
  c.sign = { agreed: true, checks: core.CHECKLIST.map((_, i) => i) };
  return c;
};

test("asking makes a link that holds only a random token, shows no name, and tells the clinician in Primovex", async () => {
  const db = world();
  const result = await ask(db);
  assert.match(result.url, /^https:\/\/medtrak-b1cad\.web\.app\/statement\/[A-Za-z0-9_-]{43}$/);
  const [stored] = db.requests();
  assert.equal(stored.data().tokenHash, svc.hashToken(tokenOf(result.url)));
  assert.ok(!JSON.stringify(stored.data()).includes(tokenOf(result.url)), "the token itself is not kept");
  assert.equal(stored.data().patientLabel, "EMIS 5551234 · AB · born 01/02/1980");
  assert.equal(stored.data().clinicianName, "Dr Sam Gray");
  assert.equal(result.told, true);
  const [note] = db.inbox("gp");
  assert.equal(note.module, "governance");
  assert.equal(note.actionUrl, `/statement/${result.url.split("/statement/")[1]}`, "a path inside the app, so Open works");
  assert.equal(db.timeline()[0].type, "statement_requested");
});

test("someone with no account is asked by name, nobody is told in Primovex, and a concern with a name in it is refused", async () => {
  const db = world();
  const result = await ask(db, { clinicianUid: "", clinicianName: "Dr Locum Lee" });
  assert.equal(result.told, false);
  assert.equal(db.inbox("gp").length, 0);
  await assert.rejects(ask(db, { concerns: ["Mrs Jane Smith, born 12/03/1950, says she was ignored"] }), /take out names/);
  await assert.rejects(ask(db, { clinicianUid: "gone" }), /not an active/);
  await assert.rejects(ask(db, { clinicianUid: "", clinicianName: "" }), /who the statement is being asked from/);
  await assert.rejects(ask(db, { concerns: [] }), /List the concern/);
  await assert.rejects(ask(db, { concernId: "nope" }), /no longer exists/);
});

test("the link opens the concern reference and the patient's identifiers, and marks it opened", async () => {
  const db = world();
  const { url } = await ask(db);
  const seen = await svc.openStatement({ db, token: tokenOf(url), now: NOW });
  assert.deepEqual({ reference: seen.reference, patient: seen.patient, submitted: seen.submitted }, { reference: "CON-2026-0042", patient: "EMIS 5551234 · AB · born 01/02/1980", submitted: false });
  assert.equal(seen.concerns.length, 1);
  assert.equal(db.requests()[0].data().status, "opened");
  assert.equal(Object.hasOwn(seen, "tokenHash"), false);
});

test("a wrong, short or expired link opens nothing, and so does a withdrawn one", async () => {
  const db = world();
  const { url, requestId } = await ask(db);
  await assert.rejects(svc.openStatement({ db, token: "short", now: NOW }), /not right/);
  await assert.rejects(svc.openStatement({ db, token: "A".repeat(43), now: NOW }), /not right/);
  await assert.rejects(svc.openStatement({ db, token: tokenOf(url), now: new Date(NOW.getTime() + 15 * 86400000) }), /expired/);
  await svc.withdrawRequest({ db, callerUid: "pm", callerName: "Pat", requestId });
  await assert.rejects(svc.openStatement({ db, token: tokenOf(url), now: NOW }), /withdrawn/);
});

test("a draft is cleaned and kept, saving too fast is refused, and what is sent in cannot change who or what it is about", async () => {
  const db = world();
  const { url } = await ask(db);
  const token = tokenOf(url);
  await svc.saveStatement({ db, token, now: NOW, content: { details: { name: "  Dr   Sam Gray ", role: "Not a role" }, text: { intro: "I am a GP.\r\n\r\n\r\n\r\n\r\nSecond." }, responses: ["a", "b", "c"], evil: "x" } });
  const kept = db.requests()[0].data();
  assert.equal(kept.status, "draft");
  assert.equal(kept.content.details.name, "Dr Sam Gray");
  assert.equal(kept.content.details.role, "");
  assert.equal(kept.content.responses.length, 1, "one response for the one concern");
  assert.equal(Object.hasOwn(kept.content, "evil"), false);
  assert.ok(!kept.content.text.intro.includes("\n\n\n\n"));
  await assert.rejects(svc.saveStatement({ db, token, now: new Date(NOW.getTime() + 200), content: {} }), /too quickly/);
  const again = await svc.openStatement({ db, token, now: new Date(NOW.getTime() + 5000) });
  assert.equal(again.content.details.name, "Dr Sam Gray");
});

test("sending needs a signed-in user, a drawn signature, every required part, and the person it was asked of", async () => {
  const db = world();
  const { url } = await ask(db);
  const token = tokenOf(url);
  const send = (extra = {}) => svc.sendStatement({ db, token, content: finished(), signature: PNG, callerUid: "gp", now: NOW, ...extra });
  await assert.rejects(send({ callerUid: "" }), /Sign in to Primovex/);
  await assert.rejects(send({ callerUid: "other" }), /asked of someone else/);
  await assert.rejects(send({ signature: "" }), /Draw your signature/);
  await assert.rejects(send({ signature: "data:image/png;base64,AAAA" }), /could not be used/);
  const half = finished(); half.text.reflection = "";
  await assert.rejects(send({ content: half }), /Not finished yet: 8\. Reflection/);
  const untick = finished(); untick.sign.checks = [0];
  await assert.rejects(send({ content: untick }), /Not finished yet/);
  assert.equal(db.requests()[0].data().status, "asked", "nothing was sent");
  const done = await send();
  assert.equal(done.sent, true);
  const kept = db.requests()[0].data();
  assert.equal(kept.status, "submitted");
  assert.equal(kept.signedByUid, "gp");
  assert.equal(kept.signedByName, "Dr Sam Gray");
  assert.equal(kept.signature, PNG);
  assert.deepEqual(db.inbox("pm").concat(db.inbox("owner")).map((n) => n.kind), ["statement-received", "statement-received"], "the person who asked and the case owner are told");
  assert.ok(db.timeline().some((t) => t.type === "statement_received"));
  await assert.rejects(send(), /already been sent/);
  await assert.rejects(svc.saveStatement({ db, token, now: new Date(NOW.getTime() + 9000), content: {} }), /already been sent/);
  await assert.rejects(svc.withdrawRequest({ db, callerUid: "pm", callerName: "Pat", requestId: db.requests()[0].id }), /already been received/);
});

test("someone asked by name only can be signed by whoever is signed in; a name in the text needs the clinician to say they have checked", async () => {
  const db = world();
  const { url } = await ask(db, { clinicianUid: "", clinicianName: "Dr Locum Lee" });
  const c = finished(); c.contacts[0].history = "My record states that Mrs Jane Smith, born 12/03/1950, had a cough.";
  const run = (extra = {}) => svc.sendStatement({ db, token: tokenOf(url), content: c, signature: PNG, callerUid: "other", now: NOW, ...extra });
  await assert.rejects(run(), (error) => error.message === "NAMES_CHECK" && error.details.found.length > 0);
  assert.equal(db.requests()[0].data().status, "asked");
  await run({ confirmedNoNames: true });
  const kept = db.requests()[0].data();
  assert.equal(kept.signedByUid, "other");
  assert.equal(kept.namesChecked, true);
});

test("when nothing can be drawn the printed name is recorded with the account, the date and an audit entry, and no audit entry means nothing is sent", async () => {
  const db = world();
  const { url } = await ask(db);
  const token = tokenOf(url);
  const audits = [];
  const send = (extra = {}) => svc.sendStatement({ db, token, content: finished(), method: "typed", typedName: "Sam Gray", callerUid: "gp", now: NOW, audit: async (e) => { audits.push(e); }, ...extra });
  await assert.rejects(send({ typedName: "" }), /full name/);
  await assert.rejects(send({ method: "scribble" }), /how you are signing/);
  await assert.rejects(send({ audit: async () => { throw new Error("audit down"); } }), /audit down/);
  assert.equal(db.requests()[0].data().status, "asked", "not sent without its audit entry");
  const done = await send();
  assert.equal(done.method, "typed");
  const kept = db.requests()[0].data();
  assert.deepEqual([kept.signMethod, kept.signedTypedName, kept.signature, kept.signedByUid, kept.statementDate], ["typed", "Sam Gray", "", "gp", "2026-12-09"]);
  assert.deepEqual(audits, [{ requestId: db.requests()[0].id, concernId: "c1", method: "typed", namesChecked: false }]);
  assert.ok(db.timeline().some((t) => /typed name and date/.test(t.message)));
});

test("a drawn signature is audited too, and a drawn one still needs the picture", async () => {
  const db = world();
  const { url } = await ask(db);
  const audits = [];
  await assert.rejects(svc.sendStatement({ db, token: tokenOf(url), content: finished(), method: "drawn", signature: "", callerUid: "gp", now: NOW, audit: async (e) => audits.push(e) }), /Draw your signature/);
  await svc.sendStatement({ db, token: tokenOf(url), content: finished(), method: "drawn", signature: PNG, callerUid: "gp", now: NOW, audit: async (e) => audits.push(e) });
  assert.equal(audits.length, 1);
  assert.equal(audits[0].method, "drawn");
  assert.equal(db.requests()[0].data().signature, PNG);
});
