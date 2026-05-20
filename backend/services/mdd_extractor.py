"""MDD (Model-Driven Documentation) 추출 엔진.

v3.26.0_hotfix_005 (2026-05-14):
  본부장님 본질 통찰 - 한글 매핑 본부장님 자산 재사용:
    - ko_mapper.translate_method/translate_class/translate_tables_bulk
    - debug_log_router._dict_cache + _build_meta_map 그대로 활용

v3.26.0_hotfix_003 (이전):
  본부장님 실제 statement_id 패턴에 맞춰 재작성.

실제 statement_id 패턴:
    com/lone/csl/cnslInstmLs/cnslBas/autoLinkLoangAplEbi/CRDT_AUTO_LINK_LOANG_APL/inqAutoLinkLoangApl
    └─패키지 경로───────────────────────┘ └─클래스명──┘ └─테이블/엔터티───┘ └─메서드────┘
"""
from __future__ import annotations

import re
from typing import List, Dict, Any, Optional, Tuple, Set
from collections import OrderedDict

from sqlalchemy.orm import Session
from models import DebugLogQuery, DebugLogFile
from models.mdd_namespace_color import MddNamespaceColor
# v3.26.0_hotfix_008 - BadQuery 마커 표시용
from models.query_tuning import QueryTuning

# v3.26.0_hotfix_005 - 본부장님 자산 재사용 한글 매핑
from services.ko_mapper import (
    translate_method,
    translate_class,
    translate_tables_bulk,
    translate_domain,
    _KoMemo,
    camel_split,
)
# v3.26.0_hotfix_008 - SQL WHERE 라벨 + Combined Fragment + 응답시간 심각도
from services.sql_label_extractor import (
    extract_where_predicates,
    format_label_korean,
    detect_combined_fragments,
    laptime_severity,
    laptime_stroke_width,
)


# ============================================================
# 1. 본부장님 4-tier 접미사 패턴
# ============================================================
SUFFIX_PATTERN = re.compile(
    r"^(.+?)(Cibi|Jebi|Pbi|Ebi|Ei)$",
)


def parse_class_suffix(token: str) -> Tuple[str, str]:
    if not token:
        return ("", "")
    m = SUFFIX_PATTERN.match(token)
    if m:
        return (m.group(1), m.group(2))
    return (token, "")


# ============================================================
# 2. statement_id 파싱
# ============================================================
def parse_statement_id(statement_id: Optional[str]) -> Dict[str, str]:
    """statement_id 분해."""
    if not statement_id:
        return {"namespace": "", "action": "", "domain": "", "table_hint": "", "is_framework": False}

    tokens = [t for t in statement_id.split("/") if t]
    if not tokens:
        return {"namespace": "", "action": "", "domain": "", "table_hint": "", "is_framework": False}

    if tokens[0].lower() in ("devon", "spring", "framework"):
        return {
            "namespace": "DevOn" if tokens[0].lower() == "devon" else tokens[0],
            "action": tokens[-1] if len(tokens) > 1 else "",
            "domain": tokens[0].lower(),
            "table_hint": "",
            "is_framework": True,
        }

    action = tokens[-1]

    namespace = ""
    namespace_idx = -1
    for i in range(len(tokens) - 1, -1, -1):
        base, suffix = parse_class_suffix(tokens[i])
        if suffix:
            namespace = tokens[i]
            namespace_idx = i
            break

    if not namespace and len(tokens) >= 2:
        namespace = tokens[-2]
        namespace_idx = len(tokens) - 2

    domain = ""
    if len(tokens) >= 3 and tokens[0] == "com":
        domain = tokens[2]
    elif len(tokens) >= 2:
        domain = tokens[1]

    table_hint = ""
    if namespace_idx >= 0 and namespace_idx < len(tokens) - 2:
        candidate = tokens[namespace_idx + 1]
        if re.match(r"^[A-Z][A-Z0-9_]+$", candidate):
            table_hint = candidate

    return {
        "namespace": namespace,
        "action": action,
        "domain": domain,
        "table_hint": table_hint,
        "is_framework": False,
    }


