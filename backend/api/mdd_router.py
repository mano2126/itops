"""MDD (Model-Driven Documentation) REST API.

v3.26.0 본부장님 통찰 - 개발자 필살기 3종.

엔드포인트 (loadTabData 패턴 정합):
  GET /api/debug-logs/{file_id}/mdd[?guid=xxx]
  GET /api/debug-logs/{file_id}/flow[?guid=xxx]
  GET /api/debug-logs/{file_id}/index-advisor
  GET /api/debug-logs/{file_id}/guids   (GUID 목록 - MDD/flow 선택 드롭다운용)
  POST /api/debug-logs/{file_id}/mdd/ai-summary  (qwen 호출 - 본부장님 클릭 시에만)
  GET /api/mdd/namespace-colors                  (네임스페이스 색상 관리용)
"""
import json as _json
from typing import Optional
from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from core.database import get_db
from core.auth import get_current_user
from core.ollama_client import OllamaClient
from models import DebugLogQuery, DebugLogFile, User, SystemSetting
from models.mdd_namespace_color import MddNamespaceColor

from services.mdd_extractor import (
    extract_sequence_diagram,
    extract_flow_tree,
)
from services.index_advisor import advise_indexes


# v3.26.0 - debug_log_router 의 prefix /api/debug-logs 와 동기화
router = APIRouter(prefix="/api/debug-logs", tags=["mdd"])

# 네임스페이스 색상 관리는 별도 router
ns_router = APIRouter(prefix="/api/mdd", tags=["mdd-namespace"])


