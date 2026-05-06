/**
 * 계층 I - 테이블 중심 (운영자/PM용).
 *
 * v0.91: DraggableWindow 공통 셸 활용.
 *
 * 트리 구조 (3가지 가지):
 *   📌 자동 할당 - 개발자별 처리 항목
 *   🗃 영향 테이블 - 에러/SQL 있는 테이블 우선
 *   ⚠ 미연결 에러 - 테이블 매핑 안 된 에러
 */
import { useState, useEffect } from "react";
import {
  ChevronRight, ChevronDown, Database, AlertCircle,
  ExternalLink, Code, ListTree, UserCheck
} from "lucide-react";
import DraggableWindow from "./DraggableWindow";

interface HierarchyData {
  center: {
    id: number;
    filename: string;
    service: string;
    service_korean?: string;
    trade_date: string;
    uploaded_by?: string;
  };
  tables: any[];
  errors_no_table: any[];
  assignments: any[];
}

interface Props {
  data: HierarchyData;
  onClose: () => void;
  onErrorClick?: (errorId: number) => void;
}

// 검색 매칭
function matchesTable(t: any, q: string): boolean {
  if (!q) return false;
  const lq = q.toLowerCase();
  if (t.name?.toLowerCase().includes(lq)) return true;
  if (t.logical_name?.toLowerCase().includes(lq)) return true;
  if (t.owner?.toLowerCase().includes(lq)) return true;
  if (t.subject_area?.toLowerCase().includes(lq)) return true;
  // 에러
  if (t.errors?.some((e: any) =>
    e.code?.toLowerCase().includes(lq) ||
    e.column?.toLowerCase().includes(lq) ||
    e.diagnosis?.toLowerCase().includes(lq) ||
    e.suggestion?.toLowerCase().includes(lq)
  )) return true;
  // 쿼리
  if (t.queries?.some((q2: any) =>
    q2.statement_id?.toLowerCase().includes(lq) ||
    q2.sql_preview?.toLowerCase().includes(lq) ||
    q2.operation?.toLowerCase().includes(lq)
  )) return true;
  return false;
}

function matchesError(e: any, q: string): boolean {
  if (!q) return false;
  const lq = q.toLowerCase();
  return !!(
    e.code?.toLowerCase().includes(lq) ||
    e.column?.toLowerCase().includes(lq) ||
    e.message?.toLowerCase().includes(lq) ||
    e.diagnosis?.toLowerCase().includes(lq)
  );
}

function matchesAssignment(a: any, q: string): boolean {
  if (!q) return false;
  const lq = q.toLowerCase();
  return !!(
    a.developer_id?.toLowerCase().includes(lq) ||
    a.affected_tables?.toLowerCase().includes(lq) ||
    a.subject_area?.toLowerCase().includes(lq)
  );
}


