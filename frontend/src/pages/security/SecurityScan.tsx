/**
 * SecurityScan - 정보보호 자산 점검 (W9-1)
 *
 * SSK PageScan(1296줄)을 itops 스타일로 이관.
 *
 * 본부장님 결정:
 *   - 좌측 복잡한 STEP 1/2/3 stack → 상단 sub-탭으로 풀어냄
 *   - itops 사이드바가 좌측을 차지하므로 본문 너비 활용
 *   - SSK SCAN_GUIDE 텍스트 100% 보존 (scan-guide.ts에 별도 저장)
 *   - 점검 흐름은 SSK 원본 그대로 (자산선택 → 유형선택 → 시작 → 폴링)
 *
 * sub-탭 구성:
 *   ① 자산 선택  - 검색/필터/그룹/체크박스
 *   ② 점검 유형  - 5종 카드 + 가이드(SCAN_GUIDE)
 *   ③ 진행 상황  - 작업별 진행률
 *   ④ 결과       - 완료된 작업 결과 + 심각도 합계
 */
import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { useNavigate } from "react-router-dom";
import {
  Search, X, RefreshCw, Play, Filter,
  Server, Globe, Lock, Database, Network as NetworkIcon,
  AlertOctagon, AlertCircle, AlertTriangle, Info,
  CheckCircle2, Clock, RotateCw, XCircle,
  ChevronDown, ChevronRight, BookOpen, Lightbulb, Eye,
} from "lucide-react";
import { SCAN_GUIDE, ALL_SCAN_TYPES, ENV_COLORS } from "./scan-guide";

const API_BASE = (() => {
  const h = window.location.hostname;
  return (h === "localhost" || h === "127.0.0.1") ? "http://localhost:8000" : `http://${h}:8000`;
})();

// 점검 유형 → lucide 아이콘 매핑 (이모지 대신 itops 톤)
const TYPE_ICON: Record<string, any> = {
  port: Server, web: Globe, ssl: Lock, db: Database, network: NetworkIcon,
};

const STATUS_INFO: Record<string, { color: string; label: string; icon: any }> = {
  queued:    { color: "rgb(var(--c-muted))",   label: "대기",     icon: Clock },
  pending:   { color: "rgb(var(--c-muted))",   label: "대기",     icon: Clock },
  running:   { color: "rgb(var(--c-info))",    label: "진행중",   icon: RotateCw },
  completed: { color: "rgb(var(--c-success))", label: "완료",     icon: CheckCircle2 },
  failed:    { color: "rgb(var(--c-danger))",  label: "실패",     icon: XCircle },
};

// ============================================================
// 타입
// ============================================================
interface SskAsset {
  id: string | number;
  name: string;
  ip?: string | null;
  asset_type?: string | null;
  environment?: string | null;
  os_type?: string | null;
  department?: string | null;
  manager?: string | null;
  priority?: number | null;
  scan_types?: string | null;
  risk_score?: number | null;
  last_scan?: string | null;
}

interface ScanJob {
  job_id: number | string;
  asset_id?: string | number;
  asset_name?: string;
  ip?: string | null;
  status: string;
  progress: number;
  scan_types?: string;
  current_step?: string;
  crit_count?: number;
  high_count?: number;
  med_count?: number;
  low_count?: number;
  info_count?: number;
  created_at?: string;
  finished_at?: string | null;
}

type Tab = "select" | "types" | "progress" | "results";

