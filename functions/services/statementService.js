const crypto = require("crypto");
const { FieldValue, Timestamp } = require("firebase-admin/firestore");
const { HttpsError } = require("firebase-functions/v2/https");
const core = require("./statementCore.cjs");
const { checkText } = require("./patientGuard.cjs");
const { countRequest } = require("./orbRouterService");

// A clinician statement for a concern. The concerns team asks a clinician for one (which makes a link); the clinician opens the link and fills it in step by step, with no login; the finished
// statement is kept on the request, which only the concerns team, the case's people and the governance partners can read. Built on the server because the clinician has no account to write with.
//
// Safeguards: the link holds a long random token and only its hash is kept; it stops working after 14 days, when it is withdrawn, or (for writing) once the statement has been sent; what
// the page shows is the concern reference and the patient's EMIS number, or initials and date of birth: never a name; the text is cleaned and sized here whatever was sent; a statement that
// looks as if it has a name in it is not accepted until the clinician says they have checked.

const COLLECTION = "governance_statement_requests";
const TIMELINE = "governance_concern_timeline";
const SITE = "https://medtrak-b1cad.web.app";
const DAY_MS = 24 * 60 * 60 * 1000;
const HOURLY_LIMIT = 20;
const DAILY_LIMIT = 100;
const MAX_SAVES = 400;
const MIN_GAP_MS = 1500;

