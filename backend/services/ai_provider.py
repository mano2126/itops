"""AI Provider 어댑터 - SQL 튜닝 엔진 추상화.

v3.25.8 - 본부장님 요청:
  "지금은 네가 좀 도와 주고 향후 내부로 들어 오면 Ollama 를 통한 Gemma4
   또는 다양한 엔진을 이용해서 쿼리 튜닝을 제공"

설계:
  1. AIProvider (ABC) - 모든 엔진의 공통 인터페이스
  2. OllamaProvider - 본부장님 사내 망내 (qwen2.5-coder:7b 디폴트)
  3. ClaudeProvider - 외부망 가능 시 (Anthropic API)
  4. MockProvider - 오프라인 / 테스트 (룰 결과만 반영)

provider 전환은 system_settings.ai.provider 값 변경만으로. 코드 0줄 수정.
"""
from __future__ import annotations

import json as _json
import time as _time
from abc import ABC, abstractmethod
from typing import Any, Dict, Optional
import urllib.request
import urllib.error
import socket

from core.ollama_client import OllamaClient


# ============================================================
# 공통 시스템 프롬프트
# ============================================================
SYSTEM_PROMPT_SQL_TUNING = """\
당신은 캐피탈 금융사 시스템의 SQL 튜닝 전문가입니다.
Oracle / MyBatis / Java Spring 환경의 SQL을 받아 튜닝합니다.

응답은 반드시 다음 JSON 형식으로만 출력하세요. 다른 설명 금지:

{
  "tuned_sql": "튜닝된 SQL (실행 가능한 형태, 세미콜론 없이)",
  "explanation": "한국어 설명. Before/After 비교. 왜 빨라지는지 인덱스 관점에서."
}

원칙:
- 컬럼 함수(CAST/TO_CHAR/SUBSTR 등)로 인한 비-sargable 조건 → 범위 조건으로 변환
- WHERE 절 없는 UPDATE/DELETE → 절대 그대로 두지 말고 의도 묻거나 안전한 형태 권고
- SELECT * → 필요한 컬럼 명시
- LIKE '%xxx' → 전문검색/리버스 인덱스 대안 제시
- 변경이 필요 없으면 tuned_sql은 원본 그대로, explanation에 "이미 잘 작성된 쿼리" 명시
"""


# ============================================================
# 인터페이스
# ============================================================
class AIProvider(ABC):
    """모든 AI 엔진의 공통 인터페이스."""

    provider_name: str = "abstract"

    @abstractmethod
    def tune_query(self, original_sql: str, context: Optional[dict] = None) -> Dict[str, Any]:
        """SQL 튜닝 요청.

        Returns:
          성공: {"ok": True, "tuned_sql": "...", "explanation": "...",
                "model": "...", "duration_ms": N}
          실패: {"ok": False, "error": "...", "duration_ms": N}
        """
        ...

    @abstractmethod
    def health_check(self) -> Dict[str, Any]:
        """연결 상태 점검.

        Returns:
          {"ok": bool, "provider": "...", "model": "...", "response_ms": N, ...}
        """
        ...


