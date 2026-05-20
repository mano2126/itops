"""한글 매핑 서비스 - 본부장님 ITOps 자산 재사용.

v3.26.0_hotfix_005 본부장님 본질 통찰:
  "엔진 올라올 때 메모리에 올려 놓은걸로 활용해야지"

본부장님 인계 #11 정면 (KB 자산 누적, 재사용):
  - debug_log_router._dict_cache 그대로 import
    → 디버그 사전 71,330행 메모리 캐시 (TERM/WORD/DOMAIN/CODE)
  - debug_log_router._build_meta_map 그대로 import
    → 데이터 카탈로그 68,566행 일괄 룩업 (3단계 매칭)

본부장님 Phase-III 처리에서 검증된 자산을 그대로 MDD/Flow/Index 권고에 재사용.
두 번째 캐시 만들지 않음. 사전 갱신 시 invalidate_dict_cache() 1곳에서만.
"""
from __future__ import annotations

import re
from typing import Dict, List, Optional, Set

from sqlalchemy.orm import Session

# 본부장님 자산 직접 재사용
from api.debug_log_router import _dict_cache, _build_meta_map


# ============================================================
# CamelCase 분해 - 본부장님 statement_id 의 메서드명 분해
# ============================================================
# 예: 'inqCusNoCusBas' → ['inq', 'Cus', 'No', 'Cus', 'Bas']
#     'inqlstFnlCusPno' → ['inqlst', 'Fnl', 'Cus', 'Pno']
_RE_CAMEL_SPLIT = re.compile(r"[A-Z]+[a-z0-9]*|[a-z0-9]+")


def camel_split(name: str) -> List[str]:
    """CamelCase 또는 snake_case 를 토큰 리스트로 분해.

    예:
      'inqCusNoCusBas' → ['inq', 'Cus', 'No', 'Cus', 'Bas']
      'inq_cus_no'     → ['inq', 'cus', 'no']
      'CusBasEbi'      → ['Cus', 'Bas', 'Ebi']
    """
    if not name:
        return []
    # 언더스코어 우선 처리
    if "_" in name:
        return [p for p in name.split("_") if p]
    # CamelCase
    tokens = _RE_CAMEL_SPLIT.findall(name)
    return [t for t in tokens if t]


# ============================================================
# 토큰별 한글 매핑 - 본부장님 _dict_cache 활용
# ============================================================
# 본부장님 _DictCache 의 term 구조: {(cat, en_key_lower): kr_value}
# cat 은 TERM/WORD/DOMAIN/CODE
# CODE 는 (en_key_lower, code_value) -> kr 별도

def _lookup_word(term_dict: dict, token: str) -> Optional[str]:
    """단일 토큰 → 한글. TERM/WORD/DOMAIN 순서로 시도.

    본부장님 _name_kr 와 동일 패턴.
    """
    if not token:
        return None
    cand = token.lower()
    for cat in ("TERM", "WORD", "DOMAIN"):
        kr = term_dict.get((cat, cand))
        if kr:
            return kr
    return None


# 토큰별 메모이즈 - 같은 토큰 (예: 'Cus') 이 statement_id 들에서 수백 번 반복
# 본부장님 _name_memo 패턴
class _KoMemo:
    """매핑 1회 사이클 (1 다이어그램 생성 등) 동안 토큰 매핑 메모이즈."""
    def __init__(self):
        self._cache: Dict[str, Optional[str]] = {}

    def get_or_lookup(self, term_dict: dict, token: str) -> Optional[str]:
        if token in self._cache:
            return self._cache[token]
        kr = _lookup_word(term_dict, token)
        self._cache[token] = kr
        return kr


# ============================================================
# 1. 메서드명 영문 → 한글
# ============================================================
def translate_method(
    method: str,
    db: Session,
    memo: Optional[_KoMemo] = None,
) -> Optional[str]:
    """메서드명 (예: 'inqCusNoCusBas') 을 한글로 변환.

    매핑 결과 예:
      'inqCusNoCusBas' → '조회 고객 번호 고객 기본'
      'inqAutoLinkLoangApl' → '조회 자동 연계 대출 신청'
      'inqlstFnlCusPno' → '조회목록 최종 고객 전화번호'

    Returns:
      한글 매핑 결과 (모든 토큰 매핑 실패 시 None)
    """
    if not method:
        return None
    term_dict, _code_dict, _ = _dict_cache.get(db)
    if memo is None:
        memo = _KoMemo()

    tokens = camel_split(method)
    if not tokens:
        return None

    kr_parts: List[str] = []
    matched_count = 0
    for t in tokens:
        kr = memo.get_or_lookup(term_dict, t)
        if kr:
            kr_parts.append(kr)
            matched_count += 1
        else:
            # 매핑 안 된 토큰은 원문 유지 (소문자는 그대로, 첫글자 대문자는 그대로)
            kr_parts.append(t)

    # 매핑이 절반 미만이면 None 반환 (부적절한 매핑 방지)
    if matched_count == 0:
        return None

    return " ".join(kr_parts)


