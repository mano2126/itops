"""시스템 설정 API - admin만.

Ollama URL/모델 등 시스템 단위 설정 + AI 사용 통계.
"""
from typing import Optional, List
from datetime import datetime, timedelta
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session
from sqlalchemy import desc

from core.database import get_db
from core.auth import require_roles, ROLE_ADMIN
from core.audit import write_audit, ACT_UPDATE
from core.ollama_client import OllamaClient
from models import SystemSetting, AdvisorUsageStat, DEFAULT_SETTINGS


router = APIRouter(prefix="/api/system-settings", tags=["system-settings"])


class SettingUpdateBody(BaseModel):
    value: str = Field(..., description="설정 값 (문자열로 저장)")


class OllamaTestBody(BaseModel):
    url: Optional[str] = Field(None, description="테스트할 URL (없으면 저장된 값 사용)")
    model: Optional[str] = Field(None, description="테스트할 모델 (없으면 저장된 값 사용)")
    timeout_sec: Optional[int] = Field(None)


def _ensure_defaults(db: Session):
    """초기값이 없으면 insert."""
    existing_keys = {s.key for s in db.query(SystemSetting).all()}
    added = 0
    for d in DEFAULT_SETTINGS:
        if d["key"] not in existing_keys:
            db.add(SystemSetting(
                key=d["key"],
                value=d["value"],
                description=d["description"],
            ))
            added += 1
    if added:
        db.commit()
    return added


@router.get("")
def list_settings(
    db: Session = Depends(get_db),
    current_user=Depends(require_roles(ROLE_ADMIN)),
):
    """모든 설정 조회 (admin only)."""
    _ensure_defaults(db)
    settings = db.query(SystemSetting).order_by(SystemSetting.key).all()
    return [s.to_dict() for s in settings]


@router.get("/{key}")
def get_setting(
    key: str,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles(ROLE_ADMIN)),
):
    """특정 설정 조회."""
    s = db.query(SystemSetting).filter(SystemSetting.key == key).first()
    if not s:
        raise HTTPException(404, f"설정 키 없음: {key}")
    return s.to_dict()


@router.put("/{key}")
def update_setting(
    key: str,
    body: SettingUpdateBody,
    request: Request,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles(ROLE_ADMIN)),
):
    """설정 업데이트 (admin only)."""
    # 알려진 키만 허용 (SQL injection / 임의 키 추가 방지)
    known_keys = {d["key"] for d in DEFAULT_SETTINGS}
    if key not in known_keys:
        raise HTTPException(400, f"알 수 없는 설정 키: {key}")
    
    s = db.query(SystemSetting).filter(SystemSetting.key == key).first()
    old_value = s.value if s else None
    
    if not s:
        # 처음 저장
        default = next((d for d in DEFAULT_SETTINGS if d["key"] == key), None)
        s = SystemSetting(
            key=key,
            value=body.value,
            description=default["description"] if default else None,
        )
        db.add(s)
    else:
        s.value = body.value
    
    s.updated_by = current_user.user_id
    s.updated_at = datetime.utcnow()
    
    write_audit(
        db, user_id=current_user.user_id, action=ACT_UPDATE,
        target_type="system_setting", target_id=key,
        detail={"before": old_value, "after": body.value},
        ip_address=request.client.host if request.client else None,
    )
    db.commit()
    db.refresh(s)
    return s.to_dict()


@router.post("/ollama/test")
def test_ollama(
    body: OllamaTestBody,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles(ROLE_ADMIN)),
):
    """Ollama 연결 테스트.
    
    body에 url/model 있으면 그걸 테스트, 없으면 저장된 값 사용.
    응답: {ok, url, models, model_available, response_ms, ...}
    """
    # 우선순위: body > DB
    url = body.url
    model = body.model
    timeout = body.timeout_sec
    
    if not url or not model or not timeout:
        # DB에서 보충
        for s in db.query(SystemSetting).all():
            if s.key == "ollama.url" and not url:
                url = s.value
            elif s.key == "ollama.model" and not model:
                model = s.value
            elif s.key == "ollama.timeout_sec" and not timeout:
                try:
                    timeout = int(s.value)
                except (TypeError, ValueError):
                    timeout = 30
    
    if not url:
        raise HTTPException(400, "Ollama URL이 설정되지 않았습니다")
    if not model:
        model = "gemma2:9b"
    if not timeout:
        timeout = 30
    
    print(f"[system-settings] Ollama test: url={url} model={model} timeout={timeout}")
    
    client = OllamaClient(url=url, model=model, timeout_sec=timeout)
    result = client.health_check()
    
    print(f"[system-settings] Ollama test result: ok={result.get('ok')} "
          f"models={result.get('model_count')} ms={result.get('response_ms')}")
    return result


@router.get("/ai/stats")
def ai_stats(
    days: int = 7,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles(ROLE_ADMIN)),
):
    """AI 사용 통계 (최근 N일)."""
    cutoff = (datetime.utcnow() - timedelta(days=days)).strftime("%Y-%m-%d")
    rows = db.query(AdvisorUsageStat).filter(
        AdvisorUsageStat.date_str >= cutoff
    ).order_by(desc(AdvisorUsageStat.date_str)).all()
    
    daily = [r.to_dict() for r in rows]
    
    # 누적
    total_rule_calls = sum(r.rule_calls for r in rows)
    total_llm_calls = sum(r.llm_calls for r in rows)
    total_llm_ms = sum(r.llm_total_ms for r in rows)
    total_failures = sum(r.llm_failures for r in rows)
    avg_ms = (total_llm_ms / total_llm_calls) if total_llm_calls > 0 else 0
    
    return {
        "days": days,
        "daily": daily,
        "summary": {
            "rule_calls": total_rule_calls,
            "llm_calls": total_llm_calls,
            "llm_avg_ms": round(avg_ms, 1),
            "llm_failures": total_failures,
        },
    }
