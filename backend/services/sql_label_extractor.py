"""SQL 라벨 추출 + Combined Fragment 감지 엔진.

v3.26.0_hotfix_008 본부장님 통찰:
  Eclipse MDD 의 풍부한 메시지 라벨 + 분기 블록 수용.
  본부장님 자산 (sql_text + ko_mapper) 만으로 자동 생성.

기능:
  1. extract_where_predicates(sql) - WHERE 절에서 컬럼=값 조건 추출
  2. detect_combined_fragments(messages, queries) - 분기 블록 자동 감지
  3. format_label_korean(predicates, db) - 한글 변환 라벨 생성

본부장님 sql_post_processor / index_advisor 의 정규식 패턴 정합:
  - 단순 패턴 (catastrophic backtracking 없음)
  - O(n) 보장
"""
from __future__ import annotations

import re
from typing import List, Dict, Any, Optional, Tuple

from sqlalchemy.orm import Session

from services.ko_mapper import translate_method, _KoMemo


# ============================================================
# 1. WHERE 절 컬럼=값 추출
# ============================================================
# WHERE 블록 전체 추출 (ORDER BY / GROUP BY / LIMIT 등 종료자 기준)
_RE_WHERE_BLOCK = re.compile(
    r"\bWHERE\b\s+(.+?)(?:\bORDER\s+BY\b|\bGROUP\s+BY\b|\bHAVING\b|\bLIMIT\b|;|\Z)",
    re.IGNORECASE | re.DOTALL,
)

# 컬럼=값 패턴 (단순/안전):
#   - col = 'value'
#   - col = :param
#   - col = ?
#   - col IN ('a', 'b')
#   - col LIKE '%pattern%'
#   - col > 100
_RE_PREDICATE = re.compile(
    r"(?P<col>[a-zA-Z_][a-zA-Z0-9_]*(?:\.[a-zA-Z_][a-zA-Z0-9_]*)?)\s*"
    r"(?P<op>=|<>|!=|>=|<=|>|<|\bLIKE\b|\bIN\b|\bIS\b|\bIS\s+NOT\b)\s*"
    r"(?P<val>'[^']*'|:[a-zA-Z_][a-zA-Z0-9_]*|\?|"
    r"\([^)]*\)|"  # IN (...) 의 값 리스트
    r"\bNULL\b|"
    r"-?\d+(?:\.\d+)?|"
    r"[a-zA-Z_][a-zA-Z0-9_]*(?:\.[a-zA-Z_][a-zA-Z0-9_]*)?)",
    re.IGNORECASE,
)

# AND/OR 분할 - 단순 토큰 기반 (괄호 무시 안함)
_RE_AND_SPLIT = re.compile(r"\s+AND\s+", re.IGNORECASE)
_RE_OR_SPLIT = re.compile(r"\s+OR\s+", re.IGNORECASE)

# SQL 키워드 (컬럼명으로 잘못 감지되는 것 제외)
_SQL_KEYWORDS = {
    "AND", "OR", "NOT", "NULL", "IS", "TRUE", "FALSE",
    "SELECT", "FROM", "WHERE", "JOIN", "ON", "BY", "GROUP",
    "ORDER", "HAVING", "LIMIT", "OFFSET", "UNION", "ALL",
    "DISTINCT", "AS", "INNER", "LEFT", "RIGHT", "OUTER",
    "CASE", "WHEN", "THEN", "ELSE", "END", "EXISTS",
}


def extract_where_predicates(sql: str) -> List[Dict[str, Any]]:
    """SQL 의 WHERE 절에서 컬럼=값 조건들 추출.

    Returns:
      [
        {"column": "제휴대출구분코드", "op": "=", "value": "'토스'", "raw": "..."},
        ...
      ]

    값이 ? 나 :param 인 경우는 prepared statement 의 placeholder.
    """
    if not sql:
        return []

    m = _RE_WHERE_BLOCK.search(sql)
    if not m:
        return []

    where_block = m.group(1).strip()
    predicates: List[Dict[str, Any]] = []

    # OR 우선 분할 (alt 분기 감지를 위해)
    # 같은 AND 그룹 내 OR 가 있으면 alt fragment 후보
    or_groups = _RE_OR_SPLIT.split(where_block)

    for or_idx, or_group in enumerate(or_groups):
        # AND 분할
        and_parts = _RE_AND_SPLIT.split(or_group)
        for part in and_parts:
            part = part.strip().strip("()")
            pm = _RE_PREDICATE.search(part)
            if not pm:
                continue
            col = pm.group("col")
            if col.upper() in _SQL_KEYWORDS:
                continue
            # 테이블 별칭 제거 (a.col → col)
            if "." in col:
                col_short = col.split(".")[-1]
            else:
                col_short = col

            op = pm.group("op").upper().replace("  ", " ")
            val = pm.group("val").strip()

            predicates.append({
                "column": col,
                "column_short": col_short,
                "op": op,
                "value": val,
                "or_group": or_idx if len(or_groups) > 1 else None,
                "raw": part[:150],
            })

    return predicates


