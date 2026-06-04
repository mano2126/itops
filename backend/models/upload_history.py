"""업로드 이력 모델.

v3.26.0_hotfix_026 (2026-05-14) - 본부장님 본질:
  데이터 모델(엑셀)·디버그 사전(.dat) 업로드 화면에서
  "최근 업로드한 원본 파일을 다시 다운로드" 할 수 있어야 한다.
  ("받아서 수정해 재업로드" 워크플로우)

  기존 import 들은 파일을 tempfile/메모리로 받아 파싱만 하고
  원본을 버렸다. 이 모델 + 원본 저장으로 그 시점부터 이력이
  쌓이고, 원본 파일을 그대로 내려받을 수 있다.

  ※ 이 hotfix 적용 이전 업로드분은 원본이 없어 다운로드 불가.
"""
from datetime import datetime
from sqlalchemy import Column, Integer, String, DateTime, Text, Index
from core.database import Base


class UploadHistory(Base):
    """파일 업로드 1건 = 1 row. 원본 파일은 디스크에 보관."""
    __tablename__ = "upload_history"

    id = Column(Integer, primary_key=True, autoincrement=True)

    # 어떤 화면의 업로드인지 - 목록 필터 KEY
    kind = Column(String(32), nullable=False, index=True,
                  comment="data_model / data_model_legacy / debug_dict")
    # 디버그 사전의 TERM/WORD/CODE/DOMAIN 등 보조 분류 (없으면 NULL)
    category = Column(String(32), nullable=True, index=True)

    original_filename = Column(String(255), nullable=False,
                               comment="사용자가 올린 원래 파일명")
    stored_path = Column(String(512), nullable=False,
                         comment="서버에 보관된 원본 파일 절대/상대 경로")
    file_size = Column(Integer, nullable=True, comment="bytes")

    uploaded_by = Column(String(64), nullable=True, index=True,
                         comment="업로드한 user_id")
    uploaded_at = Column(DateTime, nullable=False,
                         default=datetime.utcnow, index=True)

    # 파싱 결과 요약 (added/skipped 등) - 목록에서 한눈에
    row_count = Column(Integer, nullable=True, comment="처리된 row 수")
    status = Column(String(16), nullable=False, default="success",
                    comment="success / failed")
    note = Column(Text, nullable=True, comment="결과 요약 또는 오류 메시지")

    __table_args__ = (
        Index("ix_uphist_kind_time", "kind", "uploaded_at"),
    )

    def to_dict(self) -> dict:
        return {
            "id": self.id,
            "kind": self.kind,
            "category": self.category,
            "original_filename": self.original_filename,
            "file_size": self.file_size,
            "uploaded_by": self.uploaded_by,
            "uploaded_at": self.uploaded_at.isoformat() if self.uploaded_at else None,
            "row_count": self.row_count,
            "status": self.status,
            "note": self.note,
        }
