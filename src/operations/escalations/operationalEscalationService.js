// Who "Report an issue" on the phone goes to, and any reports an older version saved on this phone without sending.
// The people for each area are decided on the server (functions/services/teamReportService.js): keep the names in step.
const STORAGE_KEY = "primovex.operational.escalations.v1";

export const DOMAIN_ROUTING = {
  facilities: { team: "Caretaker / Facilities" },
  cleaning: { team: "Cleaning Team" },
  inventory: { team: "Nursing Team" },
  cold_chain: { team: "Nursing Team and Practice Manager" },
  governance: { team: "Concerns Team" },
  it: { team: "System Administrator" },
  workforce: { team: "Practice Manager" },
};

function readAll() {
  try { return JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]"); } catch { return []; }
}

export function getOperationalEscalations() { return readAll(); }

// the ones nobody else has ever seen
export function getUnsentReports() { return readAll().filter((item) => item.status !== "resolved"); }

export function removeOperationalEscalation(id) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(readAll().filter((item) => item.id !== id)));
  window.dispatchEvent(new CustomEvent("primovex:operational-escalations-changed"));
}
