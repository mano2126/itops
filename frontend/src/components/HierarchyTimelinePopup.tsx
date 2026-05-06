/**
 * 계층 II - 시간순 트리 (개발자 디버깅용).
 *
 * v0.91: DraggableWindow 공통 셸 활용 → 윈도우 동작은 셸이 담당.
 * 본 컴포넌트는 트리 콘텐츠만.
 */
import { useState, useMemo, useEffect } from "react";
import {
  FileText, ChevronRight, ChevronDown, Database, AlertCircle,
  Activity, Lock, Unlock, CheckCircle2, XCircle, ArrowRightCircle,
  ExternalLink
} from "lucide-react";
import DraggableWindow from "./DraggableWindow";

interface TimelineMeta {
  logical_name?: string | null;
  subject_area?: string | null;
  subject_leaf?: string | null;
  owner_id?: string | null;
  owner_name?: string | null;
  is_pii?: boolean;
  is_encrypted?: boolean;
  is_separated?: boolean;
  system_id?: string | null;
  model_name?: string | null;
}

interface TimelineItem {
  kind: "event" | "query" | "error";
  seq: number;
  timestamp: string | null;
  line_no: number | null;
  category?: string;
  type?: string;
  detail?: string | null;
  detail_ko?: string | null;
  event_meta?: TimelineMeta | null;  // v0.92 - 이벤트 detail의 Statement-Id 테이블 메타
  operation?: string;
  table?: string | null;
  statement_id?: string | null;
  statement_method?: string | null;
  statement_action_ko?: string | null;
  statement_table?: string | null;  // v0.92 - Statement-Id 안 테이블명
  laptime_ms?: number | null;
  sql_preview?: string | null;
  query_id?: number;
  error_code?: string;
  message?: string;
  column?: string;
  error_id?: number;
  meta?: TimelineMeta | null;
}

interface Props {
  data: any;
  timeline: TimelineItem[];
  onClose: () => void;
  onErrorClick?: (errorId: number) => void;
}

type Cycle = {
  index: number;
  start_ts: string | null;
  end_ts: string | null;
  start_line: number | null;
  items: TimelineItem[];
  has_commit: boolean;
  has_rollback: boolean;
  has_error: boolean;
  total_laptime_ms: number;
};

function buildCycles(timeline: TimelineItem[]): { cycles: Cycle[]; meta: TimelineItem[]; errors: TimelineItem[] } {
  const cycles: Cycle[] = [];
  const meta: TimelineItem[] = [];
  const errors: TimelineItem[] = [];
  let current: Cycle | null = null;
  
  for (const it of timeline) {
    if (it.kind === "error") {
      errors.push(it);
      if (current) { current.items.push(it); current.has_error = true; }
      continue;
    }
    if (it.kind === "event" && it.type === "DB_CONNECTION_OPEN") {
      current = {
        index: cycles.length + 1,
        start_ts: it.timestamp, end_ts: it.timestamp,
        start_line: it.line_no,
        items: [it],
        has_commit: false, has_rollback: false, has_error: false,
        total_laptime_ms: 0,
      };
      cycles.push(current);
      continue;
    }
    if (it.kind === "event" && it.type === "DB_CONNECTION_CLOSE") {
      if (current) {
        current.items.push(it);
        current.end_ts = it.timestamp;
        current = null;
      } else {
        meta.push(it);
      }
      continue;
    }
    if (current) {
      current.items.push(it);
      if (it.kind === "event") {
        if (it.type === "DB_TRANSACTION_COMMIT") current.has_commit = true;
        if (it.type === "DB_TRANSACTION_ROLLBACK") current.has_rollback = true;
      }
      if (it.kind === "query" && it.laptime_ms) current.total_laptime_ms += it.laptime_ms;
      if (it.timestamp) current.end_ts = it.timestamp;
    } else {
      meta.push(it);
    }
  }
  return { cycles, meta, errors };
}


