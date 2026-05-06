"""
회선정보 엑셀 import.

원본: L-ONE_회선정보_v_1_2.xlsx

회선정보는 시트마다 헤더 구조가 매우 달라 시트별로 핸들러 분리.
원본 엑셀 헤더에 셀병합/줄바꿈이 많아 보수적으로 매핑.
"""
import json
from typing import Optional
from openpyxl import load_workbook
from sqlalchemy.orm import Session

from models import (
    CircuitDedicated, CircuitDMZ, CircuitBranch,
    CircuitSubscription, ExternalContact,
)
from .base import (
    normalize_header, safe_str, safe_int,
    detect_header_row, merge_multi_row_header, ImportResult,
)


def _import_dedicated(db: Session, ws, user_id: Optional[str],
                      result: ImportResult):
    """전용회선(VPN) 시트."""
    inserted = errors_list = []
    inserted_cnt = 0

    # 데이터는 보통 row 4부터, 헤더는 row 1~3 다단
    headers = merge_multi_row_header(ws, header_row=1, span_rows=3)

    for r in range(4, ws.max_row + 1):
        row = tuple(ws.cell(row=r, column=c).value for c in range(1, ws.max_column + 1))
        if all(v is None or str(v).strip() == "" for v in row):
            continue

        d = {normalize_header(headers[i]): row[i]
             for i in range(min(len(headers), len(row))) if normalize_header(headers[i])}

        시스템명 = safe_str(d.get("시스템명"))
        if not 시스템명:
            continue

        try:
            obj = CircuitDedicated(
                구간=safe_str(d.get("구간")),
                시스템명=시스템명,
                회선정보=safe_str(d.get("회선정보")),
                상하위국정보=safe_str(d.get("상/하위국,상품,사업자")) or safe_str(d.get("상하위국,상품,사업자")),
                서버구분=safe_str(d.get("롯데캐피탈_서버")),
                캐피탈_IP=safe_str(d.get("롯데캐피탈_IP")),
                캐피탈_NAT=safe_str(d.get("롯데캐피탈_NAT")),
                캐피탈_PORT=safe_str(d.get("롯데캐피탈_소켓정보_PORT")) or safe_str(d.get("롯데캐피탈_PORT")),
                CS구분=safe_str(d.get("롯데캐피탈_소켓정보_C/S구분")) or safe_str(d.get("롯데캐피탈_서버정보_C/S구분")),
                기관_IP=safe_str(d.get("연계기관_IP")),
                기관_PORT=safe_str(d.get("연계기관_PORT")),
                업무명=safe_str(d.get("업무명")),
                대외기관VPN=safe_str(d.get("대외기관")),
                어댑터코드=safe_str(d.get("어댑터코드")),
                비고=safe_str(d.get("비고")),
                담당팀="OPS",
                created_by=user_id,
                updated_by=user_id,
            )
            db.add(obj)
            inserted_cnt += 1
        except Exception as e:
            errors_list.append(f"row {r}: {type(e).__name__}: {e}")

    result.add_sheet("전용회선(VPN)", inserted_cnt, 0, 0, errors_list)


def _import_branch(db: Session, ws, user_id: Optional[str],
                   result: ImportResult):
    """[지점및기관간략정보] 시트."""
    inserted_cnt = 0
    errors_list = []

    # 헤더는 row 2, 데이터는 row 3부터
    headers_row = [ws.cell(row=2, column=c).value for c in range(1, ws.max_column + 1)]
    headers = [normalize_header(h) for h in headers_row]

    for r in range(3, ws.max_row + 1):
        row = tuple(ws.cell(row=r, column=c).value for c in range(1, ws.max_column + 1))
        if all(v is None for v in row):
            continue
        try:
            d = {headers[i]: row[i] for i in range(len(headers)) if headers[i]}
            obj = CircuitBranch(
                No=safe_int(d.get("No")),
                용도=safe_str(d.get("용도")),
                내외부망구분=safe_str(d.get("내부망")) or safe_str(d.get("외부망")),
                주보조=safe_str(d.get("메인")) or safe_str(d.get("백업")),
                통신사=safe_str(d.get("통신사")),
                회선번호=safe_str(d.get("회선번호")),
                회선종류=safe_str(d.get("회선종류")),
                속도=safe_str(d.get("속도(bps)")) or safe_str(d.get("속도")),
                참고=safe_str(d.get("참고")),
                주소=safe_str(d.get("주소")),
                담당팀="OPS",
                created_by=user_id,
                updated_by=user_id,
            )
            db.add(obj)
            inserted_cnt += 1
        except Exception as e:
            errors_list.append(f"row {r}: {type(e).__name__}: {e}")

    result.add_sheet("지점및기관간략정보", inserted_cnt, 0, 0, errors_list)