# ============================================================
# 2. 한글 라벨 포맷팅 (Eclipse 풍 스타일)
# ============================================================
def format_label_korean(
    predicates: List[Dict[str, Any]],
    db: Session,
    memo: Optional[_KoMemo] = None,
    max_predicates: int = 4,
) -> str:
    """WHERE 조건들을 한글 라벨로 포맷팅.

    Eclipse 풍 라벨 예시:
      [고객번호] == :cusNo AND [구분코드] == '01'

    매핑된 컬럼은 [한글명] (대괄호), 매핑 안 된 컬럼은 영문 그대로.
    너무 많으면 처음 max_predicates 개만.
    """
    if not predicates:
        return ""
    if memo is None:
        memo = _KoMemo()

    parts: List[str] = []
    for p in predicates[:max_predicates]:
        col = p["column_short"]
        ko = translate_method(col, db, memo)
        col_label = f"[{ko}]" if ko else f"[{col}]"

        op = p["op"]
        # op 정규화 (= → ==, <> → !=)
        if op == "=":
            op_disp = "=="
        elif op == "<>":
            op_disp = "!="
        else:
            op_disp = op

        val = p["value"]
        # 너무 긴 값 줄임
        if len(val) > 30:
            val = val[:27] + "..."

        parts.append(f"{col_label} {op_disp} {val}")

    label = " AND ".join(parts)
    if len(predicates) > max_predicates:
        label += f" ... (+{len(predicates) - max_predicates} more)"

    return label


