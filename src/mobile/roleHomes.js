import { BellRing, CalendarDays, ClipboardCheck, ClipboardList, FilePlus2, ScanText, FileText, Laptop, PackageCheck, FlaskConical, ListChecks, MessageSquare, Mic, NotebookPen, Package, ScanLine, ShieldAlert, GraduationCap, Sparkles, SprayCan, Stethoscope, Thermometer, TriangleAlert, Wrench } from "lucide-react";

// What each kind of person sees on the phone: the home screen's tiles and the bottom bar. Pure data, so
// it can be tested. A tile marked with a capability is only shown to people who hold it, and a bottom-bar
// place is only listed here if that role uses it. (The Cleaner has its own single screen: MobileCleanerHome.)

const norm = (value = "") => String(value).trim().toLowerCase();
const has = (capabilities, id) => capabilities.includes("*") || capabilities.includes(id);

// Every place the bottom bar can show. 'home' and 'me' are always there.
export const NAV_PLACES = {
  home: { label: "Home", icon: "home" },
  stock: { label: "Stock", icon: "stock" },
  facilities: { label: "Facilities", icon: "facilities" },
  checks: { label: "Checks", icon: "checks" },
  rooms: { label: "Rooms", icon: "rooms" },
  messages: { label: "Messages", icon: "messages" },
  sars: { label: "SARs", icon: "sars" },
  concerns: { label: "Concerns", icon: "concerns" },
  me: { label: "Me", icon: "me" },
};

const ORB = { key: "orb", label: "Ask Orb", helper: "Type or speak", Icon: Sparkles, compact: true };

// The kinds of home a role can have. A role names its own (Admin > Roles > "Layout"); with none chosen, the name decides, as before.
export const HOME_TYPES = [
  { id: "clinical", label: "Clinical", note: "Nurse, HCA, practitioner: scan stock, kits and boxes, fridge checks, stock take" },
  { id: "clinical-lead", label: "Clinical lead", note: "As clinical, plus what needs attention (nurse manager)" },
  { id: "manager", label: "Practice management", note: "What needs attention, compliance, concerns, SARs, staff training" },
  { id: "caretaker", label: "Facilities", note: "Scan a space or asset, fire and water checks, cleaning" },
  { id: "reception", label: "Front desk", note: "Report an issue, room status, notes" },
  { id: "partner", label: "Partner / oversight", note: "The practice at a glance" },
  { id: "general", label: "General", note: "A short, plain set of actions" },
];
// a word that sends getRoleHome down the right branch for each kind of home
const HOME_KEYS = { clinical: "nurse", "clinical-lead": "nurse manager", manager: "practice manager", caretaker: "caretaker", reception: "reception", partner: "partner", general: "general staff" };
const CLINICAL_WORDS = /nurse|hca|clinician|clinical|practitioner|healthcare|health care|physio/;

// which kind of home a role's name would give it
export function homeTypeOfName(role) {
  const key = norm(role);
  const clinicalLead = key.includes("manager") && CLINICAL_WORDS.test(key) && !key.includes("practice manager");
  if (!clinicalLead && (key.includes("practice manager") || key.includes("system admin") || key.includes("manager"))) return "manager";
  if (CLINICAL_WORDS.test(key)) return clinicalLead ? "clinical-lead" : "clinical";
  if (key.includes("caretaker") || key.includes("maintenance") || key.includes("estates")) return "caretaker";
  if (key.includes("reception")) return "reception";
  if (key.includes("partner")) return "partner";
  return "general";
}

