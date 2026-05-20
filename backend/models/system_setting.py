"""시스템 설정 모델 (key-value).

Ollama 서버 URL/모델, 타임아웃 등 시스템 단위 설정 저장.
admin만 변경 가능.
"""
from datetime import datetime
from sqlalchemy import Column, String, Text, DateTime
from core.database import Base


class SystemSetting(Base):
    """시스템 설정 - key/value 저장.
    
    초기값 (마이그레이션 시 자동 insert):
      - ollama.url           : "http://localhost:11434"
      - ollama.model         : "gemma2:9b"
      - ollama.timeout_sec   : "30"
      - ollama.enabled       : "true"
      - advisor.auto_analyze : "false"  (자동 분석 안 함, 사용자 클릭 시에만)
    """
    __tablename__ = "system_settings"
    
    key = Column(String(64), primary_key=True)
    value = Column(Text)
    description = Column(String(256), nullable=True)
    updated_by = Column(String(64), nullable=True)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)
    
    def to_dict(self):
        return {
            "key": self.key,
            "value": self.value,
            "description": self.description,
            "updated_by": self.updated_by,
            "updated_at": self.updated_at.isoformat() if self.updated_at else None,
        }


# 초기값 (마이그레이션 시 사용)
DEFAULT_SETTINGS = [
    {"key": "ollama.url", "value": "http://localhost:11434",
     "description": "Ollama 서버 URL (예: http://gemma-srv:11434)"},
    {"key": "ollama.model", "value": "gemma2:9b",
     "description": "Ollama 모델명 (gemma2:9b / gemma2:27b / gemma:7b 등)"},
    {"key": "ollama.timeout_sec", "value": "30",
     "description": "Ollama 호출 타임아웃 (초)"},
    {"key": "ollama.enabled", "value": "true",
     "description": "Ollama 활성화 여부 (false면 룰 기반만 동작)"},
    {"key": "advisor.auto_analyze", "value": "false",
     "description": "AI 분석 자동 실행 여부 (false면 사용자 [AI 분석] 클릭 시 분석)"},

    # v3.25.8 - AI 쿼리 튜닝
    {"key": "ai.provider",         "value": "ollama",                       "description": "AI 엔진 선택 (ollama/claude/mock)"},
    {"key": "ollama.model",        "value": "qwen2.5-coder:7b",             "description": "Ollama 모델명 (디폴트)"},
    {"key": "claude.api_key",      "value": "",                             "description": "Claude API 키"},
    {"key": "claude.model",        "value": "claude-sonnet-4-20250514",     "description": "Claude 모델명"},
    {"key": "claude.timeout_sec",  "value": "60",                           "description": "Claude HTTP 타임아웃 (초)"},]