# ============================================================
# 3. Combined Fragment 자동 감지
# ============================================================
def detect_combined_fragments(
    messages: List[Dict[str, Any]],
    queries_by_id: Dict[int, Any],
    db: Session,
    memo: Optional[_KoMemo] = None,
) -> List[Dict[str, Any]]:
    """메시지 시퀀스에서 Combined Fragment (alt/loop/critical) 자동 감지.

    감지 규칙:
      1. alt: 같은 from→to 간 SQL 의 WHERE 조건에 OR 분기가 있으면
              또는 인접한 메시지들이 비슷한 패턴이고 값만 다르면
      2. loop: 같은 (from, to, action) 메시지가 3회 이상 연속
      3. critical: 메시지 중 BadQuery (severity=critical) 인 것이 있으면

    Returns:
      [
        {
          "type": "alt" | "loop" | "critical",
          "label": "alt - 기관별 분기",
          "conditions": ["[제휴대출구분코드] == '토스'", "[제휴대출구분코드] == '032'"],
          "from_msg_seq": "1.2",
          "to_msg_seq": "1.5",
          "color_hex": "#7F77DD",
        },
        ...
      ]
    """
    if not messages or len(messages) < 2:
        return []
    if memo is None:
        memo = _KoMemo()

    fragments: List[Dict[str, Any]] = []

    # === Rule 1: loop 감지 (같은 메시지 3회 이상 연속) ===
    i = 0
    while i < len(messages) - 2:
        cur = messages[i]
        key = (cur.get("from"), cur.get("to"), cur.get("action"))
        # 다음 메시지들이 같은 key 인지 확인
        same_count = 1
        j = i + 1
        while j < len(messages):
            nxt = messages[j]
            nxt_key = (nxt.get("from"), nxt.get("to"), nxt.get("action"))
            if nxt_key == key:
                same_count += 1
                j += 1
            else:
                break
        if same_count >= 3:
            fragments.append({
                "type": "loop",
                "label": f"loop [{same_count}회 반복]",
                "label_ko": f"반복 ({same_count}회)",
                "conditions": [],
                "from_msg_seq": messages[i].get("seq"),
                "to_msg_seq": messages[j - 1].get("seq"),
                "color_hex": "#D85A30",  # 코랄 (반복은 N+1 시그널)
                "msg_count": same_count,
            })
            i = j
        else:
            i += 1

    # === Rule 2: alt 감지 (인접한 메시지들의 SQL 이 같은 컬럼 다른 값) ===
    # SELECT/UPDATE 메시지들 중 같은 primary_table 에 다른 WHERE 값을 가진 것들
    msg_groups: List[List[int]] = []  # 메시지 인덱스 그룹
    cur_group: List[int] = []
    prev_table: Optional[str] = None

    for idx, m in enumerate(messages):
        tbl = m.get("primary_table")
        if tbl and tbl == prev_table:
            cur_group.append(idx)
        else:
            if len(cur_group) >= 2:
                msg_groups.append(cur_group)
            cur_group = [idx] if tbl else []
            prev_table = tbl
    if len(cur_group) >= 2:
        msg_groups.append(cur_group)

    for group in msg_groups:
        # 그룹 내 메시지들의 SQL 의 WHERE 조건이 다른지 확인
        conditions: List[str] = []
        common_col: Optional[str] = None
        all_different = True

        for idx in group:
            m = messages[idx]
            qid = m.get("query_id")
            if not qid:
                continue
            q = queries_by_id.get(qid)
            if not q or not q.sql_text:
                continue
            preds = extract_where_predicates(q.sql_text)
            if not preds:
                continue
            # 첫 predicate 의 컬럼이 공통이면 alt 후보
            first_pred = preds[0]
            if common_col is None:
                common_col = first_pred["column_short"]
                label = format_label_korean([first_pred], db, memo, max_predicates=1)
                conditions.append(label)
            elif first_pred["column_short"] == common_col:
                # 같은 컬럼, 다른 값 → alt 후보
                label = format_label_korean([first_pred], db, memo, max_predicates=1)
                if label not in conditions:
                    conditions.append(label)
            else:
                all_different = False
                break

        # alt 조건: 같은 컬럼에 2개 이상 다른 값
        if all_different and len(conditions) >= 2:
            from_seq = messages[group[0]].get("seq")
            to_seq = messages[group[-1]].get("seq")
            col_ko = translate_method(common_col, db, memo) or common_col
            fragments.append({
                "type": "alt",
                "label": f"alt - {col_ko} 분기 ({len(conditions)}가지)",
                "label_ko": f"분기 - {col_ko} ({len(conditions)}가지)",
                "conditions": conditions,
                "from_msg_seq": from_seq,
                "to_msg_seq": to_seq,
                "color_hex": "#378ADD",  # 청색 (분기)
                "branch_count": len(conditions),
            })

    # === Rule 3: critical 감지 (BadQuery severity=critical 포함 영역) ===
    # 메시지가 query_tuning 의 severity=critical 이면 critical fragment
    critical_indices: List[int] = []
    for idx, m in enumerate(messages):
        if m.get("query_tuning_severity") == "critical":
            critical_indices.append(idx)

    # 연속된 critical 메시지들을 하나의 fragment 로
    if critical_indices:
        from_idx = critical_indices[0]
        to_idx = critical_indices[-1]
        fragments.append({
            "type": "critical",
            "label": "critical - 성능 위험 구간",
            "label_ko": "위험 구간",
            "conditions": [],
            "from_msg_seq": messages[from_idx].get("seq"),
            "to_msg_seq": messages[to_idx].get("seq"),
            "color_hex": "#A32D2D",  # 진한 빨강
            "critical_count": len(critical_indices),
        })

    return fragments


# ============================================================
# 4. 응답시간 → 심각도 + 화살표 굵기
# ============================================================
def laptime_severity(laptime_ms: Optional[int]) -> str:
    """응답시간 → 심각도. 본부장님 캐피탈사 운영 기준."""
    if laptime_ms is None:
        return "unknown"
    if laptime_ms > 500:
        return "critical"
    if laptime_ms > 100:
        return "warning"
    if laptime_ms > 50:
        return "info"
    return "normal"


def laptime_stroke_width(laptime_ms: Optional[int]) -> float:
    """응답시간 → 화살표 굵기 (log scale).

    < 10ms: 1px
    < 100ms: 1.5px
    < 500ms: 2.5px
    >= 500ms: 4px
    """
    if laptime_ms is None or laptime_ms < 0:
        return 1.0
    if laptime_ms < 10:
        return 1.0
    if laptime_ms < 100:
        return 1.5
    if laptime_ms < 500:
        return 2.5
    return 4.0
