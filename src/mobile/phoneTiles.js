import { ClipboardCheck, ClipboardList, FileText, FlaskConical, GraduationCap, ListChecks, MessageSquare, Mic, NotebookPen, Package, ScanLine, ShieldAlert, Sparkles, SprayCan, Stethoscope, Thermometer, TriangleAlert, Wrench } from "lucide-react";
import { visibleActions } from "./roleHomes.js";

// A person's own arrangement of the phone home's tiles: which they took off, which they added and the order. Pure
// data. The role still decides the standard screen (roleHomes.js): with nothing saved, the tiles are exactly that.
// What is saved on the person's own record (users/{uid}.phoneHome) is { order: [], hidden: [], added: [] }, tile keys only.
// Permissions are worked out again every time, so a saved tile never gives anyone anything: it just stops showing.

const has = (capabilities, id) => capabilities.includes("*") || capabilities.includes(id);
const any = (...ids) => (capabilities) => ids.some((id) => has(capabilities, id));
const everyone = () => true;

// Every tile a person could add to a screen that does not already have it, and who may. (Tiles that are given by
// what the person has, such as My laptop or My rota, come from visibleActions and can be taken off and put back too.)
export const TILE_CATALOGUE = [
  { key: "stock", label: "Stock", helper: "Use or find an item", Icon: Package, allowed: any("inventory.read") },
  { key: "orb-voice", label: "Take items by voice", helper: "Say what you took", Icon: Mic, allowed: any("inventory.write", "inventory.adjust") },
  { key: "kits", label: "Kits and boxes", helper: "Check emergency and anaphylaxis", Icon: Stethoscope, allowed: any("inventory.kits") },
  { key: "stocktake", label: "Stock take", helper: "Count with the team", Icon: ClipboardList, allowed: any("stocktake.count") },
  { key: "room", label: "Spaces", helper: "NFC or QR", Icon: ScanLine, allowed: everyone },
  { key: "checks", label: "Checks", helper: "Record compliance", Icon: ClipboardCheck, allowed: any("compliance.read", "compliance.recordChecks") },
  { key: "clean", label: "Cleaning status", helper: "Which rooms are done", Icon: SprayCan, allowed: any("compliance.read", "compliance.recordChecks") },
  { key: "temperature", label: "Temperature", helper: "Review the readings", Icon: Thermometer, allowed: any("temperature.read") },
  { key: "fridge-check", label: "Fridge check", helper: "Scan the tag on the fridge", Icon: Thermometer, allowed: any("temperature.write") },
  { key: "coshh", label: "Chemicals (COSHH)", helper: "What to wear, first aid, reviews", Icon: FlaskConical, allowed: any("coshh.read") },
  { key: "issue", label: "Report an issue", helper: "To the right person", Icon: Wrench, allowed: everyone },
  { key: "sars", label: "SARs", helper: "View, add and chase", Icon: FileText, allowed: any("governance.read") },
  { key: "concerns", label: "Concerns", helper: "Listening to People", Icon: ShieldAlert, allowed: any("governance.read", "governance.concernsTeam", "governance.concernsInvolved") },
  { key: "significant-events", label: "Significant events", helper: "Report and review", Icon: TriangleAlert, allowed: any("governance.reportEvents", "governance.seTeam", "governance.partnerAccess") },
  { key: "training", label: "Staff training", helper: "Who is due or overdue", Icon: GraduationCap, allowed: any("training.view", "training.manage", "training.manageClinical") },
  { key: "briefing", label: "What needs attention?", helper: "Your briefing from the Orb", Icon: ListChecks, allowed: any("operations.read") },
  { key: "quick-note", label: "Quick note", helper: "A reminder for yourself", Icon: NotebookPen, allowed: everyone },
  { key: "messages", label: "Messages", helper: "From colleagues", Icon: MessageSquare, allowed: everyone },
  { key: "orb", label: "Ask the Orb", helper: "Type or speak", Icon: Sparkles, allowed: everyone },
];

