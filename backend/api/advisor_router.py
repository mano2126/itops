"""AI 분석 API.

룰 기반 1차 분석 + Ollama LLM 자세히 보기 + 사용자 피드백.
"""
import json as _json
from datetime import datetime
from typing import Optional, List
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from core.database import get_db
from core.auth import get_current_user
from core.ollama_client import OllamaClient
from models import (
    AdvisorFinding, AdvisorFeedback, AdvisorUsageStat,
    DebugLogFile, User,
)
from services.advisor_engine import analyze_file, calc_health_score, load_rules


router = APIRouter(prefix="/api/advisor", tags=["advisor"])


# ============================================================
# Request models
# ============================================================
class FeedbackBody(BaseModel):
    action: str = Field(..., description="confirm / ignore / wrong")
    comment: Optional[str] = None


# ============================================================
# 통계 헬퍼
# ============================================================
def _bump_usage(db: Session, *, rule_calls: int = 0, llm_calls: int = 0,
                llm_ms: int = 0, llm_failures: int = 0):
    """오늘 통계 +N."""
    today = datetime.utcnow().strftime("%Y-%m-%d")
    row = db.query(AdvisorUsageStat).filter(AdvisorUsageStat.date_str == today).first()
    if not row:
        row = AdvisorUsageStat(date_str=today)
        db.add(row)
    row.rule_calls = (row.rule_calls or 0) + rule_calls
    row.llm_calls = (row.llm_calls or 0) + llm_calls
    row.llm_total_ms = (row.llm_total_ms or 0) + llm_ms
    row.llm_failures = (row.llm_failures or 0) + llm_failures
    # commit은 호출자가 (라우트 끝에서 한 번에)


