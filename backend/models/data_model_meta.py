"""
v3.22 - 데이터 모델 메타 (컬럼 단위 + 테이블 단위 메타 통합).

원본 엑셀:
1. 새 엑셀: 테이블_및_컬럼_용어포함_.xlsx (컬럼 단위, 13컬럼)
2. 이전 엑셀: 데이터모델조회_<시스템>.xlsx (테이블 단위, 45컬럼 - 담당자/암호화 등 포함)

설계:
- 테이블 = 단일 (data_model_meta)
- row = 컬럼 단위 (새 엑셀 기준)
- 같은 테이블 row끼리는 테이블 단위 정보(담당자/시스템ID/주제영역)가 동일

import 순서 무관:
- 새 엑셀만 → 컬럼 정보 채워짐, 담당자 NULL
- 새 엑셀 + 이전 엑셀 → 컬럼 + 담당자 모두 채워짐 (테이블물리명 JOIN)
- 이전 엑셀만 → 같은 테이블에 임시 컬럼 row 1개만 (컬럼명 None) — 담당자만 알 수 있음

핵심 키:
- 테이블물리명 + 컬럼물리명 = unique (일반 row)
- 담당자/시스템ID 등은 테이블 단위 → 같은 테이블의 모든 row에 동일하게 동기화됨
"""
from sqlalchemy import Column, Integer, String, Text, DateTime, Index, func
from core.database import Base


class DataModelMeta(Base):
    """컬럼 단위 메타 + 테이블 단위 메타 합본."""
    __tablename__ = "data_model_meta"

    id = Column(Integer, primary_key=True, autoincrement=True)

    # === 테이블 정보 (같은 테이블 row끼리 중복 - 동기화 대상) ===
    시스템ID = Column(String(64), nullable=True, index=True,
                  comment="계정계/정보계/대고객 등 - 이전 엑셀에서 보강")
    주제영역 = Column(String(255), nullable=True, index=True,
                  comment="계층경로: 계정계>계정계_고객>02.고객부가")
    테이블ID = Column(String(64), nullable=True, index=True,
                  comment="이전 엑셀의 테이블ID (모델 PK)")
    테이블물리명 = Column(String(128), nullable=False, index=True,
                    comment="실제 DB 테이블명 - 디버그 매핑 KEY + JOIN KEY")
    테이블논리명 = Column(String(255), nullable=True)
    
    # === 컬럼 정보 (row마다 다름 - 새 엑셀에서 옴) ===
    컬럼물리명 = Column(String(128), nullable=True, index=True,
                   comment="실제 DB 컬럼명 (새 엑셀에서 옴, 이전 엑셀만 있으면 NULL)")
    컬럼논리명 = Column(String(255), nullable=True,
                   comment="컬럼 한글명 - 디버그 한글화 KEY")
    
    # === 보안/관리 플래그 (새 엑셀에서 옴) ===
    개인정보여부 = Column(String(8), nullable=True, index=True)
    분리보관대상여부 = Column(String(8), nullable=True, index=True)
    분리보관파기주기 = Column(String(32), nullable=True)
    분리보관파기주기구분 = Column(String(32), nullable=True)
    파기대상여부 = Column(String(8), nullable=True, index=True)
    제외대상여부 = Column(String(8), nullable=True)
    제외대상사유 = Column(Text, nullable=True)
    협의내용 = Column(Text, nullable=True)
    
    # === 테이블 단위 보강 정보 (이전 엑셀에서 옴 - 동기화 대상) ===
    담당자 = Column(String(64), nullable=True, index=True,
                comment="이전 엑셀의 담당자 - 디버그 자동 할당 KEY")
    담당자ID = Column(String(32), nullable=True, index=True,
                  comment="이전 엑셀의 담당자ID (사번)")
    암호화여부 = Column(String(8), nullable=True, index=True,
                  comment="이전 엑셀")
    모델명 = Column(String(128), nullable=True)
    설명 = Column(Text, nullable=True, comment="이전 엑셀의 테이블 설명")

    # === itops 메타 (감사용) ===
    imported_at = Column(DateTime, nullable=True, server_default=func.now(),
                         comment="새 엑셀 import 시각")
    imported_by = Column(String(64), nullable=True,
                         comment="import 실행한 user_id")
    owner_imported_at = Column(DateTime, nullable=True,
                               comment="이전 엑셀(담당자) 동기화 시각")
    owner_imported_by = Column(String(64), nullable=True)

    __table_args__ = (
        # 테이블 + 컬럼 조합 검색용
        Index("ix_dmm_tbl_col", "테이블물리명", "컬럼물리명"),
        Index("ix_dmm_subject", "주제영역"),
        Index("ix_dmm_owner", "담당자"),
        Index("ix_dmm_system", "시스템ID"),
    )
