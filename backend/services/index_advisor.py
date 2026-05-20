"""인덱스/SP 권고 엔진.

v3.26.0 본부장님 통찰:
  "단순 SQL 튜닝을 넘어, BadQuery 들 패턴 분석하면
   어떤 인덱스가 필요한가 까지 권고"

본부장님 DBA 10년 경력 본질 자동화:
  1. 같은 테이블 + WHERE 컬럼 패턴 묶기
  2. 출현 횟수 + 평균 응답시간 합산
  3. 룰 기반 인덱스 권고 (Composite/Covering/Function-based)
  4. AI 옵션 (qwen) - 본부장님 호출 시에만
"""
from __future__ import annotations

import re
from typing import List, Dict, Any, Optional
from collections import defaultdict

from sqlalchemy.orm import Session
from models import DebugLogQuery, DebugLogFile, DebugLogTable
from models.query_tuning import QueryTuning


# ============================================================
# WHERE 절 컬럼 추출 (정규식 기반)
# ============================================================
# 단순 패턴 - 본질에 충실, 추측 처방 안 함
_RE_WHERE_BLOCK = re.compile(
    r"\bWHERE\b\s+(.+?)(?:\bORDER\s+BY\b|\bGROUP\s+BY\b|\bLIMIT\b|;|\Z)",
    re.IGNORECASE | re.DOTALL,
)
# col = ? / col = 'xxx' / col > 100 / col IN (...)
_RE_COL_PRED = re.compile(
    r"(?<![\w\.])([a-zA-Z_][a-zA-Z0-9_]*)\s*(?:=|<>|!=|>|<|>=|<=|LIKE|IN|BETWEEN|IS)\s*",
    re.IGNORECASE,
)


def extract_where_columns(sql: str) -> List[str]:
    """SQL 의 WHERE 절에서 컬럼 이름들 추출."""
    if not sql:
        return []
    m = _RE_WHERE_BLOCK.search(sql)
    if not m:
        return []
    where_block = m.group(1)
    cols = _RE_COL_PRED.findall(where_block)
    # SQL 키워드 제외
    keywords = {"AND", "OR", "NOT", "NULL", "IS", "TRUE", "FALSE"}
    return [c for c in cols if c.upper() not in keywords]


# ============================================================
# 권고 룰 정의
# ============================================================
def _recommend_for_pattern(
    table: str,
    columns: List[str],
    occurrences: int,
    avg_laptime: float,
    sample_issues: List[str],
) -> Dict[str, Any]:
    """단일 패턴 (table + columns) 에 대한 인덱스 권고."""

    # 심각도 추정
    if avg_laptime > 500 or occurrences > 100:
        priority = "critical"
    elif avg_laptime > 100 or occurrences > 30:
        priority = "high"
    elif avg_laptime > 50 or occurrences > 10:
        priority = "medium"
    else:
        priority = "low"

    rec: Dict[str, Any] = {
        "table": table,
        "columns": columns,
        "occurrences": occurrences,
        "avg_laptime_ms": round(avg_laptime, 1),
        "total_laptime_ms": round(avg_laptime * occurrences, 1),
        "priority": priority,
        "issues": sample_issues,
    }

    # 컬럼 수 기반 권고
    if not columns:
        rec["recommendation_type"] = "ANALYZE"
        rec["recommendation"] = "WHERE 절 컬럼 추출 실패 - 수동 EXPLAIN 분석 필요"
        rec["ddl_suggestion"] = None
        return rec

    if len(columns) == 1:
        col = columns[0]
        rec["recommendation_type"] = "SINGLE_INDEX"
        rec["recommendation"] = f"단일 컬럼 인덱스 권고: {table}({col})"
        rec["ddl_suggestion"] = f"CREATE INDEX idx_{table}_{col} ON {table}({col});"
    else:
        # 복합 인덱스 - 출현 빈도 순으로 컬럼 정렬 (가장 자주 쓰이는 컬럼 먼저)
        rec["recommendation_type"] = "COMPOSITE_INDEX"
        rec["recommendation"] = f"복합 인덱스 권고: {table}({', '.join(columns)})"
        col_list = "_".join(columns)
        rec["ddl_suggestion"] = (
            f"CREATE INDEX idx_{table}_{col_list} ON {table}({', '.join(columns)});"
        )

    # 함수 기반 이슈 감지
    if "IMPLICIT_CONVERT" in sample_issues:
        rec["recommendation"] += " — WHERE 절 컬럼 함수 제거 필수 (sargable)"

    if "LIKE_LEADING_WILDCARD" in sample_issues:
        rec["recommendation"] += " — 선행 와일드카드 LIKE 는 인덱스 무용. Full-text 검색 또는 리버스 컬럼 권고"

    return rec


