/**
 * 계층 III - 비즈니스 트리 + 개발자 인사이트 (v0.95).
 *
 * 화면 구성:
 *   ┌─ 좌측 (55%): 비즈니스 컴포넌트 트리 ┬─ 우측 (45%): 4개 탭 ─────────┐
 *   │ ✓ ACSD_일자조회      [공통] 1ms    │ [상세] [핫스팟] [N+1] [요약]  │
 *   │   ✓ ACSD_일자기본상세조회 [SQL]     │                              │
 *   │ ✓ ACSD_렌터카계약변경등록  30ms    │  - 비즈니스 분류              │
 *   │   ...                              │  - 자바 구현                  │
 *   │                                    │  - 결과 / 실행 정보            │
 *   │                                    │  - 관련 SQL                   │
 *   └────────────────────────────────────┴───────────────────────────────┘
 */
import { useState, useMemo, useEffect, useRef } from "react";
import {
  ChevronRight, ChevronDown, Activity, Database, Code,
  CheckCircle2, XCircle, Box, Layers, Zap, Repeat, BarChart3, AlertTriangle,
  GitBranch, Search, X
} from "lucide-react";
import DraggableWindow from "./DraggableWindow";
import { copyToClipboard } from "../utils/clipboardUtils";
import api from "../api/client";

interface Operation {
  id: number;
  seq: number;
  depth: number;
  parent_seq: number | null;
  model_root: string | null;
  logical_path: string | null;
  domain: string | null;
  category: string | null;
  subcategory: string | null;
  component: string | null;
  operation_name: string | null;
  java_class: string | null;
  java_method: string | null;
  java_dto: string | null;
  start_timestamp: string | null;
  end_timestamp: string | null;
  start_line: number | null;
  end_line: number | null;
  duration_ms: number | null;
  result_status: string | null;
  result_label: string | null;
  guid?: string | null;  // v3.13 - 거래 GUID
  related_queries: any[];
  params_in?: Array<{name: string; value: string; name_kr?: string | null; value_kr?: string | null; line_no?: number; section?: string}>;
  params_out?: Array<{name: string; value: string; name_kr?: string | null; value_kr?: string | null; line_no?: number; section?: string}>;
  json_values?: Array<{line_no: number; json_text: string}>;
  multidata?: Array<{line_no: number; label: string; status: string;
    columns: string[]; columns_kr?: (string | null)[];
    rows: string[][]; truncated?: boolean; total_rows?: number}>;
}

interface Insights {
  summary: {
    total_operations: number;
    total_duration_ms: number;
    total_sql_calls: number;
    max_depth: number;
    failure_count: number;
  };
  hotspots: Array<{
    seq: number; operation_name: string; domain: string;
    duration_ms: number; depth: number; sql_count: number;
  }>;
  n_plus_1: Array<{ operation_name: string; java_method: string; count: number }>;
  domain_stats: Array<{ domain: string; count: number; total_ms: number }>;
  depth_stats: Array<{ depth: number; count: number }>;
  failures: Array<{ seq: number; operation_name: string; domain: string; result_label: string; duration_ms: number }>;
  sql_hotspots: Array<{ table: string; count: number; total_ms: number }>;
  call_graph?: Array<{
    name: string; total_calls: number; total_ms: number;
    callers: Array<{ name: string; count: number }>;
    callees: Array<{ name: string; count: number }>;
  }>;
}

interface Props {
  data: { operations: Operation[]; insights: Insights } | null;
  onClose: () => void;
  // 마인드맵 center 정보 (옵셔널)
  centerInfo?: any;
  // v3.17 - 마커 검색용 파일 id
  fileId?: number | null;
}

// v3.0 - 표시용 op 이름 헬퍼: "ACSD_고객정보조회" → "고객정보조회"
// 사용자(개발자)들이 ACSD_ 접두사를 안 보고 싶다고 함. 모든 표시 위치에서 적용.
function displayOpName(name: string | null | undefined): string {
  if (!name) return "(unnamed)";
  return name.replace(/^ACSD_/, "");
}

// 트리 노드
interface TreeNode {
  op: Operation;
  children: TreeNode[];
}

function buildTree(ops: Operation[]): TreeNode[] {
  const map: Record<number, TreeNode> = {};
  ops.forEach(o => { map[o.seq] = { op: o, children: [] }; });
  
  const roots: TreeNode[] = [];
  ops.forEach(o => {
    const node = map[o.seq];
    if (o.parent_seq !== null && map[o.parent_seq]) {
      map[o.parent_seq].children.push(node);
    } else {
      roots.push(node);
    }
  });
  return roots;
}

function nodeMatches(node: TreeNode, q: string): boolean {
  if (!q) return false;
  const lq = q.toLowerCase();
  const o = node.op;
  if (o.operation_name?.toLowerCase().includes(lq)) return true;
  if (o.component?.toLowerCase().includes(lq)) return true;
  if (o.domain?.toLowerCase().includes(lq)) return true;
  if (o.category?.toLowerCase().includes(lq)) return true;
  if (o.java_class?.toLowerCase().includes(lq)) return true;
  if (o.java_method?.toLowerCase().includes(lq)) return true;
  if (o.related_queries.some((rq: any) =>
    rq.primary_table?.toLowerCase().includes(lq) ||
    rq.statement_id?.toLowerCase().includes(lq) ||
    rq.meta?.logical_name?.toLowerCase().includes(lq) ||
    rq.meta?.owner_name?.toLowerCase().includes(lq)
  )) return true;
  return false;
}

function filterTree(roots: TreeNode[], q: string): TreeNode[] {
  if (!q) return roots;
  function visit(node: TreeNode): TreeNode | null {
    const filteredChildren = node.children.map(visit).filter((n): n is TreeNode => n !== null);
    if (nodeMatches(node, q) || filteredChildren.length > 0) {
      return { op: node.op, children: filteredChildren };
    }
    return null;
  }
  return roots.map(visit).filter((n): n is TreeNode => n !== null);
}


