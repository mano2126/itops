/**
 * SskDashboard - 보안 대시보드 (itops 스타일)
 *
 * SSK /api/dashboard 응답 구조:
 *   { stats, top_assets, recent_alerts, repeat_findings }
 *
 * itops 디자인 언어:
 *   - 좌측 brand border 3px
 *   - 11~12px 컴팩트 글자
 *   - 사각 배지
 */
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  RefreshCw, Server, AlertOctagon, AlertCircle, AlertTriangle,
  TrendingUp, ShieldCheck, Activity, Bell,
} from "lucide-react";

const API_BASE = (() => {
  const h = window.location.hostname;
  return (h === "localhost" || h === "127.0.0.1") ? "http://localhost:8000" : `http://${h}:8000`;
})();

interface DashboardData {
  stats?: {
    total_assets?: number;
    critical?: number;
    high?: number;
    medium?: number;
    low?: number;
    repeat?: number;
    new_this_week?: number;
    compliance_score?: number;
    avg_risk_score?: number;
    risk_distribution?: { critical?: number; high?: number; medium?: number; low?: number };
  };
  top_assets?: Array<{
    id: string;
    name: string;
    ip?: string;
    risk_score?: number;
    critical?: number;
    high?: number;
    last_scan?: string;
  }>;
  recent_alerts?: Array<{
    id: number | string;
    severity?: string;
    asset_name?: string;
    title?: string;
    created_at?: string;
  }>;
  repeat_findings?: Array<{
    id: number | string;
    title?: string;
    asset_name?: string;
    repeat_count?: number;
    severity?: string;
  }>;
}

interface Props {
  onNav?: (page: string) => void;  // optional (legacy)
}

