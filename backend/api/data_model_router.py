"""
v3.21 - 데이터 모델 메타 (컬럼 단위) API.

기능:
- GET  /api/data-models             목록/검색 (페이지네이션 + 다중필터)
- GET  /api/data-models/stats       통계 (주제영역/PII별)
- GET  /api/data-models/filters     필터 옵션 (주제영역 unique 목록)
- GET  /api/data-models/tables      테이블 단위 distinct 목록
- GET  /api/data-models/{id}        컬럼 row 상세
- GET  /api/data-models/by-table/{table_phys_name}  테이블 물리명 전체 컬럼
- POST /api/data-models/import      엑셀 일괄 import (TRUNCATE+INSERT)
"""
import os
import shutil
import tempfile
from datetime import datetime
from typing import Optional, List
from fastapi import APIRouter, Depends, Query, HTTPException, UploadFile, File
from fastapi.responses import FileResponse
from sqlalchemy import or_, func, distinct
from sqlalchemy.orm import Session

from core.database import get_db
from core.auth import get_current_user
from models import DataModelMeta, User, UploadHistory
from importers.data_model_importer import import_data_model_meta, import_legacy_table_meta


router = APIRouter(prefix="/api/data-models", tags=["data-models"])


# ---------------------------------------------------------------
# v3.26.0_hotfix_026 - 업로드 원본 보관 + 이력
#   본부장님 본질: "받아서 수정해 재업로드" 를 위해 업로드 원본을
#   서버에 보관하고, 최근 목록 + 다운로드를 제공한다.
# ---------------------------------------------------------------
# 원본 보관 루트 - backend/data/uploads/{kind}/
_UPLOAD_ROOT = os.path.join(
    os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
    "data", "uploads",
)


def _store_upload_original(kind: str, original_filename: str, content: bytes) -> str:
    """업로드 원본 바이트를 디스크에 저장하고 저장 경로를 반환.

    경로: backend/data/uploads/{kind}/{YYYYMMDD_HHMMSS_microsec}_{원본명}
    """
    sub = os.path.join(_UPLOAD_ROOT, kind)
    os.makedirs(sub, exist_ok=True)
    ts = datetime.now().strftime("%Y%m%d_%H%M%S_%f")
    safe_name = os.path.basename(original_filename).replace("\\", "_").replace("/", "_")
    stored = os.path.join(sub, f"{ts}_{safe_name}")
    with open(stored, "wb") as f:
        f.write(content)
    return stored


def _record_upload_history(
    db: Session, kind: str, category: Optional[str],
    original_filename: str, stored_path: str, file_size: int,
    uploaded_by: str, row_count: Optional[int], status: str,
    note: Optional[str],
) -> None:
    """UploadHistory 에 1건 기록."""
    hist = UploadHistory(
        kind=kind,
        category=category,
        original_filename=original_filename,
        stored_path=stored_path,
        file_size=file_size,
        uploaded_by=uploaded_by,
        row_count=row_count,
        status=status,
        note=note,
    )
    db.add(hist)
    db.commit()