export default function HierarchyBusinessPopup({ data, onClose, centerInfo, fileId }: Props) {
  const operations = data?.operations || [];
  const insights = data?.insights;
  const tree = useMemo(() => buildTree(operations), [operations]);
  
  const [openMap, setOpenMap] = useState<Record<number, boolean>>(() => {
    const m: Record<number, boolean> = {};
    operations.forEach(o => { if (o.depth <= 1) m[o.seq] = true; });
    return m;
  });
  const [selectedSeq, setSelectedSeq] = useState<number | null>(
    operations.length > 0 ? operations[0].seq : null
  );
  // v2.4 - 좌측 트리에서만 강조할 노드 (selectedSeq와 별개)
  // [상세1] 카드 컴포넌트명 클릭 시 좌측 위치 표시용 - 우측 화면(selectedOp 기준)은 그대로 유지
  const [treeHighlightSeq, setTreeHighlightSeq] = useState<number | null>(null);
  // v1.2 - 노드 선택 히스토리 (뒤로가기용)
  const [selectionHistory, setSelectionHistory] = useState<number[]>([]);
  const skipHistoryRef = useRef(false);  // 뒤로가기 처리 중일 땐 push 안 함
  
  // 선택 변경 시 히스토리 push (뒤로가기 처리 중이 아닐 때만)
  function selectSeqWithHistory(seq: number | null) {
    if (seq === null) { setSelectedSeq(null); return; }
    if (selectedSeq !== null && selectedSeq !== seq && !skipHistoryRef.current) {
      setSelectionHistory(prev => [...prev, selectedSeq]);
    }
    skipHistoryRef.current = false;
    setSelectedSeq(seq);
    setTreeHighlightSeq(null);  // v2.4 - 명시적 선택 시 highlight 초기화
  }
  
  function goBack() {
    if (selectionHistory.length === 0) return;
    const prev = selectionHistory[selectionHistory.length - 1];
    setSelectionHistory(h => h.slice(0, -1));
    skipHistoryRef.current = true;
    setSelectedSeq(prev);
  }
  const [search, setSearch] = useState("");
  const [tab, setTab] = useState<"detail" | "detail2" | "hotspots" | "n_plus_1" | "call_graph" | "summary">("detail2");
  // v1.1 - 좌우 폭 조절 (% 단위)
  const [leftPct, setLeftPct] = useState<number>(33);  // v3.0 - 1/3로 시작
  const containerRef = useRef<HTMLDivElement | null>(null);
  // v1.2 - 포커스 패널 ('left' = 트리 / 'right' = 우측 패널)
  const [focusedPane, setFocusedPane] = useState<"left" | "right">("left");
  // v1.2 - [상세2] 카드별 4개 섹션 펼침 상태 (외부 제어)
  // {seq: {java: bool, in: bool, out: bool, sql: bool}}
  const [cardOpenMap, setCardOpenMap] = useState<Record<number, {java: boolean; in: boolean; out: boolean; sql: boolean}>>({});
  // v1.3 - 폴더 트리 펼침 상태 (op.seq → bool)
  const [treeFolderMap, setTreeFolderMap] = useState<Record<number, boolean>>({});
  
  // v3.17 - 마커 검색 (####, @@@@ 등 개발자 자기 표시)
  // 검색어 패턴이 "특수기호 위주(영문/한글 글자 거의 없음 + 특수기호 2자 이상)"이면 마커 모드 자동 진입
  const [markerSearchOpen, setMarkerSearchOpen] = useState(false);
  const [markerResult, setMarkerResult] = useState<{
    query: string; total_matches: number;
    groups: Array<{
      seq: number; operation_name: string | null; java_class: string | null;
      domain: string | null; depth: number; match_count: number;
      matches: Array<{ line_no: number; snippet: string; kind: string }>;
    }>;
  } | null>(null);
  const [markerLoading, setMarkerLoading] = useState(false);
  // 검색어가 마커성인지 판정
  const isMarkerQuery = useMemo(() => {
    const q = search.trim();
    if (q.length < 2) return false;
    // 알파벳/한글이 절반 이상이면 일반 검색
    const alnumKr = (q.match(/[a-zA-Z가-힣0-9]/g) || []).length;
    if (alnumKr / q.length > 0.5) return false;
    // 특수기호가 2자 이상 연속으로 들어있는지
    return /[!@#$%^&*~=+\-_*]{2,}/.test(q);
  }, [search]);
  
  // 마커 검색 결과를 op.seq → 매칭 카운트로
  const markerCountBySeq = useMemo(() => {
    const m = new Map<number, number>();
    if (!markerResult) return m;
    for (const g of markerResult.groups) m.set(g.seq, g.match_count);
    return m;
  }, [markerResult]);
  
  // 마커 검색 실행 (debounce 400ms)
  useEffect(() => {
    if (!isMarkerQuery || !fileId) {
      setMarkerResult(null);
      setMarkerSearchOpen(false);
      return;
    }
    const t = window.setTimeout(async () => {
      setMarkerLoading(true);
      try {
        const { data } = await api.get(`/debug-logs/${fileId}/marker-search`, {
          params: { q: search.trim() },
        });
        setMarkerResult(data);
        setMarkerSearchOpen(true);  // 결과 도착하면 자동으로 패널 열기
      } catch (e: any) {
        console.error("[marker-search] 실패:", e?.message);
        setMarkerResult(null);
      } finally {
        setMarkerLoading(false);
      }
    }, 400);
    return () => window.clearTimeout(t);
  }, [isMarkerQuery, search, fileId]);
  
  function startResize(e: React.MouseEvent) {
    e.preventDefault();
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    function move(ev: MouseEvent) {
      const pct = ((ev.clientX - rect!.left) / rect!.width) * 100;
      setLeftPct(Math.max(25, Math.min(75, pct)));
    }
    function up() {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
    }
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  }
  
  // v1.2 - 세션 복원 (다른 페이지 갔다 와도 상태 유지)
  // storageKey "hierarchy3" 안에 selectedSeq/tab/leftPct 유지
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem("hierarchy3-state");
      if (raw) {
        const s = JSON.parse(raw);
        if (typeof s.tab === "string") setTab(s.tab);
        if (typeof s.leftPct === "number") setLeftPct(s.leftPct);
        if (typeof s.selectedSeq === "number") {
          // op 존재할 때만
          if (operations.some(o => o.seq === s.selectedSeq)) setSelectedSeq(s.selectedSeq);
        }
      }
    } catch {}
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  
  useEffect(() => {
    try {
      sessionStorage.setItem("hierarchy3-state", JSON.stringify({
        tab, leftPct, selectedSeq,
      }));
    } catch {}
  }, [tab, leftPct, selectedSeq]);
  
  useEffect(() => {
    if (!search) return;
    const newOpen: Record<number, boolean> = {};
    function expandAncestors(node: TreeNode) {
      if (nodeMatches(node, search)) {
        let cur: number | null = node.op.parent_seq;
        while (cur !== null) {
          newOpen[cur] = true;
          const parent = operations.find(o => o.seq === cur);
          cur = parent?.parent_seq ?? null;
        }
        newOpen[node.op.seq] = true;
      }
      node.children.forEach(expandAncestors);
    }
    tree.forEach(expandAncestors);
    setOpenMap(newOpen);
  }, [search, tree, operations]);
  
  // v1.7 - 좌측 트리: depth 단계별 펼침/접기
  // 펼침: 현재 펼쳐진 가장 깊은 depth + 1까지 펼침
  // 접기: 가장 깊이 펼쳐진 depth만 접기 (역순)
  function expandAllLeft() {
    const maxOpenDepth = operations
      .filter(o => openMap[o.seq])
      .reduce((m, o) => Math.max(m, o.depth), -1);
    const targetDepth = maxOpenDepth + 1;
    const next = { ...openMap };
    operations.forEach(o => {
      if (o.depth <= targetDepth) next[o.seq] = true;
    });
    setOpenMap(next);
  }
  function collapseAllLeft() {
    const maxOpenDepth = operations
      .filter(o => openMap[o.seq])
      .reduce((m, o) => Math.max(m, o.depth), -1);
    if (maxOpenDepth < 0) return;
    const next = { ...openMap };
    operations.forEach(o => {
      if (o.depth >= maxOpenDepth) next[o.seq] = false;
    });
    setOpenMap(next);
  }
  
  // v1.8 - 다음 액션 미리보기 (라벨 표시용)
  // 좌측: 다음 펼침/접기 시 어느 depth가 변경되는지
  const leftPreview = useMemo(() => {
    const maxLogDepth = operations.reduce((m, o) => Math.max(m, o.depth), 0);
    const maxOpen = operations.filter(o => openMap[o.seq])
      .reduce((m, o) => Math.max(m, o.depth), -1);
    return {
      nextExpandDepth: maxOpen + 1,
      canExpand: maxOpen + 1 <= maxLogDepth,
      nextCollapseDepth: maxOpen,
      canCollapse: maxOpen >= 0,
    };
  }, [operations, openMap]);
  
  // v1.7 - 우측 [상세1] 그룹뷰: 폴더만 depth 단계별 펼침/접기
  // (카드 4섹션은 그대로 유지 - 펼침/접기로 일괄 변경 안 함)
  // selectedOp 기준 상대 depth (selectedOp = 0)
  function expandAllRight() {
    if (!selectedOp) return;
    const baseDepth = selectedOp.depth;
    // 현재 그룹뷰에 표시되는 op (selectedOp + 모든 자손)
    const inGroup = (o: Operation) => {
      let cur: number | null = o.seq;
      while (cur !== null) {
        if (cur === selectedOp.seq) return true;
        const p = operations.find(x => x.seq === cur);
        cur = p?.parent_seq ?? null;
      }
      return false;
    };
    const groupOps = operations.filter(inGroup);
    
    const maxOpenRelDepth = groupOps
      .filter(o => treeFolderMap[o.seq])
      .reduce((m, o) => Math.max(m, o.depth - baseDepth), -1);
    const targetRel = maxOpenRelDepth + 1;
    const next = { ...treeFolderMap };
    groupOps.forEach(o => {
      const rel = o.depth - baseDepth;
      if (rel <= targetRel) next[o.seq] = true;
    });
    setTreeFolderMap(next);
  }
  function collapseAllRight() {
    if (!selectedOp) return;
    const baseDepth = selectedOp.depth;
    const inGroup = (o: Operation) => {
      let cur: number | null = o.seq;
      while (cur !== null) {
        if (cur === selectedOp.seq) return true;
        const p = operations.find(x => x.seq === cur);
        cur = p?.parent_seq ?? null;
      }
      return false;
    };
    const groupOps = operations.filter(inGroup);
    
    const maxOpenRelDepth = groupOps
      .filter(o => treeFolderMap[o.seq])
      .reduce((m, o) => Math.max(m, o.depth - baseDepth), -1);
    if (maxOpenRelDepth < 0) return;
    const next = { ...treeFolderMap };
    groupOps.forEach(o => {
      const rel = o.depth - baseDepth;
      if (rel >= maxOpenRelDepth) next[o.seq] = false;
    });
    setTreeFolderMap(next);
  }
  
  // v1.8 - 우측 단계 미리보기 (selectedOp 기준 상대 depth)
  const rightPreview = useMemo(() => {
    const sop = operations.find(o => o.seq === selectedSeq);
    if (!sop) return { nextExpandDepth: 0, canExpand: false, nextCollapseDepth: 0, canCollapse: false };
    const baseDepth = sop.depth;
    const inGroup = (o: Operation) => {
      let cur: number | null = o.seq;
      while (cur !== null) {
        if (cur === sop.seq) return true;
        const p = operations.find(x => x.seq === cur);
        cur = p?.parent_seq ?? null;
      }
      return false;
    };
    const groupOps = operations.filter(inGroup);
    const maxRelDepth = groupOps.reduce((m, o) => Math.max(m, o.depth - baseDepth), 0);
    const maxOpenRel = groupOps.filter(o => treeFolderMap[o.seq])
      .reduce((m, o) => Math.max(m, o.depth - baseDepth), -1);
    return {
      nextExpandDepth: maxOpenRel + 1,
      canExpand: maxOpenRel + 1 <= maxRelDepth,
      nextCollapseDepth: maxOpenRel,
      canCollapse: maxOpenRel >= 0,
    };
  }, [selectedSeq, operations, treeFolderMap]);
  
  // 탭 클릭 시 관련 노드로 점프하는 핸들러
  // (트리/탭 모두 변경 - 핫스팟/N+1/호출관계 탭에서 사용)
  function jumpToOp(seq: number) {
    const op = operations.find(o => o.seq === seq);
    if (!op) return;
    // 조상 펼치기
    const newOpen = { ...openMap };
    let cur: number | null = op.parent_seq;
    while (cur !== null) {
      newOpen[cur] = true;
      const parent = operations.find(o => o.seq === cur);
      cur = parent?.parent_seq ?? null;
    }
    setOpenMap(newOpen);
    selectSeqWithHistory(seq);
    setTab("detail2");  // v1.3 - 그룹뷰가 신규 상세1
  }
  
  // v2.0/v2.4 - 좌측 트리만 위치 표시 (우측은 그대로 유지)
  // [상세1] 카드의 컴포넌트명 클릭 시 사용
  // selectedSeq는 그대로 → DetailGroupPanel(우측)은 영향 없음
  // treeHighlightSeq만 변경 → 좌측 트리에서만 강조
  function revealInLeftTree(seq: number) {
    const op = operations.find(o => o.seq === seq);
    if (!op) return;
    // 조상 펼치기 + 자기 자신도 (자식이 보이도록)
    const newOpen = { ...openMap, [op.seq]: true };
    let cur: number | null = op.parent_seq;
    while (cur !== null) {
      newOpen[cur] = true;
      const parent = operations.find(o => o.seq === cur);
      cur = parent?.parent_seq ?? null;
    }
    setOpenMap(newOpen);
    setTreeHighlightSeq(seq);  // 좌측 트리만 강조 (우측 selectedSeq는 그대로)
  }
  
  const filteredTree = useMemo(() => filterTree(tree, search), [tree, search]);
  const selectedOp = operations.find(o => o.seq === selectedSeq) || null;
  
  return (
    <DraggableWindow
      storageKey="hierarchy3"
      title="Phase-III 디버그"
      subtitle="비즈니스 컴포넌트 + 인사이트"
      icon={Layers}
      onClose={onClose}
      defaultWidth={1400}
      defaultHeight={780}
      showSearch
      searchPlaceholder="컴포넌트 / 액션명 / 자바클래스 / 테이블 / 담당자 검색..."
      onSearchChange={setSearch}
      onBack={goBack}
      canGoBack={selectionHistory.length > 0}
    >
      {(fontSize, _search, accentColor, mainColor) => (
        <div ref={containerRef} className="flex h-full relative" style={{ fontSize: `${fontSize}px` }}>
          {/* v3.17 - 마커 검색 결과 플로팅 패널 */}
          {markerSearchOpen && markerResult && markerResult.total_matches > 0 && (
            <div
              className="absolute z-20 rounded-lg border-2 shadow-2xl"
              style={{
                top: 8,
                left: 8,
                width: 360,
                maxHeight: "75%",
                background: "rgb(var(--c-surface))",
                borderColor: accentColor || "rgb(13 148 136)",
                display: "flex",
                flexDirection: "column",
              }}>
              <div className="px-3 py-2 border-b border-border flex items-center gap-2 flex-shrink-0"
                style={{ background: `${accentColor || "rgb(13 148 136)"}10` }}>
                <Search size={fontSize} style={{ color: accentColor || "rgb(13 148 136)" }} />
                <span className="font-bold flex-1" style={{ fontSize: fontSize, color: accentColor || "rgb(13 148 136)" }}>
                  마커 검색
                </span>
                <span className="mono px-1.5 py-0.5 rounded text-white font-bold" 
                  style={{ fontSize: fontSize - 2, background: accentColor || "rgb(13 148 136)" }}>
                  {markerResult.query}
                </span>
                <span className="text-muted" style={{ fontSize: fontSize - 1 }}>
                  {markerResult.total_matches}건 / {markerResult.groups.length}컴포넌트
                </span>
                <button onClick={() => setMarkerSearchOpen(false)}
                  className="hover:bg-surface2 rounded p-0.5"
                  title="닫기 (검색어 지우면 자동 닫힘)">
                  <X size={fontSize} className="text-muted" />
                </button>
              </div>
              <div className="overflow-y-auto flex-1 p-2 space-y-1">
                {markerResult.groups.map(g => (
                  <button key={g.seq}
                    onClick={() => {
                      selectSeqWithHistory(g.seq);
                      revealInLeftTree(g.seq);
                    }}
                    className="w-full text-left px-2 py-1.5 rounded hover:bg-surface2 border border-border transition-colors block"
                    style={{ fontSize: fontSize - 1 }}>
                    <div className="flex items-center gap-2">
                      <span className="mono font-bold flex-shrink-0 px-1.5 py-0.5 rounded text-white"
                        style={{ background: accentColor || "rgb(13 148 136)", fontSize: fontSize - 2 }}>
                        {g.match_count}
                      </span>
                      <span className="font-semibold truncate" title={g.operation_name || ""}>
                        {displayOpName(g.operation_name)}
                      </span>
                    </div>
                    {g.java_class && (
                      <div className="mono text-muted truncate mt-0.5 ml-1" 
                        style={{ fontSize: fontSize - 3 }} title={g.java_class}>
                        {g.java_class.split(".").pop()}
                      </div>
                    )}
                    {g.matches.slice(0, 2).map((m, i) => (
                      <div key={i} className="mono text-muted truncate mt-0.5 ml-1"
                        style={{ fontSize: fontSize - 3 }} title={m.snippet}>
                        L{m.line_no} · {m.snippet}
                      </div>
                    ))}
                    {g.matches.length > 2 && (
                      <div className="text-muted mt-0.5 ml-1 italic" style={{ fontSize: fontSize - 3 }}>
                        + {g.matches.length - 2}건 더
                      </div>
                    )}
                  </button>
                ))}
              </div>
            </div>
          )}
          {markerLoading && (
            <div className="absolute z-20 top-2 left-2 px-3 py-1.5 rounded-lg shadow-lg"
              style={{ background: "rgb(var(--c-surface))", border: "1px solid rgb(var(--c-border))" }}>
              <span className="text-muted" style={{ fontSize: fontSize - 1 }}>마커 검색 중...</span>
            </div>
          )}
          {isMarkerQuery && markerResult && markerResult.total_matches === 0 && !markerLoading && (
            <div className="absolute z-20 top-2 left-2 px-3 py-1.5 rounded-lg shadow-lg"
              style={{ background: "rgb(var(--c-surface))", border: "1px solid rgb(var(--c-border))" }}>
              <span className="text-muted" style={{ fontSize: fontSize - 1 }}>
                "{markerResult.query}" 매칭 없음
              </span>
            </div>
          )}
          
          {/* 좌측: 비즈니스 트리 - v1.2 포커스 시 테두리 강조 */}
          <div
            onMouseDown={() => setFocusedPane("left")}
            className="flex flex-col transition-all"
            style={{
              width: `${leftPct}%`,
              outline: focusedPane === "left" ? `2px solid ${accentColor}` : "1px solid rgb(var(--c-border))",
              outlineOffset: -2,
            }}>
            <div className="px-3 py-2 border-b border-border bg-surface2/30 flex items-center gap-2 flex-wrap"
              style={mainColor ? { borderBottomColor: `${mainColor}40` } : undefined}>
              <Activity size={fontSize + 2} style={{ color: mainColor || "rgb(13 148 136)" }} />
              <span className="text-muted uppercase tracking-wider"
                style={{ fontSize: fontSize - 1, fontWeight: 500 }}>거래</span>
              {centerInfo?.center?.service && (
                <span className="mono"
                  style={{ fontSize: fontSize + 1, fontWeight: 600, color: mainColor || "rgb(13 148 136)" }}>{centerInfo.center.service}</span>
              )}
              {centerInfo?.center?.service_korean && (
                <span style={{ fontWeight: 500 }}>{centerInfo.center.service_korean}</span>
              )}
              {/* v3.13 - 거래 GUID (op들에서 distinct, 보통 1건) */}
              {(() => {
                const guidSet = new Set<string>();
                operations.forEach(o => { if (o.guid) guidSet.add(o.guid); });
                const guids = Array.from(guidSet);
                if (guids.length === 0) return null;
                return (
                  <div className="flex items-center gap-1 flex-wrap">
                    <span className="text-muted" style={{ fontSize: fontSize - 2, fontWeight: 600 }}>GUID</span>
                    {guids.slice(0, 3).map(g => (
                      <button key={g}
                        onClick={() => copyToClipboard(g, `GUID 복사됨: ${g}`)}
                        className="px-1.5 py-0.5 rounded-sm mono font-bold flex items-center gap-1 hover:bg-brand hover:text-white transition-colors"
                        style={{
                          fontSize: fontSize - 2,
                          background: "rgb(20 184 166 / 0.1)",
                          color: "rgb(13 148 136)",
                          border: "1px solid rgb(20 184 166 / 0.3)",
                        }}
                        title={`${g}\n클릭 시 클립보드 복사`}>
                        <span className="truncate" style={{ maxWidth: 140 }}>{g}</span>
                      </button>
                    ))}
                    {guids.length > 3 && (
                      <span className="text-muted" style={{ fontSize: fontSize - 2 }}
                        title={guids.join("\n")}>+{guids.length - 3}</span>
                    )}
                  </div>
                );
              })()}
              {insights && (
                <span className="ml-auto text-muted" style={{ fontSize: fontSize - 1 }}>
                  컴포넌트 <strong className="text-text">{insights.summary.total_operations}</strong> · 
                  실행 <strong className="text-text">{insights.summary.total_duration_ms}ms</strong> · 
                  SQL <strong className="text-text">{insights.summary.total_sql_calls}</strong>
                  {insights.summary.failure_count > 0 && (
                    <> · <strong className="text-danger">실패 {insights.summary.failure_count}</strong></>
                  )}
                </span>
              )}
              {/* v1.5/1.8 - 좌측 패널 우상단 펼침/접기 (depth 단계별 + 라벨 동적) */}
              <div className="flex gap-1 flex-shrink-0">
                <button onClick={expandAllLeft} disabled={!leftPreview.canExpand}
                  className="px-1.5 py-0.5 rounded-sm border border-border hover:bg-brand hover:text-white hover:border-brand transition-colors disabled:opacity-30 disabled:cursor-not-allowed disabled:hover:bg-transparent disabled:hover:text-text disabled:hover:border-border"
                  style={{ fontSize: fontSize - 2 }}
                  title={leftPreview.canExpand
                    ? `누르면 depth ${leftPreview.nextExpandDepth} 까지 펼침`
                    : "더 펼칠 단계 없음"}>
                  {leftPreview.canExpand ? `${leftPreview.nextExpandDepth}단계 펼침` : "펼침 끝"}
                </button>
                <button onClick={collapseAllLeft} disabled={!leftPreview.canCollapse}
                  className="px-1.5 py-0.5 rounded-sm border border-border hover:bg-brand hover:text-white hover:border-brand transition-colors disabled:opacity-30 disabled:cursor-not-allowed disabled:hover:bg-transparent disabled:hover:text-text disabled:hover:border-border"
                  style={{ fontSize: fontSize - 2 }}
                  title={leftPreview.canCollapse
                    ? `depth ${leftPreview.nextCollapseDepth} 접기`
                    : "더 접을 단계 없음"}>
                  {leftPreview.canCollapse ? `${leftPreview.nextCollapseDepth}단계 접기` : "접기 끝"}
                </button>
              </div>
            </div>
            
            <div className="flex-1 overflow-y-auto p-3">
              {filteredTree.length === 0 && (
                <div className="text-center py-8 text-muted">
                  {operations.length === 0
                    ? "비즈니스 오퍼레이션이 없습니다. 로그를 재업로드하세요."
                    : `"${search}" 검색 결과 없음`}
                </div>
              )}
              {filteredTree.map((node, idx) => (
                <TreeNodeView
                  key={node.op.seq}
                  node={node}
                  isLast={idx === filteredTree.length - 1}
                  openMap={openMap}
                  setOpenMap={setOpenMap}
                  selectedSeq={selectedSeq}
                  setSelectedSeq={selectSeqWithHistory}
                  highlightSeq={treeHighlightSeq}
                  markerCountBySeq={markerCountBySeq}
                  search={search}
                  fontSize={fontSize}
                />
              ))}
            </div>
          </div>
          
          {/* v1.2 - 사이즈 조절 핸들 (색상 강조 + ⇔ 화살표) */}
          <div
            onMouseDown={startResize}
            className="cursor-col-resize flex-shrink-0 relative group transition-all"
            style={{
              width: 6,
              background: "linear-gradient(180deg, rgb(13 148 136 / 0.25) 0%, rgb(13 148 136 / 0.55) 50%, rgb(13 148 136 / 0.25) 100%)",
            }}
            title="드래그해서 좌우 폭 조절">
            {/* 클릭 영역 확대 */}
            <div className="absolute inset-y-0 -left-2 -right-2" />
            {/* 중앙 그립 */}
            <div className="absolute top-1/2 -translate-y-1/2 left-0 right-0 h-12 flex flex-col items-center justify-center gap-0.5 pointer-events-none">
              <span className="block w-0.5 h-1.5 rounded-full bg-white/80" />
              <span className="block w-0.5 h-1.5 rounded-full bg-white/80" />
              <span className="block w-0.5 h-1.5 rounded-full bg-white/80" />
            </div>
            {/* 호버 시 더 진하게 */}
            <div className="absolute inset-0 opacity-0 group-hover:opacity-100 transition-opacity"
              style={{ background: "rgb(13 148 136)" }} />
          </div>
          
          {/* 우측: 탭 - v1.2 포커스 시 테두리 강조 */}
          <div
            onMouseDown={() => setFocusedPane("right")}
            className="flex-1 flex flex-col min-w-0 transition-all"
            style={{
              width: `${100 - leftPct}%`,
              outline: focusedPane === "right" ? `2px solid ${accentColor}` : "1px solid rgb(var(--c-border))",
              outlineOffset: -2,
            }}>
            {/* 탭 헤더 */}
            <div className="border-b border-border flex items-center bg-surface2/30 overflow-x-auto">
              <TabBtn label="상세1" icon={Layers} active={tab === "detail2"} onClick={() => setTab("detail2")} fontSize={fontSize} />
              <TabBtn label="상세2" icon={Box} active={tab === "detail"} onClick={() => setTab("detail")} fontSize={fontSize} />
              <TabBtn label="핫스팟" icon={Zap} active={tab === "hotspots"} onClick={() => setTab("hotspots")} fontSize={fontSize}
                badge={insights?.hotspots.length} />
              <TabBtn label="N+1" icon={Repeat} active={tab === "n_plus_1"} onClick={() => setTab("n_plus_1")} fontSize={fontSize}
                badge={insights?.n_plus_1.length} />
              <TabBtn label="호출관계" icon={GitBranch} active={tab === "call_graph"} onClick={() => setTab("call_graph")} fontSize={fontSize}
                badge={insights?.call_graph?.length} />
              <TabBtn label="요약" icon={BarChart3} active={tab === "summary"} onClick={() => setTab("summary")} fontSize={fontSize} />
              {/* v1.5/1.8 - 우측 패널 우상단 펼침/접기 - 상세1에서만 의미 */}
              {tab === "detail2" && (
                <div className="ml-auto flex gap-1 pr-2 flex-shrink-0">
                  <button onClick={expandAllRight} disabled={!rightPreview.canExpand}
                    className="px-1.5 py-0.5 rounded-sm border border-border hover:bg-brand hover:text-white hover:border-brand transition-colors disabled:opacity-30 disabled:cursor-not-allowed disabled:hover:bg-transparent disabled:hover:text-text disabled:hover:border-border"
                    style={{ fontSize: fontSize - 2 }}
                    title={rightPreview.canExpand
                      ? `누르면 ${rightPreview.nextExpandDepth} 단계까지 폴더 펼침 (선택 노드 기준)`
                      : "더 펼칠 단계 없음"}>
                    {rightPreview.canExpand ? `${rightPreview.nextExpandDepth}단계 펼침` : "펼침 끝"}
                  </button>
                  <button onClick={collapseAllRight} disabled={!rightPreview.canCollapse}
                    className="px-1.5 py-0.5 rounded-sm border border-border hover:bg-brand hover:text-white hover:border-brand transition-colors disabled:opacity-30 disabled:cursor-not-allowed disabled:hover:bg-transparent disabled:hover:text-text disabled:hover:border-border"
                    style={{ fontSize: fontSize - 2 }}
                    title={rightPreview.canCollapse
                      ? `${rightPreview.nextCollapseDepth} 단계 접기 (선택 노드 기준)`
                      : "더 접을 단계 없음"}>
                    {rightPreview.canCollapse ? `${rightPreview.nextCollapseDepth}단계 접기` : "접기 끝"}
                  </button>
                </div>
              )}
            </div>
            
            <div className="flex-1 overflow-y-auto">
              {tab === "detail" && (selectedOp ? <DetailPanel op={selectedOp} fontSize={fontSize} /> : (
                <div className="flex-1 flex items-center justify-center text-muted text-center p-8">
                  <div><Box size={32} className="mx-auto mb-2 opacity-40" />좌측 트리에서 노드를 선택하세요</div>
                </div>
              ))}
              {tab === "detail2" && (selectedOp ? (
                <DetailGroupPanel op={selectedOp} operations={operations} fontSize={fontSize}
                  jumpToOp={jumpToOp}
                  revealInLeftTree={revealInLeftTree}
                  cardOpenMap={cardOpenMap} setCardOpenMap={setCardOpenMap}
                  treeFolderMap={treeFolderMap} setTreeFolderMap={setTreeFolderMap}
                  markerResult={markerResult} />
              ) : (
                <div className="flex-1 flex items-center justify-center text-muted text-center p-8">
                  <div><Layers size={32} className="mx-auto mb-2 opacity-40" />상위 노드를 선택하면<br />하위 그룹을 한 묶음으로 펼쳐 보여줍니다</div>
                </div>
              ))}
              {tab === "hotspots" && insights && (
                <HotspotsPanel insights={insights} jumpToOp={jumpToOp} fontSize={fontSize} />
              )}
              {tab === "n_plus_1" && insights && (
                <NPlusOnePanel insights={insights} operations={operations} jumpToOp={jumpToOp} fontSize={fontSize} />
              )}
              {tab === "call_graph" && insights && (
                <CallGraphPanel insights={insights} operations={operations} jumpToOp={jumpToOp} fontSize={fontSize} />
              )}
              {tab === "summary" && insights && (
                <SummaryPanel insights={insights} jumpToOp={jumpToOp} fontSize={fontSize} />
              )}
            </div>
          </div>
        </div>
      )}
    </DraggableWindow>
  );
}