export default function SecurityDashboard({ onNav: _legacyOnNav }: Props = {}) {
  const navigate = useNavigate();

  // ssk 사용자 없으면 게이트로
  useEffect(() => {
    try {
      const sskUser = JSON.parse(localStorage.getItem("ssk_current_user") || "null");
      if (!sskUser?.name) navigate("/security", { replace: true });
    } catch { navigate("/security", { replace: true }); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 페이지 이동 헬퍼 (이전 onNav 인터페이스와 호환)
  const onNav = (page: string) => {
    const map: Record<string, string> = {
      dashboard: "/security/dashboard",
      scan: "/security/scan",
      findings: "/security/findings",
      library: "/security/library",
      alerts: "/security/alerts",
      notify: "/security/notify",
      settings: "/security/settings",
    };
    const target = map[page];
    if (target) navigate(target);
    else if (_legacyOnNav) _legacyOnNav(page);
  };

  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  async function load() {
    setLoading(true);
    try {
      const res = await fetch(`${API_BASE}/api/dashboard`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const d = await res.json();
      setData(d);
      setError("");
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { load(); }, []);

  const s = data?.stats || {};
  const assets = data?.top_assets || [];
  const alerts = data?.recent_alerts || [];
  const repeats = data?.repeat_findings || [];

  return (
    <div className="space-y-3">
      {/* 새로고침 바 */}
      <div className="flex items-center justify-between">
        <div className="text-[11px] text-muted">
          마지막 점검 데이터 기반
        </div>
        <button onClick={load} disabled={loading} className="btn-ghost">
          <RefreshCw size={11} className={loading ? "animate-spin" : ""} />
          새로고침
        </button>
      </div>

      {error && (
        <div className="sec-card flex items-center gap-2 text-xs"
          style={{ borderColor: "rgb(var(--c-danger) / 0.3)", background: "rgb(var(--c-danger) / 0.05)", color: "rgb(var(--c-danger))" }}>
          <AlertOctagon size={14} />
          <span className="flex-1 font-medium">대시보드 로드 실패: {error}</span>
        </div>
      )}

      {/* KPI 6-카드 */}
      <div className="grid grid-cols-2 lg:grid-cols-3 gap-2">
        <KpiCard
          icon={Server}
          label="전체 자산"
          value={s.total_assets ?? 0}
          sub={`위험 ${s.risk_distribution?.critical || 0}개`}
          onClick={() => onNav("scan")}
        />
        <KpiCard
          icon={AlertOctagon}
          label="긴급 취약점"
          value={s.critical ?? 0}
          sub="즉각 조치 필요"
          danger
          onClick={() => onNav("findings")}
        />
        <KpiCard
          icon={AlertCircle}
          label="고위험"
          value={s.high ?? 0}
          sub="빠른 조치 필요"
          warn
          onClick={() => onNav("findings")}
        />
        <KpiCard
          icon={TrendingUp}
          label="반복 취약점"
          value={s.repeat ?? 0}
          sub="연속 미조치"
          onClick={() => onNav("findings")}
        />
        <KpiCard
          icon={Activity}
          label="신규 (7일)"
          value={s.new_this_week ?? 0}
          sub="이번 주 신규 발견"
          onClick={() => onNav("findings")}
        />
        <KpiCard
          icon={ShieldCheck}
          label="컴플라이언스"
          value={`${s.compliance_score ?? 0}%`}
          sub="규정 준수율"
          ok
        />
      </div>

      {/* 자산 위험 현황 */}
      <div className="sec-card">
        <div className="flex items-center justify-between mb-2 pb-1.5 border-b border-border">
          <div className="text-xs font-semibold flex items-center gap-1.5">
            <Server size={12} className="text-brand" />
            자산 위험 현황 (TOP)
          </div>
          <button onClick={() => onNav("scan")} className="text-[10px] text-brand hover:underline">
            전체 보기 →
          </button>
        </div>
        {assets.length === 0 ? (
          <div className="text-center py-6 text-muted text-xs">
            등록된 자산이 없습니다.
            <div className="mt-2">
              <button onClick={() => onNav("scan")} className="btn-primary">
                자산 점검 시작
              </button>
            </div>
          </div>
        ) : (
          <table className="data-table">
            <thead>
              <tr>
                <th>자산명</th>
                <th>IP</th>
                <th className="text-right">위험점수</th>
                <th className="text-right">Critical</th>
                <th className="text-right">High</th>
                <th>최근 점검</th>
              </tr>
            </thead>
            <tbody>
              {assets.slice(0, 10).map(a => (
                <tr key={a.id}>
                  <td className="font-medium">{a.name}</td>
                  <td className="mono">{a.ip || "-"}</td>
                  <td className="text-right mono tabular-nums">
                    <RiskBadge score={a.risk_score || 0} />
                  </td>
                  <td className="text-right mono tabular-nums sev-crit font-semibold">
                    {(a.critical || 0) > 0 ? a.critical : "-"}
                  </td>
                  <td className="text-right mono tabular-nums sev-high font-semibold">
                    {(a.high || 0) > 0 ? a.high : "-"}
                  </td>
                  <td className="text-[10px] text-muted">
                    {a.last_scan ? new Date(a.last_scan).toLocaleDateString("ko-KR") : "미점검"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* 2단 그리드: 최근 알림 / 반복 취약점 */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-2">
        <div className="sec-card">
          <div className="flex items-center justify-between mb-2 pb-1.5 border-b border-border">
            <div className="text-xs font-semibold flex items-center gap-1.5">
              <Bell size={12} className="text-brand" />
              최근 알림
            </div>
            <button onClick={() => onNav("alerts")} className="text-[10px] text-brand hover:underline">
              전체 →
            </button>
          </div>
          {alerts.length === 0 ? (
            <div className="text-center py-4 text-muted text-xs">알림이 없습니다.</div>
          ) : (
            <div className="space-y-1">
              {alerts.slice(0, 5).map(a => (
                <div key={a.id} className="flex items-center gap-2 text-[11px] py-1.5 border-b border-border/50 last:border-0">
                  <SeverityDot sev={a.severity} />
                  <div className="flex-1 min-w-0">
                    <div className="font-medium truncate">{a.title || a.asset_name}</div>
                    <div className="text-[10px] text-muted">
                      {a.asset_name} · {a.created_at ? new Date(a.created_at).toLocaleString("ko-KR") : ""}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="sec-card">
          <div className="flex items-center justify-between mb-2 pb-1.5 border-b border-border">
            <div className="text-xs font-semibold flex items-center gap-1.5">
              <AlertTriangle size={12} className="text-warn" />
              반복 취약점
            </div>
            <button onClick={() => onNav("findings")} className="text-[10px] text-brand hover:underline">
              전체 →
            </button>
          </div>
          {repeats.length === 0 ? (
            <div className="text-center py-4 text-muted text-xs">반복 취약점이 없습니다.</div>
          ) : (
            <div className="space-y-1">
              {repeats.slice(0, 5).map(r => (
                <div key={r.id} className="flex items-center gap-2 text-[11px] py-1.5 border-b border-border/50 last:border-0">
                  <SeverityDot sev={r.severity} />
                  <div className="flex-1 min-w-0">
                    <div className="font-medium truncate">{r.title}</div>
                    <div className="text-[10px] text-muted">{r.asset_name}</div>
                  </div>
                  <span className="badge badge-yellow text-[9px]">{r.repeat_count}회</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ============================================================
// 보조 컴포넌트
// ============================================================
function KpiCard({
  icon: Icon, label, value, sub, danger, warn, ok, onClick,
}: {
  icon: any;
  label: string;
  value: string | number;
  sub?: string;
  danger?: boolean;
  warn?: boolean;
  ok?: boolean;
  onClick?: () => void;
}) {
  const borderColor = danger
    ? "rgb(var(--c-danger))"
    : warn
      ? "rgb(var(--c-warn))"
      : ok
        ? "rgb(var(--c-success))"
        : "rgb(var(--c-brand))";
  return (
    <button
      onClick={onClick}
      className="rounded border bg-surface px-3 py-2 text-left transition-all hover:bg-surface2"
      style={{ borderLeft: `3px solid ${borderColor}` }}
    >
      <div className="flex items-center justify-between mb-0.5">
        <span className="text-[10px] uppercase tracking-wider text-muted">{label}</span>
        <Icon size={12} className="text-muted" />
      </div>
      <div className={`text-xl font-bold tabular-nums leading-tight ${
        danger ? "text-danger" : warn ? "text-warn" : ok ? "text-success" : ""
      }`}>
        {typeof value === "number" ? value.toLocaleString() : value}
      </div>
      {sub && <div className="text-[10px] text-muted mt-0.5">{sub}</div>}
    </button>
  );
}

function RiskBadge({ score }: { score: number }) {
  const color = score >= 70 ? "rgb(var(--c-danger))"
    : score >= 50 ? "rgb(var(--c-warn))"
    : score >= 30 ? "rgb(202 138 4)"
    : "rgb(var(--c-success))";
  return (
    <span style={{ color }} className="font-semibold">
      {score}
    </span>
  );
}

function SeverityDot({ sev }: { sev?: string }) {
  const s = (sev || "").toLowerCase();
  const color =
    s.includes("crit") ? "rgb(var(--c-danger))" :
    s.includes("high") ? "rgb(var(--c-warn))" :
    s.includes("med")  ? "rgb(202 138 4)" :
    s.includes("low")  ? "rgb(var(--c-success))" :
    "rgb(var(--c-muted))";
  return (
    <div className="w-2 h-2 rounded-full flex-shrink-0" style={{ background: color }} />
  );
}
