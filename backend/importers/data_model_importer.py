"""
v3.21 - 데이터 모델 메타 엑셀 importer (컬럼 단위).

원본 엑셀: 테이블_및_컬럼_용어포함_.xlsx
- 시트 [계정계 테이블 / 정보계 테이블 / ...]: 컬럼 단위 메타 → DataModelMeta
- 시트 [용어]: 표준단어 사전 → DebugDictionary(category=WORD)

본부장님 결정: 새 엑셀이 새 기준 → TRUNCATE + INSERT.

성능: 68,566 row + 76,064 row = 14만 row.
SQLAlchemy ORM은 add_all로 5천~만 row/sec 정도 → 30초 이내 완료 예상.
대량 INSERT는 bulk_insert_mappings로 추가 가속.
"""
from datetime import datetime
from typing import Iterable, Optional
from openpyxl import load_workbook
from sqlalchemy.orm import Session
from sqlalchemy import delete, func

from models import DataModelMeta, DebugDictionary


# 데이터 모델 시트 헤더 → 모델 필드 매핑
COLUMN_HEADER_MAP = {
    "주제영역": "주제영역",
    "테이블물리명": "테이블물리명",
    "테이블논리명": "테이블논리명",
    "컬럼물리명": "컬럼물리명",
    "컬럼논리명": "컬럼논리명",
    "개인정보여부": "개인정보여부",
    "분리보관대상여부": "분리보관대상여부",
    "분리보관파기주기": "분리보관파기주기",
    "분리보관파기주기구분": "분리보관파기주기구분",
    "파기대상여부": "파기대상여부",
    "제외대상여부": "제외대상여부",
    "제외대상사유": "제외대상사유",
    "협의내용": "협의내용",
}

# 용어 시트 헤더 (DebugDictionary로 매핑)
TERM_HEADER = {"용어구분", "표준단어논리명", "표준단어물리명", "설명"}

# 데이터 모델 시트 식별: 컬럼 단위 메타가 있는 시트
def _is_column_meta_sheet(headers: list) -> bool:
    """헤더에 '테이블물리명' + '컬럼물리명' 둘 다 있으면 컬럼 메타 시트."""
    s = set(headers)
    return "테이블물리명" in s and "컬럼물리명" in s


def _is_term_sheet(headers: list) -> bool:
    """헤더가 용어 시트 형태."""
    s = set(headers)
    return "표준단어물리명" in s and "표준단어논리명" in s


def _norm(v) -> Optional[str]:
    """엑셀 셀 값을 문자열로. NaN/공백은 None."""
    if v is None:
        return None
    s = str(v).strip()
    if not s or s.lower() == "nan":
        return None
    return s


