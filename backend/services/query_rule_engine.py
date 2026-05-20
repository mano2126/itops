"""쿼리 룰 엔진 - SQL 텍스트만으로 BadQuery 패턴 감지.

v3.25.8 - 본부장님 인계 4-Layer 철학 (KB → Pattern Rule → SQLGlot → AI) 의
        ITOps 적용 버전. LLM 호출 없이 SQL 텍스트만 보고 즉시 판별.

장점:
  1. 빠름 (정규식 기반, 수 ms)
  2. LLM 호출 비용 0
  3. BadQuery 우선순위 정렬 가능
  4. AI 프롬프트에 "룰이 감지한 문제" 힌트로 추가 → 튜닝 품질 향상
"""
from __future__ import annotations

import re
from typing import List, Dict, Optional, Tuple


# ============================================================
# 룰 정의 (ID, 이름, 심각도, 설명)
# ============================================================
RULES: Dict[str, Dict[str, str]] = {
    "SLOW_QUERY": {
        "name": "느린 쿼리",
        "severity": "critical",
        "desc": "실측 실행 시간이 100ms를 초과",
    },
    "FULL_SCAN": {
        "name": "WHERE 절 누락 SELECT",
        "severity": "warning",
        "desc": "WHERE 절 없는 SELECT - 전체 테이블 스캔 위험",
    },
    "NO_WHERE_DML": {
        "name": "WHERE 절 누락 DML",
        "severity": "critical",
        "desc": "WHERE 없는 UPDATE/DELETE - 전체 행 영향 위험!",
    },
    "IMPLICIT_CONVERT": {
        "name": "비-sargable 컬럼 함수",
        "severity": "warning",
        "desc": "WHERE 절에 CAST/TO_CHAR/TO_NUMBER/SUBSTR 등 — 인덱스 미사용",
    },
    "LIKE_LEADING_WILDCARD": {
        "name": "선행 와일드카드 LIKE",
        "severity": "warning",
        "desc": "LIKE '%xxx' 패턴 - 인덱스 미사용",
    },
    "SELECT_STAR": {
        "name": "SELECT *",
        "severity": "info",
        "desc": "모든 컬럼 조회 — 네트워크/IO 낭비, 컬럼 변경 시 사이드 이펙트",
    },
    "MULTI_OR_5PLUS": {
        "name": "OR 5개 이상",
        "severity": "warning",
        "desc": "OR 조건이 많음 - IN (...) 또는 UNION 권고",
    },
    "IN_LARGE_LIST_100PLUS": {
        "name": "IN 리스트 과대",
        "severity": "warning",
        "desc": "IN (...) 항목 100개 초과 - 임시 테이블/JOIN 권고",
    },
    "SUBQUERY_IN_SELECT": {
        "name": "SELECT 절 서브쿼리",
        "severity": "info",
        "desc": "SELECT 절 안의 (SELECT ...) - 행마다 실행됨",
    },
    "MULTI_TABLE_JOIN_4PLUS": {
        "name": "4테이블 이상 조인",
        "severity": "info",
        "desc": "JOIN 4개 이상 - 실행 계획 검토 필요",
    },
}


# ============================================================
# 정규식 컴파일 (모듈 로드 시 한 번)
# ============================================================
_RE_WHERE = re.compile(r"\bWHERE\b", re.IGNORECASE)
_RE_SELECT_STAR = re.compile(r"\bSELECT\s+\*", re.IGNORECASE)
_RE_UPDATE = re.compile(r"^\s*UPDATE\s+", re.IGNORECASE)
_RE_DELETE = re.compile(r"^\s*DELETE\s+", re.IGNORECASE)
_RE_SELECT = re.compile(r"^\s*SELECT\b", re.IGNORECASE)
_RE_INSERT = re.compile(r"^\s*INSERT\b", re.IGNORECASE)

# WHERE 절 안의 컬럼 함수 (비-sargable)
# col을 함수로 감싸면 인덱스 못 씀. 단, 우변(상수) 변환은 OK.
_NON_SARGABLE_FUNCS = [
    "TO_CHAR", "TO_DATE", "TO_NUMBER", "CAST", "SUBSTR", "SUBSTRING",
    "UPPER", "LOWER", "TRIM", "LTRIM", "RTRIM", "NVL", "COALESCE",
    "DATEADD", "DATEDIFF", "CONVERT",
]
_RE_NON_SARGABLE = re.compile(
    r"\bWHERE\b.*?\b(" + "|".join(_NON_SARGABLE_FUNCS) + r")\s*\(",
    re.IGNORECASE | re.DOTALL,
)

# LIKE '%xxx' (앞에 % 가 오는 경우)
_RE_LIKE_LEADING = re.compile(
    r"\bLIKE\s+['\"]%[^'\"]*['\"]",
    re.IGNORECASE,
)