const tidy = (value, max) => String(value ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const hashToken = (token) => crypto.createHash("sha256").update(String(token || "")).digest("hex");
const newToken = () => crypto.randomBytes(32).toString("base64url");
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const linkFor = (token) => `${SITE}/statement/${token}`;
const dateKey = (date) => `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
const dayOf = (value) => (typeof value?.toDate === "function" ? value.toDate() : value instanceof Date ? value : null);

// How the patient is shown: an EMIS number, initials, and date of birth. Never a name.
function patientLabel(concern = {}) {
  const parts = [];
  if (String(concern.emisNumber || "").trim()) parts.push(`EMIS ${String(concern.emisNumber).trim()}`);
  const initials = String(concern.patientInitials || "").replace(/[^A-Za-z]/g, "").toUpperCase().slice(0, 6);
  if (initials) parts.push(initials);
  const dob = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(concern.dateOfBirth || ""));
  if (dob) parts.push(`born ${dob[3]}/${dob[2]}/${dob[1]}`);
  return parts.join(" · ") || "No patient identifier";
}

function parseDue(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ""));
  if (!m) return "";
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCMonth() === Number(m[2]) - 1 ? String(value) : "";
}

// ---- the concerns team asks for a statement ----------------------------------------------------------------------------------

async function createRequest({ db, callerUid, callerName, data = {}, now = new Date() }) {
  const concernId = tidy(data.concernId, 80);
  if (!concernId) throw new HttpsError("invalid-argument", "Say which concern it is for.");
  const concernSnap = await db.collection("governance_concerns").doc(concernId).get();
  if (!concernSnap.exists) throw new HttpsError("not-found", "That concern no longer exists.");
  const concern = concernSnap.data() || {};

  const lines = core.cleanConcernLines(data.concerns);
  if (!lines.length) throw new HttpsError("invalid-argument", "List the concern or concerns this person is asked to respond to.");
  const guard = checkText(lines.join(". "));
  if (!guard.ok) throw new HttpsError("invalid-argument", "Please take out names and personal details from the concerns, then try again. Use an EMIS number or initials for a patient.");

  let clinicianUid = null;
  let clinicianName = tidy(data.clinicianName, 80);
  if (data.clinicianUid) {
    const user = await db.collection("users").doc(tidy(data.clinicianUid, 80)).get();
    const profile = user.exists ? user.data() || {} : null;
    if (!profile || profile.active === false) throw new HttpsError("failed-precondition", "That person is not an active Primovex user.");
    clinicianUid = user.id;
    clinicianName = tidy(profile.displayName || profile.email, 80);
  }
  if (!clinicianName) throw new HttpsError("invalid-argument", "Say who the statement is being asked from.");
  const dueOn = parseDue(data.dueOn);

  await countRequest({ db, uid: callerUid, now, prefix: "st_", hourlyLimit: HOURLY_LIMIT, dailyLimit: DAILY_LIMIT });

  const token = newToken();
  const ref = db.collection(COLLECTION).doc();
  const expiresAt = new Date(now.getTime() + core.REQUEST_DAYS * DAY_MS);
  await ref.set({
    concernId,
    reference: tidy(concern.reference, 40),
    patientLabel: patientLabel(concern),
    clinicianUid,
    clinicianName,
    concerns: lines,
    dueOn,
    status: "asked",
    tokenHash: hashToken(token),
    content: null,
    saves: 0,
    createdByUid: callerUid,
    createdByName: tidy(callerName, 80) || "A colleague",
    createdAt: FieldValue.serverTimestamp(),
    expiresAt: Timestamp.fromDate(expiresAt),
  });
  await db.collection(TIMELINE).add({
    concernId, type: "statement_requested", title: "Clinician statement requested",
    message: `Asked ${clinicianName} for a statement${dueOn ? `, due ${dueOn.split("-").reverse().join("/")}` : ""}.`,
    actorUid: callerUid, actorName: tidy(callerName, 80) || "A colleague", createdAt: FieldValue.serverTimestamp(),
  });
  if (clinicianUid && clinicianUid !== callerUid) {
    // the lock screen only ever says there is something new (governance is not an "open" module); the link is inside
    await db.collection("users").doc(clinicianUid).collection("notifications").add({
      recipientUid: clinicianUid, module: "governance", kind: "statement-request",
      title: `A statement is needed for concern ${tidy(concern.reference, 40)}`,
      message: `Please write your statement${dueOn ? ` by ${dueOn.split("-").reverse().join("/")}` : ""}. Open the link below.`,
      // a path inside the app, not the web address: "Open" moves around inside Primovex, and a full address would go nowhere
      priority: "high", dueDate: dueOn || null, read: false, status: "open", actionUrl: `/statement/${token}`, automated: false,
      createdByUid: callerUid, createdByName: tidy(callerName, 80) || "A colleague", createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
    });
  }
  return { requestId: ref.id, url: linkFor(token), expiresOn: dateKey(expiresAt), told: Boolean(clinicianUid && clinicianUid !== callerUid) };
}

async function withdrawRequest({ db, callerUid, callerName, requestId }) {
  const ref = db.collection(COLLECTION).doc(tidy(requestId, 80) || "none");
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError("not-found", "That request no longer exists.");
  const request = snap.data() || {};
  if (request.status === "submitted") throw new HttpsError("failed-precondition", "The statement has already been received.");
  if (request.status === "withdrawn") return { ok: true };
  await ref.update({ status: "withdrawn", withdrawnAt: FieldValue.serverTimestamp(), withdrawnByUid: callerUid });
  await db.collection(TIMELINE).add({ concernId: request.concernId, type: "statement_withdrawn", title: "Statement request withdrawn", message: `The request to ${request.clinicianName} was withdrawn.`, actorUid: callerUid, actorName: tidy(callerName, 80) || "A colleague", createdAt: FieldValue.serverTimestamp() });
  return { ok: true };
}

// ---- the clinician, with the link ---------------------------------------------------------------------------------------------

// The request this link belongs to, if it can still be used. `write`: for saving and sending, which also needs the statement not to have been sent already.
async function requestFor({ db, token, now = new Date(), write = false }) {
  if (!TOKEN.test(String(token || ""))) throw new HttpsError("not-found", "This link is not right. Check you have the whole link from the email.");
  const found = await db.collection(COLLECTION).where("tokenHash", "==", hashToken(token)).limit(1).get();
  if (found.empty) throw new HttpsError("not-found", "This link is not right. Check you have the whole link from the email.");
  const ref = found.docs[0].ref;
  const request = found.docs[0].data() || {};
  if (request.status === "withdrawn") throw new HttpsError("failed-precondition", "The practice has withdrawn this request. Contact the concerns team if you think that is a mistake.");
  if (request.status === "submitted" && write) throw new HttpsError("failed-precondition", "This statement has already been sent. Contact the concerns team if you need to add something.");
  const expires = dayOf(request.expiresAt);
  if (request.status !== "submitted" && expires && now.getTime() > expires.getTime()) throw new HttpsError("failed-precondition", "This link has expired. Ask the concerns team for a new one.");
  return { ref, request };
}

const view = (request) => ({
  reference: request.reference, patient: request.patientLabel, concerns: request.concerns || [], dueOn: request.dueOn || "",
  clinicianName: request.clinicianName || "", submitted: request.status === "submitted",
  content: request.content || null,
});

async function openStatement({ db, token, now = new Date() }) {
  const { ref, request } = await requestFor({ db, token, now });
  if (request.status === "asked") await ref.update({ status: "opened", openedAt: FieldValue.serverTimestamp() });
  return view(request);
}

async function saveStatement({ db, token, content, now = new Date() }) {
  const { ref, request } = await requestFor({ db, token, now, write: true });
  const last = request.lastSavedAtMs || 0;
  if (Number(request.saves || 0) >= MAX_SAVES) throw new HttpsError("resource-exhausted", "This statement has been saved too many times. Send it, or ask the concerns team for a new link.");
  if (now.getTime() - last < MIN_GAP_MS) throw new HttpsError("resource-exhausted", "Saving too quickly. Wait a moment and try again.");
  const clean = core.cleanStatement(content, (request.concerns || []).length);
  await ref.update({ content: clean, status: "draft", saves: Number(request.saves || 0) + 1, lastSavedAtMs: now.getTime(), draftSavedAt: FieldValue.serverTimestamp() });
  return { saved: true };
}

// all the words of a statement, to look for a name that should not be there
const wordsOf = (c) => [...Object.values(c.text), ...c.responses, ...c.contacts.flatMap((x) => [x.present, x.why, x.history, x.examination, x.investigations, x.assessment, x.plan, x.advice])].join(". ");

// Signing and sending needs a Primovex account: the person is signed in, and what they draw is their signature. A statement asked of a named Primovex user can only be signed by that user.
// A drawn signature (on a phone with a finger, or on a computer with a mouse), or, when nothing can be drawn, the printed name; either way the signed-in account, the date and an audit entry are recorded.
// `audit` is called before anything is kept, and if it fails the statement is not sent, so a signature is never without its audit entry.
async function sendStatement({ db, token, content, method = "drawn", signature = "", typedName = "", confirmedNoNames = false, callerUid, audit = null, now = new Date() }) {
  if (!callerUid) throw new HttpsError("unauthenticated", "Sign in to Primovex to sign and send the statement.");
  const { ref, request } = await requestFor({ db, token, now, write: true });
  if (request.clinicianUid && request.clinicianUid !== callerUid) throw new HttpsError("permission-denied", "This statement was asked of someone else. Sign in as the person it was sent to.");
  const userSnap = await db.collection("users").doc(callerUid).get();
  const profile = userSnap.exists ? userSnap.data() || {} : null;
  if (!profile || profile.active === false) throw new HttpsError("permission-denied", "Your Primovex account is not active.");
  const signedByName = tidy(profile.displayName || profile.email, 80);
  if (method !== "drawn" && method !== "typed") throw new HttpsError("invalid-argument", "Choose how you are signing.");
  const sigProblem = method === "drawn" ? core.signatureProblem(signature) : core.typedNameProblem(typedName);
  if (sigProblem) throw new HttpsError("invalid-argument", sigProblem);
  const printed = method === "typed" ? tidy(typedName, 80) : "";
  const concerns = request.concerns || [];
  const clean = core.cleanStatement(content, concerns.length);
  const missing = core.allProblems(clean, { concerns });
  if (missing.length) throw new HttpsError("invalid-argument", `Not finished yet: ${missing[0].title}. ${missing[0].problems[0]}`);
  const guard = checkText(wordsOf(clean));
  if (!guard.ok && confirmedNoNames !== true) throw new HttpsError("failed-precondition", "NAMES_CHECK", { found: guard.problems.slice(0, 5).map((p) => p.text) });
  const statementDate = dateKey(now);
  if (audit) await audit({ requestId: ref.id, concernId: request.concernId, method, namesChecked: !guard.ok });
  await ref.update({
    content: clean, status: "submitted", statementDate, submittedAt: FieldValue.serverTimestamp(), namesChecked: !guard.ok,
    signMethod: method, signature: method === "drawn" ? signature : "", signedTypedName: printed, signedByUid: callerUid, signedByName, signedAt: FieldValue.serverTimestamp(),
  });
  const concernSnap = await db.collection("governance_concerns").doc(request.concernId).get();
  const concern = concernSnap.exists ? concernSnap.data() || {} : {};
  await db.collection(TIMELINE).add({ concernId: request.concernId, type: "statement_received", title: "Clinician statement received", message: `${signedByName || request.clinicianName} signed and sent their statement (${method === "typed" ? "typed name and date" : "drawn signature"}).`, actorUid: null, actorName: request.clinicianName || "Clinician", createdAt: FieldValue.serverTimestamp() });
  const told = new Set([request.createdByUid, concern.ownerUid].filter(Boolean));
  const batch = db.batch();
  for (const uid of told) {
    batch.set(db.collection("users").doc(uid).collection("notifications").doc(), {
      recipientUid: uid, module: "governance", kind: "statement-received",
      title: `Statement received for concern ${request.reference || ""}`.trim(), message: `${request.clinicianName} has sent their statement. Open the concern to read it.`,
      priority: "routine", read: false, status: "open", actionUrl: "/governance/concerns", automated: true, createdByName: "Primovex",
      createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
    });
  }
  await batch.commit();
  return { sent: true, statementDate, method };
}

module.exports = { COLLECTION, createRequest, hashToken, linkFor, openStatement, patientLabel, requestFor, saveStatement, sendStatement, withdrawRequest };