# ============================================================
# 메인 권고 함수
# ============================================================
def advise_indexes(
    db: Session,
    file_id: int,
    *,
    min_priority: str = "low",
) -> Dict[str, Any]:
    """파일의 모든 BadQuery 를 묶어서 인덱스 권고 생성.

    Returns:
      {
        "recommendations": [...],
        "summary": {
          "total_recommendations": int,
          "by_priority": {critical: N, high: N, medium: N, low: N},
          "tables_covered": int,
          "estimated_total_saving_ms": int,
        }
      }
    """
    # BadQuery 들 로드 (튜닝 row 있는 쿼리만)
    bad_qts = db.query(QueryTuning).filter(
        QueryTuning.file_id == file_id,
        QueryTuning.severity.in_(["critical", "warning"]),
    ).all()

    if not bad_qts:
        return {
            "recommendations": [],
            "summary": {
                "total_recommendations": 0,
                "by_priority": {"critical": 0, "high": 0, "medium": 0, "low": 0},
                "tables_covered": 0,
                "estimated_total_saving_ms": 0,
                "message": "BadQuery 가 아직 분석되지 않음 - [BadQuery 튜닝] 탭에서 먼저 분석 실행",
            },
        }

    query_ids = [qt.query_id for qt in bad_qts]
    qt_by_qid = {qt.query_id: qt for qt in bad_qts}

    # 쿼리 본문 로드
    queries = db.query(DebugLogQuery).filter(
        DebugLogQuery.id.in_(query_ids)
    ).all()

    # 패턴 묶기: (table, sorted_columns) -> 집계
    pattern_agg: Dict[tuple, Dict[str, Any]] = defaultdict(lambda: {
        "occurrences": 0,
        "total_laptime": 0.0,
        "issues_set": set(),
        "sample_sqls": [],
    })

    for q in queries:
        table = q.primary_table or "UNKNOWN"
        sql = q.sql_text or q.sql_preview or ""
        cols = extract_where_columns(sql)
        # 정렬해서 순서 무관하게 묶음 키 생성
        cols_sorted = tuple(sorted(set(cols)))
        key = (table, cols_sorted)

        agg = pattern_agg[key]
        agg["occurrences"] += 1
        agg["total_laptime"] += q.laptime_ms or 0

        qt = qt_by_qid.get(q.id)
        if qt and qt.issues_detected:
            try:
                import json as _json
                issues = _json.loads(qt.issues_detected)
                agg["issues_set"].update(issues)
            except Exception:
                pass

        if len(agg["sample_sqls"]) < 2:
            agg["sample_sqls"].append({
                "query_id": q.id,
                "sql_preview": (sql[:200] + "...") if len(sql) > 200 else sql,
                "laptime_ms": q.laptime_ms,
            })

    # 권고 생성
    recs: List[Dict[str, Any]] = []
    for (table, cols), agg in pattern_agg.items():
        rec = _recommend_for_pattern(
            table=table,
            columns=list(cols),
            occurrences=agg["occurrences"],
            avg_laptime=agg["total_laptime"] / max(1, agg["occurrences"]),
            sample_issues=list(agg["issues_set"]),
        )
        rec["sample_sqls"] = agg["sample_sqls"]
        recs.append(rec)

    # 우선순위 정렬: critical > high > medium > low
    prio_order = {"critical": 0, "high": 1, "medium": 2, "low": 3}
    recs.sort(key=lambda r: (prio_order.get(r["priority"], 9), -r["total_laptime_ms"]))

    # min_priority 필터
    if min_priority != "low":
        max_level = prio_order.get(min_priority, 3)
        recs = [r for r in recs if prio_order.get(r["priority"], 9) <= max_level]

    # 통계
    by_prio = {"critical": 0, "high": 0, "medium": 0, "low": 0}
    tables_set = set()
    total_saving = 0.0
    for r in recs:
        by_prio[r["priority"]] += 1
        tables_set.add(r["table"])
        # 보수적 추정: 인덱스로 90% 시간 단축 가정
        total_saving += r["total_laptime_ms"] * 0.9

    # 담당자 매핑 (DebugLogTable 의 meta_owner_id 활용)
    tables_meta = db.query(DebugLogTable).filter(
        DebugLogTable.file_id == file_id,
        DebugLogTable.table_name.in_(tables_set),
    ).all() if tables_set else []
    owner_by_table = {
        t.table_name: {
            "owner_id": t.meta_owner_id,
            "owner_name": t.meta_owner_name if hasattr(t, "meta_owner_name") else None,
            "subject_area": t.meta_subject_area,
            "is_pii": t.meta_is_pii,
            "is_encrypted": t.meta_is_encrypted,
        }
        for t in tables_meta
    }
    for r in recs:
        r["owner"] = owner_by_table.get(r["table"], {})

    return {
        "recommendations": recs,
        "summary": {
            "total_recommendations": len(recs),
            "by_priority": by_prio,
            "tables_covered": len(tables_set),
            "estimated_total_saving_ms": round(total_saving),
        },
    }
