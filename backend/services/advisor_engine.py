"""AI 분석 룰 엔진.

phase3_cache(operations + insights)를 입력으로 6개 룰 적용 → findings 생성.
DB에 AdvisorFinding으로 저장.
"""
import json as _json
import os as _os
import re as _re
from typing import List, Dict, Any, Optional
from datetime import datetime
from sqlalchemy.orm import Session

from models import AdvisorFinding, DebugLogFile, DebugLogOperation, DebugLogError


# 룰 디렉토리
_DIR_THIS = _os.path.dirname(_os.path.abspath(__file__))
_DIR_BACKEND = _os.path.dirname(_DIR_THIS)
RULES_DIR = _os.path.join(_DIR_BACKEND, "data", "advisor_rules")


def load_rules() -> List[Dict[str, Any]]:
    """data/advisor_rules/*.json 모두 로드."""
    rules = []
    if not _os.path.exists(RULES_DIR):
        print(f"[advisor_engine] 룰 디렉토리 없음: {RULES_DIR}")
        return rules
    
    for fname in sorted(_os.listdir(RULES_DIR)):
        if not fname.endswith(".json"):
            continue
        path = _os.path.join(RULES_DIR, fname)
        try:
            with open(path, "r", encoding="utf-8") as f:
                rule = _json.load(f)
            if rule.get("enabled", True):
                rules.append(rule)
        except Exception as e:
            print(f"[advisor_engine] 룰 로드 실패 {fname}: {e}")
    
    return rules


def _format_template(template: str, context: Dict[str, Any]) -> str:
    """간단한 {key} 치환 (str.format 보다 안전)."""
    if not template:
        return ""
    
    def _repl(m):
        key = m.group(1)
        val = context.get(key, f"{{{key}}}")
        return str(val)
    
    return _re.sub(r"\{(\w+)\}", _repl, template)


# v3.25.2 - 의미적 동등성 검사 (data_integrity 오탐 fix)
def _values_equal_semantically(a, b) -> bool:
    """공백/None/포맷 차이를 무시하고 의미가 같은지 비교.
    
    True (의미 동등):
      "abc"     == "abc "    (trailing space)
      "abc"     == " abc"    (leading space)
      "100"     == "100.0"   (숫자 포맷)
      "100"     == " 100 "   (양쪽 공백)
      None      == ""        (둘 다 빈 값)
      None      == "  "      (둘 다 빈 값)
      "Y"       == "Y"       (그대로)
      "abc\\r\\n" == "abc"     (줄바꿈 차이)
    
    False (의미 다름):
      "abc"     != "xyz"
      "100"     != "200"
      "Y"       != "N"
      "abc"     != "abcd"
    """
    # 둘 다 None/빈 값
    a_empty = a is None or (isinstance(a, str) and a.strip() == "")
    b_empty = b is None or (isinstance(b, str) and b.strip() == "")
    if a_empty and b_empty:
        return True
    if a_empty != b_empty:
        return False  # 한쪽만 빈 값 → 다름
    
    # 양쪽 다 값 있음 - 정규화
    a_s = str(a).strip().replace("\r\n", "\n").replace("\r", "\n")
    b_s = str(b).strip().replace("\r\n", "\n").replace("\r", "\n")
    
    # 문자열 직접 비교 (정규화 후)
    if a_s == b_s:
        return True
    
    # 숫자 정규화 시도 ("100" == "100.0" == "1e2" == " 100 ")
    try:
        return float(a_s) == float(b_s)
    except (ValueError, TypeError):
        pass
    
    # 그 외 다름
    return False


# v3.25.2 - section 정확 매칭 (in/out 분류 오탐 fix)
def _classify_section(section: str) -> str:
    """section 문자열을 'in' / 'out' / 'other'로 분류.
    
    이전 (v3.25.0): "IN" in section → "INOUT", "INSERT" 같은 단어도 매칭됨
    개선 (v3.25.2): 단어 경계로 매칭, 명시 토큰 우선
    """
    if not section:
        return "other"
    s = section.upper().strip()
    
    # 명시 토큰 (정확히 끝나는 패턴)
    OUT_TOKENS = {"LDATA_OUT", "OUTPUT", "OUT", "RES", "RESULT", "RESPONSE", "RSP", "RSPS"}
    IN_TOKENS = {"LDATA_IN", "INPUT", "IN", "REQ", "REQUEST"}
    
    if s in OUT_TOKENS:
        return "out"
    if s in IN_TOKENS:
        return "in"
    
    # 끝나는 패턴 (LDATA_OUT, MULTIDATA_OUT 등)
    for tok in ("_OUT", "_RESULT", "_RES", "_RSP", "_RSPS", "_RESPONSE"):
        if s.endswith(tok):
            return "out"
    for tok in ("_IN", "_REQ", "_REQUEST", "_INPUT"):
        if s.endswith(tok):
            return "in"
    
    return "other"