function TabBtn({ label, icon: Icon, active, onClick, fontSize, badge }: any) {
  return (
    <button
      onClick={onClick}
      className={`px-3 py-2 flex items-center gap-1.5 border-b-2 transition-colors ${
        active ? "border-brand text-brand bg-surface" : "border-transparent text-muted hover:text-text"
      }`}
      style={{ fontSize: fontSize - 1 }}
    >
      <Icon size={fontSize} />
      <span className="font-semibold">{label}</span>
      {badge !== undefined && badge > 0 && (
        <span className="px-1 rounded-sm font-bold bg-warning/20 text-warning"
          style={{ fontSize: fontSize - 3 }}>{badge}</span>
      )}
    </button>
  );
}


// =================================================================
// 트리 노드 - 재귀
// =================================================================
function TreeNodeView({ node, isLast, openMap, setOpenMap, selectedSeq, setSelectedSeq, highlightSeq, markerCountBySeq, search, fontSize }: {
  node: TreeNode; isLast: boolean;
  openMap: Record<number, boolean>;
  setOpenMap: React.Dispatch<React.SetStateAction<Record<number, boolean>>>;
  selectedSeq: number | null;
  setSelectedSeq: (seq: number) => void;
  highlightSeq?: number | null;
  markerCountBySeq?: Map<number, number>;  // v3.17 - 마커 검색 매칭 카운트
  search: string; fontSize: number;
}) {
  const o = node.op;
  const open = !!openMap[o.seq];
  const hasChildren = node.children.length > 0;
  const isSelected = selectedSeq === o.seq;
  // v2.4 - 좌측 트리 위치 강조 (selectedSeq와 별개, [상세1]에서 클릭으로만 변경)
  const isHighlighted = highlightSeq === o.seq && highlightSeq !== selectedSeq;
  // v3.17 - 마커 매칭이 있는 노드는 호박색 음영
  const markerCount = markerCountBySeq?.get(o.seq) ?? 0;
  const hasMarker = markerCount > 0;
  const depth = o.depth;
  
  const statusColor = o.result_status === "true" ? "rgb(13 148 136)"
    : o.result_status === "false" ? "rgb(220 38 38)" : "rgb(100 116 139)";
  
  let domainColor = "rgb(100 116 139)";
  if (o.domain?.includes("프로세스컴포넌트")) domainColor = "rgb(124 58 237)";
  else if (o.domain?.includes("엔터티")) domainColor = "rgb(13 148 136)";
  else if (o.domain?.includes("연동")) domainColor = "rgb(217 119 6)";
  
  return (
    <div className="relative">
      {Array.from({ length: depth }).map((_, i) => (
        <span key={i} className="absolute top-0 bottom-0 w-px bg-border/50 pointer-events-none"
          style={{ left: 8 + i * 16 }} aria-hidden />
      ))}
      
      <div
        onClick={() => setSelectedSeq(o.seq)}
        className={`relative flex items-center gap-1 py-0.5 pr-2 cursor-pointer rounded transition-colors ${
          isSelected ? "bg-brand/15"
          : isHighlighted ? "bg-warning/15 outline outline-1 outline-warning/40"
          : hasMarker ? "bg-amber-100/40 outline outline-1 outline-amber-400/50"
          : "hover:bg-surface2/40"
        }`}
        style={{ paddingLeft: 8 + depth * 16 + 4 }}>
        
        {depth > 0 && (
          <span className="absolute pointer-events-none" aria-hidden
            style={{ left: 8 + (depth - 1) * 16, top: 0, bottom: isLast && !open ? "50%" : 0, width: 16 }}>
            <span className="absolute top-0 bottom-0 w-px bg-border/50" />
            <span className="absolute top-[10px] h-px bg-border/50" style={{ left: 0, right: 0 }} />
          </span>
        )}
        
        <span className="relative flex-shrink-0"
          onClick={(e) => {
            e.stopPropagation();
            if (hasChildren) setOpenMap(p => ({...p, [o.seq]: !p[o.seq]}));
          }}>
          {hasChildren ? (
            open ? <ChevronDown size={fontSize - 1} className="text-muted" />
                 : <ChevronRight size={fontSize - 1} className="text-muted" />
          ) : <span style={{ display: "inline-block", width: fontSize - 1 }} />}
        </span>
        
        {o.result_status === "true" ? (
          <CheckCircle2 size={fontSize - 1} className="flex-shrink-0" style={{ color: statusColor }} />
        ) : o.result_status === "false" ? (
          <XCircle size={fontSize - 1} className="flex-shrink-0" style={{ color: statusColor }} />
        ) : (
          <span className="w-1 h-3 flex-shrink-0 rounded-sm" style={{ background: domainColor }} />
        )}
        
        <span className="flex-shrink-0" style={{ fontWeight: 500 }}>
          <Highlight text={displayOpName(o.operation_name)} q={search} />
        </span>
        
        {o.component && (
          <span className="text-muted truncate mono" style={{ fontSize: fontSize - 2, maxWidth: 200, fontWeight: 400 }}
            title={o.component}>
            <Highlight text={o.component} q={search} />
          </span>
        )}
        
        {o.related_queries.length > 0 && (
          <span className="px-1 rounded-sm flex-shrink-0"
            style={{ background: "rgb(13 148 136 / 0.15)", color: "rgb(13 148 136)",
              fontSize: fontSize - 3, fontWeight: 500,
              border: "1px solid rgb(13 148 136 / 0.4)" }}
            title={`관련 SQL ${o.related_queries.length}건`}>
            SQL {o.related_queries.length}
          </span>
        )}
        
        {o.domain && (
          <span className="px-1 rounded-sm ml-auto flex-shrink-0"
            style={{
              background: domainColor + "18",
              color: domainColor,
              fontSize: fontSize - 3,
              fontWeight: 500,
              border: `1px solid ${domainColor}30`,
            }}
            title={`${o.domain} / ${o.category || ""}`}>
            {o.domain.replace(/^\d+\.\s*/, "").slice(0, 6)}
          </span>
        )}
        
        {o.duration_ms !== null && (
          <span className="tabular-nums flex-shrink-0"
            style={{
              color: o.duration_ms > 100 ? "rgb(220 38 38)"
                : o.duration_ms > 10 ? "rgb(217 119 6)" : "rgb(100 116 139)",
              fontSize: fontSize - 2
            }}>
            {o.duration_ms}ms
          </span>
        )}
        
        {/* v3.17 - 마커 검색 매칭 카운트 */}
        {hasMarker && (
          <span className="mono font-bold flex-shrink-0 px-1 rounded"
            style={{
              fontSize: fontSize - 3,
              background: "rgb(245 158 11)",
              color: "white",
              minWidth: 16,
              textAlign: "center",
            }}
            title={`마커 매칭 ${markerCount}건`}>
            {markerCount}
          </span>
        )}
      </div>
      
      {open && hasChildren && (
        <div>
          {node.children.map((child, idx) => (
            <TreeNodeView
              key={child.op.seq}
              node={child}
              isLast={idx === node.children.length - 1}
              openMap={openMap}
              setOpenMap={setOpenMap}
              selectedSeq={selectedSeq}
              setSelectedSeq={setSelectedSeq}
              highlightSeq={highlightSeq}
              markerCountBySeq={markerCountBySeq}
              search={search}
              fontSize={fontSize}
            />
          ))}
        </div>
      )}
    </div>
  );
}