# ============================================================
# 3. 네임스페이스 색상 매핑 로드
# ============================================================
def load_namespace_colors(db: Session) -> Dict[str, Dict[str, Any]]:
    rows = db.query(MddNamespaceColor).filter(
        MddNamespaceColor.is_active == True
    ).all()
    return {
        r.suffix: {
            "label": r.label,
            "tier": r.tier,
            "color_hex": r.color_hex,
            "color_ramp": r.color_ramp,
        }
        for r in rows
    }


# ============================================================
# 4. Lifeline 추출 - v3.26.0_hotfix_005: 한글 매핑 추가
# ============================================================
def extract_lifelines(
    queries: List[DebugLogQuery],
    color_map: Dict[str, Dict[str, Any]],
    db: Session,
    memo: _KoMemo,
) -> List[Dict[str, Any]]:
    """쿼리 목록 -> Lifeline 추출 (한글 매핑 포함)."""
    seen: "OrderedDict[str, Dict[str, Any]]" = OrderedDict()

    for q in queries:
        parsed = parse_statement_id(q.statement_id)
        ns = parsed["namespace"]
        if not ns:
            continue

        if ns not in seen:
            if parsed["is_framework"]:
                color_info = color_map.get("code", {})
                base = ns
                suffix = "code"
            else:
                base, suffix = parse_class_suffix(ns)
                color_info = color_map.get(suffix, {})

            # ⭐ v3.26.0_hotfix_005 - 한글 매핑
            ko_name = translate_class(ns, db, memo) if not parsed["is_framework"] else ns

            seen[ns] = {
                "id": ns,
                "name": ns,
                "base_name": base or ns,
                "ko_name": ko_name,  # ⭐ 신규
                "suffix": suffix,
                "label": color_info.get("label", "정의 없음"),
                "tier": color_info.get("tier", 99),
                "color_hex": color_info.get("color_hex", "#888780"),
                "color_ramp": color_info.get("color_ramp", "c-gray"),
                "first_seq": q.seq or 0,
                "call_count": 1,
                "domain": parsed["domain"],
                "ko_domain": translate_domain(parsed["domain"], db, memo),  # ⭐ 신규
            }
        else:
            seen[ns]["call_count"] += 1

    lifelines = list(seen.values())
    lifelines.sort(key=lambda x: (x["tier"], x["first_seq"]))

    has_client = any(l["id"] == "client" for l in lifelines)
    if not has_client and lifelines:
        client_color = color_map.get("client", {})
        lifelines.insert(0, {
            "id": "client",
            "name": "client",
            "base_name": "client",
            "ko_name": "외부 호출자",
            "suffix": "client",
            "label": client_color.get("label", "외부 호출자"),
            "tier": 0,
            "color_hex": client_color.get("color_hex", "#185FA5"),
            "color_ramp": client_color.get("color_ramp", "c-blue"),
            "first_seq": -1,
            "call_count": 1,
            "domain": "",
            "ko_domain": None,
        })

    return lifelines