# ============================================================
# 룰별 적용 함수 - 각각 phase3_data를 받아 findings 리스트 반환
# ============================================================

def _apply_n_plus_one(rule: dict, phase3_data: dict) -> List[Dict[str, Any]]:
    """N+1 쿼리 - insights.n_plus_1 활용 (Phase-III가 이미 계산).
    
    v3.25.4 - sql_signature 활용 (Phase-III router의 N+1 계산 fix와 함께):
      - 같은 자바 메서드라도 다른 SQL이면 다른 N+1 후보로 분리됨
      - 채번/dual SQL은 Phase-III에서 이미 제외됨
      - sql_signature가 있으면 description에 표시 (어느 SQL이 N+1인지 명확화)
    """
    findings = []
    insights = phase3_data.get("insights", {})
    n_plus_1 = insights.get("n_plus_1", [])
    operations = phase3_data.get("operations", [])
    
    min_count = rule.get("trigger", {}).get("min_count", 5)
    
    for n in n_plus_1:
        count = n.get("count", 0)
        if count < min_count:
            continue
        
        # 호출 위치 + 누적 시간 집계
        call_sites = []
        total_ms = 0
        for op in operations:
            if (op.get("operation_name") == n.get("operation_name") and
                op.get("java_method") == n.get("java_method")):
                call_sites.append({
                    "seq": op.get("seq"),
                    "duration_ms": op.get("duration_ms") or 0,
                    "depth": op.get("depth"),
                })
                total_ms += op.get("duration_ms") or 0
        
        # v3.25.4 - sql_signature 표시 (어느 SQL이 N+1인지)
        sql_sig = n.get("sql_signature")
        sql_desc = ""
        if sql_sig:
            if sql_sig.startswith("sid:"):
                sql_desc = f" [SQL ID: {sql_sig[4:]}]"
            elif sql_sig.startswith("sql:"):
                sql_short = sql_sig[4:][:80]  # SQL 본문 80자만
                sql_desc = f" [SQL: {sql_short}...]" if len(sql_sig) > 84 else f" [SQL: {sql_short}]"
        
        ctx = {
            "operation_name": n.get("operation_name") or "(unnamed)",
            "java_method": n.get("java_method") or "",
            "count": count,
            "total_ms": total_ms,
            "call_sites_seq": ", ".join(str(s["seq"]) for s in call_sites[:10]),
            "sql_signature": sql_sig or "",
            "sql_desc": sql_desc,
        }
        
        # title에 sql_desc 추가 (어느 SQL인지 명시)
        title = _format_template(rule["title_template"], ctx)
        if sql_desc and "{sql_desc}" not in rule.get("title_template", ""):
            title += sql_desc
        
        # description에 SQL signature 정보 prepend
        description = _format_template(rule["description_template"], ctx)
        if sql_sig:
            description = f"호출된 SQL: {sql_sig}\n\n" + description
        
        findings.append({
            "rule_id": rule["id"],
            "severity": rule["severity"],
            "category": rule["category"],
            "title": title,
            "description": description,
            "recommendation": _format_template(rule["recommendation_template"], ctx),
            "evidence": {
                "operation_name": ctx["operation_name"],
                "java_method": ctx["java_method"],
                "sql_signature": sql_sig,  # v3.25.4
                "count": count,
                "total_ms": total_ms,
                "call_sites": call_sites,
            },
        })
    
    return findings


