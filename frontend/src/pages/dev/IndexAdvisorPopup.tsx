/**
 * IndexAdvisorPopup - 인덱스 권고 팝업.
 *
 * v3.26.0_hotfix_004:
 *   - 큰 화면 활용
 *   - 한글 라벨
 *   - 통계 카드 + 권고 목록
 */
import { useEffect, useState, useCallback } from "react";
import {
  RefreshCw, Loader2, AlertCircle, Copy, CheckCircle2, Lightbulb,
  Filter, User, Database, ChevronDown, ChevronRight,
} from "lucide-react";
import api from "../../api/client";
import PopupShell from "../../components/PopupShell";


export interface Props {
  fileId: number;
  onClose: () => void;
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


const PRIO_KO: Record<string, string> = {
  critical: "치명적",
  high: "높음",
  medium: "중간",
  low: "낮음",
};


export default function IndexAdvisorPopup({ fileId, onClose }: Props) {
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

  const headerActions = (
    <>
      <Filter size={11} className="text-muted" />
      <select
        value={minPriority}
        onChange={e => setMinPriority(e.target.value)}
        className="text-[10px] px-2 py-0.5 rounded border border-border bg-surface"
      >
        <option value="low">전체 (낮음 이상)</option>
        <option value="medium">중간 이상</option>
        <option value="high">높음 이상</option>
        <option value="critical">치명적 만</option>
      </select>
      <button onClick={load} disabled={loading} className="btn-ghost text-[10px]">
        <RefreshCw size={11} className={loading ? "animate-spin" : ""} /> 새로고침
      </button>
    </>
  );

  return (
    <PopupShell
      title="인덱스 권고 — BadQuery 패턴 분석"
      subtitle="동일한 패턴이 반복되는 쿼리들을 묶어 인덱스 권고를 자동 생성합니다"
      onClose={onClose}
      headerActions={headerActions}
    >
      <div className="flex h-full overflow-hidden">
        {/* 메인 */}
        <div className="flex-1 overflow-y-auto p-4">
          {/* 통계 카드 */}
          {data && (
            <div className="grid grid-cols-4 gap-3 mb-4">
              <SumCard label="치명적" value={data.summary.by_priority.critical} color="rgb(220 38 38)" />
              <SumCard label="높음" value={data.summary.by_priority.high} color="rgb(217 119 6)" />
              <SumCard label="중간" value={data.summary.by_priority.medium} color="rgb(37 99 235)" />
              <SumCard label="낮음" value={data.summary.by_priority.low} color="rgb(100 116 139)" />
            </div>
          )}

          {data && (
            <div className="text-[11px] text-muted mb-3 flex items-center gap-3">
              <span>
                총 권고 사항: <b className="text-text">{data.summary.total_recommendations}건</b>
              </span>
              <span>
                관련 테이블: <b className="text-text">{data.summary.tables_covered}개</b>
              </span>
              <span>
                예상 절감 시간:{" "}
                <b className="text-success tabular-nums">
                  {data.summary.estimated_total_saving_ms.toLocaleString()}ms
                </b>
              </span>
            </div>
          )}

          {loading ? (
            <div className="text-center py-8">
              <Loader2 size={20} className="inline animate-spin text-brand" />
              <span className="ml-2 text-xs text-muted">분석 중...</span>
            </div>
          ) : error ? (
            <div className="text-center py-8 text-xs text-danger">
              <AlertCircle size={18} className="inline mr-1" /> {error}
            </div>
          ) : !data || data.recommendations.length === 0 ? (
            <div className="text-center py-8 text-xs text-muted">
              <CheckCircle2 size={22} className="inline mb-1 opacity-50" />
              <div>{data?.summary.message || "권고 사항이 없습니다."}</div>
              <div className="text-[10px] mt-1">
                [BadQuery 튜닝] 탭에서 먼저 분석을 실행하세요.
              </div>
            </div>
          ) : (
            <div className="space-y-2">
              {data.recommendations.map((r, i) => (
                <RecommendationCard key={i} rec={r} />
              ))}
            </div>
          )}
        </div>

        {/* 우측 안내 */}
        <div className="w-64 shrink-0 border-l border-border bg-surface2/20 p-3 overflow-y-auto">
          <div className="bg-surface rounded p-3 border border-border/40 text-[10px]">
            <div className="font-bold text-[11px] mb-2 flex items-center gap-1">
              <Lightbulb size={12} className="text-brand" /> 권고 사용 안내
            </div>
            <div className="space-y-2 leading-relaxed">
              <div>
                <span className="font-bold">우선순위 기준:</span>
                <ul className="list-disc list-inside ml-1 mt-1 text-muted">
                  <li>응답시간 + 호출 빈도 합산</li>
                  <li>치명적: 500ms+ 또는 100회+</li>
                  <li>높음: 100ms+ 또는 30회+</li>
                  <li>중간: 50ms+ 또는 10회+</li>
                </ul>
              </div>
              <div>
                <span className="font-bold">권장 DDL 복사 후:</span>
                <ul className="list-disc list-inside ml-1 mt-1 text-muted">
                  <li>개발 DB 에서 먼저 검증</li>
                  <li>EXPLAIN 으로 실행 계획 확인</li>
                  <li>운영 적용 전 DBA 검토 필수</li>
                </ul>
              </div>
              <div className="pt-2 border-t border-border/40">
                <span className="font-bold text-warning">⚠ 주의:</span>{" "}
                인덱스 추가는 INSERT/UPDATE 성능에 영향을 줄 수 있습니다.
                테이블별 워크로드 (조회 비중 vs 갱신 비중) 를 고려하세요.
              </div>
            </div>
          </div>
        </div>
      </div>
    </PopupShell>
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
    <div className="border border-border rounded p-3">
      <div className="flex items-center gap-2 cursor-pointer" onClick={() => setOpen(o => !o)}>
        {open ? <ChevronDown size={12} className="text-muted" /> : <ChevronRight size={12} className="text-muted" />}
        <span
          className="text-[10px] font-bold px-2 py-0.5 rounded-sm"
          style={{ background: prioColor, color: "white", minWidth: 56, textAlign: "center" }}
        >
          {PRIO_KO[rec.priority] || rec.priority}
        </span>
        <Database size={12} className="text-muted" />
        <span className="mono font-semibold text-[11px]">{rec.table}</span>
        {rec.columns.length > 0 && (
          <span className="text-[10px] text-muted">
            ({rec.columns.join(", ")})
          </span>
        )}
        <span className="ml-auto text-[10px] text-muted">
          {rec.occurrences}회 호출 · 평균 {rec.avg_laptime_ms}ms · 총 {rec.total_laptime_ms.toLocaleString()}ms
        </span>
      </div>

      <div className="text-[10px] mt-2 pl-5">
        <Lightbulb size={11} className="inline mr-1" style={{ color: prioColor }} />
        {rec.recommendation}
      </div>

      {rec.owner && rec.owner.owner_id && (
        <div className="text-[10px] mt-1 pl-5 flex items-center gap-1">
          <User size={11} className="text-muted" />
          <span className="text-muted">테이블 담당:</span>
          <span className="mono font-semibold">{rec.owner.owner_id}</span>
          {rec.owner.owner_name && <span className="text-muted">({rec.owner.owner_name})</span>}
          {rec.owner.is_pii && (
            <span
              className="text-[9px] font-bold px-1 rounded-sm"
              style={{ background: "rgb(220 38 38)", color: "white" }}
            >
              개인정보
            </span>
          )}
          {rec.owner.is_encrypted && (
            <span
              className="text-[9px] font-bold px-1 rounded-sm"
              style={{ background: "rgb(37 99 235)", color: "white" }}
            >
              암호화
            </span>
          )}
        </div>
      )}

      {rec.ddl_suggestion && (
        <div className="mt-3 pl-5">
          <div className="flex items-center gap-2 mb-1">
            <span className="text-[10px] text-muted font-semibold">권장 인덱스 생성문:</span>
            <button onClick={copyDdl} className="btn-ghost text-[10px]">
              {copied
                ? <><CheckCircle2 size={10} className="text-success" /> 복사됨</>
                : <><Copy size={10} /> 복사</>}
            </button>
          </div>
          <pre className="bg-surface2/40 p-2 rounded text-[10px] mono whitespace-pre-wrap break-all border border-border/40">
{rec.ddl_suggestion}
          </pre>
        </div>
      )}

      {open && (
        <div className="mt-3 pl-5 space-y-2">
          {rec.issues && rec.issues.length > 0 && (
            <div className="text-[10px]">
              <span className="text-muted font-semibold">감지된 이슈:</span>{" "}
              {rec.issues.map(i => (
                <span
                  key={i}
                  className="text-[9px] font-semibold px-1.5 py-0.5 rounded-sm ml-1"
                  style={{ background: "rgb(217 119 6 / 0.15)", color: "rgb(217 119 6)" }}
                >
                  {i}
                </span>
              ))}
            </div>
          )}
          {rec.sample_sqls && rec.sample_sqls.length > 0 && (
            <div>
              <div className="text-[10px] text-muted mb-1 font-semibold">샘플 쿼리:</div>
              {rec.sample_sqls.map((s, i) => (
                <pre
                  key={i}
                  className="bg-surface2/40 p-2 rounded text-[10px] mono whitespace-pre-wrap break-all max-h-32 overflow-auto mb-1 border border-border/40"
                >
{s.sql_preview}{s.laptime_ms != null ? `\n-- 실행시간: ${s.laptime_ms}ms` : ""}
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
    <div className="bg-surface rounded p-3 text-center border border-border/40">
      <div className="text-[10px] uppercase tracking-wider" style={{ color }}>{label}</div>
      <div className="text-[20px] font-bold tabular-nums" style={{ color }}>{value}</div>
      <div className="text-[9px] text-muted">건</div>
    </div>
  );
}
