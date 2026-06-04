/**
 * QueryTuningPanel — 단일 쿼리의 AI 튜닝 결과 표시.
 *
 * v3.26.0_hotfix_012 (2026-05-14) 본부장님 본질:
 *   문제 - AI 튜닝 요청 중 다른 화면 갔다 오면 초기화
 *          + frontend timeout 120초 < backend 164.5초 → 타임아웃 에러
 *   처방 - 진행상태/결과/axios 호출을 tuningStore (모듈 레벨) 로 이관
 *          → 화면 이동(unmount)해도 진행 계속, 돌아오면 복원
 *          → timeout 300초 (backend 180초 + 여유)
 *          → 진행 중 경과 시간 표시
 *
 * v3.25.8 - 본부장님 요청 핵심 컴포넌트:
 *   - DebugWorkspace: QueriesView 펼침 시 우측에 표시
 *   - AdvisorWorkspace: BadQuery 탭 우측에 표시
 */
import { useState, useEffect, useCallback, useSyncExternalStore } from "react";
import {
  Sparkles, RefreshCw, ThumbsUp, ThumbsDown,
  CheckCircle2, Loader2, XCircle, Wand2, Copy, Check,
} from "lucide-react";
import {
  tokenizeSql, ISSUE_LABELS, severityColor, severityLabel, formatSql,
} from "../../utils/sqlUtils";
import {
  subscribeTuning, getTuningState, loadTuning,
  requestTuning, resetAndRetry, submitFeedback,
} from "../../utils/tuningStore";


export interface QueryTuningPanelProps {
  queryId: number;
  originalSql: string;
  /** 컴팩트 모드: DebugWorkspace 펼침 영역용 (높이 제한) */
  compact?: boolean;
}


export default function QueryTuningPanel({ queryId, originalSql, compact = false }: QueryTuningPanelProps) {
  // v3.26.0_hotfix_012 - 모듈 store 구독 (컴포넌트 unmount 와 무관하게 생존)
  const state = useSyncExternalStore(
    (cb) => subscribeTuning(queryId, cb),
    () => getTuningState(queryId),
  );

  const tuning = state.tuning;
  const isRunning = state.status === "running";
  const isLoading = state.status === "loading" || state.status === "idle";
  const error = state.error;

  // 진행 중 경과 시간 (1초마다 갱신)
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (!isRunning || !state.startedAt) {
      setElapsed(0);
      return;
    }
    const tick = () => setElapsed(Math.floor((Date.now() - state.startedAt!) / 1000));
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [isRunning, state.startedAt]);

  // 마운트 시 룰 결과 자동 로드 (이미 done/running 이면 store 가 재로드 안 함)
  useEffect(() => {
    loadTuning(queryId);
  }, [queryId]);

  const onRequestTuning = useCallback(() => { requestTuning(queryId); }, [queryId]);
  const onResetRetry = useCallback(() => {
    if (!confirm("기존 튜닝 결과를 삭제하고 다시 요청합니다. 계속?")) return;
    resetAndRetry(queryId);
  }, [queryId]);
  const onFeedback = useCallback((action: "accept" | "reject") => {
    submitFeedback(queryId, action);
  }, [queryId]);
  const onReload = useCallback(() => { loadTuning(queryId, true); }, [queryId]);

  // 로딩 중 (룰 결과 최초 로드)
  if (isLoading && !tuning) {
    return (
      <div className="p-3 text-center text-muted text-[11px]">
        <Loader2 size={14} className="inline animate-spin mr-1" />
        분석 중...
      </div>
    );
  }

  // 에러 + 튜닝 결과 없음
  if (error && !tuning) {
    return (
      <div className="p-3 text-[11px]">
        <div className="text-danger flex items-start gap-1.5">
          <XCircle size={12} className="mt-0.5 shrink-0" />
          <span>{error}</span>
        </div>
        <button onClick={onReload} className="btn-ghost text-[10px] mt-2">
          <RefreshCw size={10} /> 다시 시도
        </button>
      </div>
    );
  }

  if (!tuning) return null;

  const hasIssues = (tuning.issues || []).length > 0;
  const sevColor = severityColor(tuning.severity);

  // 경과 시간 포맷
  const elapsedText = elapsed >= 60
    ? `${Math.floor(elapsed / 60)}분 ${elapsed % 60}초`
    : `${elapsed}초`;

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
              onClick={onRequestTuning}
              disabled={isRunning}
              className="text-[10px] px-2 py-1 rounded inline-flex items-center gap-1 font-bold"
              style={{
                background: isRunning ? "rgb(100 116 139)" : "rgb(79 70 229)",
                color: "white",
              }}
            >
              {isRunning ? (
                <>
                  <Loader2 size={10} className="animate-spin" /> AI 호출 중... ({elapsedText})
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
              onClick={onResetRetry}
              disabled={isRunning}
              className="text-[10px] px-1.5 py-0.5 rounded inline-flex items-center gap-1 border border-border text-muted hover:bg-surface2"
              title="기존 결과 삭제 후 다시 요청"
            >
              <RefreshCw size={10} className={isRunning ? "animate-spin" : ""} /> 재요청
            </button>
          )}
        </span>
      </div>

      {/* v3.26.0_hotfix_012 - AI 호출 진행 중 안내 (화면 이동해도 유지됨) */}
      {isRunning && (
        <div
          className="text-[10px] mt-2 px-2 py-1.5 rounded flex items-center gap-1.5"
          style={{ background: "rgb(79 70 229 / 0.08)", color: "rgb(79 70 229)" }}
        >
          <Loader2 size={11} className="animate-spin shrink-0" />
          <span>
            AI가 쿼리를 분석하고 있습니다 ({elapsedText} 경과). 다른 화면으로 이동해도
            분석은 계속되며, 돌아오면 결과를 확인할 수 있습니다.
          </span>
        </div>
      )}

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
            <TunedSqlView tuned={tuning.tuned_sql} compact={compact} />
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
              onClick={() => onFeedback("accept")}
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
              onClick={() => onFeedback("reject")}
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
      {!tuning.has_tuning && hasIssues && !isRunning && !error && (
        <div className="text-[10px] text-muted mt-2 italic">
          위 [AI 튜닝 요청] 버튼을 클릭하면 AI가 이 쿼리를 분석하고 튜닝안을 제시합니다.
        </div>
      )}
    </div>
  );
}