function matchesSearch(item: TimelineItem, q: string): boolean {
  if (!q) return false;
  const lq = q.toLowerCase();
  if (item.type?.toLowerCase().includes(lq)) return true;
  if (item.detail?.toLowerCase().includes(lq)) return true;
  if (item.detail_ko?.toLowerCase().includes(lq)) return true;
  if (item.table?.toLowerCase().includes(lq)) return true;
  if (item.statement_id?.toLowerCase().includes(lq)) return true;
  if (item.statement_action_ko?.includes(lq)) return true;
  if (item.sql_preview?.toLowerCase().includes(lq)) return true;
  if (item.error_code?.toLowerCase().includes(lq)) return true;
  if (item.message?.toLowerCase().includes(lq)) return true;
  if (item.column?.toLowerCase().includes(lq)) return true;
  if (item.meta?.logical_name?.toLowerCase().includes(lq)) return true;
  if (item.meta?.owner_name?.toLowerCase().includes(lq)) return true;
  if (item.meta?.subject_leaf?.toLowerCase().includes(lq)) return true;
  if (item.event_meta?.logical_name?.toLowerCase().includes(lq)) return true;
  if (item.event_meta?.owner_name?.toLowerCase().includes(lq)) return true;
  return false;
}

function cycleMatches(c: Cycle, q: string): boolean {
  return c.items.some(it => matchesSearch(it, q));
}


