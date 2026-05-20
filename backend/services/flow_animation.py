"""거래 재생 (Flow Animation) 데이터 추출.

v3.26.0_hotfix_007 본부장님 통찰:
  "사람이 출발해서 딱딱 거쳐 가면서 뭘했다 뭘했다.
   입력값도 알고 출력값도 아는데."

본부장님 자산 결합:
  1. mdd_extractor.extract_sequence_diagram - Lifeline 추출 (한글 포함)
  2. DebugLogParameter - 거래의 입력값 (REQ_BIZ) + 출력값 (RES_BIZ)
  3. DebugLogQuery - 각 step 의 SQL/테이블/응답시간
  4. ko_mapper - 변수명 한글 매핑

설계:
  GET /debug-logs/{file_id}/flow-animation?guid=xxx
    → {
      "steps": [
        {
          "step": 1,
          "from_lifeline": "client",
          "to_lifeline": "autoLinkLoangPbi",
          "from_ko": "외부 호출자",
          "to_ko": "오토대출연계 (호출단위)",
          "action": "inqAutoLinkLoangApl",
          "ko_action": "조회 오토 연계 대출 신청",
          "direction": "forward",  // forward / return
          "laptime_ms": 12,
          "inputs": [{"name": "고객번호", "value": "123456"}, ...],  // 첫 step 에만
          "outputs": [{"name": "승인", "value": "true"}, ...],       // 마지막 step 에만
          "primary_table": "CRAT_CUS_M",
          "ko_table": "고객 마스터",
          "trail_color": "#7F77DD"
        }
      ],
      "meta": {...}
    }
"""
from __future__ import annotations

import re
from typing import List, Dict, Any, Optional

from sqlalchemy.orm import Session
from sqlalchemy import or_

from models import DebugLogQuery, DebugLogFile, DebugLogParameter
from services.mdd_extractor import extract_sequence_diagram, parse_statement_id
from services.ko_mapper import translate_method, _KoMemo


# ============================================================
# 변수명 한글 매핑 - DebugLogParameter 의 name 컬럼 (예: 'cusNo' → '고객번호')
# ============================================================
def _translate_param_name(name: str, db: Session, memo: _KoMemo) -> str:
    """파라미터 이름을 한글로 변환. 매핑 실패 시 원문 반환."""
    if not name:
        return name
    ko = translate_method(name, db, memo)
    return ko or name


# ============================================================
# 1. 거래의 REQ_BIZ / RES_BIZ 파라미터 일괄 로드
# ============================================================
def _load_params_for_guid(
    db: Session,
    file_id: int,
    guid: Optional[str],
    db_ko: _KoMemo,
) -> Dict[str, List[Dict[str, str]]]:
    """거래의 입력/출력 파라미터 로드 + 한글 변환.

    Returns:
      {
        "inputs":  [{"name_en": "cusNo", "name_ko": "고객번호", "value": "123456"}, ...],
        "outputs": [{"name_en": "rsltCd", "name_ko": "결과코드", "value": "0000"}, ...],
      }
    """
    if not guid:
        # 전체 거래 모드 - 첫 거래의 파라미터 사용 (대표값)
        first_q = db.query(DebugLogQuery).filter(
            DebugLogQuery.file_id == file_id,
            DebugLogQuery.guid.isnot(None),
        ).order_by(DebugLogQuery.seq.asc()).first()
        if not first_q:
            return {"inputs": [], "outputs": []}
        guid = first_q.guid

    # REQ_BIZ / RES_BIZ 로드
    rows = db.query(DebugLogParameter).filter(
        DebugLogParameter.file_id == file_id,
        DebugLogParameter.guid == guid,
        DebugLogParameter.section.in_(["REQ_BIZ", "RES_BIZ", "TRAN_PARAMETER"]),
    ).order_by(DebugLogParameter.line_no.asc()).all()

    inputs: List[Dict[str, str]] = []
    outputs: List[Dict[str, str]] = []

    # 너무 많으면 처음 N개만 (UX 부담 방지)
    MAX_PER_SECTION = 12

    for r in rows:
        item = {
            "name_en": r.name,
            "name_ko": _translate_param_name(r.name, db, db_ko),
            "value": (r.value or "")[:200],  # value 너무 길면 잘림
        }
        if r.section in ("REQ_BIZ", "TRAN_PARAMETER"):
            if len(inputs) < MAX_PER_SECTION:
                inputs.append(item)
        elif r.section == "RES_BIZ":
            if len(outputs) < MAX_PER_SECTION:
                outputs.append(item)

    return {"inputs": inputs, "outputs": outputs}


