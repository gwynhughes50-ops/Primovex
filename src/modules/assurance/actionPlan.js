// What was read from a Health Board action plan (or an email about one), turned into rows to check, and the checked rows turned into changes to the calendar. Pure (no screens, no Firestore).
import { MAX_CRITERIA, criteriaLines, dayKey, templateOf } from "./assurance.js";

const same = (a) => String(a).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
// the old requirements with the new ones added, none twice
export const mergeCriteria = (before = [], added = []) => {
  const seen = new Set(before.map(same));
  return [...before, ...added.filter((l) => !seen.has(same(l)) && seen.add(same(l)))].slice(0, MAX_CRITERIA);
};

// one row for each area found. An area that matches something already on the calendar (or a Health Board list entry already added) updates it; anything else is a new item.
export function reviewRows(result = {}, items = []) {
  return (result.items || []).map((found, index) => {
    const [kind, ref] = String(found.match || "").split(":");
    // matched by the reader, or failing that by having the very same name, so reading a document twice does not add anything twice
    const item = (kind === "item" ? items.find((i) => i.id === ref) : kind === "template" ? items.find((i) => i.templateKey === ref) : null) || items.find((i) => same(i.title) === same(found.title));
    const template = !item && kind === "template" ? templateOf(ref) : null;
    const lines = (found.criteria || []).map((c) => c.text);
    return {
      key: `r${index}`, include: true, itemId: item?.id || "", templateKey: template?.key || "",
      title: item?.title || template?.title || found.title, indicator: found.indicator || item?.indicator || template?.indicator || "",
      area: template?.area || found.area, unit: template?.unit || found.unit, direction: template?.direction || found.direction, frequency: found.frequency || template?.frequency || "quarterly",
      criteriaText: lines.join("\n"), mode: "replace", requiredBy: found.requiredBy || result.returnBy || "", quote: found.quote || "", owner: null, deputy: null,
    };
  });
}

// the ticked rows -> { adds: [new item inputs], edits: [{ item, changes }] }. A row that changes nothing is left out.
export function applyPlan(rows = [], items = [], { sourceName = "", today = dayKey() } = {}) {
  const adds = []; const edits = [];
  for (const row of rows.filter((r) => r.include)) {
    const lines = criteriaLines(row.criteriaText);
    const item = row.itemId ? items.find((i) => i.id === row.itemId) : null;
    if (item) {
      const changes = {};
      const next = row.mode === "add" ? mergeCriteria(item.criteria || [], lines) : lines;
      if (next.length && JSON.stringify(next) !== JSON.stringify(item.criteria || [])) changes.criteria = next;
      if (row.requiredBy && row.requiredBy !== (item.requiredBy || "")) changes.requiredBy = row.requiredBy;
      if (row.indicator && !item.indicator) changes.indicator = row.indicator;
      if (Object.keys(changes).length) edits.push({ item, changes: { ...changes, sourceName } });
      continue;
    }
    adds.push({
      templateKey: row.templateKey, title: row.title, indicator: row.indicator, area: row.area, unit: row.unit, direction: row.direction, frequency: row.frequency,
      criteria: lines, requiredBy: row.requiredBy, sourceName, owner: row.owner, deputy: row.deputy, firstDueOn: row.requiredBy > today ? row.requiredBy : "",
    });
  }
  return { adds, edits };
}

// training and demo mode: a made-up reading, to show how it works. Nothing is sent anywhere.
export function sampleActionPlan() {
  const c = (text) => ({ text, quote: "Example" });
  return {
    ok: true, kind: "actionplan", returnBy: "", warnings: ["Practice: this is a made-up example, not what your file says. Nothing was sent."],
    items: [
      { match: "template:ps07", title: "Oestrogen-only HRT without a recorded hysterectomy", indicator: "PS07", area: "Prescribing safety", unit: "patients", direction: "lower", frequency: "", requiredBy: "", quote: "Example wording from a made-up plan",
        criteria: [c("Review each identified patient's record and add any missing hysterectomy code"), c("Confirm endometrial protection where it is needed"), c("Hold a clinical meeting about the HRT review process")] },
      { match: "", title: "Asthma action plans", indicator: "", area: "Clinical governance", unit: "percent", direction: "higher", frequency: "quarterly", requiredBy: "", quote: "Example wording from a made-up plan",
        criteria: [c("Show how many patients with asthma have a personalised action plan")] },
    ],
  };
}
