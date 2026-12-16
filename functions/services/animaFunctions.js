// The Cloud Functions behind Send to Anima (see animaService.js for the rules). Only these functions ever touch the drop box: the Firestore and Storage rules close it to every signed-in person,
// so the app cannot read or write it directly. Both the practice's switch (Practice Admin > Module Access > Send to Anima, off unless deliberately turned on) and the permission are
// checked here on every call, not just on the screen:
//   anima.send     scan a letter and send it (phone or computer)
//   anima.deliver  the work PC that saves letters into the "Send to Anima" folder
// A letter is held in Storage under anima_dropbox/ only until the PC has saved it into the folder (then it is deleted), and at the longest EXPIRY_HOURS. The Firestore record that stays
// (anima_drop) holds who, when, how many pages and where it got to: never the letter, a name the person typed, or anything on it.
const { getStorage } = require("firebase-admin/storage");
const { FieldValue } = require("firebase-admin/firestore");
const { animaEnabledFor } = require("./moduleAccess");
const anima = require("./animaService");

const BUCKET = "medtrak-b1cad.firebasestorage.app";
const FOLDER = "anima_dropbox";

module.exports = function animaFunctions({ db, onCall, onSchedule, HttpsError, assertSignedIn, getEffectiveCapabilities, hasCapability, bucketOf }) {
  const bucket = bucketOf || (() => getStorage().bucket(BUCKET)); // bucketOf is for the tests
  const fileOf = (id) => bucket().file(`${FOLDER}/${id}.pdf`);

  async function require_(request, needs) {
    assertSignedIn(request);
    const config = await db.collection("practice_config").doc("main").get();
    if (!animaEnabledFor(config.data(), request.auth.uid)) throw new HttpsError("permission-denied", "Send to Anima is switched off for this practice.");
    const snapshot = await db.collection("users").doc(request.auth.uid).get();
    const profile = snapshot.data() || {};
    const capabilities = profile.role === "System Admin" ? ["*"] : await getEffectiveCapabilities(db, profile.role, profile);
    const have = needs.filter((need) => hasCapability(capabilities, need));
    if (!have.length) throw new HttpsError("permission-denied", needs.includes("anima.send") && needs.length === 1 ? "You do not have permission to send letters to Anima." : "You do not have permission to use Send to Anima.");
    return { profile, can: (need) => have.includes(need) };
  }

  const opts = { region: "europe-west2", timeoutSeconds: 60, memory: "512MiB", maxInstances: 3 };

  const out = {};

  // A scanned letter (a PDF made on the device) goes into the drop box, to wait for the work PC.
  out.animaDropOff = onCall(opts, async (request) => {
    const { profile } = await require_(request, ["anima.send"]);
    let bytes;
    try { bytes = anima.decodePdf(request.data?.base64); } catch (problem) { throw new HttpsError("invalid-argument", problem.message); }
    const pages = anima.countPages(bytes);
    if (pages > anima.MAX_PAGES) throw new HttpsError("invalid-argument", `That is ${pages} pages. Send up to ${anima.MAX_PAGES} pages at a time.`);

    const dayKey = new Date().toISOString().slice(0, 10);
    const today = await db.collection("anima_drop").where("createdByUid", "==", request.auth.uid).where("dayKey", "==", dayKey).count().get();
    if (today.data().count >= anima.DAILY_LIMIT_PER_PERSON) throw new HttpsError("resource-exhausted", "That is the most letters one person can send in a day. Try again tomorrow.");

    const ref = db.collection("anima_drop").doc();
    await fileOf(ref.id).save(bytes, { contentType: "application/pdf", resumable: false });
    try {
      await ref.set({
        schemaVersion: 1,
        status: anima.STATUS.waiting,
        pages,
        bytes: bytes.length,
        attempts: 0,
        createdByUid: request.auth.uid,
        createdByName: String(profile.displayName || profile.email || "A colleague").slice(0, 80),
        dayKey,
        createdAt: FieldValue.serverTimestamp(),
      });
    } catch (err) {
      await fileOf(ref.id).delete({ ignoreNotFound: true }).catch(() => {}); // never leave a letter with no record
      throw err;
    }
    return { ok: true, id: ref.id, pages };
  });

  // The letters waiting to be saved into the folder, oldest first (what they are is not shown, only that they exist).
  out.animaWaiting = onCall(opts, async (request) => {
    await require_(request, ["anima.deliver"]);
    const snap = await db.collection("anima_drop").where("status", "==", anima.STATUS.waiting).limit(30).get();
    const rows = snap.docs.map((d) => anima.logRow(d.id, d.data())).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
    return { ok: true, rows };
  });

  // One waiting letter, to be saved into the folder.
  out.animaFetch = onCall({ ...opts, memory: "1GiB" }, async (request) => {
    await require_(request, ["anima.deliver"]);
    const id = String(request.data?.id || "");
    if (!/^[A-Za-z0-9]{10,40}$/.test(id)) throw new HttpsError("invalid-argument", "That is not a letter.");
    const ref = db.collection("anima_drop").doc(id);
    const row = await ref.get();
    if (!row.exists || row.data().status !== anima.STATUS.waiting) throw new HttpsError("failed-precondition", "That letter is no longer waiting.");
    const [bytes] = await fileOf(id).download();
    return { ok: true, id, name: anima.folderName(id, row.data().createdAt?.toDate?.() || new Date()), base64: bytes.toString("base64") };
  });

  // The work PC reports back: it saved the letter into the folder (so the held copy is deleted), or it could not (with a short code, so it can be tried again).
  out.animaDelivered = onCall(opts, async (request) => {
    const { profile } = await require_(request, ["anima.deliver"]);
    const id = String(request.data?.id || "");
    if (!/^[A-Za-z0-9]{10,40}$/.test(id)) throw new HttpsError("invalid-argument", "That is not a letter.");
    const ref = db.collection("anima_drop").doc(id);
    const row = await ref.get();
    if (!row.exists) throw new HttpsError("not-found", "That letter is not on the list.");
    if (row.data().status !== anima.STATUS.waiting) return { ok: true, row: anima.logRow(id, row.data()) }; // already dealt with: nothing to do twice
    const plan = anima.afterDelivery(row.data(), { ok: request.data?.ok === true, problem: String(request.data?.problem || "") });
    if (plan.deleteFile) await fileOf(id).delete({ ignoreNotFound: true });
    const patch = { status: plan.status, attempts: plan.attempts, ...(plan.lastProblem ? { lastProblem: plan.lastProblem } : {}) };
    if (plan.status === anima.STATUS.delivered) { patch.deliveredAt = FieldValue.serverTimestamp(); patch.deliveredByUid = request.auth.uid; patch.deliveredByName = String(profile.displayName || profile.email || "A colleague").slice(0, 80); }
    await ref.update(patch);
    return { ok: true, row: anima.logRow(id, { ...row.data(), ...patch, deliveredAt: patch.deliveredAt ? Date.now() : null }) };
  });

  // The recent letters: yours if you can only send, everyone's on the work PC.
  out.animaLog = onCall(opts, async (request) => {
    const { can } = await require_(request, ["anima.send", "anima.deliver"]);
    let docs;
    if (can("anima.deliver")) docs = (await db.collection("anima_drop").orderBy("createdAt", "desc").limit(40).get()).docs;
    else docs = (await db.collection("anima_drop").where("createdByUid", "==", request.auth.uid).limit(60).get()).docs;
    const rows = docs.map((d) => anima.logRow(d.id, d.data())).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).slice(0, 30);
    return { ok: true, rows, canDeliver: can("anima.deliver") };
  });

  // A letter nobody picked up is thrown away after EXPIRY_HOURS, whether or not the switch is still on.
  out.scheduledAnimaSweep = onSchedule({ region: "europe-west2", schedule: "every 60 minutes", timeoutSeconds: 120 }, async () => {
    const snap = await db.collection("anima_drop").where("status", "==", anima.STATUS.waiting).limit(200).get();
    let gone = 0;
    for (const d of snap.docs) {
      if (!anima.isExpired(d.data())) continue;
      await fileOf(d.id).delete({ ignoreNotFound: true });
      await d.ref.update({ status: anima.STATUS.expired, lastProblem: "not-picked-up" });
      gone += 1;
    }
    console.log("Send to Anima sweep", { waiting: snap.size, expired: gone });
  });

  return out;
};
