/**
 * AI 분석 워크스페이스 - 거래 1개의 룰 기반 findings + LLM 자세히 보기.
 *
 * v3.25.1 - 좌측 컴팩트 + 스마트 필터/정렬/그룹화/검색.
 *
 * 변경:
 *   - 좌측 1줄 리스트 (3줄 카드 → 1줄)
 *   - Severity / Category 컬럼 헤더 다중 선택 (체크박스 드롭다운)
 *   - Group By selectbox (없음 / 카테고리 / 심각도)
 *   - 컬럼 헤더 클릭 정렬 (Title)
 *   - 상단 검색 박스 (제목 / 룰명)
 *   - 통계 카테고리별 표시 + 클릭 필터
 *   - ACSD_ 접두사 표시 제거 (본부장님 환경)
 */
import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { useParams, useNavigate } from "react-router-dom";
import {
  Brain, ArrowLeft, AlertTriangle, AlertCircle, Info,
  Activity, Database, Code, FileText, Layers,
  CheckCircle2, XCircle, AlertOctagon, Sparkles, RefreshCw,
  ChevronRight, ChevronDown, Trash2, Search, Filter,
  ArrowUp, ArrowDown, ArrowUpDown, ListChecks, Wand2,
} from "lucide-react";
import api from "../../api/client";
import BadQueryPanel from "./BadQueryPanel";


interface Finding {
  id: number;
  file_id: number;
  rule_id: string;
  severity: "critical" | "warning" | "info";
  category: string;
  title: string;
  description: string;
  evidence: any;
  recommendation: string;
  llm_explanation: string | null;
  llm_model: string | null;
  llm_explained_at: string | null;
  llm_duration_ms: number | null;
  has_llm: boolean;
  created_at: string;
  feedback?: {
    id: number;
    action: "confirm" | "ignore" | "wrong";
    comment: string | null;
  } | null;
}

interface AnalyzeResult {
  file_id: number;
  filename?: string;
  findings: Finding[];
  health_score: number;
  summary: { total: number; critical: number; warning: number; info: number };
  error?: string;
}


const SEVERITY_COLORS: Record<string, string> = {
  critical: "rgb(220 38 38)",
  warning:  "rgb(217 119 6)",
  info:     "rgb(37 99 235)",
};

const SEVERITY_LABELS: Record<string, string> = {
  critical: "심각",
  warning: "경고",
  info: "참고",
};

const CATEGORY_ICONS: Record<string, any> = {
  performance: Activity,
  data:        Database,
  code:        Code,
  transaction: Layers,
};

const CATEGORY_LABELS: Record<string, string> = {
  performance: "성능",
  data:        "데이터",
  code:        "코드",
  transaction: "트랜잭션",
};

const ALL_SEVERITIES = ["critical", "warning", "info"] as const;
const ALL_CATEGORIES = ["performance", "data", "code", "transaction"] as const;


// ACSD_ 접두사 제거 (본부장님 환경)
function cleanTitle(title: string): string {
  if (!title) return "";
  return title.replace(/ACSD_/g, "");
}


type SortKey = "title" | "severity" | "none";
type GroupBy = "none" | "category" | "severity";

