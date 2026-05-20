/**
 * IndexAdvisorPanel - BadQuery 패턴 묶음 -> 인덱스 권고.
 *
 * v3.26.0 본부장님 DBA 10년 경력 본질 자동화.
 *   - 룰 기반 (테이블 + WHERE 컬럼 그룹화)
 *   - 우선순위 (critical/high/medium/low)
 *   - DDL 자동 생성 (CREATE INDEX 문)
 *   - 담당자 매핑 (DebugLogTable.meta_owner_id)
 */
import { useEffect, useState, useCallback } from "react";
import {
  RefreshCw, Loader2, AlertCircle, Copy, CheckCircle2, Lightbulb,
  Filter, User, Database, ChevronDown, ChevronRight,
} from "lucide-react";
import api from "../../api/client";


export interface Props {
  fileId: number;
}


interface Recommendation {
  table: string;
  columns: string[];
  occurrences: number;
  avg_laptime_ms: number;
  total_laptime_ms: number;
  priority: "critical" | "high" | "medium" | "low";
  issues: string[];
  recommendation_type: string;
  recommendation: string;
  ddl_suggestion: string | null;
  sample_sqls: { query_id: number; sql_preview: string; laptime_ms: number | null }[];
  owner?: {
    owner_id?: string;
    owner_name?: string;
    subject_area?: string;
    is_pii?: boolean;
    is_encrypted?: boolean;
  };
}


interface AdvisorData {
  recommendations: Recommendation[];
  summary: {
    total_recommendations: number;
    by_priority: { critical: number; high: number; medium: number; low: number };
    tables_covered: number;
    estimated_total_saving_ms: number;
    message?: string;
  };
}