def _apply_hotspot(rule: dict, phase3_data: dict) -> List[Dict[str, Any]]:
    """성능 핫스팟 - duration_ms 임계값 초과."""
    findings = []
    operations = phase3_data.get("operations", [])
    threshold = rule.get("trigger", {}).get("duration_ms_min", 500)
    
    # SQL 핫스팟 테이블 (참고용)
    insights = phase3_data.get("insights", {})
    sql_hotspots_by_table = {h["table"]: h for h in insights.get("sql_hotspots", [])}
    
    for op in operations:
        dur = op.get("duration_ms") or 0
        if dur < threshold:
            continue
        
        related = op.get("related_queries", [])
        sql_total_ms = sum((q.get("laptime_ms") or 0) for q in related)
        
        # 가장 오래 걸린 테이블
        top_sql_table = ""
        if related:
            top_q = max(related, key=lambda q: (q.get("laptime_ms") or 0))
            top_sql_table = top_q.get("primary_table") or "(?)"
        
        ctx = {
            "seq": op.get("seq"),
            "operation_name": op.get("operation_name") or "(unnamed)",
            "java_method": op.get("java_method") or "",
            "duration_ms": dur,
            "sql_count": len(related),
            "sql_total_ms": sql_total_ms,
            "top_sql_table": top_sql_table,
        }
        
        findings.append({
            "rule_id": rule["id"],
            "severity": rule["severity"],
            "category": rule["category"],
            "title": _format_template(rule["title_template"], ctx),
            "description": _format_template(rule["description_template"], ctx),
            "recommendation": _format_template(rule["recommendation_template"], ctx),
            "evidence": {
                "seq": ctx["seq"],
                "operation_name": ctx["operation_name"],
                "java_method": ctx["java_method"],
                "duration_ms": dur,
                "sql_count": len(related),
                "sql_total_ms": sql_total_ms,
                "top_sql_table": top_sql_table,
                "depth": op.get("depth"),
            },
        })
    
    # 너무 많으면 상위 N건만
    findings.sort(key=lambda f: -f["evidence"]["duration_ms"])
    return findings[:10]


def _apply_large_payload(rule: dict, phase3_data: dict, db: Session, file_id: int) -> List[Dict[str, Any]]:
    """큰 결과셋 - multidata.total_rows 임계값.
    
    v3.25.6 본질 fix - N+1 쿼리 제거:
      이전: for op in candidates: db.query(...).all()  ← N번 쿼리 (100MB+ 파일에서 30초+)
      이후: 전체 line 범위로 1번 쿼리 → 메모리에서 sweep-line으로 op 매핑
    """
    findings = []
    operations = phase3_data.get("operations", [])
    threshold = rule.get("trigger", {}).get("row_count_min", 500)
    
    # multidata_count > 0인 op만 자세히 봄
    candidates = [op for op in operations if (op.get("multidata_count") or 0) > 0]
    
    if not candidates:
        return findings
    
    from models import DebugLogParameter
    
    # v3.25.6 - line 범위가 있는 candidate만
    valid_cands = [op for op in candidates if op.get("start_line") and op.get("end_line")]
    if not valid_cands:
        return findings
    
    # 전체 line 범위 (min ~ max) 한 번에 조회
    min_line = min(op["start_line"] for op in valid_cands)
    max_line = max(op["end_line"] for op in valid_cands)
    
    all_rows = db.query(DebugLogParameter).filter(
        DebugLogParameter.file_id == file_id,
        DebugLogParameter.section == "MULTIDATA",
        DebugLogParameter.line_no >= min_line,
        DebugLogParameter.line_no <= max_line,
    ).all()
    
    if not all_rows:
        return findings
    
    # row를 line_no 기준으로 정렬 (sweep-line)
    all_rows.sort(key=lambda r: r.line_no or 0)
    # candidate op도 start_line 정렬
    valid_cands.sort(key=lambda op: op["start_line"])
    
    # sweep-line 매핑: 각 row의 line_no가 어느 op 범위 안에 있는지
    for row in all_rows:
        line_no = row.line_no or 0
        # 메모리 매핑 - 작은 N에서는 선형 탐색이 충분
        owner_op = None
        for op in valid_cands:
            if op["start_line"] <= line_no <= op["end_line"]:
                owner_op = op
                break
        if not owner_op:
            continue
        
        try:
            md = _json.loads(row.value or "{}")
        except Exception:
            continue
        total_rows = md.get("total_rows") or len(md.get("rows") or [])
        if total_rows < threshold:
            continue
        
        ctx = {
            "seq": owner_op.get("seq"),
            "operation_name": owner_op.get("operation_name") or "(unnamed)",
            "label": md.get("label") or row.name or "(unnamed)",
            "row_count": total_rows,
            "line_no": row.line_no,
        }
        
        findings.append({
            "rule_id": rule["id"],
            "severity": rule["severity"],
            "category": rule["category"],
            "title": _format_template(rule["title_template"], ctx),
            "description": _format_template(rule["description_template"], ctx),
            "recommendation": _format_template(rule["recommendation_template"], ctx),
            "evidence": ctx,
        })
    
    findings.sort(key=lambda f: -f["evidence"]["row_count"])
    return findings[:10]


