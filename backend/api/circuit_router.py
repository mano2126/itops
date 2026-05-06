"""
회선 관리 API. 자산 라우터와 동일한 구조/기능 제공.

엔드포인트:
  GET    /api/circuits/summary              : 회선 종류별 수량
  GET    /api/circuits/export/{kind}        : 엑셀 다운로드
  GET    /api/circuits/{kind}               : 목록 (검색/필터/정렬/페이징)
  GET    /api/circuits/{kind}/{id}          : 단건 조회
  GET    /api/circuits/{kind}/{id}/history  : 변경이력
  POST   /api/circuits/{kind}               : 신규 등록
  PUT    /api/circuits/{kind}/{id}          : 수정
  DELETE /api/circuits/{kind}/{id}          : 삭제

kind: dedicated / dmz / branch / subscription / contact
"""
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel
from sqlalchemy.orm import Session
from sqlalchemy import or_

from core.database import get_db
from core.auth import get_current_user, ROLE_VIEWER
from core.audit import write_audit, ACT_CREATE, ACT_UPDATE, ACT_DELETE
from models import (
    CircuitDedicated, CircuitDMZ, CircuitBranch,
    CircuitSubscription, ExternalContact, AssetChangeHistory,
)


router = APIRouter(prefix="/api/circuits", tags=["circuits"])


# kind → (model, label, search 컬럼들)
KIND_MAP = {
    "dedicated":    (CircuitDedicated,    "전용회선",     ["시스템명", "어댑터코드", "업무명", "캐피탈_IP", "기관_IP"]),
    "dmz":          (CircuitDMZ,          "DMZ회선",      ["시스템명", "어댑터코드", "업무명", "캐피탈_IP", "기관_IP"]),
    "branch":       (CircuitBranch,       "지점회선",     ["용도", "회선번호", "통신사", "주소"]),
    "subscription": (CircuitSubscription, "청약대상",     ["전용회선명", "회선번호", "하위국", "회선사업자"]),
    "contact":      (ExternalContact,     "대외기관연락처", ["기관명", "담당자명", "이메일", "업무내용"]),
}


def _get_model(kind: str):
    if kind not in KIND_MAP:
        raise HTTPException(404, f"알 수 없는 회선종류: {kind}")
    return KIND_MAP[kind]


def _serialize(obj) -> dict:
    return {c.name: getattr(obj, c.name) for c in obj.__table__.columns}


def _can_modify(user) -> bool:
    return user.role != ROLE_VIEWER