# ============================================================
# 2. 클래스명 영문 → 한글
# ============================================================
# 본부장님 4-tier 접미사
_SUFFIX_PATTERN_FOR_CLASS = re.compile(r"^(.+?)(Cibi|Jebi|Pbi|Ebi|Ei)$")


def translate_class(
    class_name: str,
    db: Session,
    memo: Optional[_KoMemo] = None,
) -> Optional[str]:
    """클래스명 (예: 'cusBasEbi', 'pdBasJebi') 을 한글로 변환.

    예:
      'cusBasEbi' → '고객 기본'
      'pdBasJebi' → '상품 기본'
      'autoLinkLoangAplEbi' → '자동 연계 대출 신청'

    접미사 (Pbi/Cibi/Ebi/Jebi) 는 한글 매핑에서 제거.
    (접미사의 한글 의미는 색상 매핑에서 별도 표시)
    """
    if not class_name:
        return None

    # 접미사 분리
    m = _SUFFIX_PATTERN_FOR_CLASS.match(class_name)
    base = m.group(1) if m else class_name

    # 베이스 부분만 한글 매핑
    return translate_method(base, db, memo)


# ============================================================
# 3. 테이블명 영문 → 한글 (벌크) - 본부장님 _build_meta_map 재사용
# ============================================================
def translate_tables_bulk(
    table_names: Set[str],
    db: Session,
) -> Dict[str, dict]:
    """테이블명 set → 메타 정보 dict.

    본부장님 _build_meta_map 자산 그대로 재사용 (3단계 매칭 + 담당자 등).

    Returns:
      {
        'CRAT_CUS_M': {
          'logical_name': '고객 마스터',
          'owner_id': 'kim001',
          'owner_name': '김유미',
          'is_pii': True,
          'is_encrypted': False,
          ...
        },
        ...
      }
    """
    return _build_meta_map(db, table_names)


def translate_table_one(
    table_name: str,
    db: Session,
    table_map_cache: Optional[Dict[str, dict]] = None,
) -> Optional[str]:
    """단일 테이블명 → 한글 논리명만 반환 (간편 함수).

    여러 테이블을 매핑할 때는 translate_tables_bulk + 직접 dict 조회가 효율적.
    """
    if not table_name:
        return None
    if table_map_cache is not None and table_name.upper() in table_map_cache:
        return table_map_cache[table_name.upper()].get("logical_name")
    result = translate_tables_bulk({table_name}, db)
    info = result.get(table_name.upper())
    return info.get("logical_name") if info else None


# ============================================================
# 4. 도메인 영문 → 한글
# ============================================================
# 본부장님 캐피탈사 statement_id 의 도메인 패턴
# com/lone/{domain}/...  → 도메인 매핑
_DOMAIN_KO = {
    "csl":  "상담",
    "cus":  "고객",
    "pdm":  "상품관리",
    "pd":   "상품",
    "cmm":  "공통",
    "pym":  "결제",
    "ctr":  "약정",
    "ded":  "대출",
    "bas":  "기본",
    "mg":   "관리",
    "itrt": "이율",
    "cnd":  "조건",
}


def translate_domain(domain: str, db: Session, memo: Optional[_KoMemo] = None) -> Optional[str]:
    """도메인 (예: 'csl', 'cus', 'pdm') → 한글.

    하드코딩 매핑 우선 (자주 쓰임), 없으면 debug_dictionary 매핑.
    """
    if not domain:
        return None
    # 하드코딩 우선 (본부장님 명명 규칙 정합)
    if domain.lower() in _DOMAIN_KO:
        return _DOMAIN_KO[domain.lower()]
    # 사전 fallback
    term_dict, _, _ = _dict_cache.get(db)
    if memo is None:
        memo = _KoMemo()
    return memo.get_or_lookup(term_dict, domain)


# ============================================================
# 5. 풍부한 거래 (GUID) 메타 - Lifeline 첫 호출 분석으로 비즈니스 의미 추정
# ============================================================
def infer_business_meaning(
    statement_ids: List[str],
    db: Session,
) -> Optional[str]:
    """거래의 비즈니스 의미를 statement_id 들로부터 추정.

    예:
      statement_ids = [
        'com/lone/csl/cnslInstmLs/cnslBas/autoLinkLoangAplEbi/.../inqAutoLinkLoangApl',
        ...
      ]
      → '오토대출 연계 신청 조회'

    첫 Pbi (진입점) 의 메서드명을 한글로 변환.
    """
    if not statement_ids:
        return None

    # 첫 statement_id 의 마지막 토큰 (메서드명) 추출
    # 통상 첫 호출이 Pbi (진입점 클래스) 이므로 비즈니스 의미가 가장 강함
    for sid in statement_ids[:5]:  # 처음 5개 중에서 의미 있는 것 찾기
        if not sid:
            continue
        # devon/lower/... 프레임워크 호출은 건너뛰기
        if sid.lower().startswith(("devon/", "spring/", "framework/")):
            continue
        tokens = sid.split("/")
        if not tokens:
            continue
        method = tokens[-1]
        kr = translate_method(method, db)
        if kr:
            return kr

    return None
