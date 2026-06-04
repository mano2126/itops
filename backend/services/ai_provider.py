"""AI Provider 어댑터 - SQL 튜닝 엔진 추상화.

v3.25.8 - 본부장님 요청:
  "지금은 네가 좀 도와 주고 향후 내부로 들어 오면 Ollama 를 통한 Gemma4
   또는 다양한 엔진을 이용해서 쿼리 튜닝을 제공"

v3.26.0_hotfix_021 (2026-05-14) - 본부장님 본질 (근본 해결):
  "AI 응답을 JSON으로 파싱하지 못했습니다" 의 근본 원인 =
  7B 모델은 긴 SQL(따옴표/개행 多)을 JSON 문자열로 정확히
  직렬화하지 못함. JSON 강제가 근본적으로 무리.
  -> 응답 형식을 JSON -> 구분자(===TUNED_SQL=== 등)로 전환.
     SQL 을 이스케이프 없이 그대로 출력 -> 모델 부담 제거.
  -> 파서는 3단 폴백: 구분자 -> JSON -> raw. 어떤 응답이 와도
     "파싱 실패로 빈손" 이 되지 않음.
  -> 결과 검증: 빈 SQL / 원본과 동일 여부 판정.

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

응답은 반드시 아래 형식 그대로 출력하세요. 마커(===로 시작하는 줄)는
정확히 그대로 쓰고, 마커 밖에는 어떤 글자도 쓰지 마세요:

===TUNED_SQL===
(여기에 튜닝된 SQL 을 그대로 작성. 따옴표·개행을 이스케이프하지 말고
 실제 SQL 그대로. 세미콜론은 붙이지 마세요.)
===EXPLANATION===
(여기에 한국어 설명. Before/After 비교, 왜 빨라지는지 인덱스 관점에서.)
===END===

JSON 으로 감싸지 마세요. 코드펜스(```)도 쓰지 마세요.
SQL 안의 따옴표나 줄바꿈은 그대로 두면 됩니다 — 이스케이프 불필요.

원칙:
- 컬럼 함수(CAST/TO_CHAR/SUBSTR 등)로 인한 비-sargable 조건 → 범위 조건으로 변환
- WHERE 절 없는 UPDATE/DELETE → 절대 그대로 두지 말고 의도 묻거나 안전한 형태 권고
- SELECT * → 필요한 컬럼 명시
- LIKE '%xxx' → 전문검색/리버스 인덱스 대안 제시
- 변경이 필요 없으면 TUNED_SQL 은 원본 그대로, EXPLANATION 에 "이미 잘 작성된 쿼리" 명시
- 튜닝된 SQL 은 원본 구조를 참고해 주요 절마다 줄바꿈하되, 의미는 절대 바꾸지 않습니다.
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

        content = result.get("content", "") or ""
        parsed = _parse_tuning_response(content, original_sql)
        if not parsed:
            # 3단 폴백까지 모두 실패 — SQL 을 한 글자도 못 건진 경우
            return {
                "ok": False,
                "error": "AI 응답에서 튜닝 SQL을 추출하지 못했습니다. 재요청해 주세요.",
                "raw_response": content[:800],
                "duration_ms": result.get("response_ms"),
            }

        tuned = (parsed.get("tuned_sql") or "").strip()
        explanation = (parsed.get("explanation") or "").strip()
        parse_mode = parsed.get("parse_mode", "?")

        # 결과 검증 — 빈 SQL / 원본과 동일 여부
        verdict = "ok"
        if not tuned:
            return {
                "ok": False,
                "error": "AI가 빈 SQL을 반환했습니다. 재요청해 주세요.",
                "raw_response": content[:800],
                "duration_ms": result.get("response_ms"),
            }
        if _normalize_sql_oneline(tuned) == _normalize_sql_oneline(original_sql):
            verdict = "unchanged"
            if not explanation:
                explanation = "원본 SQL과 동일합니다. 이미 잘 작성된 쿼리로 판단됩니다."

        return {
            "ok": True,
            "tuned_sql": tuned,
            "explanation": explanation,
            "model": result.get("model"),
            "duration_ms": result.get("response_ms"),
            "parse_mode": parse_mode,
            "verdict": verdict,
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
        # v3.26.0_hotfix_022 - 통계정보가 있으면 프롬프트에 포함.
        # AI 가 테이블 행수/카디널리티/인덱스 분포를 보고
        # 인덱스 추천·조인 순서를 실측 기반으로 판단하도록 한다.
        stats = (ctx.get("statistics") or "").strip()
        if stats:
            parts.append(
                "\n\n# 통계정보 (옵티마이저 판단 근거)\n```\n"
                + stats
                + "\n```\n위 통계(테이블 행수·카디널리티·인덱스 분포·실행계획)를 "
                "근거로 인덱스 선택과 조인 순서를 판단하세요."
            )
        parts.append(
            "\n\n위 SQL을 튜닝해주세요. "
            "tuned_sql 은 원본 구조를 참고해 주요 절마다 줄바꿈하되, "
            "의미는 절대 바꾸지 마세요."
        )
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

        # v3.26.0_hotfix_021 - 통일된 견고한 파서 (구분자 -> JSON -> raw)
        parsed = _parse_tuning_response(text, original_sql)
        if not parsed:
            return {
                "ok": False,
                "error": "Claude 응답에서 튜닝 SQL을 추출하지 못했습니다.",
                "raw_response": text[:800],
                "duration_ms": elapsed_ms,
            }

        tuned = (parsed.get("tuned_sql") or "").strip()
        explanation = (parsed.get("explanation") or "").strip()
        if not tuned:
            return {
                "ok": False,
                "error": "Claude가 빈 SQL을 반환했습니다.",
                "raw_response": text[:800],
                "duration_ms": elapsed_ms,
            }
        verdict = "ok"
        if _normalize_sql_oneline(tuned) == _normalize_sql_oneline(original_sql):
            verdict = "unchanged"
            if not explanation:
                explanation = "원본 SQL과 동일합니다. 이미 잘 작성된 쿼리로 판단됩니다."

        return {
            "ok": True,
            "tuned_sql": tuned,
            "explanation": explanation,
            "model": data.get("model", self.model),
            "duration_ms": elapsed_ms,
            "parse_mode": parsed.get("parse_mode", "?"),
            "verdict": verdict,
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
def _parse_tuning_response(text: str, original_sql: str) -> Optional[dict]:
    """AI 튜닝 응답을 견고하게 파싱. 3단 폴백.

    v3.26.0_hotfix_021 - 근본 해결:
      1순위) 구분자 형식 (===TUNED_SQL=== / ===EXPLANATION===)
             - 7B 모델이 가장 안정적으로 따르는 형식.
      2순위) JSON 형식 - 옛 캐시/타 모델/구버전 프롬프트 호환.
      3순위) raw 폴백 - 마커도 JSON 도 없으면, SQL 로 보이는
             블록을 휴리스틱으로 추출. 빈손 방지.

    반환: {"tuned_sql": str, "explanation": str, "parse_mode": str}
          또는 None (도저히 SQL 을 못 건졌을 때만).
    """
    if not text or not text.strip():
        return None
    raw = text.strip()

    # ---- 1순위: 구분자 형식 ----
    marker = _parse_by_markers(raw)
    if marker and marker.get("tuned_sql", "").strip():
        marker["parse_mode"] = "marker"
        return marker

    # ---- 2순위: JSON 형식 ----
    js = _parse_by_json(raw)
    if js and js.get("tuned_sql", "").strip():
        js["parse_mode"] = "json"
        return js

    # ---- 3순위: raw 폴백 ----
    fb = _parse_fallback(raw, original_sql)
    if fb and fb.get("tuned_sql", "").strip():
        fb["parse_mode"] = "fallback"
        return fb

    return None


def _parse_by_markers(raw: str) -> Optional[dict]:
    """===TUNED_SQL=== / ===EXPLANATION=== / ===END=== 구분자 파싱.

    마커는 대소문자·공백·등호 개수에 관대하게 인식한다.
    예: ===TUNED_SQL===, == tuned sql ==, ###TUNED_SQL### 모두 허용.
    """
    import re

    # 마커를 너그럽게: 등호/샵 2개 이상 + 키워드 + 등호/샵 2개 이상
    def marker_re(keyword_alts: str) -> "re.Pattern[str]":
        return re.compile(
            r"^[ \t]*[=#]{2,}[ \t]*(?:" + keyword_alts + r")[ \t]*[=#]{2,}[ \t]*$",
            re.IGNORECASE | re.MULTILINE,
        )

    re_sql = marker_re(r"TUNED[ _]?SQL")
    re_exp = marker_re(r"EXPLANATION|설명")
    re_end = marker_re(r"END|끝")

    m_sql = re_sql.search(raw)
    if not m_sql:
        return None
    m_exp = re_exp.search(raw, m_sql.end())

    if m_exp:
        tuned = raw[m_sql.end():m_exp.start()]
        rest = raw[m_exp.end():]
        m_end = re_end.search(rest)
        explanation = rest[:m_end.start()] if m_end else rest
    else:
        # EXPLANATION 마커가 없으면 END 까지(또는 끝까지)를 SQL 로
        rest = raw[m_sql.end():]
        m_end = re_end.search(rest)
        tuned = rest[:m_end.start()] if m_end else rest
        explanation = ""

    return {
        "tuned_sql": _strip_code_fence(tuned).strip(),
        "explanation": explanation.strip(),
    }


def _parse_by_json(raw: str) -> Optional[dict]:
    """JSON 형식 파싱 — 깨진 JSON 도 최대한 복구.

    7B 모델이 자주 내는 결함을 단계적으로 보정:
      - ```json 코드펜스 제거
      - 본문 중간의 { } 구간만 추출
      - 문자열 값 안의 raw 개행/탭을 \\n / \\t 로 이스케이프
      - 끝이 잘린 경우 닫는 따옴표/중괄호 보충
    """
    import re

    t = _strip_code_fence(raw)

    # { } 구간만
    s = t.find("{")
    e = t.rfind("}")
    if s < 0:
        return None
    cand = t[s:e + 1] if (0 <= s < e) else t[s:]

    # 1) 그대로
    parsed = _try_json(cand)
    # 2) 문자열 값 내부의 raw 제어문자 이스케이프 후
    if parsed is None:
        parsed = _try_json(_escape_json_string_bodies(cand))
    # 3) 잘린 JSON 복구 (닫는 " 와 } 보충) 후
    if parsed is None:
        repaired = _escape_json_string_bodies(cand)
        if repaired.count('"') % 2 == 1:
            repaired += '"'
        opens = repaired.count("{")
        closes = repaired.count("}")
        if opens > closes:
            repaired += "}" * (opens - closes)
        parsed = _try_json(repaired)

    if not isinstance(parsed, dict):
        return None
    return {
        "tuned_sql": str(parsed.get("tuned_sql", "") or ""),
        "explanation": str(parsed.get("explanation", "") or ""),
    }


def _parse_fallback(raw: str, original_sql: str) -> Optional[dict]:
    """마커도 JSON 도 실패 — SQL 로 보이는 블록을 휴리스틱 추출.

    빈손 방지가 목적. frontend formatSql 이 어차피 정리하므로
    SQL 본문만 최대한 건지면 된다.
    """
    import re

    t = _strip_code_fence(raw)

    # 코드펜스 블록이 있으면 그 안을 우선
    fence = re.search(r"```(?:sql)?\s*([\s\S]+?)```", raw, re.IGNORECASE)
    if fence and re.search(r"\bSELECT\b|\bUPDATE\b|\bDELETE\b|\bINSERT\b", fence.group(1), re.IGNORECASE):
        return {"tuned_sql": fence.group(1).strip(), "explanation": ""}

    # SELECT/WITH/UPDATE/DELETE/INSERT 로 시작하는 가장 긴 구간
    m = re.search(r"(?is)\b(SELECT|WITH|UPDATE|DELETE|INSERT)\b", t)
    if m:
        sql_part = t[m.start():].strip()
        return {"tuned_sql": sql_part, "explanation": ""}

    return None


def _strip_code_fence(s: str) -> str:
    """앞뒤 ```json / ``` 코드펜스 제거."""
    t = s.strip()
    if t.startswith("```"):
        nl = t.find("\n")
        if nl > 0:
            t = t[nl + 1:]
        if t.rstrip().endswith("```"):
            t = t.rstrip()[:-3].rstrip()
    return t


