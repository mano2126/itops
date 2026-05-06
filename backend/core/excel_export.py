"""
엑셀 다운로드 공통 유틸.

기능:
- 자산/회선/EOS/감사로그/취약점 등 모든 목록을 엑셀로 export
- EOS 색상에 따라 셀 배경색 적용
- 한글 컬럼 헤더 유지
- 파일명에 타임스탬프 자동 추가
"""
from datetime import datetime
from io import BytesIO
from typing import List, Dict, Optional, Any
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from openpyxl.utils import get_column_letter


# EOS 색상 → 셀 배경색
EOS_FILL = {
    "red":     PatternFill(start_color="FFE5E5", end_color="FFE5E5", fill_type="solid"),
    "orange":  PatternFill(start_color="FFEDD8", end_color="FFEDD8", fill_type="solid"),
    "yellow":  PatternFill(start_color="FFF7D6", end_color="FFF7D6", fill_type="solid"),
    "green":   PatternFill(start_color="E5F5E5", end_color="E5F5E5", fill_type="solid"),
    "unknown": PatternFill(start_color="F0F0F0", end_color="F0F0F0", fill_type="solid"),
}

EOS_LABEL = {
    "red": "즉시조치", "orange": "예산준비", "yellow": "계획수립",
    "green": "정상", "unknown": "EOS미정",
}

HEADER_FILL = PatternFill(start_color="2D3748", end_color="2D3748", fill_type="solid")
HEADER_FONT = Font(name="맑은 고딕", size=10, bold=True, color="FFFFFF")
DATA_FONT = Font(name="맑은 고딕", size=10)
THIN_BORDER = Border(
    left=Side(style="thin", color="D0D0D0"),
    right=Side(style="thin", color="D0D0D0"),
    top=Side(style="thin", color="D0D0D0"),
    bottom=Side(style="thin", color="D0D0D0"),
)


def make_excel(
    sheet_name: str,
    columns: List[Dict[str, str]],  # [{"key": "관리번호", "label": "관리번호"}, ...]
    rows: List[Dict[str, Any]],
    apply_eos_color: bool = False,
) -> bytes:
    """범용 엑셀 생성기.

    Args:
        sheet_name: 시트명 (한글 가능, 31자 제한)
        columns: 컬럼 정의 리스트. 각 항목은 {"key", "label", "width"(옵션)}
        rows: 데이터 행. dict 리스트
        apply_eos_color: True면 row의 _eos_color 값으로 행 전체 배경색 적용

    Returns:
        엑셀 파일 바이트
    """
    wb = Workbook()
    ws = wb.active
    ws.title = sheet_name[:31]  # 엑셀 시트명 31자 제한

    # 헤더
    for col_idx, col in enumerate(columns, start=1):
        cell = ws.cell(row=1, column=col_idx, value=col["label"])
        cell.font = HEADER_FONT
        cell.fill = HEADER_FILL
        cell.alignment = Alignment(horizontal="center", vertical="center")
        cell.border = THIN_BORDER
        # 컬럼 너비
        ws.column_dimensions[get_column_letter(col_idx)].width = col.get("width", 15)

    ws.row_dimensions[1].height = 22
    ws.freeze_panes = "A2"  # 헤더 고정

    # 데이터
    for r_idx, row_data in enumerate(rows, start=2):
        eos_color = row_data.get("_eos_color") if apply_eos_color else None
        fill = EOS_FILL.get(eos_color) if eos_color else None

        for col_idx, col in enumerate(columns, start=1):
            key = col["key"]
            v = row_data.get(key)

            # 값 변환
            if v is None or v == "":
                display_v = ""
            elif isinstance(v, bool):
                display_v = "Y" if v else "N"
            elif isinstance(v, (int, float)):
                display_v = v
            else:
                display_v = str(v)

            cell = ws.cell(row=r_idx, column=col_idx, value=display_v)
            cell.font = DATA_FONT
            cell.border = THIN_BORDER

            # 숫자는 우측, 문자는 좌측
            if isinstance(display_v, (int, float)):
                cell.alignment = Alignment(horizontal="right", vertical="center")
                cell.number_format = "#,##0"
            else:
                cell.alignment = Alignment(horizontal="left", vertical="center")

            # EOS 색상
            if fill:
                cell.fill = fill

        ws.row_dimensions[r_idx].height = 18

    # AutoFilter
    if rows:
        ws.auto_filter.ref = (
            f"A1:{get_column_letter(len(columns))}{len(rows) + 1}"
        )

    # 바이트로 변환
    buf = BytesIO()
    wb.save(buf)
    buf.seek(0)
    return buf.getvalue()


def make_filename(prefix: str, kind_label: Optional[str] = None) -> str:
    """타임스탬프 포함 파일명 생성.

    예: "자산_물리서버_20260427_1623.xlsx"
    """
    ts = datetime.now().strftime("%Y%m%d_%H%M")
    parts = [prefix]
    if kind_label:
        parts.append(kind_label)
    parts.append(ts)
    return "_".join(parts) + ".xlsx"
