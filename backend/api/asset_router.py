"""
자산 관리 API.

엔드포인트:
  GET  /api/assets/summary           : 종류별 수량 요약 (대시보드용)
  GET  /api/assets/eos               : EOS 임박 자산 (색상 그룹별)
  GET  /api/assets/{kind}            : 종류별 목록 (검색/필터/페이징)
  GET  /api/assets/{kind}/{id}       : 단건 조회
  POST /api/assets/{kind}            : 신규 등록
  PUT  /api/assets/{kind}/{id}       : 수정
  DELETE /api/assets/{kind}/{id}     : 삭제
  GET  /api/assets/search            : 통합검색 (관리번호/IP/서버명)

kind: physical / virtual / network / storage / etc / idle / database
"""
from typing import Optional
from datetime import date
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel
from sqlalchemy.orm import Session
from sqlalchemy import or_, func

from core.database import get_db
from core.auth import (
    get_current_user, ROLE_VIEWER, can_modify_asset,
)
from core.audit import write_audit, ACT_CREATE, ACT_UPDATE, ACT_DELETE, ACT_VIEW
from core.eos import eos_status, eos_status_text
from models import (
    AssetPhysical, AssetVirtual, AssetNetwork, AssetStorage,
    AssetEtc, AssetIdle, AssetDatabase, AssetChangeHistory,
)


router = APIRouter(prefix="/api/assets", tags=["assets"])


# kind → (모델클래스, 한글명, IP검색컬럼명들, 이름검색컬럼명들)
KIND_MAP = {
    "physical":  (AssetPhysical, "물리서버", ["IP_Address"], ["서버명", "현재서버용도"]),
    "virtual":   (AssetVirtual,  "가상화서버", [], ["서버명", "Hostname", "서버용도"]),
    "network":   (AssetNetwork,  "네트워크", ["IP_Address"], ["장비명", "현재용도"]),
    "storage":   (AssetStorage,  "스토리지", [], ["장비명", "현재용도"]),
    "etc":       (AssetEtc,      "기타", [], ["모델명", "현재용도"]),
    "idle":      (AssetIdle,     "유휴", [], ["모델명", "원래용도"]),
    "database":  (AssetDatabase, "DB정보", ["Physical_IP", "Service_IP"], ["DB명", "호스트명"]),
}


def _get_model(kind: str):
    if kind not in KIND_MAP:
        raise HTTPException(404, f"알 수 없는 자산종류: {kind}")
    return KIND_MAP[kind]


def _serialize(obj) -> dict:
    """SQLAlchemy 객체 → dict. EOS 색상 정보 포함."""
    d = {}
    for col in obj.__table__.columns:
        v = getattr(obj, col.name)
        if isinstance(v, date):
            d[col.name] = v.isoformat()
        else:
            d[col.name] = v

    # EOS 상태 부가정보
    if hasattr(obj, "eos_date"):
        color, days = eos_status(getattr(obj, "eos_date"))
        d["_eos_color"] = color
        d["_eos_days"] = days
        d["_eos_label"] = eos_status_text(color)

    return d