# ============================================================
# 1. Sequence Diagram (MDD)
# ============================================================
@router.get("/{file_id}/mdd")
def get_mdd_sequence(
    file_id: int,
    guid: Optional[str] = Query(None, description="특정 거래 GUID (없으면 전체)"),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """디버그 파일의 한 거래에 대한 Sequence Diagram JSON 반환.

    프론트엔드 MddSequenceDiagram.tsx 가 이 데이터로 SVG 렌더링.
    """
    f = db.query(DebugLogFile).filter(DebugLogFile.id == file_id).first()
    if not f:
        raise HTTPException(404, "파일 없음")

    diagram = extract_sequence_diagram(db, file_id, guid)
    return diagram


# ============================================================
# 2. 거래 흐름 트리 (Flow)
# ============================================================
@router.get("/{file_id}/flow")
def get_flow_tree(
    file_id: int,
    guid: Optional[str] = Query(None),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """거래 흐름을 트리 구조로."""
    f = db.query(DebugLogFile).filter(DebugLogFile.id == file_id).first()
    if not f:
        raise HTTPException(404, "파일 없음")

    return extract_flow_tree(db, file_id, guid)


# ============================================================
# 3. 인덱스 권고 (Index Advisor)
# ============================================================
@router.get("/{file_id}/index-advisor")
def get_index_advisor(
    file_id: int,
    min_priority: str = Query("low", description="critical/high/medium/low"),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """파일의 BadQuery 들을 묶어 인덱스/SP 권고."""
    f = db.query(DebugLogFile).filter(DebugLogFile.id == file_id).first()
    if not f:
        raise HTTPException(404, "파일 없음")

    return advise_indexes(db, file_id, min_priority=min_priority)


# ============================================================
# 4. GUID 목록 (드롭다운용)
# ============================================================
@router.get("/{file_id}/guids")
def get_guids(
    file_id: int,
    limit: int = Query(200, ge=1, le=2000),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """파일의 거래 GUID 목록 + 각 GUID 의 메시지 수.

    MDD/flow 탭의 GUID 선택 드롭다운용.
    """
    f = db.query(DebugLogFile).filter(DebugLogFile.id == file_id).first()
    if not f:
        raise HTTPException(404, "파일 없음")

    # GUID 별 쿼리 카운트 (DebugLogQuery 에 guid 필드 가정)
    from sqlalchemy import func
    rows = (
        db.query(
            DebugLogQuery.guid,
            func.count(DebugLogQuery.id).label("query_count"),
            func.sum(DebugLogQuery.laptime_ms).label("total_laptime"),
            func.min(DebugLogQuery.timestamp).label("first_ts"),
            func.min(DebugLogQuery.service_id).label("service_id"),
        )
        .filter(DebugLogQuery.file_id == file_id, DebugLogQuery.guid.isnot(None))
        .group_by(DebugLogQuery.guid)
        .order_by(func.min(DebugLogQuery.seq).asc())
        .limit(limit)
        .all()
    )

    # v3.26.0_hotfix_005 - 각 GUID 의 첫 statement_id 로 비즈니스 의미 추정
    from services.ko_mapper import infer_business_meaning, _KoMemo
    memo = _KoMemo()

    items = []
    for r in rows:
        # 각 GUID 의 첫 5개 statement_id 만 lookup
        first_stmts = db.query(DebugLogQuery.statement_id).filter(
            DebugLogQuery.file_id == file_id,
            DebugLogQuery.guid == r.guid,
        ).order_by(DebugLogQuery.seq.asc()).limit(5).all()
        stmts = [s[0] for s in first_stmts if s[0]]
        ko_meaning = infer_business_meaning(stmts, db)

        items.append({
            "guid": r.guid,
            "query_count": r.query_count,
            "total_laptime_ms": int(r.total_laptime or 0),
            "first_ts": r.first_ts,
            "service_id": r.service_id,
            "ko_meaning": ko_meaning,  # ⭐ 신규: 거래의 비즈니스 의미 한글
        })

    return {
        "file_id": file_id,
        "total": len(items),
        "items": items,
    }


# ============================================================
# 5. AI 요약 (qwen, 본부장님 클릭 시에만)
# ============================================================
class AiSummaryRequest(BaseModel):
    guid: Optional[str] = None
    diagram_json: Optional[dict] = Field(None, description="프론트가 가진 diagram 데이터 전달")


SYSTEM_PROMPT_MDD_SUMMARY = """\
당신은 캐피탈 금융사 시스템 분석가입니다.
Sequence Diagram 데이터를 받아 한국어로 짧게 요약합니다.

응답은 반드시 다음 JSON 형식으로만 출력하세요. 다른 설명 금지:

{
  "business_meaning": "이 거래의 비즈니스 의미 (1-2문장)",
  "flow_summary": "주요 호출 흐름 (1-2문장)",
  "anomalies": "이상 패턴이 있다면 (없으면 '특이사항 없음')",
  "performance": "응답시간 평가 (1문장)"
}

원칙:
- 추측 금지, 데이터에 있는 사실만
- 보수적으로 (단정 표현 자제)
"""


@router.post("/{file_id}/mdd/ai-summary")
def ai_summary(
    file_id: int,
    body: AiSummaryRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """qwen 으로 Sequence Diagram 의 AI 요약 생성.

    본부장님 PC 8GB 메모리 부담 고려 - 클릭 시에만 호출.
    응답시간 10-30초 (첫 호출은 모델 로드).
    """
    f = db.query(DebugLogFile).filter(DebugLogFile.id == file_id).first()
    if not f:
        raise HTTPException(404, "파일 없음")

    # 다이어그램 데이터 (전달 안 됐으면 다시 추출)
    diagram = body.diagram_json
    if not diagram:
        diagram = extract_sequence_diagram(db, file_id, body.guid)

    # 프롬프트 구성
    lifelines = diagram.get("lifelines", [])
    messages = diagram.get("messages", [])
    meta = diagram.get("meta", {})

    user_msg_parts = [
        f"# 거래 분석 데이터\n",
        f"파일 #{file_id}",
    ]
    if body.guid:
        user_msg_parts.append(f", GUID: {body.guid}")
    user_msg_parts.append(f"\n\n## Lifelines ({len(lifelines)})\n")
    for l in lifelines[:10]:
        user_msg_parts.append(f"- {l['name']} ({l['label']})\n")
    user_msg_parts.append(f"\n## Messages ({len(messages)})\n")
    for m in messages[:20]:
        action = m.get("action", "")
        table = m.get("primary_table") or ""
        lap = m.get("laptime_ms")
        user_msg_parts.append(
            f"- {m['seq']}: {m['from']} -> {m['to']} : {action}"
            + (f" [{table}]" if table else "")
            + (f" ({lap}ms)" if lap else "")
            + "\n"
        )

    user_msg_parts.append(
        f"\n## 메타\n"
        f"- 총 호출: {meta.get('total_messages', 0)}\n"
        f"- 총 응답시간: {meta.get('total_laptime_ms', 0)}ms\n"
        f"- 에러 발생: {meta.get('has_errors', False)}\n"
    )
    user_msg = "".join(user_msg_parts)

    # Ollama 호출
    client = OllamaClient.from_settings(db)
    if client is None:
        raise HTTPException(503, "Ollama 미설정 또는 비활성화")

    _t0 = datetime.utcnow()
    result = client.chat(SYSTEM_PROMPT_MDD_SUMMARY, user_msg, temperature=0.2)
    elapsed = int((datetime.utcnow() - _t0).total_seconds() * 1000)

    if not result.get("ok"):
        return {
            "ok": False,
            "error": result.get("error", "AI 호출 실패"),
            "duration_ms": elapsed,
        }

    # JSON 파싱
    text = result.get("content", "")
    parsed = _parse_json_response(text)
    if not parsed:
        return {
            "ok": False,
            "error": "AI 응답 JSON 파싱 실패",
            "raw": text[:500],
            "duration_ms": elapsed,
        }

    return {
        "ok": True,
        "summary": parsed,
        "model": result.get("model"),
        "duration_ms": elapsed,
    }


def _parse_json_response(text: str) -> Optional[dict]:
    if not text:
        return None
    t = text.strip()
    if t.startswith("```"):
        nl = t.find("\n")
        if nl > 0:
            t = t[nl + 1:]
        if t.rstrip().endswith("```"):
            t = t.rstrip()[:-3].rstrip()
    try:
        return _json.loads(t)
    except Exception:
        pass
    s = t.find("{")
    e = t.rfind("}")
    if 0 <= s < e:
        try:
            return _json.loads(t[s:e+1])
        except Exception:
            return None
    return None


# ============================================================
# 6. 네임스페이스 색상 관리 (별도 router)
# ============================================================
@ns_router.get("/namespace-colors")
def list_namespace_colors(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """네임스페이스 색상 매핑 목록."""
    rows = db.query(MddNamespaceColor).order_by(
        MddNamespaceColor.tier.asc(), MddNamespaceColor.suffix
    ).all()
    return {"items": [r.to_dict() for r in rows]}


class NamespaceColorBody(BaseModel):
    suffix: str
    label: str
    tier: int = 99
    color_ramp: str
    color_hex: str
    description: Optional[str] = None
    is_active: bool = True


@ns_router.post("/namespace-colors")
def upsert_namespace_color(
    body: NamespaceColorBody,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """네임스페이스 색상 추가/수정."""
    existing = db.query(MddNamespaceColor).filter(
        MddNamespaceColor.suffix == body.suffix
    ).first()
    if existing:
        existing.label = body.label
        existing.tier = body.tier
        existing.color_ramp = body.color_ramp
        existing.color_hex = body.color_hex
        existing.description = body.description
        existing.is_active = body.is_active
    else:
        existing = MddNamespaceColor(**body.dict())
        db.add(existing)
    db.commit()
    db.refresh(existing)
    return {"ok": True, "item": existing.to_dict()}


@ns_router.delete("/namespace-colors/{ns_id}")
def delete_namespace_color(
    ns_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    row = db.query(MddNamespaceColor).filter(MddNamespaceColor.id == ns_id).first()
    if not row:
        raise HTTPException(404, "없음")
    db.delete(row)
    db.commit()
    return {"ok": True}


# ============================================================
# v3.26.0_hotfix_007 - 거래 재생 (Flow Animation)
# 본부장님 통찰: "사람이 출발해서 딱딱 거쳐가면서 뭘했다 뭘했다"
# ============================================================
@router.get("/{file_id}/flow-animation")
def get_flow_animation(
    file_id: int,
    guid: Optional[str] = Query(None, description="특정 거래만 (없으면 전체)"),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """거래 재생 데이터 - 사람이 객체들을 거쳐가는 step 배열.

    본부장님 자산 결합:
      - mdd_extractor: Lifeline (한글 매핑 포함)
      - DebugLogParameter: REQ_BIZ (입력값) + RES_BIZ (출력값)
      - DebugLogQuery: 각 step 의 응답시간
      - data_model_meta: 테이블 한글 논리명 + 담당자 + 개인정보 여부
    """
    from services.flow_animation import build_animation_steps

    result = build_animation_steps(db, file_id, guid)
    return result