export default function IndexAdvisorPanel({ fileId }: Props) {
  const [data, setData] = useState<AdvisorData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [minPriority, setMinPriority] = useState<string>("low");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const r = await api.get(`/debug-logs/${fileId}/index-advisor`, {
        params: { min_priority: minPriority },
      });
      setData(r.data);
    } catch (e: any) {
      setError(e?.response?.data?.detail || e?.message || "권고 로드 실패");
    } finally {
      setLoading(false);
    }
  }, [fileId, minPriority]);

  useEffect(() => { load(); }, [load]);

  return (
    <div className="flex flex-col h-full">
      <div className="flex items-center gap-2 pb-2 border-b border-border/40 flex-wrap">
        <Lightbulb size={13} className="text-brand" />
        <span className="text-[12px] font-bold">인덱스 권고</span>

        <Filter size={11} className="text-muted ml-2" />
        <select
          value={minPriority}
          onChange={e => setMinPriority(e.target.value)}
          className="text-[10px] px-2 py-0.5 rounded border border-border bg-surface"
        >
          <option value="low">전체</option>
          <option value="medium">medium 이상</option>
          <option value="high">high 이상</option>
          <option value="critical">critical 만</option>
        </select>

        <button onClick={load} disabled={loading} className="btn-ghost text-[10px] ml-auto">
          <RefreshCw size={10} className={loading ? "animate-spin" : ""} /> 새로고침
        </button>
      </div>

      {/* 통계 */}
      {data && (
        <div className="grid grid-cols-4 gap-2 mt-2 mb-2">
          <SumCard label="critical" value={data.summary.by_priority.critical} color="rgb(220 38 38)" />
          <SumCard label="high" value={data.summary.by_priority.high} color="rgb(217 119 6)" />
          <SumCard label="medium" value={data.summary.by_priority.medium} color="rgb(37 99 235)" />
          <SumCard label="low" value={data.summary.by_priority.low} color="rgb(100 116 139)" />
        </div>
      )}

      {data && (
        <div className="text-[10px] text-muted mb-2 flex items-center gap-3">
          <span>총 권고: <b className="text-text">{data.summary.total_recommendations}</b></span>
          <span>관련 테이블: <b className="text-text">{data.summary.tables_covered}</b></span>
          <span>예상 절감: <b className="text-success tabular-nums">{data.summary.estimated_total_saving_ms.toLocaleString()}ms</b></span>
        </div>
      )}

      <div className="flex-1 overflow-auto">
        {loading ? (
          <div className="text-center py-6">
            <Loader2 size={18} className="inline animate-spin text-brand" />
            <span className="ml-2 text-xs text-muted">분석 중...</span>
          </div>
        ) : error ? (
          <div className="text-center py-6 text-xs text-danger">
            <AlertCircle size={16} className="inline mr-1" /> {error}
          </div>
        ) : !data || data.recommendations.length === 0 ? (
          <div className="text-center py-8 text-xs text-muted">
            <CheckCircle2 size={20} className="inline mb-1 opacity-50" />
            <div>{data?.summary.message || "권고 사항이 없습니다."}</div>
            <div className="text-[10px] mt-1">[BadQuery 튜닝] 탭에서 먼저 분석을 실행하세요.</div>
          </div>
        ) : (
          <div className="space-y-2">
            {data.recommendations.map((r, i) => (
              <RecommendationCard key={i} rec={r} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}


function RecommendationCard({ rec }: { rec: Recommendation }) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const prioColor = {
    critical: "rgb(220 38 38)",
    high: "rgb(217 119 6)",
    medium: "rgb(37 99 235)",
    low: "rgb(100 116 139)",
  }[rec.priority] || "rgb(100 116 139)";

  function copyDdl() {
    if (!rec.ddl_suggestion) return;
    navigator.clipboard.writeText(rec.ddl_suggestion);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  return (
    <div className="border border-border rounded p-2">
      {/* 헤더 */}
      <div className="flex items-center gap-2 cursor-pointer" onClick={() => setOpen(o => !o)}>
        {open ? <ChevronDown size={11} className="text-muted" /> : <ChevronRight size={11} className="text-muted" />}
        <span
          className="text-[9px] font-bold px-1.5 py-0.5 rounded-sm"
          style={{ background: prioColor, color: "white", minWidth: 48, textAlign: "center" }}
        >
          {rec.priority}
        </span>
        <Database size={11} className="text-muted" />
        <span className="mono font-semibold text-[11px]">{rec.table}</span>
        {rec.columns.length > 0 && (
          <span className="text-[10px] text-muted">
            ({rec.columns.join(", ")})
          </span>
        )}
        <span className="ml-auto text-[10px] text-muted">
          {rec.occurrences}회 · avg {rec.avg_laptime_ms}ms · total {rec.total_laptime_ms.toLocaleString()}ms
        </span>
      </div>

      {/* 추천 메시지 */}
      <div className="text-[10px] mt-1.5 pl-4">
        <Lightbulb size={10} className="inline mr-1" style={{ color: prioColor }} />
        {rec.recommendation}
      </div>

      {/* 담당자 */}
      {rec.owner && rec.owner.owner_id && (
        <div className="text-[10px] mt-1 pl-4 flex items-center gap-1">
          <User size={10} className="text-muted" />
          <span className="mono">{rec.owner.owner_id}</span>
          {rec.owner.owner_name && <span className="text-muted">({rec.owner.owner_name})</span>}
          {rec.owner.is_pii && (
            <span className="text-[9px] font-bold px-1 rounded-sm" style={{ background: "rgb(220 38 38)", color: "white" }}>개인정보</span>
          )}
          {rec.owner.is_encrypted && (
            <span className="text-[9px] font-bold px-1 rounded-sm" style={{ background: "rgb(37 99 235)", color: "white" }}>암호화</span>
          )}
        </div>
      )}

      {/* DDL */}
      {rec.ddl_suggestion && (
        <div className="mt-2 pl-4">
          <div className="flex items-center gap-2 mb-1">
            <span className="text-[10px] text-muted font-semibold">권장 DDL:</span>
            <button onClick={copyDdl} className="btn-ghost text-[9px]">
              {copied ? <><CheckCircle2 size={9} className="text-success" /> 복사됨</> : <><Copy size={9} /> 복사</>}
            </button>
          </div>
          <pre className="bg-surface2/40 p-2 rounded text-[10px] mono whitespace-pre-wrap break-all border border-border/40">
{rec.ddl_suggestion}
          </pre>
        </div>
      )}

      {/* 확장: 샘플 SQL + 이슈 */}
      {open && (
        <div className="mt-2 pl-4 space-y-2">
          {rec.issues && rec.issues.length > 0 && (
            <div className="text-[10px]">
              <span className="text-muted">감지된 이슈:</span>{" "}
              {rec.issues.map(i => (
                <span key={i} className="text-[9px] font-semibold px-1.5 py-0.5 rounded-sm ml-1"
                  style={{ background: "rgb(217 119 6 / 0.15)", color: "rgb(217 119 6)" }}>
                  {i}
                </span>
              ))}
            </div>
          )}
          {rec.sample_sqls && rec.sample_sqls.length > 0 && (
            <div>
              <div className="text-[10px] text-muted mb-1 font-semibold">샘플 SQL:</div>
              {rec.sample_sqls.map((s, i) => (
                <pre key={i} className="bg-surface2/40 p-2 rounded text-[10px] mono whitespace-pre-wrap break-all max-h-32 overflow-auto mb-1 border border-border/40">
{s.sql_preview}{s.laptime_ms != null ? `\n-- laptime: ${s.laptime_ms}ms` : ""}
                </pre>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}


function SumCard({ label, value, color }: { label: string; value: number; color: string }) {
  return (
    <div className="bg-surface2/40 p-2 rounded text-center">
      <div className="text-[9px] uppercase tracking-wider" style={{ color }}>{label}</div>
      <div className="text-[16px] font-bold tabular-nums" style={{ color }}>{value}</div>
    </div>
  );
}
