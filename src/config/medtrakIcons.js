import {
  Activity,
  AlertTriangle,
  BarChart3,
  Bell,
  Boxes,
  Building2,
  Camera,
  CalendarDays,
  Car,
  Code2,
  CheckCircle2,
  ClipboardCheck,
  ClipboardList,
  Clock,
  FileText,
  FileHeart,
  FileSearch,
  ListChecks,
  Laptop,
  FilePlus2,
  ScanText,
  FileCheck2,
  CalendarClock,
  PackageCheck,
  MonitorSmartphone,
  GraduationCap,
  Gauge,
  RadioTower,
  Wifi,
  HelpCircle,
  Home,
  LayoutDashboard,
  LifeBuoy,
  LogIn,
  LogOut,
  MapPin,
  Package,
  Palette,
  Plus,
  Settings,
  ShieldCheck,
  ShoppingCart,
  Sparkles,
  Thermometer,
  User,
  Trash2,
  UserPlus,
  Users,
  QrCode,
  SmartphoneNfc,
  Flame,
  Droplets,
  Radar,
  Truck,
} from "lucide-react";

/**
 * Central Primovex icon library.
 *
 * Rule: navigation and shared components should use getIcon("name") rather than
 * rendering Icons.name directly. That prevents a missing icon key from crashing
 * the whole app and gives us a safe fallback while developing new modules.
 */
export const Icons = {
  activity: Activity,
  admin: FileText,
  alerts: AlertTriangle,
  barcodeScan: Camera,
  compliance: ClipboardCheck,
  clinflow: FileHeart,
  dashboard: LayoutDashboard,
  departments: Users,
  help: LifeBuoy,
  helpCircle: HelpCircle,
  home: Home,
  inventory: Boxes,
  stocktake: ListChecks,
  training: GraduationCap,
  waste: Trash2,
  timesheets: Clock,
  mileage: Car,
  laptop: Laptop,
  documents: FilePlus2,
  anima: ScanText,
  assurance: FileCheck2,
  rota: CalendarClock,
  bookIn: PackageCheck,
  itEquipment: MonitorSmartphone,
  myTimesheet: ClipboardCheck,
  annualLeave: CalendarDays,
  inspection: FileSearch,
  login: LogIn,
  logout: LogOut,
  notifications: Bell,
  package: Package,
  practice: Building2,
  facilities: Building2,
  practiceAdmin: Building2,
  developer: Code2,
  theme: Palette,
  settings: Settings,
  purchasing: ShoppingCart,
  pulse: Sparkles,
  reports: BarChart3,
  reorder: ClipboardList,
  roles: ShieldCheck,
  security: ShieldCheck,
  setupComplete: CheckCircle2,
  check: CheckCircle2,
  sites: MapPin,
  stock: Package,
  suppliers: Truck,
  temperature: Thermometer,
  trash: Trash2,
  user: User,
  userPlus: UserPlus,
  add: Plus,
  governance: ShieldCheck,
  sar: FileText,
  gauge: Gauge,
  connect: RadioTower,
  wifi: Wifi,
  qrCode: QrCode,
  nfc: SmartphoneNfc,
  fire: Flame,
  water: Droplets,
  sense: Radar,
};

export const iconGroups = {
  navigation: ["dashboard", "inventory", "reorder", "purchasing", "suppliers", "sar", "practiceAdmin", "alerts", "connect", "temperature", "compliance", "reports", "settings", "help"],
  inventory: ["inventory", "stock", "package", "barcodeScan", "reorder"],
  governance: ["governance", "sar", "compliance", "check", "security"],
  connect: ["connect", "wifi", "temperature", "activity", "alerts"],
  mobile: ["home", "stock", "barcodeScan", "connect", "qrCode", "nfc", "user", "login", "logout"],
  actions: ["add", "check", "trash", "notifications", "settings", "qrCode", "nfc"],
  people: ["user", "userPlus", "departments", "roles"],
  insight: ["pulse", "gauge", "reports", "activity"],
};

export function getIcon(name, fallback = "helpCircle") {
  const Icon = Icons?.[name];

  if (Icon) return Icon;

  if (import.meta?.env?.DEV) {
    console.warn(`[MedTrak Icons] Missing icon key: ${name}. Falling back to ${fallback}.`);
  }

  return Icons[fallback] || HelpCircle;
}

export function resolveIcon(iconOrName, fallback = "helpCircle") {
  if (typeof iconOrName === "function") return iconOrName;
  if (typeof iconOrName === "string") return getIcon(iconOrName, fallback);
  return getIcon(fallback);
}

export default Icons;