# ============================================================
# 5. Message 추출 - v3.26.0_hotfix_005: 한글 매핑 추가
# ============================================================
def extract_messages(
    queries: List[DebugLogQuery],
    lifelines: List[Dict[str, Any]],
    db: Session,
    memo: _KoMemo,
    table_map: Dict[str, dict],
    query_tuning_map: Optional[Dict[int, dict]] = None,  # v3.26.0_hotfix_008
) -> List[Dict[str, Any]]:
    """쿼리 순서 -> Message (호출 화살표) 시퀀스 (한글 매핑 포함).

    v3.26.0_hotfix_008 강화:
      + sql_label: WHERE 조건 한글 라벨 (Eclipse 풍)
      + sql_label_raw: WHERE 조건 영문 원문 (호버 시)
      + latency_severity: critical/warning/info/normal
      + stroke_width: 화살표 굵기 (응답시간 기반)
      + bad_query: BadQuery 마커 (severity + issues)
    """
    lifeline_ids = {l["id"] for l in lifelines}
    messages: List[Dict[str, Any]] = []
    if query_tuning_map is None:
        query_tuning_map = {}

    entry_point = None
    for l in lifelines:
        if l["tier"] == 1:
            entry_point = l
            break
    if not entry_point:
        for l in lifelines:
            if l["id"] != "client":
                entry_point = l
                break

    if entry_point:
        ko_entry_action = entry_point.get("ko_name") or entry_point["base_name"]
        messages.append({
            "seq": "1",
            "from": "client",
            "to": entry_point["id"],
            "action": entry_point["base_name"] or "서비스호출",
            "ko_action": ko_entry_action,
            "operation": "CALL",
            "laptime_ms": None,
            "primary_table": None,
            "ko_table": None,
            "level": 0,
            "sql_label": None,
            "sql_label_raw": None,
            "latency_severity": "normal",
            "stroke_width": 1.0,
            "bad_query": None,
        })

    last_caller = entry_point["id"] if entry_point else "client"
    counter = 0

    for q in queries:
        parsed = parse_statement_id(q.statement_id)
        ns = parsed["namespace"]
        if not ns or ns not in lifeline_ids:
            continue
        if ns == last_caller:
            continue

        counter += 1
        action_label = parsed["action"] or q.operation or "CALL"

        # ⭐ v3.26.0_hotfix_005 - 액션명 한글 매핑
        ko_action = translate_method(action_label, db, memo)

        # ⭐ v3.26.0_hotfix_005 - 테이블 한글 매핑 (table_map 에서 lookup)
        ko_table = None
        ko_owner = None
        ko_is_pii = False
        ko_is_encrypted = False
        if q.primary_table:
            info = table_map.get(q.primary_table.upper())
            if info:
                ko_table = info.get("logical_name")
                ko_owner = info.get("owner_name")
                ko_is_pii = bool(info.get("is_pii"))
                ko_is_encrypted = bool(info.get("is_encrypted"))

        # ⭐ v3.26.0_hotfix_008 (Tier-1 ①) - SQL WHERE 라벨 자동 추출
        sql_label = None
        sql_label_raw = None
        if q.sql_text:
            predicates = extract_where_predicates(q.sql_text)
            if predicates:
                sql_label = format_label_korean(predicates, db, memo, max_predicates=3)
                # 원문 라벨 (호버용)
                raw_parts = [p["raw"] for p in predicates[:3]]
                sql_label_raw = " AND ".join(raw_parts)

        # ⭐ v3.26.0_hotfix_008 (Tier-2 ③) - 응답시간 심각도
        latency_sev = laptime_severity(q.laptime_ms)
        stroke_w = laptime_stroke_width(q.laptime_ms)

        # ⭐ v3.26.0_hotfix_008 (Tier-2 ④) - BadQuery 마커
        bad_query = None
        qt_info = query_tuning_map.get(q.id)
        if qt_info:
            bad_query = {
                "severity": qt_info.get("severity"),  # critical / warning / info
                "issues": qt_info.get("issues", []),  # [IMPLICIT_CONVERT, ...]
                "issues_ko": qt_info.get("issues_ko", []),  # 한글 버전
            }

        # query_tuning_severity 도 별도 필드로 (Combined Fragment 감지에서 사용)
        qt_severity = qt_info.get("severity") if qt_info else None

        messages.append({
            "seq": f"1.{counter}",
            "from": last_caller,
            "to": ns,
            "action": action_label,
            "ko_action": ko_action,
            "operation": q.operation or "",
            "laptime_ms": q.laptime_ms,
            "primary_table": q.primary_table,
            "ko_table": ko_table,
            "ko_owner": ko_owner,
            "ko_is_pii": ko_is_pii,
            "ko_is_encrypted": ko_is_encrypted,
            "level": 1,
            "query_id": q.id,
            "statement_id": q.statement_id,
            "timestamp": q.timestamp,
            # v3.26.0_hotfix_008 신규
            "sql_label": sql_label,
            "sql_label_raw": sql_label_raw,
            "latency_severity": latency_sev,
            "stroke_width": stroke_w,
            "bad_query": bad_query,
            "query_tuning_severity": qt_severity,
        })

    return messages


