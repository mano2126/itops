/**
 * QueryTuningPanel — 단일 쿼리의 AI 튜닝 결과 표시.
 *
 * v3.25.8 - 본부장님 요청 핵심 컴포넌트:
 *   - DebugWorkspace: QueriesView 펼침 시 우측에 표시
 *   - AdvisorWorkspace: BadQuery 탭 우측에 표시
 *
 * 동작:
 *   1. 마운트 시 GET /query-tuning/tune/{queryId} → 룰 결과 즉시 로드
 *   2. [AI 튜닝 요청] 클릭 → POST /query-tuning/tune/{queryId} → LLM 호출
 *   3. 캐시 hit 시 즉시 표시 (LLM 호출 없음)
 *   4. accept/reject 피드백 → POST /query-tuning/feedback/{queryId}
 */
import { useState, useEffect, useCallback } from "react";
import {
  Sparkles, RefreshCw, ThumbsUp, ThumbsDown, AlertTriangle,
  AlertCircle, Info, CheckCircle2, Loader2, XCircle, Wand2,
} from "lucide-react";
import api from "../../api/client";
import {
  simpleDiffLines, tokenizeSql, ISSUE_LABELS, severityColor, severityLabel,
} from "../../utils/sqlUtils";


export interface QueryTuningPanelProps {
  queryId: number;
  originalSql: string;
  /** 컴팩트 모드: DebugWorkspace 펼침 영역용 (높이 제한) */
  compact?: boolean;
}


interface Tuning {
  id: number;
  query_id: number;
  file_id: number;
  issues: string[];
  severity: "critical" | "warning" | "info" | "ok" | null;
  rule_summary: string | null;
  tuned_sql: string | null;
  tuning_explanation: string | null;
  llm_provider: string | null;
  llm_model: string | null;
  llm_tuned_at: string | null;
  llm_duration_ms: number | null;
  llm_error: string | null;
  user_action: "accept" | "reject" | "pending" | null;
  user_comment: string | null;
  has_tuning: boolean;
  created_at: string;
}


