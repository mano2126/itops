"""쿼리 튜닝 REST API.

v3.25.8 - 본부장님 요청:
  1. /bad-queries/{file_id}     - 룰 기반 BadQuery 목록 (LLM 호출 없음)
  2. /tune/{query_id}            - 단일 쿼리 LLM 튜닝 (캐시 hit 우선)
  3. /tune/{query_id} DELETE     - 튜닝 결과 삭제 (재요청용)
  4. /feedback/{query_id}        - accept/reject 피드백 (KB 자산)
  5. /providers                  - 사용 가능한 AI provider 목록
  6. /health                     - 현재 provider 헬스체크

v3.26.0_hotfix_022 (2026-05-14) - 개발자용 Query 튜너:
  7. /tune-direct      - SQL 직접 입력 즉석 튜닝 (DebugLogQuery 무관)
  8. /ai-profiles      - 등록된 AI 프로필 목록 (드롭다운용)
  9. /test-connection  - 지정 AI 연결 테스트
  AI override + 통계정보 반영 지원.

v3.25.8_hotfix_001 (2026-05-14):
  - UNIQUE constraint failed: query_tunings.query_id 본질 해결
  - 본부장님 인계 #1 본질: 같은 query_id 에 대해 동시 호출/중복 클릭/
    캐시 미스 시 INSERT 두 번 시도되어 충돌. race-safe 패턴 적용:
    INSERT 시도 → IntegrityError 잡으면 rollback 후 SELECT 로 기존 row 확보.
"""
import json as _json
import threading
from datetime import datetime
from typing import Optional, List

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session
from sqlalchemy.exc import IntegrityError  # hotfix_001

from core.database import get_db
from core.auth import get_current_user
from models import (
    DebugLogQuery, DebugLogFile, User, AdvisorUsageStat,
)
from models.query_tuning import QueryTuning
from services.query_rule_engine import (
    analyze_query, summarize_issues, get_rule_metadata, RULES,
)
from services.ai_provider import (
    get_provider, list_available_providers,
    build_provider_from_override, list_ai_profiles,  # v3.26.0_hotfix_022
)


router = APIRouter(prefix="/api/query-tuning", tags=["query-tuning"])


# ============================================================
# v3.26.10_hotfix_057 - AI 튜닝 진행 상태 추적
#   문제: POST /tune 이 동기(LLM 완료까지 블록)라 화면을 떠나면
#         진행 여부를 알 수 없음.
#   해결: 모듈 전역 dict 에 진행중 query_id 기록 (스레드 안전).
#         GET /in-progress 로 목록 조회 → 프론트가 레코드 줄에
#         "튜닝중" 상태바 표시 + 폴링.
#   주의: 단일 uvicorn 프로세스 전제 (ITOps 표준 실행 방식).
# ============================================================
_TUNING_LOCK = threading.Lock()
_TUNING_IN_PROGRESS: dict = {}  # query_id -> {file_id, started_at, user}


def _tuning_start(query_id: int, file_id, user_name: str) -> bool:
    """진행 등록. 이미 진행중이면 False (중복 요청 가드)."""
    with _TUNING_LOCK:
        if query_id in _TUNING_IN_PROGRESS:
            return False
        _TUNING_IN_PROGRESS[query_id] = {
            "query_id": query_id,
            "file_id": file_id,
            "started_at": datetime.utcnow().isoformat() + "Z",
            "user": user_name,
        }
        return True


def _tuning_done(query_id: int) -> None:
    with _TUNING_LOCK:
        _TUNING_IN_PROGRESS.pop(query_id, None)


@router.get("/in-progress")
def tuning_in_progress(
    file_id: Optional[int] = Query(None),
    current_user: User = Depends(get_current_user),
):
    """진행중 AI 튜닝 목록. file_id 주면 해당 파일 것만."""
    with _TUNING_LOCK:
        items = list(_TUNING_IN_PROGRESS.values())
    if file_id is not None:
        items = [x for x in items if x.get("file_id") == file_id]
    return {
        "ok": True,
        "query_ids": [x["query_id"] for x in items],
        "items": items,
    }


