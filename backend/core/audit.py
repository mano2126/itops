"""
감사 로그(Audit Log).
모든 변경 행위(CREATE/UPDATE/DELETE/LOGIN/EXPORT 등)를 자동 기록.
금융사 IT 본부 표준상 필수 기능.
"""
from datetime import datetime
from typing import Optional, Any
from sqlalchemy.orm import Session
import json


# 액션 상수
ACT_LOGIN = "LOGIN"
ACT_LOGOUT = "LOGOUT"
ACT_LOGIN_FAILED = "LOGIN_FAILED"
ACT_CREATE = "CREATE"
ACT_UPDATE = "UPDATE"
ACT_DELETE = "DELETE"
ACT_VIEW = "VIEW"
ACT_EXPORT = "EXPORT"
ACT_IMPORT = "IMPORT"
ACT_SCAN = "SCAN"


def write_audit(
    db: Session,
    user_id: Optional[str],
    action: str,
    target_type: str,
    target_id: Optional[str] = None,
    detail: Optional[Any] = None,
    ip_address: Optional[str] = None,
    success: bool = True,
):
    """감사로그 1건 기록.

    Args:
        db: DB 세션
        user_id: 행위자 ID (로그인 실패 시 시도된 ID)
        action: 동작 (LOGIN, CREATE, UPDATE, ...)
        target_type: 대상 종류 ("asset.physical", "user", "circuit" 등)
        target_id: 대상 식별자 (관리번호 등)
        detail: 추가정보 (dict 또는 str). dict는 JSON으로 저장
        ip_address: 클라이언트 IP
        success: 성공 여부
    """
    from models.audit_log import AuditLog  # 순환참조 방지

    detail_str = None
    if detail is not None:
        if isinstance(detail, (dict, list)):
            detail_str = json.dumps(detail, ensure_ascii=False, default=str)[:4000]
        else:
            detail_str = str(detail)[:4000]

    log = AuditLog(
        user_id=user_id,
        action=action,
        target_type=target_type,
        target_id=str(target_id) if target_id else None,
        detail=detail_str,
        ip_address=ip_address,
        success=success,
        created_at=datetime.utcnow(),
    )
    db.add(log)
    # commit은 호출측에서. 트랜잭션 안에 있을 수 있음.


def diff_dict(before: dict, after: dict) -> dict:
    """변경 전/후 dict의 차이만 반환. UPDATE 감사로그용."""
    changes = {}
    keys = set(before.keys()) | set(after.keys())
    for k in keys:
        b, a = before.get(k), after.get(k)
        if b != a:
            changes[k] = {"before": b, "after": a}
    return changes