def _try_json(s: str) -> Optional[Any]:
    try:
        return _json.loads(s)
    except Exception:
        return None


def _escape_json_string_bodies(s: str) -> str:
    """JSON 문자열 리터럴 내부의 raw 제어문자(개행/탭)를 이스케이프.

    7B 모델은 "tuned_sql": "SELECT ...\n  ..." 처럼 값 안에 실제
    개행을 그대로 넣어 JSON 을 깨뜨린다. 문자열 안에 있는 동안의
    \n \r \t 만 \\n \\r \\t 로 바꾼다 (이스케이프 상태 추적).
    """
    out: list[str] = []
    in_str = False
    escaped = False
    for ch in s:
        if in_str:
            if escaped:
                out.append(ch)
                escaped = False
                continue
            if ch == "\\":
                out.append(ch)
                escaped = True
                continue
            if ch == '"':
                out.append(ch)
                in_str = False
                continue
            if ch == "\n":
                out.append("\\n")
                continue
            if ch == "\r":
                out.append("\\r")
                continue
            if ch == "\t":
                out.append("\\t")
                continue
            out.append(ch)
        else:
            out.append(ch)
            if ch == '"':
                in_str = True
                escaped = False
    return "".join(out)


def _normalize_sql_oneline(s: str) -> str:
    """SQL 비교용 정규화 — 공백 압축 + 대문자 + 끝 세미콜론 제거."""
    import re
    t = re.sub(r"\s+", " ", s or "").strip().rstrip(";").strip()
    return t.upper()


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


