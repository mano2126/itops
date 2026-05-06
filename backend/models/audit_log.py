"""감사 로그 모델."""
from datetime import datetime
from sqlalchemy import Column, Integer, String, Boolean, DateTime, Text, Index
from core.database import Base


class AuditLog(Base):
    __tablename__ = "audit_logs"

    id = Column(Integer, primary_key=True, autoincrement=True)
    user_id = Column(String(64), nullable=True, index=True, comment="행위자 ID")
    action = Column(String(32), nullable=False, index=True,
                    comment="LOGIN/CREATE/UPDATE/DELETE/EXPORT/IMPORT/SCAN ...")
    target_type = Column(String(64), nullable=True, index=True,
                         comment="asset.physical, user, circuit ...")
    target_id = Column(String(128), nullable=True, comment="관리번호 등 식별자")
    detail = Column(Text, nullable=True, comment="JSON 또는 텍스트")
    ip_address = Column(String(64), nullable=True)
    success = Column(Boolean, nullable=False, default=True)
    created_at = Column(DateTime, nullable=False, default=datetime.utcnow, index=True)

    __table_args__ = (
        Index("ix_audit_user_action_time", "user_id", "action", "created_at"),
    )

    def to_dict(self) -> dict:
        return {
            "id": self.id,
            "user_id": self.user_id,
            "action": self.action,
            "target_type": self.target_type,
            "target_id": self.target_id,
            "detail": self.detail,
            "ip_address": self.ip_address,
            "success": self.success,
            "created_at": self.created_at.isoformat() if self.created_at else None,
        }
