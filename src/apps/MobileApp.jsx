import StatementPage from "@/modules/governance/components/StatementPage";
import { useEffect, useState } from "react";
import { Navigate, Route, Routes, useParams } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import MobileLayout from "@/mobile/MobileLayout";
import MobileSessionShell from "@/mobile/MobileSessionShell";
import MobileGovernanceConcerns from "@/mobile/MobileGovernanceConcerns";
import MobileGovernanceSARs from "@/mobile/MobileGovernanceSARs";
import MobileSignificantEvents from "@/mobile/MobileSignificantEvents";
import SenseNfcOpen from "@/pages/SenseNfcOpen";
import FridgeCheckLanding from "@/mobile/FridgeCheckLanding";
import CoshhLanding from "@/mobile/CoshhLanding";
import ComplianceLanding from "@/mobile/ComplianceLanding";
import { MobileLaptops, LaptopLanding, MobileMyLaptop, ComputerLanding } from "@/mobile/MobileLaptops";
import PatLanding from "@/mobile/pat/PatLanding";
import MobileRota from "@/mobile/MobileRota";
import MobileSarsToChase from "@/mobile/MobileSarsToChase";
import MobileAddDocument from "@/mobile/MobileAddDocument";
import MobileSendToAnima from "@/mobile/MobileSendToAnima";
import MobileBookInDelivery from "@/mobile/MobileBookInDelivery";
import MobileBootSplash from "@/mobile/auth/MobileBootSplash";
import MobileAccountLogin from "@/mobile/auth/MobileAccountLogin";
import FirstRunSetupGate from "@/setup/FirstRunSetupGate";
import MustChangePassword from "@/auth/MustChangePassword";

const MINIMUM_SPLASH_MS = 1200;

// mobile.access is granted to every role's template except ReadOnly (a
// desktop-reporting-only role) — this is the one place that actually
// enforces it; until now it was defined but never checked anywhere.
function MobileAccessDenied() {
  const { signOut } = useAuth();
  return (
    <div className="flex min-h-[100dvh] flex-col items-center justify-center gap-4 bg-slate-950 p-6 text-center text-slate-100">
      <p className="text-lg font-semibold">Mobile access isn't enabled for this account</p>
      <p className="max-w-sm text-sm text-slate-400">Your role doesn't include mobile access. Use the Primovex desktop app, or ask an admin to grant it if this looks wrong.</p>
      <button type="button" onClick={signOut} className="rounded-full bg-slate-800 px-4 py-2 text-sm font-semibold text-slate-100 hover:bg-slate-700">Sign out</button>
    </div>
  );
}

function MobileBootController({ initialTab = "home" }) {
  const { user, loading, can, profile } = useAuth();
  const [minimumSplashComplete, setMinimumSplashComplete] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => setMinimumSplashComplete(true), MINIMUM_SPLASH_MS);
    return () => window.clearTimeout(timer);
  }, []);

  if (loading || !minimumSplashComplete) {
    return <MobileBootSplash message={loading ? "Checking your secure session" : "Preparing Primovex Mobile"} />;
  }

  if (!user) return <MobileAccountLogin />;
  if (profile?.mustChangePassword === true) return <MustChangePassword />;
  if (!can("mobile.access")) return <MobileAccessDenied />;
  return <FirstRunSetupGate><MobileLayout initialTab={initialTab} /></FirstRunSetupGate>;
}