// =================================================================
// 우측 - 상세 탭
// =================================================================
function DetailPanel({ op, fontSize }: { op: Operation; fontSize: number }) {
  return (
    <div className="flex flex-col h-full overflow-hidden">
      <div className="px-3 py-2 border-b border-border bg-surface2/30">
        <div className="flex items-center gap-2 mb-1">
          {op.result_status === "true" ? <CheckCircle2 size={fontSize + 1} className="text-success" />
           : op.result_status === "false" ? <XCircle size={fontSize + 1} className="text-danger" />
           : <Box size={fontSize + 1} className="text-muted" />}
          <span className="font-bold" style={{ fontSize: fontSize + 2 }}>
            {displayOpName(op.operation_name)}
          </span>
          {op.duration_ms !== null && (
            <span className="ml-auto tabular-nums font-bold"
              style={{
                color: op.duration_ms > 100 ? "rgb(220 38 38)"
                  : op.duration_ms > 10 ? "rgb(217 119 6)" : "rgb(13 148 136)",
                fontSize: fontSize + 1
              }}>
              {op.duration_ms}ms
            </span>
          )}
        </div>
        {op.logical_path && (
          <div className="text-muted mono break-all" style={{ fontSize: fontSize - 1 }}>
            {op.model_root && <span className="font-semibold mr-1">[{op.model_root}]</span>}
            {op.logical_path}
          </div>
        )}
      </div>
      
      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        <Section title="비즈니스 분류" fontSize={fontSize}>
          <KV label="도메인" value={op.domain} fontSize={fontSize} />
          <KV label="카테고리" value={op.category} fontSize={fontSize} />
          {op.subcategory && <KV label="세부분류" value={op.subcategory} fontSize={fontSize} />}
          {op.component && <KV label="컴포넌트" value={op.component} fontSize={fontSize} mono />}
        </Section>
        
        {(op.java_class || op.java_method) && (
          <Section title="자바 구현" fontSize={fontSize} icon={Code}>
            {op.java_class && <KV label="클래스" value={op.java_class} fontSize={fontSize} mono break />}
            {op.java_method && <KV label="메서드" value={op.java_method} fontSize={fontSize} mono />}
            {op.java_dto && <KV label="DTO" value={op.java_dto} fontSize={fontSize} mono />}
          </Section>
        )}
        
        {(op.result_status || op.result_label) && (
          <Section title="결과" fontSize={fontSize}>
            <div className="flex items-center gap-2 mb-1">
              {op.result_status === "true" ? (
                <span className="font-bold px-2 py-0.5 rounded-sm"
                  style={{ background: "rgb(13 148 136)", color: "white", fontSize: fontSize - 1 }}>성공</span>
              ) : op.result_status === "false" ? (
                <span className="font-bold px-2 py-0.5 rounded-sm"
                  style={{ background: "rgb(220 38 38)", color: "white", fontSize: fontSize - 1 }}>실패</span>
              ) : null}
              {op.result_label && (
                <span className="mono" style={{ fontSize: fontSize - 1 }}>{op.result_label}</span>
              )}
            </div>
          </Section>
        )}
        
        <Section title="실행 정보" fontSize={fontSize}>
          <div className="grid grid-cols-2 gap-x-3 gap-y-1" style={{ fontSize: fontSize - 1 }}>
            <KV label="시작" value={op.start_timestamp} fontSize={fontSize} mono />
            <KV label="종료" value={op.end_timestamp} fontSize={fontSize} mono />
            <KV label="시작 라인" value={op.start_line ? `L${op.start_line}` : null} fontSize={fontSize} mono />
            <KV label="종료 라인" value={op.end_line ? `L${op.end_line}` : null} fontSize={fontSize} mono />
            <KV label="중첩 깊이" value={String(op.depth)} fontSize={fontSize} mono />
            <KV label="실행 시간" value={op.duration_ms !== null ? `${op.duration_ms}ms` : null} fontSize={fontSize} mono />
          </div>
        </Section>
        
        {/* v1.0 - 입력 LData (사진처럼 KEY/VALUE 표) */}
        {op.params_in && op.params_in.length > 0 && (
          <Section title={`입력 (LData IN) - ${op.params_in.length}건`} fontSize={fontSize}>
            <LDataTable rows={op.params_in} fontSize={fontSize} accent="rgb(37 99 235)" />
          </Section>
        )}
        
        {/* v1.0 - 출력 LData */}
        {op.params_out && op.params_out.length > 0 && (
          <Section title={`결과 (LData OUT) - ${op.params_out.length}건`} fontSize={fontSize}>
            <LDataTable rows={op.params_out} fontSize={fontSize} accent="rgb(13 148 136)" />
          </Section>
        )}
        
        {op.related_queries.length > 0 && (
          <Section title={`관련 SQL (${op.related_queries.length})`} fontSize={fontSize} icon={Database}>
            <div className="space-y-1.5">
              {op.related_queries.map((q: any) => (
                <RelatedQuery key={q.id} q={q} fontSize={fontSize} />
              ))}
            </div>
          </Section>
        )}
      </div>
    </div>
  );
}