def _import_subscription(db: Session, ws, user_id: Optional[str],
                          result: ImportResult):
    """[청약대상회선목록] 시트."""
    inserted_cnt = 0
    errors_list = []

    # 헤더는 row 8, 데이터는 row 9부터
    header_row = detect_header_row(ws, max_check_rows=15, required_keyword="순번")
    if header_row is None:
        result.add_sheet("청약대상회선목록", 0, 0, 0, ["헤더행 찾기 실패"])
        return

    headers_row = [ws.cell(row=header_row, column=c).value
                   for c in range(1, ws.max_column + 1)]
    headers = [normalize_header(h) for h in headers_row]

    for r in range(header_row + 1, ws.max_row + 1):
        row = tuple(ws.cell(row=r, column=c).value for c in range(1, ws.max_column + 1))
        if all(v is None for v in row):
            continue
        try:
            d = {headers[i]: row[i] for i in range(len(headers)) if headers[i]}
            obj = CircuitSubscription(
                순번=safe_int(d.get("순번")),
                청약구분=safe_str(d.get("청약구분")),
                개통여부=safe_str(d.get("개통여부")),
                개통일=safe_str(d.get("개통일")),
                전용회선명=safe_str(d.get("전용회선명")),
                이중화형태=safe_str(d.get("이중화형태")),
                회선사업자=safe_str(d.get("회선사업자")),
                회선번호=safe_str(d.get("회선번호")),
                종류=safe_str(d.get("종류")),
                속도=safe_str(d.get("속도")),
                상위국=safe_str(d.get("상위국")),
                하위국=safe_str(d.get("하위국")),
                하위국주소=safe_str(d.get("하위국주소(내부문서에정리된주소로체크필요)")) or safe_str(d.get("하위국주소")),
                하위국담당자=safe_str(d.get("하위국담당자")),
                하위국담당자연락처=safe_str(d.get("하위국담당자연락처")),
                하위국담당자이메일=safe_str(d.get("하위국다당자이메일")) or safe_str(d.get("하위국담당자이메일")),
                개발계전환여부=safe_str(d.get("개발계전환여부및날짜")),
                운영계전환공지=safe_str(d.get("운영계전환공지및여부")),
                IP_PORT_메일발송=safe_str(d.get("IPPORT메일발송")),
                IP_PORT_특이사항=safe_str(d.get("IPPORT특이사항")),
                담당팀="OPS",
                created_by=user_id,
                updated_by=user_id,
            )
            db.add(obj)
            inserted_cnt += 1
        except Exception as e:
            errors_list.append(f"row {r}: {type(e).__name__}: {e}")

    result.add_sheet("청약대상회선목록", inserted_cnt, 0, 0, errors_list)


def import_circuit_workbook(
    db: Session, file_path: str, user_id: Optional[str] = None,
    sheets_filter: Optional[list] = None,
) -> ImportResult:
    """회선정보 엑셀 import."""
    wb = load_workbook(file_path, data_only=True)
    result = ImportResult()

    if (not sheets_filter or "전용회선(VPN)" in sheets_filter) and "전용회선(VPN)" in wb.sheetnames:
        _import_dedicated(db, wb["전용회선(VPN)"], user_id, result)

    if (not sheets_filter or "지점및기관간략정보" in sheets_filter) and "지점및기관간략정보" in wb.sheetnames:
        _import_branch(db, wb["지점및기관간략정보"], user_id, result)

    if (not sheets_filter or "청약대상회선목록_20221209" in sheets_filter) and "청약대상회선목록_20221209" in wb.sheetnames:
        _import_subscription(db, wb["청약대상회선목록_20221209"], user_id, result)

    db.commit()
    return result
