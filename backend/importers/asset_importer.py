"""
자산목록 엑셀 import.

원본: L-ONE_전산장비자산목록_v_2_1.xlsm

처리 방식:
1. 시트별로 헤더행 자동 탐지 ('관리번호' 키워드 기반)
2. 다단 헤더(CPU/Memory/Disk 그룹) 합치기
3. 헤더 → DB 컬럼 매핑 (시트별 매핑테이블)
4. 관리번호 기준 UPSERT (있으면 update, 없으면 insert)
5. 변경 발생 시 asset_change_history에 기록
"""
import json
from typing import Optional, Tuple
from datetime import datetime
from openpyxl import load_workbook
from sqlalchemy.orm import Session

from models import (
    AssetPhysical, AssetVirtual, AssetNetwork, AssetStorage,
    AssetEtc, AssetIdle, AssetDatabase, AssetChangeHistory,
)
from core.eos import parse_eos_date
from .base import (
    normalize_header, safe_str, safe_int, safe_float,
    detect_header_row, merge_multi_row_header, ImportResult,
)


# ============================================================
# 시트별 [엑셀 헤더 → 모델 컬럼] 매핑 테이블
# 헤더는 normalize_header()로 정규화된 값(공백/줄바꿈 제거)
# ============================================================

PHYSICAL_MAP = {
    "구분": "구분",
    "관리번호": "관리번호",
    "내/외부망": "내외부망",
    "내외부망": "내외부망",
    "운영유무": "운영유무",
    "서버명": "서버명",
    "현재서버용도": "현재서버용도",
    "초기서버용도": "초기서버용도",
    "제조사": "제조사",
    "모델명": "모델명",
    "장비EOS": "EOS",
    "설치장소": "설치장소",
    "IPAddress": "IP_Address",
    "OSVersion": "OS_Version",
    "OSEOS": "OS_EOS",
    "DBVersion": "DB_Version",
    "DBEOS": "DB_EOS",
    "제품번호(일련번호)": "제품번호",
    "HardwareSpec_CPU_종류": "CPU_종류",
    "HardwareSpec_CPU_속도(GHz)": "CPU_속도",
    "HardwareSpec_CPU_Core": "CPU_Core",
    "HardwareSpec_CPU_수량": "CPU_수량",
    "HardwareSpec_CPU_총Core수": "CPU_총Core수",
    "HardwareSpec_Memory_수량": "Memory_수량",
    "HardwareSpec_Memory_용량(GB)": "Memory_용량GB",
    "HardwareSpec_InternalDisk_용량(GB)": "Disk_용량GB",
    "HardwareSpec_InternalDisk_수량": "Disk_수량",
    "HardwareSpec_InternalDisk_총용량(GB)": "Disk_총용량GB",
    "반입일자": "반입일자",
    "규모구분": "규모구분",
    "비고": "비고",
}

NETWORK_MAP = {
    "구분": "구분",
    "No": "No",
    "관리번호": "관리번호",
    "운영유무": "운영유무",
    "제조사": "제조사",
    "장비명": "장비명",
    "장비EOS": "EOS",
    "현재용도": "현재용도",
    "초기용도": "초기용도",
    "설치장소": "설치장소",
    "IPAddress": "IP_Address",
    "도입일자": "도입일자",
    "시리얼번호": "시리얼번호",
    "비고": "비고",
}

STORAGE_MAP = {
    "No": "No",
    "관리번호": "관리번호",
    "운영유무": "운영유무",
    "제조사": "제조사",
    "장비명": "장비명",
    "장비EOS": "EOS",
    "현재용도": "현재용도",
    "초기용도": "초기용도",
    "설치장소": "설치장소",
    "DAE(EA)": "DAE",
    "디스크수량_사이즈(GB/TB)": "디스크사이즈",
    "디스크수량_갯수": "디스크갯수",
    "디스크수량_물리용량(GB/TB)": "물리용량",
    "디스크수량_합계(GB/TB)": "합계용량",
    "반입일자": "반입일자",
    "비고": "비고",
}