export default function HierarchyPopup({ data, onClose, onErrorClick }: Props) {
  const tablesWithErr = data.tables.filter(t => t.errors && t.errors.length > 0);
  const tablesNoErr = data.tables.filter(t => !t.errors || t.errors.length === 0);
  
  // 펼침 상태
  const [openAssignments, setOpenAssignments] = useState(false);
  const [openTables, setOpenTables] = useState(false);
  const [openOrphan, setOpenOrphan] = useState(false);
  
  // 테이블별 펼침 (에러/쿼리 있는 것 디폴트 펼침은 검색 시 자동으로 바뀜)
  const [openTableMap, setOpenTableMap] = useState<Record<string, boolean>>({});
  const [search, setSearch] = useState("");
  
  // 검색 시 자동 펼침
  useEffect(() => {
    if (!search) {
      // 검색 비어있으면 사용자가 직접 펼친 상태 유지
      return;
    }
    // 매칭되는 가지 자동 펼침
    setOpenAssignments(data.assignments.some(a => matchesAssignment(a, search)));
    setOpenTables(data.tables.some(t => matchesTable(t, search)));
    setOpenOrphan(data.errors_no_table.some(e => matchesError(e, search)));
    
    // 매칭되는 테이블 자동 펼침
    const newMap: Record<string, boolean> = {};
    data.tables.forEach(t => {
      if (matchesTable(t, search)) newMap[t.name] = true;
    });
    setOpenTableMap(newMap);
  }, [search, data]);
  
  function expandAll() {
    setOpenAssignments(true);
    setOpenTables(true);
    setOpenOrphan(true);
    const all: Record<string, boolean> = {};
    data.tables.forEach(t => { all[t.name] = true; });
    setOpenTableMap(all);
  }
  function collapseAll() {
    setOpenAssignments(false);
    setOpenTables(false);
    setOpenOrphan(false);
    setOpenTableMap({});
  }
  
  // 검색 모드 - 매칭만 표시
  const inSearch = search.trim().length > 0;
  const assignmentsToShow = inSearch
    ? data.assignments.filter(a => matchesAssignment(a, search))
    : data.assignments;
  const tablesWithErrToShow = inSearch
    ? tablesWithErr.filter(t => matchesTable(t, search))
    : tablesWithErr;
  const tablesNoErrToShow = inSearch
    ? tablesNoErr.filter(t => matchesTable(t, search))
    : tablesNoErr;
  const orphanErrorsToShow = inSearch
    ? data.errors_no_table.filter(e => matchesError(e, search))
    : data.errors_no_table;
  
  return (
    <DraggableWindow
      storageKey="hierarchy1"
      title="Phase-I 디버그"
      subtitle="테이블 중심"
      icon={ListTree}
      onClose={onClose}
      showSearch
      searchPlaceholder="테이블/한글명/담당자/SQL/에러 검색..."
      onSearchChange={setSearch}
      onExpandAll={expandAll}
      onCollapseAll={collapseAll}
    >
      {(fontSize, _search) => (
        <div className="p-3" style={{ fontSize: `${fontSize}px` }}>
          {/* 거래 헤더 */}
          <div className="mb-2 pb-2 border-b border-border">
            <div className="flex items-center gap-2 flex-wrap">
              <Database size={fontSize + 2} className="text-brand" />
              <span className="text-muted font-bold uppercase tracking-wider"
                style={{ fontSize: fontSize - 1 }}>거래</span>
              <span className="mono font-bold text-brand"
                style={{ fontSize: fontSize + 2 }}>{data.center.service}</span>
              {data.center.service_korean && (
                <span className="font-semibold" style={{ fontSize: fontSize + 1 }}>
                  {data.center.service_korean}
                </span>
              )}
              <span className="text-muted mono" style={{ fontSize: fontSize - 1 }}>
                {data.center.trade_date}
              </span>
            </div>
            <div className="flex items-center gap-3 text-muted mt-1 ml-5"
              style={{ fontSize: fontSize - 1 }}>
              <span>테이블 <strong className="text-text">{data.tables.length}</strong></span>
              <span>할당 <strong className="text-text">{data.assignments.length}</strong></span>
              {data.errors_no_table.length > 0 && (
                <span className="text-danger font-bold">미연결 에러 {data.errors_no_table.length}</span>
              )}
              {inSearch && (
                <span className="ml-auto text-brand">
                  검색: 할당 {assignmentsToShow.length} / 테이블 {tablesWithErrToShow.length + tablesNoErrToShow.length} / 미연결 {orphanErrorsToShow.length}
                </span>
              )}
            </div>
          </div>

          <div className="font-mono">
            {inSearch && assignmentsToShow.length === 0 && tablesWithErrToShow.length === 0
              && tablesNoErrToShow.length === 0 && orphanErrorsToShow.length === 0 && (
              <div className="text-center py-8 text-muted">"{search}" 검색 결과 없음</div>
            )}
            
            {/* 자동 할당 가지 */}
            {assignmentsToShow.length > 0 && (
              <Branch
                icon={UserCheck}
                iconColor="rgb(124 58 237)"
                title="자동 할당"
                count={assignmentsToShow.length}
                open={openAssignments}
                onToggle={() => setOpenAssignments(!openAssignments)}
                fontSize={fontSize}
                isLast={tablesWithErrToShow.length + tablesNoErrToShow.length === 0 && orphanErrorsToShow.length === 0}
              >
                {assignmentsToShow.map((a, i) => (
                  <AssignmentNode key={i} assignment={a} search={search} fontSize={fontSize} />
                ))}
              </Branch>
            )}
            
            {/* 영향 테이블 가지 */}
            {(tablesWithErrToShow.length + tablesNoErrToShow.length) > 0 && (
              <Branch
                icon={Database}
                iconColor="rgb(13 148 136)"
                title="영향 테이블"
                count={tablesWithErrToShow.length + tablesNoErrToShow.length}
                subtitle={(() => {
                  const totalQ = data.tables.reduce((s: number, t: any) => s + (t.queries?.length || 0), 0);
                  const parts = [];
                  if (tablesWithErr.length > 0) parts.push(`에러 ${tablesWithErr.length}`);
                  if (totalQ > 0) parts.push(`SQL ${totalQ}`);
                  return parts.join(" · ") || undefined;
                })()}
                open={openTables}
                onToggle={() => setOpenTables(!openTables)}
                fontSize={fontSize}
                isLast={orphanErrorsToShow.length === 0}
              >
                {tablesWithErrToShow.map((t, i) => (
                  <TableNode
                    key={t.name}
                    table={t}
                    expanded={!!openTableMap[t.name]}
                    onToggle={() => setOpenTableMap(p => ({...p, [t.name]: !p[t.name]}))}
                    onErrorClick={onErrorClick}
                    hasError={true}
                    search={search}
                    fontSize={fontSize}
                    isLast={i === tablesWithErrToShow.length - 1 && tablesNoErrToShow.length === 0}
                  />
                ))}
                {tablesNoErrToShow.map((t, i) => (
                  <TableNode
                    key={t.name}
                    table={t}
                    expanded={!!openTableMap[t.name]}
                    onToggle={() => setOpenTableMap(p => ({...p, [t.name]: !p[t.name]}))}
                    onErrorClick={onErrorClick}
                    search={search}
                    fontSize={fontSize}
                    isLast={i === tablesNoErrToShow.length - 1}
                  />
                ))}
              </Branch>
            )}
            
            {/* 미연결 에러 */}
            {orphanErrorsToShow.length > 0 && (
              <Branch
                icon={AlertCircle}
                iconColor="rgb(220 38 38)"
                title="미연결 에러"
                count={orphanErrorsToShow.length}
                subtitle="테이블 매핑 실패"
                open={openOrphan}
                onToggle={() => setOpenOrphan(!openOrphan)}
                fontSize={fontSize}
                isLast={true}
              >
                {orphanErrorsToShow.map((err, i) => (
                  <OrphanErrorNode
                    key={i}
                    err={err}
                    onClick={() => err.id && onErrorClick?.(err.id)}
                    search={search}
                    fontSize={fontSize}
                    isLast={i === orphanErrorsToShow.length - 1}
                  />
                ))}
              </Branch>
            )}
          </div>
        </div>
      )}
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


// 1단계 가지 (자동할당 / 영향테이블 / 미연결에러)
function Branch({ icon: Icon, iconColor, title, count, subtitle, open, onToggle, children, fontSize, isLast }: any) {
  const depth = 1;
  return (
    <div className="relative">
      <button onClick={onToggle}
        className="relative w-full flex items-center gap-1.5 py-1 pr-2 hover:bg-surface2/40 rounded transition-colors text-left"
        style={{ paddingLeft: 8 + depth * 18 + 2, fontSize: `${fontSize}px` }}>
        <TreeGuides depth={depth} />
        <TreeConnector depth={depth} isLast={isLast && !open} />
        <span className="relative flex-shrink-0">
          {open ? <ChevronDown size={fontSize} className="text-muted" /> : <ChevronRight size={fontSize} className="text-muted" />}
        </span>
        <Icon size={fontSize + 1} style={{ color: iconColor }} className="relative flex-shrink-0" />
        <span className="relative font-bold">{title}</span>
        <span className="relative text-muted">({count})</span>
        {subtitle && (
          <span className="relative text-muted" style={{ fontSize: fontSize - 1 }}>— {subtitle}</span>
        )}
      </button>
      {open && <div>{children}</div>}
    </div>
  );
}


// 자동할당 노드
function AssignmentNode({ assignment: a, search, fontSize }: any) {
  const depth = 2;
  return (
    <div className="relative flex items-center gap-1.5 py-0.5 pr-2"
      style={{ paddingLeft: 8 + depth * 18 + 2, fontSize: `${fontSize - 1}px` }}>
      <TreeGuides depth={depth} />
      <TreeConnector depth={depth} isLast={false} />
      <span className="relative mono font-bold" style={{ color: "rgb(124 58 237)" }}>
        <Highlight text={a.developer_id} q={search} />
      </span>
      {a.subject_area && (
        <span className="relative text-muted" style={{ fontSize: fontSize - 2 }}>
          ── <Highlight text={a.subject_area.split(">").slice(-1)[0] || ""} q={search} />
        </span>
      )}
      <span className="relative text-muted truncate flex-1" title={a.affected_tables}>
        <Highlight text={a.affected_tables || ""} q={search} />
      </span>
      {a.error_count > 0 && (
        <span className="relative font-bold px-1 rounded-sm"
          style={{ background: "rgb(220 38 38)", color: "white", fontSize: fontSize - 3 }}>
          ERR {a.error_count}
        </span>
      )}
      <span className="relative px-1 rounded-sm font-semibold"
        style={{
          background: a.status === "RESOLVED" ? "rgb(13 148 136 / 0.15)"
            : a.status === "IN_PROGRESS" ? "rgb(217 119 6 / 0.15)" : "rgb(100 116 139 / 0.15)",
          color: a.status === "RESOLVED" ? "rgb(13 148 136)"
            : a.status === "IN_PROGRESS" ? "rgb(217 119 6)" : "rgb(100 116 139)",
          fontSize: fontSize - 3
        }}>
        {a.status}
      </span>
    </div>
  );
}


// 테이블 노드 (계층 II 와 동일 패턴)
function TableNode({ table: t, expanded, onToggle, onErrorClick, hasError = false, search, fontSize, isLast }: any) {
  const hasQueries = t.queries?.length > 0;
  const hasContent = t.errors?.length > 0 || t.matched || hasQueries;
  const depth = 2;
  
  return (
    <div className="relative">
      <div onClick={() => hasContent && onToggle()}
        className={`relative flex items-center gap-1.5 py-0.5 pr-2 ${hasContent ? "cursor-pointer hover:bg-surface2/40" : ""} rounded`}
        style={{ paddingLeft: 8 + depth * 18 + 2, fontSize: `${fontSize - 1}px` }}>
        <TreeGuides depth={depth} />
        <TreeConnector depth={depth} isLast={isLast && !expanded} />
        
        {hasContent ? (
          <span className="relative flex-shrink-0">
            {expanded ? <ChevronDown size={fontSize - 1} className="text-muted" /> : <ChevronRight size={fontSize - 1} className="text-muted" />}
          </span>
        ) : <span className="relative" style={{ width: fontSize - 1 }} />}
        
        <span className="relative mono font-semibold" style={{ color: hasError ? "rgb(220 38 38)" : undefined }}>
          <Highlight text={t.name} q={search} />
        </span>
        {t.logical_name && (
          <span className="relative text-muted" style={{ fontSize: fontSize - 2 }}>
            ── <Highlight text={t.logical_name} q={search} />
          </span>
        )}
        {t.owner && (
          <span className="relative mono" style={{ color: "rgb(124 58 237)", fontSize: fontSize - 2 }}>
            / <Highlight text={t.owner} q={search} />
          </span>
        )}
        <span className="relative text-muted ml-auto tabular-nums" style={{ fontSize: fontSize - 2 }}>{t.count}회</span>
        {t.is_pii && (
          <span className="relative font-bold px-1 rounded-sm cursor-help"
            style={{ background: "rgb(220 38 38)", color: "white", fontSize: fontSize - 3 }}
            title="개인정보(PII) 포함">P</span>
        )}
        {t.is_encrypted && (
          <span className="relative font-bold px-1 rounded-sm cursor-help"
            style={{ background: "rgb(37 99 235)", color: "white", fontSize: fontSize - 3 }}
            title="암호화 적용">암</span>
        )}
        {hasQueries && (
          <span className="relative font-bold px-1 rounded-sm"
            style={{ background: "rgb(13 148 136)", color: "white", fontSize: fontSize - 3 }}
            title={`SQL 쿼리 ${t.queries.length}건`}>
            SQL {t.queries.length}
          </span>
        )}
        {t.errors?.length > 0 && (
          <span className="relative font-bold px-1 rounded-sm"
            style={{ background: "rgb(220 38 38)", color: "white", fontSize: fontSize - 3 }}>
            ERR {t.errors.length}
          </span>
        )}
      </div>
      
      {expanded && (
        <div>
          {t.subject_area && (
            <div className="relative py-0.5"
              style={{ paddingLeft: 8 + (depth + 1) * 18 + 2, fontSize: `${fontSize - 2}px` }}>
              <TreeGuides depth={depth + 1} />
              <TreeConnector depth={depth + 1} isLast={false} />
              <span className="relative text-muted">주제: {t.subject_area.split(">").slice(-1)[0]}</span>
            </div>
          )}
          
          {t.queries?.map((qry: any) => (
            <QueryNode key={qry.id} query={qry} depth={depth + 1} search={search} fontSize={fontSize} />
          ))}
          
          {t.errors?.map((err: any, i: number) => (
            <div key={err.id}
              onClick={() => onErrorClick?.(err.id)}
              className="relative flex items-start gap-1.5 py-0.5 pr-2 cursor-pointer hover:bg-surface2/40 rounded"
              style={{ paddingLeft: 8 + (depth + 1) * 18 + 2, fontSize: `${fontSize - 2}px` }}>
              <TreeGuides depth={depth + 1} />
              <TreeConnector depth={depth + 1} isLast={i === t.errors.length - 1} />
              <AlertCircle size={fontSize - 2} className="text-danger flex-shrink-0" />
              {err.code && (
                <span className="mono font-bold text-danger flex-shrink-0">
                  <Highlight text={err.code} q={search} />
                </span>
              )}
              {err.column && <span className="mono flex-shrink-0">.{err.column}</span>}
              <span className="text-muted truncate flex-1" title={err.diagnosis || err.message}>
                <Highlight text={err.diagnosis || err.message?.slice(0, 80) || ""} q={search} />
              </span>
              <ExternalLink size={fontSize - 3} className="text-muted/50 flex-shrink-0" />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}


function QueryNode({ query: q, depth, search, fontSize }: any) {
  const [open, setOpen] = useState(false);
  const opColor = q.operation === "INSERT" ? "rgb(13 148 136)"
    : q.operation === "UPDATE" ? "rgb(217 119 6)"
    : q.operation === "DELETE" ? "rgb(220 38 38)"
    : q.operation === "SELECT" ? "rgb(37 99 235)"
    : q.operation === "DML" || q.operation === "MERGE" ? "rgb(168 85 247)"
    : "rgb(100 116 139)";
  const lapColor = q.laptime_ms > 100 ? "rgb(220 38 38)"
    : q.laptime_ms > 10 ? "rgb(217 119 6)" : "rgb(13 148 136)";
  
  return (
    <div className="relative">
      <div onClick={() => setOpen(!open)}
        className="relative flex items-center gap-1.5 py-0.5 pr-2 cursor-pointer hover:bg-surface2/40 rounded"
        style={{ paddingLeft: 8 + depth * 18 + 2, fontSize: `${fontSize - 2}px` }}>
        <TreeGuides depth={depth} />
        <TreeConnector depth={depth} isLast={false} />
        {open ? <ChevronDown size={fontSize - 2} className="text-muted relative" /> : <ChevronRight size={fontSize - 2} className="text-muted relative" />}
        <span className="relative text-muted tabular-nums" style={{ fontSize: fontSize - 3 }}>#{q.seq}</span>
        {q.operation && (
          <span className="relative font-bold px-1 rounded-sm"
            style={{ background: opColor, color: "white", fontSize: fontSize - 3 }}>
            {q.operation}
          </span>
        )}
        <span className="relative text-muted truncate flex-1" title={q.statement_id}>
          <Highlight text={q.statement_id ? q.statement_id.split("/").slice(-2).join("/") : "(no stmt id)"} q={search} />
        </span>
        {q.laptime_ms !== null && q.laptime_ms !== undefined && (
          <span className="relative tabular-nums font-bold flex-shrink-0"
            style={{ color: lapColor, fontSize: fontSize - 2 }}>
            {q.laptime_ms}ms
          </span>
        )}
      </div>
      
      {open && (
        <div className="relative py-0.5"
          style={{ paddingLeft: 8 + (depth + 1) * 18 + 2, fontSize: `${fontSize - 2}px` }}>
          <TreeGuides depth={depth + 1} />
          <TreeConnector depth={depth + 1} isLast={true} />
          <div className="relative space-y-1">
            {q.statement_id && (
              <div>
                <span className="text-muted">Statement-Id:</span>{" "}
                <span className="mono break-all">{q.statement_id}</span>
              </div>
            )}
            {q.sql_preview && (
              <pre className="bg-surface p-1 rounded mono whitespace-pre-wrap break-all max-h-32 overflow-auto border border-border/40"
                style={{ fontSize: fontSize - 3 }}>
{q.sql_preview}
              </pre>
            )}
          </div>
        </div>
      )}
    </div>
  );
}


function OrphanErrorNode({ err, onClick, search, fontSize, isLast }: any) {
  const depth = 2;
  return (
    <div onClick={onClick}
      className="relative flex items-start gap-1.5 py-0.5 pr-2 cursor-pointer hover:bg-surface2/40 rounded"
      style={{ paddingLeft: 8 + depth * 18 + 2, fontSize: `${fontSize - 1}px` }}>
      <TreeGuides depth={depth} />
      <TreeConnector depth={depth} isLast={isLast} />
      <AlertCircle size={fontSize - 1} className="text-danger flex-shrink-0" />
      {err.code && (
        <span className="mono font-bold text-danger flex-shrink-0">
          <Highlight text={err.code} q={search} />
        </span>
      )}
      <span className="text-muted truncate flex-1" title={err.message || err.diagnosis}>
        <Highlight text={err.diagnosis || err.message?.slice(0, 100) || ""} q={search} />
      </span>
      {err.java && err.java !== "null:null:null" && (
        <span className="mono text-muted flex-shrink-0" style={{ fontSize: fontSize - 3 }}>
          <Code size={fontSize - 3} className="inline mr-0.5" />{err.java}
        </span>
      )}
      <ExternalLink size={fontSize - 3} className="text-muted/50 flex-shrink-0" />
    </div>
  );
}