# ============================================================
# 6. Fragment 추측
# ============================================================
def detect_fragments(
    messages: List[Dict[str, Any]],
    queries: List[DebugLogQuery],
    has_errors: bool,
) -> List[Dict[str, Any]]:
    fragments: List[Dict[str, Any]] = []
    if not messages or len(messages) < 2:
        return fragments

    non_entry_msgs = [m for m in messages if m.get("level", 0) > 0]
    if has_errors and len(non_entry_msgs) >= 2:
        fragments.append({
            "type": "par",
            "label": "par (parallel)",
            "color_hex": "#D85A30",
            "from_seq": non_entry_msgs[0]["seq"],
            "to_seq": non_entry_msgs[-1]["seq"],
            "description": "병렬/예외 처리 구간 추정",
            "sub_fragments": [
                {"type": "try", "label": "try", "color_hex": "#1D9E75",
                 "messages_count": len(non_entry_msgs) - 1},
                {"type": "catch", "label": "catch (Exception)", "color_hex": "#A32D2D",
                 "messages_count": 1},
            ],
        })

    return fragments


# ============================================================
# 7. 메인 추출 함수
# ============================================================
def extract_sequence_diagram(
    db: Session,
    file_id: int,
    guid: Optional[str] = None,
) -> Dict[str, Any]:
    color_map = load_namespace_colors(db)

    q_filter = db.query(DebugLogQuery).filter(DebugLogQuery.file_id == file_id)
    if guid:
        q_filter = q_filter.filter(DebugLogQuery.guid == guid)
    queries = q_filter.order_by(DebugLogQuery.seq.asc()).all()

    if not queries:
        return {
            "lifelines": [],
            "messages": [],
            "fragments": [],
            "meta": {"file_id": file_id, "guid": guid, "total_messages": 0, "empty": True},
        }

    f = db.query(DebugLogFile).filter(DebugLogFile.id == file_id).first()
    has_errors = bool(f and f.error_count and f.error_count > 0)

    # ⭐ v3.26.0_hotfix_005 - 한글 매핑 준비 (호출 사이클당 한 번)
    memo = _KoMemo()

    # 사용된 테이블들 일괄 룩업 (본부장님 _build_meta_map 재사용)
    used_tables: Set[str] = set()
    for q in queries:
        if q.primary_table:
            used_tables.add(q.primary_table)
    table_map = translate_tables_bulk(used_tables, db) if used_tables else {}

    # ⭐ v3.26.0_hotfix_008 - QueryTuning 일괄 로드 (BadQuery 마커용)
    # 본부장님 index_advisor 패턴 정합 - file_id 단위 일괄 조회
    query_ids = [q.id for q in queries]
    qt_rows = db.query(QueryTuning).filter(
        QueryTuning.file_id == file_id,
        QueryTuning.query_id.in_(query_ids),
    ).all() if query_ids else []

    # BadQuery 이슈 한글 매핑 (캐피탈사 운영 컨텍스트)
    _ISSUE_KO_MAP = {
        "IMPLICIT_CONVERT": "묵시적 형변환",
        "LIKE_LEADING_WILDCARD": "선행 와일드카드",
        "MISSING_INDEX": "인덱스 누락",
        "SELECT_STAR": "SELECT *",
        "NO_WHERE": "WHERE 누락",
        "N_PLUS_ONE": "N+1 쿼리",
        "FULL_SCAN": "풀스캔",
        "SEQUENCE_FETCH": "채번 쿼리",
        "DUAL_DUMMY": "DUAL 더미",
        "LARGE_RESULT": "대용량 결과",
    }
    query_tuning_map: Dict[int, dict] = {}
    for qt in qt_rows:
        issues = []
        if qt.issues_detected:
            try:
                import json as _json
                issues = _json.loads(qt.issues_detected)
            except Exception:
                issues = []
        issues_ko = [_ISSUE_KO_MAP.get(i, i) for i in issues]
        query_tuning_map[qt.query_id] = {
            "severity": qt.severity,
            "issues": issues,
            "issues_ko": issues_ko,
        }

    lifelines = extract_lifelines(queries, color_map, db, memo)
    messages = extract_messages(queries, lifelines, db, memo, table_map, query_tuning_map)

    # ⭐ v3.26.0_hotfix_008 (Tier-1 ②) - Combined Fragment 자동 감지
    queries_by_id = {q.id: q for q in queries}
    auto_fragments = detect_combined_fragments(messages, queries_by_id, db, memo)
    fallback_fragments = detect_fragments(messages, queries, has_errors)
    fragments = auto_fragments + fallback_fragments

    total_laptime = sum(m.get("laptime_ms") or 0 for m in messages)

    # 주요 테이블 (한글 매핑 포함)
    primary_tables: Dict[str, int] = {}
    for q in queries:
        if q.primary_table:
            primary_tables[q.primary_table] = primary_tables.get(q.primary_table, 0) + 1
    top_tables = sorted(primary_tables.items(), key=lambda x: -x[1])[:5]
    top_tables_enriched = []
    for t, c in top_tables:
        info = table_map.get(t.upper(), {})
        top_tables_enriched.append({
            "table": t,
            "ko_name": info.get("logical_name"),
            "owner": info.get("owner_name"),
            "is_pii": bool(info.get("is_pii")),
            "is_encrypted": bool(info.get("is_encrypted")),
            "count": c,
        })

    return {
        "lifelines": lifelines,
        "messages": messages,
        "fragments": fragments,
        "meta": {
            "file_id": file_id,
            "guid": guid,
            "total_messages": len(messages),
            "total_lifelines": len(lifelines),
            "total_laptime_ms": total_laptime,
            "has_errors": has_errors,
            "primary_table_top": top_tables_enriched,
        },
    }