ETC_MAP = {
    "구분": "구분",
    "관리번호": "관리번호",
    "운영유무": "운영유무",
    "제조사": "제조사",
    "모델명": "모델명",
    "현재용도": "현재용도",
    "초기용도": "초기용도",
    "설치장소": "설치장소",
    "시리얼넘버": "시리얼번호",
    "도입일자": "도입일자",
    "비고": "비고",
}

DATABASE_MAP = {
    "번호": "번호",
    "구분(대)": "구분_대",
    "구분(중)": "구분_중",
    "구분(소)": "구분_소",
    "서버명": "서버명",
    "DB명": "DB명",
    "SID": "SID",
    "호스트명": "호스트명",
    "PhysicalIP": "Physical_IP",
    "ServiceIP": "Service_IP",
    "리스너포트": "리스너포트",
}


# ============================================================
# 공통 import 함수
# ============================================================
def _row_to_dict(headers: list, row: tuple) -> dict:
    """엑셀 행을 {정규화된헤더: 값} dict로."""
    return {
        normalize_header(headers[i]): row[i]
        for i in range(min(len(headers), len(row)))
        if normalize_header(headers[i])  # 빈 헤더 제외
    }


def _apply_mapping(model_cls, row_dict: dict, mapping: dict,
                   user_id: Optional[str], extra: Optional[dict] = None):
    """매핑테이블에 따라 모델 인스턴스용 데이터 생성."""
    data = {"담당팀": "OPS", "created_by": user_id, "updated_by": user_id}

    for excel_header, db_col in mapping.items():
        v = row_dict.get(excel_header)
        if v is None:
            continue

        # 타입 변환
        col = getattr(model_cls, db_col, None)
        if col is None:
            continue

        col_type = str(col.type)
        if "INT" in col_type.upper() or col_type.upper() == "INTEGER":
            data[db_col] = safe_int(v)
        elif "FLOAT" in col_type.upper() or "NUMERIC" in col_type.upper():
            data[db_col] = safe_float(v)
        else:
            data[db_col] = safe_str(v)

    # EOS 파싱
    if "EOS" in data and data.get("EOS"):
        data["eos_date"] = parse_eos_date(data["EOS"])

    if extra:
        data.update(extra)

    return data


def _upsert(db: Session, model_cls, data: dict,
            user_id: Optional[str], history_records: list) -> str:
    """관리번호 기준 UPSERT. 'inserted' / 'updated' / 'skipped' 반환."""
    mgmt_no = data.get("관리번호")
    if not mgmt_no:
        return "skipped"

    existing = db.query(model_cls).filter(model_cls.관리번호 == mgmt_no).first()

    if existing is None:
        # 신규 INSERT
        obj = model_cls(**data)
        db.add(obj)
        history_records.append({
            "asset_table": model_cls.__tablename__,
            "관리번호": mgmt_no,
            "change_type": "CREATE",
            "field_name": None,
            "before_value": None,
            "after_value": "import",
            "changed_by": user_id,
        })
        return "inserted"

    # 기존 행 UPDATE - 변경된 필드만
    changed_any = False
    for k, new_v in data.items():
        if k in ("created_by", "created_at"):
            continue
        old_v = getattr(existing, k, None)
        if old_v != new_v and new_v is not None:
            history_records.append({
                "asset_table": model_cls.__tablename__,
                "관리번호": mgmt_no,
                "change_type": "UPDATE",
                "field_name": k,
                "before_value": str(old_v) if old_v is not None else None,
                "after_value": str(new_v) if new_v is not None else None,
                "changed_by": user_id,
            })
            setattr(existing, k, new_v)
            changed_any = True

    return "updated" if changed_any else "skipped"