# ============================================================
# 요약
# ============================================================
@router.get("/summary")
def summary(
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    out = {}
    for kind, (model_cls, label, _) in KIND_MAP.items():
        out[kind] = {"label": label, "total": db.query(model_cls).count()}
    return out


# ============================================================
# 회선 종류별 입력 가능 필드 메타정보
# ============================================================
_HIDDEN_FROM_FORM_C = {
    "id", "created_at", "updated_at", "created_by", "updated_by",
}


def _infer_input_type_c(col) -> str:
    type_str = str(col.type).upper()
    if "INTEGER" in type_str or "FLOAT" in type_str or "NUMERIC" in type_str:
        return "number"
    if "DATE" in type_str and "TIME" not in type_str:
        return "date"
    if "DATETIME" in type_str or "TIMESTAMP" in type_str:
        return "datetime-local"
    if "TEXT" in type_str or "LONGTEXT" in type_str:
        return "textarea"
    return "text"


_SELECT_OPTIONS_C = {
    "담당팀": ["OPS", "DEV", "SECURITY"],
    "내외부망구분": ["내부망", "DMZ", "외부망"],
    "구간": ["IN", "OUT", "양방향"],
    "CS구분": ["Client", "Server"],
    "통신사": ["KT", "SKB", "LGU+", "세종텔레콤"],
    "회선종류": ["전용", "VPN", "인터넷"],
    "주보조": ["주", "보조"],
    "개통여부": ["개통", "미개통", "해지"],
    "내외부망": ["내부망", "DMZ", "외부망"],
}


@router.get("/schema/{kind}")
def get_circuit_schema(
    kind: str,
    current_user=Depends(get_current_user),
):
    """회선 종류별 등록/수정 가능한 모든 필드 메타정보."""
    model_cls, label, _ = _get_model(kind)
    fields = []
    for col in model_cls.__table__.columns:
        if col.name in _HIDDEN_FROM_FORM_C:
            continue
        input_type = _infer_input_type_c(col)
        options = _SELECT_OPTIONS_C.get(col.name)
        required = (not col.nullable and col.default is None and not col.server_default)
        max_length = None
        type_str = str(col.type)
        if "VARCHAR" in type_str:
            import re
            m = re.search(r"VARCHAR\((\d+)\)", type_str)
            if m:
                max_length = int(m.group(1))

        fields.append({
            "name": col.name,
            "label": col.name,
            "type": input_type,
            "options": options,
            "required": required,
            "max_length": max_length,
            "comment": col.comment or "",
        })
    return {
        "kind": kind,
        "kind_label": label,
        "table_name": model_cls.__tablename__,
        "fields": fields,
    }


# ============================================================
# 엑셀 export
# ============================================================
@router.get("/export/{kind}")
def export_circuits(
    kind: str,
    q: Optional[str] = None,
    sort_by: Optional[str] = None,
    sort_dir: Optional[str] = "asc",
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """회선 정보를 엑셀로 다운로드 (현재 필터/정렬 적용)."""
    from fastapi.responses import Response
    from urllib.parse import quote
    from core.excel_export import make_excel, make_filename
    from core.audit import write_audit, ACT_EXPORT

    model_cls, label, search_cols = _get_model(kind)
    query = db.query(model_cls)
    if q:
        qstr = f"%{q}%"
        conds = [getattr(model_cls, c).ilike(qstr) for c in search_cols if hasattr(model_cls, c)]
        if conds:
            query = query.filter(or_(*conds))
    if sort_by and hasattr(model_cls, sort_by):
        col = getattr(model_cls, sort_by)
        query = query.order_by(col.desc() if sort_dir == "desc" else col.asc())
    else:
        query = query.order_by(model_cls.id)
    rows = query.all()
    items = [_serialize(r) for r in rows]

    skip_cols = {"id", "created_at", "updated_at", "created_by", "updated_by"}
    db_cols = [c.name for c in model_cls.__table__.columns if c.name not in skip_cols]
    columns = []
    for cn in db_cols:
        w = 15
        if "IP" in cn: w = 14
        elif cn in ("비고", "주소", "하위국주소", "IP_PORT_특이사항"): w = 30
        elif cn in ("시스템명", "전용회선명", "기관명", "업무내용"): w = 22
        columns.append({"key": cn, "label": cn, "width": w})

    excel_bytes = make_excel(
        sheet_name=label, columns=columns, rows=items, apply_eos_color=False,
    )
    filename = make_filename("회선", label)

    write_audit(
        db, user_id=current_user.user_id, action=ACT_EXPORT,
        target_type=f"circuit.{kind}", target_id=filename,
        detail={"count": len(items), "filter_q": q},
    )
    db.commit()

    encoded_name = quote(filename)
    return Response(
        content=excel_bytes,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f"attachment; filename*=UTF-8''{encoded_name}"},
    )


# ============================================================
# 목록 (정렬/검색/페이징)
# ============================================================
@router.get("/{kind}")
def list_circuits(
    kind: str,
    page: int = Query(1, ge=1),
    page_size: int = Query(50, ge=1, le=1000),
    q: Optional[str] = None,
    sort_by: Optional[str] = None,
    sort_dir: Optional[str] = "asc",
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    model_cls, label, search_cols = _get_model(kind)
    query = db.query(model_cls)

    if q:
        qstr = f"%{q}%"
        conds = [getattr(model_cls, c).ilike(qstr) for c in search_cols if hasattr(model_cls, c)]
        if conds:
            query = query.filter(or_(*conds))

    total = query.count()

    if sort_by and hasattr(model_cls, sort_by):
        col = getattr(model_cls, sort_by)
        query = query.order_by(col.desc() if sort_dir == "desc" else col.asc())
    else:
        query = query.order_by(model_cls.id)

    rows = query.offset((page - 1) * page_size).limit(page_size).all()
    return {
        "kind": kind,
        "kind_label": label,
        "total": total,
        "page": page,
        "page_size": page_size,
        "items": [_serialize(r) for r in rows],
    }


# ============================================================
# 단건 조회
# ============================================================
@router.get("/{kind}/{circuit_id}")
def get_circuit(
    kind: str, circuit_id: int,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    model_cls, _, _ = _get_model(kind)
    row = db.query(model_cls).filter(model_cls.id == circuit_id).first()
    if not row:
        raise HTTPException(404, "회선을 찾을 수 없습니다.")
    return _serialize(row)


# ============================================================
# 변경이력
# ============================================================
@router.get("/{kind}/{circuit_id}/history")
def get_circuit_history(
    kind: str, circuit_id: int,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """회선 변경이력 (asset_change_history 테이블 재사용)."""
    model_cls, _, _ = _get_model(kind)
    row = db.query(model_cls).filter(model_cls.id == circuit_id).first()
    if not row:
        raise HTTPException(404)
    # 회선은 관리번호가 없어 id를 식별자로 사용
    history = db.query(AssetChangeHistory).filter(
        AssetChangeHistory.asset_table == model_cls.__tablename__,
        AssetChangeHistory.관리번호 == f"circuit-{circuit_id}",
    ).order_by(AssetChangeHistory.changed_at.desc()).limit(200).all()
    return [
        {
            "id": h.id,
            "change_type": h.change_type,
            "field_name": h.field_name,
            "before_value": h.before_value,
            "after_value": h.after_value,
            "changed_by": h.changed_by,
            "changed_at": h.changed_at.isoformat() if h.changed_at else None,
            "memo": h.memo,
        }
        for h in history
    ]


# ============================================================
# 신규 등록 / 수정 / 삭제
# ============================================================
class CircuitWriteBody(BaseModel):
    data: dict
    memo: Optional[str] = None


@router.post("/{kind}")
def create_circuit(
    kind: str, body: CircuitWriteBody, request: Request,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    if not _can_modify(current_user):
        raise HTTPException(403, "조회전용 권한입니다.")

    model_cls, label, _ = _get_model(kind)
    data = body.data.copy()
    data.setdefault("담당팀", "OPS")
    data["created_by"] = current_user.user_id
    data["updated_by"] = current_user.user_id

    valid_cols = {c.name for c in model_cls.__table__.columns}
    data = {k: v for k, v in data.items() if k in valid_cols and k != "id"}

    obj = model_cls(**data)
    db.add(obj)
    db.flush()

    db.add(AssetChangeHistory(
        asset_table=model_cls.__tablename__,
        관리번호=f"circuit-{obj.id}",
        change_type="CREATE",
        changed_by=current_user.user_id,
        memo=body.memo,
    ))
    write_audit(
        db, user_id=current_user.user_id, action=ACT_CREATE,
        target_type=f"circuit.{kind}", target_id=str(obj.id),
        detail={"data": {k: str(v)[:100] for k, v in data.items()}},
        ip_address=request.client.host if request.client else None,
    )
    db.commit()
    db.refresh(obj)
    return _serialize(obj)


@router.put("/{kind}/{circuit_id}")
def update_circuit(
    kind: str, circuit_id: int, body: CircuitWriteBody, request: Request,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    if not _can_modify(current_user):
        raise HTTPException(403, "조회전용 권한입니다.")

    model_cls, _, _ = _get_model(kind)
    obj = db.query(model_cls).filter(model_cls.id == circuit_id).first()
    if not obj:
        raise HTTPException(404, "회선을 찾을 수 없습니다.")

    valid_cols = {c.name for c in model_cls.__table__.columns}
    changes_for_audit = {}
    for k, new_v in body.data.items():
        if k not in valid_cols or k in ("id", "created_at", "created_by"):
            continue
        old_v = getattr(obj, k)
        if old_v != new_v:
            changes_for_audit[k] = {
                "before": str(old_v)[:100] if old_v is not None else None,
                "after": str(new_v)[:100] if new_v is not None else None,
            }
            db.add(AssetChangeHistory(
                asset_table=model_cls.__tablename__,
                관리번호=f"circuit-{obj.id}",
                change_type="UPDATE",
                field_name=k,
                before_value=str(old_v) if old_v is not None else None,
                after_value=str(new_v) if new_v is not None else None,
                changed_by=current_user.user_id,
                memo=body.memo,
            ))
            setattr(obj, k, new_v)

    obj.updated_by = current_user.user_id

    if changes_for_audit:
        write_audit(
            db, user_id=current_user.user_id, action=ACT_UPDATE,
            target_type=f"circuit.{kind}", target_id=str(obj.id),
            detail=changes_for_audit,
            ip_address=request.client.host if request.client else None,
        )
    db.commit()
    db.refresh(obj)
    return _serialize(obj)


@router.delete("/{kind}/{circuit_id}")
def delete_circuit(
    kind: str, circuit_id: int, request: Request,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    if not _can_modify(current_user):
        raise HTTPException(403, "조회전용 권한입니다.")

    model_cls, _, _ = _get_model(kind)
    obj = db.query(model_cls).filter(model_cls.id == circuit_id).first()
    if not obj:
        raise HTTPException(404, "회선을 찾을 수 없습니다.")

    db.add(AssetChangeHistory(
        asset_table=model_cls.__tablename__,
        관리번호=f"circuit-{circuit_id}",
        change_type="DELETE",
        changed_by=current_user.user_id,
    ))
    write_audit(
        db, user_id=current_user.user_id, action=ACT_DELETE,
        target_type=f"circuit.{kind}", target_id=str(circuit_id),
        ip_address=request.client.host if request.client else None,
    )
    db.delete(obj)
    db.commit()
    return {"ok": True, "deleted": circuit_id}