export function getRoleHome(role, capabilities = [], homeType = "") {
  const key = HOME_KEYS[homeType] || norm(role);

  // A nurse manager (or any clinical lead with "manager" in the name) works on the ward, so gets the clinical home with the
  // practice's attention strip and briefing added, not the Practice Manager's office home.
  const clinicalLead = key.includes("manager") && CLINICAL_WORDS.test(key) && !key.includes("practice manager");

  if (!clinicalLead && (key.includes("practice manager") || key.includes("system admin") || key === "manager" || key.includes("manager"))) {
    return {
      id: "manager", eyebrow: "Operational command", headline: "See what needs attention, then act", attention: true, primary: ORB,
      actions: [
        { key: "stock", label: "Inventory", helper: "Exceptions and low stock", Icon: Package },
        { key: "room", label: "Spaces", helper: "Practice context", Icon: ScanLine },
        { key: "checks", label: "Compliance", helper: "Outstanding work", Icon: ClipboardCheck },
        { key: "temperature", label: "Temperature", helper: "Cold-chain status", Icon: Thermometer },
        { key: "fridge-check", label: "Fridge check", helper: "Scan the tag on the fridge", Icon: Thermometer, capability: "temperature.write" },
        { key: "concerns", label: "Concerns", helper: "Listening to People", Icon: ShieldAlert, capability: "governance.read" },
        { key: "sars", label: "SARs", helper: "View, add and chase", Icon: FileText, capability: "governance.read" },
        { key: "significant-events", label: "Significant events", helper: "Report and review", Icon: TriangleAlert },
        { key: "coshh", label: "Chemicals (COSHH)", helper: "What to wear, first aid, reviews", Icon: FlaskConical, capability: "coshh.read" },
        { key: "stocktake", label: "Stock take", helper: "Count with the team", Icon: ClipboardList, capability: "stocktake.count" },
        { key: "training", label: "Staff training", helper: "Who is due or overdue", Icon: GraduationCap, capability: "training.manage" },
        { key: "briefing", label: "What needs attention?", helper: "Your briefing from the Orb", Icon: ListChecks },
      ],
      nav: ["home", "stock", "facilities", "me"],
    };
  }

  if (CLINICAL_WORDS.test(key)) {
    return {
      id: "clinical", eyebrow: "Clinical", headline: clinicalLead ? "The clinic day and what needs attention" : "Quick actions for the clinic day", attention: clinicalLead,
      primary: { key: "scan-stock", label: "Scan stock", helper: "Use 1, 2 or more in seconds", Icon: ScanLine },
      actions: [
        { key: "orb-voice", label: "Take items by voice", helper: "Say what you took", Icon: Mic },
        { key: "stock", label: "Stock", helper: "Use or find an item", Icon: Package },
        { key: "kits", label: "Kits and boxes", helper: "Check emergency and anaphylaxis", Icon: Stethoscope, capability: "inventory.kits" },
        { key: "concerns", label: "Concerns", helper: "The ones you are named in", Icon: ShieldAlert, capability: "governance.concernsInvolved" },
        { key: "temperature", label: "Temperature", helper: "Review the readings", Icon: Thermometer },
        { key: "fridge-check", label: "Fridge check", helper: "Scan the tag on the fridge", Icon: Thermometer, capability: "temperature.write" },
        { key: "issue", label: "Report an issue", helper: "To the right person", Icon: Wrench },
        { key: "stocktake", label: "Stock take", helper: "Count with the team", Icon: ClipboardList, capability: "stocktake.count" },
        { key: "significant-events", label: "Significant event", helper: "Report something that happened", Icon: TriangleAlert, capability: "governance.reportEvents" },
        { key: "training", label: "Team training", helper: "Who is due or overdue", Icon: GraduationCap, capability: "training.manageClinical" },
        { key: "quick-note", label: "Quick note", helper: "A reminder for yourself", Icon: NotebookPen },
        { key: "messages", label: "Messages", helper: "From colleagues", Icon: MessageSquare },
        ...(clinicalLead ? [{ key: "briefing", label: "What needs attention?", helper: "Your briefing from the Orb", Icon: ListChecks }] : []),
      ],
      nav: ["home", "stock", "checks", "me"],
    };
  }

  if (key.includes("caretaker") || key.includes("maintenance") || key.includes("estates")) {
    return {
      id: "caretaker", eyebrow: "Facilities", headline: "Identify the space and act immediately", attention: true,
      primary: { key: "scan-room", label: "Scan space or asset", helper: "NFC, QR or barcode", Icon: ScanLine },
      actions: [
        { key: "checks", label: "Fire and water checks", helper: "Record checks", Icon: ClipboardCheck },
        { key: "room", label: "Space context", helper: "Open the right passport", Icon: Wrench },
        { key: "issue", label: "Report an issue", helper: "Photo and priority", Icon: TriangleAlert },
        { key: "clean", label: "Cleaning status", helper: "Which rooms are done", Icon: SprayCan },
        { key: "stocktake", label: "Stock take", helper: "Count with the team", Icon: ClipboardList, capability: "stocktake.count" },
        { key: "coshh", label: "Chemicals (COSHH)", helper: "What to wear, first aid, reviews", Icon: FlaskConical, capability: "coshh.read" },
        { key: "quick-note", label: "Quick note", helper: "A reminder for yourself", Icon: NotebookPen },
        { key: "messages", label: "Messages", helper: "From colleagues", Icon: MessageSquare },
      ],
      nav: ["home", "facilities", "checks", "me"],
    };
  }

  if (key.includes("reception")) {
    return {
      id: "reception", eyebrow: "Front desk", headline: "Report it, check a room, leave a note", attention: false,
      primary: { key: "issue", label: "Report an issue", helper: "A room, a fault, something missing", Icon: Wrench },
      actions: [
        { key: "room", label: "Room status", helper: "What's the room doing", Icon: ScanLine },
        { key: "stocktake", label: "Stock take", helper: "Count with the team", Icon: ClipboardList, capability: "stocktake.count" },
        { key: "quick-note", label: "Quick note", helper: "A reminder for yourself", Icon: NotebookPen },
        { key: "messages", label: "Messages", helper: "From colleagues", Icon: MessageSquare },
        { key: "orb", label: "Ask the Orb", helper: "Type or speak", Icon: Sparkles },
      ],
      nav: ["home", "rooms", "messages", "me"],
    };
  }

  if (key.includes("partner")) {
    return {
      id: "partner", eyebrow: "Oversight", headline: "The practice at a glance", attention: true, primary: ORB,
      actions: [
        { key: "sars", label: "SARs", helper: "Where they are up to", Icon: FileText, capability: "governance.read" },
        { key: "concerns", label: "Concerns", helper: "Listening to People", Icon: ShieldAlert, capability: "governance.read" },
        { key: "significant-events", label: "Significant events", helper: "Review and learn", Icon: TriangleAlert },
        { key: "coshh", label: "Chemicals (COSHH)", helper: "What to wear, first aid, reviews", Icon: FlaskConical, capability: "coshh.read" },
        { key: "briefing", label: "What needs attention?", helper: "Your briefing from the Orb", Icon: ListChecks },
        { key: "messages", label: "Messages", helper: "From colleagues", Icon: MessageSquare },
      ],
      nav: ["home", "sars", "concerns", "me"],
    };
  }

  const canStock = has(capabilities, "inventory.write") || has(capabilities, "inventory.adjust");
  const canChecks = has(capabilities, "compliance.recordChecks");
  return {
    id: "general", eyebrow: "Your mobile workspace", headline: "The actions you use most, ready first", attention: false,
    primary: { key: canStock ? "scan-stock" : "scan-room", label: canStock ? "Scan stock" : "Scan room", helper: "Fast, context-aware action", Icon: ScanLine },
    actions: [
      ...(canStock ? [{ key: "stock", label: "Stock", helper: "Find or use items", Icon: Package }] : []),
      { key: "room", label: "Spaces", helper: "NFC or QR", Icon: ScanLine },
      ...(canChecks ? [{ key: "checks", label: "Checks", helper: "Record compliance", Icon: ClipboardCheck }] : []),
      { key: "quick-note", label: "Quick note", helper: "A reminder for yourself", Icon: NotebookPen },
      { key: "messages", label: "Messages", helper: "From colleagues", Icon: MessageSquare },
    ],
    nav: ["home", canStock ? "stock" : "rooms", "messages", "me"],
  };
}

