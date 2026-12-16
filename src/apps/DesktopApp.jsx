import StatementPage from "@/modules/governance/components/StatementPage";
import { Navigate, Route, Routes, useParams } from "react-router-dom";
import { featureOn } from "@/config/featureFlags";

import Layout from "@/layout/Layout";
import Dashboard from "@/pages/Dashboard";
import Inventory from "@/pages/Inventory";
import Alerts from "@/pages/Alerts";
import TemperatureLog from "@/pages/TemperatureLog";
import AdminDashboard from "@/pages/AdminDashboard";
import Reports from "@/pages/Reports";
import InspectionPack from "@/pages/InspectionPack";
import StockTake from "@/pages/StockTake";
import Training from "@/pages/Training";
import WasteNotes from "@/pages/WasteNotes";
import Timesheets from "@/pages/Timesheets";
import Mileage from "@/pages/Mileage";
import QualityOpportunities from "@/pages/QualityOpportunities";
import MyTimesheet from "@/pages/MyTimesheet";
import ITEquipment from "@/pages/ITEquipment";
import ReceptionRota from "@/pages/ReceptionRota";
import SarsToChase from "@/pages/SarsToChase";
import MyRota from "@/components/rota/MyRota";
import AddDocument from "@/pages/AddDocument";
import BookInDelivery from "@/pages/BookInDelivery";
import MyLaptop from "@/pages/MyLaptop";
import AnnualLeave from "@/pages/AnnualLeave";
import MyTrainingPage from "@/pages/MyTrainingPage";
import Compliance from "@/pages/Compliance";
import Notifications from "@/pages/Notifications";
import ReorderCentre from "@/pages/ReorderCentre";
import SupplierDirectory from "@/pages/SupplierDirectory";
import Purchasing from "@/pages/Purchasing";
import PracticeAdministration from "@/pages/PracticeAdministration";
import GovernanceSARs from "@/pages/GovernanceSARs";
import GovernanceSignificantEvents from "@/pages/GovernanceSignificantEvents";
import Assurance from "@/pages/Assurance";
import GovernanceConcerns from "@/pages/GovernanceConcerns";
import Connect from "@/pages/Connect";
import ThemeLab from "@/pages/ThemeLab";
import DemoMode from "@/pages/DemoMode";
import SecurityCentre from "@/pages/SecurityCentre";
import Facilities from "@/pages/Facilities";
import Spaces from "@/pages/Spaces";
import SenseNfcOpen from "@/pages/SenseNfcOpen";
import Help from "@/pages/Help";
import DeveloperCentre from "@/pages/DeveloperCentre";
import DeveloperMobilePreview from "@/developer/DeveloperMobilePreview";
import LoadingPage from "@/pages/LoadingPage";
import ClinFlowWorkspace from "@/modules/clinflow/ClinFlowWorkspace";
import Login from "@/pages/Login";
import ForgotPassword from "@/pages/ForgotPassword";
import RequireAuth from "@/routes/RequireAuth";
import PermissionGate from "@/components/security/PermissionGate";
import FirstRunSetupGate from "@/setup/FirstRunSetupGate";
import DesktopSessionShell from "@/desktop/DesktopSessionShell";
import DesktopAlertsHost from "@/desktop/alerts/DesktopAlertsHost";
import DesktopAnimaHost from "@/desktop/anima/DesktopAnimaHost";
import SendToAnima from "@/pages/SendToAnima";
import MessageCardHost from "@/messaging/MessageCardHost";

// A laptop's own QR label opened on a PC: the register, with that laptop open.
function LaptopLinkRedirect() {
  const { laptopId } = useParams();
  return <Navigate to={`/it-equipment?open=${encodeURIComponent(laptopId || "")}`} replace />;
}

// A PAT appliance's own QR label opened on a PC: the PAT register with that appliance open (the retest itself is done on a phone).
function PatLinkRedirect() {
  const { assetId } = useParams();
  return <Navigate to={`/compliance?tab=pat&open=${encodeURIComponent(assetId || "")}`} replace />;
}

// A PC's own QR label opened on a PC: the register's PCs tab, with that PC open.
function ComputerLinkRedirect() {
  const { pcId } = useParams();
  return <Navigate to={`/it-equipment?tab=pcs&open=${encodeURIComponent(pcId || "")}`} replace />;
}

