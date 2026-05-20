/**
 * BadQueryPanel — AdvisorWorkspace 안의 신규 탭.
 *
 * v3.25.8 - 본부장님 요청:
 *   "PhaseIII 옆에 있는 AI권고에도 왼쪽에 BadQuery 목록을 보여주고
 *    클릭하면 오른쪽에 원본과 튜닝후를 보여 줬으면 좋겠어"
 *
 * 구조:
 *   좌측 480px: BadQuery 1줄 리스트 (severity 뱃지, issues, laptime)
 *   우측 flex-1: 원본 SQL + QueryTuningPanel (튜닝 후)
 */
import { useState, useEffect, useMemo, useCallback } from "react";
import {
  AlertTriangle, AlertCircle, Info, Activity, RefreshCw, Loader2,
  Database, Code, CheckCircle2, Filter,
} from "lucide-react";
import api from "../../api/client";
import { ISSUE_LABELS, severityColor, severityLabel } from "../../utils/sqlUtils";
import QueryTuningPanel from "./QueryTuningPanel";


interface BadQueryItem {
  query_id: number;
  seq: number;
  sql_text: string;
  sql_preview: string;
  operation: string;
  primary_table: string;
  laptime_ms: number | null;
  timestamp: string;
  statement_id: string | null;
  issues: string[];
  severity: "critical" | "warning" | "info";
  rule_summary: string;
  has_tuning: boolean;
  user_action: "accept" | "reject" | "pending" | null;
}


interface Props {
  fileId: number;
}