def _import_simple_sheet(
    db: Session, ws, model_cls, mapping: dict,
    user_id: Optional[str], result: ImportResult, sheet_name: str,
):
    """단순 시트(헤더 1~3단, 일반 데이터)의 import."""
    # 시트별 헤더 탐색 키워드
    header_keyword = "관리번호"
    if sheet_name == "DB정보(전체)":
        header_keyword = "DB명"

    header_row = detect_header_row(ws, max_check_rows=15, required_keyword=header_keyword)
    if header_row is None:
        result.add_sheet(sheet_name, 0, 0, 0, [f"헤더행을 찾지 못함 (키워드: {header_keyword})"])
        return

    # 다단 헤더 폭
    if sheet_name == "물리서버":
        span = 3
    elif sheet_name == "스토리지":
        span = 2
    else:
        span = 1
    headers = merge_multi_row_header(ws, header_row, span_rows=span)

    inserted = updated = skipped = 0
    errors = []
    history_buf = []
    seen_in_this_run = set()

    # DB정보는 관리번호 컬럼이 없어 번호+DB명으로 임시 식별자 생성
    use_synthetic_id = (sheet_name == "DB정보(전체)")

    data_start = header_row + span
    for r in range(data_start, ws.max_row + 1):
        row = tuple(ws.cell(row=r, column=c).value for c in range(1, ws.max_column + 1))
        if all(v is None or str(v).strip() == "" for v in row):
            continue

        try:
            row_dict = _row_to_dict(headers, row)

            if use_synthetic_id:
                # DB정보: "DB-{번호}-{DB명}" 형태로 식별자 생성
                번호 = safe_str(row_dict.get("번호"))
                db명 = safe_str(row_dict.get("DB명"))
                if not 번호 and not db명:
                    continue
                mgmt = f"DB-{번호 or '?'}-{db명 or '?'}"[:32]
            else:
                mgmt = safe_str(row_dict.get("관리번호"))

            if not mgmt:
                continue
            if mgmt in ("무상제공", "미정", "예비", "미사용", "TBD"):
                skipped += 1
                continue
            if mgmt in seen_in_this_run:
                skipped += 1
                continue
            seen_in_this_run.add(mgmt)

            data = _apply_mapping(model_cls, row_dict, mapping, user_id)
            data["관리번호"] = mgmt
            outcome = _upsert(db, model_cls, data, user_id, history_buf)
            if outcome == "inserted":
                inserted += 1
            elif outcome == "updated":
                updated += 1
            else:
                skipped += 1
        except Exception as e:
            errors.append(f"row {r}: {type(e).__name__}: {e}")

    for h in history_buf:
        db.add(AssetChangeHistory(**h))

    try:
        db.commit()
    except Exception as e:
        db.rollback()
        errors.append(f"COMMIT FAIL: {type(e).__name__}: {e}")
        inserted = updated = 0

    result.add_sheet(sheet_name, inserted, updated, skipped, errors)