def _apply_data_integrity(rule: dict, phase3_data: dict, db: Session, file_id: int) -> List[Dict[str, Any]]:
    """입력/결과 변수 값 불일치 - 같은 op의 LDATA_IN과 LDATA_OUT 비교.
    
    v3.25.2 fix:
      - 공백/None/숫자 포맷 차이는 같다고 판정 (오탐 방지)
      - section 분류를 정확 매칭으로 (IN_TOKENS / OUT_TOKENS)
    
    v3.25.6 본질 fix - N+1 쿼리 제거:
      이전: for op in candidates[:50]: db.query(...).all()  ← 최대 50번 쿼리
      이후: 전체 line 범위로 1번 쿼리 → 메모리에서 op별 분류
    
    v3.25.7 - 한쪽만 빈 값 처리 옵션 추가:
      개발자 피드백: "한 컴포넌트가 입력은 받지만 출력에 같은 변수를 안 채우는 건 정상"
      예: IN entco_ym=201804 / OUT entco_ym=(빈 값) - 검증/조회만 하는 컴포넌트는 거의 당연
      
      trigger.skip_one_side_empty (기본 true):
        true  - 한쪽이라도 비어있으면 비교 안 함 (오탐 방지)
        false - 옛 동작 (한쪽만 빈 값도 finding 생성)
    
    /operations 응답에 params_in/out 본문이 없으므로 DB 직접 조회.
    """
    findings = []
    operations = phase3_data.get("operations", [])
    trigger = rule.get("trigger", {})
    exclude = set(trigger.get("exclude_vars", []))
    # v3.25.7 - 한쪽만 빈 값 무시 옵션 (기본 true)
    skip_one_side_empty = trigger.get("skip_one_side_empty", True)
    
    from models import DebugLogParameter
    
    # IN/OUT 둘 다 있는 op만 검사
    candidates = [op for op in operations
                  if (op.get("params_in_count") or 0) > 0
                  and (op.get("params_out_count") or 0) > 0]
    
    # v3.25.6 - line 범위 있는 candidate만 (상위 50개)
    valid_cands = [op for op in candidates[:50] 
                   if op.get("start_line") and op.get("end_line")]
    if not valid_cands:
        return findings
    
    # 전체 line 범위 한 번에 조회 (N+1 → 1)
    min_line = min(op["start_line"] for op in valid_cands)
    max_line = max(op["end_line"] for op in valid_cands)
    
    all_rows = db.query(DebugLogParameter).filter(
        DebugLogParameter.file_id == file_id,
        DebugLogParameter.line_no >= min_line,
        DebugLogParameter.line_no <= max_line,
    ).all()
    
    if not all_rows:
        return findings
    
    # row를 line_no 순으로 정렬 + op는 start_line 정렬
    all_rows.sort(key=lambda r: r.line_no or 0)
    valid_cands.sort(key=lambda op: op["start_line"])
    
    # 각 op별로 in_vals / out_vals 메모리 매핑
    op_data: Dict[int, Dict[str, Any]] = {}
    for op in valid_cands:
        op_data[op["seq"]] = {"op": op, "in_vals": {}, "out_vals": {}}
    
    for row in all_rows:
        line_no = row.line_no or 0
        # owner op 찾기 (선형 탐색 - candidates 50 이하라 OK)
        owner_seq = None
        for op in valid_cands:
            if op["start_line"] <= line_no <= op["end_line"]:
                owner_seq = op["seq"]
                break
        if owner_seq is None:
            continue
        
        name_lower = (row.name or "").lower()
        if any(ex in name_lower for ex in exclude):
            continue
        
        kind = _classify_section(row.section or "")
        if kind == "in":
            op_data[owner_seq]["in_vals"][row.name] = row.value
        elif kind == "out":
            op_data[owner_seq]["out_vals"][row.name] = row.value
    
    # op별 비교 (메모리에서)
    for seq, data in op_data.items():
        op = data["op"]
        in_vals = data["in_vals"]
        out_vals = data["out_vals"]
        
        for var_name in set(in_vals.keys()) & set(out_vals.keys()):
            in_v = in_vals[var_name]
            out_v = out_vals[var_name]
            
            if _values_equal_semantically(in_v, out_v):
                continue
            
            # v3.25.7 - 한쪽이 비어있으면 비교 무의미 (개발자 피드백)
            #   "IN: 201804 / OUT: (빈 값)" 같은 케이스는 검증/조회 컴포넌트의 정상 흐름
            #   기본 true (skip), 룰 JSON에서 false로 바꿔 옛 동작 가능
            if skip_one_side_empty:
                in_empty = in_v is None or (isinstance(in_v, str) and in_v.strip() == "")
                out_empty = out_v is None or (isinstance(out_v, str) and out_v.strip() == "")
                if in_empty != out_empty:
                    continue   # 한쪽만 빈 값 - finding 안 만듦
            
            ctx = {
                "seq": op.get("seq"),
                "operation_name": op.get("operation_name") or "(unnamed)",
                "var_name": var_name,
                "in_value": str(in_v if in_v is not None else "")[:100],
                "out_value": str(out_v if out_v is not None else "")[:100],
            }
            
            findings.append({
                "rule_id": rule["id"],
                "severity": rule["severity"],
                "category": rule["category"],
                "title": _format_template(rule["title_template"], ctx),
                "description": _format_template(rule["description_template"], ctx),
                "recommendation": _format_template(rule["recommendation_template"], ctx),
                "evidence": ctx,
            })
    
    return findings[:20]  # 상위 20건


