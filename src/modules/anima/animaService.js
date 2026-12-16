import { httpsCallable } from "firebase/functions";
import { functions } from "@/lib/firebase";
import { isSafeSyntheticMode } from "@/config/platformMode";
import { imagesToPdf } from "./animaPdf";
import { pageFromFile } from "./scanImage";

// Send to Anima, from the app's side: a letter's pages become one PDF on the device and go to the drop box (a Cloud Function), where they wait for the work PC to save them into the Anima folder.
// In Demo and Training mode nothing is sent anywhere: the screens work on made-up rows.
const MAX_SEND_BYTES = 6.2 * 1024 * 1024; // just under what the server accepts (functions/services/animaService.js)

const call = (name, data = {}) => httpsCallable(functions, name, { timeout: 90000 })(data).then((r) => r.data);

export function toBase64(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

const readable = (error) => {
  const code = error?.code || "";
  const message = String(error?.message || "");
  if (code.includes("permission-denied")) return message && !/^permission/i.test(message) ? message : "Send to Anima is not switched on for you.";
  if (code.includes("resource-exhausted") || code.includes("invalid-argument") || code.includes("failed-precondition")) return message;
  if (code.includes("unavailable") || /network|offline/i.test(message)) return "There is no connection. Try again when you have signal; the pages are still here.";
  return message && !/^internal$/i.test(message) ? message : "That could not be sent. Try again.";
};

async function upload(pdf, pages) {
  if (pdf.length > MAX_SEND_BYTES) throw new Error("That letter is too big to send in one go. Send it in two parts, or take the photos a little further away.");
  if (isSafeSyntheticMode()) return { id: "practice", pages, practice: true };
  try { return await call("animaDropOff", { base64: toBase64(pdf) }); } catch (error) { throw new Error(readable(error)); }
}

// pages: [{ jpeg, width, height }] from the camera. Resolves { id, pages }.
export const sendLetter = (pages) => upload(imagesToPdf(pages), pages.length);

// a PDF or a photo chosen on a computer: a PDF is sent as it is, a photo becomes a one-page PDF
export async function sendFile(file) {
  const name = String(file?.name || "");
  if (/\.pdf$/i.test(name) || file?.type === "application/pdf") {
    const bytes = new Uint8Array(await file.arrayBuffer());
    return upload(bytes, 1);
  }
  if (!/^image\//.test(file?.type || "") && !/\.(jpe?g|png|webp|heic|heif)$/i.test(name)) throw new Error("Only a PDF or a photo can be sent to Anima.");
  const page = await pageFromFile(file);
  URL.revokeObjectURL(page.url);
  return upload(imagesToPdf([page]), 1);
}

// the recent letters: { rows, canDeliver }
export async function recentLetters() {
  if (isSafeSyntheticMode()) return { rows: [], canDeliver: false };
  try { return await call("animaLog"); } catch (error) { throw new Error(readable(error)); }
}

// the work PC's calls
export const pickupApi = {
  waiting: async () => (await call("animaWaiting")).rows || [],
  fetch: async (id) => call("animaFetch", { id }),
  delivered: async (id, ok, problem = "") => call("animaDelivered", { id, ok, problem }),
};

// words for the state of a letter in the log
export const STATUS_WORDS = { waiting: "Waiting to be saved in the folder", delivered: "Saved in the folder", expired: "Not picked up, so it was thrown away", failed: "Could not be saved in the folder" };
export const PROBLEM_WORDS = { "folder-missing": "The folder could not be reached", "folder-not-set": "The folder has not been chosen on the work PC", "save-failed": "The folder would not take it", "too-large": "It was too large", "not-picked-up": "No work PC picked it up in time", other: "Something went wrong" };