# ---------------------------------------------------------------
# 목록/검색 (컬럼 단위)
# ---------------------------------------------------------------
@router.get("")
def list_data_models(
    page: int = Query(1, ge=1),
    page_size: int = Query(50, ge=1, le=500),
    q: Optional[str] = Query(None, description="통합검색: 테이블/컬럼명/주제영역/논리명/담당자"),
    주제영역: Optional[str] = Query(None, description="부분일치"),
    테이블물리명: Optional[str] = Query(None, description="부분일치"),
    담당자: Optional[str] = Query(None, description="이름 또는 사번 부분일치"),
    시스템ID: Optional[str] = Query(None),
    개인정보여부: Optional[str] = Query(None),
    분리보관대상여부: Optional[str] = Query(None),
    파기대상여부: Optional[str] = Query(None),
    sort_by: str = Query("테이블물리명"),
    sort_dir: str = Query("asc"),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    query = db.query(DataModelMeta)

    if q:
        qstr = f"%{q}%"
        query = query.filter(or_(
            DataModelMeta.테이블물리명.ilike(qstr),
            DataModelMeta.테이블논리명.ilike(qstr),
            DataModelMeta.컬럼물리명.ilike(qstr),
            DataModelMeta.컬럼논리명.ilike(qstr),
            DataModelMeta.주제영역.ilike(qstr),
            DataModelMeta.담당자.ilike(qstr),
            DataModelMeta.담당자ID.ilike(qstr),
        ))
    if 주제영역:
        query = query.filter(DataModelMeta.주제영역.ilike(f"%{주제영역}%"))
    if 테이블물리명:
        query = query.filter(DataModelMeta.테이블물리명.ilike(f"%{테이블물리명}%"))
    if 담당자:
        s = f"%{담당자}%"
        query = query.filter(or_(
            DataModelMeta.담당자.ilike(s),
            DataModelMeta.담당자ID.ilike(s),
        ))
    if 시스템ID:
        query = query.filter(DataModelMeta.시스템ID == 시스템ID)
    if 개인정보여부:
        query = query.filter(DataModelMeta.개인정보여부 == 개인정보여부)
    if 분리보관대상여부:
        query = query.filter(DataModelMeta.분리보관대상여부 == 분리보관대상여부)
    if 파기대상여부:
        query = query.filter(DataModelMeta.파기대상여부 == 파기대상여부)

    total = query.count()

    # 정렬
    if hasattr(DataModelMeta, sort_by):
        col = getattr(DataModelMeta, sort_by)
        query = query.order_by(col.desc() if sort_dir == "desc" else col.asc())
    else:
        query = query.order_by(DataModelMeta.테이블물리명, DataModelMeta.컬럼물리명)

    rows = query.offset((page - 1) * page_size).limit(page_size).all()

    items = [_serialize_brief(r) for r in rows]
    return {
        "total": total, "page": page, "page_size": page_size,
        "items": items,
    }


# ---------------------------------------------------------------
# 통계
# ---------------------------------------------------------------
@router.get("/stats")
def data_model_stats(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    total_columns = db.query(func.count(DataModelMeta.id)).scalar() or 0
    total_tables = db.query(func.count(distinct(DataModelMeta.테이블물리명))).scalar() or 0
    
    # 보안 속성 (Y/예 둘 다 인정)
    pii = db.query(func.count(DataModelMeta.id)).filter(
        DataModelMeta.개인정보여부.in_(["Y", "예"])
    ).scalar() or 0
    isolated = db.query(func.count(DataModelMeta.id)).filter(
        DataModelMeta.분리보관대상여부.in_(["Y", "예"])
    ).scalar() or 0
    purgeable = db.query(func.count(DataModelMeta.id)).filter(
        DataModelMeta.파기대상여부.in_(["Y", "예"])
    ).scalar() or 0

    # 주제영역 TOP 10 (컬럼 수 기준)
    top_subjects = db.query(
        DataModelMeta.주제영역, func.count(DataModelMeta.id)
    ).filter(DataModelMeta.주제영역.isnot(None)).group_by(
        DataModelMeta.주제영역
    ).order_by(func.count(DataModelMeta.id).desc()).limit(10).all()
    
    # 테이블 수 기준 주제영역 TOP 10
    top_subjects_by_table = db.query(
        DataModelMeta.주제영역, func.count(distinct(DataModelMeta.테이블물리명))
    ).filter(DataModelMeta.주제영역.isnot(None)).group_by(
        DataModelMeta.주제영역
    ).order_by(func.count(distinct(DataModelMeta.테이블물리명)).desc()).limit(10).all()

    return {
        "total_columns": total_columns,
        "total_tables": total_tables,
        "security": {
            "pii": pii,
            "isolated": isolated,
            "purgeable": purgeable,
        },
        "top_subjects_by_columns": [{"name": n, "count": c} for n, c in top_subjects],
        "top_subjects_by_tables": [{"name": n, "count": c} for n, c in top_subjects_by_table],
    }


# ---------------------------------------------------------------
# 필터 옵션
# ---------------------------------------------------------------
@router.get("/filters")
def filter_options(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """드롭다운/자동완성용 unique 값 모음."""
    subjects = [r[0] for r in db.query(distinct(DataModelMeta.주제영역)).filter(
        DataModelMeta.주제영역.isnot(None)
    ).order_by(DataModelMeta.주제영역).all()]
    managers = [r[0] for r in db.query(distinct(DataModelMeta.담당자)).filter(
        DataModelMeta.담당자.isnot(None)
    ).order_by(DataModelMeta.담당자).all()]
    systems = [r[0] for r in db.query(distinct(DataModelMeta.시스템ID)).filter(
        DataModelMeta.시스템ID.isnot(None)
    ).order_by(DataModelMeta.시스템ID).all()]
    return {
        "subjects": subjects,
        "managers": managers,
        "systems": systems,
    }


# ---------------------------------------------------------------
# 테이블 단위 distinct 목록 (옛 구조 호환용)
# ---------------------------------------------------------------
@router.get("/tables")
def list_tables(
    page: int = Query(1, ge=1),
    page_size: int = Query(50, ge=1, le=500),
    q: Optional[str] = Query(None),
    주제영역: Optional[str] = Query(None),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    같은 테이블의 컬럼 row가 여러 개 → 테이블 단위로 묶어서 보여주기.
    각 테이블의 컬럼 수 함께 반환.
    """
    base = db.query(
        DataModelMeta.테이블물리명,
        DataModelMeta.테이블논리명,
        DataModelMeta.주제영역,
        func.count(DataModelMeta.id).label("column_count"),
    )
    if q:
        qstr = f"%{q}%"
        base = base.filter(or_(
            DataModelMeta.테이블물리명.ilike(qstr),
            DataModelMeta.테이블논리명.ilike(qstr),
            DataModelMeta.주제영역.ilike(qstr),
        ))
    if 주제영역:
        base = base.filter(DataModelMeta.주제영역.ilike(f"%{주제영역}%"))
    
    base = base.group_by(
        DataModelMeta.테이블물리명,
        DataModelMeta.테이블논리명,
        DataModelMeta.주제영역,
    )
    
    total = base.count()
    rows = base.order_by(DataModelMeta.테이블물리명).offset((page - 1) * page_size).limit(page_size).all()
    
    items = [
        {
            "테이블물리명": r[0],
            "테이블논리명": r[1],
            "주제영역": r[2],
            "column_count": r[3],
        }
        for r in rows
    ]
    return {
        "total": total, "page": page, "page_size": page_size,
        "items": items,
    }


# ---------------------------------------------------------------
# 테이블 물리명 룩업 (디버그 도구용)
# ---------------------------------------------------------------
@router.get("/by-table/{table_phys_name}")
def lookup_by_table(
    table_phys_name: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    테이블 물리명으로 룩업. 해당 테이블의 모든 컬럼 row 반환.
    
    디버그 도구가 로그의 SQL에서 추출한 테이블명을 메타에 매핑하기 위해 사용.
    대소문자 무관.
    """
    rows = db.query(DataModelMeta).filter(
        func.upper(DataModelMeta.테이블물리명) == table_phys_name.upper()
    ).order_by(DataModelMeta.컬럼물리명).all()
    
    if not rows:
        # 부분 매칭 (스키마 prefix 등이 붙어있을 수 있음, 예: COROWN.CRGT_AUTO_PODR)
        if "." in table_phys_name:
            tail = table_phys_name.rsplit(".", 1)[-1]
            rows = db.query(DataModelMeta).filter(
                func.upper(DataModelMeta.테이블물리명) == tail.upper()
            ).order_by(DataModelMeta.컬럼물리명).all()
    
    if not rows:
        return {"found": False, "table_phys_name": table_phys_name}
    
    first = rows[0]
    return {
        "found": True,
        "테이블물리명": first.테이블물리명,
        "테이블논리명": first.테이블논리명,
        "주제영역": first.주제영역,
        "column_count": len(rows),
        "columns": [
            {
                "id": r.id,
                "컬럼물리명": r.컬럼물리명,
                "컬럼논리명": r.컬럼논리명,
                "개인정보여부": r.개인정보여부,
                "분리보관대상여부": r.분리보관대상여부,
                "분리보관파기주기": r.분리보관파기주기,
                "분리보관파기주기구분": r.분리보관파기주기구분,
                "파기대상여부": r.파기대상여부,
                "제외대상여부": r.제외대상여부,
                "제외대상사유": r.제외대상사유,
                "협의내용": r.협의내용,
            }
            for r in rows
        ],
    }


# ---------------------------------------------------------------
# 엑셀 import (TRUNCATE + INSERT)
# ---------------------------------------------------------------
@router.post("/import")
async def import_excel(
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    if current_user.role != "ADMIN":
        raise HTTPException(status_code=403, detail="ADMIN 권한 필요")
    
    if not file.filename.endswith((".xlsx", ".xlsm", ".xls")):
        raise HTTPException(status_code=400, detail="엑셀 파일(.xlsx) 만 지원")

    content = await file.read()

    # v3.26.0_hotfix_026 - 원본 보관 (재다운로드용)
    stored_path = _store_upload_original("data_model", file.filename, content)

    # 임시 파일로 파싱
    with tempfile.NamedTemporaryFile(delete=False, suffix=".xlsx") as tmp:
        tmp.write(content)
        tmp_path = tmp.name

    try:
        result = import_data_model_meta(tmp_path, db, user_id=current_user.user_id)
    except Exception as e:
        _record_upload_history(
            db, "data_model", None, file.filename, stored_path,
            len(content), current_user.user_id, None, "failed", str(e)[:500],
        )
        raise
    finally:
        try: os.unlink(tmp_path)
        except: pass

    # v3.26.0_hotfix_026 - 이력 기록
    _row = result.get("inserted") or result.get("added") or result.get("total")
    _record_upload_history(
        db, "data_model", None, file.filename, stored_path,
        len(content), current_user.user_id,
        _row if isinstance(_row, int) else None, "success",
        f"import 결과: {result}"[:500],
    )

    return result


# ---------------------------------------------------------------
# v3.22 - 이전 엑셀 (테이블 단위 + 담당자) import
# ---------------------------------------------------------------
@router.post("/import-legacy")
async def import_legacy_excel(
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    이전 엑셀(테이블 단위, 담당자/시스템ID 등 포함) import.
    
    동작:
    - 같은 테이블물리명을 가진 모든 컬럼 row에 담당자/시스템ID 등 일괄 UPDATE
    - 새 엑셀에 없는 테이블이면 임시 row 1개 INSERT (컬럼정보 NULL)
    
    순서 무관 - 새 엑셀과 어느 쪽을 먼저 올려도 됨.
    """
    if current_user.role != "ADMIN":
        raise HTTPException(status_code=403, detail="ADMIN 권한 필요")
    
    if not file.filename.endswith((".xlsx", ".xlsm", ".xls")):
        raise HTTPException(status_code=400, detail="엑셀 파일(.xlsx) 만 지원")
    
    content = await file.read()

    # v3.26.0_hotfix_026 - 원본 보관 (재다운로드용)
    stored_path = _store_upload_original("data_model_legacy", file.filename, content)

    with tempfile.NamedTemporaryFile(delete=False, suffix=".xlsx") as tmp:
        tmp.write(content)
        tmp_path = tmp.name
    
    try:
        result = import_legacy_table_meta(tmp_path, db, user_id=current_user.user_id)
    except Exception as e:
        _record_upload_history(
            db, "data_model_legacy", None, file.filename, stored_path,
            len(content), current_user.user_id, None, "failed", str(e)[:500],
        )
        raise
    finally:
        try: os.unlink(tmp_path)
        except: pass
    
    # v3.26.0_hotfix_026 - 이력 기록
    _row = result.get("updated") or result.get("inserted") or result.get("total")
    _record_upload_history(
        db, "data_model_legacy", None, file.filename, stored_path,
        len(content), current_user.user_id,
        _row if isinstance(_row, int) else None, "success",
        f"import 결과: {result}"[:500],
    )
    
    return result


# ---------------------------------------------------------------
# v3.26.0_hotfix_026 - 업로드 이력 목록 + 원본 다운로드
# ---------------------------------------------------------------
@router.get("/upload-history")
def list_upload_history(
    kind: str = Query("data_model", description="data_model / data_model_legacy"),
    limit: int = Query(20, ge=1, le=100),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """최근 업로드 이력 목록. 화면의 '최근 업로드 파일' 섹션용."""
    rows = (
        db.query(UploadHistory)
        .filter(UploadHistory.kind == kind)
        .order_by(UploadHistory.uploaded_at.desc())
        .limit(limit)
        .all()
    )
    return {"kind": kind, "items": [r.to_dict() for r in rows]}


@router.get("/upload-history/{hist_id}/download")
def download_upload_original(
    hist_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """업로드 원본 파일 다운로드. 받아서 수정 후 재업로드하는 용도."""
    hist = db.query(UploadHistory).filter(UploadHistory.id == hist_id).first()
    if not hist:
        raise HTTPException(404, "업로드 이력을 찾을 수 없습니다.")
    if not hist.stored_path or not os.path.exists(hist.stored_path):
        raise HTTPException(
            410, "원본 파일이 보관되어 있지 않습니다 "
                 "(hotfix_026 적용 이전 업로드분).",
        )
    return FileResponse(
        hist.stored_path,
        filename=hist.original_filename,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    )


# ---------------------------------------------------------------
# 상세 (컬럼 단위 row)
#   v3.26.0_hotfix_028 - /{id} 는 반드시 구체 경로(/upload-history 등)
#   보다 뒤에 정의해야 한다. FastAPI 는 정의 순서로 매칭하므로
#   /{id} 가 앞서면 GET /upload-history 가 id="upload-history" 로
#   잡혀 422 가 난다. (hotfix_026 라우트 순서 버그 수정)
# ---------------------------------------------------------------
@router.get("/{id}")
def get_data_model(
    id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    obj = db.query(DataModelMeta).filter(DataModelMeta.id == id).first()
    if not obj:
        raise HTTPException(status_code=404, detail="not found")
    return _serialize_full(obj)


# ---------------------------------------------------------------
# 삭제 (전체)
# ---------------------------------------------------------------
@router.delete("")
def delete_all_data_models(
    confirm: str = Query(..., description="'YES_DELETE_ALL' 입력 필요"),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """전체 삭제. ADMIN 전용."""
    if current_user.role != "ADMIN":
        raise HTTPException(status_code=403, detail="ADMIN만 가능")
    if confirm != "YES_DELETE_ALL":
        raise HTTPException(status_code=400, detail="confirm=YES_DELETE_ALL 필요")
    n = db.query(DataModelMeta).delete()
    db.commit()
    return {"deleted": n}


# ---------------------------------------------------------------
# 직렬화
# ---------------------------------------------------------------
def _serialize_brief(obj: DataModelMeta) -> dict:
    """목록용."""
    return {
        "id": obj.id,
        "시스템ID": obj.시스템ID,
        "주제영역": obj.주제영역,
        "테이블물리명": obj.테이블물리명,
        "테이블논리명": obj.테이블논리명,
        "컬럼물리명": obj.컬럼물리명,
        "컬럼논리명": obj.컬럼논리명,
        "담당자": obj.담당자,
        "담당자ID": obj.담당자ID,
        "암호화여부": obj.암호화여부,
        "개인정보여부": obj.개인정보여부,
        "분리보관대상여부": obj.분리보관대상여부,
        "파기대상여부": obj.파기대상여부,
    }


def _serialize_full(obj: DataModelMeta) -> dict:
    """상세 - 모든 컬럼."""
    out = {}
    for col in DataModelMeta.__table__.columns:
        val = getattr(obj, col.name, None)
        if hasattr(val, "isoformat"):
            val = val.isoformat()
        out[col.name] = val
    return out