def import_data_model_meta(file_path: str, db: Session, user_id: str = "system") -> dict:
    """
    엑셀의 컬럼 단위 메타 시트를 모두 읽어 DataModelMeta에 적재.
    + 용어 시트가 있으면 DebugDictionary(category=WORD)에 적재.
    
    동작: TRUNCATE + INSERT.
    - DataModelMeta 전체 DELETE
    - DebugDictionary 중 source='엑셀_용어시트'인 것만 DELETE (다른 사전은 보존)
    
    반환:
    {
      "ok": True,
      "data_model": {"sheets": ["계정계 테이블"], "rows_inserted": 68566},
      "dictionary": {"sheets": ["용어"], "rows_inserted": 76064, "skipped": 0}
    }
    """
    started = datetime.now()
    
    wb = load_workbook(file_path, read_only=True, data_only=True)
    
    column_sheets = []   # [(sheet_name, header_row, data_iter)]
    term_sheets = []
    
    for sheet_name in wb.sheetnames:
        ws = wb[sheet_name]
        # 첫 행 = 헤더
        try:
            header_row = next(ws.iter_rows(min_row=1, max_row=1, values_only=True))
        except StopIteration:
            continue
        headers = [_norm(c) for c in header_row]
        
        if _is_column_meta_sheet(headers):
            column_sheets.append((sheet_name, headers))
        elif _is_term_sheet(headers):
            term_sheets.append((sheet_name, headers))
    
    if not column_sheets and not term_sheets:
        return {
            "ok": False,
            "error": "컬럼 메타 시트 또는 용어 시트가 없습니다. 헤더에 '테이블물리명'+'컬럼물리명' 또는 '표준단어물리명' 필요",
        }
    
    # === 1. 데이터 모델 메타 적재 ===
    dmm_inserted = 0
    dmm_sheets_used = []
    
    if column_sheets:
        # TRUNCATE
        db.execute(delete(DataModelMeta))
        db.commit()
        
        for sheet_name, headers in column_sheets:
            ws = wb[sheet_name]
            # 헤더 인덱스 매핑
            col_idx = {}  # field_name -> col_index
            for idx, h in enumerate(headers):
                if h in COLUMN_HEADER_MAP:
                    col_idx[COLUMN_HEADER_MAP[h]] = idx
            
            # 필수 컬럼 확인
            if "테이블물리명" not in col_idx or "컬럼물리명" not in col_idx:
                continue
            
            batch = []
            BATCH_SIZE = 2000
            
            for row in ws.iter_rows(min_row=2, values_only=True):
                if row is None or all(c is None for c in row):
                    continue
                tbl = _norm(row[col_idx["테이블물리명"]])
                col = _norm(row[col_idx["컬럼물리명"]])
                if not tbl or not col:
                    continue  # 필수값 없으면 skip
                
                rec = {
                    "테이블물리명": tbl,
                    "컬럼물리명": col,
                    "imported_at": started,
                    "imported_by": user_id,
                }
                # 옵셔널 필드들
                for field in ("주제영역", "테이블논리명", "컬럼논리명",
                              "개인정보여부", "분리보관대상여부",
                              "분리보관파기주기", "분리보관파기주기구분",
                              "파기대상여부", "제외대상여부",
                              "제외대상사유", "협의내용"):
                    if field in col_idx:
                        rec[field] = _norm(row[col_idx[field]])
                batch.append(rec)
                
                if len(batch) >= BATCH_SIZE:
                    db.bulk_insert_mappings(DataModelMeta, batch)
                    dmm_inserted += len(batch)
                    batch = []
            
            if batch:
                db.bulk_insert_mappings(DataModelMeta, batch)
                dmm_inserted += len(batch)
            
            db.commit()
            dmm_sheets_used.append(sheet_name)
            print(f"[import_data_model] sheet={sheet_name} inserted={dmm_inserted}")
    
    # === 2. 용어 사전 적재 (DebugDictionary, source=엑셀_용어시트) ===
    dict_inserted = 0
    dict_skipped = 0
    dict_sheets_used = []
    SOURCE_TAG = "엑셀_용어시트"
    
    if term_sheets:
        # 같은 source 만 삭제 (다른 출처 사전은 보존)
        db.execute(delete(DebugDictionary).where(DebugDictionary.source == SOURCE_TAG))
        db.commit()
        
        for sheet_name, headers in term_sheets:
            ws = wb[sheet_name]
            
            col_idx = {}
            for idx, h in enumerate(headers):
                if h in {"용어구분", "표준단어논리명", "표준단어물리명", "설명"}:
                    col_idx[h] = idx
            
            if "표준단어물리명" not in col_idx or "표준단어논리명" not in col_idx:
                continue
            
            batch = []
            BATCH_SIZE = 2000
            seen_keys = set()  # 중복 키 방어 (en_key 기준)
            
            for row in ws.iter_rows(min_row=2, values_only=True):
                if row is None or all(c is None for c in row):
                    continue
                en = _norm(row[col_idx["표준단어물리명"]])
                kr = _norm(row[col_idx["표준단어논리명"]])
                if not en or not kr:
                    dict_skipped += 1
                    continue
                
                en_lower = en.lower()
                if en_lower in seen_keys:
                    dict_skipped += 1
                    continue
                seen_keys.add(en_lower)
                
                desc = _norm(row[col_idx["설명"]]) if "설명" in col_idx else None
                term_kind = _norm(row[col_idx["용어구분"]]) if "용어구분" in col_idx else None
                
                # category=WORD 통일 (DEVON에서 흡수한 단어 사전과 같은 용도)
                # description에 용어구분 + 설명 같이 보존
                desc_parts = []
                if term_kind:
                    desc_parts.append(f"[{term_kind}]")
                if desc:
                    desc_parts.append(desc)
                description = " ".join(desc_parts) if desc_parts else None
                
                batch.append({
                    "category": "WORD",
                    "en_key": en_lower,
                    "kr_value": kr,
                    "code_value": None,
                    "source": SOURCE_TAG,
                    "description": description,
                    "uploaded_by": user_id,
                    "uploaded_at": started,
                })
                
                if len(batch) >= BATCH_SIZE:
                    db.bulk_insert_mappings(DebugDictionary, batch)
                    dict_inserted += len(batch)
                    batch = []
            
            if batch:
                db.bulk_insert_mappings(DebugDictionary, batch)
                dict_inserted += len(batch)
            
            db.commit()
            dict_sheets_used.append(sheet_name)
            print(f"[import_dictionary] sheet={sheet_name} inserted={dict_inserted} skipped={dict_skipped}")
    
    elapsed = (datetime.now() - started).total_seconds()
    return {
        "ok": True,
        "data_model": {
            "sheets": dmm_sheets_used,
            "rows_inserted": dmm_inserted,
        },
        "dictionary": {
            "sheets": dict_sheets_used,
            "rows_inserted": dict_inserted,
            "skipped": dict_skipped,
        },
        "elapsed_sec": round(elapsed, 1),
    }


