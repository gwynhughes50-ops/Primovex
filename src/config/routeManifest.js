import { hasCapability } from "@/core/identity/capabilities";
import { featureOn } from "@/config/featureFlags";

export const ROUTE_MANIFEST = [
  { path: "/dashboard", label: "Dashboard", section: "daily", iconKey: "dashboard", capability: "dashboard.read" },
  { path: "/spaces", label: "Spaces & Sense", section: "daily", iconKey: "sense" },
  { path: "/spaces", label: "Sense", section: "daily", iconKey: "sense", alias: true },
  { path: "/inventory", label: "Inventory", section: "stock", iconKey: "inventory", capability: "inventory.read", children: ["Stock", "Emergency Drugs", "Anaphylaxis Boxes"] },
  { path: "/stocktake", label: "Stock take", section: "stock", iconKey: "stocktake", capability: "stocktake.manage" },
  { path: "/alerts", label: "Alerts", section: "daily", iconKey: "alerts", capability: "operations.read" },
  { path: "/governance/concerns", label: "Concerns", section: "governance", iconKey: "governance", capability: "governance.manageConcerns", anyOf: ["governance.manageConcerns", "governance.concernsInvolved"] },
  { path: "/governance/sars", label: "SARs", section: "governance", iconKey: "sar", capability: "governance.manageSars" },
  // Anyone can report a significant event, so there is no permission to see this one.
  { path: "/governance/significant-events", label: "Significant events", section: "governance", iconKey: "governance", capability: "governance.reportEvents", anyOf: ["governance.reportEvents", "governance.seTeam", "governance.partnerAccess"] },

  { path: "/reorder-centre", label: "Reorder Centre", section: "stock", iconKey: "reorder", capability: "purchasing.read", children: ["Pending", "Approved", "Ordered", "Rejected"] },
  { path: "/purchasing", label: "Purchasing", section: "stock", iconKey: "purchasing", capability: "purchasing.read", children: ["Basket", "Purchase Orders", "Deliveries", "Supplier Performance"] },
  { path: "/suppliers", label: "Suppliers", section: "stock", iconKey: "suppliers", capability: "suppliers.read" },
  { path: "/facilities", label: "Facilities", section: "people", iconKey: "facilities", children: ["Overview", "Spaces", "Equipment"] },
  { path: "/training", label: "Staff training", section: "people", iconKey: "training", capability: "training.manage", anyOf: ["training.manage", "training.manageClinical", "training.view"] },
  { path: "/my-timesheet", label: "Timesheet", section: "mywork", iconKey: "myTimesheet" },
  { path: "/annual-leave", label: "Annual leave", section: "mywork", iconKey: "annualLeave" },
  { path: "/my-training", label: "My training", section: "mywork", iconKey: "training" },
  { path: "/mileage", label: "Mileage", section: "mywork", iconKey: "mileage" },
  // Only in the menu of the Practice Manager and of line managers (who have people to chase); the server decides, see useSarsToChase.
  { path: "/sars-to-chase", label: "SARs to chase", section: "mywork", iconKey: "sar", dynamicKey: "sarsToChase" },
  { path: "/quality-opportunities", label: "From ClinFlow", section: "mywork", iconKey: "governance" },
  { path: "/add-document", label: "Add a document", section: "documents", iconKey: "documents", capability: "documents.intake" },
  // Letters scanned on a phone, saved by a work PC into the folder Anima reads. Off until the practice's Send to Anima switch is on, which also takes the permissions away.
  { path: "/send-to-anima", label: "Send to Anima", section: "documents", iconKey: "anima", capability: "anima.send", anyOf: ["anima.send", "anima.deliver"] },
  // Read a supplier's delivery note and book the stock in: for whoever books deliveries in (anyone who can change stock), while Document reading is on for them.
  { path: "/book-in-delivery", label: "Book in a delivery", section: "stock", iconKey: "bookIn", capability: "documents.deliveryNote" },
  { path: "/reception-rota", label: "Reception rota", section: "people", iconKey: "rota", capability: "rota.read", anyOf: ["rota.read", "rota.manage"] },
  { path: "/assurance", label: "Audit and assurance", section: "governance", iconKey: "assurance", capability: "assurance.read", anyOf: ["assurance.read", "assurance.manage", "assurance.lead"] },
  { path: "/it-equipment", label: "IT equipment", section: "people", iconKey: "itEquipment", capability: "itAssets.read", anyOf: ["itAssets.read", "itAssets.manage"] },
  // Reached from the reminder a laptop's holder is sent and from the laptop's QR label, so it is not in everyone's sidebar.
  { path: "/my-laptop", label: "My laptop", section: "mywork", iconKey: "laptop", hiddenFromSidebar: true },
  { path: "/timesheets", label: "Timesheets", section: "people", iconKey: "timesheets", capability: "timesheets.manage" },
  { path: "/waste", label: "Clinical waste", section: "governance", iconKey: "waste", capability: "waste.read", anyOf: ["waste.read", "waste.manage"] },
  { path: "/compliance", label: "Compliance", section: "governance", iconKey: "compliance", capability: "compliance.read", anyOf: ["compliance.read", "coshh.read"], children: ["Overview", "Checks history", "Cleaning", "Maintenance", "Assets and tags", "PAT Testing", "Certificates", "COSHH"] },

  { path: "/clinflow", label: "ClinFlow", feature: "clinflow", section: "documents", iconKey: "clinflow", capability: "clinflow.read", children: ["Workflow", "NFWF", "QAIF", "Coding"] },
  { path: "/inspection", label: "Inspection pack", section: "governance", iconKey: "inspection", capability: "reports.inspection" },
  { path: "/reports", label: "Reports", section: "system", iconKey: "reports", capability: "reports.read", children: ["Stock Levels", "Expiry Report", "Transactions", "Temperature", "Concerns", "SARs", "Mileage", "Timesheets"] },

  { path: "/connect", label: "Connected Practice", section: "daily", iconKey: "connect", capability: "connect.view", children: ["Providers", "Device Onboarding", "Tuya", "Connectivity"] },
  { path: "/temperature", label: "Temperature", section: "daily", iconKey: "temperature", capability: "temperature.read", children: ["Monitoring", "Temperature Log", "Incidents"] },

  { path: "/practice-admin", label: "Practice Admin", section: "system", iconKey: "practiceAdmin", capability: "practiceAdmin.read", children: ["Overview", "Practice", "Sites", "Spaces", "Departments", "Roles", "Pulse", "Platform Mode"] },
  { path: "/admin", label: "Advanced Administration", section: "system", iconKey: "admin", capability: "admin.access", adminOnly: true, children: ["Overview", "Sites & Locations", "Users", "Add User", "Activity Log", "Notifications", "Roles & Permissions", "Danger Zone"] },
  { path: "/security-centre", label: "Security", section: "system", iconKey: "security", capability: "security.read" },
  { path: "/theme-lab", label: "Theme", section: "system", iconKey: "theme", capability: "theme.lab" },
  { path: "/notifications", label: "Notifications", section: "system", iconKey: "notifications", hiddenFromSidebar: true },
  { path: "/help", label: "Help", section: "system", iconKey: "help" },
  { path: "/developer-centre", label: "Developer", section: "developer", iconKey: "developer", developerOnly: true },
  { path: "/developer-mobile-preview", label: "Mobile Preview", section: "developer", developerOnly: true, supportRoute: true },
  { path: "/sense/open/:entityType/:entityId", label: "Sense direct open", section: "support", supportRoute: true },
  { path: "/setup", label: "First-run Setup", section: "support", supportRoute: true },
];

