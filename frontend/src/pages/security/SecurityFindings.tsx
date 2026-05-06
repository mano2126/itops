/**
 * SecurityFindings - 정보보호 취약점 관리 (W9-2)
 *
 * SSK PageFindings(363줄)의 모든 기능을 itops 스타일로 이관:
 * - KPI 5-카드 (전체/긴급/고위험/중위험/미조치)
 * - 검색 / 심각도 필터 / 상태 필터 / 반복 필터
 * - 정렬 (CVSS / 심각도 / 자산 / 발견일)
 * - 페이지네이션
 * - 행 펼침으로 상세 보기
 * - 일괄 선택 + 일괄 처리
 * - 단건 조치 (조치자/내용 입력)
 * - 이력에서 드릴다운 (initFilter)
 *
 * itops 스타일:
 * - KPI 카드: 좌측 brand 3px border (자산관리 패턴)
 * - 컴팩트 11~12px
 * - 사각 배지
 * - 한글 컬럼/필드
 */
import { useState, useEffect, useMemo, useCallback } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  Search, X, RefreshCw, AlertOctagon, AlertCircle, AlertTriangle, Info,
  Shield, ChevronDown, ChevronRight, ChevronLeft, ArrowUp, ArrowDown,
  CheckCircle2, Clock, Filter, RotateCw, ExternalLink, FileText,
} from "lucide-react";

const API_BASE = (() => {
  const h = window.location.hostname;
  return (h === "localhost" || h === "127.0.0.1") ? "http://localhost:8000" : `http://${h}:8000`;
})();

// 심각도 매핑
const SEV_INFO: Record<string, { label: string; color: string; cls: string; icon: any; order: number }> = {
  critical: { label: "긴급",    color: "rgb(220 38 38)", cls: "sev-crit", icon: AlertOctagon,  order: 4 },
  high:     { label: "고위험",  color: "rgb(234 88 12)", cls: "sev-high", icon: AlertCircle,   order: 3 },
  medium:   { label: "중위험",  color: "rgb(202 138 4)", cls: "sev-med",  icon: AlertTriangle, order: 2 },
  low:      { label: "저위험",  color: "rgb(22 163 74)", cls: "sev-low",  icon: Info,          order: 1 },
  info:     { label: "정보",    color: "rgb(37 99 235)", cls: "sev-info", icon: Info,          order: 0 },
};

const STATUS_INFO: Record<string, { label: string; color: string }> = {
  open:     { label: "미조치", color: "rgb(var(--c-info))" },
  resolved: { label: "조치완료", color: "rgb(var(--c-success))" },
  ignored:  { label: "무시", color: "rgb(var(--c-muted))" },
  false_positive: { label: "오탐", color: "rgb(var(--c-muted))" },
};

interface Finding {
  id: string | number;
  vuln_id?: string;
  title?: string;
  description?: string;
  recommendation?: string;
  severity?: string;
  cvss_score?: number;
  status?: string;
  scan_type?: string;
  port?: number | null;
  protocol?: string;
  service?: string;
  asset_id?: string | number;
  asset_name?: string;
  asset_ip?: string;
  scan_job_id?: string | number;
  resolution_note?: string;
  resolved_at?: string | null;
  resolved_by?: string | null;
  repeat_count?: number;
  first_seen?: string;
  last_seen?: string;
  created_at?: string;
}