# ============================================================
# v3.22 - 이전 엑셀(테이블 단위) import + JOIN 동기화
# ============================================================

# 이전 엑셀 헤더 매핑 - 본부장님 메모리 기록의 옛 헤더 패턴 대응
# v3.22.4 - 변형 헤더 더 폭넓게 인식 (별표/괄호/공백 변형)
LEGACY_HEADER_MAP = {
    "시스템ID": "시스템ID",
    "시스템 ID": "시스템ID",
    "주제영역": "주제영역",
    "주제 영역": "주제영역",
    "테이블ID": "테이블ID",
    "테이블 ID": "테이블ID",
    "테이블물리명": "테이블물리명",
    "테이블물리명(*)": "테이블물리명",
    "테이블 물리명": "테이블물리명",
    "테이블 물리명(*)": "테이블물리명",
    "테이블논리명": "테이블논리명",
    "테이블 논리명": "테이블논리명",
    "담당자": "담당자",
    "담당자명": "담당자",
    "담당자 명": "담당자",
    "담당자ID": "담당자ID",
    "담당자 ID": "담당자ID",
    "사번": "담당자ID",
    "암호화여부": "암호화여부",
    "암호화 여부": "암호화여부",
    "개인정보여부": "개인정보여부",
    "개인정보 여부": "개인정보여부",
    "분리보관대상여부": "분리보관대상여부",
    "분리보관 대상여부": "분리보관대상여부",
    "분리보관 대상 여부": "분리보관대상여부",
    "파기대상여부": "파기대상여부",
    "파기 대상여부": "파기대상여부",
    "파기 대상 여부": "파기대상여부",
    "모델명": "모델명",
    "모델 명": "모델명",
    "설명": "설명",
}


def _normalize_header(h: str) -> str:
    """헤더 정규화 - 별표/괄호/공백 제거하여 매칭률 향상."""
    if not h:
        return ""
    # 별표, 괄호 안 내용 제거 (예: "테이블물리명(*)" → "테이블물리명")
    import re as _re
    return _re.sub(r'[\(\)\*\s]', '', h).strip()


def _find_field(headers: list) -> dict:
    """헤더 리스트 → {field_name: column_index}. 정확/정규화 둘 다 시도."""
    col_idx = {}
    for idx, h in enumerate(headers):
        if not h:
            continue
        # 1차: 정확 매칭
        if h in LEGACY_HEADER_MAP:
            field = LEGACY_HEADER_MAP[h]
            if field not in col_idx:
                col_idx[field] = idx
            continue
        # 2차: 정규화 매칭 (공백/별표/괄호 무시)
        norm = _normalize_header(h)
        for key, field in LEGACY_HEADER_MAP.items():
            if _normalize_header(key) == norm and field not in col_idx:
                col_idx[field] = idx
                break
    return col_idx