export const SIDEBAR_SECTIONS = [
  { key: "mywork", label: "My work" },
  { key: "daily", label: "Daily" },
  { key: "stock", label: "Stock and buying" },
  { key: "governance", label: "Governance" },
  { key: "documents", label: "Documents" },
  { key: "people", label: "People and premises" },
  { key: "system", label: "System" },
];

// The order of the pages inside each group (a page not listed goes last, in the order it is written above).
const SIDEBAR_ORDER = [
  "/my-timesheet", "/annual-leave", "/my-training", "/mileage", "/sars-to-chase", "/quality-opportunities",
  "/dashboard", "/alerts", "/spaces", "/temperature", "/connect",
  "/inventory", "/stocktake", "/reorder-centre", "/purchasing", "/book-in-delivery", "/suppliers",
  "/governance/concerns", "/governance/sars", "/governance/significant-events", "/compliance", "/assurance", "/waste", "/inspection",
  "/add-document", "/send-to-anima", "/clinflow",
  "/reception-rota", "/timesheets", "/training", "/facilities", "/it-equipment",
  "/reports", "/practice-admin", "/admin", "/security-centre", "/theme-lab", "/help",
];

// The menu's groups, each with the pages the person may see, in the order above. Groups with nothing in them are left out.
export function sidebarGroups(routes = []) {
  const rank = (route) => { const i = SIDEBAR_ORDER.indexOf(route.path); return i < 0 ? SIDEBAR_ORDER.length : i; };
  return SIDEBAR_SECTIONS
    .map((section) => ({ ...section, items: routes.filter((route) => route.section === section.key).map((route, index) => ({ route, index })).sort((a, b) => rank(a.route) - rank(b.route) || a.index - b.index).map((x) => x.route) }))
    .filter((section) => section.items.length);
}

// a route can list several capabilities (anyOf), any one of which opens it: the Compliance page also opens for
// someone who can only see the COSHH register
function routeAllowed(route, capabilities) {
  if (Array.isArray(route.anyOf) && route.anyOf.length) return route.anyOf.some((c) => hasCapability(capabilities, c));
  return !route.capability || hasCapability(capabilities, route.capability);
}

export function getVisibleRouteManifest({ isAdmin = false, capabilities = [], developer = false, dynamic = [] } = {}) {
  return ROUTE_MANIFEST.filter((route) => {
    if (route.alias || route.supportRoute || route.hiddenFromSidebar) return false;
    if (route.dynamicKey && !dynamic.includes(route.dynamicKey)) return false;
    if (route.feature && !featureOn(route.feature)) return false;
    if (route.adminOnly && !isAdmin) return false;
    if (route.developerOnly && !developer) return false;
    return routeAllowed(route, capabilities);
  });
}

export function getRouteAuditRows({ isAdmin = false, capabilities = [], developer = false } = {}) {
  return ROUTE_MANIFEST.map((route) => ({
    ...route,
    accessible:
      (!route.feature || featureOn(route.feature)) &&
      (!route.adminOnly || isAdmin) &&
      (!route.developerOnly || developer) &&
      routeAllowed(route, capabilities),
  }));
}
