"""엑셀 import API."""
import os
import shutil
from datetime import datetime
from pathlib import Path
from fastapi import APIRouter, Depends, UploadFile, File, Form, HTTPException, Request
from sqlalchemy.orm import Session

from core.database import get_db
from core.auth import get_current_user, ROLE_ADMIN, ROLE_TEAM_LEAD
from core.audit import write_audit, ACT_IMPORT
from importers import import_asset_workbook, import_circuit_workbook


router = APIRouter(prefix="/api/import", tags=["import"])

UPLOAD_DIR = Path(__file__).resolve().parent.parent.parent / "data" / "uploads"
UPLOAD_DIR.mkdir(parents=True, exist_ok=True)


@router.post("/assets")
async def upload_asset_excel(
    request: Request,
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """자산목록 엑셀 업로드 → 자동파싱 → DB 적재.
    A안(원본자동파싱) + B안(정제템플릿) 둘 다 자동으로 동작."""
    if current_user.role not in (ROLE_ADMIN, ROLE_TEAM_LEAD):
        raise HTTPException(403, "import 권한이 없습니다.")

    # 확장자 체크
    ext = os.path.splitext(file.filename)[1].lower()
    if ext not in (".xlsx", ".xlsm"):
        raise HTTPException(400, ".xlsx 또는 .xlsm 파일만 업로드 가능합니다.")

    # 저장
    timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    safe_name = f"asset_{timestamp}_{file.filename}"
    save_path = UPLOAD_DIR / safe_name
    with open(save_path, "wb") as f:
        shutil.copyfileobj(file.file, f)

    try:
        result = import_asset_workbook(db, str(save_path), user_id=current_user.user_id)
    except Exception as e:
        write_audit(
            db, user_id=current_user.user_id, action=ACT_IMPORT,
            target_type="asset", target_id=safe_name,
            detail=f"FAIL: {type(e).__name__}: {e}",
            ip_address=request.client.host if request.client else None,
            success=False,
        )
        db.commit()
        raise HTTPException(500, f"import 실패: {e}")

    write_audit(
        db, user_id=current_user.user_id, action=ACT_IMPORT,
        target_type="asset", target_id=safe_name,
        detail=result.to_dict(),
        ip_address=request.client.host if request.client else None,
    )
    db.commit()
    return result.to_dict()


@router.post("/circuits")
async def upload_circuit_excel(
    request: Request,
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """회선정보 엑셀 업로드."""
    if current_user.role not in (ROLE_ADMIN, ROLE_TEAM_LEAD):
        raise HTTPException(403, "import 권한이 없습니다.")
    ext = os.path.splitext(file.filename)[1].lower()
    if ext not in (".xlsx", ".xlsm"):
        raise HTTPException(400, ".xlsx 또는 .xlsm 파일만 업로드 가능합니다.")

    timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    safe_name = f"circuit_{timestamp}_{file.filename}"
    save_path = UPLOAD_DIR / safe_name
    with open(save_path, "wb") as f:
        shutil.copyfileobj(file.file, f)

    try:
        result = import_circuit_workbook(db, str(save_path), user_id=current_user.user_id)
    except Exception as e:
        write_audit(
            db, user_id=current_user.user_id, action=ACT_IMPORT,
            target_type="circuit", target_id=safe_name,
            detail=f"FAIL: {type(e).__name__}: {e}",
            success=False,
        )
        db.commit()
        raise HTTPException(500, f"import 실패: {e}")

    write_audit(
        db, user_id=current_user.user_id, action=ACT_IMPORT,
        target_type="circuit", target_id=safe_name,
        detail=result.to_dict(),
    )
    db.commit()
    return result.to_dict()


@router.get("/template/asset")
def download_asset_template():
    """정제된 자산 템플릿 엑셀 다운로드 (B안 사용자용)."""
    # 추후 정적 템플릿 파일 제공
    raise HTTPException(501, "템플릿 다운로드는 W4에서 구현 예정")