export default function QueryTuningPanel({ queryId, originalSql, compact = false }: QueryTuningPanelProps) {
  const [tuning, setTuning] = useState<Tuning | null>(null);
  const [loading, setLoading] = useState(true);
  const [tuning_in_progress, setTuningInProgress] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // 1. 마운트 시 룰 결과 자동 로드 (LLM 호출 안 함)
  const loadTuning = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const { data } = await api.get(`/query-tuning/tune/${queryId}`);
      setTuning(data.tuning);
    } catch (e: any) {
      setError(e?.response?.data?.detail || e?.message || "로드 실패");
    } finally {
      setLoading(false);
    }
  }, [queryId]);

  useEffect(() => { loadTuning(); }, [loadTuning]);

  // 2. AI 튜닝 요청 (LLM 호출)
  async function requestTuning() {
    setTuningInProgress(true);
    setError(null);
    try {
      const { data } = await api.post(
        `/query-tuning/tune/${queryId}`,
        null,
        { timeout: 120000 }, // 2분 (Ollama는 첫 호출 시 모델 로드로 느릴 수 있음)
      );
      if (data.ok) {
        setTuning(data.tuning);
      } else {
        setError(data.error || "튜닝 실패");
        if (data.tuning) setTuning(data.tuning);
      }
    } catch (e: any) {
      setError(e?.response?.data?.detail || e?.message || "튜닝 요청 실패");
    } finally {
      setTuningInProgress(false);
    }
  }

  // 3. 재요청 (캐시 삭제 후 다시)
  async function resetAndRetry() {
    if (!confirm("기존 튜닝 결과를 삭제하고 다시 요청합니다. 계속?")) return;
    setTuningInProgress(true);
    setError(null);
    try {
      await api.delete(`/query-tuning/tune/${queryId}`);
      const { data } = await api.post(
        `/query-tuning/tune/${queryId}`,
        null,
        { timeout: 120000 },
      );
      if (data.ok) setTuning(data.tuning);
      else setError(data.error || "재요청 실패");
    } catch (e: any) {
      setError(e?.response?.data?.detail || e?.message || "재요청 실패");
    } finally {
      setTuningInProgress(false);
    }
  }

  // 4. 피드백
  async function submitFeedback(action: "accept" | "reject") {
    try {
      const { data } = await api.post(`/query-tuning/feedback/${queryId}`, { action });
      if (data.ok) setTuning(data.tuning);
    } catch (e: any) {
      alert("피드백 저장 실패: " + (e?.response?.data?.detail || e?.message));
    }
  }

  if (loading) {
    return (
      <div className="p-3 text-center text-muted text-[11px]">
        <Loader2 size={14} className="inline animate-spin mr-1" />
        분석 중...
      </div>
    );
  }

  if (error && !tuning) {
    return (
      <div className="p-3 text-[11px]">
        <div className="text-danger flex items-start gap-1.5">
          <XCircle size={12} className="mt-0.5 shrink-0" />
          <span>{error}</span>
        </div>
        <button onClick={loadTuning} className="btn-ghost text-[10px] mt-2">
          <RefreshCw size={10} /> 다시 시도
        </button>
      </div>
    );
  }

  if (!tuning) return null;

  const hasIssues = (tuning.issues || []).length > 0;
  const sevColor = severityColor(tuning.severity);

  return (
    <div className={`flex flex-col ${compact ? "" : "h-full"}`}>
      {/* 헤더: 심각도 + 이슈 뱃지 */}
      <div className="flex items-center gap-1.5 flex-wrap pb-2 border-b border-border/40">
        <Sparkles size={12} style={{ color: "rgb(79 70 229)" }} />
        <span className="font-bold text-[11px]" style={{ color: "rgb(79 70 229)" }}>
          AI 튜닝
        </span>
        {hasIssues ? (
          <>
            <span
              className="text-[9px] font-bold px-1.5 py-0.5 rounded-sm"
              style={{ background: sevColor, color: "white" }}
            >
              {severityLabel(tuning.severity)}
            </span>
            {tuning.issues.map((i) => {
              const meta = ISSUE_LABELS[i];
              if (!meta) return null;
              return (
                <span
                  key={i}
                  className="text-[9px] font-semibold px-1.5 py-0.5 rounded-sm cursor-help"
                  style={{
                    background: `${meta.color}1A`,
                    color: meta.color,
                    border: `1px solid ${meta.color}40`,
                  }}
                  title={meta.label}
                >
                  {meta.short}
                </span>
              );
            })}
          </>
        ) : (
          <>
            <CheckCircle2 size={11} className="text-success" />
            <span className="text-[10px] text-success font-semibold">감지된 문제 없음</span>
          </>
        )}

        <span className="ml-auto">
          {!tuning.has_tuning && hasIssues && (
            <button
              onClick={requestTuning}
              disabled={tuning_in_progress}
              className="text-[10px] px-2 py-1 rounded inline-flex items-center gap-1 font-bold"
              style={{
                background: tuning_in_progress ? "rgb(100 116 139)" : "rgb(79 70 229)",
                color: "white",
              }}
            >
              {tuning_in_progress ? (
                <>
                  <Loader2 size={10} className="animate-spin" /> AI 호출 중...
                </>
              ) : (
                <>
                  <Wand2 size={10} /> AI 튜닝 요청
                </>
              )}
            </button>
          )}
          {tuning.has_tuning && (
            <button
              onClick={resetAndRetry}
              disabled={tuning_in_progress}
              className="text-[10px] px-1.5 py-0.5 rounded inline-flex items-center gap-1 border border-border text-muted hover:bg-surface2"
              title="기존 결과 삭제 후 다시 요청"
            >
              <RefreshCw size={10} className={tuning_in_progress ? "animate-spin" : ""} /> 재요청
            </button>
          )}
        </span>
      </div>

      {/* 룰 요약 */}
      {tuning.rule_summary && hasIssues && (
        <div className="text-[10px] py-2 px-2 mt-2 rounded bg-surface2/40 whitespace-pre-line">
          {tuning.rule_summary}
        </div>
      )}

      {/* 에러 */}
      {error && (
        <div className="text-[10px] text-danger mt-2 flex items-start gap-1">
          <XCircle size={11} className="mt-0.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {tuning.llm_error && !error && (
        <div className="text-[10px] text-danger mt-2 flex items-start gap-1">
          <XCircle size={11} className="mt-0.5 shrink-0" />
          <span>LLM 에러: {tuning.llm_error}</span>
        </div>
      )}

      {/* 튜닝 결과 */}
      {tuning.has_tuning && tuning.tuned_sql && (
        <div className="flex-1 overflow-auto mt-2 space-y-2">
          {/* 메타 정보 */}
          <div className="text-[9px] text-muted flex items-center gap-2 flex-wrap">
            <span>엔진: <b>{tuning.llm_provider}</b></span>
            <span>모델: <b className="mono">{tuning.llm_model}</b></span>
            {tuning.llm_duration_ms !== null && (
              <span>응답: <b>{Math.round((tuning.llm_duration_ms || 0) / 100) / 10}s</b></span>
            )}
          </div>

          {/* 튜닝된 SQL */}
          <div>
            <div className="text-[10px] text-muted mb-1 font-semibold">✨ AI 권고 SQL:</div>
            <DiffView original={originalSql} tuned={tuning.tuned_sql} compact={compact} />
          </div>

          {/* 설명 */}
          {tuning.tuning_explanation && (
            <div>
              <div className="text-[10px] text-muted mb-1 font-semibold">📝 설명:</div>
              <div
                className="text-[10px] whitespace-pre-wrap bg-surface2/30 p-2 rounded border border-border/40"
                style={{ maxHeight: compact ? 200 : "none", overflow: "auto" }}
              >
                {tuning.tuning_explanation}
              </div>
            </div>
          )}

          {/* 피드백 */}
          <div className="flex items-center gap-2 pt-2 border-t border-border/40">
            <span className="text-[10px] text-muted">이 튜닝은 어떠세요?</span>
            <button
              onClick={() => submitFeedback("accept")}
              className="text-[10px] px-2 py-0.5 rounded inline-flex items-center gap-1 transition"
              style={{
                background:
                  tuning.user_action === "accept" ? "rgb(13 148 136)" : "transparent",
                color: tuning.user_action === "accept" ? "white" : "rgb(13 148 136)",
                border: "1px solid rgb(13 148 136)",
              }}
            >
              <ThumbsUp size={10} /> 적용 가능
            </button>
            <button
              onClick={() => submitFeedback("reject")}
              className="text-[10px] px-2 py-0.5 rounded inline-flex items-center gap-1 transition"
              style={{
                background:
                  tuning.user_action === "reject" ? "rgb(220 38 38)" : "transparent",
                color: tuning.user_action === "reject" ? "white" : "rgb(220 38 38)",
                border: "1px solid rgb(220 38 38)",
              }}
            >
              <ThumbsDown size={10} /> 부적합
            </button>
            {tuning.user_action && (
              <span className="text-[9px] text-muted ml-auto">
                {tuning.user_action === "accept" && "✓ 적용 가능"}
                {tuning.user_action === "reject" && "✗ 부적합"}
                {tuning.user_action === "pending" && "검토중"}
              </span>
            )}
          </div>
        </div>
      )}

      {/* 튜닝 결과 없음 + 이슈 있음 → 안내 */}
      {!tuning.has_tuning && hasIssues && !tuning_in_progress && !error && (
        <div className="text-[10px] text-muted mt-2 italic">
          위 [AI 튜닝 요청] 버튼을 클릭하면 AI가 이 쿼리를 분석하고 튜닝안을 제시합니다.
        </div>
      )}
    </div>
  );
}