def _apply_debug_marker(rule: dict, phase3_data: dict, db: Session, file_id: int) -> List[Dict[str, Any]]:
    """디버그 마커 - marker_cache 활용.
    
    v3.24.5d에서 만든 marker_cache 디스크 파일을 활용.
    각 패턴별로 카운트 + sweep-line으로 owner op 매핑.
    """
    findings = []
    patterns = rule.get("trigger", {}).get("patterns", [])
    min_count = rule.get("trigger", {}).get("min_count", 3)
    
    if not patterns:
        return findings
    
    # marker_cache 파일 경로
    file_obj = db.query(DebugLogFile).filter(DebugLogFile.id == file_id).first()
    if not file_obj or not file_obj.file_path:
        return findings
    
    file_dir = _os.path.dirname(file_obj.file_path)
    cache_path = _os.path.join(_os.path.dirname(file_dir), "marker_cache", f"{file_id}.txt")
    
    # 캐시 없으면 스킵 (v3.24.5d 한 번이라도 마커 검색 안 했으면 캐시 없음)
    if not _os.path.exists(cache_path):
        return findings
    
    # 패턴별 카운트
    pattern_counts: Dict[str, int] = {}
    pattern_lines: Dict[str, list] = {}
    
    try:
        with open(cache_path, "r", encoding="utf-8") as f:
            for line_no, line in enumerate(f, 1):
                for p in patterns:
                    if p in line:
                        pattern_counts[p] = pattern_counts.get(p, 0) + 1
                        if len(pattern_lines.setdefault(p, [])) < 5:
                            pattern_lines[p].append({
                                "line_no": line_no,
                                "snippet": line.rstrip("\n").strip()[:150],
                            })
    except Exception as e:
        print(f"[advisor:debug_marker] 캐시 읽기 실패: {e}")
        return findings
    
    operations = phase3_data.get("operations", [])
    
    for pattern, count in pattern_counts.items():
        if count < min_count:
            continue
        
        # 해당 패턴이 어느 op들에 박혀있는지 (sweep-line 단순화)
        affected_seqs = set()
        for sample in pattern_lines.get(pattern, []):
            ln = sample["line_no"]
            for op in operations:
                if (op.get("start_line") and op.get("end_line")
                    and op["start_line"] <= ln <= op["end_line"]):
                    affected_seqs.add(op["seq"])
                    break
        
        affected_names = []
        for op in operations:
            if op["seq"] in affected_seqs:
                name = op.get("operation_name") or f"#{op['seq']}"
                if name not in affected_names:
                    affected_names.append(name)
        
        ctx = {
            "marker_pattern": pattern,
            "count": count,
            "affected_components": ", ".join(affected_names[:5]) or "(미식별)",
            "sample_lines": pattern_lines.get(pattern, []),
        }
        
        findings.append({
            "rule_id": rule["id"],
            "severity": rule["severity"],
            "category": rule["category"],
            "title": _format_template(rule["title_template"], ctx),
            "description": _format_template(rule["description_template"], ctx),
            "recommendation": _format_template(rule["recommendation_template"], ctx),
            "evidence": ctx,
        })
    
    return findings