# IN (...) 큰 리스트
_RE_IN_LIST = re.compile(r"\bIN\s*\(([^)]*)\)", re.IGNORECASE | re.DOTALL)

# SELECT 절 서브쿼리 (FROM 이전)
_RE_SELECT_BLOCK = re.compile(r"^\s*SELECT\b(.*?)\bFROM\b", re.IGNORECASE | re.DOTALL)

# JOIN
_RE_JOIN = re.compile(r"\bJOIN\b", re.IGNORECASE)


# ============================================================
# 메인 분석 함수
# ============================================================
def analyze_query(sql: str, *, laptime_ms: Optional[int] = None,
                  operation: Optional[str] = None) -> Tuple[List[str], str]:
    """SQL 텍스트와 메타데이터를 보고 감지된 룰 ID 리스트 + 종합 심각도 반환.

    Args:
      sql: SQL 본문
      laptime_ms: 실측 실행시간 (DebugLogQuery.laptime_ms)
      operation: INSERT/UPDATE/DELETE/SELECT

    Returns:
      (issues, severity)
        issues: ["SLOW_QUERY", "FULL_SCAN", ...] (감지 안 되면 [])
        severity: "critical" / "warning" / "info" / "ok"
    """
    if not sql:
        return [], "ok"

    issues: List[str] = []
    s = sql.strip()

    # 1. SLOW_QUERY - 실측 기반
    if laptime_ms is not None and laptime_ms > 100:
        issues.append("SLOW_QUERY")

    has_where = bool(_RE_WHERE.search(s))

    # 2. WHERE 누락 DML (가장 위험)
    is_update = bool(_RE_UPDATE.match(s))
    is_delete = bool(_RE_DELETE.match(s))
    if (is_update or is_delete) and not has_where:
        issues.append("NO_WHERE_DML")

    # 3. WHERE 누락 SELECT
    is_select = bool(_RE_SELECT.match(s))
    if is_select and not has_where:
        issues.append("FULL_SCAN")

    # 4. SELECT *
    if is_select and _RE_SELECT_STAR.search(s):
        issues.append("SELECT_STAR")

    # 5. 비-sargable 컬럼 함수 (WHERE 절 안에서만)
    if has_where and _RE_NON_SARGABLE.search(s):
        issues.append("IMPLICIT_CONVERT")

    # 6. LIKE '%xxx'
    if _RE_LIKE_LEADING.search(s):
        issues.append("LIKE_LEADING_WILDCARD")

    # 7. OR 5개 이상 (WHERE 절 안에서)
    # 단순 카운트는 부정확하지만 1차 휴리스틱으로 충분
    or_count = len(re.findall(r"\bOR\b", s, re.IGNORECASE))
    if or_count >= 5:
        issues.append("MULTI_OR_5PLUS")

    # 8. IN (...) 큰 리스트
    for m in _RE_IN_LIST.finditer(s):
        items = m.group(1)
        # 쉼표 개수 = 항목 수 - 1
        comma_count = items.count(",")
        if comma_count >= 99:  # 100개 이상
            issues.append("IN_LARGE_LIST_100PLUS")
            break

    # 9. SELECT 절 서브쿼리
    sm = _RE_SELECT_BLOCK.search(s)
    if sm and "(" in sm.group(1):
        # SELECT 와 FROM 사이에 ( 가 있으면 (대부분) 서브쿼리
        select_block = sm.group(1)
        # 단순 함수 호출(COUNT/SUM 등)도 ( 있으므로, 추가 정밀화
        if re.search(r"\(\s*SELECT\b", select_block, re.IGNORECASE):
            issues.append("SUBQUERY_IN_SELECT")

    # 10. JOIN 4개 이상
    join_count = len(_RE_JOIN.findall(s))
    if join_count >= 4:
        issues.append("MULTI_TABLE_JOIN_4PLUS")

    # 종합 심각도 - 최고 심각도 채택
    severity = _aggregate_severity(issues)
    return issues, severity


def _aggregate_severity(issues: List[str]) -> str:
    if not issues:
        return "ok"
    order = {"critical": 3, "warning": 2, "info": 1, "ok": 0}
    max_sev = "ok"
    for issue_id in issues:
        rule = RULES.get(issue_id)
        if not rule:
            continue
        if order.get(rule["severity"], 0) > order.get(max_sev, 0):
            max_sev = rule["severity"]
    return max_sev


def summarize_issues(issues: List[str]) -> str:
    """감지된 이슈들을 한국어 요약으로."""
    if not issues:
        return "감지된 문제 없음"
    parts = []
    for issue_id in issues:
        rule = RULES.get(issue_id)
        if rule:
            parts.append(f"• [{rule['severity'].upper()}] {rule['name']} — {rule['desc']}")
    return "\n".join(parts)


def get_rule_metadata() -> Dict[str, Dict[str, str]]:
    """프론트엔드 뱃지 표시용 룰 메타데이터."""
    return RULES