// ============================================================
// 메인 컴포넌트
// ============================================================
export default function SecurityScan() {
  const navigate = useNavigate();

  // SSK 사용자 게이트 체크
  useEffect(() => {
    try {
      const u = JSON.parse(localStorage.getItem("ssk_current_user") || "null");
      if (!u?.name) navigate("/security", { replace: true });
    } catch { navigate("/security", { replace: true }); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 데이터
  const [assets, setAssets] = useState<SskAsset[]>([]);
  const [loadingAssets, setLoadingAssets] = useState(true);

  // 사용자 선택
  const [selectedIds, setSelectedIds] = useState<Array<string | number>>([]);
  const [scanTypes, setScanTypes] = useState<string[]>(["port", "web", "ssl"]);

  // 진행
  const [jobs, setJobs] = useState<ScanJob[]>([]);
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState("");
  const pollRef = useRef<any>(null);
  const jobsRef = useRef<ScanJob[]>([]);

  // sub-탭
  const [tab, setTab] = useState<Tab>("select");

  // ── 자산 목록 로드 (SSK 백엔드: /api/assets)
  const loadAssets = useCallback(async () => {
    setLoadingAssets(true);
    try {
      const res = await fetch(`${API_BASE}/api/assets`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const list = await res.json();
      setAssets(Array.isArray(list) ? list : []);
      setError("");
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoadingAssets(false);
    }
  }, []);

  useEffect(() => {
    loadAssets();
    return () => { if (pollRef.current) clearInterval(pollRef.current); };
  }, [loadAssets]);

  // ── 점검 시작 (SSK 백엔드: POST /api/scan/start)
  async function onStart() {
    if (!selectedIds.length) {
      setError("점검 대상 자산을 선택하세요.");
      setTab("select");
      return;
    }
    if (!scanTypes.length) {
      setError("점검 유형을 선택하세요.");
      setTab("types");
      return;
    }
    setScanning(true);
    setJobs([]);
    setError("");
    setTab("progress");

    try {
      const res = await fetch(`${API_BASE}/api/scan/start`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ asset_ids: selectedIds, scan_types: scanTypes.join(",") }),
      });
      if (!res.ok) {
        const e = await res.json().catch(() => ({}));
        throw new Error(e.detail || `HTTP ${res.status}`);
      }
      const data = await res.json();
      const startedJobs: ScanJob[] = (data.jobs || []).map((j: any) => ({
        job_id: j.job_id || j.id,
        asset_id: j.asset_id || j.ssk_asset_id,
        asset_name: j.asset_name || j.관리번호,
        ip: j.ip,
        status: j.status || "queued",
        progress: 0,
        scan_types: scanTypes.join(","),
        current_step: "대기 중...",
        created_at: new Date().toISOString(),
      }));
      jobsRef.current = startedJobs;
      setJobs(startedJobs);

      // 폴링 (3초 간격, SSK 원본과 동일)
      pollRef.current = setInterval(async () => {
        const upd = jobsRef.current.map(j => ({ ...j }));
        let allDone = true;
        for (let i = 0; i < upd.length; i++) {
          try {
            const r = await fetch(`${API_BASE}/api/scan/status/${upd[i].job_id}`);
            if (r.ok) {
              const st = await r.json();
              upd[i] = { ...upd[i], ...st };
              if (["running", "queued", "pending"].includes(st.status)) allDone = false;
            } else {
              allDone = false;
            }
          } catch { allDone = false; }
        }
        jobsRef.current = upd;
        setJobs([...upd]);
        if (allDone && upd.every(j => j.status === "completed" || j.status === "failed")) {
          clearInterval(pollRef.current);
          pollRef.current = null;
          setScanning(false);
        }
      }, 3000);
    } catch (e: any) {
      setError(`점검 시작 실패: ${e.message}`);
      setScanning(false);
    }
  }

  // 헬퍼
  const allDone = jobs.length > 0 && jobs.every(j => j.status === "completed" || j.status === "failed");
  const runningCnt = jobs.filter(j => j.status === "running" || j.status === "queued").length;
  const completedCnt = jobs.filter(j => j.status === "completed").length;

  return (
    <div className="space-y-3">
      {/* ─ 헤더 ─ */}
      <div className="flex items-baseline justify-between">
        <div className="flex items-baseline gap-2">
          <h1 className="font-display font-bold text-base">자산 점검</h1>
          <span className="text-xs text-muted">/ 정보보호 SecurityScanKit</span>
        </div>
        <div className="text-[10px] text-muted">
          SSK 자산 <strong className="text-text">{assets.length}</strong>건
          {jobs.length > 0 && (
            <> · 작업 <strong className="text-text">{jobs.length}</strong>건
              ({completedCnt} 완료/{runningCnt} 진행)</>
          )}
        </div>
      </div>

      {/* ─ 에러 (sticky) ─ */}
      {error && (
        <div className="card flex items-center gap-2 text-xs"
          style={{ borderColor: "rgb(var(--c-danger) / 0.3)", background: "rgb(var(--c-danger) / 0.05)", color: "rgb(var(--c-danger))" }}>
          <AlertOctagon size={14} className="flex-shrink-0" />
          <span className="flex-1 font-medium">{error}</span>
          <button onClick={() => setError("")} className="hover:opacity-70 px-1">✕</button>
        </div>
      )}

      {/* ─ 실행 헤더 (어떤 탭에서든 보임) ─ */}
      <div className="card flex flex-wrap items-center gap-3 py-2.5">
        <StepBadge n={1} label="자산" done={selectedIds.length > 0} value={selectedIds.length > 0 ? `${selectedIds.length}개` : "미선택"} active={tab === "select"} onClick={() => setTab("select")} />
        <span className="text-muted">→</span>
        <StepBadge n={2} label="유형" done={scanTypes.length > 0} value={scanTypes.length > 0 ? `${scanTypes.length}종` : "미선택"} active={tab === "types"} onClick={() => setTab("types")} />
        <span className="text-muted">→</span>
        <StepBadge n={3} label="실행" done={jobs.length > 0} value={scanning ? "진행중" : allDone ? "완료" : jobs.length > 0 ? "대기" : "준비"} active={tab === "progress"} onClick={() => setTab("progress")} />

        <div className="flex-1" />

        <button
          onClick={onStart}
          disabled={scanning || selectedIds.length === 0 || scanTypes.length === 0}
          className="btn-primary"
        >
          {scanning ? <RotateCw size={12} className="animate-spin" /> : <Play size={12} />}
          {scanning ? "진행 중..." : `${selectedIds.length}개 자산 점검 시작`}
        </button>
      </div>

      {/* ─ sub-탭 ─ */}
      <div className="flex border-b border-border">
        <SubTab icon="①" label="자산 선택" active={tab === "select"} onClick={() => setTab("select")}
                count={`${selectedIds.length}/${assets.length}`} />
        <SubTab icon="②" label="점검 유형" active={tab === "types"} onClick={() => setTab("types")}
                count={`${scanTypes.length}/${ALL_SCAN_TYPES.length}`} />
        <SubTab icon="③" label="진행 상황" active={tab === "progress"} onClick={() => setTab("progress")}
                count={jobs.length > 0 ? `${jobs.length}건` : ""}
                disabled={jobs.length === 0} />
        <SubTab icon="④" label="결과" active={tab === "results"} onClick={() => setTab("results")}
                count={completedCnt > 0 ? `${completedCnt}건` : ""}
                disabled={completedCnt === 0} />
      </div>

      {/* ─ 본문 ─ */}
      {tab === "select" && (
        <AssetSelectPanel
          assets={assets} loading={loadingAssets}
          selectedIds={selectedIds} setSelectedIds={setSelectedIds}
          onReload={loadAssets} onNext={() => setTab("types")}
        />
      )}
      {tab === "types" && (
        <ScanTypesPanel
          scanTypes={scanTypes} setScanTypes={setScanTypes}
          onPrev={() => setTab("select")} onStart={onStart}
          canStart={selectedIds.length > 0 && scanTypes.length > 0 && !scanning}
        />
      )}
      {tab === "progress" && (
        <ProgressPanel jobs={jobs} onViewResults={() => setTab("results")} />
      )}
      {tab === "results" && (
        <ResultsPanel jobs={jobs.filter(j => j.status === "completed")} />
      )}
    </div>
  );
}

// ============================================================
// STEP 배지 (실행 헤더에서 사용)
// ============================================================
function StepBadge({ n, label, done, value, active, onClick }: {
  n: number; label: string; done: boolean; value: string; active: boolean; onClick: () => void;
}) {
  return (
    <button onClick={onClick} type="button"
      className={`flex items-center gap-1.5 px-2 py-1 rounded ${active ? "bg-brand/5 ring-1 ring-brand" : ""}`}>
      <span className="w-5 h-5 inline-flex items-center justify-center rounded-full text-[10px] font-bold flex-shrink-0"
        style={{ background: done ? "rgb(var(--c-brand))" : "rgb(var(--c-surface2))", color: done ? "white" : "rgb(var(--c-muted))" }}>
        {done ? "✓" : n}
      </span>
      <div className="text-left">
        <div className="text-[9px] uppercase tracking-wider text-muted leading-tight">{label}</div>
        <div className={`text-[11px] font-medium leading-tight ${done ? "" : "text-muted"}`}>{value}</div>
      </div>
    </button>
  );
}

// ============================================================
// sub-탭 버튼
// ============================================================
function SubTab({ icon, label, active, onClick, disabled, count }: {
  icon: string; label: string; active: boolean; onClick: () => void; disabled?: boolean; count?: string;
}) {
  return (
    <button onClick={onClick} disabled={disabled} type="button"
      className={`px-3 py-1.5 text-xs font-medium border-b-2 -mb-px transition-colors flex items-center gap-1.5 ${
        active ? "border-brand text-brand"
        : disabled ? "border-transparent text-muted/40 cursor-not-allowed"
        : "border-transparent text-muted hover:text-text"
      }`}>
      <span>{icon}</span>
      <span>{label}</span>
      {count && <span className="text-[10px] opacity-60">({count})</span>}
    </button>
  );
}

// ============================================================
// ① 자산 선택 패널
// ============================================================
function AssetSelectPanel({
  assets, loading, selectedIds, setSelectedIds, onReload, onNext,
}: {
  assets: SskAsset[]; loading: boolean;
  selectedIds: Array<string | number>;
  setSelectedIds: React.Dispatch<React.SetStateAction<Array<string | number>>>;
  onReload: () => void; onNext: () => void;
}) {
  const [search, setSearch] = useState("");
  const [filterEnv, setFilterEnv] = useState("");
  const [filterDept, setFilterDept] = useState("");
  const [groupBy, setGroupBy] = useState<"dept" | "env" | "none">("dept");
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  const envs = useMemo(() =>
    Array.from(new Set(assets.map(a => a.environment).filter(Boolean))).sort() as string[]
    , [assets]);
  const depts = useMemo(() =>
    Array.from(new Set(assets.map(a => a.department).filter(Boolean))).sort() as string[]
    , [assets]);

  const filtered = useMemo(() => assets.filter(a => {
    if (search) {
      const q = search.toLowerCase();
      const hit = [a.name, a.ip, a.manager, a.department].filter(Boolean).some(v => String(v).toLowerCase().includes(q));
      if (!hit) return false;
    }
    if (filterEnv && a.environment !== filterEnv) return false;
    if (filterDept && a.department !== filterDept) return false;
    return true;
  }), [assets, search, filterEnv, filterDept]);

  const grouped = useMemo(() => {
    if (groupBy === "none") {
      const sorted = [...filtered].sort((a, b) => (a.name || "").localeCompare(b.name || ""));
      return { "전체": sorted };
    }
    const key = groupBy === "dept" ? "department" : "environment";
    const g: Record<string, SskAsset[]> = {};
    filtered.forEach(a => {
      const k = String((a as any)[key] || "미분류");
      (g[k] || (g[k] = [])).push(a);
    });
    return g;
  }, [filtered, groupBy]);

  const allIds = filtered.map(a => a.id);
  const allSel = allIds.length > 0 && allIds.every(id => selectedIds.includes(id));
  const hasFilter = !!(search || filterEnv || filterDept);

  function toggleOne(id: string | number) {
    setSelectedIds(p => p.includes(id) ? p.filter(x => x !== id) : [...p, id]);
  }
  function toggleGroup(ids: Array<string | number>) {
    setSelectedIds(p => {
      const allOn = ids.every(id => p.includes(id));
      return allOn ? p.filter(id => !ids.includes(id)) : Array.from(new Set([...p, ...ids]));
    });
  }
  function toggleAll() {
    if (allSel) setSelectedIds(p => p.filter(id => !allIds.includes(id)));
    else setSelectedIds(p => Array.from(new Set([...p, ...allIds])));
  }

  return (
    <div className="card p-0 overflow-hidden">
      {/* 검색/필터 헤더 */}
      <div className="px-2.5 py-2 border-b border-border bg-surface2 space-y-1.5">
        <div className="flex items-center gap-1.5">
          <div className="relative flex-1">
            <Search size={11} className="absolute left-2 top-1/2 -translate-y-1/2 text-muted" />
            <input value={search} onChange={e => setSearch(e.target.value)}
              placeholder="이름 / IP / 담당자 / 부서 검색..."
              className="input pl-7" />
            {search && (
              <button onClick={() => setSearch("")}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-muted hover:text-text">
                <X size={11} />
              </button>
            )}
          </div>
          {envs.length > 0 && (
            <select value={filterEnv} onChange={e => setFilterEnv(e.target.value)}
              className="input text-[11px]" style={{ width: 100 }}>
              <option value="">환경 전체</option>
              {envs.map(e => <option key={e} value={e}>{e}</option>)}
            </select>
          )}
          {depts.length > 0 && (
            <select value={filterDept} onChange={e => setFilterDept(e.target.value)}
              className="input text-[11px]" style={{ width: 110 }}>
              <option value="">부서 전체</option>
              {depts.map(d => <option key={d} value={d}>{d}</option>)}
            </select>
          )}
          <select value={groupBy} onChange={e => setGroupBy(e.target.value as any)}
            className="input text-[11px]" style={{ width: 90 }}>
            <option value="dept">부서별</option>
            <option value="env">환경별</option>
            <option value="none">정렬만</option>
          </select>
          <button onClick={onReload} disabled={loading} className="btn-ghost">
            <RefreshCw size={11} className={loading ? "animate-spin" : ""} />
          </button>
        </div>

        {/* 일괄 선택 바 */}
        <div className="flex items-center justify-between text-[11px]">
          <label className="flex items-center gap-1.5 cursor-pointer">
            <input type="checkbox" checked={allSel} onChange={toggleAll} className="cursor-pointer" />
            <span>현재 결과 전체 선택 ({filtered.length}건)</span>
          </label>
          <div className="flex items-center gap-2">
            <span>선택 <strong className="text-brand">{selectedIds.length}</strong>개</span>
            {selectedIds.length > 0 && (
              <>
                <button onClick={() => setSelectedIds([])} className="btn-ghost text-[10px]">
                  <X size={10} /> 해제
                </button>
                <button onClick={onNext} className="btn-primary text-[10px]">
                  다음 →
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      {/* 자산 리스트 */}
      <div className="max-h-[55vh] overflow-y-auto">
        {loading ? (
          <div className="text-center py-10 text-muted text-xs">불러오는 중...</div>
        ) : filtered.length === 0 ? (
          <div className="text-center py-10 text-muted text-xs">
            {assets.length === 0 ? "등록된 자산이 없습니다. [자산 등록]에서 자산을 추가하세요." : "검색 결과 없음"}
          </div>
        ) : (
          Object.entries(grouped).sort(([a], [b]) => a.localeCompare(b)).map(([gKey, items]) => {
            const gIds = items.map(a => a.id);
            const gAllOn = gIds.every(id => selectedIds.includes(id));
            const gSomeOn = gIds.some(id => selectedIds.includes(id));
            const isCollapsed = collapsed[gKey];
            return (
              <div key={gKey}>
                {gKey !== "전체" && (
                  <div className="flex items-center gap-1.5 px-2 py-1 bg-surface2/50 border-b border-border sticky top-0 z-10">
                    <button onClick={() => setCollapsed(c => ({ ...c, [gKey]: !c[gKey] }))}
                      className="text-muted hover:text-text">
                      {isCollapsed ? <ChevronRight size={11} /> : <ChevronDown size={11} />}
                    </button>
                    <input type="checkbox" checked={gAllOn}
                      ref={el => { if (el) el.indeterminate = gSomeOn && !gAllOn; }}
                      onChange={() => toggleGroup(gIds)} className="cursor-pointer" />
                    <span className="text-[10px] font-bold uppercase tracking-wider"
                      style={{ color: ENV_COLORS[gKey] || "rgb(var(--c-text))" }}>
                      {gKey}
                    </span>
                    <span className="text-[10px] text-muted">({items.length}건)</span>
                  </div>
                )}
                {!isCollapsed && items.map(a => {
                  const checked = selectedIds.includes(a.id);
                  return (
                    <div key={a.id} onClick={() => toggleOne(a.id)}
                      className="flex items-center gap-2 px-3 py-1.5 border-b border-border/50 cursor-pointer hover:bg-surface2/40 transition-colors"
                      style={{ background: checked ? "rgb(var(--c-brand) / 0.05)" : undefined }}>
                      <input type="checkbox" checked={checked} onChange={() => toggleOne(a.id)}
                        onClick={e => e.stopPropagation()} className="cursor-pointer flex-shrink-0" />
                      <div className="flex-1 min-w-0 grid grid-cols-12 gap-2 items-center text-[11px]">
                        <div className="col-span-3 font-medium truncate">{a.name}</div>
                        <div className="col-span-2 mono text-muted truncate">{a.ip || "-"}</div>
                        <div className="col-span-2 truncate">{a.asset_type || "-"}</div>
                        <div className="col-span-2">
                          {a.environment && (
                            <span className="inline-block px-1.5 py-0.5 rounded text-[9px] font-semibold"
                              style={{ color: ENV_COLORS[a.environment] || "rgb(var(--c-muted))",
                                background: `${ENV_COLORS[a.environment] || "rgb(var(--c-muted))"}1a` }}>
                              {a.environment}
                            </span>
                          )}
                        </div>
                        <div className="col-span-2 text-[10px] text-muted truncate">{a.department || ""}</div>
                        <div className="col-span-1 text-right tabular-nums">
                          {a.risk_score != null && (
                            <span className="font-semibold" style={{
                              color: a.risk_score >= 70 ? "rgb(var(--c-danger))"
                                : a.risk_score >= 40 ? "rgb(var(--c-warn))"
                                : "rgb(var(--c-muted))"
                            }}>{a.risk_score}</span>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

// ============================================================
// ② 점검 유형 패널 (5종 카드 + SCAN_GUIDE)
// ============================================================
function ScanTypesPanel({
  scanTypes, setScanTypes, onPrev, onStart, canStart,
}: {
  scanTypes: string[];
  setScanTypes: React.Dispatch<React.SetStateAction<string[]>>;
  onPrev: () => void; onStart: () => void; canStart: boolean;
}) {
  const [activeGuide, setActiveGuide] = useState<string>(scanTypes[0] || "port");

  function toggle(id: string) {
    setScanTypes(p => p.includes(id) ? p.filter(x => x !== id) : [...p, id]);
  }

  const guide = SCAN_GUIDE[activeGuide];

  return (
    <div className="space-y-3">
      {/* 액션 바 */}
      <div className="card flex items-center justify-between py-1.5">
        <div className="flex items-center gap-1">
          <button onClick={() => setScanTypes(ALL_SCAN_TYPES.map(s => s.id))} className="btn-ghost text-[10px]">전체 선택</button>
          <button onClick={() => setScanTypes([])} className="btn-ghost text-[10px]">전체 해제</button>
        </div>
        <div className="flex items-center gap-1.5">
          <button onClick={onPrev} className="btn-ghost">← 자산 선택</button>
          <button onClick={onStart} disabled={!canStart} className="btn-primary">
            <Play size={11} /> 점검 시작
          </button>
        </div>
      </div>

      {/* 5종 카드 */}
      <div className="grid grid-cols-1 lg:grid-cols-5 gap-2">
        {ALL_SCAN_TYPES.map(s => {
          const Icon = TYPE_ICON[s.id];
          const on = scanTypes.includes(s.id);
          const isGuide = activeGuide === s.id;
          return (
            <div key={s.id}
              className="rounded border transition-all overflow-hidden"
              style={{
                borderColor: on ? "rgb(var(--c-brand))" : "rgb(var(--c-border))",
                background: on ? "rgb(var(--c-brand) / 0.06)" : "rgb(var(--c-surface))",
              }}>
              <button onClick={() => toggle(s.id)} type="button"
                className="w-full text-left p-2.5 flex items-center gap-2">
                <div className="w-8 h-8 rounded flex items-center justify-center flex-shrink-0"
                  style={{ background: on ? "rgb(var(--c-brand))" : "rgb(var(--c-surface2))",
                    color: on ? "white" : "rgb(var(--c-muted))" }}>
                  <Icon size={14} />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-semibold" style={{ color: on ? "rgb(var(--c-brand))" : undefined }}>
                    {s.label}
                  </div>
                  <div className="text-[10px] text-muted truncate">{s.desc}</div>
                </div>
                <div className="w-3.5 h-3.5 rounded border flex items-center justify-center flex-shrink-0"
                  style={{ borderColor: on ? "rgb(var(--c-brand))" : "rgb(var(--c-border))",
                    background: on ? "rgb(var(--c-brand))" : "transparent" }}>
                  {on && <span className="text-white text-[9px] font-bold">✓</span>}
                </div>
              </button>
              <button onClick={() => setActiveGuide(s.id)} type="button"
                className={`w-full px-2.5 py-1 text-[10px] border-t flex items-center justify-center gap-1 transition-colors ${
                  isGuide ? "bg-brand text-white border-brand" : "text-muted hover:text-text border-border"
                }`}>
                <BookOpen size={9} /> 가이드
              </button>
            </div>
          );
        })}
      </div>

      {/* 선택된 가이드 패널 (SCAN_GUIDE 데이터) */}
      {guide && (
        <div className="card p-4">
          <div className="flex items-baseline gap-2 mb-2">
            <span className="text-2xl">{guide.icon}</span>
            <h2 className="font-display font-bold text-sm">{guide.label}</h2>
          </div>
          <p className="text-xs text-text mb-3">{guide.summary}</p>

          <div className="bg-surface2 rounded p-3 mb-3">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-brand mb-1">
              <Eye size={11} /> 왜 점검하나요?
            </div>
            <p className="text-xs text-muted">{guide.why}</p>
          </div>

          <div className="space-y-1.5 mb-3">
            <div className="text-[11px] font-semibold mb-1.5">점검 단계 (총 {guide.steps.length}단계)</div>
            {guide.steps.map((step, i) => (
              <div key={i} className="flex gap-2 items-start">
                <div className="w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold flex-shrink-0 mt-0.5"
                  style={{
                    background: step.done ? "rgb(var(--c-success))" : "rgb(var(--c-surface2))",
                    color: step.done ? "white" : "rgb(var(--c-muted))",
                  }}>
                  {step.done ? "✓" : i + 1}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="text-[11px] font-semibold">{step.label}</div>
                  <div className="text-[10px] text-muted">{step.desc}</div>
                </div>
              </div>
            ))}
          </div>

          <div className="flex items-start gap-2 p-2 rounded text-[11px]"
            style={{ background: "rgb(var(--c-warn) / 0.08)", borderLeft: "3px solid rgb(var(--c-warn))" }}>
            <Lightbulb size={12} className="text-warn flex-shrink-0 mt-0.5" />
            <div>
              <span className="font-semibold text-warn">팁: </span>
              <span className="text-text">{guide.tip}</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ============================================================
// ③ 진행 상황 패널
// ============================================================
function ProgressPanel({ jobs, onViewResults }: { jobs: ScanJob[]; onViewResults: () => void }) {
  if (jobs.length === 0) {
    return (
      <div className="card text-center py-10 text-muted text-xs">
        시작된 작업이 없습니다.
        <div className="mt-1 text-[10px]">자산 선택 후 점검을 시작하세요.</div>
      </div>
    );
  }

  const completed = jobs.filter(j => j.status === "completed").length;
  const total = jobs.length;
  const overallPct = Math.round((completed / total) * 100);

  return (
    <div className="space-y-2">
      {/* 전체 진행률 */}
      <div className="card py-2.5">
        <div className="flex items-center justify-between mb-1.5 text-xs">
          <span className="font-semibold">전체 진행률</span>
          <span className="text-muted">
            <strong className="text-text">{completed}</strong> / {total} 자산 완료 ({overallPct}%)
          </span>
        </div>
        <div className="h-2 bg-surface2 rounded overflow-hidden">
          <div className="h-full bg-brand transition-all" style={{ width: `${overallPct}%` }} />
        </div>
        {completed > 0 && (
          <div className="mt-2 text-right">
            <button onClick={onViewResults} className="btn-ghost text-[10px]">
              결과 보기 →
            </button>
          </div>
        )}
      </div>

      {/* 작업별 카드 */}
      <div className="space-y-1.5">
        {jobs.map(j => <JobRow key={j.job_id} job={j} />)}
      </div>
    </div>
  );
}

function JobRow({ job }: { job: ScanJob }) {
  const st = STATUS_INFO[job.status] || STATUS_INFO.queued;
  const StIcon = st.icon;
  return (
    <div className="card py-2">
      <div className="flex items-center gap-3">
        <div className="flex items-center gap-1.5 w-20" style={{ color: st.color }}>
          <StIcon size={12} className={job.status === "running" ? "animate-spin" : ""} />
          <span className="text-[11px] font-medium">{st.label}</span>
        </div>
        <div className="font-medium text-xs w-40 truncate">{job.asset_name || "-"}</div>
        <div className="text-[11px] text-muted mono w-32">{job.ip || "-"}</div>
        <div className="text-[10px] text-muted flex-1 truncate">
          {job.current_step || job.scan_types}
        </div>
        {job.status === "completed" && (
          <div className="flex items-center gap-1.5 text-[10px]">
            {(job.crit_count || 0) > 0 && <SevPill icon={AlertOctagon} value={job.crit_count!} cls="sev-crit" />}
            {(job.high_count || 0) > 0 && <SevPill icon={AlertCircle} value={job.high_count!} cls="sev-high" />}
            {(job.med_count || 0) > 0 && <SevPill icon={AlertTriangle} value={job.med_count!} cls="sev-med" />}
            {(job.low_count || 0) > 0 && <SevPill icon={Info} value={job.low_count!} cls="sev-low" />}
            {!(job.crit_count || job.high_count || job.med_count || job.low_count) && (
              <span className="badge badge-green text-[9px]">취약점 없음</span>
            )}
          </div>
        )}
      </div>
      {job.status === "running" && (
        <div className="mt-1.5 h-1 bg-surface2 rounded overflow-hidden">
          <div className="h-full transition-all"
            style={{ width: `${job.progress || 0}%`, background: "rgb(var(--c-info))" }} />
        </div>
      )}
    </div>
  );
}

function SevPill({ icon: Icon, value, cls }: { icon: any; value: number; cls: string }) {
  return (
    <span className={`inline-flex items-center gap-0.5 ${cls} font-semibold tabular-nums`}>
      <Icon size={9} />{value}
    </span>
  );
}

// ============================================================
// ④ 결과 패널
// ============================================================
function ResultsPanel({ jobs }: { jobs: ScanJob[] }) {
  const navigate = useNavigate();
  if (jobs.length === 0) {
    return (
      <div className="card text-center py-10 text-muted text-xs">
        완료된 작업이 없습니다.
      </div>
    );
  }

  const totals = jobs.reduce((acc, j) => ({
    crit: acc.crit + (j.crit_count || 0),
    high: acc.high + (j.high_count || 0),
    med:  acc.med  + (j.med_count  || 0),
    low:  acc.low  + (j.low_count  || 0),
    info: acc.info + (j.info_count || 0),
  }), { crit: 0, high: 0, med: 0, low: 0, info: 0 });

  const totalFindings = totals.crit + totals.high + totals.med + totals.low + totals.info;

  return (
    <div className="space-y-2">
      {/* 합계 */}
      <div className="grid grid-cols-5 gap-1.5">
        <SumCard label="Critical" value={totals.crit} cls="sev-crit" />
        <SumCard label="High"     value={totals.high} cls="sev-high" />
        <SumCard label="Medium"   value={totals.med}  cls="sev-med" />
        <SumCard label="Low"      value={totals.low}  cls="sev-low" />
        <SumCard label="Info"     value={totals.info} cls="sev-info" />
      </div>

      {/* 작업별 상세 테이블 */}
      <div className="card p-0 overflow-hidden">
        <table className="data-table">
          <thead>
            <tr>
              <th>자산</th>
              <th>IP</th>
              <th>점검 유형</th>
              <th className="text-right">Crit</th>
              <th className="text-right">High</th>
              <th className="text-right">Med</th>
              <th className="text-right">Low</th>
              <th>완료 시각</th>
            </tr>
          </thead>
          <tbody>
            {jobs.map(j => (
              <tr key={j.job_id}>
                <td className="font-medium">{j.asset_name || "-"}</td>
                <td className="mono">{j.ip || "-"}</td>
                <td className="text-[10px] text-muted">{j.scan_types}</td>
                <td className="text-right mono sev-crit font-semibold">{j.crit_count || "-"}</td>
                <td className="text-right mono sev-high font-semibold">{j.high_count || "-"}</td>
                <td className="text-right mono sev-med font-semibold">{j.med_count || "-"}</td>
                <td className="text-right mono sev-low font-semibold">{j.low_count || "-"}</td>
                <td className="text-[10px] text-muted">
                  {j.finished_at ? new Date(j.finished_at).toLocaleString("ko-KR") : "-"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {totalFindings > 0 && (
        <div className="card text-center p-3">
          <div className="text-xs mb-2">상세 취약점은 [취약점 관리] 화면에서 확인 가능</div>
          <button onClick={() => navigate("/security/findings")} className="btn-primary">
            취약점 관리로 이동 →
          </button>
        </div>
      )}
    </div>
  );
}

function SumCard({ label, value, cls }: { label: string; value: number; cls: string }) {
  return (
    <div className="rounded p-2 text-center bg-surface border border-border">
      <div className={`text-[10px] uppercase tracking-wider ${cls}`}>{label}</div>
      <div className={`text-xl font-bold tabular-nums ${cls}`}>{value.toLocaleString()}</div>
    </div>
  );
}