// Tiles that can be moved but not taken off, by kind of home: the ones the practice relies on that person to have.
export const LOCKED_TILES = { caretaker: ["checks"] };
const lockedFor = (home) => new Set(LOCKED_TILES[home?.id] || []);

const keyList = (value) => (Array.isArray(value) ? [...new Set(value.filter((k) => typeof k === "string" && k && k.length <= 60))].slice(0, 80) : []);
export function normalisePhoneTiles(saved) {
  if (!saved || typeof saved !== "object") return { order: [], hidden: [], added: [] };
  return { order: keyList(saved.order), hidden: keyList(saved.hidden), added: keyList(saved.added) };
}

// the role's own tiles, then the ones this person added and may still have
function everyTileOf(home, capabilities, flags, prefs) {
  const base = visibleActions(home, capabilities, flags);
  const baseKeys = new Set(base.map((t) => t.key));
  const extras = prefs.added.filter((key) => !baseKeys.has(key)).map((key) => TILE_CATALOGUE.find((t) => t.key === key)).filter((t) => t && t.allowed(capabilities));
  return { base, baseKeys, all: [...base, ...extras] };
}

// The tiles on the screen, in the person's order. A tile they have not placed (a new feature, say) goes at the end.
export function phoneTiles(home, capabilities = [], flags = {}, saved = null) {
  const prefs = normalisePhoneTiles(saved);
  const locked = lockedFor(home);
  const hidden = new Set(prefs.hidden);
  const { all } = everyTileOf(home, capabilities, flags, prefs);
  const place = (key) => { const i = prefs.order.indexOf(key); return i === -1 ? Number.MAX_SAFE_INTEGER : i; };
  return all
    .filter((t) => locked.has(t.key) || !hidden.has(t.key))
    .map((t, natural) => ({ tile: { ...t, locked: locked.has(t.key) }, natural }))
    .sort((a, b) => place(a.tile.key) - place(b.tile.key) || a.natural - b.natural)
    .map((row) => row.tile);
}

// What "Add a tile" offers: anything of the role's own that was taken off, then anything else this person may use.
export function addableTiles(home, capabilities = [], flags = {}, saved = null) {
  const prefs = normalisePhoneTiles(saved);
  const shown = new Set(phoneTiles(home, capabilities, flags, prefs).map((t) => t.key));
  const { base, baseKeys } = everyTileOf(home, capabilities, flags, prefs);
  const others = TILE_CATALOGUE.filter((t) => !baseKeys.has(t.key) && t.allowed(capabilities));
  return [...base, ...others].filter((t) => !shown.has(t.key));
}

// ---- changes. Each takes what is saved and the keys now on screen, and gives what to save next. ----

// a new order for what is on screen; keys that are not showing just now (still loading, or no longer allowed) keep their place in the list behind
export function moveTiles(saved, shownKeys) {
  const prefs = normalisePhoneTiles(saved);
  return { ...prefs, order: [...shownKeys, ...prefs.order.filter((k) => !shownKeys.includes(k))] };
}

export function removeTile(saved, key, home) {
  const prefs = normalisePhoneTiles(saved);
  if (lockedFor(home).has(key)) return prefs;
  return { order: prefs.order.filter((k) => k !== key), hidden: keyList([...prefs.hidden, key]), added: prefs.added.filter((k) => k !== key) };
}

// added at the end of what is on screen
export function addTile(saved, key, shownKeys, home, capabilities = [], flags = {}) {
  const prefs = normalisePhoneTiles(saved);
  const own = visibleActions(home, capabilities, flags).some((t) => t.key === key);
  const next = { ...prefs, hidden: prefs.hidden.filter((k) => k !== key), added: own ? prefs.added : keyList([...prefs.added, key]) };
  return moveTiles(next, [...shownKeys.filter((k) => k !== key), key]);
}