def _apply_failed_then_continue(rule: dict, phase3_data: dict) -> List[Dict[str, Any]]:
    """실패 후 후속 - result_status=false 후 같은 부모 안에서 다른 op 실행."""
    findings = []
    operations = phase3_data.get("operations", [])
    
    # parent_seq → children 인덱스
    children_by_parent: Dict[int, list] = {}
    for op in operations:
        if op.get("parent_seq") is not None:
            children_by_parent.setdefault(op["parent_seq"], []).append(op)
    
    # 각 부모 안의 자식들 순회 - 실패 op 다음 op 있는지
    for parent_seq, children in children_by_parent.items():
        kids_sorted = sorted(children, key=lambda x: x.get("seq", 0))
        for i, kid in enumerate(kids_sorted):
            if kid.get("result_status") != "false":
                continue
            # 다음 형제 있나
            for next_kid in kids_sorted[i+1:]:
                # 같은 부모 안의 후속
                parent_op = next((o for o in operations if o.get("seq") == parent_seq), None)
                
                ctx = {
                    "failed_seq": kid.get("seq"),
                    "failed_op": kid.get("operation_name") or "(unnamed)",
                    "result_label": kid.get("result_label") or "false",
                    "next_seq": next_kid.get("seq"),
                    "next_op": next_kid.get("operation_name") or "(unnamed)",
                    "parent_op": parent_op.get("operation_name") if parent_op else "",
                }
                
                findings.append({
                    "rule_id": rule["id"],
                    "severity": rule["severity"],
                    "category": rule["category"],
                    "title": _format_template(rule["title_template"], ctx),
                    "description": _format_template(rule["description_template"], ctx),
                    "recommendation": _format_template(rule["recommendation_template"], ctx),
                    "evidence": ctx,
                })
                break  # 첫 후속만
    
    return findings[:10]


# ============================================================
# 디스패처
# ============================================================