# ============================================================
# v3.26.0_hotfix_022 - Query 튜너용: AI override & 등록 프로필
# ============================================================
def build_provider_from_override(override: dict) -> AIProvider:
    """Query 튜너에서 사용자가 직접 지정한 AI 정보로 provider 생성.

    등록된 system_settings 와 무관하게, 화면에서 고른 다른 위치/
    다른 모델로 즉석 튜닝할 수 있게 한다 (본부장님 본질 ④).

    override 예:
      {"provider": "ollama", "url": "http://x:11434",
       "model": "qwen2.5-coder:14b", "timeout_sec": 180}
    """
    prov = (override.get("provider") or "ollama").lower().strip()

    if prov == "ollama":
        url = (override.get("url") or "http://localhost:11434").strip()
        model = (override.get("model") or "qwen2.5-coder:7b").strip()
        try:
            timeout = int(override.get("timeout_sec") or 180)
        except (TypeError, ValueError):
            timeout = 180
        client = OllamaClient(url=url, model=model, timeout_sec=timeout)
        return OllamaProvider(client)

    if prov == "claude":
        return ClaudeProvider(
            api_key=(override.get("api_key") or "").strip(),
            model=(override.get("model") or "claude-sonnet-4-20250514").strip(),
            timeout_sec=int(override.get("timeout_sec") or 60),
        )

    return MockProvider()


