import { httpsCallable } from "firebase/functions";
import { functions } from "@/lib/firebase";
import { isSafeSyntheticMode } from "@/config/platformMode";
import { raiseIssue } from "@/modules/maintenance/maintenanceService";
import { DOMAIN_ROUTING } from "./operationalEscalationService";

// Send one report. The building goes to the caretaker's maintenance list; everything else into the team's Inbox.
// Returns the words to show the person; throws if it did not go, so nothing is ever called sent when it was not.
export async function sendReport({ domain, title, note = "", dueOn = "", urgent = false, room = null, actor = {} }) {
  if (domain === "facilities") {
    await raiseIssue({ roomId: room?.id || "", roomName: room?.name || "", note: title, urgent, source: "phone", actor });
    return "Sent to the caretaker.";
  }
  if (isSafeSyntheticMode()) return `Demo: this would go to the ${DOMAIN_ROUTING[domain]?.team || "team"}.`;
  const { data } = await httpsCallable(functions, "reportToTeam")({ area: domain, title, note, dueOn });
  return `Sent to ${data.sent === 1 ? "1 person" : `${data.sent} people`} (${data.team}).`;
}
