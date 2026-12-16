import { useEffect } from "react";
import { useAuth } from "@/contexts/AuthContext";
import { isSafeSyntheticMode } from "@/config/platformMode";
import { animaFolder, folderAvailable } from "@/modules/anima/animaFolder";
import { pickupApi } from "@/modules/anima/animaService";
import { pickupOnce, savedStore } from "@/modules/anima/pickup";
import { getPickupStatus, setPickupStatus } from "@/modules/anima/pickupStatus";

const EVERY_MS = 60 * 1000;

// The work PC's pickup for Send to Anima: while the desktop app is open and signed in as someone allowed to (anima.deliver, with the practice's Send to Anima switch on for them), it looks once a
// minute for scanned letters waiting in Primovex, saves each into the Send to Anima folder chosen on this computer, and tells Primovex it has done so (which deletes the held copy). Renders nothing.
// It does not touch a letter unless the folder is chosen and can be reached, so a missing drive never uses up a letter's tries.
export default function DesktopAnimaHost() {
  const { can, user } = useAuth();
  const allowed = Boolean(user) && can("anima.deliver") && folderAvailable() && !isSafeSyntheticMode();

  useEffect(() => {
    if (!allowed) return undefined;
    let stopped = false;
    const saved = savedStore();
    async function round() {
      if (getPickupStatus().running) return;
      setPickupStatus({ running: true });
      try {
        const folder = await animaFolder.get();
        if (!folder.path) { setPickupStatus({ at: Date.now(), problem: "folder-not-set", waiting: 0, delivered: 0 }); return; }
        if (!folder.exists) { setPickupStatus({ at: Date.now(), problem: "folder-missing", waiting: 0, delivered: 0 }); return; }
        const result = await pickupOnce({ api: pickupApi, save: animaFolder.save, saved });
        setPickupStatus({ at: Date.now(), waiting: result.waiting, delivered: result.delivered, problem: result.problem });
      } catch (error) {
        // no connection, or the switch was turned off: nothing was lost, it is tried again next time
        setPickupStatus({ at: Date.now(), problem: "other", waiting: 0, delivered: 0 });
        console.warn("Send to Anima pickup", error?.message || error);
      } finally {
        setPickupStatus({ running: false });
      }
    }
    round();
    const timer = setInterval(() => { if (!stopped) round(); }, EVERY_MS);
    const onNow = () => round();
    window.addEventListener("primovex-anima-check", onNow);
    return () => { stopped = true; clearInterval(timer); window.removeEventListener("primovex-anima-check", onNow); };
  }, [allowed]);

  return null;
}
