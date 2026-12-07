const { FieldValue } = require("firebase-admin/firestore");
const { HttpsError } = require("firebase-functions/v2/https");
const { applyExceptions, getEffectiveCapabilities } = require("./roleCapabilities");
const { countRequest } = require("./orbRouterService");
const { checkText } = require("./patientGuard.cjs");

// "Report an issue" on the phone, for anything that is not the building (that goes to the caretaker's maintenance
// list). The report is sent into the Inbox of everyone in the team for that area. Built here, on the server, because
// clients can never create notifications.
//
// Safeguards: who is told comes from this list, never from the request; anything that looks like a patient's name or
// personal details is refused; the area is not one the phone push shows on a lock screen; limited per person.

const AREAS = {
  cleaning: { label: "Cleaning", team: "Cleaning Team", roles: ["Cleaner"], priority: "routine" },
  inventory: { label: "Stock", team: "Nursing Team", roles: ["Nurse", "HCA"], priority: "routine" },
  cold_chain: { label: "Cold chain", team: "Nursing Team and Practice Manager", roles: ["Nurse", "HCA", "Practice Manager"], priority: "high" },
  governance: { label: "Governance", team: "Concerns Team", capability: "governance.concernsTeam", priority: "high" },
  it: { label: "IT", team: "System Administrator", roles: ["System Admin"], priority: "routine" },
  workforce: { label: "Workforce", team: "Practice Manager", roles: ["Practice Manager"], priority: "routine" },
};
// who hears if the team has nobody (or only the person reporting), so a report is never lost
const FALLBACK_ROLES = ["Practice Manager", "System Admin"];

const TITLE_MAX = 120;
const NOTE_MAX = 300;
const HOURLY_LIMIT = 10;
const DAILY_LIMIT = 100;

const tidy = (value, max) => String(value ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

function parseDue(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ""));
  if (!m) return null;
  const date = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 17));
  return date.getUTCMonth() === Number(m[2]) - 1 ? date : null;
}

function buildReportNotification({ area, title, note, due, callerUid, callerName, recipientUid }) {
  return {
    recipientUid,
    module: "issue",
    kind: "team-report",
    title: `${area.label} issue: ${title}`,
    message: `${note ? `${note} ` : ""}Reported by ${callerName} to the ${area.team}.`,
    priority: area.priority,
    dueDate: due,
    read: false,
    status: "open",
    actionUrl: "/notifications",
    automated: false,
    createdByUid: callerUid,
    createdByName: callerName,
  };
}

// The active people for an area, never including the person reporting
async function peopleFor({ db, area, callerUid, capsForRole }) {
  const active = (docs) => docs.filter((d) => d.id !== callerUid && d.data()?.active !== false).map((d) => d.id);
  if (area.capability) {
    const users = (await db.collection("users").get()).docs;
    const cache = new Map();
    const found = [];
    for (const user of users) {
      const data = user.data() || {};
      if (!data.role) continue;
      if (!cache.has(data.role)) cache.set(data.role, await capsForRole(data.role));
      // named in the role or the person's own exceptions: "everything" does not make someone one of the team
      if (applyExceptions(cache.get(data.role), data).includes(area.capability)) found.push(user);
    }
    return active(found);
  }
  const ids = new Set();
  for (const role of area.roles) for (const id of active((await db.collection("users").where("role", "==", role).get()).docs)) ids.add(id);
  return [...ids];
}

async function sendTeamReport({ db, callerUid, callerName, data = {}, now = new Date(), capsForRole = (role) => getEffectiveCapabilities(db, role) }) {
  const area = Object.hasOwn(AREAS, data.area) ? AREAS[data.area] : null;
  if (!area) throw new HttpsError("invalid-argument", "Choose which area this is about.");
  const title = tidy(data.title, TITLE_MAX);
  const note = tidy(data.note, NOTE_MAX);
  if (!title) throw new HttpsError("invalid-argument", "Say what the issue is.");
  // a barcode number is a long run of digits, not a phone number
  const check = checkText(`${title.replace(/\bunknown barcode \d+/i, "unknown barcode")}. ${note}`);
  if (!check.ok) throw new HttpsError("invalid-argument", "Please take out names and personal details, then send it again. Use an EMIS number or initials for a patient.");

  await countRequest({ db, uid: callerUid, now, prefix: "tr_", hourlyLimit: HOURLY_LIMIT, dailyLimit: DAILY_LIMIT });

  let team = area.team;
  let recipients = await peopleFor({ db, area, callerUid, capsForRole });
  for (const role of FALLBACK_ROLES) {
    if (recipients.length) break;
    recipients = await peopleFor({ db, area: { roles: [role] }, callerUid, capsForRole });
    team = role;
  }
  if (!recipients.length) throw new HttpsError("failed-precondition", "There is nobody set up to receive this. Tell someone directly.");

  const batch = db.batch();
  recipients.slice(0, 100).forEach((uid) => {
    batch.set(db.collection("users").doc(uid).collection("notifications").doc(), {
      ...buildReportNotification({ area, title, note, due: parseDue(data.dueOn), callerUid, callerName: tidy(callerName, 80) || "A colleague", recipientUid: uid }),
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
  });
  await batch.commit();
  return { sent: Math.min(recipients.length, 100), team, area: data.area };
}

module.exports = { AREAS, HOURLY_LIMIT, buildReportNotification, sendTeamReport };
