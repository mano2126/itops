"""전산실 실장도(Rack Map) API.

v3.26.3_hotfix_040 (2026-05-14) - IT시스템기획 > 자산관리 > 전산실 실장도.

엔드포인트:
  GET    /api/rackmap                 전체 랙 목록 (평면도 + 장비)
  GET    /api/rackmap/{rack_id}        랙 1개 + 장착 장비
  POST   /api/rackmap/{rack_id}/device 장비 장착(추가)
  PUT    /api/rackmap/device/{dev_id}  장비 이동/수정
  DELETE /api/rackmap/device/{dev_id}  장비 제거
"""
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from core.database import get_db
from core.auth import get_current_user
from models import Rack, RackDevice

router = APIRouter(prefix="/api/rackmap", tags=["rackmap"])


class DeviceBody(BaseModel):
    asset_no: Optional[str] = None
    mfr: Optional[str] = None
    model: Optional[str] = None
    usage: Optional[str] = None
    kind: str = "etc"
    status: str = "online"  # v3.26.4_hotfix_041
    u_top: int
    u_size: int = 1


class StatusBody(BaseModel):
    status: str  # online / offline


def _validate_u(db: Session, rack_id: int, u_top: int, u_size: int,
                exclude_dev_id: Optional[int] = None):
    """U 위치 충돌 검사. u_top 부터 u_size 만큼 내려가며 겹침 확인."""
    rack = db.query(Rack).filter(Rack.id == rack_id).first()
    if not rack:
        raise HTTPException(404, "랙을 찾을 수 없습니다")
    u_bottom = u_top - u_size + 1
    if u_bottom < 1 or u_top > rack.total_u:
        raise HTTPException(400, f"U 범위를 벗어났습니다 (1~{rack.total_u}U)")
    # 기존 장비와 겹침
    for d in rack.devices:
        if exclude_dev_id and d.id == exclude_dev_id:
            continue
        if d.u_top is None:
            continue
        d_bot = d.u_bottom if d.u_bottom is not None else d.u_top
        # 겹침: 두 구간이 교차하면
        if not (u_bottom > d.u_top or u_top < d_bot):
            raise HTTPException(
                409,
                f"{d.u_top}U 위치에 이미 '{d.asset_no or d.usage or '장비'}' 가 있습니다"
            )
    return rack, u_bottom


@router.get("")
def list_rackmap(db: Session = Depends(get_db),
                 current_user=Depends(get_current_user)):
    """전체 랙 + 장비 (평면도용)."""
    racks = db.query(Rack).order_by(Rack.idx).all()
    return {
        "racks": [r.to_dict(with_devices=True) for r in racks],
        "rack_count": len(racks),
        "device_count": sum(len(r.devices) for r in racks),
    }


@router.get("/{rack_id}")
def get_rack(rack_id: int, db: Session = Depends(get_db),
             current_user=Depends(get_current_user)):
    rack = db.query(Rack).filter(Rack.id == rack_id).first()
    if not rack:
        raise HTTPException(404, "랙을 찾을 수 없습니다")
    return rack.to_dict(with_devices=True)


@router.post("/{rack_id}/device")
def add_device(rack_id: int, body: DeviceBody,
               db: Session = Depends(get_db),
               current_user=Depends(get_current_user)):
    """장비 장착."""
    _rack, u_bottom = _validate_u(db, rack_id, body.u_top, body.u_size)
    dev = RackDevice(
        rack_id=rack_id,
        asset_no=body.asset_no, mfr=body.mfr, model=body.model,
        usage=body.usage, kind=body.kind, status=body.status or "online",
        u_top=body.u_top, u_bottom=u_bottom, u_size=body.u_size,
    )
    db.add(dev)
    db.commit()
    db.refresh(dev)
    return dev.to_dict()


@router.put("/device/{dev_id}")
def update_device(dev_id: int, body: DeviceBody,
                  db: Session = Depends(get_db),
                  current_user=Depends(get_current_user)):
    """장비 이동/수정."""
    dev = db.query(RackDevice).filter(RackDevice.id == dev_id).first()
    if not dev:
        raise HTTPException(404, "장비를 찾을 수 없습니다")
    _rack, u_bottom = _validate_u(db, dev.rack_id, body.u_top, body.u_size,
                                  exclude_dev_id=dev_id)
    dev.asset_no = body.asset_no
    dev.mfr = body.mfr
    dev.model = body.model
    dev.usage = body.usage
    dev.kind = body.kind
    dev.status = body.status or "online"
    dev.u_top = body.u_top
    dev.u_bottom = u_bottom
    dev.u_size = body.u_size
    db.commit()
    db.refresh(dev)
    return dev.to_dict()


@router.patch("/device/{dev_id}/status")
def set_status(dev_id: int, body: StatusBody,
               db: Session = Depends(get_db),
               current_user=Depends(get_current_user)):
    """온/오프라인 토글 (빠른 상태 변경)."""
    dev = db.query(RackDevice).filter(RackDevice.id == dev_id).first()
    if not dev:
        raise HTTPException(404, "장비를 찾을 수 없습니다")
    if body.status not in ("online", "offline"):
        raise HTTPException(400, "status 는 online/offline 만 가능합니다")
    dev.status = body.status
    db.commit()
    db.refresh(dev)
    return dev.to_dict()


@router.delete("/device/{dev_id}")
def delete_device(dev_id: int, db: Session = Depends(get_db),
                  current_user=Depends(get_current_user)):
    """장비 제거."""
    dev = db.query(RackDevice).filter(RackDevice.id == dev_id).first()
    if not dev:
        raise HTTPException(404, "장비를 찾을 수 없습니다")
    db.delete(dev)
    db.commit()
    return {"ok": True, "deleted_id": dev_id}
