import { useEffect, useState } from "react";
import { MapPin, QrCode, ScanLine, Sparkles } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { useSenseSession } from "@/contexts/SenseSessionContext";
import { getRoleHome } from "./roleHomes";
import { addableTiles, addTile, moveTiles, phoneTiles, removeTile } from "./phoneTiles";
import { savePhoneTiles } from "./phoneTilesStore";
import PhoneTileGrid from "./PhoneTileGrid";
import MobileAttentionStrip from "./MobileAttentionStrip";
import MobileStockTakeBanner from "./MobileStockTakeBanner";
import { subscribeMyLaptops } from "@/modules/laptops/laptopService";
import { subscribeMyPublished, subscribeTeamAccess, teamUid } from "@/modules/rota/rotaTeamService";
import { useSarsToChase } from "@/modules/governance/useSarsToChase";

// The phone home for everyone except the Cleaner (who has MobileCleanerHome): its tiles come from the role
// (see roleHomes.js). Managers and partners also see what needs attention at the top.
export default function RoleAdaptiveMobileHome({ onAction }) {
  const { role, roleHomeType, capabilities = [], displayName, user, profile, viewingAs } = useAuth();
  // whether a laptop is assigned or lent to this person: only then is there a My laptop tile (everyone else would only see an empty page)
  const [hasLaptop, setHasLaptop] = useState(false);
  useEffect(() => {
    if (!user?.uid) return undefined;
    return subscribeMyLaptops(user.uid, (rows) => setHasLaptop((rows || []).length > 0), () => setHasLaptop(false));
  }, [user?.uid]);
  // whether this person is on the reception rota and weeks have been published to them (and the practice has switched the team's access on): only then is there a My rota tile
  const [hasRota, setHasRota] = useState(false);
  useEffect(() => {
    if (!user?.uid) return undefined;
    let access = false; let weeks = 0;
    const update = () => setHasRota(access && weeks > 0);
    const stopAccess = subscribeTeamAccess((on) => { access = on; update(); }, () => { access = false; update(); });
    const stopWeeks = subscribeMyPublished(teamUid(user.uid), (map) => { weeks = Object.keys(map || {}).length; update(); }, () => { weeks = 0; update(); });
    return () => { stopAccess(); stopWeeks(); };
  }, [user?.uid]);
  const { canChase: hasChase } = useSarsToChase();
  const { activeSenseSession } = useSenseSession();
  const home = getRoleHome(role, capabilities, roleHomeType);
  // The person's own arrangement of the tiles. Looking at the phone as another role (a preview) starts from that role's standard screen and saves nothing.
  const [changed, setChanged] = useState(undefined); // undefined: nothing changed here since the screen opened
  const [problem, setProblem] = useState("");
  const saved = viewingAs ? null : profile?.phoneHome || null;
  const prefs = changed === undefined ? saved : changed;
  const flags = { hasLaptop, hasRota, hasChase };
  const tiles = phoneTiles(home, capabilities, flags, prefs);
  const change = (next) => {
    setChanged(next);
    setProblem("");
    if (viewingAs) return;
    savePhoneTiles(user?.uid, next).catch((error) => {
      console.error("Could not save the home screen arrangement", error);
      setProblem("Your home screen could not be saved, so it will go back the next time you open the app.");
    });
  };
  const firstName = String(displayName || "").trim().split(" ")[0] || "there";
  const PrimaryIcon = home.primary.Icon;

  return (
    <section className="pvx-role-home">
      <div className="pvx-role-hero">
        <div>
          <p className="pvx-role-eyebrow">{home.eyebrow}</p>
          <h1>Good {new Date().getHours() < 12 ? "morning" : new Date().getHours() < 18 ? "afternoon" : "evening"}, {firstName}</h1>
          <p>{home.headline}</p>
        </div>
        <button type="button" className="pvx-orb-command" onClick={() => onAction?.("orb")} aria-label="Ask Primovex">
          <Sparkles className="h-6 w-6" />
          <span>Ask</span>
        </button>
      </div>

      <MobileStockTakeBanner onOpen={() => onAction?.("stocktake")} />

      {home.attention && <MobileAttentionStrip onAction={onAction} />}

      {activeSenseSession ? (
        <button type="button" className="pvx-active-context" onClick={() => onAction?.("room")}>
          <MapPin className="h-5 w-5" />
          <span><small>Active space</small><b>{activeSenseSession.senseObjectName}</b></span>
          <span className="pvx-context-ready">Ready</span>
        </button>
      ) : (
        <button type="button" className="pvx-no-context" onClick={() => onAction?.("scan-room")}>
          <QrCode className="h-5 w-5" />
          <span><b>No room active</b><small>Tap NFC or scan the room code</small></span>
        </button>
      )}

      <button type="button" className="pvx-primary-action is-compact" onClick={() => onAction?.("scan-any")}>
        <span className="pvx-primary-icon"><ScanLine className="h-7 w-7" /></span>
        <span><b>Scan anything</b><small>A laptop, fridge, fire point, room, box or product</small></span>
      </button>

      <button type="button" className={`pvx-primary-action${home.primary.compact ? " is-compact" : ""}`} onClick={() => onAction?.(home.primary.key)}>
        <span className="pvx-primary-icon"><PrimaryIcon className="h-7 w-7" /></span>
        <span><b>{home.primary.label}</b><small>{home.primary.helper}</small></span>
      </button>

      <PhoneTileGrid
        tiles={tiles}
        addable={addableTiles(home, capabilities, flags, prefs)}
        onOpen={(key) => onAction?.(key)}
        onMove={(keys) => change(moveTiles(prefs, keys))}
        onRemove={(key) => change(removeTile(prefs, key, home))}
        onAdd={(key) => change(addTile(prefs, key, tiles.map((t) => t.key), home, capabilities, flags))}
        onReset={() => change(null)}
        customised={Boolean(prefs && (prefs.order?.length || prefs.hidden?.length || prefs.added?.length))}
        preview={Boolean(viewingAs)}
        problem={problem}
      />
    </section>
  );
}
