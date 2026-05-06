/**
 * SecurityAlerts - 정보보호 알림 (W9-3)
 *
 * SSK PageAlerts(388줄)를 itops 스타일로 이관.
 *
 * 기능:
 * - 탭 4개 (전체/미읽음/긴급/반복)
 * - 검색은 단순 (필터링은 탭으로)
 * - 정렬 (시각/심각도)
 * - 페이지네이션
 * - 단건/일괄 읽음 처리
 * - 알림 유형별 아이콘
 * - "방금 전 / X분 전 / X시간 전 / X일 전" 표시
 * - 알림 → 관련 화면 이동 (반복 취약점 → /security/findings?repeat=1)
 *
 * 알림 유형:
 * - repeat_vuln: 반복 취약점
 * - critical_vuln: 긴급 취약점
 * - high_vuln: 고위험 취약점
 * - ssl_expiry: SSL 인증서 만료
 * - cve_match: CVE 매칭
 * - scan_fail: 점검 실패
 * - kev_new: CISA KEV (Known Exploited Vulnerabilities)
 */
import { useState, useEffect, useMemo, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import {
  RefreshCw, Bell, BellOff, AlertOctagon, AlertCircle, AlertTriangle, Info,
  RotateCw, Lock, Shield, XCircle, Flag, CheckCircle2, X,
  ChevronLeft, ChevronRight, ArrowUp, ArrowDown,
} from "lucide-react";

const API_BASE = (() => {
  const h = window.location.hostname;
  return (h === "localhost" || h === "127.0.0.1") ? "http://localhost:8000" : `http://${h}:8000`;
})();

// 심각도 매핑
const SEV: Record<string, { color: string; cls: string; icon: any; label: string }> = {
  critical: { color: "rgb(220 38 38)", cls: "sev-crit", icon: AlertOctagon,  label: "긴급" },
  high:     { color: "rgb(234 88 12)", cls: "sev-high", icon: AlertCircle,   label: "고위험" },
  medium:   { color: "rgb(202 138 4)", cls: "sev-med",  icon: AlertTriangle, label: "중위험" },
  low:      { color: "rgb(22 163 74)", cls: "sev-low",  icon: Info,          label: "저위험" },
  info:     { color: "rgb(37 99 235)", cls: "sev-info", icon: Info,          label: "정보" },
};

// 알림 유형
const ALERT_TYPE: Record<string, { label: string; icon: any; color: string }> = {
  repeat_vuln:   { label: "반복 취약점",     icon: RotateCw,    color: "rgb(168 85 247)" },
  critical_vuln: { label: "긴급 취약점",     icon: AlertOctagon, color: "rgb(220 38 38)" },
  high_vuln:     { label: "고위험 취약점",   icon: AlertCircle, color: "rgb(234 88 12)" },
  ssl_expiry:    { label: "SSL 만료",        icon: Lock,        color: "rgb(59 130 246)" },
  cve_match:     { label: "CVE 매칭",        icon: Shield,      color: "rgb(202 138 4)" },
  scan_fail:     { label: "점검 실패",       icon: XCircle,     color: "rgb(115 115 115)" },
  kev_new:       { label: "CISA KEV",        icon: Flag,        color: "rgb(220 38 38)" },
};

interface Alert {
  id: number | string;
  alert_type?: string;
  severity?: string;
  title?: string;
  message?: string;
  asset_id?: string | number;
  asset_name?: string;
  asset_ip?: string;
  vuln_id?: string;
  finding_id?: number | string;
  is_read?: boolean;
  created_at?: string;
  read_at?: string | null;
  meta?: any;
}

type Tab = "all" | "unread" | "critical" | "repeat";

export default function SecurityAlerts() {
  const navigate = useNavigate();

  // SSK 게이트 체크
  useEffect(() => {
    try {
      const u = JSON.parse(localStorage.getItem("ssk_current_user") || "null");
      if (!u?.name) navigate("/security", { replace: true });
    } catch { navigate("/security", { replace: true }); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<Tab>("unread");
  const [sort, setSort] = useState({ key: "created_at", asc: false });
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [selected, setSelected] = useState<Set<string | number>>(new Set());

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`${API_BASE}/api/alerts`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      setAlerts(Array.isArray(data) ? data : []);
      setError("");
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  // 자동 새로고침 (60초)
  useEffect(() => {
    const id = setInterval(load, 60000);
    return () => clearInterval(id);
  }, [load]);

  // 카운트
  const counts = useMemo(() => ({
    all: alerts.length,
    unread: alerts.filter(a => !a.is_read).length,
    critical: alerts.filter(a => a.severity === "critical").length,
    repeat: alerts.filter(a => a.alert_type === "repeat_vuln").length,
  }), [alerts]);

  // 필터링 + 정렬
  const filtered = useMemo(() => {
    return alerts.filter(a => {
      if (tab === "unread") return !a.is_read;
      if (tab === "critical") return a.severity === "critical";
      if (tab === "repeat") return a.alert_type === "repeat_vuln";
      return true;
    }).sort((a, b) => {
      const v1: any = (a as any)[sort.key] ?? "";
      const v2: any = (b as any)[sort.key] ?? "";
      const r = String(v1).localeCompare(String(v2));
      return sort.asc ? r : -r;
    });
  }, [alerts, tab, sort]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const paged = filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  const allChecked = paged.length > 0 && paged.every(a => selected.has(a.id));
  const toggleOne = (id: string | number) => setSelected(p => {
    const n = new Set(p);
    n.has(id) ? n.delete(id) : n.add(id);
    return n;
  });
  const toggleAll = () => setSelected(p => {
    const n = new Set(p);
    if (allChecked) paged.forEach(a => n.delete(a.id));
    else paged.forEach(a => n.add(a.id));
    return n;
  });

  // 읽음 처리
  async function markRead(ids: Array<string | number>) {
    if (!ids.length) return;
    try {
      const res = await fetch(`${API_BASE}/api/alerts/read`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(ids),  // SSK 원본은 배열 자체를 body로 받음
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      await load();
      setSelected(new Set());
    } catch (e: any) {
      alert(`읽음 처리 실패: ${e.message}`);
    }
  }

  function markAllUnread() {
    const ids = alerts.filter(a => !a.is_read).map(a => a.id);
    if (ids.length === 0) return;
    if (!confirm(`미읽음 알림 ${ids.length}건을 모두 읽음 처리하시겠습니까?`)) return;
    markRead(ids);
  }

  // 알림 클릭 → 관련 화면으로
  function navigateForAlert(a: Alert) {
    if (!a.is_read) markRead([a.id]);
    if (a.alert_type === "repeat_vuln" || a.alert_type === "critical_vuln" || a.alert_type === "high_vuln" || a.alert_type === "cve_match") {
      const params = new URLSearchParams();
      if (a.asset_ip) params.set("ip", a.asset_ip);
      if (a.asset_name) params.set("asset", a.asset_name);
      navigate(`/security/findings?${params.toString()}`);
    } else if (a.alert_type === "scan_fail") {
      navigate("/security/history");
    } else if (a.alert_type === "ssl_expiry") {
      navigate("/security/findings");
    }
  }

  function timeAgo(iso?: string) {
    if (!iso) return "";
    const diff = (Date.now() - new Date(iso).getTime()) / 1000;
    if (diff < 60) return "방금 전";
    if (diff < 3600) return `${Math.floor(diff / 60)}분 전`;
    if (diff < 86400) return `${Math.floor(diff / 3600)}시간 전`;
    if (diff < 86400 * 30) return `${Math.floor(diff / 86400)}일 전`;
    return new Date(iso).toLocaleDateString("ko-KR");
  }

  return (
    <div className="space-y-3">
      {/* 헤더 */}
      <div className="flex items-baseline justify-between">
        <div className="flex items-baseline gap-2">
          <h1 className="font-display font-bold text-base">알림</h1>
          <span className="text-xs text-muted">/ 정보보호 SecurityScanKit</span>
        </div>
        <div className="flex items-center gap-1.5">
          {counts.unread > 0 && (
            <button onClick={markAllUnread} className="btn-ghost text-[10px]">
              <CheckCircle2 size={11} />
              모두 읽음 ({counts.unread})
            </button>
          )}
          <button onClick={() => navigate("/security/notify")} className="btn-ghost text-[10px]">
            <BellOff size={11} />알림 설정
          </button>
          <button onClick={load} disabled={loading} className="btn-ghost">
            <RefreshCw size={11} className={loading ? "animate-spin" : ""} />
            새로고침
          </button>
        </div>
      </div>

      {error && (
        <div className="card flex items-center gap-2 text-xs"
          style={{ borderColor: "rgb(var(--c-danger) / 0.3)", background: "rgb(var(--c-danger) / 0.05)", color: "rgb(var(--c-danger))" }}>
          <AlertOctagon size={14} />
          <span className="flex-1 font-medium">{error}</span>
          <button onClick={() => setError("")} className="hover:opacity-70 px-1">✕</button>
        </div>
      )}

      {/* 탭 */}
      <div className="flex border-b border-border">
        <TabBtn label="전체" count={counts.all} active={tab === "all"} onClick={() => { setTab("all"); setPage(1); }} />
        <TabBtn label="미읽음" count={counts.unread} active={tab === "unread"} onClick={() => { setTab("unread"); setPage(1); }} highlight />
        <TabBtn label="긴급" count={counts.critical} active={tab === "critical"} onClick={() => { setTab("critical"); setPage(1); }} cls="sev-crit" />
        <TabBtn label="반복" count={counts.repeat} active={tab === "repeat"} onClick={() => { setTab("repeat"); setPage(1); }} cls="sev-med" />

        <div className="ml-auto flex items-center gap-2 px-2">
          <select value={pageSize} onChange={e => { setPageSize(parseInt(e.target.value)); setPage(1); }}
            className="input text-[11px]" style={{ width: 70 }}>
            <option value="10">10개</option>
            <option value="20">20개</option>
            <option value="50">50개</option>
          </select>
        </div>
      </div>

      {/* 일괄 액션 바 */}
      {selected.size > 0 && (
        <div className="card py-2 flex items-center gap-2 text-[11px]"
          style={{ borderColor: "rgb(var(--c-brand) / 0.3)", background: "rgb(var(--c-brand) / 0.05)" }}>
          <span>선택 <strong className="text-brand">{selected.size}</strong>건</span>
          <div className="flex-1" />
          <button onClick={() => setSelected(new Set())} className="btn-ghost text-[10px]">
            <X size={10} />해제
          </button>
          <button onClick={() => markRead(Array.from(selected))} className="btn-primary text-[10px]">
            <CheckCircle2 size={10} />읽음 처리
          </button>
        </div>
      )}

      {/* 알림 리스트 */}
      <div className="card p-0 overflow-hidden">
        {loading ? (
          <div className="text-center py-10 text-muted text-xs">불러오는 중...</div>
        ) : filtered.length === 0 ? (
          <div className="text-center py-10">
            <Bell size={28} className="mx-auto text-muted mb-2" />
            <div className="text-xs text-muted">
              {tab === "unread" ? "읽지 않은 알림이 없습니다." :
               tab === "critical" ? "긴급 알림이 없습니다." :
               tab === "repeat" ? "반복 취약점 알림이 없습니다." :
               "알림이 없습니다."}
            </div>
          </div>
        ) : (
          <table className="data-table">
            <thead>
              <tr>
                <th className="w-8">
                  <input type="checkbox" checked={allChecked} onChange={toggleAll} />
                </th>
                <th className="w-10"></th>
                <th>알림</th>
                <th>자산</th>
                <SortableTh sort={sort} sortKey="severity" onSort={k => setSort(p => ({ key: k, asc: p.key === k ? !p.asc : true }))}>심각도</SortableTh>
                <SortableTh sort={sort} sortKey="created_at" onSort={k => setSort(p => ({ key: k, asc: p.key === k ? !p.asc : true }))}>시각</SortableTh>
                <th className="w-20"></th>
              </tr>
            </thead>
            <tbody>
              {paged.map(a => {
                const t = ALERT_TYPE[a.alert_type || "info"] || ALERT_TYPE.high_vuln;
                const TIcon = t.icon;
                const sev = SEV[a.severity || "info"];
                const SevIcon = sev?.icon || Info;
                return (
                  <tr key={a.id}
                    className={`cursor-pointer hover:bg-surface2/50 ${!a.is_read ? "font-semibold" : ""} ${selected.has(a.id) ? "bg-brand/5" : ""}`}
                    onClick={() => navigateForAlert(a)}>
                    <td onClick={e => e.stopPropagation()}>
                      <input type="checkbox" checked={selected.has(a.id)} onChange={() => toggleOne(a.id)} />
                    </td>
                    <td>
                      <div className="w-7 h-7 rounded flex items-center justify-center"
                        style={{ background: `${t.color}1a`, color: t.color }}>
                        <TIcon size={13} />
                      </div>
                    </td>
                    <td>
                      <div className="flex items-center gap-1.5">
                        {!a.is_read && <span className="w-1.5 h-1.5 rounded-full bg-brand flex-shrink-0" />}
                        <span className="badge text-[9px]"
                          style={{ background: `${t.color}1a`, color: t.color, border: `1px solid ${t.color}33` }}>
                          {t.label}
                        </span>
                        <span className="truncate" style={{ maxWidth: 320 }}>{a.title || a.message || "-"}</span>
                      </div>
                      {a.message && a.title && (
                        <div className="text-[10px] text-muted truncate" style={{ maxWidth: 380 }}>
                          {a.message}
                        </div>
                      )}
                    </td>
                    <td className="text-[11px]">
                      <div className="font-medium truncate" style={{ maxWidth: 140 }}>{a.asset_name || "-"}</div>
                      <div className="text-[10px] text-muted mono">{a.asset_ip || "-"}</div>
                    </td>
                    <td>
                      <span className={`inline-flex items-center gap-1 ${sev?.cls || ""} font-semibold`}>
                        <SevIcon size={10} />
                        {sev?.label || a.severity}
                      </span>
                    </td>
                    <td className="text-[10px] text-muted whitespace-nowrap">
                      {timeAgo(a.created_at)}
                    </td>
                    <td onClick={e => e.stopPropagation()}>
                      {!a.is_read && (
                        <button onClick={() => markRead([a.id])} className="btn-ghost text-[10px]">
                          <CheckCircle2 size={10} />읽음
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* 페이지네이션 */}
      {filtered.length > pageSize && (
        <div className="flex items-center justify-between text-[11px]">
          <div className="text-muted">
            <strong className="text-text">{filtered.length}</strong>건 중
            {" "}{(currentPage - 1) * pageSize + 1}-{Math.min(currentPage * pageSize, filtered.length)}건 표시
          </div>
          <div className="flex items-center gap-1">
            <button onClick={() => setPage(p => Math.max(1, p - 1))} disabled={currentPage === 1}
              className="btn-ghost">
              <ChevronLeft size={11} />
            </button>
            <span className="px-2">{currentPage} / {totalPages}</span>
            <button onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={currentPage === totalPages}
              className="btn-ghost">
              <ChevronRight size={11} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// ============================================================
// 탭 버튼
// ============================================================
function TabBtn({ label, count, active, onClick, highlight, cls }: {
  label: string; count: number; active: boolean; onClick: () => void; highlight?: boolean; cls?: string;
}) {
  return (
    <button onClick={onClick} type="button"
      className={`px-3 py-1.5 text-xs font-medium border-b-2 -mb-px transition-colors flex items-center gap-1.5 ${
        active ? "border-brand text-brand" : "border-transparent text-muted hover:text-text"
      }`}>
      <span>{label}</span>
      {count > 0 && (
        <span className={`text-[10px] px-1 rounded-sm tabular-nums ${
          active ? "bg-brand/15 text-brand" :
          highlight ? "bg-brand text-white" :
          cls ? `${cls} bg-surface2` :
          "bg-surface2 text-muted"
        }`}>
          {count}
        </span>
      )}
    </button>
  );
}

// 정렬 가능 헤더
function SortableTh({ sort, sortKey, onSort, children }: {
  sort: { key: string; asc: boolean };
  sortKey: string;
  onSort: (key: string) => void;
  children: React.ReactNode;
}) {
  const active = sort.key === sortKey;
  return (
    <th onClick={() => onSort(sortKey)} className="cursor-pointer hover:text-brand transition-colors">
      <span className="inline-flex items-center gap-1">
        {children}
        {active && (sort.asc ? <ArrowUp size={9} /> : <ArrowDown size={9} />)}
      </span>
    </th>
  );
}
