"""
엑셀 import 공통 유틸.

지원 모드:
  AUTO     : 본부장님이 올려주신 원본 엑셀 그대로 자동 파싱
             - 헤더 자동 탐지 (병합셀 + 다단 헤더 처리)
             - 시트명으로 테이블 자동 라우팅
  TEMPLATE : 정제된 템플릿 (헤더 1행, 단일 행 헤더)
             - 빠르고 안정적
             - 본부장님이 신규 데이터를 정리해서 넣을 때 사용
"""
from typing import Optional, Any
from datetime import date, datetime
from openpyxl import load_workbook
import re


def normalize_header(text: Any) -> str:
    """헤더 문자열 정규화. 줄바꿈/공백/괄호 제거."""
    if text is None:
        return ""
    s = str(text)
    s = s.replace("\n", "").replace("\r", "").replace("\t", "")
    s = re.sub(r"\s+", "", s)
    return s.strip()


def safe_str(v: Any) -> Optional[str]:
    """엑셀 값을 문자열로. None은 None 유지."""
    if v is None:
        return None
    if isinstance(v, datetime):
        return v.strftime("%Y-%m-%d")
    if isinstance(v, date):
        return v.strftime("%Y-%m-%d")
    s = str(v).strip()
    if s == "" or s == "-":
        return None
    return s


def safe_int(v: Any) -> Optional[int]:
    if v is None:
        return None
    if isinstance(v, bool):
        return int(v)
    try:
        s = str(v).strip().replace(",", "")
        if s == "" or s == "-":
            return None
        return int(float(s))
    except (ValueError, TypeError):
        return None


def safe_float(v: Any) -> Optional[float]:
    if v is None:
        return None
    try:
        s = str(v).strip().replace(",", "")
        if s == "" or s == "-":
            return None
        return float(s)
    except (ValueError, TypeError):
        return None


def detect_header_row(ws, max_check_rows: int = 15,
                      required_keyword: str = "관리번호") -> Optional[int]:
    """헤더 행 자동 탐지.

    엑셀이 row 1~7에 요약/제목, row 8 근처에 헤더가 있는 패턴.
    `required_keyword`(기본 '관리번호')가 들어있는 행을 헤더로 본다.
    """
    for r in range(1, max_check_rows + 1):
        row = [ws.cell(row=r, column=c).value for c in range(1, ws.max_column + 1)]
        for v in row:
            if v and required_keyword in normalize_header(v):
                return r
    return None


def merge_multi_row_header(ws, header_row: int, span_rows: int = 3) -> list:
    """다단 헤더(상위 그룹 + 하위 그룹)를 한 줄로 합치기.

    예: row8="CPU"  row9=""  row10="속도(GHz)"  →  최종 헤더 "CPU_속도(GHz)"

    핵심 규칙:
        - 1행(상위 그룹 헤더)의 빈 셀은 왼쪽 값 상속 (병합 셀 효과)
        - 2~N행(중간/세부 헤더)의 빈 셀은 상속하지 않음
          (안 그러면 한 컬럼의 세부값이 옆 컬럼들로 전파됨)
        - 같은 컬럼 내에서 같은 값 중복은 한 번만

    Args:
        ws: openpyxl worksheet
        header_row: 1단 헤더 시작 행
        span_rows: 헤더가 차지하는 행 수
    Returns:
        column별 합쳐진 헤더 텍스트 리스트
    """
    n_cols = ws.max_column
    rows = []
    for idx, r in enumerate(range(header_row, header_row + span_rows)):
        row_vals = []
        last_val = None
        for c in range(1, n_cols + 1):
            v = ws.cell(row=r, column=c).value
            if v is None:
                # 첫 행만 왼쪽 상속 (그룹 헤더 병합 셀 표현)
                if idx == 0:
                    row_vals.append(last_val)
                else:
                    row_vals.append(None)
            else:
                row_vals.append(v)
                last_val = v
        rows.append(row_vals)

    headers = []
    for c in range(n_cols):
        parts = []
        seen = set()
        for r in range(span_rows):
            v = rows[r][c] if c < len(rows[r]) else None
            if v is None:
                continue
            nv = normalize_header(v)
            if nv and nv not in seen:
                parts.append(nv)
                seen.add(nv)
        headers.append("_".join(parts) if parts else "")
    return headers


class ImportResult:
    """import 결과 요약."""
    def __init__(self):
        self.sheet_results = []  # [{sheet, inserted, updated, skipped, errors}]
        self.total_inserted = 0
        self.total_updated = 0
        self.total_skipped = 0
        self.errors = []

    def add_sheet(self, sheet: str, inserted: int, updated: int,
                  skipped: int, errors: list):
        self.sheet_results.append({
            "sheet": sheet,
            "inserted": inserted,
            "updated": updated,
            "skipped": skipped,
            "errors": errors[:20],  # 최대 20건만
        })
        self.total_inserted += inserted
        self.total_updated += updated
        self.total_skipped += skipped
        if errors:
            self.errors.extend([f"[{sheet}] {e}" for e in errors[:5]])

    def to_dict(self) -> dict:
        return {
            "total_inserted": self.total_inserted,
            "total_updated": self.total_updated,
            "total_skipped": self.total_skipped,
            "sheets": self.sheet_results,
            "errors": self.errors[:50],
        }
