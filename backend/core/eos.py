"""
EOS(End of Support) 임박도 계산.
엑셀에는 EOS가 "2025년 7월", "2027년1월12일", "-" 등 다양한 형식으로 들어있어
유연한 파싱이 필요.
"""
import re
from datetime import datetime, date
from typing import Optional, Tuple
from .config import get_settings


_settings = get_settings()


def parse_eos_date(text: Optional[str]) -> Optional[date]:
    """다양한 한글/숫자 형식의 EOS 문자열을 date로 변환.

    인식 패턴:
        "2025년 7월"        → 2025-07-01
        "2025년 7월 31일"   → 2025-07-31
        "2027년1월12일"     → 2027-01-12
        "2025-07"           → 2025-07-01
        "2025-07-31"        → 2025-07-31
        "2025/07/31"        → 2025-07-31
        "-", "", None       → None
        date 객체           → 그대로
    """
    if text is None:
        return None
    if isinstance(text, (datetime, date)):
        return text.date() if isinstance(text, datetime) else text
    s = str(text).strip()
    if not s or s in ("-", "N/A", "NA", "TBD", "tbd"):
        return None

    # 한글 형식: YYYY년 MM월 [DD일]
    m = re.search(r"(\d{4})\s*년\s*(\d{1,2})\s*월(?:\s*(\d{1,2})\s*일)?", s)
    if m:
        y = int(m.group(1))
        mo = int(m.group(2))
        d = int(m.group(3)) if m.group(3) else 1
        try:
            return date(y, mo, d)
        except ValueError:
            return None

    # ISO 형식 변형
    for fmt in ("%Y-%m-%d", "%Y/%m/%d", "%Y.%m.%d", "%Y-%m", "%Y/%m", "%Y.%m"):
        try:
            dt = datetime.strptime(s, fmt)
            return dt.date()
        except ValueError:
            continue

    return None


def eos_status(eos_date: Optional[date], today: Optional[date] = None) -> Tuple[str, int]:
    """EOS 색상 코드와 잔여일수 반환.

    Returns:
        (color, days_remaining)
        color: "red" | "orange" | "yellow" | "green" | "unknown"
        days_remaining: 잔여일수 (음수면 이미 경과). EOS 없으면 None
    """
    if eos_date is None:
        return ("unknown", None)
    today = today or date.today()
    delta = (eos_date - today).days
    th = _settings.eos_thresholds
    if delta <= th["red"]:
        return ("red", delta)
    if delta <= th["orange"]:
        return ("orange", delta)
    if delta <= th["yellow"]:
        return ("yellow", delta)
    return ("green", delta)


def eos_status_text(color: str) -> str:
    """색상 코드를 한글 라벨로."""
    return {
        "red": "즉시조치",
        "orange": "예산준비",
        "yellow": "계획수립",
        "green": "정상",
        "unknown": "EOS미정",
    }.get(color, "-")