# v3.25.3 - Exception 발생 룰 (DebugLogError 테이블 활용)
def _apply_exception_raised(rule: dict, phase3_data: dict, db: Session, file_id: int) -> List[Dict[str, Any]]:
    """DebugLogError 테이블의 Exception을 분석.
    
    본부장님 환경 정확 반영:
      - "Exception Skip 처리합니다" = 의도된 비즈니스 처리 → info (또는 제외)
      - LBizException, ORA-xxxx, Java Exception 등 = 진짜 실패 → critical
      - 같은 error_code 반복 = 재시도/체인 → 더 critical
    
    DebugLogError 모델 필드 활용:
      error_type   : ORA / JAVA_EXCEPTION / SQL_EXCEPTION / OTHER
      error_code   : ORA-12899, BCSL000681 등
      error_message: 메시지 본문
      severity     : CRITICAL / ERROR / WARN / INFO (파서가 이미 분류)
      java_method  : 발생 위치
      line_no      : 로그 파일 라인
    """
    findings = []
    operations = phase3_data.get("operations", [])
    
    skip_patterns = rule.get("trigger", {}).get("skip_patterns", [])
    min_count = rule.get("trigger", {}).get("min_count", 1)
    
    # DebugLogError 전체 조회
    errors = db.query(DebugLogError).filter(
        DebugLogError.file_id == file_id
    ).order_by(DebugLogError.line_no).all()
    
    if not errors:
        return []
    
    # Skip vs Real 분리
    skip_errors = []
    real_errors = []
    for e in errors:
        msg = (e.error_message or "")
        is_skip = any(p in msg for p in skip_patterns)
        if is_skip:
            skip_errors.append(e)
        else:
            real_errors.append(e)
    
    if len(real_errors) < min_count:
        # 진짜 Exception 없으면 finding 안 생성 (Skip만 있는 경우)
        return []
    
    # 유형별 그룹화 (error_type + error_code 조합)
    by_type: Dict[str, int] = {}
    by_code: Dict[str, int] = {}
    for e in real_errors:
        et = e.error_type or "OTHER"
        ec = e.error_code or ""
        key = f"{et}[{ec}]" if ec else et
        by_type[key] = by_type.get(key, 0) + 1
        if ec:
            by_code[ec] = by_code.get(ec, 0) + 1
    
    # 가장 많이 발생한 유형
    top_type_entry = max(by_type.items(), key=lambda x: x[1]) if by_type else ("Exception", 0)
    top_type = top_type_entry[0]
    
    # owner op 매핑 (sweep-line 단순화 - 첫 5개만)
    affected_ops: List[str] = []
    seen_ops = set()
    for e in real_errors[:10]:
        if not e.line_no:
            continue
        for op in operations:
            if (op.get("start_line") and op.get("end_line")
                and op["start_line"] <= e.line_no <= op["end_line"]):
                name = op.get("operation_name") or f"#{op['seq']}"
                if name not in seen_ops:
                    affected_ops.append(name)
                    seen_ops.add(name)
                break
    
    # severity 결정
    # - 파서가 CRITICAL로 분류한 게 있으면 critical
    # - 같은 error_code가 3회 이상 반복되면 critical (재시도/체인)
    # - 그 외는 룰 default (warning)
    has_parser_critical = any((e.severity or "").upper() == "CRITICAL" for e in real_errors)
    has_repeated = any(c >= 3 for c in by_code.values())
    has_lbiz_or_ora = any((e.error_type or "") in ("ORA", "JAVA_EXCEPTION", "SQL_EXCEPTION") for e in real_errors)
    
    if has_parser_critical or has_repeated or has_lbiz_or_ora:
        sev = "critical"
    else:
        sev = rule.get("severity", "warning")
    
    # breakdown 텍스트 생성
    breakdown_lines = []
    for key, cnt in sorted(by_type.items(), key=lambda x: -x[1]):
        # 메시지 샘플 (첫 1건)
        sample = next((e.error_message for e in real_errors
                       if (f"{e.error_type}[{e.error_code}]" == key
                           or (not e.error_code and e.error_type == key))
                       and e.error_message), "")
        sample_short = (sample[:100] + "...") if len(sample or "") > 100 else (sample or "")
        breakdown_lines.append(f"  • {key}: {cnt}건 — {sample_short}")
    breakdown = "\n".join(breakdown_lines)
    
    # 제목 - 단일 vs 다수 케이스
    if len(real_errors) == 1:
        title_summary = f"Exception 1건: {top_type}"
    elif len(by_type) == 1:
        title_summary = f"{top_type} {len(real_errors)}회 발생"
    else:
        title_summary = f"Exception {len(real_errors)}건 ({len(by_type)}종)"
    
    # 첫 발생 라인
    first_line = real_errors[0].line_no or 0
    
    ctx = {
        "title_summary": title_summary,
        "real_count": len(real_errors),
        "skip_count": len(skip_errors),
        "breakdown": breakdown,
        "by_type": by_type,
        "top_type": top_type,
        "affected_components": ", ".join(affected_ops[:5]) or "(미식별)",
        "first_line": first_line,
    }
    
    findings.append({
        "rule_id": rule["id"],
        "severity": sev,  # 동적으로 결정
        "category": rule["category"],
        "title": _format_template(rule["title_template"], ctx),
        "description": _format_template(rule["description_template"], ctx),
        "recommendation": _format_template(rule["recommendation_template"], ctx),
        "evidence": {
            "real_count": len(real_errors),
            "skip_count": len(skip_errors),
            "by_type": by_type,
            "by_code": by_code,
            "first_line": first_line,
            "first_messages": [
                {"line_no": e.line_no, "type": e.error_type, "code": e.error_code,
                 "message": (e.error_message or "")[:200],
                 "java_method": e.java_method, "java_line": e.java_line}
                for e in real_errors[:5]
            ],
            "skip_messages": [
                {"line_no": e.line_no, "message": (e.error_message or "")[:150]}
                for e in skip_errors[:3]
            ],
            "affected_components": affected_ops,
        },
    })
    
    # 추가 finding: Skip만 따로 info 등급으로 (옵션)
    # - skip_count가 많으면 (5건 이상) 별도 안내
    if len(skip_errors) >= 5:
        skip_ctx = {
            "skip_count": len(skip_errors),
            "first_skip_line": skip_errors[0].line_no or 0,
        }
        findings.append({
            "rule_id": rule["id"],
            "severity": "info",
            "category": rule["category"],
            "title": f"의도된 Exception Skip 처리 {len(skip_errors)}건",
            "description": (f"{len(skip_errors)}건의 'Exception Skip 처리' 메시지가 발견되었습니다. "
                            f"비즈니스 의도된 처리이므로 정상이지만, 너무 많이 발생하면 검토 필요."),
            "recommendation": "1. Skip 처리 위치 확인 (catch 블록의 의도성)\n"
                              "2. 정말 모두 의도된 것인지, 일부는 제대로 핸들링 필요한지 점검",
            "evidence": {
                "skip_count": len(skip_errors),
                "first_skip_line": skip_errors[0].line_no or 0,
                "samples": [
                    {"line_no": e.line_no, "message": (e.error_message or "")[:150]}
                    for e in skip_errors[:5]
                ],
            },
        })
    
    return findings