# ============================================================
# 2. Sequence Diagram messages → animation steps 변환
# ============================================================
# 본부장님 4-tier 색상 (네임스페이스 색상 매핑과 정합)
_TIER_TRAIL_COLORS = {
    0: "#185FA5",  # client
    1: "#7F77DD",  # Pbi (보라)
    2: "#1D9E75",  # Cibi (청록)
    3: "#378ADD",  # Ebi (청)
    4: "#D85A30",  # Jebi (코랄)
    5: "#888780",  # Ei (회색)
    6: "#5F5E5A",  # code (회색)
}


def build_animation_steps(
    db: Session,
    file_id: int,
    guid: Optional[str] = None,
) -> Dict[str, Any]:
    """거래 재생 step 배열 생성.

    본부장님 자산 결합:
      - mdd_extractor: Lifeline 한글명 + tier 색상
      - DebugLogParameter: 실제 IN/OUT 값
      - DebugLogQuery: 각 step 의 응답시간/테이블
    """
    # 1) Sequence Diagram 데이터 (한글 매핑 포함)
    diagram = extract_sequence_diagram(db, file_id, guid)
    lifelines = diagram["lifelines"]
    messages = diagram["messages"]

    if not lifelines or not messages:
        return {
            "steps": [],
            "meta": diagram.get("meta", {}),
            "lifelines": [],
        }

    # 2) Lifeline 정보를 dict 로 변환 (id 로 조회)
    lifeline_by_id: Dict[str, Dict[str, Any]] = {}
    for l in lifelines:
        lifeline_by_id[l["id"]] = l

    # 3) REQ_BIZ / RES_BIZ 파라미터 로드
    db_ko = _KoMemo()
    params = _load_params_for_guid(db, file_id, guid, db_ko)
    inputs = params["inputs"]
    outputs = params["outputs"]

    # 4) Messages → steps 변환
    steps: List[Dict[str, Any]] = []
    for i, m in enumerate(messages):
        from_lf = lifeline_by_id.get(m["from"], {})
        to_lf = lifeline_by_id.get(m["to"], {})

        # tier 기반 trail 색상 (도착 객체 기준)
        to_tier = to_lf.get("tier", 99)
        trail_color = _TIER_TRAIL_COLORS.get(to_tier, "#888780")

        # 방향 - forward / return
        # 마지막 step 은 자동으로 return (응답)
        is_return = (i == len(messages) - 1) or m["action"] in ("RETURN",)
        direction = "return" if is_return else "forward"

        step = {
            "step": i + 1,
            "from_lifeline": m["from"],
            "to_lifeline": m["to"],
            "from_ko": from_lf.get("ko_name") or from_lf.get("label") or from_lf.get("name"),
            "to_ko": to_lf.get("ko_name") or to_lf.get("label") or to_lf.get("name"),
            "from_tier": from_lf.get("tier", 99),
            "to_tier": to_lf.get("tier", 99),
            "from_color": from_lf.get("color_hex", "#888780"),
            "to_color": to_lf.get("color_hex", "#888780"),
            "action": m.get("action") or "",
            "ko_action": m.get("ko_action") or "",
            "direction": direction,
            "trail_color": "#888780" if is_return else trail_color,  # 반환은 회색
            "laptime_ms": m.get("laptime_ms"),
            "primary_table": m.get("primary_table"),
            "ko_table": m.get("ko_table"),
            "ko_owner": m.get("ko_owner"),
            "ko_is_pii": m.get("ko_is_pii", False),
            "ko_is_encrypted": m.get("ko_is_encrypted", False),
        }

        # 첫 step (client → entry) 에 입력값
        if i == 0:
            step["inputs"] = inputs
        # 마지막 step (return) 에 출력값
        if i == len(messages) - 1:
            step["outputs"] = outputs

        steps.append(step)

    return {
        "steps": steps,
        "lifelines": lifelines,
        "meta": {
            **diagram.get("meta", {}),
            "total_steps": len(steps),
            "total_inputs": len(inputs),
            "total_outputs": len(outputs),
        },
    }