@router.get("/tuned-ids/{file_id}")
def tuned_query_ids(
    file_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """v3.26.10_hotfix_060 - 해당 파일에서 AI 튜닝 완료된 query_id 목록.

    쿼리 탭 레코드 줄 '튜닝완료' 뱃지용. tuned_sql 이 채워진 것만.
    """
    rows = (
        db.query(QueryTuning.query_id)
        .filter(
            QueryTuning.file_id == file_id,
            QueryTuning.tuned_sql.isnot(None),
        )
        .all()
    )
    return {"ok": True, "query_ids": [r[0] for r in rows]}


# ============================================================
# hotfix_001: race-safe QueryTuning row 확보
# ============================================================
def _get_or_create_tuning(
    db: Session,
    *,
    query_id: int,
    file_id: int,
    issues: list,
    severity: str,
    rule_summary: str,
) -> QueryTuning:
    """동시 호출/중복 클릭에도 안전한 QueryTuning 확보.

    1) SELECT 로 기존 row 확인 → 있으면 반환
    2) 없으면 INSERT 시도 → 성공하면 반환
    3) INSERT 가 IntegrityError (다른 호출이 이미 만듦) → rollback 후 SELECT
    """
    # 1) 기존 row 확인
    existing = db.query(QueryTuning).filter(
        QueryTuning.query_id == query_id
    ).first()
    if existing is not None:
        return existing

    # 2) INSERT 시도
    qt = QueryTuning(
        query_id=query_id,
        file_id=file_id,
        issues_detected=_json.dumps(issues),
        severity=severity,
        rule_summary=rule_summary,
    )
    db.add(qt)
    try:
        db.flush()  # 즉시 INSERT (commit 은 호출자가)
        return qt
    except IntegrityError:
        # 3) 다른 호출이 같은 query_id 를 먼저 INSERT 함
        db.rollback()
        # SELECT 로 재확보 (반드시 있음)
        existing = db.query(QueryTuning).filter(
            QueryTuning.query_id == query_id
        ).first()
        if existing is not None:
            return existing
        # 매우 드문 경우: rollback 후 다른 세션이 또 삭제 → 한 번 더 INSERT
        qt = QueryTuning(
            query_id=query_id,
            file_id=file_id,
            issues_detected=_json.dumps(issues),
            severity=severity,
            rule_summary=rule_summary,
        )
        db.add(qt)
        db.flush()
        return qt


# ============================================================
# 통계 헬퍼 (advisor와 공유 - AdvisorUsageStat)
# ============================================================
def _bump_usage(db: Session, *, llm_calls: int = 0, llm_ms: int = 0,
                llm_failures: int = 0) -> None:
    today = datetime.utcnow().strftime("%Y-%m-%d")
    row = db.query(AdvisorUsageStat).filter(AdvisorUsageStat.date_str == today).first()
    if not row:
        row = AdvisorUsageStat(date_str=today)
        db.add(row)
    row.llm_calls = (row.llm_calls or 0) + llm_calls
    row.llm_total_ms = (row.llm_total_ms or 0) + llm_ms
    row.llm_failures = (row.llm_failures or 0) + llm_failures


# ============================================================
# Request models
# ============================================================
class FeedbackBody(BaseModel):
    action: str = Field(..., description="accept / reject / pending")
    comment: Optional[str] = None


# ============================================================
# 1. BadQuery 목록 (룰 기반, LLM 호출 없음)
# ============================================================
@router.get("/bad-queries/{file_id}")
def list_bad_queries(
    file_id: int,
    severity: Optional[str] = Query(None, description="critical/warning/info 필터"),
    limit: int = Query(500, ge=1, le=5000),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """파일의 모든 쿼리에 룰 엔진을 적용해 BadQuery만 반환.

    이미 QueryTuning row가 있는 경우 캐시 사용. 없으면 룰만 즉시 적용 (DB 저장).
    LLM 호출은 안 함 - /tune 엔드포인트로 별도.
    """
    f = db.query(DebugLogFile).filter(DebugLogFile.id == file_id).first()
    if not f:
        raise HTTPException(404, "파일 없음")

    # 1. 기존 QueryTuning 캐시 로드
    existing = {
        qt.query_id: qt
        for qt in db.query(QueryTuning).filter(QueryTuning.file_id == file_id).all()
    }

    # 2. 파일의 모든 쿼리 (실행 시간 desc 우선)
    queries = (
        db.query(DebugLogQuery)
        .filter(DebugLogQuery.file_id == file_id)
        .order_by(DebugLogQuery.laptime_ms.desc().nullslast(), DebugLogQuery.seq)
        .limit(limit)
        .all()
    )

    results: list[dict] = []
    new_count = 0

    for q in queries:
        # 캐시 hit
        if q.id in existing:
            qt = existing[q.id]
            issues = []
            if qt.issues_detected:
                try:
                    issues = _json.loads(qt.issues_detected)
                except Exception:
                    issues = []
            if not issues:
                continue  # 룰 깨끗 → BadQuery 아님

            if severity and qt.severity != severity:
                continue

            results.append({
                "query_id": q.id,
                "seq": q.seq,
                "sql_text": q.sql_text,
                "sql_preview": q.sql_preview,
                "operation": q.operation,
                "primary_table": q.primary_table,
                "laptime_ms": q.laptime_ms,
                "timestamp": q.timestamp,
                "statement_id": q.statement_id,
                "issues": issues,
                "severity": qt.severity,
                "rule_summary": qt.rule_summary,
                "has_tuning": qt.tuned_sql is not None,
                "user_action": qt.user_action,
            })
            continue

        # 신규 - 룰 분석
        issues, sev = analyze_query(
            q.sql_text or q.sql_preview or "",
            laptime_ms=q.laptime_ms,
            operation=q.operation,
        )
        if not issues:
            continue  # BadQuery 아님 → 저장 안 함 (DB 용량 절약)

        summary = summarize_issues(issues)
        # hotfix_001: race-safe (다른 호출이 이미 같은 query_id 만들었을 수 있음)
        qt = _get_or_create_tuning(
            db,
            query_id=q.id,
            file_id=file_id,
            issues=issues,
            severity=sev,
            rule_summary=summary,
        )
        new_count += 1

        # qt 가 기존 row 면 캐시된 값 사용, 신규면 방금 만든 값
        # 정렬/표시는 어느 쪽이든 동일하게 처리
        try:
            issues_use = _json.loads(qt.issues_detected) if qt.issues_detected else issues
        except Exception:
            issues_use = issues
        sev_use = qt.severity or sev
        summary_use = qt.rule_summary or summary

        if severity and sev_use != severity:
            continue

        results.append({
            "query_id": q.id,
            "seq": q.seq,
            "sql_text": q.sql_text,
            "sql_preview": q.sql_preview,
            "operation": q.operation,
            "primary_table": q.primary_table,
            "laptime_ms": q.laptime_ms,
            "timestamp": q.timestamp,
            "statement_id": q.statement_id,
            "issues": issues_use,
            "severity": sev_use,
            "rule_summary": summary_use,
            "has_tuning": qt.tuned_sql is not None,
            "user_action": qt.user_action,
        })

    if new_count > 0:
        try:
            db.commit()
        except IntegrityError:
            # hotfix_001: 동시 호출 사이에 끼어든 다른 INSERT — 안전하게 rollback
            db.rollback()

    # 심각도 정렬: critical > warning > info
    sev_order = {"critical": 0, "warning": 1, "info": 2}
    results.sort(key=lambda r: (sev_order.get(r["severity"], 9), -(r["laptime_ms"] or 0)))

    return {
        "file_id": file_id,
        "total": len(results),
        "by_severity": _count_by_severity(results),
        "items": results,
        "rules": get_rule_metadata(),
    }


def _count_by_severity(items: List[dict]) -> dict:
    out = {"critical": 0, "warning": 0, "info": 0}
    for r in items:
        sev = r.get("severity")
        if sev in out:
            out[sev] += 1
    return out


# ============================================================
# 2. 단일 쿼리 LLM 튜닝 (캐시 hit 우선)
# ============================================================
@router.post("/tune/{query_id}")
def tune_query(
    query_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """단일 쿼리의 AI 튜닝 요청.

    이미 tuned_sql 캐시 있으면 그대로 반환 (강제 재호출은 DELETE 후 POST).
    """
    q = db.query(DebugLogQuery).filter(DebugLogQuery.id == query_id).first()
    if not q:
        raise HTTPException(404, "쿼리 없음")

    sql = q.sql_text or q.sql_preview or ""
    if not sql.strip():
        raise HTTPException(400, "SQL 본문이 비어있어 튜닝할 수 없습니다.")

    # QueryTuning row 확보 (없으면 룰 먼저)
    qt = db.query(QueryTuning).filter(QueryTuning.query_id == query_id).first()
    if not qt:
        issues, sev = analyze_query(sql, laptime_ms=q.laptime_ms, operation=q.operation)
        # hotfix_001: race-safe
        qt = _get_or_create_tuning(
            db,
            query_id=query_id,
            file_id=q.file_id,
            issues=issues,
            severity=sev,
            rule_summary=summarize_issues(issues),
        )

    # 캐시 hit
    if qt.tuned_sql:
        return {
            "ok": True,
            "cached": True,
            "tuning": qt.to_dict(),
        }

    # hotfix_057: 진행 등록 — 이미 진행중이면 LLM 재호출 없이 즉시 반환
    user_name = getattr(current_user, "name", None) or getattr(current_user, "username", "") or ""
    if not _tuning_start(query_id, q.file_id, user_name):
        return {
            "ok": True,
            "in_progress": True,
            "message": "이미 AI 튜닝이 진행중입니다.",
            "tuning": qt.to_dict(),
        }
    try:
        # 룰이 감지한 이슈 (있으면 LLM 프롬프트에 힌트로 전달)
        issues = []
        if qt.issues_detected:
            try:
                issues = _json.loads(qt.issues_detected)
            except Exception:
                issues = []

        issue_names_kr = [RULES[i]["name"] for i in issues if i in RULES]

        # Provider 선택
        provider = get_provider(db)
        context = {
            "primary_table": q.primary_table,
            "operation": q.operation,
            "laptime_ms": q.laptime_ms,
            "issues": issue_names_kr,
        }

        print(f"[query-tuning] tune query_id={query_id} provider={provider.provider_name}")
        result = provider.tune_query(sql, context)

        if not result.get("ok"):
            qt.llm_error = result.get("error", "")[:1000]
            qt.llm_provider = provider.provider_name
            qt.llm_duration_ms = result.get("duration_ms")
            _bump_usage(db, llm_failures=1)
            db.commit()
            return {
                "ok": False,
                "error": result.get("error"),
                "duration_ms": result.get("duration_ms"),
                "tuning": qt.to_dict(),
            }

        # 캐시 저장
        qt.tuned_sql = result.get("tuned_sql", "")
        qt.tuning_explanation = result.get("explanation", "")
        qt.llm_provider = provider.provider_name
        qt.llm_model = result.get("model", "")[:64]
        qt.llm_tuned_at = datetime.utcnow()
        qt.llm_duration_ms = result.get("duration_ms")
        qt.llm_error = None

        _bump_usage(db, llm_calls=1, llm_ms=result.get("duration_ms") or 0)
        db.commit()
        db.refresh(qt)

        return {
            "ok": True,
            "cached": False,
            "tuning": qt.to_dict(),
        }
    finally:
        _tuning_done(query_id)


# ============================================================
# 3. 튜닝 결과 삭제 (재요청용)
# ============================================================
@router.delete("/tune/{query_id}")
def reset_tuning(
    query_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """tuned_sql만 지움. issues_detected/severity는 남김 (룰 결과는 재사용)."""
    qt = db.query(QueryTuning).filter(QueryTuning.query_id == query_id).first()
    if not qt:
        return {"ok": True, "message": "삭제할 튜닝 결과가 없습니다."}

    qt.tuned_sql = None
    qt.tuning_explanation = None
    qt.llm_provider = None
    qt.llm_model = None
    qt.llm_tuned_at = None
    qt.llm_duration_ms = None
    qt.llm_error = None
    db.commit()
    return {"ok": True}


# ============================================================
# 4. 피드백 (KB 자산)
# ============================================================
@router.post("/feedback/{query_id}")
def submit_feedback(
    query_id: int,
    body: FeedbackBody,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    if body.action not in ("accept", "reject", "pending"):
        raise HTTPException(400, "action은 accept/reject/pending 중 하나")

    qt = db.query(QueryTuning).filter(QueryTuning.query_id == query_id).first()
    if not qt:
        raise HTTPException(404, "튜닝 결과가 없습니다. 먼저 튜닝 요청을 해주세요.")

    qt.user_action = body.action
    qt.user_comment = body.comment
    qt.user_acted_at = datetime.utcnow()
    qt.user_id = current_user.user_id
    db.commit()

    return {"ok": True, "tuning": qt.to_dict()}


# ============================================================
# 5. 단일 쿼리 튜닝 결과 조회 (캐시 hit 시 LLM 호출 없이)
# ============================================================
@router.get("/tune/{query_id}")
def get_tuning(
    query_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """프론트엔드 - 펼침 시 자동 호출. 룰 결과만 있으면 그것만 표시."""
    q = db.query(DebugLogQuery).filter(DebugLogQuery.id == query_id).first()
    if not q:
        raise HTTPException(404, "쿼리 없음")

    qt = db.query(QueryTuning).filter(QueryTuning.query_id == query_id).first()
    if not qt:
        # 즉시 룰 분석 후 저장 — hotfix_001: race-safe
        sql = q.sql_text or q.sql_preview or ""
        issues, sev = analyze_query(sql, laptime_ms=q.laptime_ms, operation=q.operation)
        qt = _get_or_create_tuning(
            db,
            query_id=query_id,
            file_id=q.file_id,
            issues=issues,
            severity=sev,
            rule_summary=summarize_issues(issues),
        )
        try:
            db.commit()
        except IntegrityError:
            db.rollback()
            qt = db.query(QueryTuning).filter(QueryTuning.query_id == query_id).first()
        if qt:
            db.refresh(qt)

    return {"ok": True, "tuning": qt.to_dict()}


# ============================================================
# 6. Provider 정보 & 헬스체크
# ============================================================
@router.get("/providers")
def get_providers(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """사용 가능한 AI provider 목록 + 현재 설정."""
    from models import SystemSetting

    def _get(key: str, default: str = "") -> str:
        row = db.query(SystemSetting).filter(SystemSetting.key == key).first()
        return row.value if row else default

    return {
        "providers": list_available_providers(),
        "current": {
            "provider": _get("ai.provider", "mock"),
            "ollama_url": _get("ollama.url", "http://localhost:11434"),
            "ollama_model": _get("ollama.model", "qwen2.5-coder:7b"),
            "claude_model": _get("claude.model", "claude-sonnet-4-20250514"),
            "claude_api_key_set": bool(_get("claude.api_key", "")),
        },
    }


@router.get("/health")
def health_check(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """현재 provider 연결 테스트."""
    provider = get_provider(db)
    h = provider.health_check()
    return h


# ============================================================
# 7. Query 튜너 (v3.26.0_hotfix_022) - 개발자용 독립 SQL 튜닝 도구
#    - SQL 직접 입력 튜닝 (DebugLogQuery 안 거침)
#    - AI override (등록 외 다른 위치/다른 모델 선택)
#    - 통계정보 반영
# ============================================================
class AiOverride(BaseModel):
    provider: str = "ollama"
    url: Optional[str] = None
    model: Optional[str] = None
    timeout_sec: Optional[int] = None
    api_key: Optional[str] = None


class TuneDirectRequest(BaseModel):
    sql: str = Field(..., description="튜닝할 SQL 원문")
    statistics: Optional[str] = Field(None, description="통계정보 텍스트 (선택)")
    ai_override: Optional[AiOverride] = Field(None, description="AI 직접 지정 (선택)")


@router.get("/ai-profiles")
def get_ai_profiles(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Query 튜너 상단 드롭다운용 - 등록된 AI 프로필 목록."""
    return {"profiles": list_ai_profiles(db)}


@router.post("/test-connection")
def test_connection(
    override: AiOverride,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Query 튜너에서 지정한 AI 의 연결 테스트.

    override 가 비어있으면(provider만) 등록 AI 로 테스트.
    """
    if override.url or override.api_key:
        provider = build_provider_from_override(override.dict())
    else:
        provider = get_provider(db)
    return provider.health_check()


@router.post("/tune-direct")
def tune_direct(
    body: TuneDirectRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """SQL 을 직접 입력받아 즉석 튜닝. 개발자 Query 튜너 전용.

    - DebugLogQuery(file_id) 를 거치지 않음 - sql 본문 직접.
    - ai_override 가 있으면 그 AI 로, 없으면 등록 AI(get_provider).
    - statistics 가 있으면 프롬프트 context 에 포함 → 더 정확한 튜닝.
    """
    sql = (body.sql or "").strip()
    if not sql:
        raise HTTPException(400, "SQL 본문이 비어있어 튜닝할 수 없습니다.")

    # 룰 분석 - 감지된 이슈를 LLM 힌트로 전달
    try:
        issues, _sev = analyze_query(sql)
        issue_names = [RULES[i]["name"] for i in issues if i in RULES]
    except Exception:
        issue_names = []

    # provider 선택 - override 우선
    if body.ai_override and (body.ai_override.url or body.ai_override.api_key):
        provider = build_provider_from_override(body.ai_override.dict())
        used_ai = "override"
    else:
        provider = get_provider(db)
        used_ai = "registered"

    context = {
        "issues": issue_names,
        "statistics": body.statistics or "",
    }

    print(f"[query-tuner] tune-direct provider={provider.provider_name} ai={used_ai} sql_len={len(sql)}")
    result = provider.tune_query(sql, context)

    # AI 사용 통계 누적 (KB 자산 - 본부장님 인계)
    if result.get("ok"):
        _bump_usage(db, llm_calls=1, llm_ms=result.get("duration_ms") or 0)
    else:
        _bump_usage(db, llm_failures=1)
    db.commit()

    if not result.get("ok"):
        return {
            "ok": False,
            "error": result.get("error"),
            "raw_response": result.get("raw_response"),
            "duration_ms": result.get("duration_ms"),
            "provider": provider.provider_name,
        }

    return {
        "ok": True,
        "tuned_sql": result.get("tuned_sql", ""),
        "explanation": result.get("explanation", ""),
        "detected_issues": issue_names,
        "model": result.get("model"),
        "duration_ms": result.get("duration_ms"),
        "parse_mode": result.get("parse_mode"),
        "verdict": result.get("verdict"),
        "provider": provider.provider_name,
    }