// v1.0 - LData IN/OUT 표 (DEVON 사진처럼 KEY | VALUE + 한글)
// v2.6 - LMultiData 테이블 (상세 목록/히스토리)
// label, columns, rows 받아서 진짜 표 형식으로 렌더
function LMultiDataTable({ md, fontSize }: {
  md: { line_no: number; label: string; status: string;
    columns: string[]; columns_kr?: (string | null)[];
    rows: string[][]; truncated?: boolean; total_rows?: number };
  fontSize: number;
}) {
  const cols = md.columns || [];
  const colsKr = md.columns_kr || [];
  const rows = md.rows || [];
  const total = md.total_rows ?? rows.length;
  const accent = md.status === "false" ? "rgb(220 38 38)" : "rgb(168 85 247)";
  
  return (
    <div className="border border-border rounded overflow-hidden">
      {/* 헤더: 라벨 + 행수 */}
      <div className="px-2 py-1 bg-surface2/40 flex items-center gap-2"
        style={{ fontSize: fontSize - 1 }}>
        <span className="font-semibold mono" style={{ color: accent }}>{md.label}</span>
        <span className="text-muted" style={{ fontSize: fontSize - 2 }}>
          · 행 <strong className="text-text">{total}</strong> · 열 <strong className="text-text">{cols.length}</strong>
          {md.truncated && <> · <span className="text-warning">처음 50행만 표시</span></>}
        </span>
        <span className="ml-auto text-muted mono" style={{ fontSize: fontSize - 3 }}>L{md.line_no}</span>
      </div>
      {/* 테이블 */}
      {rows.length > 0 ? (
        <div className="overflow-x-auto">
          <table className="w-full" style={{ fontSize: fontSize - 1 }}>
            <thead className="bg-surface2/30 text-muted" style={{ fontSize: fontSize - 2 }}>
              <tr>
                <th className="text-left py-1 px-2 font-normal text-muted/60" style={{ width: 40 }}>#</th>
                {cols.map((c, i) => {
                  const kr = colsKr[i];
                  return (
                    <th key={i} className="text-left py-1 px-2 font-normal whitespace-nowrap"
                      title={kr ? `${c} - ${kr}` : c}>
                      <div className="mono">{c}</div>
                      {kr && (
                        <div className="font-semibold" style={{ color: accent, fontSize: fontSize - 3 }}>
                          {kr}
                        </div>
                      )}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, ri) => (
                <tr key={ri} className="border-t border-border/40 hover:bg-surface2/20">
                  <td className="py-1 px-2 text-muted tabular-nums" style={{ fontSize: fontSize - 2 }}>{ri + 1}</td>
                  {r.map((c, ci) => (
                    <td key={ci} className="py-1 px-2 mono whitespace-nowrap" title={c}>
                      {c === "" || c === null
                        ? <span className="text-muted italic">(empty)</span>
                        : c}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="text-muted text-center py-3 italic" style={{ fontSize: fontSize - 1 }}>
          행 없음 (빈 결과셋)
        </div>
      )}
    </div>
  );
}


// v1.1 - LData IN/OUT 표 + 정렬 기능 (KEY/한글/VALUE 클릭 시 정렬)
function LDataTable({ rows, fontSize, accent }: { rows: any[]; fontSize: number; accent: string }) {
  const [sortKey, setSortKey] = useState<"none" | "name" | "name_kr" | "value">("none");
  const [sortAsc, setSortAsc] = useState(true);
  
  function toggleSort(k: "name" | "name_kr" | "value") {
    if (sortKey === k) {
      if (sortAsc) setSortAsc(false);
      else { setSortKey("none"); setSortAsc(true); }
    } else {
      setSortKey(k); setSortAsc(true);
    }
  }
  
  const sortedRows = useMemo(() => {
    if (sortKey === "none") return rows;
    const arr = [...rows];
    arr.sort((a, b) => {
      const av = (a[sortKey] || "").toString();
      const bv = (b[sortKey] || "").toString();
      const cmp = av.localeCompare(bv, "ko");
      return sortAsc ? cmp : -cmp;
    });
    return arr;
  }, [rows, sortKey, sortAsc]);
  
  function SortHead({ k, label, width }: { k: "name" | "name_kr" | "value"; label: string; width?: string }) {
    const active = sortKey === k;
    return (
      <th onClick={() => toggleSort(k)}
        className="text-left py-1 px-2 font-normal cursor-pointer hover:bg-surface2 transition-colors select-none"
        style={{ width }}>
        <span className="flex items-center gap-1">
          {label}
          <span className={active ? "text-brand" : "text-muted/40"} style={{ fontSize: fontSize - 3 }}>
            {active ? (sortAsc ? "▲" : "▼") : "⇅"}
          </span>
        </span>
      </th>
    );
  }
  
  return (
    <div className="border border-border rounded overflow-hidden">
      <table className="w-full" style={{ fontSize: fontSize - 1 }}>
        <thead className="bg-surface2/40 text-muted" style={{ fontSize: fontSize - 2 }}>
          <tr>
            <SortHead k="name" label="변수" width="28%" />
            <SortHead k="name_kr" label="한글명" width="27%" />
            <SortHead k="value" label="VALUE" />
          </tr>
        </thead>
        <tbody>
          {sortedRows.map((r: any, i: number) => (
            <tr key={i} className="border-t border-border/40 hover:bg-surface2/30">
              <td className="py-1 px-2 align-top">
                <span className="mono text-muted">{r.name}</span>
              </td>
              <td className="py-1 px-2 align-top">
                {r.name_kr ? (
                  <span className="font-semibold" style={{ color: accent, fontSize: fontSize - 1 }}>
                    {r.name_kr}
                  </span>
                ) : (
                  <span className="text-muted/40 italic" style={{ fontSize: fontSize - 2 }}>-</span>
                )}
              </td>
              <td className="py-1 px-2 align-top break-all">
                <div className="mono">
                  {r.value === "" || r.value === null
                    ? <span className="text-muted italic">(empty)</span>
                    : `[${r.value}]`}
                </div>
                {r.value_kr && (
                  <div className="font-semibold mt-0.5" style={{ color: "rgb(168 85 247)", fontSize: fontSize - 2 }}>
                    → {r.value_kr}
                  </div>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}


// =================================================================
// 우측 - 핫스팟 탭
// =================================================================
// =================================================================
// v1.1/1.2 - 우측 [상세2] 그룹 펼친 뷰
// 선택 op + 모든 자손을 카드 형태로 펼침. 카드별 묶음 +/− + 외부 expandAll 연동.
// =================================================================
function DetailGroupPanel({ op, operations, fontSize, jumpToOp, revealInLeftTree, cardOpenMap, setCardOpenMap,
  treeFolderMap, setTreeFolderMap, markerResult }:
  { op: Operation; operations: Operation[]; fontSize: number;
    jumpToOp: (seq: number) => void;
    revealInLeftTree: (seq: number) => void;
    cardOpenMap: Record<number, {java: boolean; in: boolean; out: boolean; sql: boolean}>;
    setCardOpenMap: React.Dispatch<React.SetStateAction<Record<number, any>>>;
    treeFolderMap: Record<number, boolean>;
    setTreeFolderMap: React.Dispatch<React.SetStateAction<Record<number, boolean>>>;
    markerResult?: any;  // v3.17 - 마커 검색 결과 (있을 때만 매칭 라인 박스 표시)
  }) {
  
  // 선택 op + 모든 자손 (depth 순서)
  const groupOps = useMemo(() => {
    const result: Operation[] = [op];
    const childrenOf = (parentSeq: number): Operation[] =>
      operations.filter(o => o.parent_seq === parentSeq);
    function collect(parent: Operation) {
      const kids = childrenOf(parent.seq);
      for (const k of kids) {
        result.push(k);
        collect(k);
      }
    }
    collect(op);
    return result;
  }, [op, operations]);
  
  // 그룹 통계
  const totalIn = groupOps.reduce((s, o) => s + (o.params_in?.length || 0), 0);
  const totalOut = groupOps.reduce((s, o) => s + (o.params_out?.length || 0), 0);
  const totalSql = groupOps.reduce((s, o) => s + (o.related_queries?.length || 0), 0);
  const totalMs = groupOps.reduce((s, o) => s + (o.duration_ms || 0), 0);
  
  // v1.9 - 카드 기본 상태: 모두 닫힘 (이전엔 첫 카드만 IN/OUT 자동 펼침)
  function getCardState(seq: number, _isFirst: boolean) {
    return cardOpenMap[seq] ?? {
      java: false,
      in: false,
      out: false,
      sql: false,
    };
  }
  
  function setCardField(seq: number, isFirst: boolean, field: "java" | "in" | "out" | "sql", val: boolean) {
    setCardOpenMap(prev => {
      // prev에서 직접 읽음 - 연속 호출 시 race condition 방지
      const cur = prev[seq] ?? { java: false, in: false, out: false, sql: false };
      return { ...prev, [seq]: { ...cur, [field]: val } };
    });
  }
  
  // 카드 묶음 모두 펼침/접기
  function setCardAll(seq: number, val: boolean) {
    setCardOpenMap(prev => ({
      ...prev,
      [seq]: { java: val, in: val, out: val, sql: val },
    }));
  }
  
  function isCardAllOpen(seq: number, isFirst: boolean) {
    const s = getCardState(seq, isFirst);
    return s.java && s.in && s.out && s.sql;
  }
  
  // v3.17 - 그룹(부모+자손) 안의 마커 매칭 라인 모음
  const markerMatchesInGroup = useMemo(() => {
    if (!markerResult || !markerResult.groups) return null;
    const seqsInGroup = new Set(groupOps.map(o => o.seq));
    const matched: Array<{ seq: number; opName: string; line_no: number; snippet: string; kind: string }> = [];
    for (const g of markerResult.groups) {
      if (!seqsInGroup.has(g.seq)) continue;
      for (const m of g.matches) {
        matched.push({
          seq: g.seq,
          opName: g.operation_name,
          line_no: m.line_no,
          snippet: m.snippet,
          kind: m.kind,
        });
      }
    }
    matched.sort((a, b) => a.line_no - b.line_no);
    return matched.length > 0 ? { matches: matched, query: markerResult.query } : null;
  }, [markerResult, groupOps]);
  
  return (
    <div className="p-3 space-y-3">
      {/* v1.6 - 그룹 헤더: 모든 정보를 한 줄로 (공간 절약) */}
      <div className="border border-brand/40 bg-brand/[0.04] rounded-lg px-3 py-2 flex items-center gap-3 flex-wrap">
        <Layers size={fontSize + 1} className="text-brand flex-shrink-0" />
        <span className="font-bold flex-shrink-0" style={{ fontSize: fontSize + 1 }}>
          {displayOpName(op.operation_name)}
        </span>
        <span className="text-muted flex-shrink-0" style={{ fontSize: fontSize - 1 }}>그룹</span>
        <span className="px-1.5 py-0.5 rounded font-bold flex-shrink-0"
          style={{ background: "rgb(13 148 136)", color: "white", fontSize: fontSize - 3 }}>
          {groupOps.length}개
        </span>
        {/* 통계 - 같은 줄 우측 */}
        <span className="text-muted flex-shrink-0" style={{ fontSize: fontSize - 1 }}>·</span>
        <span style={{ fontSize: fontSize - 1 }}>
          <span className="text-muted">입력 </span><strong>{totalIn}</strong>
        </span>
        <span style={{ fontSize: fontSize - 1 }}>
          <span className="text-muted">결과 </span><strong>{totalOut}</strong>
        </span>
        <span style={{ fontSize: fontSize - 1 }}>
          <span className="text-muted">SQL </span><strong>{totalSql}</strong>
        </span>
        <span style={{ fontSize: fontSize - 1 }}>
          <span className="text-muted">실행 </span><strong>{totalMs}ms</strong>
        </span>
        <span className="ml-auto text-muted truncate" style={{ fontSize: fontSize - 3 }}
          title="좌측 [▶/▼]로 자식 묶음 펼침 · 각 카드 우측 [펼침/접기] · 패널 우상단 [모두 펼침/접기]로 전체 일괄">
          💡 [▶/▼] 자식 · 카드 [펼침] · 우상단 [모두]
        </span>
      </div>
      
      {/* v3.17 - 마커 검색 매칭 라인 (이 그룹 안에 있는 것만) */}
      {markerMatchesInGroup && (
        <div className="rounded-lg border-2 px-3 py-2"
          style={{
            borderColor: "rgb(245 158 11)",
            background: "rgb(254 243 199 / 0.4)",
          }}>
          <div className="flex items-center gap-2 mb-2">
            <span className="font-bold" style={{ fontSize: fontSize, color: "rgb(180 83 9)" }}>
              🔍 마커 매칭
            </span>
            <span className="mono px-1.5 py-0.5 rounded text-white font-bold"
              style={{ fontSize: fontSize - 2, background: "rgb(245 158 11)" }}>
              {markerMatchesInGroup.query}
            </span>
            <span className="text-muted" style={{ fontSize: fontSize - 1 }}>
              이 그룹에서 {markerMatchesInGroup.matches.length}건
            </span>
          </div>
          <div className="space-y-1 max-h-40 overflow-y-auto">
            {markerMatchesInGroup.matches.map((m, i) => (
              <div key={i}
                className="flex items-start gap-2 px-2 py-1 rounded hover:bg-amber-200/30 cursor-pointer"
                onClick={() => {
                  if (m.seq !== op.seq) jumpToOp(m.seq);
                  copyToClipboard(m.snippet, "스니펫 복사됨");
                }}
                title="클릭: 해당 컴포넌트로 이동 + 스니펫 복사">
                <span className="mono flex-shrink-0 px-1 rounded font-bold"
                  style={{
                    fontSize: fontSize - 3,
                    background: "rgb(245 158 11)",
                    color: "white",
                    minWidth: 50,
                    textAlign: "center",
                  }}>
                  L{m.line_no}
                </span>
                <span className="mono flex-shrink-0 text-muted uppercase tracking-wider"
                  style={{ fontSize: fontSize - 3, minWidth: 36 }}>
                  {m.kind}
                </span>
                <span className="mono flex-1 truncate"
                  style={{ fontSize: fontSize - 2 }}
                  title={m.snippet}>
                  {m.snippet}
                </span>
                {m.seq !== op.seq && (
                  <span className="text-muted truncate flex-shrink-0"
                    style={{ fontSize: fontSize - 3, maxWidth: 140 }}
                    title={m.opName}>
                    {displayOpName(m.opName)}
                  </span>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
      
      {/* v1.3 - 폴더 트리 구조 (윈도우 탐색기 스타일).
          부모 카드 옆 [▶/▼]로 자식 묶음 펼치기/접기.
          treeFolderMap: 어떤 op의 자식들을 펼쳤는지 */}
      <FolderCard
        op={op}
        operations={operations}
        fontSize={fontSize}
        jumpToOp={jumpToOp}
        revealInLeftTree={revealInLeftTree}
        getCardState={getCardState}
        setCardField={setCardField}
        setCardAll={setCardAll}
        isCardAllOpen={isCardAllOpen}
        treeFolderMap={treeFolderMap}
        setTreeFolderMap={setTreeFolderMap}
        isFirst={true}
      />
    </div>
  );
}


// v1.3 - 폴더 트리 카드 (재귀)
// 부모 카드 좌측에 ▶/▼ 토글, 그 아래 자식들 들여쓰기
function FolderCard({ op, operations, fontSize, jumpToOp, revealInLeftTree,
  getCardState, setCardField, setCardAll, isCardAllOpen,
  treeFolderMap, setTreeFolderMap, isFirst }: any) {
  
  const children = operations.filter((o: Operation) => o.parent_seq === op.seq);
  const hasChildren = children.length > 0;
  // 폴더 펼침 상태 (기본: 루트만 펼침, 하위는 닫힘)
  // v1.9 - 폴더 기본 닫힘 (이전엔 루트만 자동 펼침)
  const folderOpen = treeFolderMap[op.seq] ?? false;
  
  function toggleFolder() {
    setTreeFolderMap((prev: any) => ({ ...prev, [op.seq]: !folderOpen }));
  }
  
  return (
    <div>
      <div className="flex items-start gap-1">
        {/* 폴더 토글 [▶/▼] - 자식 있을 때만 */}
        <button onClick={toggleFolder}
          disabled={!hasChildren}
          className={`mt-2 flex-shrink-0 w-5 h-5 rounded-sm flex items-center justify-center transition-colors ${
            hasChildren
              ? "hover:bg-brand hover:text-white text-muted border border-border"
              : "opacity-0 cursor-default"
          }`}
          style={{ fontSize: fontSize - 1 }}
          title={hasChildren ? (folderOpen ? `자식 ${children.length}개 접기` : `자식 ${children.length}개 펼침`) : ""}>
          {hasChildren ? (folderOpen ? "▼" : "▶") : ""}
        </button>
        
        {/* 본 카드 */}
        <div className="flex-1 min-w-0">
          <OpGroupCard
            op={op}
            fontSize={fontSize}
            jumpToOp={jumpToOp}
            revealInLeftTree={revealInLeftTree}
            state={getCardState(op.seq, isFirst)}
            setField={(f: any, v: any) => setCardField(op.seq, isFirst, f, v)}
            setCardAll={(v: boolean) => setCardAll(op.seq, v)}
            allOpen={isCardAllOpen(op.seq, isFirst)}
            childrenCount={children.length}
            folderOpen={folderOpen}
            onToggleFolder={hasChildren ? toggleFolder : undefined}
          />
        </div>
      </div>
      
      {/* v2.5 - 자식 카드 묶음 (사각형 박스로 강조) */}
      {hasChildren && folderOpen && (
        <div className="mt-2 ml-4 rounded-lg border border-brand/40 bg-brand/[0.03] p-2 space-y-2">
          {children.map((child: Operation) => (
            <FolderCard
              key={child.seq}
              op={child}
              operations={operations}
              fontSize={fontSize}
              jumpToOp={jumpToOp}
              revealInLeftTree={revealInLeftTree}
              getCardState={getCardState}
              setCardField={setCardField}
              setCardAll={setCardAll}
              isCardAllOpen={isCardAllOpen}
              treeFolderMap={treeFolderMap}
              setTreeFolderMap={setTreeFolderMap}
              isFirst={false}
            />
          ))}
        </div>
      )}
    </div>
  );
}


function OpGroupCard({ op, fontSize, jumpToOp, revealInLeftTree, state, setField, setCardAll, allOpen, childrenCount, folderOpen, onToggleFolder }:
  { op: Operation; fontSize: number;
    jumpToOp: (seq: number) => void;
    revealInLeftTree: (seq: number) => void;
    state: {java: boolean; in: boolean; out: boolean; sql: boolean};
    setField: (f: "java" | "in" | "out" | "sql", v: boolean) => void;
    setCardAll: (v: boolean) => void;
    allOpen: boolean;
    childrenCount?: number;
    folderOpen?: boolean;
    onToggleFolder?: () => void; }) {
  
  const inCount = op.params_in?.length || 0;
  const outCount = op.params_out?.length || 0;
  const sqlCount = op.related_queries?.length || 0;
  
  // v2.3 - SQL이 1건이면 마운트 시 자동 펼침 (한 번만 - 사용자가 닫으면 그대로 유지)
  const autoOpenedRef = useRef(false);
  useEffect(() => {
    if (!autoOpenedRef.current && sqlCount === 1 && !state.sql) {
      setField("sql", true);
      autoOpenedRef.current = true;
    }
    // sqlCount 의존성만 - state.sql 변화엔 재실행 X
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sqlCount]);
  
  let domainColor = "rgb(100 116 139)";
  if (op.domain?.includes("프로세스")) domainColor = "rgb(124 58 237)";
  else if (op.domain?.includes("엔터티")) domainColor = "rgb(13 148 136)";
  else if (op.domain?.includes("연동")) domainColor = "rgb(217 119 6)";
  
  return (
    <div className="border border-border rounded-lg overflow-hidden bg-surface">
      {/* 카드 헤더 */}
      <div className="px-3 py-2 bg-surface2/30 border-b border-border flex items-center gap-2 flex-wrap">
        <span className="px-1 rounded-sm flex-shrink-0 font-bold"
          style={{ background: domainColor + "22", color: domainColor, fontSize: fontSize - 3,
            border: `1px solid ${domainColor}40` }}>
          d{op.depth}
        </span>
        {op.result_status === "true" ? (
          <CheckCircle2 size={fontSize} className="text-success flex-shrink-0" />
        ) : op.result_status === "false" ? (
          <XCircle size={fontSize} className="text-danger flex-shrink-0" />
        ) : null}
        {/* v2.0 - 클릭 시 좌측 트리에만 위치 표시 (우측은 그대로) */}
        <button onClick={() => revealInLeftTree(op.seq)}
          className="font-bold hover:underline truncate" style={{ fontSize: fontSize + 1 }}
          title="좌측 트리에서 이 노드 위치 표시 (우측 화면은 그대로)">
          {displayOpName(op.operation_name)}
        </button>
        {op.component && (
          <span className="text-muted truncate" style={{ fontSize: fontSize - 2, maxWidth: 200 }}
            title={op.component}>
            · {op.component}
          </span>
        )}
        {/* v1.3/v2.5 - 자식 수 (있을 때) - 동적 ▶/▼ + 클릭 시 폴더 토글 */}
        {childrenCount && childrenCount > 0 && (
          onToggleFolder ? (
            <button onClick={onToggleFolder}
              className="px-1.5 py-0.5 rounded-sm font-semibold flex-shrink-0 hover:bg-brand hover:text-white hover:border-brand transition-colors"
              style={{ background: folderOpen ? "rgb(13 148 136 / 0.15)" : "rgb(var(--c-border))",
                color: folderOpen ? "rgb(13 148 136)" : "rgb(var(--c-muted))",
                border: folderOpen ? "1px solid rgb(13 148 136 / 0.4)" : "1px solid transparent",
                fontSize: fontSize - 3 }}
              title={folderOpen ? `자식 ${childrenCount}개 접기` : `자식 ${childrenCount}개 펼치기`}>
              {folderOpen ? "▼" : "▶"}({childrenCount})
            </button>
          ) : (
            <span className="px-1.5 py-0.5 rounded-sm font-semibold flex-shrink-0"
              style={{ background: "rgb(var(--c-border))", color: "rgb(var(--c-muted))",
                fontSize: fontSize - 3 }}
              title={`자식 ${childrenCount}개`}>
              ▶({childrenCount})
            </span>
          )
        )}
        {op.duration_ms !== null && (
          <span className="ml-auto tabular-nums font-bold flex-shrink-0"
            style={{
              color: op.duration_ms > 100 ? "rgb(220 38 38)"
                : op.duration_ms > 10 ? "rgb(217 119 6)" : "rgb(13 148 136)",
              fontSize: fontSize - 1
            }}>
            {op.duration_ms}ms
          </span>
        )}
        {/* v1.3 - 펼침/접기 텍스트 버튼 (자기 4섹션 일괄) */}
        <button onClick={() => setCardAll(!allOpen)}
          className="flex-shrink-0 px-2 py-0.5 rounded-sm border border-border hover:bg-brand hover:text-white hover:border-brand transition-colors font-semibold"
          style={{ fontSize: fontSize - 2 }}
          title={allOpen ? "이 카드의 4개 섹션 모두 접기" : "이 카드의 4개 섹션 모두 펼침"}>
          {allOpen ? "접기" : "펼침"}
        </button>
      </div>
      
      {/* 풀 경로 */}
      {op.logical_path && (
        <div className="px-3 py-1 border-b border-border/40 mono text-muted break-all"
          style={{ fontSize: fontSize - 2 }}>
          {op.model_root && <span className="font-semibold mr-1">[{op.model_root}]</span>}
          {op.logical_path}
        </div>
      )}
      
      {/* 자바 구현 토글 */}
      {(op.java_class || op.java_method) && (
        <FoldRow
          label="자바 구현"
          summary={op.java_method ? <span className="mono">{op.java_method}</span> : undefined}
          open={state.java} onToggle={() => setField("java", !state.java)} fontSize={fontSize}>
          <div className="px-3 py-2 space-y-0.5" style={{ fontSize: fontSize - 1 }}>
            {op.java_class && <KV2 label="클래스" value={op.java_class} fontSize={fontSize} mono breakAll />}
            {op.java_method && <KV2 label="메서드" value={op.java_method} fontSize={fontSize} mono />}
            {op.java_dto && <KV2 label="DTO" value={op.java_dto} fontSize={fontSize} mono />}
          </div>
        </FoldRow>
      )}
      
      {/* v1.3/v2.2 - LData 입력+결과 한 줄, 둘 중 하나 클릭 시 둘 다 토글 (쌍으로 동작) */}
      {(() => {
        const ldataOpen = state.in || state.out;  // 둘 중 하나라도 열려있으면 열림
        const hasAny = inCount > 0 || outCount > 0;
        const toggleBoth = () => {
          if (!hasAny) return;
          const next = !ldataOpen;
          // 데이터 있는 쪽만 켜고 끄기
          setField("in", next && inCount > 0);
          setField("out", next && outCount > 0);
        };
        return (
          <div className="border-t border-border/40 grid grid-cols-2 divide-x divide-border/40">
            {/* IN - 클릭 시 둘 다 토글 */}
            <button
              onClick={hasAny ? toggleBoth : undefined}
              disabled={!hasAny}
              className={`px-3 py-1.5 flex items-center gap-2 text-left transition-colors ${
                !hasAny ? "opacity-40 cursor-default" : "hover:bg-surface2/40"
              }`}
              style={{ fontSize: fontSize - 1 }}>
              {hasAny && (
                ldataOpen ? <ChevronDown size={fontSize - 1} className="text-muted flex-shrink-0" />
                          : <ChevronRight size={fontSize - 1} className="text-muted flex-shrink-0" />
              )}
              {!hasAny && <span style={{ width: fontSize - 1 }} />}
              <span className="font-semibold">LData 입력</span>
              <span className="px-1.5 py-0.5 rounded-sm font-bold flex-shrink-0"
                style={{
                  background: inCount > 0 ? "rgb(37 99 235 / 0.15)" : "rgb(var(--c-border))",
                  color: inCount > 0 ? "rgb(37 99 235)" : "rgb(var(--c-muted))",
                  fontSize: fontSize - 3,
                  border: inCount > 0 ? "1px solid rgb(37 99 235 / 0.4)" : "none",
                }}>
                {inCount}개
              </span>
            </button>
            {/* OUT - 동일 토글 */}
            <button
              onClick={hasAny ? toggleBoth : undefined}
              disabled={!hasAny}
              className={`px-3 py-1.5 flex items-center gap-2 text-left transition-colors ${
                !hasAny ? "opacity-40 cursor-default" : "hover:bg-surface2/40"
              }`}
              style={{ fontSize: fontSize - 1 }}>
              {hasAny && (
                ldataOpen ? <ChevronDown size={fontSize - 1} className="text-muted flex-shrink-0" />
                          : <ChevronRight size={fontSize - 1} className="text-muted flex-shrink-0" />
              )}
              {!hasAny && <span style={{ width: fontSize - 1 }} />}
              <span className="font-semibold">LData 결과</span>
              <span className="px-1.5 py-0.5 rounded-sm font-bold flex-shrink-0"
                style={{
                  background: outCount > 0 ? "rgb(13 148 136 / 0.15)" : "rgb(var(--c-border))",
                  color: outCount > 0 ? "rgb(13 148 136)" : "rgb(var(--c-muted))",
                  fontSize: fontSize - 3,
                  border: outCount > 0 ? "1px solid rgb(13 148 136 / 0.4)" : "none",
                }}>
                {outCount}개
              </span>
            </button>
          </div>
        );
      })()}
      
      {/* v2.4 - IN/OUT 표 영역: 항상 2열로 빈 칸 유지 (한쪽 0개여도 자리 보존) */}
      {(state.in || state.out) && (inCount > 0 || outCount > 0) && (
        <div className="grid grid-cols-2 divide-x divide-border/40 border-t border-border/40">
          {/* IN 칸 */}
          <div className="px-3 py-2">
            {inCount > 0 ? (
              <LDataTable rows={op.params_in!} fontSize={fontSize} accent="rgb(37 99 235)" />
            ) : (
              <div className="text-muted text-center py-4 italic" style={{ fontSize: fontSize - 1 }}>
                입력 없음
              </div>
            )}
          </div>
          {/* OUT 칸 */}
          <div className="px-3 py-2">
            {outCount > 0 ? (
              <LDataTable rows={op.params_out!} fontSize={fontSize} accent="rgb(13 148 136)" />
            ) : (
              <div className="text-muted text-center py-4 italic" style={{ fontSize: fontSize - 1 }}>
                결과 없음
              </div>
            )}
          </div>
        </div>
      )}
      
      {/* v2.6 - LMultiData (표 데이터, 상세 히스토리) - LData 바로 아래 */}
      {op.multidata && op.multidata.length > 0 && (
        <FoldRow
          label="LData 상세목록"
          countLabel={`${op.multidata.length}건 (총 ${op.multidata.reduce((s, m) => s + (m.rows?.length || 0), 0)}행)`}
          countColor="rgb(168 85 247)"
          open={!!(state as any).multi}
          onToggle={() => setField("multi" as any, !(state as any).multi)}
          fontSize={fontSize}>
          <div className="px-3 py-2 space-y-3">
            {op.multidata.map((md, mi) => (
              <LMultiDataTable key={mi} md={md} fontSize={fontSize} />
            ))}
          </div>
        </FoldRow>
      )}
      
      {/* v1.4 - JSON VALUE 라인 (있을 때만) */}
      {op.json_values && op.json_values.length > 0 && (
        <FoldRow
          label="JSON 값"
          countLabel={`${op.json_values.length}건`}
          countColor="rgb(217 119 6)"
          open={!!(state as any).json}
          onToggle={() => setField("json" as any, !(state as any).json)}
          fontSize={fontSize}>
          <div className="px-3 py-2 space-y-1">
            {op.json_values.map((j, idx) => (
              <pre key={idx} className="bg-surface2/30 p-2 rounded mono whitespace-pre-wrap break-all border border-border/40"
                style={{ fontSize: fontSize - 2 }}>
                <span className="text-muted">L{j.line_no}: </span>{j.json_text}
              </pre>
            ))}
          </div>
        </FoldRow>
      )}
      
      {/* SQL 토글 */}
      <FoldRow
        label="관련 SQL"
        countLabel={`${sqlCount}건`}
        countColor="rgb(124 58 237)"
        open={state.sql} onToggle={() => setField("sql", !state.sql)} fontSize={fontSize}
        disabled={sqlCount === 0}>
        {sqlCount > 0 && (
          <div className="px-3 py-2 space-y-1.5">
            {op.related_queries.map((q: any) => (
              <RelatedQuery key={q.id} q={q} fontSize={fontSize} />
            ))}
          </div>
        )}
      </FoldRow>
    </div>
  );
}


// 접기/펼치기 행 - 닫혔을 땐 카운트 표시, 열렸을 땐 children
function FoldRow({ label, countLabel, countColor, summary, open, onToggle, fontSize, disabled, children }: {
  label: string; countLabel?: string; countColor?: string;
  summary?: React.ReactNode;
  open: boolean; onToggle: () => void; fontSize: number; disabled?: boolean; children?: React.ReactNode;
}) {
  return (
    <div className="border-t border-border/40">
      <button onClick={disabled ? undefined : onToggle}
        className={`w-full px-3 py-1.5 flex items-center gap-2 text-left transition-colors ${
          disabled ? "opacity-40 cursor-default" : "hover:bg-surface2/40"
        }`}
        style={{ fontSize: fontSize - 1 }}>
        {!disabled && (
          open ? <ChevronDown size={fontSize - 1} className="text-muted flex-shrink-0" />
               : <ChevronRight size={fontSize - 1} className="text-muted flex-shrink-0" />
        )}
        {disabled && <span style={{ width: fontSize - 1 }} />}
        <span className="font-semibold flex-shrink-0">{label}</span>
        {countLabel && (
          <span className="px-1.5 py-0.5 rounded-sm font-bold flex-shrink-0"
            style={{
              background: countColor ? `${countColor}22` : "rgb(var(--c-border))",
              color: countColor || "rgb(var(--c-muted))",
              fontSize: fontSize - 3,
              border: countColor ? `1px solid ${countColor}40` : "none",
            }}>
            {countLabel}
          </span>
        )}
        {summary && !open && (
          <span className="text-muted truncate" style={{ fontSize: fontSize - 2 }}>: {summary}</span>
        )}
      </button>
      {open && !disabled && children}
    </div>
  );
}


function KV2({ label, value, fontSize, mono = false, breakAll = false }: any) {
  return (
    <div className="flex gap-2" style={{ fontSize: fontSize - 1 }}>
      <span className="text-muted flex-shrink-0" style={{ minWidth: 70 }}>{label}:</span>
      <span className={`${mono ? "mono" : ""} ${breakAll ? "break-all" : ""}`}>{value}</span>
    </div>
  );
}


function HotspotsPanel({ insights, jumpToOp, fontSize }: any) {
  return (
    <div className="p-3 space-y-3">
      <div>
        <div className="flex items-center gap-2 mb-2">
          <Zap size={fontSize + 1} className="text-warning" />
          <span className="font-bold uppercase tracking-wider" style={{ fontSize: fontSize - 1 }}>
            성능 핫스팟 - 가장 오래 걸린 컴포넌트
          </span>
        </div>
        {insights.hotspots.length === 0 ? (
          <div className="text-center text-muted py-4">실행 시간 정보 없음</div>
        ) : (
          <table className="w-full" style={{ fontSize: fontSize - 1 }}>
            <thead className="text-muted" style={{ fontSize: fontSize - 2 }}>
              <tr className="border-b border-border">
                <th className="text-left py-1 pr-2">#</th>
                <th className="text-left py-1 pr-2">컴포넌트</th>
                <th className="text-left py-1 pr-2">도메인</th>
                <th className="text-right py-1 pr-2">시간</th>
                <th className="text-right py-1">SQL</th>
              </tr>
            </thead>
            <tbody>
              {insights.hotspots.map((h: any, i: number) => (
                <tr key={h.seq} onClick={() => jumpToOp(h.seq)}
                  className="border-b border-border/40 cursor-pointer hover:bg-surface2/40">
                  <td className="py-1 pr-2 text-muted tabular-nums">{i + 1}</td>
                  <td className="py-1 pr-2 font-semibold">{displayOpName(h.operation_name)}</td>
                  <td className="py-1 pr-2 text-muted" style={{ fontSize: fontSize - 2 }}>
                    {h.domain?.replace(/^\d+\./, "")}
                  </td>
                  <td className="py-1 pr-2 text-right tabular-nums font-bold"
                    style={{ color: h.duration_ms > 100 ? "rgb(220 38 38)"
                      : h.duration_ms > 10 ? "rgb(217 119 6)" : "rgb(13 148 136)" }}>
                    {h.duration_ms}ms
                  </td>
                  <td className="py-1 text-right tabular-nums">{h.sql_count}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      
      <div>
        <div className="flex items-center gap-2 mb-2">
          <Database size={fontSize + 1} className="text-brand" />
          <span className="font-bold uppercase tracking-wider" style={{ fontSize: fontSize - 1 }}>
            SQL 핫스팟 - 가장 많이 호출된 테이블
          </span>
        </div>
        {insights.sql_hotspots.length === 0 ? (
          <div className="text-center text-muted py-4">SQL 정보 없음</div>
        ) : (
          <table className="w-full" style={{ fontSize: fontSize - 1 }}>
            <thead className="text-muted" style={{ fontSize: fontSize - 2 }}>
              <tr className="border-b border-border">
                <th className="text-left py-1 pr-2">테이블</th>
                <th className="text-right py-1 pr-2">호출 수</th>
                <th className="text-right py-1">누적 시간</th>
              </tr>
            </thead>
            <tbody>
              {insights.sql_hotspots.map((s: any) => (
                <tr key={s.table} className="border-b border-border/40">
                  <td className="py-1 pr-2 mono">{s.table}</td>
                  <td className="py-1 pr-2 text-right tabular-nums font-bold">{s.count}</td>
                  <td className="py-1 text-right tabular-nums"
                    style={{ color: s.total_ms > 100 ? "rgb(220 38 38)"
                      : s.total_ms > 10 ? "rgb(217 119 6)" : "rgb(13 148 136)" }}>
                    {s.total_ms}ms
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}


// =================================================================
// 우측 - N+1 탭
// =================================================================
function NPlusOnePanel({ insights, operations, jumpToOp, fontSize }: any) {
  return (
    <div className="p-3 space-y-3">
      <div className="flex items-center gap-2 mb-1">
        <Repeat size={fontSize + 1} className="text-warning" />
        <span className="font-bold uppercase tracking-wider" style={{ fontSize: fontSize - 1 }}>
          반복 호출 컴포넌트 - N+1 가능성
        </span>
      </div>
      <div className="text-muted mb-2" style={{ fontSize: fontSize - 2 }}>
        같은 컴포넌트가 여러 번 호출된 경우입니다. 루프 안에서 호출하지 않고 일괄 조회로 개선 가능.
      </div>
      
      {insights.n_plus_1.length === 0 ? (
        <div className="text-center text-muted py-4">반복 호출 없음 (좋은 신호)</div>
      ) : (
        <div className="space-y-2">
          {insights.n_plus_1.map((n: any, i: number) => {
            // 해당 컴포넌트의 모든 호출 위치
            const callSites = operations.filter((o: any) =>
              o.operation_name === n.operation_name && o.java_method === n.java_method
            );
            return (
              <div key={i} className="border border-border rounded p-2">
                <div className="flex items-center gap-2 mb-1">
                  <span className="font-bold px-1 rounded-sm bg-warning text-white"
                    style={{ fontSize: fontSize - 2 }}>{n.count}회</span>
                  <span className="font-bold" style={{ fontSize: fontSize - 1 }}>{displayOpName(n.operation_name)}</span>
                  {n.java_method && (
                    <span className="mono text-muted" style={{ fontSize: fontSize - 2 }}>{n.java_method}</span>
                  )}
                </div>
                <div className="flex flex-wrap gap-1 mt-1">
                  {callSites.map((cs: any) => (
                    <button key={cs.seq} onClick={() => jumpToOp(cs.seq)}
                      className="mono px-1.5 py-0.5 rounded bg-surface2 hover:bg-brand/20 text-muted hover:text-brand"
                      style={{ fontSize: fontSize - 3 }}
                      title={`L${cs.start_line}-${cs.end_line} · ${cs.duration_ms}ms · depth ${cs.depth}`}>
                      #{cs.seq} {cs.duration_ms !== null ? `${cs.duration_ms}ms` : ""}
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}


// =================================================================
// 우측 - 호출관계 탭 (v0.98 - DEVON 분석기 흡수)
// 누가 이 컴포넌트를 부르는지(callers) / 이 컴포넌트가 누구를 부르는지(callees)
// =================================================================
function CallGraphPanel({ insights, operations, jumpToOp, fontSize }: any) {
  const [selectedName, setSelectedName] = useState<string | null>(
    insights.call_graph && insights.call_graph.length > 0 ? insights.call_graph[0].name : null
  );
  const [filter, setFilter] = useState("");
  
  if (!insights.call_graph || insights.call_graph.length === 0) {
    return (
      <div className="flex-1 flex items-center justify-center text-muted text-center p-8">
        <div><GitBranch size={32} className="mx-auto mb-2 opacity-40" />호출 관계 데이터 없음</div>
      </div>
    );
  }
  
  const filtered = filter
    ? insights.call_graph.filter((cg: any) => cg.name.toLowerCase().includes(filter.toLowerCase()))
    : insights.call_graph;
  const selected = insights.call_graph.find((cg: any) => cg.name === selectedName);
  const callSites = selected ? operations.filter((o: any) => o.operation_name === selected.name) : [];
  
  return (
    <div className="flex h-full">
      {/* 좌측: 컴포넌트 목록 */}
      <div className="border-r border-border flex flex-col" style={{ width: "45%" }}>
        <div className="p-2 border-b border-border bg-surface2/30">
          <div className="flex items-center gap-1.5 mb-1.5">
            <GitBranch size={fontSize} className="text-brand" />
            <span className="font-bold uppercase tracking-wider text-muted"
              style={{ fontSize: fontSize - 2 }}>호출 관계 그래프</span>
          </div>
          <input value={filter} onChange={e => setFilter(e.target.value)}
            placeholder="컴포넌트명 검색..."
            className="input w-full text-[10px]" />
        </div>
        <div className="flex-1 overflow-y-auto">
          {filtered.map((cg: any) => (
            <div key={cg.name}
              onClick={() => setSelectedName(cg.name)}
              className={`px-2 py-1.5 cursor-pointer border-b border-border/40 transition-colors ${
                selectedName === cg.name ? "bg-brand/15" : "hover:bg-surface2/40"
              }`}
              style={{ fontSize: fontSize - 1 }}>
              <div className="flex items-center gap-1.5">
                <span className="font-semibold truncate flex-1" title={cg.name}>{cg.name}</span>
                <span className="font-bold tabular-nums px-1 rounded-sm flex-shrink-0"
                  style={{ background: "rgb(13 148 136 / 0.15)", color: "rgb(13 148 136)", fontSize: fontSize - 3 }}
                  title={`${cg.total_calls}회 호출`}>
                  ×{cg.total_calls}
                </span>
                <span className="tabular-nums text-muted flex-shrink-0"
                  style={{ fontSize: fontSize - 3 }}>
                  {cg.total_ms}ms
                </span>
              </div>
              <div className="text-muted mt-0.5 flex gap-2" style={{ fontSize: fontSize - 3 }}>
                {cg.callers.length > 0 && <span>← {cg.callers.length}곳에서 호출</span>}
                {cg.callees.length > 0 && <span>→ {cg.callees.length}개 호출</span>}
              </div>
            </div>
          ))}
        </div>
      </div>
      
      {/* 우측: 선택 컴포넌트 상세 */}
      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {!selected ? (
          <div className="text-center text-muted py-8">컴포넌트를 선택하세요</div>
        ) : (
          <>
            <div>
              <div className="font-bold mb-1" style={{ fontSize: fontSize + 1 }}>{selected.name}</div>
              <div className="text-muted" style={{ fontSize: fontSize - 1 }}>
                총 <strong className="text-text">{selected.total_calls}</strong>회 호출 · 누적 <strong className="text-text">{selected.total_ms}ms</strong>
              </div>
            </div>
            
            {/* Callers - 이 컴포넌트를 호출하는 곳 */}
            <div>
              <div className="flex items-center gap-1.5 mb-1.5 pb-1 border-b border-border/40">
                <span className="text-muted" style={{ fontSize: fontSize - 1 }}>←</span>
                <span className="font-bold uppercase tracking-wider text-muted"
                  style={{ fontSize: fontSize - 2 }}>호출자 (Callers) - 이 컴포넌트를 부르는 곳</span>
              </div>
              {selected.callers.length === 0 ? (
                <div className="text-muted" style={{ fontSize: fontSize - 1 }}>(루트 - 호출자 없음)</div>
              ) : (
                <div className="space-y-1">
                  {selected.callers.map((c: any) => (
                    <button key={c.name}
                      onClick={() => setSelectedName(c.name)}
                      className="w-full text-left flex items-center gap-2 px-2 py-1 rounded hover:bg-surface2/40"
                      style={{ fontSize: fontSize - 1 }}>
                      <span className="text-muted flex-shrink-0" style={{ fontSize: fontSize - 2 }}>×{c.count}</span>
                      <span className="font-semibold flex-1 truncate">{c.name}</span>
                      <ChevronRight size={fontSize - 2} className="text-muted flex-shrink-0" />
                    </button>
                  ))}
                </div>
              )}
            </div>
            
            {/* Callees - 이 컴포넌트가 호출하는 곳 */}
            <div>
              <div className="flex items-center gap-1.5 mb-1.5 pb-1 border-b border-border/40">
                <span className="text-muted" style={{ fontSize: fontSize - 1 }}>→</span>
                <span className="font-bold uppercase tracking-wider text-muted"
                  style={{ fontSize: fontSize - 2 }}>호출 대상 (Callees) - 이 컴포넌트가 부르는 곳</span>
              </div>
              {selected.callees.length === 0 ? (
                <div className="text-muted" style={{ fontSize: fontSize - 1 }}>(리프 - 호출 대상 없음)</div>
              ) : (
                <div className="space-y-1">
                  {selected.callees.map((c: any) => (
                    <button key={c.name}
                      onClick={() => setSelectedName(c.name)}
                      className="w-full text-left flex items-center gap-2 px-2 py-1 rounded hover:bg-surface2/40"
                      style={{ fontSize: fontSize - 1 }}>
                      <span className="text-muted flex-shrink-0" style={{ fontSize: fontSize - 2 }}>×{c.count}</span>
                      <span className="font-semibold flex-1 truncate">{c.name}</span>
                      <ChevronRight size={fontSize - 2} className="text-muted flex-shrink-0" />
                    </button>
                  ))}
                </div>
              )}
            </div>
            
            {/* 실제 호출 위치 - 트리로 점프 */}
            {callSites.length > 0 && (
              <div>
                <div className="flex items-center gap-1.5 mb-1.5 pb-1 border-b border-border/40">
                  <Box size={fontSize} className="text-muted" />
                  <span className="font-bold uppercase tracking-wider text-muted"
                    style={{ fontSize: fontSize - 2 }}>실제 호출 위치 ({callSites.length})</span>
                </div>
                <div className="flex flex-wrap gap-1">
                  {callSites.map((cs: any) => (
                    <button key={cs.seq} onClick={() => jumpToOp(cs.seq)}
                      className="mono px-1.5 py-0.5 rounded bg-surface2 hover:bg-brand/20 text-muted hover:text-brand"
                      style={{ fontSize: fontSize - 3 }}
                      title={`L${cs.start_line} · ${cs.duration_ms}ms · depth ${cs.depth}`}>
                      #{cs.seq} {cs.duration_ms !== null ? `${cs.duration_ms}ms` : ""}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}


// =================================================================
// 우측 - 요약 탭
// =================================================================
function SummaryPanel({ insights, jumpToOp, fontSize }: any) {
  const maxDomainCount = Math.max(...insights.domain_stats.map((d: any) => d.count), 1);
  const maxDepthCount = Math.max(...insights.depth_stats.map((d: any) => d.count), 1);
  
  return (
    <div className="p-3 space-y-3">
      {/* 거래 요약 */}
      <Section title="거래 요약" fontSize={fontSize} icon={BarChart3}>
        <div className="grid grid-cols-2 gap-2">
          <Stat label="총 컴포넌트" value={insights.summary.total_operations} fontSize={fontSize} />
          <Stat label="총 실행 시간" value={`${insights.summary.total_duration_ms}ms`} fontSize={fontSize}
            color={insights.summary.total_duration_ms > 1000 ? "rgb(220 38 38)" : undefined} />
          <Stat label="총 SQL 호출" value={insights.summary.total_sql_calls} fontSize={fontSize} />
          <Stat label="최대 깊이" value={insights.summary.max_depth} fontSize={fontSize} />
          {insights.summary.failure_count > 0 && (
            <Stat label="실패" value={insights.summary.failure_count} fontSize={fontSize}
              color="rgb(220 38 38)" />
          )}
        </div>
      </Section>
      
      {/* 도메인 분포 */}
      <Section title="도메인 분포" fontSize={fontSize}>
        <div className="space-y-1">
          {insights.domain_stats.map((d: any) => {
            let color = "rgb(100 116 139)";
            if (d.domain?.includes("프로세스")) color = "rgb(124 58 237)";
            else if (d.domain?.includes("엔터티")) color = "rgb(13 148 136)";
            else if (d.domain?.includes("연동")) color = "rgb(217 119 6)";
            return (
              <div key={d.domain} className="flex items-center gap-2" style={{ fontSize: fontSize - 1 }}>
                <span className="text-muted truncate" style={{ minWidth: 140 }} title={d.domain}>
                  {d.domain?.replace(/^\d+\.\s*/, "") || "(미분류)"}
                </span>
                <div className="flex-1 h-3 rounded relative overflow-hidden" style={{ background: "rgb(var(--c-border))" }}>
                  <div className="absolute inset-y-0 left-0" style={{
                    background: color,
                    width: `${(d.count / maxDomainCount) * 100}%`,
                  }} />
                </div>
                <span className="tabular-nums font-bold flex-shrink-0" style={{ minWidth: 28, textAlign: "right" }}>
                  {d.count}
                </span>
                <span className="tabular-nums text-muted flex-shrink-0"
                  style={{ minWidth: 50, textAlign: "right", fontSize: fontSize - 2 }}>
                  {d.total_ms}ms
                </span>
              </div>
            );
          })}
        </div>
      </Section>
      
      {/* 깊이 분포 */}
      <Section title="호출 깊이 분포" fontSize={fontSize}>
        <div className="space-y-1">
          {insights.depth_stats.map((d: any) => (
            <div key={d.depth} className="flex items-center gap-2" style={{ fontSize: fontSize - 1 }}>
              <span className="mono text-muted" style={{ minWidth: 60 }}>depth {d.depth}</span>
              <div className="flex-1 h-3 rounded relative overflow-hidden" style={{ background: "rgb(var(--c-border))" }}>
                <div className="absolute inset-y-0 left-0 bg-brand" style={{
                  width: `${(d.count / maxDepthCount) * 100}%`,
                }} />
              </div>
              <span className="tabular-nums font-bold flex-shrink-0" style={{ minWidth: 28, textAlign: "right" }}>
                {d.count}
              </span>
            </div>
          ))}
        </div>
      </Section>
      
      {/* 실패 노드 */}
      {insights.failures.length > 0 && (
        <Section title={`실패 (${insights.failures.length})`} fontSize={fontSize} icon={AlertTriangle}>
          <div className="space-y-1">
            {insights.failures.map((f: any) => (
              <button key={f.seq} onClick={() => jumpToOp(f.seq)}
                className="w-full text-left px-2 py-1 rounded hover:bg-danger/10 flex items-center gap-2"
                style={{ fontSize: fontSize - 1 }}>
                <XCircle size={fontSize - 1} className="text-danger flex-shrink-0" />
                <span className="font-semibold flex-1 truncate">{displayOpName(f.operation_name)}</span>
                <span className="text-muted" style={{ fontSize: fontSize - 2 }}>
                  {f.domain?.replace(/^\d+\.\s*/, "")}
                </span>
                <span className="tabular-nums text-danger" style={{ fontSize: fontSize - 2 }}>{f.duration_ms}ms</span>
              </button>
            ))}
          </div>
        </Section>
      )}
    </div>
  );
}


// =================================================================
// 헬퍼들
// =================================================================
function Section({ title, children, fontSize, icon: Icon }: any) {
  return (
    <div>
      <div className="flex items-center gap-1.5 mb-1.5 pb-1 border-b border-border/40">
        {Icon && <Icon size={fontSize} className="text-muted" />}
        <span className="font-bold uppercase tracking-wider text-muted"
          style={{ fontSize: fontSize - 2 }}>{title}</span>
      </div>
      {children}
    </div>
  );
}


function Stat({ label, value, fontSize, color }: any) {
  return (
    <div className="border border-border rounded p-2">
      <div className="text-muted" style={{ fontSize: fontSize - 2 }}>{label}</div>
      <div className="font-bold tabular-nums" style={{ fontSize: fontSize + 4, color: color || undefined }}>
        {value}
      </div>
    </div>
  );
}


function KV({ label, value, fontSize, mono = false, break: brk = false }: any) {
  if (!value) return null;
  return (
    <div className="flex items-start gap-2" style={{ fontSize: fontSize - 1 }}>
      <span className="text-muted flex-shrink-0" style={{ minWidth: 80 }}>{label}:</span>
      <span className={`${mono ? "mono" : ""} ${brk ? "break-all" : ""} flex-1`}>{value}</span>
    </div>
  );
}


function RelatedQuery({ q, fontSize }: { q: any; fontSize: number }) {
  const [open, setOpen] = useState(false);
  const opColor = q.operation === "INSERT" ? "rgb(13 148 136)"
    : q.operation === "UPDATE" ? "rgb(217 119 6)"
    : q.operation === "DELETE" ? "rgb(220 38 38)"
    : q.operation === "SELECT" ? "rgb(37 99 235)"
    : q.operation === "DML" || q.operation === "MERGE" ? "rgb(168 85 247)"
    : "rgb(100 116 139)";
  
  return (
    <div className="border-l-2 rounded" style={{ borderColor: opColor }}>
      <div onClick={() => setOpen(!open)}
        className="cursor-pointer px-2 py-1 hover:bg-surface2/40 flex items-center gap-1.5"
        style={{ fontSize: fontSize - 1 }}>
        {open ? <ChevronDown size={fontSize - 2} className="text-muted" />
              : <ChevronRight size={fontSize - 2} className="text-muted" />}
        {q.operation && (
          <span className="font-bold px-1 rounded-sm"
            style={{ background: opColor, color: "white", fontSize: fontSize - 2 }}>
            {q.operation}
          </span>
        )}
        <span className="mono font-semibold truncate" style={{ maxWidth: 140 }}>
          {q.primary_table || "(?)"}
        </span>
        {q.meta?.logical_name && (
          <span className="truncate" style={{ fontSize: fontSize - 2, maxWidth: 120 }}>
            ── {q.meta.logical_name}
          </span>
        )}
        {q.meta?.owner_name && (
          <span className="mono" style={{ color: "rgb(124 58 237)", fontSize: fontSize - 2 }}>
            / {q.meta.owner_name}
          </span>
        )}
        <span className="ml-auto tabular-nums font-bold flex-shrink-0"
          style={{
            color: q.laptime_ms > 100 ? "rgb(220 38 38)"
              : q.laptime_ms > 10 ? "rgb(217 119 6)" : "rgb(13 148 136)",
            fontSize: fontSize - 2
          }}>
          {q.laptime_ms}ms
        </span>
      </div>
      
      {open && (
        <div className="bg-surface2/30 border-t border-border/40 px-2 py-1.5 space-y-1"
          style={{ fontSize: fontSize - 2 }}>
          {q.statement_id && (
            <div className="break-all">
              <span className="text-muted">Statement-Id:</span>{" "}
              <span className="mono">{q.statement_id}</span>
              {q.statement_action_ko && (
                <span className="ml-2 px-1 rounded-sm font-semibold"
                  style={{ background: "rgb(13 148 136 / 0.15)", color: "rgb(13 148 136)" }}>
                  {q.statement_action_ko}
                </span>
              )}
            </div>
          )}
          {(q.sql_text || q.sql_preview) && (
            <pre className="bg-surface p-1.5 rounded mono whitespace-pre-wrap break-all max-h-60 overflow-auto border border-border/40">
{q.sql_text || q.sql_preview}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}


function Highlight({ text, q }: { text: string; q: string }) {
  if (!q || !text) return <>{text}</>;
  const lower = text.toLowerCase();
  const lq = q.toLowerCase();
  const i = lower.indexOf(lq);
  if (i === -1) return <>{text}</>;
  return (
    <>
      {text.slice(0, i)}
      <mark style={{ background: "rgb(13 148 136 / 0.25)", color: "inherit", padding: 0, borderRadius: 2 }}>
        {text.slice(i, i + q.length)}
      </mark>
      {text.slice(i + q.length)}
    </>
  );
}