# ============================================================
# 요약 / 대시보드
# ============================================================
@router.get("/summary")
def summary(
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """자산 종류별 수량 요약. 운영유무는 다양한 표기를 모두 인정 (대소문자 무관)."""
    out = {}
    for kind, (model_cls, label, _, _) in KIND_MAP.items():
        total = db.query(func.count(model_cls.id)).scalar() or 0
        # 운영중으로 인정할 패턴 (대소문자 무관 LIKE):
        # "운영*", "사용*", "Active", "Running", "Y", "On", "true", "1"
        # 폐기/유휴/보류는 제외
        upper_col = func.upper(func.trim(model_cls.운영유무))
        operating_conds = [
            upper_col.like("운영%"),     # 운영중/운영/운영가동
            upper_col.like("사용%"),     # 사용중/사용
            upper_col.like("ACTIVE%"),
            upper_col.like("RUNNING%"),
            upper_col == "Y",
            upper_col == "YES",
            upper_col == "ON",
            upper_col == "TRUE",
            upper_col == "1",
            upper_col == "정상",
            upper_col.like("가동%"),
        ]
        operating = db.query(func.count(model_cls.id)).filter(
            or_(*operating_conds)
        ).scalar() or 0
        out[kind] = {
            "label": label,
            "total": total,
            "operating": operating,
        }
    return out


@router.get("/by-os")
def by_os(
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """
    서버 OS 구분별 집계 (물리 + 가상).
    
    원본 데이터는 자유 입력이라 'RedHat Linux', 'LINUX', 'Redhat Linux' 등이 별개로 들어옴.
    → 정규화 로직으로 묶어서 보여주고, 원본 값 detail로 펼침 가능.
    """
    from collections import Counter

    OPERATING_VALUES = {"운영중", "운영", "사용중", "사용", "Active", "active", "ACTIVE", "Y", "y"}

    def normalize_os(raw: str) -> str:
        """OS 원본 값을 대분류로 정규화."""
        if not raw or not raw.strip():
            return "미분류"
        s = raw.strip().upper()
        if "WINDOW" in s or s.startswith("WIN"):
            return "Windows"
        if any(k in s for k in ["LINUX", "REDHAT", "RED HAT", "RHEL", "CENTOS", "UBUNTU",
                                "DEBIAN", "FEDORA", "ROCKY", "ALMA", "SUSE", "ORACLE LINUX"]):
            return "Linux"
        if any(k in s for k in ["UNIX", "AIX", "SOLARIS", "HP-UX", "HPUX", "HP UX"]):
            return "Unix"
        if "MAC" in s or "OSX" in s or s == "DARWIN":
            return "macOS"
        return raw.strip()

    def normalize_raw(raw: str) -> str:
        """원본 OS 표기를 대소문자 정규화하여 같은 표기끼리 묶음.
        예: 'RedHat Linux', 'redhat linux', 'REDHAT LINUX' → 'Redhat Linux'
            'LINUX', 'linux', 'Linux' → 'Linux'
        """
        if not raw or not raw.strip():
            return "(빈값)"
        s = raw.strip()
        # Title Case (단어별 첫 글자 대문자) - 단, 약어(RHEL, AIX, OS) 등은 보존하기 어려우니
        # 단순히 .lower() 키로 그룹핑하고 첫 등장 표기를 대표로 사용
        return s

    # 그룹별 집계 컨테이너
    # raw_os: { lowercase_key: {"display": 첫_등장_표기, "total", "physical", "virtual"} }
    groups = {}

    for model_cls, os_col_name, kind in (
        (AssetPhysical, "구분", "physical"),
        (AssetVirtual, "OS", "virtual"),
    ):
        os_col = getattr(model_cls, os_col_name, None)
        if os_col is None:
            continue
        rows = db.query(os_col, model_cls.OS_Version, model_cls.운영유무).all()
        for raw_os, os_ver, op in rows:
            group = normalize_os(raw_os)
            g = groups.setdefault(group, {
                "total": 0, "operating": 0, "physical": 0, "virtual": 0,
                "raw_os": {},  # { lower_key: {display, total, physical, virtual} }
                "versions": Counter(),
            })
            g["total"] += 1
            if op in OPERATING_VALUES:
                g["operating"] += 1
            if kind == "physical":
                g["physical"] += 1
            else:
                g["virtual"] += 1
            # 원본 OS 표기 - 대소문자 무관 그룹핑 (첫 등장 표기를 display로 사용)
            orig_raw = (raw_os or "(빈값)").strip() or "(빈값)"
            lower_key = orig_raw.lower()
            ro = g["raw_os"].setdefault(lower_key, {
                "display": orig_raw, "total": 0, "physical": 0, "virtual": 0,
            })
            ro["total"] += 1
            if kind == "physical":
                ro["physical"] += 1
            else:
                ro["virtual"] += 1
            if os_ver:
                # OS_Version도 동일 처리 (대소문자 정규화하여 같은 버전 묶기)
                g["versions"][os_ver.strip().lower()] += 1
                # 표시용 첫 등장 표기는 별도 보관
                if not hasattr(g, "_ver_display"):
                    pass  # versions Counter는 lower 키 / 표시는 별도

            if os_ver:
                # 별도 보관: lower → display 매핑 (없으면 첫 등장 사용)
                ver_lower = os_ver.strip().lower()
                if "_ver_display" not in g:
                    g["_ver_display"] = {}
                if ver_lower not in g["_ver_display"]:
                    g["_ver_display"][ver_lower] = os_ver.strip()

    # 결과 정렬 (total desc)
    sorted_groups = sorted(groups.items(), key=lambda x: -x[1]["total"])

    result = []
    for group_name, g in sorted_groups:
        # 원본 OS 표기 detail (total desc 정렬, display 표기 사용)
        raw_details = sorted(
            [{"raw": ro["display"], "count": ro["total"], "physical": ro["physical"], "virtual": ro["virtual"]}
             for ro in g["raw_os"].values()],
            key=lambda x: -x["count"],
        )
        # 상위 3개 버전 - lower 키로 묶고 display 표기 사용
        ver_display = g.get("_ver_display", {})
        top_versions = [
            {"version": ver_display.get(v, v), "count": c}
            for v, c in g["versions"].most_common(3)
        ]
        result.append({
            "os": group_name,
            "total": g["total"],
            "operating": g["operating"],
            "physical": g["physical"],
            "virtual": g["virtual"],
            "raw_details": raw_details,
            "top_versions": top_versions,
        })
    return result


@router.get("/eos")
def eos_dashboard(
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """EOS 임박 자산 대시보드. 색상별 그룹화."""
    today = date.today()
    result = {"red": [], "orange": [], "yellow": [], "unknown_count": 0}

    for kind, (model_cls, label, _, _) in KIND_MAP.items():
        if not hasattr(model_cls, "eos_date"):
            continue
        rows = db.query(model_cls).filter(
            model_cls.eos_date.isnot(None),
            model_cls.운영유무 == "운영중",
        ).all()
        for r in rows:
            color, days = eos_status(r.eos_date, today)
            if color in ("red", "orange", "yellow"):
                # 가벼운 dict만
                result[color].append({
                    "kind": kind,
                    "kind_label": label,
                    "관리번호": r.관리번호,
                    "이름": getattr(r, "서버명", None) or getattr(r, "장비명", None) or
                            getattr(r, "모델명", None) or getattr(r, "DB명", None),
                    "용도": getattr(r, "현재서버용도", None) or
                            getattr(r, "현재용도", None) or
                            getattr(r, "서버용도", None),
                    "EOS": r.EOS,
                    "eos_date": r.eos_date.isoformat() if r.eos_date else None,
                    "days_remaining": days,
                })
        unknown = db.query(func.count(model_cls.id)).filter(
            model_cls.eos_date.is_(None),
            model_cls.운영유무 == "운영중",
        ).scalar() or 0
        result["unknown_count"] += unknown

    # 잔여일 오름차순(빠른 것부터)
    for c in ["red", "orange", "yellow"]:
        result[c].sort(key=lambda x: x["days_remaining"] if x["days_remaining"] is not None else 99999)

    return result


# ============================================================
# 통합 검색
# ============================================================
@router.get("/eos/export")
def export_eos_dashboard(
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """EOS 임박 자산을 엑셀로 다운로드. 빨강/주황/노랑 통합."""
    from fastapi.responses import Response
    from urllib.parse import quote
    from core.excel_export import make_excel, make_filename, EOS_LABEL
    from core.audit import write_audit, ACT_EXPORT
    from datetime import date as _date

    today = _date.today()
    rows_out = []

    for kind, (model_cls, kind_label, _, _) in KIND_MAP.items():
        if not hasattr(model_cls, "eos_date"):
            continue
        rows = db.query(model_cls).filter(
            model_cls.eos_date.isnot(None),
            model_cls.운영유무 == "운영중",
        ).all()
        for r in rows:
            color, days = eos_status(r.eos_date, today)
            if color in ("red", "orange", "yellow"):
                rows_out.append({
                    "kind_label": kind_label,
                    "관리번호": r.관리번호,
                    "이름": getattr(r, "서버명", None) or getattr(r, "장비명", None) or
                            getattr(r, "모델명", None) or getattr(r, "DB명", None) or "",
                    "용도": getattr(r, "현재서버용도", None) or
                            getattr(r, "현재용도", None) or
                            getattr(r, "서버용도", None) or "",
                    "EOS": r.EOS,
                    "eos_date": r.eos_date.isoformat() if r.eos_date else None,
                    "_eos_color": color,
                    "_eos_label": EOS_LABEL.get(color, ""),
                    "_eos_days": days,
                    "설치장소": getattr(r, "설치장소", None) or "",
                })

    # 잔여일 오름차순 (가장 위험한 것부터)
    rows_out.sort(key=lambda x: x["_eos_days"] if x["_eos_days"] is not None else 99999)

    columns = [
        {"key": "_eos_label", "label": "EOS등급", "width": 10},
        {"key": "_eos_days",  "label": "잔여일",  "width": 10},
        {"key": "kind_label", "label": "자산종류","width": 10},
        {"key": "관리번호",   "label": "관리번호","width": 12},
        {"key": "이름",       "label": "자산명",  "width": 22},
        {"key": "용도",       "label": "용도",    "width": 30},
        {"key": "EOS",        "label": "EOS(원본)", "width": 14},
        {"key": "eos_date",   "label": "EOS(날짜)", "width": 12},
        {"key": "설치장소",   "label": "위치",    "width": 12},
    ]

    excel_bytes = make_excel(
        sheet_name="EOS임박자산",
        columns=columns,
        rows=rows_out,
        apply_eos_color=True,
    )
    filename = make_filename("EOS임박자산")

    write_audit(
        db, user_id=current_user.user_id, action=ACT_EXPORT,
        target_type="asset.eos", target_id=filename,
        detail={"count": len(rows_out)},
    )
    db.commit()

    encoded_name = quote(filename)
    return Response(
        content=excel_bytes,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={
            "Content-Disposition": f"attachment; filename*=UTF-8''{encoded_name}",
        },
    )


# ============================================================
# 엑셀 export (자산 종류별)
# ============================================================
@router.get("/export/{kind}")
def export_assets(
    kind: str,
    q: Optional[str] = Query(None),
    eos_color: Optional[str] = Query(None),
    operating: Optional[str] = Query(None),
    sort_by: Optional[str] = Query(None),
    sort_dir: Optional[str] = Query("asc"),
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """현재 필터/검색/정렬 결과를 엑셀로 다운로드.

    화면에서 보고 있는 그대로 export. 페이징은 무시하고 필터링된 전체를 출력.
    """
    from fastapi.responses import Response
    from urllib.parse import quote
    from core.excel_export import make_excel, make_filename, EOS_LABEL
    from core.audit import write_audit, ACT_EXPORT

    model_cls, label, ip_cols, name_cols = _get_model(kind)

    query = db.query(model_cls)
    if q:
        qstr = f"%{q}%"
        conds = [model_cls.관리번호.ilike(qstr)]
        for col in ip_cols + name_cols:
            if hasattr(model_cls, col):
                conds.append(getattr(model_cls, col).ilike(qstr))
        query = query.filter(or_(*conds))
    if operating:
        query = query.filter(model_cls.운영유무 == operating)
    if sort_by and hasattr(model_cls, sort_by):
        col = getattr(model_cls, sort_by)
        query = query.order_by(col.desc() if sort_dir == "desc" else col.asc())
    else:
        query = query.order_by(model_cls.관리번호)

    rows = query.all()
    items = [_serialize(r) for r in rows]

    # EOS 색상 필터 (메모리)
    if eos_color:
        items = [i for i in items if i.get("_eos_color") == eos_color]

    # 컬럼 정의 - 모델 컬럼 + EOS 보조 컬럼
    skip_cols = {"id", "raw_json", "created_at", "updated_at", "created_by", "updated_by"}
    db_cols = [c.name for c in model_cls.__table__.columns if c.name not in skip_cols]

    # EOS 등급/잔여일 컬럼을 EOS 옆에 추가
    columns = []
    for cn in db_cols:
        # 컬럼 너비 추정
        w = 15
        if cn == "관리번호": w = 12
        elif "_IP" in cn or cn == "IP_Address": w = 14
        elif cn in ("비고", "현재서버용도", "현재용도", "서버용도"): w = 30
        elif cn in ("OS_Version", "장비명"): w = 20

        columns.append({"key": cn, "label": cn, "width": w})

        # EOS 컬럼 다음에 EOS등급/잔여일 추가
        if cn == "EOS":
            columns.append({"key": "_eos_label", "label": "EOS등급", "width": 10})
            columns.append({"key": "_eos_days", "label": "잔여일", "width": 10})

    # rows에 _eos_label 추가 (export용)
    for it in items:
        it["_eos_label"] = EOS_LABEL.get(it.get("_eos_color") or "unknown", "")

    # 엑셀 생성
    excel_bytes = make_excel(
        sheet_name=label,
        columns=columns,
        rows=items,
        apply_eos_color=True,
    )
    filename = make_filename("자산", label)

    # 감사로그
    write_audit(
        db, user_id=current_user.user_id, action=ACT_EXPORT,
        target_type=f"asset.{kind}", target_id=filename,
        detail={"count": len(items), "filters": {"q": q, "eos_color": eos_color, "operating": operating}},
    )
    db.commit()

    # 한글 파일명은 URL 인코딩 + RFC 5987 형식
    encoded_name = quote(filename)
    return Response(
        content=excel_bytes,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={
            "Content-Disposition": f"attachment; filename*=UTF-8''{encoded_name}",
        },
    )


# ============================================================
# 자산 종류별 입력 가능 필드 메타정보
# ============================================================

# 자동/시스템 관리 필드 (등록 시 입력 불필요)
_HIDDEN_FROM_FORM = {
    "id", "created_at", "updated_at", "created_by", "updated_by",
    "raw_json", "eos_date",
    "open_ports", "open_ports_scanned_at",  # 자동수집 결과
}

# 입력 컴포넌트 타입 추정
def _infer_input_type(col) -> str:
    """SQLAlchemy 컬럼 타입 → 프론트 input type 추정."""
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


# 컬럼명 패턴 → 입력 옵션 (select 박스 후보)
_SELECT_OPTIONS = {
    "운영유무": ["운영중", "유지보수", "유휴", "폐기"],
    "담당팀": ["OPS", "DEV", "SECURITY"],
    "내외부망": ["내부망", "DMZ", "외부망"],
    "내외부망구분": ["내부망", "DMZ", "외부망"],
    "서버환경": ["Production", "Staging", "Development", "Test", "DR"],
    "구분": None,  # 자산종류마다 다름 - 자유 입력
}


@router.get("/schema/{kind}")
def get_asset_schema(
    kind: str,
    current_user=Depends(get_current_user),
):
    """자산 종류별 등록/수정 가능한 모든 필드 메타정보.

    프론트엔드의 등록 모달이 이 정보로 동적 입력 폼을 생성.
    상세보기에 보이는 모든 컬럼이 등록 시에도 입력 가능하도록.
    """
    model_cls, label, _, _ = _get_model(kind)
    fields = []
    for col in model_cls.__table__.columns:
        if col.name in _HIDDEN_FROM_FORM:
            continue
        input_type = _infer_input_type(col)
        # select 박스 후보
        options = None
        if col.name in _SELECT_OPTIONS:
            options = _SELECT_OPTIONS[col.name]
        # 필수 여부 (관리번호만 필수)
        required = (col.name == "관리번호") or (not col.nullable and col.default is None and not col.server_default)
        # 길이 제한
        max_length = None
        type_str = str(col.type)
        if "VARCHAR" in type_str or "TEXT" in type_str.upper():
            import re
            m = re.search(r"VARCHAR\((\d+)\)", type_str)
            if m:
                max_length = int(m.group(1))

        fields.append({
            "name": col.name,
            "label": col.name,  # 한글 컬럼명 그대로
            "type": input_type,
            "options": options,
            "required": required,
            "max_length": max_length,
            "comment": col.comment or "",
            "default": col.default.arg if col.default and hasattr(col.default, "arg") else None,
        })
    return {
        "kind": kind,
        "kind_label": label,
        "table_name": model_cls.__tablename__,
        "fields": fields,
    }


# ============================================================
# 스마트 등록 도우미: 관리번호 권고 / IP 중복 체크
# ============================================================

# 자산종류 → 관리번호 접두사
_MGMT_PREFIX_MAP = {
    "physical": "서",
    "network":  "네",
    "storage":  "저",
    "etc":      "기",
    "idle":     "유",
    # virtual은 hostname 기반이므로 권고 안 함
    # database는 별도 형식 (XX-XX-XX) 이라 권고 안 함
}


def _suggest_next_mgmt_no(db: Session, model_cls, kind: str) -> Optional[str]:
    """현재 등록된 관리번호 중 가장 큰 번호 + 1을 권고.

    형식: {접두}{YY}-{NNN}  예: 서26-001

    같은 연도(YY)에 사용된 가장 큰 NNN을 찾고,
    번호 충돌 가능성 있으면 충돌 없는 다음 번호 반환.
    """
    prefix = _MGMT_PREFIX_MAP.get(kind)
    if not prefix:
        return None

    from datetime import datetime
    yy = datetime.now().strftime("%y")  # 26

    # 현재 연도 패턴: 서26-XXX
    pattern = f"{prefix}{yy}-%"
    rows = db.query(model_cls.관리번호).filter(model_cls.관리번호.like(pattern)).all()

    # 번호 추출
    used_numbers = set()
    for (mgmt,) in rows:
        try:
            # "서26-007" → 7
            tail = mgmt.split("-", 1)[1]
            used_numbers.add(int(tail))
        except (ValueError, IndexError):
            continue

    # 가장 큰 번호 + 1 (없으면 1부터)
    next_num = max(used_numbers) + 1 if used_numbers else 1

    # 만약 그 번호가 또 충돌하면 다음 빈 번호 (방어적)
    while next_num in used_numbers:
        next_num += 1

    return f"{prefix}{yy}-{next_num:03d}"


@router.get("/suggest-mgmt-no/{kind}")
def suggest_mgmt_no(
    kind: str,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """다음 관리번호 권고."""
    model_cls, label, _, _ = _get_model(kind)
    suggested = _suggest_next_mgmt_no(db, model_cls, kind)
    if suggested is None:
        return {"suggested": None, "message": f"{label}는 자동 권고 미지원 (Hostname 기반)"}
    return {
        "suggested": suggested,
        "kind": kind,
        "kind_label": label,
        "format_hint": f"{_MGMT_PREFIX_MAP.get(kind, '?')}YY-NNN (예: {suggested})",
    }


@router.get("/check-ip")
def check_ip_duplicate(
    ip: str = Query(..., description="확인할 IP 주소"),
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """입력된 IP가 어느 자산에 이미 등록되어 있는지 확인.

    물리서버, 가상화(raw_json), 네트워크, DB(Service_IP/Physical_IP) 모두 검색.
    """
    import re
    # 간단한 IP 검증
    if not re.match(r"^(?:\d{1,3}\.){3}\d{1,3}$", ip):
        raise HTTPException(400, "올바른 IPv4 형식이 아닙니다.")

    matches = []

    # 1. IP_Address 컬럼이 있는 자산들
    ip_col_models = [
        ("physical", AssetPhysical, "IP_Address"),
        ("network",  AssetNetwork,  "IP_Address"),
    ]
    for kind, model, col in ip_col_models:
        rows = db.query(model).filter(getattr(model, col) == ip).all()
        for r in rows:
            matches.append({
                "kind": kind,
                "kind_label": KIND_MAP[kind][1],
                "id": r.id,
                "관리번호": r.관리번호,
                "이름": getattr(r, "서버명", None) or getattr(r, "장비명", None) or "",
                "용도": getattr(r, "현재서버용도", None) or getattr(r, "현재용도", None) or "",
                "운영유무": r.운영유무,
                "matched_field": col,
            })

    # 2. DB 정보 (Service_IP, Physical_IP)
    for col in ("Service_IP", "Physical_IP"):
        if hasattr(AssetDatabase, col):
            rows = db.query(AssetDatabase).filter(getattr(AssetDatabase, col) == ip).all()
            for r in rows:
                matches.append({
                    "kind": "database",
                    "kind_label": "DB정보",
                    "id": r.id,
                    "관리번호": r.관리번호,
                    "이름": r.DB명 or r.SID or "",
                    "용도": "",
                    "운영유무": getattr(r, "운영유무", None),
                    "matched_field": col,
                })

    # 3. 가상화 (raw_json에서 IP 검색)
    import json as _json
    virtual_rows = db.query(AssetVirtual).filter(AssetVirtual.raw_json.like(f'%{ip}%')).all()
    for v in virtual_rows:
        # raw_json에 정말 그 IP가 있는지 정확히 검사
        try:
            raw = _json.loads(v.raw_json or "{}")
            found = any(ip in str(val) for val in raw.values() if val)
            if found:
                matches.append({
                    "kind": "virtual",
                    "kind_label": "가상화서버",
                    "id": v.id,
                    "관리번호": v.관리번호,
                    "이름": v.서버명 or "",
                    "용도": v.서버용도 or "",
                    "운영유무": v.운영유무,
                    "matched_field": "raw_json",
                })
        except Exception:
            pass

    return {
        "ip": ip,
        "duplicate": len(matches) > 0,
        "match_count": len(matches),
        "matches": matches,
    }


@router.get("/search")
def unified_search(
    q: str = Query(..., min_length=1, description="관리번호/IP/이름"),
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """모든 자산 테이블에서 통합 검색."""
    qstr = f"%{q}%"
    out = []
    for kind, (model_cls, label, ip_cols, name_cols) in KIND_MAP.items():
        conds = [model_cls.관리번호.ilike(qstr)]
        for col in ip_cols:
            if hasattr(model_cls, col):
                conds.append(getattr(model_cls, col).ilike(qstr))
        for col in name_cols:
            if hasattr(model_cls, col):
                conds.append(getattr(model_cls, col).ilike(qstr))
        rows = db.query(model_cls).filter(or_(*conds)).limit(20).all()
        for r in rows:
            out.append({
                "kind": kind,
                "kind_label": label,
                **_serialize(r),
            })
    return {"query": q, "count": len(out), "results": out[:100]}


# ============================================================
# 종류별 목록
# ============================================================
@router.get("/{kind}")
def list_assets(
    kind: str,
    page: int = Query(1, ge=1),
    page_size: int = Query(50, ge=1, le=1000),
    q: Optional[str] = Query(None, description="검색어"),
    eos_color: Optional[str] = Query(None, description="red/orange/yellow/green/unknown"),
    operating: Optional[str] = Query(None, description="운영유무 필터 (운영중/유휴 등)"),
    os: Optional[str] = Query(None, description="OS 그룹 필터 (Linux/Windows/Unix/macOS 또는 원본 표기)"),
    sort_by: Optional[str] = Query(None, description="정렬 컬럼명"),
    sort_dir: Optional[str] = Query("asc", description="asc/desc"),
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    model_cls, label, ip_cols, name_cols = _get_model(kind)

    query = db.query(model_cls)

    if q:
        qstr = f"%{q}%"
        conds = [model_cls.관리번호.ilike(qstr)]
        for col in ip_cols + name_cols:
            if hasattr(model_cls, col):
                conds.append(getattr(model_cls, col).ilike(qstr))
        query = query.filter(or_(*conds))

    if operating:
        # 정규화: "운영중"이면 다양한 동의어 모두 매칭 (대소문자 무관)
        if operating in ("운영중", "운영"):
            upper_col = func.upper(func.trim(model_cls.운영유무))
            query = query.filter(or_(
                upper_col.like("운영%"),
                upper_col.like("사용%"),
                upper_col.like("ACTIVE%"),
                upper_col.like("RUNNING%"),
                upper_col == "Y",
                upper_col == "YES",
                upper_col == "ON",
                upper_col == "TRUE",
                upper_col == "1",
                upper_col == "정상",
                upper_col.like("가동%"),
            ))
        else:
            query = query.filter(model_cls.운영유무 == operating)

    # OS 필터 (서버 종류만 - physical/virtual)
    if os and kind in ("physical", "virtual"):
        os_col_name = "구분" if kind == "physical" else "OS"
        os_col = getattr(model_cls, os_col_name, None)
        if os_col is not None:
            os_upper = os.upper()
            # 그룹 키워드별 매핑 - 원본 자유입력 표기 모두 포함
            os_patterns = {
                "LINUX":   ["LINUX", "REDHAT", "RED HAT", "RHEL", "CENTOS", "UBUNTU",
                            "DEBIAN", "FEDORA", "ROCKY", "ALMA", "SUSE", "ORACLE LINUX"],
                "WINDOWS": ["WINDOW", "WIN"],
                "UNIX":    ["UNIX", "AIX", "SOLARIS", "HP-UX", "HPUX", "HP UX"],
                "MACOS":   ["MAC", "OSX", "DARWIN"],
            }
            patterns = os_patterns.get(os_upper)
            if patterns:
                # 그룹 키워드 - 여러 패턴 OR 매칭
                conds = [func.upper(os_col).like(f"%{p}%") for p in patterns]
                query = query.filter(or_(*conds))
            else:
                # 그룹이 아닌 원본 OS 명 그대로 (예: "RedHat Linux") - 정확 매칭(대소문자 무시)
                query = query.filter(func.upper(os_col) == os_upper)

    total = query.count()

    # 정렬
    if sort_by and hasattr(model_cls, sort_by):
        col = getattr(model_cls, sort_by)
        query = query.order_by(col.desc() if sort_dir == "desc" else col.asc())
    else:
        query = query.order_by(model_cls.관리번호)

    rows = query.offset((page - 1) * page_size).limit(page_size).all()

    items = [_serialize(r) for r in rows]

    if eos_color:
        items = [i for i in items if i.get("_eos_color") == eos_color]

    return {
        "kind": kind,
        "kind_label": label,
        "total": total,
        "page": page,
        "page_size": page_size,
        "items": items,
    }


@router.get("/{kind}/by-mgmt/{mgmt_no}")
def get_one(
    kind: str, mgmt_no: str,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    model_cls, _, _, _ = _get_model(kind)
    row = db.query(model_cls).filter(model_cls.관리번호 == mgmt_no).first()
    if not row:
        raise HTTPException(404, "자산을 찾을 수 없습니다.")
    return _serialize(row)


@router.get("/{kind}/{asset_id}")
def get_by_id(
    kind: str, asset_id: int,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    model_cls, _, _, _ = _get_model(kind)
    row = db.query(model_cls).filter(model_cls.id == asset_id).first()
    if not row:
        raise HTTPException(404, "자산을 찾을 수 없습니다.")
    return _serialize(row)


# ============================================================
# 변경이력
# ============================================================
@router.get("/{kind}/{asset_id}/history")
def get_history(
    kind: str, asset_id: int,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    model_cls, _, _, _ = _get_model(kind)
    row = db.query(model_cls).filter(model_cls.id == asset_id).first()
    if not row:
        raise HTTPException(404, "자산을 찾을 수 없습니다.")
    history = db.query(AssetChangeHistory).filter(
        AssetChangeHistory.asset_table == model_cls.__tablename__,
        AssetChangeHistory.관리번호 == row.관리번호,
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
class AssetWriteBody(BaseModel):
    data: dict
    memo: Optional[str] = None


@router.post("/{kind}")
def create_asset(
    kind: str, body: AssetWriteBody, request: Request,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    if current_user.role == ROLE_VIEWER:
        raise HTTPException(403, "조회전용 권한입니다.")

    model_cls, _, _, _ = _get_model(kind)
    data = body.data.copy()
    if not data.get("관리번호"):
        raise HTTPException(400, "관리번호는 필수입니다.")

    if not can_modify_asset(current_user, data.get("담당팀", "OPS")):
        raise HTTPException(403, "해당 팀의 자산만 수정할 수 있습니다.")

    if db.query(model_cls).filter(model_cls.관리번호 == data["관리번호"]).first():
        raise HTTPException(409, "이미 존재하는 관리번호입니다.")

    data.setdefault("담당팀", "OPS")
    data["created_by"] = current_user.user_id
    data["updated_by"] = current_user.user_id

    # 모델 컬럼 외 데이터 제거
    valid_cols = {c.name for c in model_cls.__table__.columns}
    data = {k: v for k, v in data.items() if k in valid_cols}

    obj = model_cls(**data)
    db.add(obj)
    db.flush()

    db.add(AssetChangeHistory(
        asset_table=model_cls.__tablename__,
        관리번호=obj.관리번호,
        change_type="CREATE",
        changed_by=current_user.user_id,
        memo=body.memo,
    ))
    write_audit(
        db, user_id=current_user.user_id, action=ACT_CREATE,
        target_type=f"asset.{kind}", target_id=obj.관리번호,
        detail={"data": {k: str(v)[:100] for k, v in data.items()}},
        ip_address=request.client.host if request.client else None,
    )
    db.commit()
    db.refresh(obj)
    return _serialize(obj)


@router.put("/{kind}/{asset_id}")
def update_asset(
    kind: str, asset_id: int, body: AssetWriteBody, request: Request,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    model_cls, _, _, _ = _get_model(kind)
    obj = db.query(model_cls).filter(model_cls.id == asset_id).first()
    if not obj:
        raise HTTPException(404, "자산을 찾을 수 없습니다.")
    if not can_modify_asset(current_user, obj.담당팀):
        raise HTTPException(403, "해당 팀의 자산만 수정할 수 있습니다.")

    valid_cols = {c.name for c in model_cls.__table__.columns}
    changes_for_audit = {}
    for k, new_v in body.data.items():
        if k not in valid_cols or k in ("id", "관리번호", "created_at", "created_by"):
            continue
        old_v = getattr(obj, k)
        if old_v != new_v:
            changes_for_audit[k] = {"before": str(old_v)[:100] if old_v is not None else None,
                                     "after": str(new_v)[:100] if new_v is not None else None}
            db.add(AssetChangeHistory(
                asset_table=model_cls.__tablename__,
                관리번호=obj.관리번호,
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
            target_type=f"asset.{kind}", target_id=obj.관리번호,
            detail=changes_for_audit,
            ip_address=request.client.host if request.client else None,
        )
    db.commit()
    db.refresh(obj)
    return _serialize(obj)


@router.delete("/{kind}/{asset_id}")
def delete_asset(
    kind: str, asset_id: int, request: Request,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    model_cls, _, _, _ = _get_model(kind)
    obj = db.query(model_cls).filter(model_cls.id == asset_id).first()
    if not obj:
        raise HTTPException(404, "자산을 찾을 수 없습니다.")
    if not can_modify_asset(current_user, obj.담당팀):
        raise HTTPException(403, "해당 팀의 자산만 삭제할 수 있습니다.")

    mgmt = obj.관리번호
    db.add(AssetChangeHistory(
        asset_table=model_cls.__tablename__,
        관리번호=mgmt,
        change_type="DELETE",
        changed_by=current_user.user_id,
    ))
    write_audit(
        db, user_id=current_user.user_id, action=ACT_DELETE,
        target_type=f"asset.{kind}", target_id=mgmt,
        ip_address=request.client.host if request.client else None,
    )
    db.delete(obj)
    db.commit()
    return {"ok": True, "deleted": mgmt}