export default function AdvisorWorkspace() {
  const { fileId } = useParams<{ fileId: string }>();
  const navigate = useNavigate();
  
  const [data, setData] = useState<AnalyzeResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(null);

  // v3.25.8 - 상단 탭 (findings 기존 / bad-queries 신규)
  const [activeTab, setActiveTab] = useState<"findings" | "bad-queries">("findings");
  
  // v3.25.6 - 큰 파일 분석 시 진행 시간 표시
  const [elapsedSec, setElapsedSec] = useState(0);
  useEffect(() => {
    if (!loading) { setElapsedSec(0); return; }
    const startTs = Date.now();
    const t = setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - startTs) / 1000));
    }, 1000);
    return () => clearInterval(t);
  }, [loading]);
  
  const [selectedSeverities, setSelectedSeverities] = useState<Set<string>>(
    new Set(ALL_SEVERITIES)
  );
  const [selectedCategories, setSelectedCategories] = useState<Set<string>>(
    new Set(ALL_CATEGORIES)
  );
  const [searchQ, setSearchQ] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("severity");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [groupBy, setGroupBy] = useState<GroupBy>("category");
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set());
  // v3.25.7 - 첫 진입 시 모든 그룹을 닫힌 상태로 (본부장님: "펼치니 너무 복잡해 보여")
  // - 사용자가 한 번이라도 토글 하면 그 후로는 사용자 의도 존중 (덮어쓰지 않음)
  const [groupsInitialized, setGroupsInitialized] = useState(false);
  
  
  const loadAnalysis = useCallback(async () => {
    if (!fileId) return;
    setLoading(true);
    setError(null);
    try {
      // v3.25.6 - 100MB+ 큰 파일 분석은 30초 넘길 수 있음. 5분으로 (다른 라우트와 일관)
      const { data: result } = await api.post<AnalyzeResult>(
        `/advisor/analyze/${fileId}`,
        null,
        { timeout: 300000 }   // 5분
      );
      setData(result);
      if (result.error) setError(result.error);
      if (result.findings.length > 0 && !selectedId) {
        setSelectedId(result.findings[0].id);
      }
    } catch (e: any) {
      setError(e?.response?.data?.detail || e?.message || "분석 실패");
    } finally {
      setLoading(false);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fileId]);
  
  useEffect(() => { loadAnalysis(); }, [loadAnalysis]);
  
  
  async function handleResetAnalysis() {
    if (!fileId) return;
    if (!confirm("이 거래의 모든 AI 분석 결과 + 피드백을 삭제하고 다시 분석합니다. 진행할까요?")) return;
    setLoading(true);
    setSelectedId(null);
    try {
      // v3.25.6 - 큰 파일은 cascade 삭제도 시간 걸릴 수 있음 (1분)
      await api.delete(`/advisor/analyze/${fileId}`, { timeout: 60000 });
      await loadAnalysis();
    } catch (e: any) {
      alert(`재분석 실패: ${e?.response?.data?.detail || e?.message}`);
      setLoading(false);
    }
  }
  
  
  const filteredFindings = useMemo(() => {
    if (!data) return [];
    let result = data.findings;
    
    if (selectedSeverities.size < ALL_SEVERITIES.length) {
      result = result.filter(f => selectedSeverities.has(f.severity));
    }
    if (selectedCategories.size < ALL_CATEGORIES.length) {
      result = result.filter(f => selectedCategories.has(f.category));
    }
    if (searchQ.trim()) {
      const q = searchQ.trim().toLowerCase();
      result = result.filter(f =>
        f.title.toLowerCase().includes(q) ||
        f.rule_id.toLowerCase().includes(q) ||
        (f.description || "").toLowerCase().includes(q)
      );
    }
    
    if (sortKey !== "none") {
      const dir = sortDir === "asc" ? 1 : -1;
      const sevOrder: Record<string, number> = { critical: 0, warning: 1, info: 2 };
      result = [...result].sort((a, b) => {
        if (sortKey === "title") {
          return cleanTitle(a.title).localeCompare(cleanTitle(b.title)) * dir;
        }
        if (sortKey === "severity") {
          return ((sevOrder[a.severity] ?? 99) - (sevOrder[b.severity] ?? 99)) * dir;
        }
        return 0;
      });
    }
    
    return result;
  }, [data, selectedSeverities, selectedCategories, searchQ, sortKey, sortDir]);
  
  
  const groupedFindings = useMemo(() => {
    if (groupBy === "none") {
      return [{ key: "all", label: "", findings: filteredFindings }];
    }
    
    const groups: Map<string, Finding[]> = new Map();
    for (const f of filteredFindings) {
      const key = groupBy === "category" ? f.category : f.severity;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(f);
    }
    
    const order = groupBy === "severity"
      ? ["critical", "warning", "info"]
      : ["performance", "data", "code", "transaction"];
    
    const result = order
      .filter(k => groups.has(k))
      .map(k => ({
        key: k,
        label: groupBy === "category"
          ? (CATEGORY_LABELS[k] || k)
          : (SEVERITY_LABELS[k] || k),
        findings: groups.get(k)!,
      }));
    
    // 미정의 키 (예외)
    Array.from(groups.keys())
      .filter(k => !order.includes(k))
      .forEach(k => result.push({ key: k, label: k, findings: groups.get(k)! }));
    
    return result;
  }, [filteredFindings, groupBy]);
  
  // v3.25.7 - groupedFindings가 처음 만들어졌을 때 (data 로드 직후) 모든 그룹 닫힘으로
  //   본부장님: "코드와 다른것도 마찬가지 펼치지 말고 창이 열리면 닫아 놓자 펼치니 너무 복잡해 보여"
  //   data 로드 직후 1회만 동작 (사용자가 토글하기 전에 덮어쓰지 않게 groupsInitialized 가드)
  useEffect(() => {
    if (data && !groupsInitialized && groupedFindings.length > 0) {
      const allKeys = groupedFindings.map(g => g.key);
      setCollapsedGroups(new Set(allKeys));
      setGroupsInitialized(true);
    }
  }, [data, groupedFindings, groupsInitialized]);
  
  // v3.25.7 - groupBy 바꿀 때마다 다시 모든 그룹 닫힘으로 (그룹 키가 달라지므로)
  useEffect(() => {
    if (data && groupedFindings.length > 0) {
      const allKeys = groupedFindings.map(g => g.key);
      setCollapsedGroups(new Set(allKeys));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupBy]);
  
  
  const stats = useMemo(() => {
    const byCategory: Record<string, number> = {};
    const bySeverity: Record<string, number> = {};
    if (!data) return { byCategory, bySeverity };
    for (const f of data.findings) {
      byCategory[f.category] = (byCategory[f.category] || 0) + 1;
      bySeverity[f.severity] = (bySeverity[f.severity] || 0) + 1;
    }
    return { byCategory, bySeverity };
  }, [data]);
  
  
  const selectedFinding = useMemo(() => {
    if (!data || !selectedId) return null;
    return data.findings.find(f => f.id === selectedId) || null;
  }, [data, selectedId]);
  
  
  function toggleSeverityFilter(sev: string) {
    setSelectedSeverities(prev => {
      const next = new Set(prev);
      if (next.size === ALL_SEVERITIES.length) return new Set([sev]);
      if (next.size === 1 && next.has(sev)) return new Set(ALL_SEVERITIES);
      if (next.has(sev)) next.delete(sev); else next.add(sev);
      if (next.size === 0) return new Set(ALL_SEVERITIES);
      return next;
    });
  }
  
  function toggleCategoryFilter(cat: string) {
    setSelectedCategories(prev => {
      const next = new Set(prev);
      if (next.size === ALL_CATEGORIES.length) return new Set([cat]);
      if (next.size === 1 && next.has(cat)) return new Set(ALL_CATEGORIES);
      if (next.has(cat)) next.delete(cat); else next.add(cat);
      if (next.size === 0) return new Set(ALL_CATEGORIES);
      return next;
    });
  }
  
  function toggleGroup(key: string) {
    setCollapsedGroups(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  }
  
  
  if (loading) {
    return (
      <div className="p-8 text-center">
        <RefreshCw size={32} className="mx-auto mb-3 animate-spin"
          style={{ color: "rgb(79 70 229)" }} />
        <div className="font-bold">AI 분석 중...</div>
        <div className="text-xs text-muted mt-1">
          룰 기반 1차 분석
          {elapsedSec > 0 && (
            <span className="ml-1 tabular-nums">({elapsedSec}초 경과)</span>
          )}
        </div>
        {/* v3.25.6 - 큰 파일은 시간 걸리므로 안내 (15초+) */}
        {elapsedSec >= 15 && (
          <div className="text-xs text-warning mt-2 max-w-md mx-auto">
            큰 파일(100MB+)은 1~3분까지 걸릴 수 있습니다. 최대 5분 대기.
          </div>
        )}
      </div>
    );
  }
  
  if (error && !data?.findings.length) {
    return (
      <div className="p-8 text-center">
        <AlertTriangle size={48} className="mx-auto text-warning mb-3" />
        <div className="font-bold text-lg mb-1">분석 결과 없음</div>
        <div className="text-muted mb-4">{error}</div>
        <button onClick={() => navigate(-1)} className="btn-ghost flex items-center gap-1 mx-auto">
          <ArrowLeft size={14} /> 돌아가기
        </button>
      </div>
    );
  }
  
  if (!data) return null;
  
  return (
    <div className="flex flex-col h-full" style={{ minHeight: "calc(100vh - 60px)" }}>
      {/* 헤더 */}
      <div className="border-b border-border bg-surface px-4 py-2.5">
        <div className="flex items-center gap-3 mb-2">
          <button onClick={() => navigate(-1)} className="btn-ghost p-1.5" title="돌아가기">
            <ArrowLeft size={16} />
          </button>
          <Brain size={20} style={{ color: "rgb(79 70 229)" }} />
          <div>
            <div className="font-bold text-sm">AI 분석</div>
            <div className="text-xs text-muted">{data.filename || `file_id=${fileId}`}</div>
          </div>
          <HealthScore score={data.health_score} />
          <button onClick={handleResetAnalysis}
            className="ml-auto btn-ghost flex items-center gap-1 text-xs"
            title="재분석 (모든 결과 삭제)">
            <Trash2 size={12} /> 재분석
          </button>
        </div>
        
        {/* 통계 + 검색 + 그룹 */}
        <div className="flex items-center gap-3 flex-wrap">
          {/* 카테고리 통계 */}
          <div className="flex items-center gap-1">
            <span className="text-xs text-muted mr-1">카테고리:</span>
            {ALL_CATEGORIES.map(c => {
              const count = stats.byCategory[c] || 0;
              const Icon = CATEGORY_ICONS[c];
              const isOnlyOne = selectedCategories.size === 1 && selectedCategories.has(c);
              return (
                <button key={c}
                  onClick={() => toggleCategoryFilter(c)}
                  disabled={count === 0}
                  className={`px-2 py-0.5 rounded text-xs flex items-center gap-1 transition-colors ${
                    count === 0 ? "opacity-30 cursor-not-allowed" :
                    isOnlyOne ? "ring-2 ring-brand bg-brand/10" :
                    selectedCategories.has(c) ? "hover:bg-surface2" : "opacity-40 hover:opacity-100"
                  }`}
                  title={count > 0 ? `${CATEGORY_LABELS[c]} ${count}건 (클릭하여 필터)` : "없음"}>
                  <Icon size={11} />
                  <span>{CATEGORY_LABELS[c]}</span>
                  <span className="font-bold tabular-nums">{count}</span>
                </button>
              );
            })}
          </div>
          
          <div className="w-px h-5 bg-border" />
          
          {/* 심각도 통계 */}
          <div className="flex items-center gap-1">
            <span className="text-xs text-muted mr-1">심각도:</span>
            {ALL_SEVERITIES.map(s => {
              const count = stats.bySeverity[s] || 0;
              const isOnlyOne = selectedSeverities.size === 1 && selectedSeverities.has(s);
              return (
                <button key={s}
                  onClick={() => toggleSeverityFilter(s)}
                  disabled={count === 0}
                  className={`px-2 py-0.5 rounded text-xs flex items-center gap-1 transition-colors ${
                    count === 0 ? "opacity-30 cursor-not-allowed" :
                    selectedSeverities.has(s) ? "hover:bg-surface2" : "opacity-40 hover:opacity-100"
                  }`}
                  style={isOnlyOne ? {
                    background: `${SEVERITY_COLORS[s]}15`,
                    boxShadow: `0 0 0 2px ${SEVERITY_COLORS[s]}`,
                    color: SEVERITY_COLORS[s],
                    fontWeight: 700,
                  } : undefined}
                  title={count > 0 ? `${SEVERITY_LABELS[s]} ${count}건 (클릭하여 필터)` : "없음"}>
                  <span className="w-2 h-2 rounded-full"
                    style={{ background: SEVERITY_COLORS[s] }} />
                  <span>{SEVERITY_LABELS[s]}</span>
                  <span className="font-bold tabular-nums">{count}</span>
                </button>
              );
            })}
          </div>
          
          <div className="ml-auto flex items-center gap-2">
            <div className="relative">
              <Search size={11} className="absolute left-2 top-1/2 -translate-y-1/2 text-muted" />
              <input type="text"
                value={searchQ}
                onChange={(e) => setSearchQ(e.target.value)}
                placeholder="제목/룰명 검색..."
                className="input text-xs"
                style={{ width: 200, height: 26, paddingLeft: 26 }}
              />
              {searchQ && (
                <button onClick={() => setSearchQ("")}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-muted hover:text-text">
                  <XCircle size={11} />
                </button>
              )}
            </div>
            
            <div className="flex items-center gap-1 text-xs">
              <span className="text-muted">그룹:</span>
              <select value={groupBy}
                onChange={(e) => setGroupBy(e.target.value as GroupBy)}
                className="input text-xs"
                style={{ height: 26, padding: "0 6px" }}>
                <option value="category">카테고리</option>
                <option value="severity">심각도</option>
                <option value="none">없음</option>
              </select>
            </div>
          </div>
        </div>
      </div>
      
      {/* v3.25.8 - 상단 탭 (Findings / BadQuery) */}
      <div className="flex items-center gap-0 border-b-2 border-border bg-surface2/30 px-2 flex-shrink-0">
        <TabButton
          active={activeTab === "findings"}
          onClick={() => setActiveTab("findings")}
          icon={Brain}
          label="Findings"
          count={data.findings.length}
        />
        <TabButton
          active={activeTab === "bad-queries"}
          onClick={() => setActiveTab("bad-queries")}
          icon={Wand2}
          label="BadQuery 튜닝"
          color="rgb(79 70 229)"
        />
      </div>
      
      {/* 본문 분기: Findings 탭 또는 BadQuery 탭 */}
      {activeTab === "bad-queries" ? (
        <div className="flex-1 overflow-hidden">
          <BadQueryPanel fileId={parseInt(fileId || "0")} />
        </div>
      ) : (
      <>
      {/* 본문: 좌측 1줄 + 우측 상세 */}
      <div className="flex-1 flex overflow-hidden">
        <div className="border-r border-border flex flex-col"
          style={{ width: 480, flexShrink: 0 }}>
          {/* 컬럼 헤더 */}
          <div className="px-2 py-1.5 border-b-2 border-border bg-surface2/40
            flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-muted
            flex-shrink-0">
            <ColumnHeaderFilter
              label="심각도"
              options={ALL_SEVERITIES.map(s => ({
                value: s, label: SEVERITY_LABELS[s], count: stats.bySeverity[s] || 0,
                color: SEVERITY_COLORS[s],
              }))}
              selected={selectedSeverities}
              onChange={setSelectedSeverities}
              width={60}
            />
            <ColumnHeaderFilter
              label="분류"
              options={ALL_CATEGORIES.map(c => ({
                value: c, label: CATEGORY_LABELS[c], count: stats.byCategory[c] || 0,
              }))}
              selected={selectedCategories}
              onChange={setSelectedCategories}
              width={60}
            />
            <ColumnHeaderSort
              label="제목"
              active={sortKey === "title"}
              dir={sortKey === "title" ? sortDir : null}
              onClick={() => {
                if (sortKey === "title") setSortDir(d => d === "asc" ? "desc" : "asc");
                else { setSortKey("title"); setSortDir("asc"); }
              }}
              flex
            />
            <span className="w-12 text-right">상태</span>
          </div>
          
          {/* 리스트 */}
          <div className="flex-1 overflow-y-auto">
            {filteredFindings.length === 0 ? (
              <div className="p-8 text-center">
                <CheckCircle2 size={32} className="mx-auto text-success mb-2 opacity-60" />
                <div className="text-sm text-muted">
                  {data.findings.length === 0
                    ? "발견된 문제가 없습니다"
                    : "필터 조건에 맞는 항목 없음"}
                </div>
                {data.findings.length > 0 && (
                  <button onClick={() => {
                    setSelectedSeverities(new Set(ALL_SEVERITIES));
                    setSelectedCategories(new Set(ALL_CATEGORIES));
                    setSearchQ("");
                  }} className="btn-ghost text-xs mt-2">
                    필터 초기화
                  </button>
                )}
              </div>
            ) : (
              groupedFindings.map(g => {
                const collapsed = collapsedGroups.has(g.key);
                return (
                  <div key={g.key}>
                    {groupBy !== "none" && (
                      <button onClick={() => toggleGroup(g.key)}
                        className="w-full px-2 py-1 flex items-center gap-1.5 text-xs
                          font-bold bg-surface2/40 hover:bg-surface2/70 border-b border-border
                          sticky top-0 z-[5]">
                        {collapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
                        <span>{g.label}</span>
                        <span className="text-muted font-normal">
                          ({g.findings.length}건)
                        </span>
                      </button>
                    )}
                    {!collapsed && g.findings.map(f => (
                      <CompactRow key={f.id}
                        finding={f}
                        selected={selectedId === f.id}
                        onClick={() => setSelectedId(f.id)}
                      />
                    ))}
                  </div>
                );
              })
            )}
          </div>
          
          {/* 푸터 */}
          <div className="border-t border-border px-2 py-1 bg-surface2/30 text-xs text-muted flex-shrink-0">
            {filteredFindings.length === data.findings.length
              ? `전체 ${data.findings.length}건`
              : `${filteredFindings.length} / ${data.findings.length}건`}
          </div>
        </div>
        
        {/* 우측 */}
        <div className="flex-1 overflow-y-auto">
          {selectedFinding ? (
            <FindingDetail
              finding={selectedFinding}
              onUpdate={(updated) => {
                setData(d => d ? {
                  ...d,
                  findings: d.findings.map(f => f.id === updated.id ? updated : f),
                } : d);
              }}
              fileId={parseInt(fileId || "0")}
            />
          ) : (
            <div className="p-8 text-center text-muted">
              <Brain size={32} className="mx-auto mb-2 opacity-40" />
              좌측에서 finding을 선택하세요
            </div>
          )}
        </div>
      </div>
      </>
      )}
    </div>
  );
}


// ============================================================
// v3.25.8 - 상단 탭 버튼
// ============================================================
function TabButton({ active, onClick, icon: Icon, label, count, color }: {
  active: boolean;
  onClick: () => void;
  icon: any;
  label: string;
  count?: number;
  color?: string;
}) {
  const c = color || "rgb(13 148 136)";
  return (
    <button
      onClick={onClick}
      className="px-3 py-2 text-xs font-bold inline-flex items-center gap-1.5 border-b-2 transition-colors"
      style={{
        borderColor: active ? c : "transparent",
        color: active ? c : "rgb(var(--c-muted))",
      }}
    >
      <Icon size={12} /> {label}
      {count !== undefined && (
        <span className="text-[10px] font-normal opacity-70">({count})</span>
      )}
    </button>
  );
}


// ============================================================
// 1줄 컴팩트 행
// ============================================================
function CompactRow({ finding, selected, onClick }: {
  finding: Finding;
  selected: boolean;
  onClick: () => void;
}) {
  const color = SEVERITY_COLORS[finding.severity];
  
  let feedbackIcon = null;
  if (finding.feedback) {
    if (finding.feedback.action === "confirm") feedbackIcon = <CheckCircle2 size={11} className="text-success" />;
    else if (finding.feedback.action === "ignore") feedbackIcon = <ChevronRight size={11} className="text-muted" />;
    else if (finding.feedback.action === "wrong") feedbackIcon = <XCircle size={11} className="text-danger" />;
  }
  
  const Icon = CATEGORY_ICONS[finding.category] || Code;
  
  return (
    <button onClick={onClick}
      className={`w-full px-2 py-1 flex items-center gap-2 text-xs border-b border-border/50
        transition-colors ${selected ? "bg-brand/10" : "hover:bg-surface2/40"}`}
      style={selected ? { borderLeft: `3px solid ${color}` } : { borderLeft: "3px solid transparent" }}
      title={cleanTitle(finding.title)}>
      <span className="flex items-center gap-1" style={{ width: 52, flexShrink: 0 }}>
        <span className="w-1.5 h-1.5 rounded-full flex-shrink-0"
          style={{ background: color }} />
        <span className="font-bold uppercase text-[9px]" style={{ color }}>
          {finding.severity.slice(0, 4)}
        </span>
      </span>
      
      <span className="flex items-center gap-1" style={{ width: 52, flexShrink: 0 }}>
        <Icon size={11} className="text-muted flex-shrink-0" />
        <span className="text-[10px] text-muted truncate">
          {CATEGORY_LABELS[finding.category] || finding.category}
        </span>
      </span>
      
      <span className="flex-1 truncate text-left font-medium" style={{ minWidth: 0 }}>
        {cleanTitle(finding.title)}
      </span>
      
      <span className="flex items-center gap-1 justify-end flex-shrink-0" style={{ width: 48 }}>
        {finding.has_llm && (
          <Sparkles size={10} style={{ color: "rgb(79 70 229)" }} />
        )}
        {feedbackIcon}
      </span>
    </button>
  );
}


// ============================================================
// 컬럼 헤더 - 다중 선택 필터
// ============================================================
function ColumnHeaderFilter({ label, options, selected, onChange, width }: {
  label: string;
  options: Array<{ value: string; label: string; count: number; color?: string }>;
  selected: Set<string>;
  onChange: (next: Set<string>) => void;
  width: number;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  
  useEffect(() => {
    if (!open) return;
    function onDocClick(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [open]);
  
  const allOn = selected.size === options.length;
  const filtered = !allOn;
  
  function toggle(v: string) {
    const next = new Set(selected);
    if (next.has(v)) next.delete(v); else next.add(v);
    if (next.size === 0) onChange(new Set(options.map(o => o.value)));
    else onChange(next);
  }
  
  return (
    <div className="relative" ref={ref} style={{ width }}>
      <button onClick={() => setOpen(o => !o)}
        className={`w-full flex items-center gap-1 px-1 py-0.5 rounded ${
          filtered ? "bg-brand/10 text-brand" : "hover:bg-surface2"
        }`}>
        <Filter size={10} />
        <span className="text-[10px] truncate">{label}</span>
        {filtered && <span className="text-[8px] font-bold">●</span>}
      </button>
      
      {open && (
        <div className="absolute top-full left-0 mt-1 z-50 rounded-lg border border-border
          bg-surface shadow-2xl py-1 min-w-[180px]">
          <div className="px-2 py-1 border-b border-border flex items-center justify-between">
            <span className="text-[10px] font-bold uppercase text-muted">{label} 필터</span>
            <button onClick={() => onChange(new Set(options.map(o => o.value)))}
              className="text-[10px] text-brand hover:underline">전체</button>
          </div>
          {options.map(opt => (
            <div key={opt.value}
              className="flex items-center gap-2 px-2 py-1 hover:bg-surface2/50 group">
              <input type="checkbox"
                checked={selected.has(opt.value)}
                onChange={() => toggle(opt.value)}
                className="cursor-pointer"
              />
              {opt.color && (
                <span className="w-2 h-2 rounded-full" style={{ background: opt.color }} />
              )}
              <span className="text-xs flex-1">{opt.label}</span>
              <span className="text-[10px] text-muted tabular-nums">{opt.count}</span>
              <button onClick={() => onChange(new Set([opt.value]))}
                className="text-[9px] text-muted hover:text-brand opacity-0 group-hover:opacity-100"
                title="이것만 보기">
                only
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}


// ============================================================
// 컬럼 헤더 - 정렬
// ============================================================
function ColumnHeaderSort({ label, active, dir, onClick, flex }: {
  label: string;
  active: boolean;
  dir: "asc" | "desc" | null;
  onClick: () => void;
  flex?: boolean;
}) {
  return (
    <button onClick={onClick}
      className={`flex items-center gap-1 px-1 py-0.5 rounded
        ${flex ? "flex-1 min-w-0" : ""}
        ${active ? "text-brand" : "hover:bg-surface2"}`}>
      <span className="text-[10px] truncate">{label}</span>
      {active && dir === "asc" && <ArrowUp size={10} />}
      {active && dir === "desc" && <ArrowDown size={10} />}
      {!active && <ArrowUpDown size={10} className="opacity-30" />}
    </button>
  );
}


function HealthScore({ score }: { score: number }) {
  let color = "rgb(13 148 136)";
  let label = "양호";
  if (score < 50) { color = "rgb(220 38 38)"; label = "주의"; }
  else if (score < 75) { color = "rgb(217 119 6)"; label = "보통"; }
  
  return (
    <div className="flex items-center gap-2 px-2 py-1 rounded border-2"
      style={{ borderColor: color, background: `${color}10` }}>
      <Sparkles size={12} style={{ color }} />
      <span className="font-bold tabular-nums" style={{ color, fontSize: 14 }}>
        {score}
      </span>
      <span className="text-[10px] text-muted">/ 100</span>
      <span className="text-[10px] font-semibold" style={{ color }}>{label}</span>
    </div>
  );
}


// ============================================================
// FindingDetail
// ============================================================
function FindingDetail({ finding, onUpdate, fileId }: {
  finding: Finding;
  onUpdate: (f: Finding) => void;
  fileId: number;
}) {
  const color = SEVERITY_COLORS[finding.severity];
  const [llmLoading, setLlmLoading] = useState(false);
  const [llmError, setLlmError] = useState<string | null>(null);
  const [feedbackComment, setFeedbackComment] = useState("");
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  
  
  async function handleExplain() {
    setLlmLoading(true);
    setLlmError(null);
    try {
      // v3.25.6 - LLM (Gemma 27B) 호출은 길어질 수 있음. 3분
      const { data } = await api.post(`/advisor/explain/${finding.id}`,
        null, { timeout: 180000 });
      if (data.ok) {
        onUpdate({
          ...finding,
          llm_explanation: data.explanation,
          llm_model: data.model,
          llm_explained_at: data.explained_at || new Date().toISOString(),
          llm_duration_ms: data.duration_ms,
          has_llm: true,
        });
      } else {
        setLlmError(data.error || "LLM 호출 실패");
      }
    } catch (e: any) {
      setLlmError(e?.response?.data?.detail || e?.message || "호출 실패");
    } finally {
      setLlmLoading(false);
    }
  }
  
  
  async function handleFeedback(action: "confirm" | "ignore" | "wrong") {
    try {
      const { data } = await api.post(`/advisor/feedback/${finding.id}`, {
        action,
        comment: feedbackComment || null,
      });
      onUpdate({ ...finding, feedback: data });
      setFeedbackOpen(false);
      setFeedbackComment("");
    } catch (e: any) {
      alert(`피드백 저장 실패: ${e?.response?.data?.detail || e?.message}`);
    }
  }
  
  return (
    <div className="p-4 space-y-4">
      <div className="border-l-4 pl-3 py-1" style={{ borderColor: color }}>
        <div className="flex items-center gap-2 mb-1">
          <span className="px-2 py-0.5 rounded text-xs font-bold uppercase tracking-wide text-white"
            style={{ background: color }}>
            {finding.severity}
          </span>
          <span className="text-xs text-muted">
            {CATEGORY_LABELS[finding.category] || finding.category} / {finding.rule_id}
          </span>
        </div>
        <h2 className="font-bold text-base">{cleanTitle(finding.title)}</h2>
      </div>
      
      <Section icon={FileText} title="설명">
        <pre className="text-sm whitespace-pre-wrap font-sans leading-relaxed">
          {cleanTitle(finding.description || "")}
        </pre>
      </Section>
      
      {finding.evidence && Object.keys(finding.evidence).length > 0 && (
        <Section icon={Database} title="근거">
          <pre className="text-xs bg-surface2/50 p-2 rounded mono overflow-x-auto"
            style={{ maxHeight: 200 }}>
            {JSON.stringify(finding.evidence, null, 2).replace(/ACSD_/g, "")}
          </pre>
        </Section>
      )}
      
      {finding.recommendation && (
        <Section icon={Sparkles} title="룰 기반 권고">
          <pre className="text-sm whitespace-pre-wrap font-sans leading-relaxed">
            {cleanTitle(finding.recommendation)}
          </pre>
        </Section>
      )}
      
      <Section icon={Brain} title="AI 자세히 설명" iconColor="rgb(79 70 229)">
        {finding.llm_explanation ? (
          <>
            <div className="text-xs text-muted mb-2 flex items-center gap-2">
              <span>모델: <code>{finding.llm_model}</code></span>
              {finding.llm_duration_ms && <span>· {finding.llm_duration_ms}ms</span>}
              {finding.llm_explained_at && (
                <span>· {new Date(finding.llm_explained_at).toLocaleString()}</span>
              )}
            </div>
            <div className="text-sm whitespace-pre-wrap leading-relaxed prose prose-sm max-w-none">
              {finding.llm_explanation}
            </div>
          </>
        ) : (
          <div>
            <button onClick={handleExplain} disabled={llmLoading}
              className="btn-primary flex items-center gap-1.5"
              style={{ background: "rgb(79 70 229)" }}>
              {llmLoading ? (
                <><RefreshCw size={14} className="animate-spin" /> AI 분석 중... (10~30초)</>
              ) : (
                <><Sparkles size={14} /> AI에게 자세히 물어보기</>
              )}
            </button>
            {llmError && (
              <div className="mt-2 p-2 rounded bg-danger/10 border border-danger/30 text-sm">
                <div className="font-semibold text-danger">호출 실패</div>
                <div className="text-xs text-muted mt-1">{llmError}</div>
                <div className="text-xs text-muted mt-1">
                  관리자에게 [시스템 설정 → AI 관리] 확인 요청 필요.
                </div>
              </div>
            )}
            <div className="text-xs text-muted mt-2">
              Ollama가 별도 서버에서 동작 중일 때만 가능. 캐시되어 두 번째부터 즉시 표시.
            </div>
          </div>
        )}
      </Section>
      
      <Section icon={CheckCircle2} title="피드백">
        {finding.feedback ? (
          <div className="flex items-center gap-2">
            {finding.feedback.action === "confirm" && (
              <span className="text-success font-semibold flex items-center gap-1">
                <CheckCircle2 size={14} /> 확인됨
              </span>
            )}
            {finding.feedback.action === "ignore" && (
              <span className="text-muted font-semibold flex items-center gap-1">
                <ChevronRight size={14} /> 무시됨
              </span>
            )}
            {finding.feedback.action === "wrong" && (
              <span className="text-danger font-semibold flex items-center gap-1">
                <XCircle size={14} /> 오탐
              </span>
            )}
            {finding.feedback.comment && (
              <span className="text-xs text-muted">— "{finding.feedback.comment}"</span>
            )}
            <button onClick={() => setFeedbackOpen(true)}
              className="ml-auto btn-ghost text-xs">수정</button>
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <button onClick={() => handleFeedback("confirm")}
              className="btn-ghost text-success flex items-center gap-1 text-xs">
              <CheckCircle2 size={14} /> 확인 (정확)
            </button>
            <button onClick={() => handleFeedback("ignore")}
              className="btn-ghost text-muted flex items-center gap-1 text-xs">
              <ChevronRight size={14} /> 무시 (이미 알고 있음)
            </button>
            <button onClick={() => handleFeedback("wrong")}
              className="btn-ghost text-danger flex items-center gap-1 text-xs">
              <XCircle size={14} /> 오탐 (잘못된 발견)
            </button>
          </div>
        )}
        
        {feedbackOpen && (
          <div className="mt-2 space-y-2">
            <textarea
              value={feedbackComment}
              onChange={(e) => setFeedbackComment(e.target.value)}
              placeholder="코멘트 (선택)"
              className="input w-full text-sm"
              rows={2}
            />
            <div className="flex gap-2">
              <button onClick={() => handleFeedback("confirm")} className="btn-ghost text-xs">확인</button>
              <button onClick={() => handleFeedback("ignore")} className="btn-ghost text-xs">무시</button>
              <button onClick={() => handleFeedback("wrong")} className="btn-ghost text-xs">오탐</button>
              <button onClick={() => setFeedbackOpen(false)} className="btn-ghost text-xs ml-auto">취소</button>
            </div>
          </div>
        )}
      </Section>
    </div>
  );
}


function Section({ icon: Icon, title, iconColor, children }: {
  icon: any; title: string; iconColor?: string; children: React.ReactNode;
}) {
  return (
    <div>
      <div className="flex items-center gap-1.5 mb-1.5 pb-1 border-b border-border/40">
        <Icon size={13} style={{ color: iconColor || "rgb(var(--c-muted))" }} />
        <span className="text-xs font-bold uppercase tracking-wider text-muted">
          {title}
        </span>
      </div>
      {children}
    </div>
  );
}
