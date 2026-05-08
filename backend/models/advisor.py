"""AI 분석 모델 - 발견(findings) + 사용자 피드백(feedback).

본부장님 인계 문서 DataBridgeGemma 로드맵의 KB 자산화 원칙 그대로:
- 룰이 발견한 finding 누적 → 학습 데이터
- 사용자 confirm/ignore/wrong 피드백 → 학습 데이터 품질
"""
from datetime import datetime
from sqlalchemy import Column, Integer, String, Text, DateTime, ForeignKey, Index
from core.database import Base


class AdvisorFinding(Base):
    """AI 분석 발견 항목.
    
    한 거래(file_id)에 대해 룰 6개 적용 → 0~N개 findings.
    [자세히 보기] 클릭 시 LLM 호출 결과를 llm_explanation에 캐시.
    """
    __tablename__ = "advisor_findings"
    
    id = Column(Integer, primary_key=True, autoincrement=True)
    file_id = Column(Integer, ForeignKey("debug_log_files.id", ondelete="CASCADE"),
                     nullable=False, index=True)
    rule_id = Column(String(64), nullable=False, index=True)        # n_plus_one, hotspot, ...
    severity = Column(String(16), nullable=False)                   # critical / warning / info
    category = Column(String(32), nullable=False)                   # performance / data / code / transaction
    
    title = Column(String(256), nullable=False)
    description = Column(Text)                                      # 사람 읽는 설명
    evidence_json = Column(Text)                                    # JSON: {seqs:[1,2,3], counts:{...}, samples:[...]}
    recommendation = Column(Text)                                   # 권고 내용
    
    # LLM 보강 (사용자가 [자세히 보기] 클릭 시에만 호출)
    llm_explanation = Column(Text, nullable=True)
    llm_model = Column(String(64), nullable=True)                   # 어떤 모델 썼는지 기록
    llm_explained_at = Column(DateTime, nullable=True)
    llm_duration_ms = Column(Integer, nullable=True)
    
    created_at = Column(DateTime, default=datetime.utcnow, index=True)
    
    __table_args__ = (
        Index("idx_findings_file_rule", "file_id", "rule_id"),
        Index("idx_findings_severity", "severity"),
    )
    
    def to_dict(self, include_llm=True):
        import json as _json
        evidence = {}
        if self.evidence_json:
            try:
                evidence = _json.loads(self.evidence_json)
            except Exception:
                evidence = {"raw": self.evidence_json}
        d = {
            "id": self.id,
            "file_id": self.file_id,
            "rule_id": self.rule_id,
            "severity": self.severity,
            "category": self.category,
            "title": self.title,
            "description": self.description,
            "evidence": evidence,
            "recommendation": self.recommendation,
            "created_at": self.created_at.isoformat() if self.created_at else None,
        }
        if include_llm:
            d.update({
                "llm_explanation": self.llm_explanation,
                "llm_model": self.llm_model,
                "llm_explained_at": self.llm_explained_at.isoformat() if self.llm_explained_at else None,
                "llm_duration_ms": self.llm_duration_ms,
                "has_llm": self.llm_explanation is not None,
            })
        return d


class AdvisorFeedback(Base):
    """사용자 피드백 - confirm/ignore/wrong.
    
    DataBridgeGemma 학습 데이터:
      - confirm: 룰이 정확했음 → positive sample
      - ignore: 룰은 맞지만 무시 (이미 알고 있음 등)
      - wrong: 오탐 → negative sample (룰 개선 필요)
    """
    __tablename__ = "advisor_feedback"
    
    id = Column(Integer, primary_key=True, autoincrement=True)
    finding_id = Column(Integer, ForeignKey("advisor_findings.id", ondelete="CASCADE"),
                        nullable=False, index=True)
    user_id = Column(String(64), nullable=False)
    action = Column(String(16), nullable=False)                     # confirm / ignore / wrong
    comment = Column(Text, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)
    
    def to_dict(self):
        return {
            "id": self.id,
            "finding_id": self.finding_id,
            "user_id": self.user_id,
            "action": self.action,
            "comment": self.comment,
            "created_at": self.created_at.isoformat() if self.created_at else None,
        }


class AdvisorUsageStat(Base):
    """AI 사용 통계 - 일별 호출 수 / 평균 응답 시간 / 실패 수.
    
    [AI 관리] 화면의 통계 표시용.
    """
    __tablename__ = "advisor_usage_stats"
    
    id = Column(Integer, primary_key=True, autoincrement=True)
    date_str = Column(String(10), unique=True, index=True)          # 'YYYY-MM-DD'
    rule_calls = Column(Integer, default=0)                          # 룰 분석 호출 수
    llm_calls = Column(Integer, default=0)                           # Ollama 호출 수
    llm_total_ms = Column(Integer, default=0)                        # Ollama 누적 응답 시간
    llm_failures = Column(Integer, default=0)                        # Ollama 실패 수
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)
    
    def to_dict(self):
        avg_ms = (self.llm_total_ms / self.llm_calls) if self.llm_calls > 0 else 0
        return {
            "date": self.date_str,
            "rule_calls": self.rule_calls,
            "llm_calls": self.llm_calls,
            "llm_avg_ms": round(avg_ms, 1),
            "llm_failures": self.llm_failures,
        }
