import { httpsCallable } from "firebase/functions";
import { functions } from "@/lib/firebase";

// Ask the server to tell the fridge alert people about an incident just saved. Never throws: the incident is already
// recorded, and the screen says to tell the Practice Manager if nobody was alerted.
export async function sendFridgeAlert(incidentId) {
  try {
    return (await httpsCallable(functions, "raiseFridgeAlert")({ incidentId }))?.data || null;
  } catch (error) {
    console.error("Fridge alert could not be sent", error);
    return null;
  }
}
