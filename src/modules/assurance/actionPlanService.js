import { httpsCallable } from "firebase/functions";
import { functions } from "@/lib/firebase";
import { isSafeSyntheticMode } from "@/config/platformMode";
import { MAX_FILE_BYTES } from "@/modules/documents/documentIntake";
import { classify, prepareFile } from "@/modules/documents/documentIntakeService";
import { parseEml } from "@/modules/documents/emailParser";
import { textToPdf } from "@/modules/documents/textPdf";
import { sampleActionPlan } from "./actionPlan";

// Sending an action plan (a file, a saved email, or the pasted text of one) to be read. The document itself is not kept: only what the person ticks goes on the calendar, with the file's name.
// Demo and Training mode never contact the server.
export const ACCEPT = ".pdf,.docx,.xlsx,.eml,.txt,.html,.htm,image/*";

const textFile = (text, name) => new File([textToPdf(text, { title: "Email", source: name, reason: "The text of an email, to be read." })], "email-text.pdf", { type: "application/pdf" });

// what is actually sent: an email's attached Word or PDF document (or else its text); anything else as Add a document prepares it
async function toSend(file) {
  if (/\.msg$/i.test(file.name)) throw new Error("That is an Outlook message file, which cannot be opened. Drop the attached document instead, or paste the email's wording into the box.");
  if (classify(file) === "email") {
    const mail = parseEml(new Uint8Array(await file.arrayBuffer()));
    const attached = [...mail.attachments].filter((a) => /\.(docx|pdf|xlsx)$/i.test(a.name)).sort((a, b) => b.bytes.length - a.bytes.length)[0];
    if (attached) return { send: new File([attached.bytes], attached.name, { type: attached.type }), name: attached.name };
    if (!mail.text) throw new Error("That email has no document attached and no text to read. Paste the wording instead.");
    return { send: textFile(mail.text, file.name), name: file.name };
  }
  const prepared = await prepareFile(file);
  return { send: prepared.send, name: file.name };
}

const toBase64 = (file) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result || "").split(",")[1] || "");
  reader.onerror = () => reject(new Error("That file could not be read."));
  reader.readAsDataURL(file);
});

// { result, sourceName }
export async function readActionPlan({ file, text }) {
  const pasted = String(text || "").trim();
  if (!file && pasted.length < 40) throw new Error("Choose a file, or paste the wording of the email.");
  if (isSafeSyntheticMode()) return { result: sampleActionPlan(), sourceName: file?.name || "a pasted email" };
  const made = file ? await toSend(file) : { send: textFile(pasted.slice(0, 100000), "pasted email"), name: "a pasted email" };
  if (made.send.size > MAX_FILE_BYTES) throw new Error("That file is over 10 MB.");
  const response = await httpsCallable(functions, "readDocumentForRegister", { timeout: 160000 })({ base64: await toBase64(made.send), mimeType: made.send.type || "application/octet-stream", fileName: made.send.name, kind: "actionplan" });
  return { result: response.data, sourceName: made.name };
}
