import { Routes, Route, Navigate } from "react-router-dom";
import { useApp } from "./store";
import Login from "./pages/Login";
import MainLayout from "./layouts/MainLayout";
import Dashboard from "./pages/Dashboard";

// IT시스템기획
import OpsDashboard from "./pages/ops/OpsDashboard";
import AssetDashboard from "./pages/ops/AssetDashboard";
import AssetList from "./pages/ops/AssetList";
import RackMapView from "./pages/ops/RackMapView";  // v3.26.3_hotfix_040 - 전산실 실장도
import EOSAlert from "./pages/ops/EOSAlert";
import CircuitList from "./pages/ops/CircuitList";
import ImportExcel from "./pages/ops/ImportExcel";
import Planning from "./pages/ops/Planning";

// 정보보호 - SSK 원본 페이지 그대로 사용 (본부장님 작품 100% 보존)
import {
  SecurityGateNative,
  SecurityDashboardNative,
  SecurityScanNative,
  SecurityFindingsNative,
  SecurityAlertsNative,
  SecurityHistoryNative,
  SecurityUploadNative,
  SecurityAssetsNative,
  SecurityThreatNative,
  SecurityCVENative,
  SecurityLibraryNative,
  SecurityComplianceNative,
  SecurityReportsNative,
  SecurityNotifyNative,
  SecuritySettingsNative,
  SecurityAdminNative,
  SecurityLogsNative,
  SecurityApiClientNative,
} from "./pages/security/SecurityNative";

// IT개발
import DevHub from "./pages/dev/DevHub";
import DevDebug from "./pages/dev/DevDebug";
import DataModelDashboard from "./pages/dev/DataModelDashboard";
import DataModelList from "./pages/dev/DataModelList";
import DataModelImport from "./pages/dev/DataModelImport";
import DebugWorkspace from "./pages/dev/DebugWorkspace";
import DebugDictionary from "./pages/dev/DebugDictionary";
import AdvisorWorkspace from "./pages/dev/AdvisorWorkspace";  // v3.25.0
import QueryTuner from "./pages/dev/QueryTuner";  // v3.26.0_hotfix_023

// 관리
import AuditLog from "./pages/admin/AuditLog";
import UserManagement from "./pages/admin/UserManagement";
import SystemLogs from "./pages/admin/SystemLogs";
import SystemSettings from "./pages/admin/SystemSettings";  // v3.25.0

function RequireAuth({ children }: { children: JSX.Element }) {
  const user = useApp((s) => s.user);
  const token = localStorage.getItem("token");
  if (!user || !token) return <Navigate to="/login" replace />;
  return children;
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />

      <Route
        path="/"
        element={
          <RequireAuth>
            <MainLayout />
          </RequireAuth>
        }
      >
        <Route index element={<Navigate to="/dashboard" replace />} />
        <Route path="dashboard" element={<Dashboard />} />

        {/* ──────── IT시스템기획 ──────── */}
        <Route path="ops" element={<OpsDashboard />} />
        <Route path="ops/assets/dashboard" element={<AssetDashboard />} />
        <Route path="ops/assets" element={<AssetList />} />
        <Route path="ops/assets/rackmap" element={<RackMapView />} />  {/* v3.26.3_hotfix_040 */}
        <Route path="ops/circuits" element={<CircuitList />} />
        <Route path="ops/eos" element={<EOSAlert />} />
        <Route path="ops/import" element={<ImportExcel />} />
        <Route path="ops/planning" element={<Planning />} />

        {/* ──────── 정보보호 (SSK 원본 페이지 100% 동작) ──────── */}
        <Route path="security"            element={<SecurityGateNative />} />
        <Route path="security/dashboard"  element={<SecurityDashboardNative />} />

        {/* 자산 관리 */}
        <Route path="security/upload"     element={<SecurityUploadNative />} />
        <Route path="security/assets"     element={<SecurityAssetsNative />} />

        {/* 점검 */}
        <Route path="security/scan"       element={<SecurityScanNative />} />
        <Route path="security/findings"   element={<SecurityFindingsNative />} />
        <Route path="security/history"    element={<SecurityHistoryNative />} />

        {/* 인텔리전스 */}
        <Route path="security/threat"     element={<SecurityThreatNative />} />
        <Route path="security/cve"        element={<SecurityCVENative />} />
        <Route path="security/library"    element={<SecurityLibraryNative />} />

        {/* 리포트 */}
        <Route path="security/compliance" element={<SecurityComplianceNative />} />
        <Route path="security/reports"    element={<SecurityReportsNative />} />
        <Route path="security/notify"     element={<SecurityNotifyNative />} />

        {/* 시스템 */}
        <Route path="security/alerts"     element={<SecurityAlertsNative />} />
        <Route path="security/settings"   element={<SecuritySettingsNative />} />
        <Route path="security/admin"      element={<SecurityAdminNative />} />
        <Route path="security/logs"       element={<SecurityLogsNative />} />
        <Route path="security/apiclient"  element={<SecurityApiClientNative />} />

        {/* ──────── IT개발 ──────── */}
        <Route path="dev" element={<DevHub />} />
        <Route path="dev/debug" element={<DebugWorkspace />} />
        <Route path="dev/debug-dict" element={<DebugDictionary />} />
        <Route path="dev/data-models" element={<Navigate to="/dev/data-models/list" replace />} />
        <Route path="dev/data-models/list" element={<DataModelList />} />
        <Route path="dev/data-models/import" element={<DataModelImport />} />
        {/* v3.25.0 - AI 분석 워크스페이스 */}
        <Route path="dev/advisor/:fileId" element={<AdvisorWorkspace />} />
        {/* v3.26.0_hotfix_023 - 개발자용 Query 튜너 */}
        <Route path="dev/query-tuner" element={<QueryTuner />} />

        {/* ──────── 관리자 ──────── */}
        <Route path="admin/users" element={<UserManagement />} />
        <Route path="admin/audit" element={<AuditLog />} />
        <Route path="admin/logs" element={<SystemLogs />} />
        {/* v3.25.0 - 시스템 설정 */}
        <Route path="admin/system-settings" element={<SystemSettings />} />
      </Route>

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