# ============================================================
# 1. Ollama (본부장님 디폴트 - 사내 망내 qwen)
# ============================================================
class OllamaProvider(AIProvider):
    provider_name = "ollama"

    def __init__(self, client: OllamaClient):
        self.client = client

    def tune_query(self, original_sql: str, context: Optional[dict] = None) -> Dict[str, Any]:
        ctx = context or {}
        user_msg = self._build_prompt(original_sql, ctx)
        result = self.client.chat(SYSTEM_PROMPT_SQL_TUNING, user_msg, temperature=0.2)

        if not result.get("ok"):
            return {
                "ok": False,
                "error": result.get("error"),
                "duration_ms": result.get("response_ms"),
            }

        parsed = _parse_json_response(result["content"])
        if not parsed:
            return {
                "ok": False,
                "error": "AI 응답을 JSON으로 파싱하지 못했습니다.",
                "raw_response": result["content"][:500],
                "duration_ms": result.get("response_ms"),
            }

        return {
            "ok": True,
            "tuned_sql": parsed.get("tuned_sql", original_sql),
            "explanation": parsed.get("explanation", ""),
            "model": result.get("model"),
            "duration_ms": result.get("response_ms"),
        }

    def health_check(self) -> Dict[str, Any]:
        h = self.client.health_check()
        h["provider"] = self.provider_name
        return h

    def _build_prompt(self, sql: str, ctx: dict) -> str:
        parts = ["# 원본 SQL\n```sql\n" + sql + "\n```\n"]
        if ctx.get("primary_table"):
            parts.append(f"\n주 테이블: {ctx['primary_table']}")
        if ctx.get("operation"):
            parts.append(f"\n작업: {ctx['operation']}")
        if ctx.get("laptime_ms"):
            parts.append(f"\n실측 실행시간: {ctx['laptime_ms']}ms")
        if ctx.get("issues"):
            issues_kr = ", ".join(ctx["issues"])
            parts.append(f"\n룰 엔진이 감지한 문제: {issues_kr}")
        parts.append("\n\n위 SQL을 튜닝해주세요.")
        return "".join(parts)


# ============================================================
# 2. Claude (Anthropic API - 외부망 가능 시)
# ============================================================
class ClaudeProvider(AIProvider):
    provider_name = "claude"

    def __init__(self, api_key: str, model: str = "claude-sonnet-4-20250514",
                 timeout_sec: int = 60):
        self.api_key = api_key
        self.model = model
        self.timeout = timeout_sec
        self.url = "https://api.anthropic.com/v1/messages"

    def tune_query(self, original_sql: str, context: Optional[dict] = None) -> Dict[str, Any]:
        _t0 = _time.time()
        user_msg = OllamaProvider._build_prompt(self, original_sql, context or {})

        body = {
            "model": self.model,
            "max_tokens": 2048,
            "temperature": 0.2,
            "system": SYSTEM_PROMPT_SQL_TUNING,
            "messages": [{"role": "user", "content": user_msg}],
        }

        try:
            req = urllib.request.Request(
                self.url,
                data=_json.dumps(body).encode("utf-8"),
                method="POST",
                headers={
                    "Content-Type": "application/json",
                    "x-api-key": self.api_key,
                    "anthropic-version": "2023-06-01",
                },
            )
            with urllib.request.urlopen(req, timeout=self.timeout) as resp:
                data = _json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            try:
                body = e.read().decode("utf-8")
            except Exception:
                body = str(e)
            return {
                "ok": False,
                "error": f"Claude HTTP {e.code}: {body[:300]}",
                "duration_ms": int((_time.time() - _t0) * 1000),
            }
        except (urllib.error.URLError, socket.timeout) as e:
            return {
                "ok": False,
                "error": f"Claude 연결 실패: {e}",
                "duration_ms": int((_time.time() - _t0) * 1000),
            }
        except Exception as e:
            return {
                "ok": False,
                "error": f"Claude 예외: {type(e).__name__}: {e}",
                "duration_ms": int((_time.time() - _t0) * 1000),
            }

        elapsed_ms = int((_time.time() - _t0) * 1000)
        content_blocks = data.get("content") or []
        text = "".join(b.get("text", "") for b in content_blocks if b.get("type") == "text")

        parsed = _parse_json_response(text)
        if not parsed:
            return {
                "ok": False,
                "error": "Claude 응답을 JSON으로 파싱하지 못했습니다.",
                "raw_response": text[:500],
                "duration_ms": elapsed_ms,
            }

        return {
            "ok": True,
            "tuned_sql": parsed.get("tuned_sql", original_sql),
            "explanation": parsed.get("explanation", ""),
            "model": data.get("model", self.model),
            "duration_ms": elapsed_ms,
        }

    def health_check(self) -> Dict[str, Any]:
        """Claude는 헬스체크 전용 엔드포인트가 없어 키 형식만 확인."""
        if not self.api_key:
            return {"ok": False, "provider": "claude", "error": "API 키 미설정"}
        if not self.api_key.startswith("sk-ant-"):
            return {"ok": False, "provider": "claude", "error": "API 키 형식이 올바르지 않습니다 (sk-ant-... 형식)"}
        return {
            "ok": True,
            "provider": "claude",
            "model": self.model,
            "configured_model": self.model,
            "note": "키 형식만 확인됨. 실제 호출은 tune-query 요청 시 발생.",
        }


