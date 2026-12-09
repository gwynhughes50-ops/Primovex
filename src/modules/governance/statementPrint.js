import { printHtmlDocument } from "@/lib/printHtmlDocument";
import { statementText } from "@/modules/governance/statementModel";

// A received statement as a page to print or save as a PDF: the statement in the template's order, then the statement of truth with the drawn signature and who signed it, in Primovex, and when.
const esc = (value) => String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
const PNG = /^data:image\/png;base64,[A-Za-z0-9+/=]+$/;

export const textOfRequest = (request) => statementText(request.content, {
  reference: request.reference, patient: request.patientLabel, concerns: request.concerns || [], submittedOn: request.statementDate || "", signedBy: request.signedByName || "",
  signMethod: request.signMethod === "typed" ? "typed" : "drawn", typedName: request.signedTypedName || "",
});

export function statementHtml(request) {
  const signature = PNG.test(String(request.signature || "")) ? `<p><img alt="Signature" src="${request.signature}" style="max-width:260px;border-bottom:1px solid #111"></p>` : "";
  return `<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><title>Clinician statement ${esc(request.reference)}</title><style>
@page { size: A4; margin: 20mm; }
body { font: 11pt/1.45 Arial, Helvetica, sans-serif; color: #111; margin: 0; }
.statement { white-space: pre-wrap; }
</style></head><body><div class="statement">${esc(textOfRequest(request))}</div>${signature}</body></html>`;
}

export const printStatement = (request) => printHtmlDocument(statementHtml(request));