export default function HierarchyTimelinePopup({ data, timeline, onClose, onErrorClick }: Props) {
  const { cycles, meta, errors } = useMemo(() => buildCycles(timeline), [timeline]);
  
  const [openCycles, setOpenCycles] = useState<Record<number, boolean>>({});
  const [openMeta, setOpenMeta] = useState(false);
  const [openErrors, setOpenErrors] = useState(false);
  const [search, setSearch] = useState("");
  
  useEffect(() => {
    if (!search) return;
    const newOpen: Record<number, boolean> = {};
    cycles.forEach(c => { if (cycleMatches(c, search)) newOpen[c.index] = true; });
    setOpenCycles(newOpen);
    setOpenMeta(meta.some(it => matchesSearch(it, search)));
    setOpenErrors(errors.some(it => matchesSearch(it, search)));
  }, [search, cycles, meta, errors]);
  
  const expandAll = () => {
    const all: Record<number, boolean> = {};
    cycles.forEach(c => { all[c.index] = true; });
    setOpenCycles(all); setOpenMeta(true); setOpenErrors(true);
  };
  const collapseAll = () => {
    setOpenCycles({}); setOpenMeta(false); setOpenErrors(false);
  };
  
  const totalLap = cycles.reduce((s, c) => s + c.total_laptime_ms, 0);
  const totalSQL = cycles.reduce((s, c) => s + c.items.filter(i => i.kind === "query").length, 0)
    + meta.filter(i => i.kind === "query").length;
  const totalEvents = timeline.filter(i => i.kind === "event").length;
  
  return (
    <DraggableWindow
      storageKey="hierarchy2"
      title="Phase-II 디버그"
      subtitle="시간순 트리"
      icon={Activity}
      onClose={onClose}
      showSearch
      searchPlaceholder="이벤트/SQL/테이블/한글명/담당자/메시지 검색..."
      onSearchChange={setSearch}
      onExpandAll={expandAll}
      onCollapseAll={collapseAll}
    >
      {(fontSize, _search) => {
        const inSearch = search.trim().length > 0;
        const cyclesToShow = inSearch ? cycles.filter(c => cycleMatches(c, search)) : cycles;
        const metaToShow = inSearch ? meta.filter(it => matchesSearch(it, search)) : meta;
        const errorsToShow = inSearch ? errors.filter(it => matchesSearch(it, search)) : errors;
        
        return (
          <div className="p-3" style={{ fontSize: `${fontSize}px` }}>
            {/* 거래 헤더 */}
            <div className="mb-2 pb-2 border-b border-border">
              <div className="flex items-center gap-2 flex-wrap">
                <FileText size={fontSize + 2} className="text-brand" />
                <span className="text-muted font-bold uppercase tracking-wider"
                  style={{ fontSize: fontSize - 1 }}>거래</span>
                <span className="mono font-bold text-brand"
                  style={{ fontSize: fontSize + 2 }}>{data?.center?.service}</span>
                {data?.center?.service_korean && (
                  <span className="font-semibold" style={{ fontSize: fontSize + 1 }}>
                    {data.center.service_korean}
                  </span>
                )}
                <span className="text-muted mono" style={{ fontSize: fontSize - 1 }}>
                  {data?.center?.trade_date}
                </span>
              </div>
              <div className="flex items-center gap-3 text-muted mt-1 ml-5"
                style={{ fontSize: fontSize - 1 }}>
                <span>사이클 <strong className="text-text">{cycles.length}</strong></span>
                <span>SQL <strong className="text-text">{totalSQL}</strong></span>
                <span>실행 <strong className={totalLap > 100 ? "text-warning" : "text-text"}>{totalLap}ms</strong></span>
                <span>이벤트 <strong className="text-text">{totalEvents}</strong></span>
                {errors.length > 0 && (
                  <span className="text-danger font-bold">에러 {errors.length}</span>
                )}
                {inSearch && (
                  <span className="ml-auto text-brand">
                    검색: 사이클 {cyclesToShow.length} / 메타 {metaToShow.length} / 에러 {errorsToShow.length}
                  </span>
                )}
              </div>
            </div>

            <div className="font-mono">
              {timeline.length === 0 && (
                <div className="text-center py-8 text-muted">
                  <Activity size={32} className="mx-auto mb-2 opacity-40" />
                  타임라인 데이터 없음.
                </div>
              )}
              
              {inSearch && cyclesToShow.length === 0 && metaToShow.length === 0 && errorsToShow.length === 0 && (
                <div className="text-center py-8 text-muted">
                  "{search}" 검색 결과 없음
                </div>
              )}
              
              {cyclesToShow.map((c, idx) => {
                const isLast = idx === cyclesToShow.length - 1
                  && metaToShow.length === 0 && errorsToShow.length === 0;
                return (
                  <CycleBranch
                    key={c.index}
                    cycle={c}
                    isLast={isLast}
                    expanded={!!openCycles[c.index]}
                    onToggle={() => setOpenCycles(prev => ({...prev, [c.index]: !prev[c.index]}))}
                    onErrorClick={onErrorClick}
                    search={search}
                    fontSize={fontSize}
                  />
                );
              })}
              
              {metaToShow.length > 0 && (
                <MetaBranch
                  items={metaToShow}
                  expanded={openMeta}
                  onToggle={() => setOpenMeta(!openMeta)}
                  isLast={errorsToShow.length === 0}
                  onErrorClick={onErrorClick}
                  search={search}
                  fontSize={fontSize}
                />
              )}
              
              {errorsToShow.length > 0 && (
                <ErrorBranch
                  errors={errorsToShow}
                  expanded={openErrors}
                  onToggle={() => setOpenErrors(!openErrors)}
                  onErrorClick={onErrorClick}
                  search={search}
                  fontSize={fontSize}
                />
              )}
            </div>
          </div>
        );
      }}
    </DraggableWindow>
  );
}


// 트리 가이드 라인
function TreeGuides({ depth }: { depth: number }) {
  if (depth === 0) return null;
  return (
    <>
      {Array.from({ length: depth }).map((_, i) => (
        <span key={i}
          className="absolute top-0 bottom-0 w-px bg-border/50 pointer-events-none"
          style={{ left: 8 + i * 18 }}
          aria-hidden />
      ))}
    </>
  );
}