function MobileSenseRoute() {
  const { entityType, entityId } = useParams();
  const { user, loading, can, profile } = useAuth();
  if (loading) return <MobileBootSplash message="Opening Primovex Sense" />;
  // Keep the deep-link route in place while the user signs in. Once Firebase
  // restores the session this component opens the intended room automatically.
  if (!user) return <MobileAccountLogin />;
  if (profile?.mustChangePassword === true) return <MustChangePassword />;
  if (!can("mobile.access")) return <MobileAccessDenied />;
  // a fridge's own tag or QR code goes straight to that fridge's temperature check
  if (entityType === "fridge") return <FridgeCheckLanding unitId={entityId} />;
  // a storage cupboard's QR code lists what is kept in it (COSHH)
  if (entityType === "coshh") return <CoshhLanding placeKey={entityId} />;
  // a fire point, water outlet or other checked asset's own tag or QR code goes straight to its check
  if (entityType === "compliance") return <ComplianceLanding assetId={entityId} />;
  // a laptop's own QR label: the IT team get that laptop open with its actions; anyone else sees their own laptop. Behind the session lock because it names people.
  if (entityType === "laptop") return <MobileSessionShell><LaptopLanding id={entityId} /></MobileSessionShell>;
  // a PC's own QR label: the IT team get that PC open with its check; anyone else is told it is for the IT team
  if (entityType === "pc") return <MobileSessionShell><ComputerLanding id={entityId} /></MobileSessionShell>;
  // a PAT appliance's own QR label: its details, its test history and a Retest button (like a fire point's tag, it names no one, so it is not behind the session lock)
  if (entityType === "pat") return <PatLanding id={entityId} />;
  return <SenseNfcOpen />;
}

function MobileGovernanceConcernsRoute() {
  const { user, loading, can, profile } = useAuth();
  if (loading) return <MobileBootSplash message="Opening Concerns" />;
  if (!user) return <MobileAccountLogin />;
  if (profile?.mustChangePassword === true) return <MustChangePassword />;
  if (!can("mobile.access")) return <MobileAccessDenied />;
  // Wrapped in the same session lock as the rest of the app — this carries
  // real patient governance data (EMIS numbers, complaint details), reached
  // by a normal nav action rather than a physical NFC tap, so it should not
  // bypass the PIN/biometric gate the way a tag scan is allowed to.
  return <MobileSessionShell><MobileGovernanceConcerns /></MobileSessionShell>;
}

function MobileGovernanceSARsRoute() {
  const { user, loading, can, profile } = useAuth();
  if (loading) return <MobileBootSplash message="Opening SARs" />;
  if (!user) return <MobileAccountLogin />;
  if (profile?.mustChangePassword === true) return <MustChangePassword />;
  if (!can("mobile.access")) return <MobileAccessDenied />;
  // Behind the same PIN / biometric lock as Concerns: SAR records are patient governance data.
  return <MobileSessionShell><MobileGovernanceSARs /></MobileSessionShell>;
}

function MobileSarsToChaseRoute() {
  const { user, loading, can, profile } = useAuth();
  if (loading) return <MobileBootSplash message="Opening SARs to chase" />;
  if (!user) return <MobileAccountLogin />;
  if (profile?.mustChangePassword === true) return <MustChangePassword />;
  if (!can("mobile.access")) return <MobileAccessDenied />;
  // The server decides who has anything here (the Practice Manager and line managers) and sends no patient details.
  return <MobileSessionShell><MobileSarsToChase /></MobileSessionShell>;
}

function MobileLaptopRoute({ mine = false }) {
  const { user, loading, can, profile } = useAuth();
  if (loading) return <MobileBootSplash message="Opening laptops" />;
  if (!user) return <MobileAccountLogin />;
  if (profile?.mustChangePassword === true) return <MustChangePassword />;
  if (!can("mobile.access")) return <MobileAccessDenied />;
  if (!mine && !can("itAssets.read") && !can("itAssets.manage")) return <MobileAccessDenied />;
  return <MobileSessionShell>{mine ? <MobileMyLaptop /> : <MobileLaptops />}</MobileSessionShell>;
}

function MobileRotaRoute({ coordinator = false }) {
  const { user, loading, can, profile } = useAuth();
  if (loading) return <MobileBootSplash message="Opening My rota" />;
  if (!user) return <MobileAccountLogin />;
  if (profile?.mustChangePassword === true) return <MustChangePassword />;
  if (!can("mobile.access")) return <MobileAccessDenied />;
  if (coordinator && !can("rota.read") && !can("rota.manage")) return <MobileAccessDenied />;
  // Behind the session lock, like the other pages that show colleagues' details. Who is on the rota and whether the team's access is on is checked by the database.
  return <MobileSessionShell><MobileRota coordinator={coordinator} /></MobileSessionShell>;
}

