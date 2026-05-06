"""사용자 관리 API. 본부장(ADMIN)만 가능."""
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from core.database import get_db
from core.auth import (
    require_roles, ROLE_ADMIN, hash_password, ALL_ROLES, ALL_TEAMS,
)
from core.audit import write_audit, ACT_CREATE, ACT_UPDATE, ACT_DELETE
from models import User


router = APIRouter(prefix="/api/users", tags=["users"])


class UserCreateBody(BaseModel):
    user_id: str = Field(..., min_length=3, max_length=64)
    name: str = Field(..., min_length=1, max_length=64)
    email: Optional[str] = None
    phone: Optional[str] = None
    password: str = Field(..., min_length=8, max_length=128)
    role: str = Field(..., description=f"one of {ALL_ROLES}")
    team: Optional[str] = Field(None, description=f"one of {ALL_TEAMS}")


class UserUpdateBody(BaseModel):
    name: Optional[str] = None
    email: Optional[str] = None
    phone: Optional[str] = None
    role: Optional[str] = None
    team: Optional[str] = None
    is_active: Optional[bool] = None
    new_password: Optional[str] = None


@router.get("")
def list_users(
    db: Session = Depends(get_db),
    current_user=Depends(require_roles(ROLE_ADMIN)),
):
    users = db.query(User).order_by(User.created_at.desc()).all()
    return [u.to_dict() for u in users]


@router.post("")
def create_user(
    body: UserCreateBody,
    request: Request,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles(ROLE_ADMIN)),
):
    if body.role not in ALL_ROLES:
        raise HTTPException(400, f"role은 {ALL_ROLES} 중 하나")
    if body.team and body.team not in ALL_TEAMS:
        raise HTTPException(400, f"team은 {ALL_TEAMS} 중 하나")
    if db.query(User).filter(User.user_id == body.user_id).first():
        raise HTTPException(409, "이미 존재하는 user_id 입니다.")

    user = User(
        user_id=body.user_id,
        name=body.name,
        email=body.email,
        phone=body.phone,
        password_hash=hash_password(body.password),
        role=body.role,
        team=body.team,
        is_active=True,
    )
    db.add(user)
    write_audit(
        db, user_id=current_user.user_id, action=ACT_CREATE,
        target_type="user", target_id=body.user_id,
        detail={"role": body.role, "team": body.team},
        ip_address=request.client.host if request.client else None,
    )
    db.commit()
    db.refresh(user)
    return user.to_dict()


@router.put("/{user_id}")
def update_user(
    user_id: str,
    body: UserUpdateBody,
    request: Request,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles(ROLE_ADMIN)),
):
    user = db.query(User).filter(User.user_id == user_id).first()
    if not user:
        raise HTTPException(404, "사용자를 찾을 수 없습니다.")

    changes = {}
    for field in ["name", "email", "phone", "role", "team", "is_active"]:
        new = getattr(body, field)
        if new is not None and getattr(user, field) != new:
            changes[field] = {"before": getattr(user, field), "after": new}
            setattr(user, field, new)

    if body.new_password:
        if len(body.new_password) < 8:
            raise HTTPException(400, "비밀번호는 8자 이상")
        user.password_hash = hash_password(body.new_password)
        changes["password"] = "reset"

    if changes:
        write_audit(
            db, user_id=current_user.user_id, action=ACT_UPDATE,
            target_type="user", target_id=user_id, detail=changes,
            ip_address=request.client.host if request.client else None,
        )
    db.commit()
    return user.to_dict()


@router.delete("/{user_id}")
def delete_user(
    user_id: str,
    request: Request,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles(ROLE_ADMIN)),
):
    """안전을 위해 실제 삭제 대신 비활성화 권장. 여기서는 비활성화로 처리."""
    if user_id == current_user.user_id:
        raise HTTPException(400, "자기 자신은 삭제/비활성화할 수 없습니다.")
    user = db.query(User).filter(User.user_id == user_id).first()
    if not user:
        raise HTTPException(404, "사용자를 찾을 수 없습니다.")
    user.is_active = False
    write_audit(
        db, user_id=current_user.user_id, action=ACT_DELETE,
        target_type="user", target_id=user_id, detail="비활성화",
        ip_address=request.client.host if request.client else None,
    )
    db.commit()
    return {"ok": True, "user_id": user_id, "deactivated": True}