function TreeConnector({ depth, isLast }: { depth: number; isLast: boolean }) {
  if (depth === 0) return null;
  return (
    <span className="absolute pointer-events-none" aria-hidden
      style={{ left: 8 + (depth - 1) * 18, top: 0, bottom: isLast ? "50%" : 0, width: 18 }}>
      <span className="absolute top-0 bottom-0 w-px bg-border/50" />
      <span className="absolute top-[10px] h-px bg-border/50" style={{ left: 0, right: 0 }} />
    </span>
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


function CycleBranch({ cycle: c, isLast, expanded, onToggle, onErrorClick, search, fontSize }: {
  cycle: Cycle; isLast: boolean; expanded: boolean; onToggle: () => void;
  onErrorClick?: (id: number) => void; search: string; fontSize: number;
}) {
  const sqlCount = c.items.filter(i => i.kind === "query").length;
  const cycleColor = c.has_error || c.has_rollback ? "rgb(220 38 38)"
    : c.has_commit ? "rgb(13 148 136)" : "rgb(100 116 139)";
  const StatusIcon = c.has_error || c.has_rollback ? XCircle
    : c.has_commit ? CheckCircle2 : ArrowRightCircle;
  
  const depth = 1;
  
  return (
    <div className="relative">
      <button onClick={onToggle}
        className="relative w-full flex items-center gap-1.5 py-1 pr-2 hover:bg-surface2/40 rounded transition-colors text-left"
        style={{ paddingLeft: 8 + depth * 18 + 2, fontSize: `${fontSize}px` }}>
        <TreeGuides depth={depth} />
        <TreeConnector depth={depth} isLast={isLast && !expanded} />
        
        <span className="relative flex-shrink-0">
          {expanded ? <ChevronDown size={fontSize} className="text-muted" /> : <ChevronRight size={fontSize} className="text-muted" />}
        </span>
        <StatusIcon size={fontSize + 1} style={{ color: cycleColor }} className="relative flex-shrink-0" />
        <span className="relative font-bold">사이클 #{c.index}</span>
        <span className="relative text-muted mono" style={{ fontSize: fontSize - 1 }}>
          {c.start_ts}{c.end_ts && c.end_ts !== c.start_ts ? ` ~ ${c.end_ts}` : ""}
        </span>
        
        <span className="relative ml-auto flex items-center gap-2" style={{ fontSize: fontSize - 1 }}>
          {sqlCount > 0 && (
            <span className="font-semibold" style={{ color: "rgb(13 148 136)" }}>SQL {sqlCount}</span>
          )}
          {c.total_laptime_ms > 0 && (
            <span className="tabular-nums font-bold"
              style={{ color: c.total_laptime_ms > 100 ? "rgb(220 38 38)"
                : c.total_laptime_ms > 10 ? "rgb(217 119 6)" : "rgb(13 148 136)" }}>
              {c.total_laptime_ms}ms
            </span>
          )}
          {c.has_commit && (
            <span className="font-bold px-1 rounded-sm"
              style={{ background: "rgb(13 148 136)", color: "white", fontSize: fontSize - 2 }}>COMMIT</span>
          )}
          {c.has_rollback && (
            <span className="font-bold px-1 rounded-sm"
              style={{ background: "rgb(220 38 38)", color: "white", fontSize: fontSize - 2 }}>ROLLBACK</span>
          )}
          {c.has_error && !c.has_rollback && (
            <span className="font-bold px-1 rounded-sm"
              style={{ background: "rgb(220 38 38)", color: "white", fontSize: fontSize - 2 }}>ERROR</span>
          )}
        </span>
      </button>
      
      {expanded && (
        <div>
          {c.items.map((it, i) => (
            <TreeNode key={i} item={it} depth={2} isLast={i === c.items.length - 1}
              onErrorClick={onErrorClick} search={search} fontSize={fontSize} />
          ))}
        </div>
      )}
    </div>
  );
}


function MetaBranch({ items, expanded, onToggle, isLast, onErrorClick, search, fontSize }: {
  items: TimelineItem[]; expanded: boolean; onToggle: () => void; isLast: boolean;
  onErrorClick?: (id: number) => void; search: string; fontSize: number;
}) {
  const depth = 1;
  return (
    <div className="relative">
      <button onClick={onToggle}
        className="relative w-full flex items-center gap-1.5 py-1 pr-2 hover:bg-surface2/40 rounded transition-colors text-left"
        style={{ paddingLeft: 8 + depth * 18 + 2, fontSize: `${fontSize}px` }}>
        <TreeGuides depth={depth} />
        <TreeConnector depth={depth} isLast={isLast && !expanded} />
        <span className="relative flex-shrink-0">
          {expanded ? <ChevronDown size={fontSize} className="text-muted" /> : <ChevronRight size={fontSize} className="text-muted" />}
        </span>
        <FileText size={fontSize + 1} className="relative flex-shrink-0 text-muted" />
        <span className="relative font-bold">메타 이벤트</span>
        <span className="relative text-muted">({items.length})</span>
        <span className="relative text-muted" style={{ fontSize: fontSize - 1 }}>
          — REQ_TMSG / TRAN_PARAMETER 등
        </span>
      </button>
      {expanded && (
        <div>
          {items.map((it, i) => (
            <TreeNode key={i} item={it} depth={2} isLast={i === items.length - 1}
              onErrorClick={onErrorClick} search={search} fontSize={fontSize} />
          ))}
        </div>
      )}
    </div>
  );
}


function ErrorBranch({ errors, expanded, onToggle, onErrorClick, search, fontSize }: {
  errors: TimelineItem[]; expanded: boolean; onToggle: () => void;
  onErrorClick?: (id: number) => void; search: string; fontSize: number;
}) {
  const depth = 1;
  return (
    <div className="relative">
      <button onClick={onToggle}
        className="relative w-full flex items-center gap-1.5 py-1 pr-2 hover:bg-surface2/40 rounded transition-colors text-left"
        style={{ paddingLeft: 8 + depth * 18 + 2, fontSize: `${fontSize}px` }}>
        <TreeGuides depth={depth} />
        <TreeConnector depth={depth} isLast={!expanded} />
        <span className="relative flex-shrink-0">
          {expanded ? <ChevronDown size={fontSize} className="text-muted" /> : <ChevronRight size={fontSize} className="text-muted" />}
        </span>
        <AlertCircle size={fontSize + 1} className="relative flex-shrink-0 text-danger" />
        <span className="relative font-bold text-danger">에러</span>
        <span className="relative text-muted">({errors.length})</span>
      </button>
      {expanded && (
        <div>
          {errors.map((er, i) => (
            <TreeNode key={i} item={er} depth={2} isLast={i === errors.length - 1}
              onErrorClick={onErrorClick} search={search} fontSize={fontSize} />
          ))}
        </div>
      )}
    </div>
  );
}


function TreeNode({ item, depth, isLast, onErrorClick, search, fontSize }: {
  item: TimelineItem; depth: number; isLast: boolean;
  onErrorClick?: (id: number) => void; search: string; fontSize: number;
}) {
  const [open, setOpen] = useState(false);
  const canExpand = item.kind === "query" || item.kind === "error";
  
  useEffect(() => {
    if (search && canExpand && matchesSearch(item, search)) setOpen(true);
  }, [search, item, canExpand]);
  
  return (
    <div className="relative">
      <div onClick={() => canExpand && setOpen(!open)}
        className={`relative flex items-center gap-1.5 py-0.5 pr-2 ${canExpand ? "cursor-pointer hover:bg-surface2/40" : ""} rounded`}
        style={{ paddingLeft: 8 + depth * 18 + 2, fontSize: `${fontSize - 1}px` }}>
        <TreeGuides depth={depth} />
        <TreeConnector depth={depth} isLast={isLast && !open} />
        
        {canExpand ? (
          <span className="relative flex-shrink-0">
            {open ? <ChevronDown size={fontSize - 1} className="text-muted" /> : <ChevronRight size={fontSize - 1} className="text-muted" />}
          </span>
        ) : <span className="relative" style={{ width: fontSize - 1 }} />}
        
        <NodeContent item={item} onErrorClick={onErrorClick} search={search} fontSize={fontSize} />
      </div>
      
      {open && (item.kind === "query" || item.kind === "error") && (
        <NodeDetails item={item} depth={depth + 1} fontSize={fontSize} />
      )}
    </div>
  );
}


function NodeContent({ item, onErrorClick, search, fontSize }: {
  item: TimelineItem; onErrorClick?: (id: number) => void; search: string; fontSize: number;
}) {
  if (item.kind === "event") {
    const t = item.type || "?";
    let Icon: any = ArrowRightCircle;
    let color = "rgb(100 116 139)";
    
    if (t === "DB_CONNECTION_OPEN") { Icon = Unlock; color = "rgb(37 99 235)"; }
    else if (t === "DB_CONNECTION_CLOSE") { Icon = Lock; color = "rgb(100 116 139)"; }
    else if (t === "DB_TRANSACTION_COMMIT") { Icon = CheckCircle2; color = "rgb(13 148 136)"; }
    else if (t === "DB_TRANSACTION_ROLLBACK") { Icon = XCircle; color = "rgb(220 38 38)"; }
    else if (t.includes("DB_QUERY")) { Icon = Database; color = "rgb(13 148 136)"; }
    else if (item.category === "CHI") { color = "rgb(124 58 237)"; }
    else if (item.category === "PER") { color = "rgb(13 148 136)"; }
    
    return (
      <>
        <Icon size={fontSize - 1} style={{ color }} className="relative flex-shrink-0" />
        <span className="relative text-muted mono flex-shrink-0"
          style={{ fontSize: fontSize - 2, width: fontSize * 7 }}>{item.timestamp}</span>
        <span className="relative font-mono font-semibold" style={{ color }}>
          <Highlight text={t} q={search} />
        </span>
        {item.detail_ko && (
          <span className="relative font-semibold flex-shrink-0 px-1 rounded-sm"
            style={{ background: "rgb(13 148 136 / 0.12)", color: "rgb(13 148 136)", fontSize: fontSize - 2 }}>
            {item.detail_ko}
          </span>
        )}
        {/* v0.92 - 이벤트 detail에 Statement-Id가 있으면 그 안의 테이블 한글명/담당자 표시 */}
        {item.event_meta?.logical_name && (
          <span className="relative truncate flex-shrink-0" style={{ fontSize: fontSize - 2, maxWidth: 160 }}
            title={item.event_meta.logical_name}>
            <span className="text-muted">[</span>
            <Highlight text={item.event_meta.logical_name} q={search} />
            <span className="text-muted">]</span>
          </span>
        )}
        {item.event_meta?.owner_name && (
          <span className="relative mono flex-shrink-0" style={{ color: "rgb(124 58 237)", fontSize: fontSize - 2 }}>
            / {item.event_meta.owner_name}
          </span>
        )}
        {item.event_meta?.is_pii && (
          <span className="relative font-bold px-1 rounded-sm"
            style={{ background: "rgb(220 38 38)", color: "white", fontSize: fontSize - 3 }}
            title="개인정보(PII)">P</span>
        )}
        {item.event_meta?.is_encrypted && (
          <span className="relative font-bold px-1 rounded-sm"
            style={{ background: "rgb(37 99 235)", color: "white", fontSize: fontSize - 3 }}
            title="암호화">암</span>
        )}
        {item.detail && (
          <span className="relative text-muted truncate flex-1" title={item.detail}>
            <Highlight text={item.detail.length > 100 ? item.detail.slice(0, 100) + "…" : item.detail} q={search} />
          </span>
        )}
        <span className="relative text-muted ml-auto flex-shrink-0"
          style={{ fontSize: fontSize - 2 }}>L{item.line_no}</span>
      </>
    );
  }
  
  if (item.kind === "query") {
    const op = item.operation || "?";
    const opColor = op === "INSERT" ? "rgb(13 148 136)"
      : op === "UPDATE" ? "rgb(217 119 6)"
      : op === "DELETE" ? "rgb(220 38 38)"
      : op === "SELECT" ? "rgb(37 99 235)"
      : op === "DML" || op === "MERGE" ? "rgb(168 85 247)"
      : "rgb(100 116 139)";
    const lapColor = (item.laptime_ms || 0) > 100 ? "rgb(220 38 38)"
      : (item.laptime_ms || 0) > 10 ? "rgb(217 119 6)" : "rgb(13 148 136)";
    
    return (
      <>
        <span className="relative text-muted tabular-nums flex-shrink-0"
          style={{ fontSize: fontSize - 2, width: fontSize * 2.5 }}>#{item.seq}</span>
        <span className="relative font-bold px-1 rounded-sm text-center flex-shrink-0"
          style={{ background: opColor, color: "white", fontSize: fontSize - 2, width: fontSize * 4.5 }}
          title={op === "DML" ? "DML (INSERT/UPDATE/DELETE 중 하나, SQL 본문 미추출)" : op}>
          {op}
        </span>
        <span className="relative font-mono font-semibold flex-shrink-0">
          {item.table ? <Highlight text={item.table} q={search} /> : <span className="text-muted">(?)</span>}
        </span>
        {item.meta?.logical_name && (
          <span className="relative truncate" style={{ maxWidth: 180, fontSize: fontSize - 1 }} title={item.meta.logical_name}>
            ── <Highlight text={item.meta.logical_name} q={search} />
          </span>
        )}
        {item.meta?.owner_name && (
          <span className="relative mono flex-shrink-0" style={{ color: "rgb(124 58 237)", fontSize: fontSize - 1 }}
            title={item.meta.owner_id ? `${item.meta.owner_name} (${item.meta.owner_id})` : item.meta.owner_name}>
            / <Highlight text={item.meta.owner_name} q={search} />
          </span>
        )}
        {item.meta?.is_pii && (
          <span className="relative font-bold px-1 rounded-sm cursor-help flex-shrink-0"
            style={{ background: "rgb(220 38 38)", color: "white", fontSize: fontSize - 3 }}
            title="개인정보(PII) 포함">P</span>
        )}
        {item.meta?.is_encrypted && (
          <span className="relative font-bold px-1 rounded-sm cursor-help flex-shrink-0"
            style={{ background: "rgb(37 99 235)", color: "white", fontSize: fontSize - 3 }}
            title="암호화 적용">암</span>
        )}
        {item.statement_method && (
          <span className="relative text-muted truncate flex-1" style={{ fontSize: fontSize - 1 }}
            title={item.statement_id || ""}>
            {item.statement_action_ko && (
              <span className="font-semibold mr-1" style={{ color: "rgb(13 148 136)" }}>
                {item.statement_action_ko}
              </span>
            )}
            <Highlight text={item.statement_method} q={search} />
          </span>
        )}
        {item.laptime_ms !== null && item.laptime_ms !== undefined && (
          <span className="relative tabular-nums font-bold ml-auto flex-shrink-0"
            style={{ color: lapColor, fontSize: fontSize - 1 }}>
            {item.laptime_ms}ms
          </span>
        )}
        <span className="relative text-muted flex-shrink-0" style={{ fontSize: fontSize - 2 }}>L{item.line_no}</span>
      </>
    );
  }
  
  if (item.kind === "error") {
    return (
      <span className="relative flex items-center gap-1.5 flex-1 min-w-0"
        onClick={(e) => {
          e.stopPropagation();
          item.error_id && onErrorClick?.(item.error_id);
        }}>
        <AlertCircle size={fontSize - 1} className="text-danger flex-shrink-0" />
        {item.error_code && (
          <span className="mono font-bold text-danger flex-shrink-0">
            <Highlight text={item.error_code} q={search} />
          </span>
        )}
        {item.column && <span className="mono flex-shrink-0">.{item.column}</span>}
        {item.meta?.logical_name && (
          <span className="flex-shrink-0" style={{ fontSize: fontSize - 1 }}>
            ── <Highlight text={item.meta.logical_name} q={search} />
          </span>
        )}
        {item.meta?.owner_name && (
          <span className="mono flex-shrink-0" style={{ color: "rgb(124 58 237)", fontSize: fontSize - 1 }}>
            / <Highlight text={item.meta.owner_name} q={search} />
          </span>
        )}
        <span className="text-muted truncate flex-1">
          <Highlight text={item.message?.slice(0, 100) || ""} q={search} />
        </span>
        <ExternalLink size={fontSize - 2} className="text-muted/50 ml-auto flex-shrink-0" />
      </span>
    );
  }
  return null;
}


function NodeDetails({ item, depth, fontSize }: {
  item: TimelineItem; depth: number; fontSize: number;
}) {
  const lines: { label: string; value: React.ReactNode; mono?: boolean }[] = [];
  
  if (item.kind === "query") {
    if (item.statement_id) {
      const parts = item.statement_id.split("/");
      const method = parts[parts.length - 1];
      const pkg = parts.slice(0, -1).join("/");
      lines.push({
        label: "Statement-Id",
        value: (
          <span>
            {pkg && <span className="text-muted">{pkg}/</span>}
            <span className="font-bold">{method}</span>
            {item.statement_action_ko && (
              <span className="ml-2 px-1.5 py-0.5 rounded-sm font-semibold"
                style={{ background: "rgb(13 148 136 / 0.15)", color: "rgb(13 148 136)", fontSize: "0.85em" }}>
                {item.statement_action_ko}
              </span>
            )}
          </span>
        ),
        mono: true
      });
    }
    if (item.meta?.subject_leaf) {
      lines.push({
        label: "주제영역",
        value: <>{item.meta.subject_leaf}{item.meta.system_id && <span className="text-muted ml-1">[{item.meta.system_id}]</span>}</>
      });
    }
    if (item.meta && (item.meta.is_pii || item.meta.is_encrypted || item.meta.is_separated)) {
      lines.push({
        label: "보안",
        value: (
          <span className="flex items-center gap-1.5">
            {item.meta.is_pii && <span className="text-danger font-bold">개인정보</span>}
            {item.meta.is_encrypted && <span style={{ color: "rgb(37 99 235)" }} className="font-bold">암호화</span>}
            {item.meta.is_separated && <span className="text-warning font-bold">분리보관</span>}
          </span>
        )
      });
    }
  }
  
  if (item.kind === "error" && item.message) {
    lines.push({ label: "메시지", value: item.message });
  }
  
  return (
    <>
      {lines.map((line, i) => (
        <div key={i}
          className="relative flex items-start gap-2 py-0.5 pr-2"
          style={{ paddingLeft: 8 + depth * 18 + 2, fontSize: `${fontSize - 2}px` }}>
          <TreeGuides depth={depth} />
          <TreeConnector depth={depth} isLast={i === lines.length - 1 && !(item.kind === "query" && item.sql_preview)} />
          <span className="relative text-muted flex-shrink-0" style={{ minWidth: 80 }}>{line.label}:</span>
          <span className={`relative ${line.mono ? "mono" : ""} break-all`}>{line.value}</span>
        </div>
      ))}
      
      {item.kind === "query" && item.sql_preview && (
        <div className="relative py-1 pr-2"
          style={{ paddingLeft: 8 + depth * 18 + 2 }}>
          <TreeGuides depth={depth} />
          <TreeConnector depth={depth} isLast={true} />
          <div className="relative">
            <div className="text-muted mb-0.5" style={{ fontSize: fontSize - 3 }}>SQL:</div>
            <pre className="bg-surface p-1.5 rounded mono whitespace-pre-wrap break-all max-h-40 overflow-auto border border-border/40"
              style={{ fontSize: fontSize - 2 }}>
{item.sql_preview}
            </pre>
            <div className="text-muted mt-0.5" style={{ fontSize: fontSize - 3 }}>
              ※ 전체 SQL은 메인 [쿼리] 탭에서 확인
            </div>
          </div>
        </div>
      )}
    </>
  );
}