// ============================================================
// TunedSqlView - 튜닝 후 SQL 단일 표시 + 복사 버튼
//
// v3.26.0_hotfix_019 (2026-05-14) 본부장님 본질:
//   - 원본 컬럼 제거 (화면 왼쪽 SQL 본문에 이미 있어 중복).
//   - AI 가 반환한 SQL 을 formatSql(결정적 포맷터)로 정리:
//     스페이스 2칸 들여쓰기, 서브쿼리 깊이 들여쓰기, 함수인자 한 줄.
//     -> AI 의 탭/불일치 들여쓰기를 frontend 가 일관되게 교정,
//        소스분석기 통과.
//   - 복사 버튼: 포맷된 SQL 을 클립보드로 (개발자가 바로 사용).
// ============================================================
function TunedSqlView({ tuned, compact }: { tuned: string; compact: boolean }) {
  const maxH = compact ? 320 : 560;
  const formatted = formatSql(tuned);
  const lines = formatted.split("\n");
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(formatted);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // clipboard 권한 실패 시 textarea fallback
      const ta = document.createElement("textarea");
      ta.value = formatted;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand("copy"); setCopied(true); setTimeout(() => setCopied(false), 1800); } catch {}
      document.body.removeChild(ta);
    }
  }

  return (
    <div
      className="text-[10px] mono border border-border/40 rounded overflow-hidden"
      style={{ maxHeight: maxH }}
    >
      <div className="flex items-center px-2 py-0.5 sticky top-0 bg-surface2 border-b border-border/40">
        <span className="text-[9px] text-muted flex-1">튜닝 후 SQL</span>
        <button
          onClick={handleCopy}
          className="flex items-center gap-1 text-[9px] px-1.5 py-0.5 rounded hover:bg-surface transition-colors"
          title="포맷된 SQL 복사"
        >
          {copied
            ? <><Check size={11} className="text-success" /><span className="text-success">복사됨</span></>
            : <><Copy size={11} className="text-muted" /><span className="text-muted">복사</span></>}
        </button>
      </div>
      <div className="overflow-auto bg-surface2/20" style={{ maxHeight: maxH - 22 }}>
        {lines.map((line, idx) => (
          <SqlLineRow key={idx} text={line} />
        ))}
      </div>
    </div>
  );
}

function SqlLineRow({ text }: { text: string }) {
  // 선행 공백(들여쓰기) 보존 + 키워드 하이라이트
  const indentMatch = text.match(/^( *)/);
  const indent = indentMatch ? indentMatch[1] : "";
  const body = text.slice(indent.length);
  const tokens = tokenizeSql(body);

  if (!body) return <div style={{ height: 12 }} />;

  return (
    <div className="px-2 py-0.5 whitespace-pre-wrap break-all leading-relaxed">
      <span style={{ whiteSpace: "pre" }}>{indent}</span>
      {tokens.map((t, i) => (
        <span key={i} style={t.isKeyword ? { color: "rgb(79 70 229)", fontWeight: 600 } : undefined}>
          {t.text}
        </span>
      ))}
    </div>
  );
}
