"""
JWT 기반 인증 + 역할기반 접근제어(RBAC).

역할 (Role):
- ADMIN          : 본부장(CIO/CISO/CPO/CRO)
- TEAM_LEAD      : 팀장
- TEAM_MEMBER    : 팀원
- VIEWER         : 조회 전용

팀 (Team):
- SECURITY  : 정보보호팀
- DEV       : IT개발팀
- OPS       : IT시스템기획팀
"""
from datetime import datetime, timedelta
from typing import Optional
import bcrypt
from jose import JWTError, jwt
from fastapi import Depends, HTTPException, status
from fastapi.security import OAuth2PasswordBearer
from sqlalchemy.orm import Session

from .config import get_settings
from .database import get_db


settings = get_settings()
oauth2_scheme = OAuth2PasswordBearer(tokenUrl="/api/auth/login")

# 역할/팀 상수
ROLE_ADMIN = "ADMIN"
ROLE_TEAM_LEAD = "TEAM_LEAD"
ROLE_TEAM_MEMBER = "TEAM_MEMBER"
ROLE_VIEWER = "VIEWER"

TEAM_SECURITY = "SECURITY"
TEAM_DEV = "DEV"
TEAM_OPS = "OPS"

ALL_ROLES = [ROLE_ADMIN, ROLE_TEAM_LEAD, ROLE_TEAM_MEMBER, ROLE_VIEWER]
ALL_TEAMS = [TEAM_SECURITY, TEAM_DEV, TEAM_OPS]


def hash_password(password: str) -> str:
    """비밀번호 해시 (bcrypt). 72바이트 제한 안전 처리."""
    pwd_bytes = password.encode("utf-8")[:72]
    return bcrypt.hashpw(pwd_bytes, bcrypt.gensalt()).decode("utf-8")


def verify_password(plain: str, hashed: str) -> bool:
    try:
        plain_bytes = plain.encode("utf-8")[:72]
        return bcrypt.checkpw(plain_bytes, hashed.encode("utf-8"))
    except Exception:
        return False


def create_access_token(data: dict, expires_delta: Optional[timedelta] = None) -> str:
    to_encode = data.copy()
    expire = datetime.utcnow() + (
        expires_delta or timedelta(minutes=settings.access_token_expire_minutes)
    )
    to_encode.update({"exp": expire})
    return jwt.encode(to_encode, settings.secret_key, algorithm=settings.algorithm)


def decode_token(token: str) -> dict:
    try:
        payload = jwt.decode(
            token, settings.secret_key, algorithms=[settings.algorithm]
        )
        return payload
    except JWTError:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="유효하지 않은 토큰입니다.",
        )


def get_current_user(
    token: str = Depends(oauth2_scheme),
    db: Session = Depends(get_db),
):
    """현재 로그인된 사용자 객체 반환."""
    from models.user import User  # 순환참조 방지

    payload = decode_token(token)
    user_id = payload.get("sub")
    if user_id is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="토큰에 사용자정보가 없습니다.",
        )
    user = db.query(User).filter(User.user_id == user_id).first()
    if user is None or not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="존재하지 않거나 비활성화된 계정입니다.",
        )

    # ──────────────────────────────────────────────────────────
    # v3.26.0_hotfix_030 - 개발/테스트 단계: 전체 ADMIN.
    #   본부장님 지시: 개발 중 모든 사용자에게 관리자 권한.
    #   require_roles / require_teams / can_modify_asset 가 모두
    #   current_user.role 을 보므로, 여기서 role 만 ADMIN 으로
    #   덮으면 모든 권한 검증이 일괄 통과한다.
    #
    #   ※ DB 영구 변경 방지: db.expunge() 로 ORM 세션에서 분리한
    #     뒤 role 을 덮는다. 분리된 객체는 이후 어느 라우터가
    #     db.commit() 을 호출해도 DB 의 users.role 에 반영되지
    #     않는다. DB 의 실제 role 값은 그대로 보존된다.
    #
    #   ※ 운영 전환 시: 아래 DEV_ALL_ADMIN 블록을 통째로 제거
    #     (또는 DEV_ALL_ADMIN = False).
    # ──────────────────────────────────────────────────────────
    DEV_ALL_ADMIN = True
    if DEV_ALL_ADMIN and user.role != ROLE_ADMIN:
        try:
            db.expunge(user)  # 세션에서 분리 → 이후 commit 무영향
        except Exception:
            pass
        user.role = ROLE_ADMIN

    return user


def require_roles(*allowed_roles):
    """특정 역할만 허용하는 의존성 생성기.

    예:
        @router.post("/...", dependencies=[Depends(require_roles(ROLE_ADMIN))])
    """
    def checker(current_user=Depends(get_current_user)):
        if current_user.role not in allowed_roles:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"권한이 부족합니다. (필요: {', '.join(allowed_roles)})",
            )
        return current_user
    return checker


def require_teams(*allowed_teams):
    """특정 팀 소속만 허용. ADMIN은 항상 통과."""
    def checker(current_user=Depends(get_current_user)):
        if current_user.role == ROLE_ADMIN:
            return current_user
        if current_user.team not in allowed_teams:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"해당 업무 권한이 없습니다. (필요팀: {', '.join(allowed_teams)})",
            )
        return current_user
    return checker


def can_modify_asset(current_user, asset_team: Optional[str]) -> bool:
    """자산 수정 가능 여부.
    - ADMIN: 모두 가능
    - TEAM_LEAD/MEMBER: 자기팀 자산만
    - VIEWER: 불가
    """
    if current_user.role == ROLE_VIEWER:
        return False
    if current_user.role == ROLE_ADMIN:
        return True
    return current_user.team == asset_team
