"""쿼리 튜닝 모델 - 단일 SQL의 AI 권고 결과 캐시.

v3.25.8 - 본부장님 요청:
  개발자가 수행한 쿼리에 대한 튜닝 결과를 화면 우측에 표시.
  현재는 Ollama+qwen, 향후 Gemma4/Claude 등 어댑터 교체 가능.

설계 원칙 (본부장님 인계):
  - 룰 엔진 (LLM 무관, 빠름) → LLM (캐시 hit 우선) 2단계.
  - llm_explanation 패턴은 AdvisorFinding 그대로 계승.
  - user_action (accept/reject) = 향후 DataBridgeGemma 학습 데이터 (KB 자산화).
"""
from datetime import datetime
from sqlalchemy import Column, Integer, String, Text, DateTime, ForeignKey, Index
from core.database import Base


class QueryTuning(Base):
    """단일 SQL 튜닝 결과.

    1 query_id <-> 1 row (unique). 재요청은 DELETE 후 POST.
    """
    __tablename__ = "query_tunings"

    id = Column(Integer, primary_key=True, autoincrement=True)
    query_id = Column(
        Integer,
        ForeignKey("debug_log_queries.id", ondelete="CASCADE"),
        nullable=False,
        unique=True,
        index=True,
        comment="DebugLogQuery 1:1",
    )
    file_id = Column(
        Integer,
        ForeignKey("debug_log_files.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
        comment="파일 단위 일괄 조회용",
    )

    # ----- 룰 분석 결과 (LLM 호출 전 자동) -----
    issues_detected = Column(
        Text,
        nullable=True,
        comment='JSON 배열: ["SLOW_QUERY","FULL_SCAN","IMPLICIT_CONVERT"]',
    )
    severity = Column(String(16), nullable=True, comment="critical/warning/info")
    rule_summary = Column(Text, nullable=True, comment="룰이 감지한 문제 요약 (한국어)")

    # ----- LLM 튜닝 결과 (캐시) -----
    tuned_sql = Column(Text, nullable=True, comment="AI 권고 SQL")
    tuning_explanation = Column(Text, nullable=True, comment="왜 이렇게 튜닝했는지 (Before/After)")
    llm_provider = Column(String(32), nullable=True, comment="ollama/claude/mock")
    llm_model = Column(String(64), nullable=True, comment="qwen2.5-coder:7b 등")
    llm_tuned_at = Column(DateTime, nullable=True)
    llm_duration_ms = Column(Integer, nullable=True)
    llm_error = Column(Text, nullable=True, comment="실패 시 에러 메시지")

    # ----- 사용자 피드백 (KB 자산) -----
    user_action = Column(
        String(16),
        nullable=True,
        index=True,
        comment="accept/reject/pending — 향후 학습 데이터",
    )
    user_comment = Column(Text, nullable=True)
    user_acted_at = Column(DateTime, nullable=True)
    user_id = Column(String(64), nullable=True, comment="피드백 남긴 사용자")

    created_at = Column(DateTime, default=datetime.utcnow, index=True)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)

    __table_args__ = (
        Index("idx_qt_file_severity", "file_id", "severity"),
        Index("idx_qt_action", "user_action"),
    )

    def to_dict(self, include_llm: bool = True) -> dict:
        import json as _json

        issues = []
        if self.issues_detected:
            try:
                issues = _json.loads(self.issues_detected)
            except Exception:
                issues = []

        d = {
            "id": self.id,
            "query_id": self.query_id,
            "file_id": self.file_id,
            "issues": issues,
            "severity": self.severity,
            "rule_summary": self.rule_summary,
            "user_action": self.user_action,
            "user_comment": self.user_comment,
            "created_at": self.created_at.isoformat() if self.created_at else None,
        }
        if include_llm:
            d.update(
                {
                    "tuned_sql": self.tuned_sql,
                    "tuning_explanation": self.tuning_explanation,
                    "llm_provider": self.llm_provider,
                    "llm_model": self.llm_model,
                    "llm_tuned_at": self.llm_tuned_at.isoformat() if self.llm_tuned_at else None,
                    "llm_duration_ms": self.llm_duration_ms,
                    "llm_error": self.llm_error,
                    "has_tuning": self.tuned_sql is not None,
                }
            )
        return d