def _import_virtual_sheet(
    db: Session, ws, user_id: Optional[str],
    result: ImportResult, sheet_name: str = "가상화서버",
):
    """가상화서버 시트는 169열로 너무 넓어 별도 처리.
    핵심 컬럼만 매핑하고 raw_json에 원본 행 보존."""
    header_row = detect_header_row(ws, max_check_rows=15, required_keyword="구분")
    if header_row is None:
        result.add_sheet(sheet_name, 0, 0, 0, ["헤더행을 찾지 못함"])
        return

    headers = merge_multi_row_header(ws, header_row, span_rows=3)

    inserted = updated = skipped = 0
    errors = []
    history_buf = []
    seen = set()

    data_start = header_row + 3
    for r in range(data_start, ws.max_row + 1):
        row = tuple(ws.cell(row=r, column=c).value for c in range(1, ws.max_column + 1))
        if all(v is None or str(v).strip() == "" for v in row):
            continue
        try:
            row_dict = _row_to_dict(headers, row)
            # 가상화는 헤더가 "할당노드_서버명", "할당노드_Hostname" 형태
            hostname = (safe_str(row_dict.get("할당노드_Hostname"))
                        or safe_str(row_dict.get("Hostname")))
            서버명 = (safe_str(row_dict.get("할당노드_서버명"))
                     or safe_str(row_dict.get("서버명")))
            if not hostname and not 서버명:
                continue
            관리번호 = (hostname or 서버명)[:32]
            if 관리번호 in seen:
                skipped += 1
                continue
            seen.add(관리번호)

            data = {
                "관리번호": 관리번호,
                "담당팀": "OPS",
                "created_by": user_id,
                "updated_by": user_id,
                "운영유무": safe_str(row_dict.get("운영유무")) or "운영중",  # 가상서버 운영유무 - 없으면 기본 '운영중'
                "Hostname": hostname,
                "서버명": 서버명,
                "클러스터구분": safe_str(row_dict.get("클러스터구분")),
                "HCI_Pool구분": safe_str(row_dict.get("HCIPool구분")),
                "노드구분": safe_str(row_dict.get("노드구분")),
                "제조사": safe_str(row_dict.get("서버정보_제조사")) or safe_str(row_dict.get("제조사")),
                "모델명": safe_str(row_dict.get("서버정보_모델명")) or safe_str(row_dict.get("모델명")),
                "서버환경": safe_str(row_dict.get("서버환경")),
                "OS": safe_str(row_dict.get("OS")),
                "OS_Version": safe_str(row_dict.get("OSVersion")),
                "OS_EOS": safe_str(row_dict.get("OSEOS")),
                "EOS": safe_str(row_dict.get("OSEOS")),
                "서버용도": safe_str(row_dict.get("서버용도")),
                "vCPU": (safe_int(row_dict.get("CPU(Physical)/vCPU_할당"))
                         or safe_int(row_dict.get("CPU(Physical)/vCPU"))
                         or safe_int(row_dict.get("vCPU"))),
                "Memory_GB": (safe_int(row_dict.get("Memory(GB)_할당"))
                              or safe_int(row_dict.get("Memory(GB)"))),
                "raw_json": json.dumps(
                    {k: safe_str(v) for k, v in row_dict.items() if v is not None},
                    ensure_ascii=False, default=str
                )[:8000],
            }
            data["eos_date"] = parse_eos_date(data["EOS"])

            outcome = _upsert(db, AssetVirtual, data, user_id, history_buf)
            if outcome == "inserted":
                inserted += 1
            elif outcome == "updated":
                updated += 1
            else:
                skipped += 1
        except Exception as e:
            errors.append(f"row {r}: {type(e).__name__}: {e}")

    for h in history_buf:
        db.add(AssetChangeHistory(**h))

    try:
        db.commit()
    except Exception as e:
        db.rollback()
        errors.append(f"COMMIT FAIL: {type(e).__name__}: {e}")
        inserted = updated = 0

    result.add_sheet(sheet_name, inserted, updated, skipped, errors)


# ============================================================
# 메인 진입점
# ============================================================
def import_asset_workbook(
    db: Session, file_path: str, user_id: Optional[str] = None,
    sheets_filter: Optional[list] = None,
) -> ImportResult:
    """자산목록 엑셀 통째로 import.

    Args:
        db: SQLAlchemy 세션
        file_path: .xlsx 또는 .xlsm 경로
        user_id: 작업자 ID
        sheets_filter: 특정 시트만 import 하고 싶을 때 ["물리서버", ...]
    """
    wb = load_workbook(file_path, data_only=True, keep_vba=False)
    result = ImportResult()

    sheet_handlers = [
        ("물리서버", AssetPhysical, PHYSICAL_MAP, _import_simple_sheet),
        ("네트워크", AssetNetwork, NETWORK_MAP, _import_simple_sheet),
        ("스토리지", AssetStorage, STORAGE_MAP, _import_simple_sheet),
        ("기타", AssetEtc, ETC_MAP, _import_simple_sheet),
        ("DB정보(전체)", AssetDatabase, DATABASE_MAP, _import_simple_sheet),
    ]

    for sheet_name, model_cls, mapping, handler in sheet_handlers:
        if sheets_filter and sheet_name not in sheets_filter:
            continue
        if sheet_name not in wb.sheetnames:
            continue
        ws = wb[sheet_name]
        handler(db, ws, model_cls, mapping, user_id, result, sheet_name)

    # 가상화서버 (별도 핸들러)
    if (not sheets_filter or "가상화서버" in sheets_filter) and "가상화서버" in wb.sheetnames:
        _import_virtual_sheet(db, wb["가상화서버"], user_id, result)

    # 시트별로 commit 했으므로 여기서는 추가 commit 불필요
    return result