# ============================================================
# 3. Mock (오프라인 / 테스트 - LLM 호출 없이 룰 결과만)
# ============================================================
class MockProvider(AIProvider):
    provider_name = "mock"

    def tune_query(self, original_sql: str, context: Optional[dict] = None) -> Dict[str, Any]:
        ctx = context or {}
        issues = ctx.get("issues") or []
        explanation = (
            "⚠️ Mock 모드 - 실제 AI 호출이 비활성화되어 있습니다.\n\n"
            f"룰 엔진이 감지한 문제: {', '.join(issues) if issues else '없음'}\n\n"
            "실제 튜닝을 받으려면 [관리] → [시스템 설정] → AI 관리에서 "
            "provider를 ollama 또는 claude로 변경하고 모델/키를 설정하세요."
        )
        return {
            "ok": True,
            "tuned_sql": original_sql,  # 변경 없음
            "explanation": explanation,
            "model": "mock",
            "duration_ms": 0,
        }

    def health_check(self) -> Dict[str, Any]:
        return {
            "ok": True,
            "provider": "mock",
            "model": "mock",
            "note": "Mock provider는 항상 ok. 실제 AI 호출 없음.",
        }


# ============================================================
# JSON 응답 파서 (모델이 ```json ... ``` 감싸도 처리)
# ============================================================
def _parse_json_response(text: str) -> Optional[dict]:
    if not text:
        return None
    t = text.strip()

    # ```json ... ``` 감싸기 제거
    if t.startswith("```"):
        # 첫 줄 (```json) 제거
        first_nl = t.find("\n")
        if first_nl > 0:
            t = t[first_nl + 1:]
        # 끝의 ``` 제거
        if t.rstrip().endswith("```"):
            t = t.rstrip()[:-3].rstrip()

    # 직접 시도
    try:
        return _json.loads(t)
    except Exception:
        pass

    # 본문 중간에 { } 가 있는지 휴리스틱
    s = t.find("{")
    e = t.rfind("}")
    if 0 <= s < e:
        try:
            return _json.loads(t[s : e + 1])
        except Exception:
            return None
    return None


# ============================================================
# Provider 팩토리 - system_settings 기반
# ============================================================
def get_provider(db) -> AIProvider:
    """system_settings.ai.provider 값에 따라 적절한 provider 반환.

    설정이 없거나 잘못된 경우 MockProvider 반환 (안전한 디폴트).
    """
    from models import SystemSetting

    def _get(key: str, default: Optional[str] = None) -> Optional[str]:
        row = db.query(SystemSetting).filter(SystemSetting.key == key).first()
        return row.value if row else default

    provider_name = (_get("ai.provider", "mock") or "mock").lower().strip()

    if provider_name == "ollama":
        client = OllamaClient.from_settings(db)
        if client is None:
            # ollama.enabled=false 또는 url 미설정 → Mock으로 폴백
            return MockProvider()
        return OllamaProvider(client)

    if provider_name == "claude":
        api_key = _get("claude.api_key", "") or ""
        model = _get("claude.model", "claude-sonnet-4-20250514") or "claude-sonnet-4-20250514"
        try:
            timeout = int(_get("claude.timeout_sec", "60") or 60)
        except (TypeError, ValueError):
            timeout = 60
        return ClaudeProvider(api_key=api_key, model=model, timeout_sec=timeout)

    # 알 수 없는 값 → Mock
    return MockProvider()


def list_available_providers() -> list[dict]:
    """프론트엔드 [AI 관리] 화면 select 옵션용."""
    return [
        {"value": "ollama", "label": "Ollama (사내 망내, qwen 등)", "recommended": True},
        {"value": "claude", "label": "Claude API (Anthropic, 외부망)"},
        {"value": "mock", "label": "Mock (오프라인, LLM 호출 없음)"},
    ]