// The tiles this person may see. Two laptop tiles are added for anyone, whatever their home: the IT team (who may read or manage the laptop register) get the register, to loan out, take
// back and record updates; and anyone who has a laptop assigned or lent to them (hasLaptop) gets a tile for it, which is where its update and return dates are.
export function visibleActions(home, capabilities = [], { hasLaptop = false, hasRota = false, hasChase = false } = {}) {
  const shown = home.actions.filter((action) => !action.capability || has(capabilities, action.capability));
  const laptopTiles = [];
  if (has(capabilities, "itAssets.read") || has(capabilities, "itAssets.manage")) laptopTiles.push({ key: "it-equipment", label: "IT equipment", helper: "Loan out, take back, update", Icon: Laptop });
  // anyone allowed to add documents (and for whom the practice has switched Document reading on, which removes the permission otherwise) gets the Add a document tile
  if (has(capabilities, "documents.intake")) laptopTiles.push({ key: "add-document", label: "Add a document", helper: "Photo of a certificate or data sheet", Icon: FilePlus2 });
  // whoever may send letters to Anima (and for whom the practice has switched Send to Anima on, which removes the permission otherwise): scan a letter with the guide-line camera
  if (has(capabilities, "anima.send")) laptopTiles.push({ key: "send-to-anima", label: "Send to Anima", helper: "Scan a letter and send it", Icon: ScanText });
  // whoever books deliveries in (anyone who can change stock, while Document reading is on for them): photo of the delivery note, check it, book the stock in
  if (has(capabilities, "documents.deliveryNote")) laptopTiles.push({ key: "book-in-delivery", label: "Book in a delivery", helper: "Photo of the delivery note", Icon: PackageCheck });
  if (hasLaptop) laptopTiles.push({ key: "my-laptop", label: "My laptop", helper: "When it is due an update or back", Icon: Laptop });
  // the Practice Manager and whoever builds the reception rota: see the rota as built and answer the requests that are waiting
  if (has(capabilities, "rota.read") || has(capabilities, "rota.manage")) laptopTiles.push({ key: "reception-rota", label: "Reception rota", helper: "See the rota, answer requests", Icon: CalendarDays });
  // a member of the reception team, once the practice has switched the team's rota on and weeks have been published to them: their shifts, who is on, swaps and requests
  if (hasRota) laptopTiles.push({ key: "my-rota", label: "My rota", helper: "Your shifts, swaps and requests", Icon: CalendarDays });
  // the Practice Manager and line managers: the SARs assigned to the people they manage, with the reminder bell (the server decides who has any)
  if (hasChase) laptopTiles.push({ key: "sars-to-chase", label: "SARs to chase", helper: "Remind your team a SAR is due", Icon: BellRing });
  return [...shown, ...laptopTiles];
}

// Always four places (two each side of the Orb): home first, me last, and two of the role's own in between.
export function navFor(home) {
  const middle = (home.nav || []).filter((k) => k !== "home" && k !== "me");
  while (middle.length < 2) middle.push(middle.includes("messages") ? "rooms" : "messages");
  return ["home", ...middle.slice(0, 2), "me"];
}