export default function BadQueryPanel({ fileId }: Props) {
  const [items, setItems] = useState<BadQueryItem[]>([]);
  const [bySeverity, setBySeverity] = useState<{ critical: number; warning: number; info: number }>({
    critical: 0, warning: 0, info: 0,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [filterSev, setFilterSev] = useState<Set<string>>(new Set(["critical", "warning", "info"]));

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const { data } = await api.get(`/query-tuning/bad-queries/${fileId}`, {
        timeout: 60000,
      });
      setItems(data.items || []);
      setBySeverity(data.by_severity || { critical: 0, warning: 0, info: 0 });
      if (data.items && data.items.length > 0 && !selectedId) {
        setSelectedId(data.items[0].query_id);
      }
    } catch (e: any) {
      setError(e?.response?.data?.detail || e?.message || "BadQuery 로드 실패");
    } finally {
      setLoading(false);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fileId]);

  useEffect(() => { load(); }, [load]);

  const filtered = useMemo(
    () => items.filter((it) => filterSev.has(it.severity)),
    [items, filterSev],
  );

  const selected = useMemo(
    () => items.find((it) => it.query_id === selectedId) || null,
    [items, selectedId],
  );

  function toggleSev(s: string) {
    const next = new Set(filterSev);
    if (next.has(s)) next.delete(s);
    else next.add(s);
    setFilterSev(next);
  }

  if (loading) {
    return (
      <div className="p-8 text-center">
        <Loader2 size={24} className="inline animate-spin text-brand mb-2" />
        <div className="text-xs text-muted">BadQuery 분석 중...</div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="p-8 text-center">
        <AlertCircle size={24} className="inline text-danger mb-2" />
        <div className="text-xs text-danger mb-2">{error}</div>
        <button onClick={load} className="btn-ghost text-[11px]">
          <RefreshCw size={11} /> 다시 시도
        </button>
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <div className="p-8 text-center">
        <CheckCircle2 size={32} className="inline text-success opacity-60 mb-2" />
        <div className="text-sm text-muted">감지된 BadQuery 없음</div>
        <div className="text-[10px] text-muted mt-1">
          모든 쿼리가 룰 검사를 통과했습니다.
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full">
      {/* 상단 필터 + 통계 */}
      <div className="px-3 py-2 border-b border-border bg-surface2/40 flex items-center gap-2 text-xs">
        <Filter size={11} className="text-muted" />
        <span className="text-muted">필터:</span>
        <SevFilterBtn
          active={filterSev.has("critical")}
          onClick={() => toggleSev("critical")}
          label={`심각 ${bySeverity.critical}`}
          color="rgb(220 38 38)"
        />
        <SevFilterBtn
          active={filterSev.has("warning")}
          onClick={() => toggleSev("warning")}
          label={`경고 ${bySeverity.warning}`}
          color="rgb(217 119 6)"
        />
        <SevFilterBtn
          active={filterSev.has("info")}
          onClick={() => toggleSev("info")}
          label={`참고 ${bySeverity.info}`}
          color="rgb(37 99 235)"
        />
        <span className="text-muted text-[10px] ml-auto">{filtered.length}건 표시 / 총 {items.length}건</span>
        <button onClick={load} className="btn-ghost text-[10px]">
          <RefreshCw size={10} /> 새로고침
        </button>
      </div>

      <div className="flex-1 flex overflow-hidden">
        {/* 좌측: BadQuery 1줄 리스트 */}
        <div
          className="border-r border-border flex flex-col overflow-hidden"
          style={{ width: 480, flexShrink: 0 }}
        >
          <div className="flex-1 overflow-y-auto">
            {filtered.length === 0 ? (
              <div className="p-8 text-center text-muted text-xs">
                필터 조건에 맞는 BadQuery 없음
              </div>
            ) : (
              filtered.map((it) => (
                <BadQueryRow
                  key={it.query_id}
                  item={it}
                  selected={selectedId === it.query_id}
                  onClick={() => setSelectedId(it.query_id)}
                />
              ))
            )}
          </div>
        </div>

        {/* 우측: 선택된 쿼리 상세 + 튜닝 */}
        <div className="flex-1 overflow-y-auto p-3">
          {!selected ? (
            <div className="p-8 text-center text-muted">
              <Database size={32} className="inline opacity-40 mb-2" />
              <div className="text-xs">좌측에서 BadQuery를 선택하세요</div>
            </div>
          ) : (
            <div className="space-y-3">
              {/* 쿼리 헤더 */}
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-[11px]">
                  <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-sm"
                    style={{ background: severityColor(selected.severity), color: "white" }}>
                    {severityLabel(selected.severity)}
                  </span>
                  <OpBadge op={selected.operation} />
                  <span className="mono font-semibold">{selected.primary_table || "(table?)"}</span>
                  {selected.laptime_ms !== null && (
                    <span className="ml-auto tabular-nums font-bold"
                      style={{ color: (selected.laptime_ms || 0) > 100 ? "rgb(220 38 38)" : "rgb(217 119 6)" }}>
                      {selected.laptime_ms}ms
                    </span>
                  )}
                  <span className="text-[10px] text-muted mono">{selected.timestamp}</span>
                </div>
                {selected.statement_id && (
                  <div className="text-[10px] mono text-muted truncate" title={selected.statement_id}>
                    {selected.statement_id}
                  </div>
                )}
              </div>

              {/* 원본 SQL */}
              <div>
                <div className="text-[10px] text-muted mb-1 font-semibold">📜 원본 SQL:</div>
                <pre className="bg-surface2/40 p-2 rounded text-[10px] mono whitespace-pre-wrap break-all max-h-56 overflow-auto border border-border/40">
{selected.sql_text || selected.sql_preview}
                </pre>
              </div>

              {/* AI 튜닝 패널 (재사용 컴포넌트) */}
              <QueryTuningPanel
                queryId={selected.query_id}
                originalSql={selected.sql_text || selected.sql_preview || ""}
                compact={false}
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}


function SevFilterBtn({ active, onClick, label, color }: any) {
  return (
    <button
      onClick={onClick}
      className="text-[10px] px-2 py-0.5 rounded-sm border transition-colors"
      style={{
        background: active ? color : "transparent",
        color: active ? "white" : color,
        borderColor: color,
        opacity: active ? 1 : 0.6,
      }}
    >
      {label}
    </button>
  );
}


function BadQueryRow({ item, selected, onClick }: {
  item: BadQueryItem;
  selected: boolean;
  onClick: () => void;
}) {
  const sevColor = severityColor(item.severity);
  return (
    <div
      onClick={onClick}
      className="cursor-pointer px-2 py-1.5 border-b border-border/40 hover:bg-surface2/60 transition-colors"
      style={{
        background: selected ? "rgb(79 70 229 / 0.08)" : undefined,
        borderLeft: selected ? "3px solid rgb(79 70 229)" : "3px solid transparent",
      }}
    >
      <div className="flex items-center gap-1.5">
        <span
          className="text-[8px] font-bold px-1 py-0.5 rounded-sm shrink-0"
          style={{ background: sevColor, color: "white", minWidth: 26, textAlign: "center" }}
        >
          {severityLabel(item.severity)}
        </span>
        <OpBadge op={item.operation} size="xs" />
        <span className="mono font-semibold text-[10px] truncate flex-1" title={item.primary_table}>
          {item.primary_table || "(?)"}
        </span>
        {item.laptime_ms !== null && (
          <span className="text-[9px] tabular-nums shrink-0 font-bold"
            style={{ color: (item.laptime_ms || 0) > 100 ? "rgb(220 38 38)" : "rgb(217 119 6)" }}>
            {item.laptime_ms}ms
          </span>
        )}
        {item.has_tuning && (
          <span className="text-[8px]" title="튜닝 결과 있음">✨</span>
        )}
      </div>

      {/* 이슈 뱃지들 */}
      <div className="flex items-center gap-1 mt-1 flex-wrap">
        {item.issues.slice(0, 4).map((iss) => {
          const meta = ISSUE_LABELS[iss];
          if (!meta) return null;
          return (
            <span
              key={iss}
              className="text-[8px] font-semibold px-1 rounded-sm"
              style={{
                background: `${meta.color}1A`,
                color: meta.color,
              }}
              title={meta.label}
            >
              {meta.short}
            </span>
          );
        })}
        {item.issues.length > 4 && (
          <span className="text-[8px] text-muted">+{item.issues.length - 4}</span>
        )}
      </div>

      {/* SQL preview */}
      <div className="text-[9px] mono text-muted truncate mt-0.5" title={item.sql_preview}>
        #{item.seq} · {item.sql_preview || "(SQL preview 없음)"}
      </div>
    </div>
  );
}


function OpBadge({ op, size = "sm" }: { op: string | null; size?: "xs" | "sm" }) {
  if (!op) return null;
  const color =
    op === "INSERT" ? "rgb(13 148 136)"
    : op === "UPDATE" ? "rgb(217 119 6)"
    : op === "DELETE" ? "rgb(220 38 38)"
    : op === "SELECT" ? "rgb(37 99 235)"
    : "rgb(100 116 139)";
  const fs = size === "xs" ? 8 : 9;
  return (
    <span
      className="font-bold px-1 py-0.5 rounded-sm shrink-0"
      style={{ background: color, color: "white", fontSize: fs }}
    >
      {op}
    </span>
  );
}