_RULE_FUNCS = {
    "operation_repeat": _apply_n_plus_one,
    "duration_threshold": _apply_hotspot,
    "multidata_size": _apply_large_payload,
    "value_mismatch": _apply_data_integrity,
    "debug_marker": _apply_debug_marker,
    "failed_then_continued": _apply_failed_then_continue,
    "debug_log_error": _apply_exception_raised,  # v3.25.3
}


def analyze_file(file_id: int, db: Session, phase3_data: Optional[dict] = None) -> List[AdvisorFinding]:
    """파일 1개에 대해 모든 룰 적용 → AdvisorFinding ORM 객체 리스트 (저장 전).
    
    Args:
      file_id: DebugLogFile.id
      db: SQLAlchemy session
      phase3_data: phase3_cache 파싱된 dict (None이면 캐시에서 로드)
    
    Returns:
      AdvisorFinding 리스트 (db에 추가는 호출자 책임)
    """
    file_obj = db.query(DebugLogFile).filter(DebugLogFile.id == file_id).first()
    if not file_obj:
        return []
    
    # phase3_cache 로드 (v3.24.5a 캐시 활용)
    if phase3_data is None:
        if not file_obj.phase3_cache:
            print(f"[advisor] file={file_id} phase3_cache 없음 - Phase-III 분석 먼저 필요")
            return []
        try:
            phase3_data = _json.loads(file_obj.phase3_cache)
        except Exception as e:
            print(f"[advisor] file={file_id} phase3_cache 파싱 실패: {e}")
            return []
    
    rules = load_rules()
    if not rules:
        return []
    
    all_findings = []
    
    for rule in rules:
        trigger_type = rule.get("trigger", {}).get("type")
        func = _RULE_FUNCS.get(trigger_type)
        if not func:
            continue
        
        try:
            # 룰 함수마다 인자 다름 (db/file_id 필요한 것 vs 아닌 것)
            # v3.25.3 - debug_log_error 추가
            if trigger_type in ("multidata_size", "value_mismatch", "debug_marker", "debug_log_error"):
                rule_findings = func(rule, phase3_data, db, file_id)
            else:
                rule_findings = func(rule, phase3_data)
        except Exception as e:
            print(f"[advisor] rule={rule['id']} 실행 실패: {type(e).__name__}: {e}")
            continue
        
        for fd in rule_findings:
            finding = AdvisorFinding(
                file_id=file_id,
                rule_id=fd["rule_id"],
                severity=fd["severity"],
                category=fd["category"],
                title=fd["title"],
                description=fd.get("description", ""),
                recommendation=fd.get("recommendation", ""),
                evidence_json=_json.dumps(fd.get("evidence", {}), ensure_ascii=False),
            )
            all_findings.append(finding)
    
    return all_findings


def calc_health_score(findings: List[dict]) -> int:
    """거래 헬스 점수 (0~100) - findings에서 계산.
    
    severity 가중치:
      critical: -15
      warning:  -5
      info:     -1
    
    하한 0, 상한 100.
    """
    score = 100
    weights = {"critical": -15, "warning": -5, "info": -1}
    for f in findings:
        score += weights.get(f.get("severity", "info"), -1)
    return max(0, min(100, score))
