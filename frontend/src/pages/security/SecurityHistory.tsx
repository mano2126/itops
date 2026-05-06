/**
 * SecurityHistory - 정보보호 점검 이력 (W9-4)
 *
 * SSK PageHistory(369줄)를 itops 스타일로 이관.
 *
 * 기능 (감사 대응 핵심):
 * - 과거 점검 작업 이력 조회
 * - 작업 단위로 (jobs) 표시 - 자산/시작시간/소요/심각도별 결과
 * - 검색 (자산명/IP/실행자)
 * - 상태 필터 (completed/failed/running)
 * - 정렬 (시작시간/소요/심각도)
 * - 페이지네이션
 * - 행 클릭 → 해당 작업의 상세 (취약점 목록으로 드릴다운)
 * - 일괄 삭제 (감사 자료 정리 용도)
 *
 * 자산 수정은 별도 화면(자산관리)에서 처리.
 */
import { useState, useEffect, useMemo, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import {
  RefreshCw, Search, X, AlertOctagon, AlertCircle, AlertTriangle, Info,
  ChevronLeft, ChevronRight, ArrowUp, ArrowDown,
  CheckCircle2, XCircle, Clock, RotateCw, Trash2, Eye, ExternalLink,
} from "lucide-react";

const API_BASE = (() => {
  const h = window.location.hostname;
  return (h === "localhost" || h === "127.0.0.1") ? "http://localhost:8000" : `http://${h}:8000`;
})();

const STATUS_INFO: Record<string, { label: string; color: string; icon: any }> = {
  completed: { label: "완료",   color: "rgb(var(--c-success))", icon: CheckCircle2 },
  running:   { label: "진행중", color: "rgb(var(--c-info))",    icon: RotateCw },
  queued:    { label: "대기",   color: "rgb(var(--c-muted))",   icon: Clock },
  pending:   { label: "대기",   color: "rgb(var(--c-muted))",   icon: Clock },
  failed:    { label: "실패",   color: "rgb(var(--c-danger))",  icon: XCircle },
};

interface ScanJob {
  job_id?: string | number;
  id?: string | number;
  asset_id?: string | number;
  asset_name?: string;
  ip?: string;
  status?: string;
  scan_types?: string;
  progress?: number;
  crit_count?: number;
  high_count?: number;
  med_count?: number;
  low_count?: number;
  info_count?: number;
  scanned_by?: string;
  scanner_name?: string;
  created_at?: string;
  finished_at?: string | null;
  error_message?: string;
}

export default function SecurityHistory() {
  const navigate = useNavigate();

  // SSK 게이트 체크
  useEffect(() => {
    try {
      const u = JSON.parse(localStorage.getItem("ssk_current_user") || "null");
      if (!u?.name) navigate("/security", { replace: true });
    } catch { navigate("/security", { replace: true }); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [history, setHistory] = useState<ScanJob[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [statusF, setStatusF] = useState("");
  const [sort, setSort] = useState({ key: "created_at", asc: false });
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [selected, setSelected] = useState<Set<string | number>>(new Set());

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`${API_BASE}/api/scan/history`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      setHistory(Array.isArray(data) ? data : []);
      setError("");
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  // 필터링 + 정렬
  const filtered = useMemo(() => {
    return history.filter(j => {
      if (search) {
        const q = search.toLowerCase();
        const hit = (j.asset_name || "").toLowerCase().includes(q)
          || (j.ip || "").includes(search)
          || (j.scanner_name || j.scanned_by || "").toLowerCase().includes(q);
        if (!hit) return false;
      }
      if (statusF && j.status !== statusF) return false;
      return true;
    }).sort((a, b) => {
      let v1: any = (a as any)[sort.key], v2: any = (b as any)[sort.key];
      // sev 기반 정렬은 합계로
      if (sort.key === "severity_sum") {
        v1 = (a.crit_count || 0) * 1000 + (a.high_count || 0) * 100 + (a.med_count || 0) * 10 + (a.low_count || 0);
        v2 = (b.crit_count || 0) * 1000 + (b.high_count || 0) * 100 + (b.med_count || 0) * 10 + (b.low_count || 0);
      }
      const r = typeof v1 === "number" ? v1 - v2 : String(v1 ?? "").localeCompare(String(v2 ?? ""));
      return sort.asc ? r : -r;
    });
  }, [history, search, statusF, sort]);

  // KPI 카운트
  const counts = useMemo(() => ({
    total: history.length,
    completed: history.filter(j => j.status === "completed").length,
    running: history.filter(j => j.status === "running" || j.status === "queued").length,
    failed: history.filter(j => j.status === "failed").length,
    today: history.filter(j => {
      if (!j.created_at) return false;
      const d = new Date(j.created_at);
      const now = new Date();
      return d.toDateString() === now.toDateString();
    }).length,
  }), [history]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const paged = filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  function jobId(j: ScanJob) { return (j.job_id ?? j.id) as string | number; }

  const allChecked = paged.length > 0 && paged.every(j => selected.has(jobId(j)));
  const toggleOne = (id: string | number) => setSelected(p => {
    const n = new Set(p); n.has(id) ? n.delete(id) : n.add(id); return n;
  });
  const toggleAll = () => setSelected(p => {
    const n = new Set(p);
    if (allChecked) paged.forEach(j => n.delete(jobId(j)));
    else paged.forEach(j => n.add(jobId(j)));
    return n;
  });

  // 일괄 삭제
  async function deleteSelected() {
    if (selected.size === 0) return;
    if (!confirm(`선택한 ${selected.size}건의 점검 이력을 삭제하시겠습니까?\n(취약점 데이터도 함께 삭제됩니다)`)) return;

    let success = 0, fail = 0;
    for (const id of Array.from(selected)) {
      try {
        const res = await fetch(`${API_BASE}/api/scan/history/${id}`, { method: "DELETE" });
        if (res.ok) success++; else fail++;
      } catch {
        fail++;
      }
    }
    alert(`완료: ${success}건 삭제, ${fail}건 실패`);
    setSelected(new Set());
    load();
  }

  function viewVulnerabilities(j: ScanJob) {
    const params = new URLSearchParams();
    if (j.ip) params.set("ip", j.ip);
    if (j.asset_name) params.set("asset", j.asset_name);
    navigate(`/security/findings?${params.toString()}`);
  }

  function rescan(j: ScanJob) {
    if (!j.asset_id) { alert("자산 ID 정보가 없어 다시 점검할 수 없습니다."); return; }
    if (!confirm(`${j.asset_name || j.ip}을(를) 다시 점검하시겠습니까?`)) return;
    fetch(`${API_BASE}/api/scan/start`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ asset_ids: [j.asset_id], scan_types: j.scan_types || "port,web,ssl" }),
    }).then(async r => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      navigate("/security/scan");
    }).catch(e => alert(`점검 시작 실패: ${e.message}`));
  }

  function duration(j: ScanJob): string {
    if (!j.created_at) return "-";
    const start = new Date(j.created_at).getTime();
    const end = j.finished_at ? new Date(j.finished_at).getTime() : Date.now();
    const sec = Math.max(0, Math.floor((end - start) / 1000));
    if (sec < 60) return `${sec}초`;
    if (sec < 3600) return `${Math.floor(sec / 60)}분 ${sec % 60}초`;
    const h = Math.floor(sec / 3600);
    return `${h}시간 ${Math.floor((sec % 3600) / 60)}분`;
  }

  return (
    <div className="space-y-3">
      {/* 헤더 */}
      <div className="flex items-baseline justify-between">
        <div className="flex items-baseline gap-2">
          <h1 className="font-display font-bold text-base">점검 이력</h1>
          <span className="text-xs text-muted">/ 정보보호 SecurityScanKit</span>
        </div>
        <button onClick={load} disabled={loading} className="btn-ghost">
          <RefreshCw size={11} className={loading ? "animate-spin" : ""} />
          새로고침
        </button>
      </div>

      {error && (
        <div className="card flex items-center gap-2 text-xs"
          style={{ borderColor: "rgb(var(--c-danger) / 0.3)", background: "rgb(var(--c-danger) / 0.05)", color: "rgb(var(--c-danger))" }}>
          <AlertOctagon size={14} />
          <span className="flex-1 font-medium">{error}</span>
          <button onClick={() => setError("")} className="hover:opacity-70 px-1">✕</button>
        </div>
      )}

      {/* KPI 5-카드 */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-2">
        <KpiCard label="전체 점검" value={counts.total} active={!statusF} onClick={() => { setStatusF(""); setPage(1); }} />
        <KpiCard label="완료" value={counts.completed} active={statusF === "completed"} cls="text-success"
          onClick={() => { setStatusF("completed"); setPage(1); }} />
        <KpiCard label="진행 중" value={counts.running}
          active={statusF === "running"} cls="text-info"
          onClick={() => { setStatusF("running"); setPage(1); }} />
        <KpiCard label="실패" value={counts.failed} active={statusF === "failed"} cls="text-danger"
          onClick={() => { setStatusF("failed"); setPage(1); }} />
        <KpiCard label="오늘 점검" value={counts.today} highlight />
      </div>

      {/* 검색바 */}
      <div className="card py-2">
        <div className="flex items-center gap-1.5">
          <div className="relative flex-1">
            <Search size={11} className="absolute left-2 top-1/2 -translate-y-1/2 text-muted" />
            <input value={search} onChange={e => { setSearch(e.target.value); setPage(1); }}
              placeholder="자산명 / IP / 점검자 검색..."
              className="input pl-7" />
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
            <option value="completed">완료</option>
            <option value="running">진행중</option>
            <option value="failed">실패</option>
          </select>
          <select value={pageSize} onChange={e => { setPageSize(parseInt(e.target.value)); setPage(1); }}
            className="input text-[11px]" style={{ width: 70 }}>
            <option value="10">10개</option>
            <option value="20">20개</option>
            <option value="50">50개</option>
            <option value="100">100개</option>
          </select>
        </div>

        {/* 일괄 액션 */}
        {selected.size > 0 && (
          <div className="flex items-center gap-2 mt-2 pt-2 border-t border-border text-[11px]">
            <span>선택 <strong className="text-brand">{selected.size}</strong>건</span>
            <div className="flex-1" />
            <button onClick={() => setSelected(new Set())} className="btn-ghost text-[10px]">
              <X size={10} /> 해제
            </button>
            <button onClick={deleteSelected} className="btn-ghost text-[10px] text-danger">
              <Trash2 size={10} /> 일괄 삭제
            </button>
          </div>
        )}
      </div>

      {/* 이력 테이블 */}
      <div className="card p-0 overflow-hidden">
        {loading ? (
          <div className="text-center py-10 text-muted text-xs">불러오는 중...</div>
        ) : filtered.length === 0 ? (
          <div className="text-center py-10 text-muted text-xs">
            {history.length === 0 ? "점검 이력이 없습니다. [자산 점검]에서 점검을 시작하세요." : "검색 결과 없음"}
          </div>
        ) : (
          <table className="data-table">
            <thead>
              <tr>
                <th className="w-8">
                  <input type="checkbox" checked={allChecked} onChange={toggleAll} />
                </th>
                <th>상태</th>
                <th>자산</th>
                <SortableTh sort={sort} sortKey="created_at" onSort={k => setSort(p => ({ key: k, asc: p.key === k ? !p.asc : true }))}>시작 시각</SortableTh>
                <th className="text-right">소요 시간</th>
                <th>점검 유형</th>
                <SortableTh sort={sort} sortKey="severity_sum" onSort={k => setSort(p => ({ key: k, asc: p.key === k ? !p.asc : true }))} align="right">발견 (Crit/High/Med/Low)</SortableTh>
                <th>실행자</th>
                <th className="w-32">동작</th>
              </tr>
            </thead>
            <tbody>
              {paged.map(j => {
                const id = jobId(j);
                const st = STATUS_INFO[j.status || "completed"];
                const StIcon = st?.icon || CheckCircle2;
                const totalFinds = (j.crit_count || 0) + (j.high_count || 0) + (j.med_count || 0) + (j.low_count || 0);
                return (
                  <tr key={id} className={`hover:bg-surface2/50 ${selected.has(id) ? "bg-brand/5" : ""}`}>
                    <td onClick={e => e.stopPropagation()}>
                      <input type="checkbox" checked={selected.has(id)} onChange={() => toggleOne(id)} />
                    </td>
                    <td>
                      <span className="inline-flex items-center gap-1 font-semibold text-[10px]" style={{ color: st?.color }}>
                        <StIcon size={10} className={j.status === "running" ? "animate-spin" : ""} />
                        {st?.label || j.status}
                      </span>
                    </td>
                    <td>
                      <div className="font-medium truncate" style={{ maxWidth: 180 }}>{j.asset_name || "-"}</div>
                      <div className="text-[10px] text-muted mono">{j.ip || "-"}</div>
                    </td>
                    <td className="text-[10px]">
                      {j.created_at ? new Date(j.created_at).toLocaleString("ko-KR") : "-"}
                    </td>
                    <td className="text-right text-[10px] mono">{duration(j)}</td>
                    <td className="text-[10px] text-muted">
                      {(j.scan_types || "").split(",").filter(Boolean).map(t =>
                        <span key={t} className="inline-block px-1 rounded mr-0.5 bg-surface2">{t.trim()}</span>
                      )}
                    </td>
                    <td className="text-right text-[10px]">
                      {j.status === "completed" ? (
                        totalFinds === 0 ? (
                          <span className="badge badge-green">취약점 없음</span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5">
                            {(j.crit_count || 0) > 0 && <SevPill icon={AlertOctagon} value={j.crit_count!} cls="sev-crit" />}
                            {(j.high_count || 0) > 0 && <SevPill icon={AlertCircle} value={j.high_count!} cls="sev-high" />}
                            {(j.med_count  || 0) > 0 && <SevPill icon={AlertTriangle} value={j.med_count!}  cls="sev-med" />}
                            {(j.low_count  || 0) > 0 && <SevPill icon={Info}          value={j.low_count!}  cls="sev-low" />}
                          </span>
                        )
                      ) : (
                        <span className="text-muted">-</span>
                      )}
                    </td>
                    <td className="text-[10px] text-muted truncate" style={{ maxWidth: 80 }}>
                      {j.scanner_name || j.scanned_by || "-"}
                    </td>
                    <td>
                      <div className="flex items-center gap-1">
                        {j.status === "completed" && totalFinds > 0 && (
                          <button onClick={() => viewVulnerabilities(j)}
                            className="btn-ghost text-[10px]" title="이 점검의 취약점 보기">
                            <Eye size={10} />
                          </button>
                        )}
                        {j.asset_id && (
                          <button onClick={() => rescan(j)}
                            className="btn-ghost text-[10px]" title="다시 점검">
                            <RotateCw size={10} />
                          </button>
                        )}
                      </div>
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
            {" "}{(currentPage - 1) * pageSize + 1}-{Math.min(currentPage * pageSize, filtered.length)}건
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

function KpiCard({ label, value, active, cls, highlight, onClick }: {
  label: string; value: number; active?: boolean; cls?: string; highlight?: boolean; onClick?: () => void;
}) {
  return (
    <button onClick={onClick} disabled={!onClick}
      className="rounded border bg-surface px-3 py-2 text-left transition-all hover:bg-surface2 disabled:cursor-default"
      style={{
        borderLeft: `3px solid ${
          active ? "rgb(var(--c-brand))"
          : highlight ? "rgb(var(--c-info))"
          : "rgb(var(--c-border))"
        }`,
        background: active ? "rgb(var(--c-brand) / 0.06)" : undefined,
      }}>
      <div className="text-[10px] uppercase tracking-wider text-muted">{label}</div>
      <div className={`text-xl font-bold tabular-nums leading-tight ${cls || ""}`}>
        {value.toLocaleString()}
      </div>
    </button>
  );
}

function SevPill({ icon: Icon, value, cls }: { icon: any; value: number; cls: string }) {
  return (
    <span className={`inline-flex items-center gap-0.5 ${cls} font-semibold tabular-nums`}>
      <Icon size={9} />{value}
    </span>
  );
}

function SortableTh({ sort, sortKey, onSort, align, children }: {
  sort: { key: string; asc: boolean };
  sortKey: string;
  onSort: (key: string) => void;
  align?: "left" | "right";
  children: React.ReactNode;
}) {
  const active = sort.key === sortKey;
  return (
    <th onClick={() => onSort(sortKey)}
      className={`cursor-pointer hover:text-brand transition-colors ${align === "right" ? "text-right" : ""}`}>
      <span className="inline-flex items-center gap-1">
        {children}
        {active && (sort.asc ? <ArrowUp size={9} /> : <ArrowDown size={9} />)}
      </span>
    </th>
  );
}
