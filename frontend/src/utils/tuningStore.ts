/**
 * tuningStore — AI 튜닝 진행상태 + 결과를 컴포넌트 밖(모듈 레벨)에 보존.
 *
 * v3.26.0_hotfix_012 (2026-05-14) 본부장님 본질:
 *   문제 - QueryTuningPanel 의 진행상태가 컴포넌트 로컬 useState 라
 *          다른 화면 이동(unmount) 시 소멸 → 돌아오면 초기화
 *   본질 - 진행상태/결과/axios 호출을 모듈 레벨로 끌어올림
 *          → 화면 이동해도 store 는 살아있고 axios 도 계속 진행
 *          → 돌아오면 store 에서 복원
 *
 * v3.26.0_hotfix_012b (2026-05-14) - 무한 루프 결함 수정:
 *   getTuningState 가 빈 상태일 때 매번 새 객체를 반환해서
 *   useSyncExternalStore 가 "getSnapshot should be cached" 무한 루프 경고.
 *   → 단일 동결 객체(_EMPTY_STATE) 재사용으로 수정.
 *
 * 별도 라이브러리(zustand 등) 없이 모듈 변수 + 구독 패턴.
 * queryId 별로 독립 보관.
 */
import api from "../api/client";


export interface TuningRecord {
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


/** queryId 별 진행 상태 */
export interface TuningState {
  status: "idle" | "loading" | "running" | "done" | "error";
  tuning: TuningRecord | null;
  error: string | null;
  /** 'running' 시작 시각 (경과 시간 표시용) */
  startedAt: number | null;
}


// ============================================================
// 모듈 레벨 저장소 - 컴포넌트 unmount 와 무관하게 생존
// ============================================================
const _store: Map<number, TuningState> = new Map();
const _subscribers: Map<number, Set<() => void>> = new Map();


// v3.26.0_hotfix_012b - 무한 루프 결함 수정:
// useSyncExternalStore 의 getSnapshot 은 값이 안 바뀌면 "같은 참조"를
// 반환해야 한다. 매번 _emptyState() 로 새 객체를 만들면 React 가
// "값이 계속 바뀐다"고 오해 -> "getSnapshot should be cached" 무한 루프.
// -> 빈 상태는 단일 동결 객체를 재사용.
const _EMPTY_STATE: TuningState = Object.freeze({
  status: "idle" as const,
  tuning: null,
  error: null,
  startedAt: null,
});

function _get(queryId: number): TuningState {
  return _store.get(queryId) || _EMPTY_STATE;
}

function _set(queryId: number, next: TuningState) {
  _store.set(queryId, next);
  const subs = _subscribers.get(queryId);
  if (subs) subs.forEach((fn) => fn());
}


// ============================================================
// 구독 - 컴포넌트가 mount 시 구독, unmount 시 해제
// ============================================================
export function subscribeTuning(queryId: number, callback: () => void): () => void {
  if (!_subscribers.has(queryId)) {
    _subscribers.set(queryId, new Set());
  }
  _subscribers.get(queryId)!.add(callback);
  return () => {
    const subs = _subscribers.get(queryId);
    if (subs) subs.delete(callback);
  };
}

export function getTuningState(queryId: number): TuningState {
  return _get(queryId);
}


// ============================================================
// 액션 - 컴포넌트가 호출. axios 도 여기서 실행 → unmount 무관 완료
// ============================================================

/** 룰 결과 로드 (LLM 호출 없음). 이미 done 이면 재로드 안 함. */
export async function loadTuning(queryId: number, force = false): Promise<void> {
  const cur = _get(queryId);
  // 이미 결과 있거나 진행 중이면 재로드 안 함 (force 제외)
  if (!force && (cur.status === "done" || cur.status === "running")) {
    return;
  }
  _set(queryId, { ...cur, status: "loading", error: null });
  try {
    const { data } = await api.get(`/query-tuning/tune/${queryId}`);
    const t: TuningRecord = data.tuning;
    _set(queryId, {
      status: "done",
      tuning: t,
      error: null,
      startedAt: null,
    });
  } catch (e: any) {
    _set(queryId, {
      status: "error",
      tuning: cur.tuning,
      error: e?.response?.data?.detail || e?.message || "로드 실패",
      startedAt: null,
    });
  }
}

/** v3.26.10_hotfix_058 - 서버에 이미 진행중(다른 개발자/중복 클릭)일 때
 *  완료될 때까지 결과를 폴링해서 store 에 반영. */
async function _pollUntilDone(queryId: number, maxMs = 10 * 60 * 1000): Promise<void> {
  const begun = Date.now();
  while (Date.now() - begun < maxMs) {
    await new Promise((r) => setTimeout(r, 5000));
    try {
      const { data } = await api.get(`/query-tuning/tune/${queryId}`);
      const t: TuningRecord = data.tuning;
      if (t && (t.tuned_sql || t.llm_error)) {
        _set(queryId, {
          status: t.tuned_sql ? "done" : "error",
          tuning: t,
          error: t.llm_error,
          startedAt: null,
        });
        return;
      }
    } catch { /* 폴링 계속 */ }
  }
  // 시간 초과 — running 해제 (결과는 펼침 시 재로드)
  const cur = _get(queryId);
  _set(queryId, { ...cur, status: "idle", startedAt: null });
}


/** AI 튜닝 요청 (LLM 호출). 화면 이동해도 이 axios 는 계속 진행. */
export async function requestTuning(queryId: number): Promise<void> {
  const cur = _get(queryId);
  // 이미 진행 중이면 중복 호출 방지
  if (cur.status === "running") return;

  _set(queryId, {
    status: "running",
    tuning: cur.tuning,
    error: null,
    startedAt: Date.now(),
  });
  try {
    const { data } = await api.post(
      `/query-tuning/tune/${queryId}`,
      null,
      { timeout: 300000 },  // v3.26.0_hotfix_012 - 5분 (backend 180초 + 여유)
    );
    if (data.ok && data.in_progress) {
      // v3.26.10_hotfix_058 - 서버에 같은 쿼리 튜닝이 이미 진행중
      // (다른 개발자/중복 클릭). running 유지하고 완료까지 폴링.
      _pollUntilDone(queryId);
    } else if (data.ok) {
      _set(queryId, {
        status: "done",
        tuning: data.tuning,
        error: null,
        startedAt: null,
      });
    } else {
      _set(queryId, {
        status: "error",
        tuning: data.tuning || cur.tuning,
        error: data.error || "튜닝 실패",
        startedAt: null,
      });
    }
  } catch (e: any) {
    _set(queryId, {
      status: "error",
      tuning: cur.tuning,
      error: e?.response?.data?.detail || e?.message || "튜닝 요청 실패",
      startedAt: null,
    });
  }
}

/** 재요청 (캐시 삭제 후 다시). */
export async function resetAndRetry(queryId: number): Promise<void> {
  const cur = _get(queryId);
  if (cur.status === "running") return;

  _set(queryId, {
    status: "running",
    tuning: cur.tuning,
    error: null,
    startedAt: Date.now(),
  });
  try {
    await api.delete(`/query-tuning/tune/${queryId}`);
    const { data } = await api.post(
      `/query-tuning/tune/${queryId}`,
      null,
      { timeout: 300000 },  // v3.26.0_hotfix_012 - 5분
    );
    if (data.ok && data.in_progress) {
      _pollUntilDone(queryId);  // v3.26.10_hotfix_058
    } else if (data.ok) {
      _set(queryId, { status: "done", tuning: data.tuning, error: null, startedAt: null });
    } else {
      _set(queryId, {
        status: "error",
        tuning: data.tuning || cur.tuning,
        error: data.error || "재요청 실패",
        startedAt: null,
      });
    }
  } catch (e: any) {
    _set(queryId, {
      status: "error",
      tuning: cur.tuning,
      error: e?.response?.data?.detail || e?.message || "재요청 실패",
      startedAt: null,
    });
  }
}

/** 피드백 (accept/reject). */
export async function submitFeedback(
  queryId: number,
  action: "accept" | "reject",
): Promise<void> {
  const cur = _get(queryId);
  try {
    const { data } = await api.post(`/query-tuning/feedback/${queryId}`, { action });
    if (data.ok) {
      _set(queryId, { ...cur, tuning: data.tuning });
    }
  } catch (e: any) {
    alert("피드백 저장 실패: " + (e?.response?.data?.detail || e?.message));
  }
}