# ============================================================
# 8. 거래 흐름 트리
# ============================================================
def extract_flow_tree(
    db: Session,
    file_id: int,
    guid: Optional[str] = None,
) -> Dict[str, Any]:
    """거래 흐름을 트리 구조로.

    v3.26.0_hotfix_010 (2026-05-14) 본부장님 본질 재작성:
      - 이전: tier 기반 트리 (mdd_namespace_colors 미등록 suffix 가 tier 99 로
              떨어지면 client 만 표시되는 본질 결함)
      - 이후: messages 의 from→to 관계 직접 사용 → tier 무관, 본질 충실

    트리 구성 알고리즘:
      1. messages 를 순회하며 from→to 부모-자식 관계 수집
      2. 같은 부모 아래 같은 자식이 여러 번 나오면 하나의 노드 (call_count 누적)
      3. client (또는 첫 호출자) 를 루트로
      4. 호출 순서 (first_seq) 유지

    진단을 위해 meta 에 _debug 필드 추가 - 본부장님 인계 #1 정면.
    """
    import logging
    log = logging.getLogger(__name__)

    diagram = extract_sequence_diagram(db, file_id, guid)
    lifelines = diagram["lifelines"]
    messages = diagram["messages"]
    meta = dict(diagram.get("meta", {}))

    log.info(
        "[FLOW-TREE] file_id=%s guid=%s lifelines=%d messages=%d",
        file_id, guid, len(lifelines), len(messages),
    )

    # 빈 데이터 처리
    if not lifelines:
        meta["_debug"] = "lifelines 추출 결과 없음 (statement_id 파싱 실패 또는 데이터 없음)"
        return {"tree": [], "meta": meta}

    # Lifeline 을 id 로 빠르게 조회
    lifeline_by_id: Dict[str, Dict[str, Any]] = {l["id"]: l for l in lifelines}

    # === 본질: messages 기반 부모→자식 관계 + 누적 통계 ===
    # parent_id → { child_id: {call_count, total_laptime_ms, first_seq} }
    edge_map: Dict[str, Dict[str, Dict[str, Any]]] = {}
    msg_count_by_target: Dict[str, int] = {}
    laptime_by_target: Dict[str, int] = {}

    for m in messages:
        from_id = m.get("from") or ""
        to_id = m.get("to") or ""
        if not from_id or not to_id:
            continue
        msg_count_by_target[to_id] = msg_count_by_target.get(to_id, 0) + 1
        if m.get("laptime_ms"):
            laptime_by_target[to_id] = laptime_by_target.get(to_id, 0) + int(m["laptime_ms"])

        # parent → child 관계
        children_map = edge_map.setdefault(from_id, {})
        if to_id in children_map:
            children_map[to_id]["call_count"] += 1
        else:
            children_map[to_id] = {
                "call_count": 1,
                "first_seq": m.get("seq", ""),
            }

    # === 루트 결정: messages 의 첫 from = 루트 ===
    # 일반적으로 'client', 없으면 처음 등장하는 from
    roots: List[str] = []
    if messages:
        first_from = messages[0].get("from")
        if first_from and first_from in lifeline_by_id:
            roots.append(first_from)

    # 메시지가 없거나 첫 from 이 없으면 → lifelines 중 가장 낮은 tier 의 첫 번째
    if not roots:
        sorted_lf = sorted(lifelines, key=lambda x: (x.get("tier", 99), x.get("first_seq", 0)))
        if sorted_lf:
            roots.append(sorted_lf[0]["id"])

    # === 트리 빌드 (순환 호출 방어) ===
    def build_node(lifeline_id: str, visited: set) -> Optional[Dict[str, Any]]:
        if lifeline_id in visited:
            # 순환 호출 - 깊이 제한
            return None
        visited = visited | {lifeline_id}

        lifeline = lifeline_by_id.get(lifeline_id)
        if not lifeline:
            return None

        node = dict(lifeline)
        node["message_count"] = msg_count_by_target.get(lifeline_id, 0)
        node["total_laptime_ms"] = laptime_by_target.get(lifeline_id, 0)

        # children = edge_map 의 자식들 (first_seq 순서)
        children_info = edge_map.get(lifeline_id, {})
        children_sorted = sorted(
            children_info.items(),
            key=lambda x: str(x[1].get("first_seq", "")),
        )
        children: List[Dict[str, Any]] = []
        for child_id, info in children_sorted:
            child_node = build_node(child_id, visited)
            if child_node:
                # 부모→자식 엣지의 호출 횟수
                child_node["edge_call_count"] = info["call_count"]
                children.append(child_node)
        node["children"] = children

        return node

    tree: List[Dict[str, Any]] = []
    for root_id in roots:
        node = build_node(root_id, set())
        if node:
            tree.append(node)

    # === 고아 노드 (트리에 포함 안 된 lifeline) 도 별도 표시 ===
    rendered_ids: set = set()
    def collect_ids(nodes):
        for n in nodes:
            rendered_ids.add(n["id"])
            collect_ids(n.get("children", []))
    collect_ids(tree)

    orphans = [l for l in lifelines if l["id"] not in rendered_ids]
    if orphans:
        log.warning(
            "[FLOW-TREE] %d orphan lifeline(s) not connected to any caller: %s",
            len(orphans), [o["id"] for o in orphans],
        )
        # 고아 노드들을 가상의 부모 아래로 묶지 않고 별도 루트로 추가
        for o in orphans:
            orphan_node = dict(o)
            orphan_node["message_count"] = msg_count_by_target.get(o["id"], 0)
            orphan_node["total_laptime_ms"] = laptime_by_target.get(o["id"], 0)
            orphan_node["children"] = []
            orphan_node["is_orphan"] = True
            tree.append(orphan_node)

    # === 진단 정보 (본부장님 인계 #1 정면) ===
    meta["_debug"] = {
        "lifeline_count": len(lifelines),
        "message_count": len(messages),
        "root_count": len(roots),
        "root_ids": roots,
        "tree_node_count": len(tree),
        "orphan_count": len(orphans),
        "tier_distribution": {
            str(t): sum(1 for l in lifelines if l.get("tier") == t)
            for t in sorted({l.get("tier", 99) for l in lifelines})
        },
        "unknown_tier_count": sum(1 for l in lifelines if l.get("tier", 99) == 99),
    }
    log.info("[FLOW-TREE] tree built: roots=%d orphans=%d", len(roots), len(orphans))

    return {"tree": tree, "meta": meta}
