"""인증 API: 로그인, 내정보."""
from datetime import datetime
from fastapi import APIRouter, Depends, HTTPException, status, Request
from fastapi.security import OAuth2PasswordRequestForm
from sqlalchemy.orm import Session

from core.database import get_db
from core.auth import (
    verify_password, create_access_token, get_current_user,
)
from core.audit import write_audit, ACT_LOGIN, ACT_LOGIN_FAILED, ACT_LOGOUT
from models import User


router = APIRouter(prefix="/api/auth", tags=["auth"])


@router.post("/login")
def login(
    request: Request,
    form: OAuth2PasswordRequestForm = Depends(),
    db: Session = Depends(get_db),
):
    """로그인 - JWT 발급."""
    ip = request.client.host if request.client else None
    user = db.query(User).filter(User.user_id == form.username).first()

    if not user or not verify_password(form.password, user.password_hash):
        write_audit(
            db, user_id=form.username, action=ACT_LOGIN_FAILED,
            target_type="user", target_id=form.username,
            ip_address=ip, success=False,
            detail="아이디/비밀번호 불일치",
        )
        if user:
            user.failed_attempts = (user.failed_attempts or 0) + 1
        db.commit()
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="아이디 또는 비밀번호가 올바르지 않습니다.",
        )

    if not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="비활성화된 계정입니다. 관리자에게 문의하세요.",
        )

    user.last_login_at = datetime.utcnow()
    user.last_login_ip = ip
    user.failed_attempts = 0

    write_audit(
        db, user_id=user.user_id, action=ACT_LOGIN,
        target_type="user", target_id=user.user_id,
        ip_address=ip, success=True,
    )
    db.commit()

    token = create_access_token({
        "sub": user.user_id,
        "name": user.name,
        "role": user.role,
        "team": user.team,
    })
    return {
        "access_token": token,
        "token_type": "bearer",
        "user": user.to_dict(),
    }


@router.get("/me")
def me(current_user=Depends(get_current_user)):
    """현재 로그인 사용자 정보."""
    return current_user.to_dict()


@router.post("/logout")
def logout(
    request: Request,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """로그아웃 (감사로그만 기록. JWT는 stateless라 클라에서 토큰 폐기)."""
    ip = request.client.host if request.client else None
    write_audit(
        db, user_id=current_user.user_id, action=ACT_LOGOUT,
        target_type="user", target_id=current_user.user_id,
        ip_address=ip,
    )
    db.commit()
    return {"ok": True}