def _is_legacy_table_sheet(headers: list) -> tuple[bool, str]:
    """이전 엑셀 형식 판단. (matched, reason).
    
    조건: 테이블물리명 매칭 + (담당자 또는 시스템ID 둘 중 하나) + 컬럼물리명 없음.
    담당자가 빠진 엑셀도 있을 수 있으니 시스템ID로도 인식.
    """
    col_idx = _find_field(headers)
    has_table = "테이블물리명" in col_idx
    has_owner_or_system = "담당자" in col_idx or "시스템ID" in col_idx
    # 컬럼물리명은 정확/정규화 둘 다 없어야
    norm_headers = {_normalize_header(h) for h in headers if h}
    has_col_phys = "컬럼물리명" in norm_headers
    
    if not has_table:
        return False, "헤더에 '테이블물리명'(또는 변형)이 없음"
    if has_col_phys:
        return False, "헤더에 '컬럼물리명'이 있음 (이건 새 엑셀 → /import 사용)"
    if not has_owner_or_system:
        return False, "헤더에 '담당자' 또는 '시스템ID' 둘 다 없음"
    return True, "OK"


def import_legacy_table_meta(file_path: str, db: Session, user_id: str = "system") -> dict:
    """
    이전 엑셀(테이블 단위 메타)을 읽어 같은 테이블의 모든 row에 담당자/시스템ID 등 동기화.
    
    동작:
    1. 이전 엑셀 시트(테이블 단위) 읽음 → {테이블물리명: {담당자, 시스템ID, ...}} 딕셔너리화
    2. data_model_meta에 같은 테이블물리명을 가진 row를 찾아 일괄 UPDATE
       - 이미 새 엑셀로 import된 row가 있으면 → 담당자 등 보강
       - 새 엑셀에 없는 테이블이면 → 임시 row 1개 INSERT (컬럼물리명=NULL, 담당자만 채움)
    3. 통계 반환
    
    UPDATE 방식 (TRUNCATE 안 함 - 이미 들어와있는 새 엑셀 컬럼 데이터 보존).
    """
    started = datetime.now()
    wb = load_workbook(file_path, read_only=True, data_only=True)
    
    # === 1. 엑셀에서 테이블 단위 dict 만들기 ===
    table_meta_map: dict = {}  # {테이블물리명_upper: {담당자, 담당자ID, 시스템ID, ...}}
    sheets_used = []
    sheet_diagnostics = []  # 각 시트별 진단 (왜 매칭 안 됐는지)
    
    for sheet_name in wb.sheetnames:
        ws = wb[sheet_name]
        try:
            header_row = next(ws.iter_rows(min_row=1, max_row=1, values_only=True))
        except StopIteration:
            sheet_diagnostics.append({"sheet": sheet_name, "matched": False, "reason": "빈 시트"})
            continue
        headers = [_norm(c) for c in header_row]
        
        matched, reason = _is_legacy_table_sheet(headers)
        if not matched:
            sheet_diagnostics.append({
                "sheet": sheet_name,
                "matched": False,
                "reason": reason,
                "headers_sample": [h for h in headers[:15] if h],  # 처음 15개만
            })
            continue
        
        # 헤더 인덱스 매핑 (변형 헤더 인식)
        col_idx = _find_field(headers)
        
        if "테이블물리명" not in col_idx:
            continue  # 위에서 이미 거름
        
        rows_in_sheet = 0
        for row in ws.iter_rows(min_row=2, values_only=True):
            if row is None or all(c is None for c in row):
                continue
            tbl = _norm(row[col_idx["테이블물리명"]])
            if not tbl:
                continue
            
            key = tbl.upper()
            entry = {"테이블물리명": tbl}
            for field in ("시스템ID", "주제영역", "테이블ID", "테이블논리명",
                          "담당자", "담당자ID", "암호화여부",
                          "개인정보여부", "분리보관대상여부", "파기대상여부",
                          "모델명", "설명"):
                if field in col_idx:
                    val = _norm(row[col_idx[field]])
                    if val is not None:
                        entry[field] = val
            
            # 같은 테이블 두 번 등장 시 첫 번째 우선
            if key not in table_meta_map:
                table_meta_map[key] = entry
                rows_in_sheet += 1
        
        sheets_used.append(sheet_name)
        sheet_diagnostics.append({
            "sheet": sheet_name,
            "matched": True,
            "matched_fields": list(col_idx.keys()),
            "rows_extracted": rows_in_sheet,
        })
    
    if not table_meta_map:
        return {
            "ok": False,
            "error": "이전 엑셀 형식의 시트를 찾지 못했습니다.",
            "필요_조건": "헤더에 '테이블물리명' + ('담당자' 또는 '시스템ID') 있어야 하고 '컬럼물리명'은 없어야 함",
            "sheets_seen": list(wb.sheetnames),
            "sheet_diagnostics": sheet_diagnostics,
        }
    
    print(f"[import_legacy] 엑셀에서 {len(table_meta_map)}개 테이블 단위 메타 추출")
    
    # === 2. data_model_meta UPDATE / INSERT ===
    # v3.23.1 - 성능 최적화 (이전 버전이 248초+ 걸리던 문제)
    # 진단:
    #   - func.upper(테이블물리명) == upper_name → 인덱스 무력화 → 매 UPDATE마다 풀스캔
    #   - 2,536번 UPDATE × 68,565 row 풀스캔 ≈ 1억7천만 row 비교
    # 해결:
    #   - 테이블물리명은 새/이전 엑셀 모두 대문자로 들어옴 (검증 완료)
    #   - func.upper 제거 → ix_dmm_tbl_col 인덱스 정상 동작
    #   - 일괄 fetch로 어떤 테이블이 새 엑셀에 있는지 한 번에 파악
    from sqlalchemy import update, insert, bindparam
    from models import DataModelMeta
    
    import time as _time
    _t0 = _time.time()
    
    # 일괄 SELECT - 새 엑셀에 이미 있는 테이블 목록 (함수 없이 정확 일치)
    target_names = [meta["테이블물리명"] for meta in table_meta_map.values()]
    existing_set = set()
    # IN 절 chunk (SQLite는 999개 한도)
    CHUNK = 500
    for i in range(0, len(target_names), CHUNK):
        names_chunk = target_names[i:i+CHUNK]
        rows = db.query(DataModelMeta.테이블물리명).filter(
            DataModelMeta.테이블물리명.in_(names_chunk)
        ).distinct().all()
        existing_set.update(r[0] for r in rows)
    
    _t_select = _time.time() - _t0
    print(f"[import_legacy] SELECT (existing 확인): {_t_select:.1f}초 → {len(existing_set)}개 매칭")
    
    updated_tables = 0
    updated_rows = 0
    inserted_tables = 0
    insert_batch = []
    
    # 테이블별 UPDATE (인덱스 사용)
    _t1 = _time.time()
    for upper_name, meta in table_meta_map.items():
        tbl = meta["테이블물리명"]
        # 동기화할 필드
        update_fields = {}
        for field in ("시스템ID", "테이블ID", "담당자", "담당자ID", "암호화여부",
                      "모델명", "설명"):
            if field in meta:
                update_fields[field] = meta[field]
        update_fields["owner_imported_at"] = started
        update_fields["owner_imported_by"] = user_id
        
        if tbl in existing_set:
            # UPDATE - 같은 테이블의 모든 row (테이블물리명 인덱스 사용)
            stmt = update(DataModelMeta).where(
                DataModelMeta.테이블물리명 == tbl
            ).values(**update_fields)
            result = db.execute(stmt)
            updated_rows += result.rowcount
            updated_tables += 1
        else:
            # INSERT 후보 (배치 처리)
            new_row = {
                "테이블물리명": tbl,
                "테이블논리명": meta.get("테이블논리명"),
                "주제영역": meta.get("주제영역"),
                "컬럼물리명": None,
                "컬럼논리명": None,
                "개인정보여부": meta.get("개인정보여부"),
                "분리보관대상여부": meta.get("분리보관대상여부"),
                "파기대상여부": meta.get("파기대상여부"),
                "imported_at": started,
                "imported_by": user_id,
                **update_fields,
            }
            insert_batch.append(new_row)
            inserted_tables += 1
    
    # 일괄 INSERT
    if insert_batch:
        db.bulk_insert_mappings(DataModelMeta, insert_batch)
    
    db.commit()
    
    _t_update = _time.time() - _t1
    print(f"[import_legacy] UPDATE/INSERT 완료: {_t_update:.1f}초 (updated={updated_tables}, rows={updated_rows}, inserted={inserted_tables})")
    
    elapsed = (datetime.now() - started).total_seconds()
    print(f"[import_legacy] sheets={sheets_used} updated_tables={updated_tables} updated_rows={updated_rows} inserted_tables={inserted_tables} elapsed={elapsed:.1f}s")
    
    return {
        "ok": True,
        "sheets": sheets_used,
        "tables_in_excel": len(table_meta_map),
        "updated_tables": updated_tables,
        "updated_rows": updated_rows,
        "inserted_tables": inserted_tables,
        "elapsed_sec": round(elapsed, 1),
    }
