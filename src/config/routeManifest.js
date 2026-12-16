import { hasCapability } from "@/core/identity/capabilities";
import { featureOn } from "@/config/featureFlags";

export const ROUTE_MANIFEST = [
  { path: "/dashboard", label: "Dashboard", section: "core", iconKey: "dashboard", capability: "dashboard.read" },
  { path: "/spaces", label: "Spaces & Sense", section: "core", iconKey: "sense" },
  { path: "/spaces", label: "Sense", section: "core", iconKey: "sense", alias: true },
  { path: "/inventory", label: "Inventory", section: "core", iconKey: "inventory", capability: "inventory.read", children: ["Stock", "Emergency Drugs", "Anaphylaxis Boxes"] },
  { path: "/stocktake", label: "Stock take", section: "core", iconKey: "stocktake", capability: "stocktake.manage" },
  { path: "/alerts", label: "Alerts", section: "core", iconKey: "alerts", capability: "operations.read" },
  { path: "/governance/concerns", label: "Concerns", section: "core", iconKey: "governance", capability: "governance.manageConcerns", anyOf: ["governance.manageConcerns", "governance.concernsInvolved"] },
  { path: "/governance/sars", label: "SARs", section: "core", iconKey: "sar", capability: "governance.manageSars" },
  // Anyone can report a significant event, so there is no permission to see this one.
  { path: "/governance/significant-events", label: "Significant events", section: "core", iconKey: "governance", capability: "governance.reportEvents", anyOf: ["governance.reportEvents", "governance.seTeam", "governance.partnerAccess"] },

  { path: "/reorder-centre", label: "Reorder Centre", section: "operations", iconKey: "reorder", capability: "purchasing.read", children: ["Pending", "Approved", "Ordered", "Rejected"] },
  { path: "/purchasing", label: "Purchasing", section: "operations", iconKey: "purchasing", capability: "purchasing.read", children: ["Basket", "Purchase Orders", "Deliveries", "Supplier Performance"] },
  { path: "/suppliers", label: "Suppliers", section: "operations", iconKey: "suppliers", capability: "suppliers.read" },
  { path: "/facilities", label: "Facilities", section: "operations", iconKey: "facilities", children: ["Overview", "Spaces", "Equipment"] },
  { path: "/training", label: "Staff training", section: "operations", iconKey: "training", capability: "training.manage", anyOf: ["training.manage", "training.manageClinical", "training.view"] },
  { path: "/my-timesheet", label: "Timesheet", section: "mywork", iconKey: "myTimesheet" },
  { path: "/annual-leave", label: "Annual leave", section: "mywork", iconKey: "annualLeave" },
  { path: "/my-training", label: "My training", section: "mywork", iconKey: "training" },
  { path: "/mileage", label: "Mileage", section: "mywork", iconKey: "mileage" },
  // Only in the menu of the Practice Manager and of line managers (who have people to chase); the server decides, see useSarsToChase.
  { path: "/sars-to-chase", label: "SARs to chase", section: "mywork", iconKey: "sar", dynamicKey: "sarsToChase" },
  { path: "/quality-opportunities", label: "From ClinFlow", section: "mywork", iconKey: "governance" },
  { path: "/add-document", label: "Add a document", section: "operations", iconKey: "documents", capability: "documents.intake" },
  // Letters scanned on a phone, saved by a work PC into the folder Anima reads. Off until the practice's Send to Anima switch is on, which also takes the permissions away.
  { path: "/send-to-anima", label: "Send to Anima", section: "operations", iconKey: "documents", capability: "anima.send", anyOf: ["anima.send", "anima.deliver"] },
  // Read a supplier's delivery note and book the stock in: for whoever books deliveries in (anyone who can change stock), while Document reading is on for them.
  { path: "/book-in-delivery", label: "Book in a delivery", section: "operations", iconKey: "purchasing", capability: "documents.deliveryNote" },
  { path: "/reception-rota", label: "Reception rota", section: "operations", iconKey: "annualLeave", capability: "rota.read", anyOf: ["rota.read", "rota.manage"] },
  { path: "/assurance", label: "Audit and assurance", section: "operations", iconKey: "compliance", capability: "assurance.read", anyOf: ["assurance.read", "assurance.manage", "assurance.lead"] },
  { path: "/it-equipment", label: "IT equipment", section: "operations", iconKey: "laptop", capability: "itAssets.read", anyOf: ["itAssets.read", "itAssets.manage"] },
  // Reached from the reminder a laptop's holder is sent and from the laptop's QR label, so it is not in everyone's sidebar.
  { path: "/my-laptop", label: "My laptop", section: "mywork", iconKey: "laptop", hiddenFromSidebar: true },
  { path: "/timesheets", label: "Timesheets", section: "operations", iconKey: "timesheets", capability: "timesheets.manage" },
  { path: "/waste", label: "Clinical waste", section: "operations", iconKey: "waste", capability: "waste.read", anyOf: ["waste.read", "waste.manage"] },
  { path: "/compliance", label: "Compliance", section: "operations", iconKey: "compliance", capability: "compliance.read", anyOf: ["compliance.read", "coshh.read"], children: ["Overview", "Checks history", "Cleaning", "Maintenance", "Assets and tags", "PAT Testing", "Certificates", "COSHH"] },

  { path: "/clinflow", label: "ClinFlow", feature: "clinflow", section: "intelligence", iconKey: "clinflow", capability: "clinflow.read", children: ["Workflow", "NFWF", "QAIF", "Coding"] },
  { path: "/inspection", label: "Inspection pack", section: "intelligence", iconKey: "inspection", capability: "reports.inspection" },
  { path: "/reports", label: "Reports", section: "intelligence", iconKey: "reports", capability: "reports.read", children: ["Stock Levels", "Expiry Report", "Transactions", "Temperature", "Concerns", "SARs", "Mileage", "Timesheets"] },

  { path: "/connect", label: "Connected Practice", section: "connected", iconKey: "connect", capability: "connect.view", children: ["Providers", "Device Onboarding", "Tuya", "Connectivity"] },
  { path: "/temperature", label: "Temperature", section: "connected", iconKey: "temperature", capability: "temperature.read", children: ["Monitoring", "Temperature Log", "Incidents"] },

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
  { key: "core", label: "Core" },
  { key: "operations", label: "Operations" },
  { key: "intelligence", label: "Intelligence" },
  { key: "connected", label: "Connected Practice" },
  { key: "system", label: "System" },
];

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