export default function SecurityFindings() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  // SSK 게이트 체크
  useEffect(() => {
    try {
      const u = JSON.parse(localStorage.getItem("ssk_current_user") || "null");
      if (!u?.name) navigate("/security", { replace: true });
    } catch { navigate("/security", { replace: true }); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 데이터
  const [findings, setFindings] = useState<Finding[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  // 필터
  const [search, setSearch] = useState("");
  const [sevF, setSevF] = useState<string>("");
  const [statusF, setStatusF] = useState<string>("open");  // 기본 미조치만
  const [repeatF, setRepeatF] = useState(false);

  // 정렬
  const [sort, setSort] = useState<{ key: string; asc: boolean }>({ key: "cvss_score", asc: false });

  // 페이지네이션
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);

  // 선택 / 펼침
  const [selected, setSelected] = useState<Set<string | number>>(new Set());
  const [expanded, setExpanded] = useState<string | number | null>(null);

  // 처리 중인 항목
  const [resolving, setResolving] = useState<string | number | null>(null);

  // URL params에서 드릴다운 필터 (점검이력에서 넘어온 경우)
  const drillAssetIp = searchParams.get("ip") || "";
  const drillAssetName = searchParams.get("asset") || "";

  // 데이터 로드
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`${API_BASE}/api/findings`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      setFindings(Array.isArray(data) ? data : []);
      setError("");
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  // 드릴다운 필터 적용 (한 번만)
  useEffect(() => {
    if (drillAssetIp) {
      setSearch(drillAssetIp);
      setStatusF("");  // 모든 상태 보기
      setSevF("");
    }
  }, [drillAssetIp]);

  // 필터링 + 정렬
  const filtered = useMemo(() => {
    return findings.filter(f => {
      if (search) {
        const q = search.toLowerCase();
        const hit = (f.title || "").toLowerCase().includes(q)
          || (f.asset_ip || "").includes(search)
          || (f.vuln_id || "").toLowerCase().includes(q)
          || (f.asset_name || "").toLowerCase().includes(q);
        if (!hit) return false;
      }
      if (sevF && f.severity !== sevF) return false;
      if (statusF && f.status !== statusF) return false;
      if (repeatF && (f.repeat_count || 0) === 0) return false;
      return true;
    }).sort((a, b) => {
      let v1: any = (a as any)[sort.key], v2: any = (b as any)[sort.key];
      if (sort.key === "severity") {
        v1 = SEV_INFO[v1 || ""]?.order ?? 0;
        v2 = SEV_INFO[v2 || ""]?.order ?? 0;
      }
      const r = typeof v1 === "number"
        ? v1 - v2
        : String(v1 ?? "").localeCompare(String(v2 ?? ""));
      return sort.asc ? r : -r;
    });
  }, [findings, search, sevF, statusF, repeatF, sort]);

  // KPI 카운트
  const counts = useMemo(() => ({
    all: findings.length,
    critical: findings.filter(f => f.severity === "critical").length,
    high: findings.filter(f => f.severity === "high").length,
    medium: findings.filter(f => f.severity === "medium").length,
    low: findings.filter(f => f.severity === "low").length,
    open: findings.filter(f => f.status === "open").length,
    resolved: findings.filter(f => f.status === "resolved").length,
    repeat: findings.filter(f => (f.repeat_count || 0) > 0).length,
  }), [findings]);

  // 페이지네이션
  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const paged = filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  function changeSort(key: string) {
    setSort(p => ({ key, asc: p.key === key ? !p.asc : true }));
  }

  function toggleSelect(id: string | number) {
    setSelected(p => {
      const n = new Set(p);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });
  }
  function toggleSelectAllPaged() {
    const allOn = paged.length > 0 && paged.every(f => selected.has(f.id));
    setSelected(p => {
      const n = new Set(p);
      if (allOn) paged.forEach(f => n.delete(f.id));
      else paged.forEach(f => n.add(f.id));
      return n;
    });
  }

  // 단건 조치
  async function onResolveOne(id: string | number) {
    const by = prompt("조치자 이름:");
    if (!by) return;
    const note = prompt("조치 내용 (선택):") || "";
    setResolving(id);
    try {
      const res = await fetch(`${API_BASE}/api/findings/${id}/resolve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ resolved_by: by, note }),
      });
      if (!res.ok) {
        const e = await res.json().catch(() => ({}));
        throw new Error(e.detail || `HTTP ${res.status}`);
      }
      await load();
    } catch (e: any) {
      alert(`조치 실패: ${e.message}`);
    } finally {
      setResolving(null);
    }
  }

  // 일괄 조치
  async function onResolveBulk() {
    if (selected.size === 0) return;
    if (!confirm(`선택한 ${selected.size}건을 조치 완료 처리하시겠습니까?`)) return;
    const by = prompt("조치자 이름:");
    if (!by) return;
    const note = prompt("조치 내용 (선택):") || "";

    let success = 0, fail = 0;
    for (const id of Array.from(selected)) {
      try {
        const res = await fetch(`${API_BASE}/api/findings/${id}/resolve`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ resolved_by: by, note }),
        });
        if (res.ok) success++;
        else fail++;
      } catch {
        fail++;
      }
    }
    alert(`완료: ${success}건 성공, ${fail}건 실패`);
    setSelected(new Set());
    load();
  }

  function clearDrillFilter() {
    setSearchParams({});
    setSearch("");
    setStatusF("open");
  }

  return (
    <div className="space-y-3">
      {/* ─ 헤더 ─ */}
      <div className="flex items-baseline justify-between">
        <div className="flex items-baseline gap-2">
          <h1 className="font-display font-bold text-base">취약점 관리</h1>
          <span className="text-xs text-muted">/ 정보보호 SecurityScanKit</span>
        </div>
        <button onClick={load} disabled={loading} className="btn-ghost">
          <RefreshCw size={11} className={loading ? "animate-spin" : ""} />
          새로고침
        </button>
      </div>

      {/* 에러 */}
      {error && (
        <div className="card flex items-center gap-2 text-xs"
          style={{ borderColor: "rgb(var(--c-danger) / 0.3)", background: "rgb(var(--c-danger) / 0.05)", color: "rgb(var(--c-danger))" }}>
          <AlertOctagon size={14} />
          <span className="flex-1 font-medium">{error}</span>
          <button onClick={() => setError("")} className="hover:opacity-70 px-1">✕</button>
        </div>
      )}

      {/* 드릴다운 필터 배너 */}
      {drillAssetIp && (
        <div className="card flex items-center gap-2 py-2"
          style={{ borderColor: "rgb(var(--c-info) / 0.3)", background: "rgb(var(--c-info) / 0.05)" }}>
          <Search size={14} className="text-info flex-shrink-0" />
          <div className="flex-1 text-xs">
            <span className="text-info font-semibold">점검 이력에서 이동 — </span>
            <strong>{drillAssetName || "자산"}</strong>
            <code className="mono ml-1 px-1 bg-surface2 rounded">{drillAssetIp}</code>
            <span className="text-muted ml-2">의 취약점만 표시</span>
          </div>
          <button onClick={() => navigate("/security/history")} className="btn-ghost text-[10px]">
            ← 이력으로
          </button>
          <button onClick={clearDrillFilter} className="btn-ghost text-[10px]">
            <X size={10} />필터 해제
          </button>
        </div>
      )}

      {/* ─ KPI 5-카드 ─ */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-2">
        <KpiCard
          label="전체 취약점" value={counts.all} icon={Shield}
          active={!sevF && !statusF}
          onClick={() => { setSevF(""); setStatusF(""); setPage(1); }}
        />
        <KpiCard
          label="긴급" value={counts.critical} icon={AlertOctagon} cls="sev-crit"
          active={sevF === "critical"}
          onClick={() => { setSevF("critical"); setStatusF(""); setPage(1); }}
        />
        <KpiCard
          label="고위험" value={counts.high} icon={AlertCircle} cls="sev-high"
          active={sevF === "high"}
          onClick={() => { setSevF("high"); setStatusF(""); setPage(1); }}
        />
        <KpiCard
          label="중위험" value={counts.medium} icon={AlertTriangle} cls="sev-med"
          active={sevF === "medium"}
          onClick={() => { setSevF("medium"); setStatusF(""); setPage(1); }}
        />
        <KpiCard
          label="미조치" value={counts.open} icon={Clock}
          active={!sevF && statusF === "open"}
          highlight
          onClick={() => { setSevF(""); setStatusF("open"); setPage(1); }}
        />
      </div>

      {/* ─ 검색/필터 바 ─ */}
      <div className="card py-2">
        <div className="flex items-center gap-1.5">
          <div className="relative flex-1">
            <Search size={11} className="absolute left-2 top-1/2 -translate-y-1/2 text-muted" />
            <input
              value={search}
              onChange={e => { setSearch(e.target.value); setPage(1); }}
              placeholder="제목 / IP / vuln_id / 자산 검색..."
              className="input pl-7"
            />
            {search && (
              <button onClick={() => { setSearch(""); setPage(1); }}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-muted hover:text-text">
                <X size={11} />
              </button>
            )}
          </div>

          <select value={statusF} onChange={e => { setStatusF(e.target.value); setPage(1); }}
            className="input text-[11px]" style={{ width: 110 }}>
            <option value="">상태 전체</option>
            <option value="open">미조치</option>
            <option value="resolved">조치완료</option>
            <option value="ignored">무시</option>
          </select>

          <select value={sevF} onChange={e => { setSevF(e.target.value); setPage(1); }}
            className="input text-[11px]" style={{ width: 100 }}>
            <option value="">심각도 전체</option>
            <option value="critical">긴급</option>
            <option value="high">고위험</option>
            <option value="medium">중위험</option>
            <option value="low">저위험</option>
            <option value="info">정보</option>
          </select>

          <label className="flex items-center gap-1 text-[11px] cursor-pointer px-2">
            <input type="checkbox" checked={repeatF} onChange={e => { setRepeatF(e.target.checked); setPage(1); }} />
            <span>반복만</span>
          </label>

          <select value={pageSize} onChange={e => { setPageSize(parseInt(e.target.value)); setPage(1); }}
            className="input text-[11px]" style={{ width: 70 }}>
            <option value="10">10개</option>
            <option value="20">20개</option>
            <option value="50">50개</option>
            <option value="100">100개</option>
          </select>
        </div>

        {/* 일괄 액션 바 */}
        {selected.size > 0 && (
          <div className="flex items-center gap-2 mt-2 pt-2 border-t border-border text-[11px]">
            <span>선택 <strong className="text-brand">{selected.size}</strong>건</span>
            <div className="flex-1" />
            <button onClick={() => setSelected(new Set())} className="btn-ghost text-[10px]">
              <X size={10} /> 해제
            </button>
            <button onClick={onResolveBulk} className="btn-primary text-[10px]">
              <CheckCircle2 size={10} /> 일괄 조치 완료
            </button>
          </div>
        )}
      </div>

      {/* ─ 취약점 테이블 ─ */}
      <div className="card p-0 overflow-hidden">
        {loading ? (
          <div className="text-center py-10 text-muted text-xs">불러오는 중...</div>
        ) : filtered.length === 0 ? (
          <div className="text-center py-10 text-muted text-xs">
            {findings.length === 0 ? "발견된 취약점이 없습니다. 자산 점검을 먼저 실행하세요." : "검색 결과 없음"}
          </div>
        ) : (
          <table className="data-table">
            <thead>
              <tr>
                <th className="w-8">
                  <input type="checkbox"
                    checked={paged.length > 0 && paged.every(f => selected.has(f.id))}
                    onChange={toggleSelectAllPaged} />
                </th>
                <th className="w-8"></th>
                <SortableTh sort={sort} sortKey="severity" onSort={changeSort}>심각도</SortableTh>
                <SortableTh sort={sort} sortKey="title" onSort={changeSort}>취약점</SortableTh>
                <SortableTh sort={sort} sortKey="asset_name" onSort={changeSort}>자산</SortableTh>
                <SortableTh sort={sort} sortKey="cvss_score" onSort={changeSort} align="right">CVSS</SortableTh>
                <SortableTh sort={sort} sortKey="status" onSort={changeSort}>상태</SortableTh>
                <SortableTh sort={sort} sortKey="last_seen" onSort={changeSort}>최근발견</SortableTh>
                <th className="w-24">조치</th>
              </tr>
            </thead>
            <tbody>
              {paged.map(f => {
                const sev = SEV_INFO[f.severity || "info"];
                const SevIcon = sev?.icon || Info;
                const st = STATUS_INFO[f.status || "open"];
                const isExpanded = expanded === f.id;
                return (
                  <>
                    <tr key={f.id}
                      className={`cursor-pointer hover:bg-surface2/50 ${selected.has(f.id) ? "bg-brand/5" : ""}`}
                      onClick={() => setExpanded(isExpanded ? null : f.id)}>
                      <td onClick={e => e.stopPropagation()}>
                        <input type="checkbox" checked={selected.has(f.id)}
                          onChange={() => toggleSelect(f.id)} />
                      </td>
                      <td>
                        {isExpanded ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                      </td>
                      <td>
                        <span className={`inline-flex items-center gap-1 ${sev?.cls || ""} font-semibold`}>
                          <SevIcon size={10} />
                          {sev?.label || f.severity}
                        </span>
                        {(f.repeat_count || 0) > 0 && (
                          <span className="badge badge-yellow text-[9px] ml-1">
                            반복 {f.repeat_count}
                          </span>
                        )}
                      </td>
                      <td>
                        <div className="font-medium truncate" style={{ maxWidth: 320 }}>{f.title || "-"}</div>
                        {f.vuln_id && <div className="text-[10px] text-muted mono">{f.vuln_id}</div>}
                      </td>
                      <td>
                        <div className="font-medium truncate">{f.asset_name || "-"}</div>
                        <div className="text-[10px] text-muted mono">{f.asset_ip || "-"}</div>
                      </td>
                      <td className="text-right mono tabular-nums">
                        {f.cvss_score != null ? (
                          <span className="font-semibold" style={{ color: sev?.color }}>
                            {f.cvss_score.toFixed(1)}
                          </span>
                        ) : "-"}
                      </td>
                      <td>
                        <span className="text-[10px] font-semibold" style={{ color: st?.color }}>
                          {st?.label || f.status}
                        </span>
                      </td>
                      <td className="text-[10px] text-muted">
                        {f.last_seen ? new Date(f.last_seen).toLocaleDateString("ko-KR") : "-"}
                      </td>
                      <td onClick={e => e.stopPropagation()}>
                        {f.status === "open" && (
                          <button onClick={() => onResolveOne(f.id)}
                            disabled={resolving === f.id}
                            className="btn-ghost text-[10px]">
                            {resolving === f.id ? (
                              <RotateCw size={10} className="animate-spin" />
                            ) : (
                              <CheckCircle2 size={10} />
                            )}
                            조치
                          </button>
                        )}
                      </td>
                    </tr>

                    {/* 펼침 상세 */}
                    {isExpanded && (
                      <tr key={`${f.id}-detail`}>
                        <td colSpan={9} className="bg-surface2/30">
                          <FindingDetail finding={f} />
                        </td>
                      </tr>
                    )}
                  </>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* ─ 페이지네이션 ─ */}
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
            <span className="px-2">
              {currentPage} / {totalPages}
            </span>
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
// 정렬 가능한 테이블 헤더
// ============================================================
function SortableTh({
  sort, sortKey, onSort, align, children,
}: {
  sort: { key: string; asc: boolean };
  sortKey: string;
  onSort: (key: string) => void;
  align?: "left" | "right";
  children: React.ReactNode;
}) {
  const active = sort.key === sortKey;
  return (
    <th
      onClick={() => onSort(sortKey)}
      className={`cursor-pointer hover:text-brand transition-colors ${align === "right" ? "text-right" : ""}`}
    >
      <span className="inline-flex items-center gap-1">
        {children}
        {active && (sort.asc ? <ArrowUp size={9} /> : <ArrowDown size={9} />)}
      </span>
    </th>
  );
}

// ============================================================
// KPI 카드
// ============================================================
function KpiCard({
  label, value, icon: Icon, cls, active, highlight, onClick,
}: {
  label: string;
  value: number;
  icon: any;
  cls?: string;
  active?: boolean;
  highlight?: boolean;
  onClick: () => void;
}) {
  return (
    <button onClick={onClick}
      className="rounded border bg-surface px-3 py-2 text-left transition-all hover:bg-surface2"
      style={{
        borderLeft: `3px solid ${
          active ? "rgb(var(--c-brand))"
          : highlight ? "rgb(var(--c-info))"
          : "rgb(var(--c-border))"
        }`,
        background: active ? "rgb(var(--c-brand) / 0.06)" : undefined,
      }}>
      <div className="flex items-center justify-between mb-0.5">
        <span className="text-[10px] uppercase tracking-wider text-muted">{label}</span>
        <Icon size={12} className={cls || "text-muted"} />
      </div>
      <div className={`text-xl font-bold tabular-nums leading-tight ${cls || ""}`}>
        {value.toLocaleString()}
      </div>
    </button>
  );
}

// ============================================================
// 취약점 상세 (펼침)
// ============================================================
function FindingDetail({ finding: f }: { finding: Finding }) {
  return (
    <div className="px-4 py-3 grid grid-cols-1 lg:grid-cols-3 gap-4 text-xs">
      {/* 좌측: 설명 */}
      <div className="lg:col-span-2 space-y-3">
        {f.description && (
          <div>
            <div className="text-[10px] uppercase tracking-wider text-muted mb-1 flex items-center gap-1">
              <FileText size={10} /> 설명
            </div>
            <div className="text-text whitespace-pre-wrap">{f.description}</div>
          </div>
        )}
        {f.recommendation && (
          <div>
            <div className="text-[10px] uppercase tracking-wider text-muted mb-1 flex items-center gap-1">
              <CheckCircle2 size={10} /> 권고 조치
            </div>
            <div className="text-text whitespace-pre-wrap"
              style={{ background: "rgb(var(--c-success) / 0.05)", borderLeft: "3px solid rgb(var(--c-success))", padding: "8px 10px", borderRadius: 4 }}>
              {f.recommendation}
            </div>
          </div>
        )}
      </div>

      {/* 우측: 메타 */}
      <div className="space-y-2 text-[11px]">
        {f.scan_type && (
          <Meta label="점검 유형" value={f.scan_type} />
        )}
        {f.port != null && (
          <Meta label="포트" value={`${f.port}/${f.protocol || "tcp"}`} mono />
        )}
        {f.service && (
          <Meta label="서비스" value={f.service} />
        )}
        {f.first_seen && (
          <Meta label="최초 발견" value={new Date(f.first_seen).toLocaleString("ko-KR")} />
        )}
        {f.resolved_at && (
          <>
            <Meta label="조치 시각" value={new Date(f.resolved_at).toLocaleString("ko-KR")} />
            <Meta label="조치자" value={f.resolved_by || "-"} />
            {f.resolution_note && (
              <div>
                <div className="text-[10px] uppercase tracking-wider text-muted mb-0.5">조치 내용</div>
                <div className="bg-surface2 rounded p-2 text-text">{f.resolution_note}</div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function Meta({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex justify-between gap-2">
      <span className="text-muted">{label}</span>
      <span className={`text-text font-medium ${mono ? "mono" : ""}`}>{value}</span>
    </div>
  );
}