# ============================================================
# 룰 기반 분석
# ============================================================
@router.post("/analyze/{file_id}")
def analyze(
    file_id: int,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """룰 기반 분석 실행 - findings DB 저장 후 반환.
    
    이미 분석한 적 있으면 기존 findings + 신규 추가 (전체 재분석은 하지 않음).
    완전 재분석은 ?force=true 파라미터로.
    
    v3.25.2 - data_integrity 룰 fix 자동 마이그레이션:
      이전 버전(v3.25.0)에서 생성된 data_integrity findings는 룰 버그(공백/None 비교)로
      오탐 가능성 큼. 한 번만 자동 삭제하고 재계산.
    """
    file_obj = db.query(DebugLogFile).filter(DebugLogFile.id == file_id).first()
    if not file_obj:
        raise HTTPException(404, "파일 없음")
    
    if not file_obj.phase3_cache:
        return {
            "file_id": file_id,
            "findings": [],
            "health_score": 100,
            "summary": {"critical": 0, "warning": 0, "info": 0, "total": 0},
            "error": "Phase-III 분석을 먼저 실행해주세요.",
        }
    
    # v3.25.2 - data_integrity 자동 재계산 마이그레이션 (file별 한 번만)
    # SystemSetting에 'advisor.migrate_v3_25_2' 키로 처리된 file_id 기록
    from models import SystemSetting, AdvisorFeedback
    MIGRATION_KEY = "advisor.migrate_v3_25_2.processed_files"
    migrated_setting = db.query(SystemSetting).filter(
        SystemSetting.key == MIGRATION_KEY
    ).first()
    processed_files = set()
    if migrated_setting and migrated_setting.value:
        try:
            processed_files = set(migrated_setting.value.split(","))
        except Exception:
            processed_files = set()
    
    if str(file_id) not in processed_files:
        # 이 파일의 기존 data_integrity findings 삭제 (피드백도 cascade)
        old_di = db.query(AdvisorFinding).filter(
            AdvisorFinding.file_id == file_id,
            AdvisorFinding.rule_id == "data_integrity",
        ).all()
        if old_di:
            old_ids = [f.id for f in old_di]
            db.query(AdvisorFeedback).filter(
                AdvisorFeedback.finding_id.in_(old_ids)
            ).delete(synchronize_session=False)
            db.query(AdvisorFinding).filter(
                AdvisorFinding.id.in_(old_ids)
            ).delete(synchronize_session=False)
            print(f"[advisor:v3.25.2] file={file_id} 기존 data_integrity {len(old_di)}건 삭제 (룰 fix 후 재계산)")
        # 처리 완료 마킹
        processed_files.add(str(file_id))
        if migrated_setting:
            migrated_setting.value = ",".join(processed_files)
        else:
            db.add(SystemSetting(
                key=MIGRATION_KEY,
                value=",".join(processed_files),
                description="v3.25.2 data_integrity 룰 fix 후 재계산 처리된 file_id 목록",
            ))
        db.commit()
    
    # v3.25.4 - n_plus_one 룰 fix (채번 제외 + sql_signature) 자동 재계산
    # Phase-III router 변경으로 phase3_cache의 n_plus_1 결과가 옛 로직임.
    # 옛 N+1 finding만 삭제. 사용자가 [Phase-III 다시 클릭] 또는 [재분석] 시 새 로직으로 계산.
    MIGRATION_KEY_V354 = "advisor.migrate_v3_25_4.processed_files"
    migrated_v354 = db.query(SystemSetting).filter(
        SystemSetting.key == MIGRATION_KEY_V354
    ).first()
    processed_v354 = set()
    if migrated_v354 and migrated_v354.value:
        try:
            processed_v354 = set(migrated_v354.value.split(","))
        except Exception:
            processed_v354 = set()
    
    if str(file_id) not in processed_v354:
        # 이 파일의 옛 n_plus_one findings 삭제 (피드백도 cascade)
        old_n1 = db.query(AdvisorFinding).filter(
            AdvisorFinding.file_id == file_id,
            AdvisorFinding.rule_id == "n_plus_one",
        ).all()
        if old_n1:
            old_n1_ids = [f.id for f in old_n1]
            db.query(AdvisorFeedback).filter(
                AdvisorFeedback.finding_id.in_(old_n1_ids)
            ).delete(synchronize_session=False)
            db.query(AdvisorFinding).filter(
                AdvisorFinding.id.in_(old_n1_ids)
            ).delete(synchronize_session=False)
            print(f"[advisor:v3.25.4] file={file_id} 기존 n_plus_one {len(old_n1)}건 삭제 "
                  f"(채번 오탐 제거 - Phase-III 다시 분석 시 새 로직 적용)")
        
        # 마킹
        processed_v354.add(str(file_id))
        if migrated_v354:
            migrated_v354.value = ",".join(processed_v354)
        else:
            db.add(SystemSetting(
                key=MIGRATION_KEY_V354,
                value=",".join(processed_v354),
                description="v3.25.4 n_plus_one 룰 fix 후 옛 finding 정리된 file_id 목록",
            ))
        db.commit()
    
    # v3.25.7 - data_integrity 룰 'skip_one_side_empty' 옵션 적용
    # 옛 finding 중 한쪽이 빈 값으로 만들어진 것들 정리 (개발자 피드백: 거의 정상 케이스)
    MIGRATION_KEY_V357 = "advisor.migrate_v3_25_7.processed_files"
    migrated_v357 = db.query(SystemSetting).filter(
        SystemSetting.key == MIGRATION_KEY_V357
    ).first()
    processed_v357 = set()
    if migrated_v357 and migrated_v357.value:
        try:
            processed_v357 = set(migrated_v357.value.split(","))
        except Exception:
            processed_v357 = set()
    
    if str(file_id) not in processed_v357:
        # 이 파일의 data_integrity findings 중 한쪽 빈 값으로 만들어진 것 정리
        # evidence의 in_value / out_value 기준 - 한쪽이 ""이거나 None이면 옛 룰의 산물
        di_findings = db.query(AdvisorFinding).filter(
            AdvisorFinding.file_id == file_id,
            AdvisorFinding.rule_id == "data_integrity",
        ).all()
        
        deleted_one_side = []
        for fd in di_findings:
            try:
                ev = _json.loads(fd.evidence) if fd.evidence else {}
            except Exception:
                continue
            in_v = ev.get("in_value")
            out_v = ev.get("out_value")
            # str() 처리됨 - 빈 문자열 또는 "None" 체크
            in_empty = in_v is None or (isinstance(in_v, str) and in_v.strip() in ("", "None"))
            out_empty = out_v is None or (isinstance(out_v, str) and out_v.strip() in ("", "None"))
            if in_empty != out_empty:
                # 한쪽만 비어있음 → v3.25.7에서는 finding 안 만들어야 함
                deleted_one_side.append(fd.id)
        
        if deleted_one_side:
            db.query(AdvisorFeedback).filter(
                AdvisorFeedback.finding_id.in_(deleted_one_side)
            ).delete(synchronize_session=False)
            db.query(AdvisorFinding).filter(
                AdvisorFinding.id.in_(deleted_one_side)
            ).delete(synchronize_session=False)
            print(f"[advisor:v3.25.7] file={file_id} 한쪽 빈 값 data_integrity finding "
                  f"{len(deleted_one_side)}건 정리 (정상 케이스로 재분류)")
        
        # 마킹
        processed_v357.add(str(file_id))
        if migrated_v357:
            migrated_v357.value = ",".join(processed_v357)
        else:
            db.add(SystemSetting(
                key=MIGRATION_KEY_V357,
                value=",".join(processed_v357),
                description="v3.25.7 data_integrity skip_one_side_empty 옵션 적용 후 정리된 file_id 목록",
            ))
        db.commit()
    
    # 기존 findings 있으면 그대로 반환 (캐시)
    existing = db.query(AdvisorFinding).filter(
        AdvisorFinding.file_id == file_id
    ).order_by(AdvisorFinding.severity, AdvisorFinding.id).all()
    
    if not existing:
        # 신규 분석 (또는 마이그레이션 후 빈 상태)
        print(f"[advisor] file={file_id} 룰 분석 시작")
        new_findings = analyze_file(file_id, db)
        for fd in new_findings:
            db.add(fd)
        _bump_usage(db, rule_calls=1)
        db.commit()
        existing = db.query(AdvisorFinding).filter(
            AdvisorFinding.file_id == file_id
        ).order_by(AdvisorFinding.severity, AdvisorFinding.id).all()
        print(f"[advisor] file={file_id} 신규 findings={len(existing)}")
    elif str(file_id) not in processed_files:
        # 가능성: 이 분기는 위 마이그레이션에서 잡혔어야 함. 안전망.
        pass
    else:
        # 마이그레이션 됐는데 data_integrity finding이 없거나, 다른 룰만 있음.
        # 만약 data_integrity가 0건이면 새 룰로 다시 시도 (다른 룰 보존)
        has_di = any(f.rule_id == "data_integrity" for f in existing)
        # v3.25.3 - exception_raised 룰 신규 추가
        has_ex = any(f.rule_id == "exception_raised" for f in existing)
        
        if not has_di or not has_ex:
            missing = []
            if not has_di: missing.append("data_integrity")
            if not has_ex: missing.append("exception_raised")
            print(f"[advisor:incremental] file={file_id} 누락 룰 추가 분석: {missing}")
            new_findings = analyze_file(file_id, db)
            added = 0
            for fd in new_findings:
                if fd.rule_id in missing:
                    db.add(fd)
                    added += 1
            if added:
                db.commit()
                print(f"[advisor:incremental] file={file_id} 신규 finding {added}건 추가")
            existing = db.query(AdvisorFinding).filter(
                AdvisorFinding.file_id == file_id
            ).order_by(AdvisorFinding.severity, AdvisorFinding.id).all()
    
    # 사용자 피드백 동시 로드 (finding_id → action 매핑)
    feedback_rows = db.query(AdvisorFeedback).filter(
        AdvisorFeedback.finding_id.in_([f.id for f in existing])
    ).all() if existing else []
    feedback_map = {fb.finding_id: fb.to_dict() for fb in feedback_rows}
    
    # 응답 조립
    findings_dict = []
    counts = {"critical": 0, "warning": 0, "info": 0}
    for f in existing:
        fd = f.to_dict()
        fd["feedback"] = feedback_map.get(f.id)
        findings_dict.append(fd)
        sev = f.severity or "info"
        counts[sev] = counts.get(sev, 0) + 1
    
    health = calc_health_score(findings_dict)
    
    return {
        "file_id": file_id,
        "filename": file_obj.filename,
        "findings": findings_dict,
        "health_score": health,
        "summary": {
            "total": len(findings_dict),
            "critical": counts["critical"],
            "warning": counts["warning"],
            "info": counts["info"],
        },
    }


@router.delete("/analyze/{file_id}")
def reset_analysis(
    file_id: int,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """파일의 모든 findings + feedback 삭제 (재분석용)."""
    findings = db.query(AdvisorFinding).filter(AdvisorFinding.file_id == file_id).all()
    finding_ids = [f.id for f in findings]
    
    n_feedback = 0
    if finding_ids:
        n_feedback = db.query(AdvisorFeedback).filter(
            AdvisorFeedback.finding_id.in_(finding_ids)
        ).delete(synchronize_session=False)
    
    n_findings = db.query(AdvisorFinding).filter(
        AdvisorFinding.file_id == file_id
    ).delete(synchronize_session=False)
    
    db.commit()
    return {
        "ok": True,
        "deleted_findings": n_findings,
        "deleted_feedback": n_feedback,
    }


@router.get("/findings/{file_id}")
def get_findings(
    file_id: int,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """파일의 findings 조회 (재분석 안 함)."""
    findings = db.query(AdvisorFinding).filter(
        AdvisorFinding.file_id == file_id
    ).order_by(AdvisorFinding.severity, AdvisorFinding.id).all()
    
    feedback_rows = db.query(AdvisorFeedback).filter(
        AdvisorFeedback.finding_id.in_([f.id for f in findings])
    ).all() if findings else []
    feedback_map = {fb.finding_id: fb.to_dict() for fb in feedback_rows}
    
    findings_dict = []
    counts = {"critical": 0, "warning": 0, "info": 0}
    for f in findings:
        fd = f.to_dict()
        fd["feedback"] = feedback_map.get(f.id)
        findings_dict.append(fd)
        sev = f.severity or "info"
        counts[sev] = counts.get(sev, 0) + 1
    
    return {
        "file_id": file_id,
        "findings": findings_dict,
        "health_score": calc_health_score(findings_dict),
        "summary": {
            "total": len(findings_dict),
            "critical": counts["critical"],
            "warning": counts["warning"],
            "info": counts["info"],
        },
    }


# ============================================================
# LLM 자세히 보기 (Ollama 호출)
# ============================================================
SYSTEM_PROMPT = """너는 한국 캐피탈사 IT 시스템의 비즈니스 거래 로그 분석을 돕는 전문 AI 어드바이저다.
디버그 로그에서 발견된 문제 패턴(finding)을 보고 자바/SQL 개발자가 바로 이해하고 수정할 수 있는 친절하고 구체적인 설명과 권고를 한국어로 제공한다.

응답 형식:
1. 무엇이 문제인가 (2~3문장, 비즈니스 영향 포함)
2. 왜 발생했는가 (가능한 원인 2~3가지)
3. 어떻게 해결하는가 (구체적 코드 예시 포함, 가능하면 Java/Spring/MyBatis 기준)
4. 우선순위 (지금 고쳐야 vs 다음 스프린트 OK)

답변은 마크다운 사용. 짧게 핵심만. 불필요한 인사말이나 사족 없이."""


@router.post("/explain/{finding_id}")
def explain(
    finding_id: int,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """LLM(Ollama)에 자세한 설명 요청. 결과를 finding에 캐시.
    
    이미 LLM 설명 있으면 캐시 반환 (강제 재호출 X).
    """
    finding = db.query(AdvisorFinding).filter(AdvisorFinding.id == finding_id).first()
    if not finding:
        raise HTTPException(404, "finding 없음")
    
    # 캐시 hit
    if finding.llm_explanation:
        return {
            "ok": True,
            "cached": True,
            "explanation": finding.llm_explanation,
            "model": finding.llm_model,
            "explained_at": finding.llm_explained_at.isoformat() if finding.llm_explained_at else None,
            "duration_ms": finding.llm_duration_ms,
        }
    
    # Ollama 클라이언트
    client = OllamaClient.from_settings(db)
    if not client:
        raise HTTPException(503, "Ollama가 비활성화되었거나 설정되지 않았습니다. [시스템 설정] → AI 관리에서 확인하세요.")
    
    # 프롬프트 조립
    user_msg = (
        f"# Finding\n\n"
        f"- 카테고리: {finding.category}\n"
        f"- 심각도: {finding.severity}\n"
        f"- 제목: {finding.title}\n\n"
        f"## 설명\n{finding.description}\n\n"
        f"## 룰의 권고\n{finding.recommendation}\n\n"
        f"## 증거 (JSON)\n```json\n{finding.evidence_json}\n```\n\n"
        f"위 finding에 대해 캐피탈사 자바/Spring/MyBatis 환경 가정으로 "
        f"개발자가 바로 수정할 수 있게 자세하고 친절하게 설명해주세요. "
        f"가능하면 Before/After 코드 예시 포함."
    )
    
    print(f"[advisor:explain] finding={finding_id} model={client.model} url={client.url}")
    result = client.chat(SYSTEM_PROMPT, user_msg, temperature=0.3)
    
    if not result.get("ok"):
        _bump_usage(db, llm_failures=1)
        db.commit()
        return {
            "ok": False,
            "error": result.get("error"),
            "duration_ms": result.get("response_ms"),
        }
    
    # 캐시 저장
    finding.llm_explanation = result["content"]
    finding.llm_model = result.get("model")
    finding.llm_explained_at = datetime.utcnow()
    finding.llm_duration_ms = result.get("response_ms")
    
    _bump_usage(db, llm_calls=1, llm_ms=result.get("response_ms") or 0)
    db.commit()
    
    return {
        "ok": True,
        "cached": False,
        "explanation": result["content"],
        "model": result.get("model"),
        "duration_ms": result.get("response_ms"),
    }


# ============================================================
# 사용자 피드백
# ============================================================
@router.post("/feedback/{finding_id}")
def submit_feedback(
    finding_id: int,
    body: FeedbackBody,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """피드백: confirm / ignore / wrong."""
    if body.action not in ("confirm", "ignore", "wrong"):
        raise HTTPException(400, "action은 confirm/ignore/wrong 중 하나")
    
    finding = db.query(AdvisorFinding).filter(AdvisorFinding.id == finding_id).first()
    if not finding:
        raise HTTPException(404, "finding 없음")
    
    # 같은 사용자의 기존 피드백 있으면 업데이트
    existing = db.query(AdvisorFeedback).filter(
        AdvisorFeedback.finding_id == finding_id,
        AdvisorFeedback.user_id == current_user.user_id,
    ).first()
    
    if existing:
        existing.action = body.action
        existing.comment = body.comment
        existing.created_at = datetime.utcnow()
        feedback = existing
    else:
        feedback = AdvisorFeedback(
            finding_id=finding_id,
            user_id=current_user.user_id,
            action=body.action,
            comment=body.comment,
        )
        db.add(feedback)
    
    db.commit()
    db.refresh(feedback)
    return feedback.to_dict()


# ============================================================
# 룰 목록 조회
# ============================================================
@router.get("/rules")
def list_active_rules(
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """현재 활성화된 룰 목록."""
    rules = load_rules()
    return [
        {
            "id": r.get("id"),
            "version": r.get("version"),
            "category": r.get("category"),
            "severity": r.get("severity"),
            "enabled": r.get("enabled", True),
            "trigger_type": r.get("trigger", {}).get("type"),
        }
        for r in rules
    ]
