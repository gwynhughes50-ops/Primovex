import { printHtmlDocument } from "@/lib/printHtmlDocument";
import { STATE_WORDS, TREND_WORDS, dayKey, quarterOf, reportRows, summarise, ukDay } from "./assurance";

// The quarterly audit and assurance report for the partners: every item on the calendar with its owner, baseline, latest figure, trend, when it was last reviewed and when it is next due, and a line
// of what was noted. Totals only: nothing here names a patient. Printed or saved as a PDF from the print window.
const esc = (value) => String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");

export function assuranceReportHtml(items, { today = dayKey(), preparedBy = "" } = {}) {
  const rows = reportRows(items, today);
  const s = summarise(items, today);
  const body = rows.map((r) => `<tr class="${r.state}">
<td><b>${esc(r.title)}</b>${r.indicator ? ` <span class="code">${esc(r.indicator)}</span>` : ""}<div class="small">${esc(r.area)}${r.requiredBy ? ` · Health Board deadline ${esc(r.requiredBy)}` : ""}</div>${r.criteria.length ? `<ul class="small">${r.criteria.map((c) => `<li>${esc(c)}</li>`).join("")}</ul>` : ""}</td>
<td>${esc(r.owner)}${r.deputy ? `<div class="small">Deputy: ${esc(r.deputy)}</div>` : ""}<div class="small">${esc(r.frequency)}</div></td>
<td>${esc(r.baseline) || "-"}</td><td>${esc(r.latest) || "-"}${r.trend !== "none" ? `<div class="small">${esc(TREND_WORDS[r.trend])}</div>` : ""}</td>
<td>${esc(r.lastReviewed)}</td><td>${esc(r.nextDue)}</td><td>${esc(STATE_WORDS[r.state])}</td>
<td class="small">${esc(r.note)}${r.evidenceWhere ? `<div><i>Evidence: ${esc(r.evidenceWhere)}</i></div>` : ""}</td></tr>`).join("");
  return `<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><title>Audit and assurance report ${esc(quarterOf(today))}</title><style>
@page { size: A4 landscape; margin: 12mm; }
body { font: 10pt/1.35 Arial, Helvetica, sans-serif; color: #111; margin: 0; }
h1 { font-size: 16pt; margin: 0 0 2px; } .meta { color: #444; margin-bottom: 8px; }
.counts { margin: 8px 0 10px; } .counts span { display: inline-block; margin-right: 14px; font-weight: bold; }
table { width: 100%; border-collapse: collapse; } th, td { border: 1px solid #999; padding: 4px 6px; text-align: left; vertical-align: top; } th { background: #eee; }
.small { font-size: 8.5pt; color: #444; } ul.small { margin: 3px 0 0; padding-left: 14px; } .code { font-size: 8.5pt; border: 1px solid #666; border-radius: 3px; padding: 0 3px; }
tr.overdue td:nth-child(7), tr.unassigned td:nth-child(7) { color: #a00; font-weight: bold; } tr { page-break-inside: avoid; }
.foot { margin-top: 10px; font-size: 8.5pt; color: #444; }
</style></head><body>
<h1>Audit and assurance report: ${esc(quarterOf(today))}</h1>
<div class="meta">Prepared ${esc(ukDay(today))}${preparedBy ? ` by ${esc(preparedBy)}` : ""} for the partners</div>
<div class="counts"><span>${s.total} items</span><span>${s.ok} on track</span><span>${s.soon} due soon</span><span>${s.overdue} overdue</span><span>${s.unassigned} with no owner</span></div>
<table><thead><tr><th>Item</th><th>Owner and how often</th><th>Baseline</th><th>Latest</th><th>Last reviewed</th><th>Next due</th><th>Position</th><th>Note</th></tr></thead><tbody>${body || '<tr><td colspan="8">Nothing is on the calendar yet.</td></tr>'}</tbody></table>
<div class="foot">Totals only: this report holds no patient information. The patient searches and lists are kept in the clinical system.</div>
</body></html>`;
}

export const printAssuranceReport = (items, options) => printHtmlDocument(assuranceReportHtml(items, options));