def list_ai_profiles(db) -> list[dict]:
    """Query 튜너 상단 드롭다운용 - 등록된 AI 프로필 목록.

    현재 system_settings 에 등록된 Ollama 설정을 기본/고급 두
    프로필로 노출한다 (ollama.model = 기본, ollama.model_advanced = 고급).
    """
    from models import SystemSetting

    def _get(key: str, default: str = "") -> str:
        row = db.query(SystemSetting).filter(SystemSetting.key == key).first()
        return (row.value if row else default) or default

    profiles: list[dict] = []
    provider_name = (_get("ai.provider", "mock") or "mock").lower().strip()

    if provider_name == "ollama" or _get("ollama.enabled", "true").lower() == "true":
        url = _get("ollama.url", "http://localhost:11434")
        try:
            timeout = int(_get("ollama.timeout_sec", "180") or 180)
        except (TypeError, ValueError):
            timeout = 180
        base_model = _get("ollama.model", "qwen2.5-coder:7b")
        adv_model = _get("ollama.model_advanced", "")
        profiles.append({
            "id": "registered-base",
            "label": f"등록 AI · {base_model}",
            "provider": "ollama",
            "url": url,
            "model": base_model,
            "timeout_sec": timeout,
            "registered": True,
        })
        if adv_model and adv_model != base_model:
            profiles.append({
                "id": "registered-advanced",
                "label": f"등록 AI · {adv_model} (고급)",
                "provider": "ollama",
                "url": url,
                "model": adv_model,
                "timeout_sec": timeout,
                "registered": True,
            })

    if provider_name == "claude" and _get("claude.api_key", ""):
        profiles.append({
            "id": "registered-claude",
            "label": f"등록 AI · {_get('claude.model', 'claude')}",
            "provider": "claude",
            "url": "",
            "model": _get("claude.model", "claude-sonnet-4-20250514"),
            "timeout_sec": int(_get("claude.timeout_sec", "60") or 60),
            "registered": True,
        })

    return profiles