function MobileAddDocumentRoute() {
  const { user, loading, can, profile } = useAuth();
  if (loading) return <MobileBootSplash message="Opening Add a document" />;
  if (!user) return <MobileAccountLogin />;
  if (profile?.mustChangePassword === true) return <MustChangePassword />;
  if (!can("mobile.access") || !can("documents.intake")) return <MobileAccessDenied />;
  // Behind the session lock: a certificate or data sheet is being read and saved to the registers.
  return <MobileSessionShell><MobileAddDocument /></MobileSessionShell>;
}

function MobileSendToAnimaRoute() {
  const { user, loading, can, profile } = useAuth();
  if (loading) return <MobileBootSplash message="Opening Send to Anima" />;
  if (!user) return <MobileAccountLogin />;
  if (profile?.mustChangePassword === true) return <MustChangePassword />;
  if (!can("mobile.access") || !can("anima.send")) return <MobileAccessDenied />;
  // Behind the session lock: a letter is being scanned and sent.
  return <MobileSessionShell><MobileSendToAnima /></MobileSessionShell>;
}

function MobileBookInDeliveryRoute() {
  const { user, loading, can, profile } = useAuth();
  if (loading) return <MobileBootSplash message="Opening Book in a delivery" />;
  if (!user) return <MobileAccountLogin />;
  if (profile?.mustChangePassword === true) return <MustChangePassword />;
  if (!can("mobile.access") || !can("documents.deliveryNote")) return <MobileAccessDenied />;
  // Behind the session lock: the stock is being changed from what is read.
  return <MobileSessionShell><MobileBookInDelivery /></MobileSessionShell>;
}

function MobileSignificantEventsRoute() {
  const { user, loading, can, profile } = useAuth();
  if (loading) return <MobileBootSplash message="Opening Significant events" />;
  if (!user) return <MobileAccountLogin />;
  if (profile?.mustChangePassword === true) return <MustChangePassword />;
  if (!can("mobile.access")) return <MobileAccessDenied />;
  if (!can("governance.reportEvents") && !can("governance.seTeam") && !can("governance.partnerAccess")) return <MobileAccessDenied />;
  // Behind the same PIN / biometric lock: events can carry a patient's EMIS number.
  return <MobileSessionShell><MobileSignificantEvents /></MobileSessionShell>;
}

export default function MobileApp() {
  return (
    <Routes>
      <Route path="/sense/open/:entityType/:entityId" element={<MobileSenseRoute />} />
      <Route path="/statement/:token" element={<StatementPage onPhone />} />
      <Route path="/governance/concerns" element={<MobileGovernanceConcernsRoute />} />
      <Route path="/governance/sars" element={<MobileGovernanceSARsRoute />} />
      <Route path="/sars-to-chase" element={<MobileSarsToChaseRoute />} />
      <Route path="/it-equipment" element={<MobileLaptopRoute />} />
      <Route path="/my-laptop" element={<MobileLaptopRoute mine />} />
      <Route path="/my-rota" element={<MobileRotaRoute />} />
      <Route path="/reception-rota" element={<MobileRotaRoute coordinator />} />
      <Route path="/add-document" element={<MobileAddDocumentRoute />} />
      <Route path="/send-to-anima" element={<MobileSendToAnimaRoute />} />
      <Route path="/book-in-delivery" element={<MobileBookInDeliveryRoute />} />
      <Route path="/governance/significant-events" element={<MobileSignificantEventsRoute />} />
      <Route path="/spaces" element={<MobileBootController initialTab="sense" />} />
      <Route path="/temperature" element={<MobileBootController initialTab="temperature" />} />
      <Route path="/dashboard" element={<MobileBootController initialTab="home" />} />
      <Route path="*" element={<MobileBootController />} />
    </Routes>
  );
}