export default function DesktopApp() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/statement/:token" element={<StatementPage />} />
      <Route path="/forgot-password" element={<ForgotPassword />} />
      <Route path="/demo" element={<DemoMode />} />
      <Route path="/loading" element={<LoadingPage />} />

      {/* a fire point or water outlet's own tag, opened on a PC: the checks are done on a phone, so show the Compliance page */}
      <Route path="/sense/open/compliance/:assetId" element={<Navigate to="/compliance" replace />} />
      <Route path="/sense/open/laptop/:laptopId" element={<LaptopLinkRedirect />} />
      <Route path="/sense/open/pc/:pcId" element={<ComputerLinkRedirect />} />
      <Route path="/sense/open/pat/:assetId" element={<PatLinkRedirect />} />

      <Route
        path="/sense/open/:entityType/:entityId"
        element={
          <RequireAuth>
            <SenseNfcOpen />
          </RequireAuth>
        }
      />

      <Route path="/setup" element={<RequireAuth><FirstRunSetupGate forceOpen><div /></FirstRunSetupGate></RequireAuth>} />

      <Route path="/developer-mobile-preview" element={<RequireAuth><DeveloperMobilePreview /></RequireAuth>} />

      <Route
        path="/"
        element={
          <RequireAuth>
            <FirstRunSetupGate>
              <DesktopSessionShell>
                <Layout />
                <DesktopAlertsHost />
                <DesktopAnimaHost />
                <MessageCardHost />
              </DesktopSessionShell>
            </FirstRunSetupGate>
          </RequireAuth>
        }
      >
        <Route index element={<Navigate to="/dashboard" replace />} />
        <Route path="dashboard" element={<Dashboard />} />
        <Route path="inventory" element={<PermissionGate capability="inventory.read"><Inventory /></PermissionGate>} />
        <Route path="stocktake" element={<PermissionGate capability="stocktake.manage"><StockTake /></PermissionGate>} />
        <Route path="my-timesheet" element={<MyTimesheet />} />
        <Route path="my-rota" element={<div className="mx-auto max-w-xl space-y-4"><h1 className="text-2xl font-black text-slate-50">My rota</h1><MyRota /></div>} />
        <Route path="reception-rota" element={<PermissionGate anyOf={["rota.read", "rota.manage"]}><ReceptionRota /></PermissionGate>} />
        <Route path="assurance" element={<PermissionGate anyOf={["assurance.read", "assurance.manage", "assurance.lead"]}><Assurance /></PermissionGate>} />
        <Route path="it-equipment" element={<PermissionGate anyOf={["itAssets.read", "itAssets.manage"]}><ITEquipment /></PermissionGate>} />
        <Route path="my-laptop" element={<MyLaptop />} />
        <Route path="add-document" element={<PermissionGate capability="documents.intake"><AddDocument /></PermissionGate>} />
        <Route path="send-to-anima" element={<PermissionGate anyOf={["anima.send", "anima.deliver"]}><SendToAnima /></PermissionGate>} />
        <Route path="book-in-delivery" element={<PermissionGate capability="documents.deliveryNote"><BookInDelivery /></PermissionGate>} />
        <Route path="annual-leave" element={<AnnualLeave />} />
        <Route path="my-training" element={<MyTrainingPage />} />
        <Route path="mileage" element={<Mileage />} />
        <Route path="quality-opportunities" element={<QualityOpportunities />} />
        <Route path="timesheets" element={<PermissionGate capability="timesheets.manage"><Timesheets /></PermissionGate>} />
        <Route path="waste" element={<PermissionGate anyOf={["waste.read", "waste.manage"]}><WasteNotes /></PermissionGate>} />
        <Route path="training" element={<PermissionGate anyOf={["training.manage", "training.manageClinical", "training.view"]}><Training /></PermissionGate>} />
        <Route path="reorder-centre" element={<ReorderCentre />} />
        <Route path="purchasing" element={<Purchasing />} />
        <Route path="suppliers" element={<SupplierDirectory />} />
        <Route path="practice-admin" element={<PermissionGate capability="practiceAdmin.read"><PracticeAdministration /></PermissionGate>} />
        <Route path="governance/concerns" element={<PermissionGate anyOf={["governance.read", "governance.concernsInvolved"]}><GovernanceConcerns /></PermissionGate>} />
        <Route path="governance/sars" element={<GovernanceSARs />} />
        <Route path="sars-to-chase" element={<SarsToChase />} />
        <Route path="governance/significant-events" element={<PermissionGate anyOf={["governance.reportEvents", "governance.seTeam", "governance.partnerAccess"]}><GovernanceSignificantEvents /></PermissionGate>} />
        <Route path="alerts" element={<Alerts />} />
        <Route path="connect" element={<PermissionGate capability="connect.view"><Connect /></PermissionGate>} />
        <Route path="theme-lab" element={<ThemeLab />} />
        <Route path="security-centre" element={<SecurityCentre />} />
        <Route path="facilities" element={<PermissionGate capability="operations.read"><Facilities /></PermissionGate>} />
        <Route path="spaces" element={<PermissionGate capability="operations.read"><Spaces /></PermissionGate>} />
        <Route path="temperature" element={<PermissionGate capability="temperature.read"><TemperatureLog /></PermissionGate>} />
        <Route path="compliance" element={<PermissionGate anyOf={["compliance.read", "coshh.read"]}><Compliance /></PermissionGate>} />
        <Route path="admin/*" element={<PermissionGate capability="admin.access"><AdminDashboard /></PermissionGate>} />
        <Route path="reports" element={<PermissionGate capability="reports.read"><Reports /></PermissionGate>} />
        <Route path="inspection" element={<PermissionGate capability="reports.inspection"><InspectionPack /></PermissionGate>} />
        <Route path="clinflow" element={featureOn("clinflow") ? <PermissionGate capability="clinflow.read"><ClinFlowWorkspace /></PermissionGate> : <Navigate to="/dashboard" replace />} />
        <Route path="help" element={<Help />} />
        <Route path="developer-centre" element={<DeveloperCentre />} />
        <Route path="notifications" element={<Notifications />} />
      </Route>

      <Route path="*" element={<Navigate to="/login" replace />} />
    </Routes>
  );
}
