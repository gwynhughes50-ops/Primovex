// Send to Anima: a letter scanned on a phone is held for a short time, then saved by the Primovex desktop app on a work PC into the folder Anima watches ("Send to Anima" on the shared drive).
// Nothing is emailed. This file is the rules of that drop box with no database in it, so they can be tested: what may be dropped, how it is named, what is shown in the log, and when an
// undelivered letter is thrown away. A letter is held only until it is picked up, or EXPIRY_HOURS at the most; the record that stays holds no content, no file name from the person and no name of a patient.

const MAX_PDF_BYTES = 6.5 * 1024 * 1024; // a scan of a few pages; the request carries it as text, which is a third bigger and must stay under the 10 MB limit
const MAX_PAGES = 30;
const DAILY_LIMIT_PER_PERSON = 80;
const EXPIRY_HOURS = 48;
const MAX_ATTEMPTS = 5; // saves into the folder that failed; after this the letter is kept no longer and the person is told to send it again
const STATUS = { waiting: "waiting", delivered: "delivered", expired: "expired", failed: "failed" };

// the bytes of a PDF from what the phone sent (base64), or a sentence for the person
function decodePdf(base64) {
  const text = String(base64 || "").replace(/^data:[^,]*,/, "").replace(/\s+/g, "");
  if (!text || !/^[A-Za-z0-9+/]+={0,2}$/.test(text)) throw new Error("That letter could not be read. Scan it again.");
  const bytes = Buffer.from(text, "base64");
  if (bytes.length < 5 || bytes.subarray(0, 5).toString("latin1") !== "%PDF-") throw new Error("Only a scanned letter (a PDF) can be sent.");
  if (bytes.length > MAX_PDF_BYTES) throw new Error("That letter is too big to send in one go. Send it in two parts, or scan it a little further away.");
  return bytes;
}

// how many pages the PDF has, for the log (counts the page objects; the phone builds these PDFs itself, one page per photo)
function countPages(bytes) {
  const text = Buffer.from(bytes).toString("latin1");
  const found = text.match(/\/Type\s*\/Page(?![a-zA-Z])/g);
  return Math.min(found ? found.length : 1, 999);
}

// The name the file gets in the folder: when it was scanned, and a short ending so two scanned in the same minute never meet. Never anything the person typed.
function folderName(id, now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(now);
  const get = (type) => parts.find((p) => p.type === type)?.value || "00";
  return `Letter ${get("year")}-${get("month")}-${get("day")} ${get("hour")}-${get("minute")} ${String(id || "").slice(0, 4).toLowerCase()}`.trim();
}

const toMillis = (value) => (value?.toMillis ? value.toMillis() : value?.toDate ? value.toDate().getTime() : typeof value === "number" ? value : null);

// is a waiting letter old enough to be thrown away
const isExpired = (row, now = Date.now()) => row?.status === STATUS.waiting && toMillis(row.createdAt) !== null && now - toMillis(row.createdAt) > EXPIRY_HOURS * 3600000;

// What the log shows: when, who, how many pages, and where it has got to. Never the file, its name, or anything on it.
function logRow(id, row = {}) {
  return {
    id,
    status: row.status || STATUS.waiting,
    pages: Number(row.pages) || 1,
    byName: String(row.createdByName || ""),
    createdAt: toMillis(row.createdAt),
    deliveredAt: toMillis(row.deliveredAt),
    problem: row.status === STATUS.failed || row.status === STATUS.expired ? String(row.lastProblem || "") : "",
    attempts: Number(row.attempts) || 0,
  };
}

// What happens to a letter when the desktop reports back. ok: it was saved in the folder. Otherwise the reason is kept as a short code (not words from the person) and the letter waits to be tried again,
// until it has failed MAX_ATTEMPTS times.
const PROBLEM_CODES = ["folder-missing", "folder-not-set", "save-failed", "too-large", "other"];
function afterDelivery(row = {}, { ok, problem } = {}) {
  if (ok) return { status: STATUS.delivered, deleteFile: true, attempts: Number(row.attempts) || 0 };
  const attempts = (Number(row.attempts) || 0) + 1;
  const lastProblem = PROBLEM_CODES.includes(problem) ? problem : "other";
  return attempts >= MAX_ATTEMPTS ? { status: STATUS.failed, deleteFile: true, attempts, lastProblem } : { status: STATUS.waiting, deleteFile: false, attempts, lastProblem };
}

module.exports = { DAILY_LIMIT_PER_PERSON, EXPIRY_HOURS, MAX_ATTEMPTS, MAX_PAGES, MAX_PDF_BYTES, PROBLEM_CODES, STATUS, afterDelivery, countPages, decodePdf, folderName, isExpired, logRow, toMillis };
