"""사용자 모델."""
from datetime import datetime
from sqlalchemy import Column, Integer, String, Boolean, DateTime
from core.database import Base


class User(Base):
    __tablename__ = "users"

    id = Column(Integer, primary_key=True, autoincrement=True)
    user_id = Column(String(64), unique=True, nullable=False, index=True, comment="로그인ID")
    name = Column(String(64), nullable=False, comment="이름")
    email = Column(String(128), nullable=True)
    phone = Column(String(32), nullable=True)
    password_hash = Column(String(255), nullable=False)

    role = Column(String(32), nullable=False, default="VIEWER",
                  comment="ADMIN/TEAM_LEAD/TEAM_MEMBER/VIEWER")
    team = Column(String(32), nullable=True,
                  comment="SECURITY/DEV/OPS")

    is_active = Column(Boolean, nullable=False, default=True)
    last_login_at = Column(DateTime, nullable=True)
    last_login_ip = Column(String(64), nullable=True)
    failed_attempts = Column(Integer, nullable=False, default=0)

    created_at = Column(DateTime, nullable=False, default=datetime.utcnow)
    updated_at = Column(DateTime, nullable=False, default=datetime.utcnow,
                        onupdate=datetime.utcnow)

    def to_dict(self) -> dict:
        return {
            "id": self.id,
            "user_id": self.user_id,
            "name": self.name,
            "email": self.email,
            "phone": self.phone,
            "role": self.role,
            "team": self.team,
            "is_active": self.is_active,
            "last_login_at": self.last_login_at.isoformat() if self.last_login_at else None,
            "created_at": self.created_at.isoformat() if self.created_at else None,
        }