// ============================================================
// DiffView - 좌우 분할 라인 diff
// ============================================================
function DiffView({
  original, tuned, compact,
}: {
  original: string;
  tuned: string;
  compact: boolean;
}) {
  const { left, right } = simpleDiffLines(original, tuned);

  const maxH = compact ? 240 : 480;
  return (
    <div
      className="grid grid-cols-2 gap-1 text-[10px] mono border border-border/40 rounded overflow-hidden"
      style={{ maxHeight: maxH }}
    >
      <div className="overflow-auto bg-surface2/20" style={{ maxHeight: maxH }}>
        <div className="text-[9px] text-muted px-2 py-0.5 sticky top-0 bg-surface2 border-b border-border/40">
          원본
        </div>
        {left.map((line, idx) => (
          <DiffLineRow key={`l-${idx}`} line={line} />
        ))}
      </div>
      <div className="overflow-auto bg-surface2/20" style={{ maxHeight: maxH }}>
        <div className="text-[9px] text-muted px-2 py-0.5 sticky top-0 bg-surface2 border-b border-border/40">
          튜닝 후
        </div>
        {right.map((line, idx) => (
          <DiffLineRow key={`r-${idx}`} line={line} />
        ))}
      </div>
    </div>
  );
}

function DiffLineRow({ line }: { line: { type: string; text: string; lineNo: number } }) {
  let bg = "transparent";
  if (line.type === "removed") bg = "rgb(220 38 38 / 0.10)";
  else if (line.type === "added") bg = "rgb(13 148 136 / 0.10)";

  if (line.type === "same" && !line.text) {
    return <div style={{ height: 14, background: "rgb(0 0 0 / 0.03)" }} />;
  }

  const tokens = tokenizeSql(line.text);

  return (
    <div className="px-2 py-0.5 whitespace-pre-wrap break-all" style={{ background: bg }}>
      {tokens.map((t, i) => (
        <span key={i} style={t.isKeyword ? { color: "rgb(79 70 229)", fontWeight: 600 } : undefined}>
          {t.text}
        </span>
      ))}
    </div>
  );
}
