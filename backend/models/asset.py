"""
자산(Asset) 모델 - 시트별 분리 테이블 구조.

설계 원칙:
1. 엑셀 컬럼명을 최대한 보존 (마이그레이션 안전성 우선)
2. 공통 베이스 컬럼: id / 관리번호 / 운영유무 / 담당팀 / 변경시각 / 비고
3. 시트별 특수 컬럼은 각 테이블에 그대로 둠
4. 통합조회는 PostgreSQL VIEW로 별도 제공 (asset_unified)

원본 엑셀 시트 → DB 테이블 매핑:
  물리서버           → assets_physical
  가상화서버         → assets_virtual
  네트워크           → assets_network
  스토리지           → assets_storage
  기타               → assets_etc
  유휴               → assets_idle
  DB정보(전체)       → asset_databases
"""
from datetime import datetime, date
from sqlalchemy import (
    Column, Integer, String, Boolean, DateTime, Date, Text, Float,
)
from core.database import Base


# ============================================================
# 공통 믹스인: 모든 자산 공통 컬럼
# ============================================================
class _AssetCommonMixin:
    id = Column(Integer, primary_key=True, autoincrement=True)
    관리번호 = Column(String(32), unique=True, nullable=False, index=True,
                  comment="예: 서18-007 / 네17-001 / 저17-008 / 기19-004")
    운영유무 = Column(String(16), nullable=True, comment="운영중/유지보수/유휴/폐기")
    담당팀 = Column(String(32), nullable=False, default="OPS",
                  comment="SECURITY/DEV/OPS - 1단계 모두 OPS 기본값")
    설치장소 = Column(String(128), nullable=True, comment="가산 IDC / 역삼 본사 ...")
    EOS = Column(String(64), nullable=True, comment="원본 엑셀 EOS 텍스트 그대로")
    eos_date = Column(Date, nullable=True, comment="EOS를 파싱한 날짜")
    반입일자 = Column(String(64), nullable=True, comment="원본 텍스트")
    비고 = Column(Text, nullable=True)

    # 자동수집 결과 (W7-1+) - JSON 배열 형식
    # 예: [{"port": 22, "service": "SSH"}, {"port": 80, "service": "HTTP"}]
    open_ports = Column(Text, nullable=True, comment="자동수집된 열린 포트 목록 (JSON)")
    open_ports_scanned_at = Column(DateTime, nullable=True, comment="포트 마지막 스캔 시각")

    created_at = Column(DateTime, nullable=False, default=datetime.utcnow)
    updated_at = Column(DateTime, nullable=False, default=datetime.utcnow,
                        onupdate=datetime.utcnow)
    created_by = Column(String(64), nullable=True)
    updated_by = Column(String(64), nullable=True)


# ============================================================
# 1. 물리서버
# ============================================================
class AssetPhysical(_AssetCommonMixin, Base):
    """물리서버. 엑셀 [물리서버] 시트 31열 보존."""
    __tablename__ = "assets_physical"

    구분 = Column(String(32), nullable=True, comment="Windows/Linux/Unix")
    내외부망 = Column(String(16), nullable=True)
    서버명 = Column(String(64), nullable=True, index=True)
    현재서버용도 = Column(String(255), nullable=True)
    초기서버용도 = Column(String(255), nullable=True)
    제조사 = Column(String(64), nullable=True)
    모델명 = Column(String(128), nullable=True)
    IP_Address = Column(String(64), nullable=True, index=True)
    OS_Version = Column(String(128), nullable=True)
    OS_EOS = Column(String(64), nullable=True)
    DB_Version = Column(String(128), nullable=True)
    DB_EOS = Column(String(64), nullable=True)
    제품번호 = Column(String(64), nullable=True, comment="시리얼/일련번호")

    # CPU
    CPU_종류 = Column(String(128), nullable=True)
    CPU_속도 = Column(String(32), nullable=True, comment="GHz")
    CPU_Core = Column(Integer, nullable=True)
    CPU_수량 = Column(Integer, nullable=True)
    CPU_총Core수 = Column(Integer, nullable=True)

    # Memory
    Memory_수량 = Column(String(64), nullable=True)
    Memory_용량GB = Column(Integer, nullable=True)

    # Internal Disk
    Disk_용량GB = Column(Integer, nullable=True)
    Disk_수량 = Column(Integer, nullable=True)
    Disk_총용량GB = Column(Integer, nullable=True)

    규모구분 = Column(String(32), nullable=True, comment="초소형/소형/중형/대형")


# ============================================================
# 2. 가상화서버
# ============================================================
class AssetVirtual(_AssetCommonMixin, Base):
    """가상화서버. 엑셀 [가상화서버] 169열은 너무 넓어 핵심 30개 정도만 정규화 + extra JSON.
    원본 행을 그대로 보존하기 위한 raw_json 컬럼 추가."""
    __tablename__ = "assets_virtual"

    클러스터구분 = Column(String(64), nullable=True)
    HCI_Pool구분 = Column(String(64), nullable=True)
    노드구분 = Column(String(128), nullable=True)
    제조사 = Column(String(64), nullable=True)
    모델명 = Column(String(128), nullable=True)

    # 노드 CPU/Memory
    CPU_Socket = Column(Integer, nullable=True)
    CPU_모델 = Column(String(128), nullable=True)
    CPU_속도 = Column(String(32), nullable=True)
    CPU_Core = Column(Integer, nullable=True)
    CPU_Total = Column(Integer, nullable=True)
    CPU_총할당 = Column(Integer, nullable=True)
    오버커밋비율 = Column(Float, nullable=True)
    Memory_Total = Column(Integer, nullable=True)
    Memory_총할당 = Column(Integer, nullable=True)
    Internal_Disk = Column(String(255), nullable=True)

    # 가상서버 (개별 VM)
    서버명 = Column(String(64), nullable=True, index=True)
    Hostname = Column(String(64), nullable=True, index=True)
    서버환경 = Column(String(32), nullable=True, comment="운영/개발/테스트/DR")
    NW_구분 = Column(String(64), nullable=True)
    NW_상세구분 = Column(String(64), nullable=True)
    플랫폼 = Column(String(32), nullable=True, comment="x86 등")
    OS = Column(String(64), nullable=True)
    OS_Version = Column(String(64), nullable=True)
    OS_EOS = Column(String(64), nullable=True)
    서버용도 = Column(String(255), nullable=True)
    vCPU = Column(Integer, nullable=True)
    Memory_GB = Column(Integer, nullable=True)
    L4 = Column(String(64), nullable=True)
    Cluster = Column(String(64), nullable=True)

    # 원본 행 전체 백업 (확장 컬럼)
    raw_json = Column(Text, nullable=True, comment="원본 엑셀 행의 JSON")


# ============================================================
# 3. 네트워크
# ============================================================
class AssetNetwork(_AssetCommonMixin, Base):
    """네트워크 장비. 엑셀 [네트워크] 시트 15열."""
    __tablename__ = "assets_network"

    구분 = Column(String(32), nullable=True, comment="L4/L3/L2/SAN/Router/기타")
    No = Column(Integer, nullable=True)
    제조사 = Column(String(64), nullable=True)
    장비명 = Column(String(128), nullable=True, index=True)
    현재용도 = Column(String(255), nullable=True)
    초기용도 = Column(String(255), nullable=True)
    IP_Address = Column(String(64), nullable=True, index=True)
    도입일자 = Column(String(64), nullable=True)
    시리얼번호 = Column(String(64), nullable=True)


# ============================================================
# 4. 스토리지
# ============================================================
class AssetStorage(_AssetCommonMixin, Base):
    """스토리지. 엑셀 [스토리지] 시트 17열."""
    __tablename__ = "assets_storage"

    No = Column(Integer, nullable=True)
    제조사 = Column(String(64), nullable=True)
    장비명 = Column(String(128), nullable=True, index=True)
    현재용도 = Column(String(255), nullable=True)
    초기용도 = Column(String(255), nullable=True)
    DAE = Column(String(32), nullable=True)
    디스크사이즈 = Column(String(32), nullable=True)
    디스크갯수 = Column(Integer, nullable=True)
    물리용량 = Column(String(32), nullable=True)
    합계용량 = Column(String(32), nullable=True)


# ============================================================
# 5. 기타
# ============================================================
class AssetEtc(_AssetCommonMixin, Base):
    """기타 장비 (백업/UPS/CCTV 등). 엑셀 [기타] 시트 12열."""
    __tablename__ = "assets_etc"

    구분 = Column(String(32), nullable=True, comment="백업/기타")
    제조사 = Column(String(64), nullable=True)
    모델명 = Column(String(128), nullable=True)
    현재용도 = Column(String(255), nullable=True)
    초기용도 = Column(String(255), nullable=True)
    시리얼번호 = Column(String(64), nullable=True)
    도입일자 = Column(String(64), nullable=True)


# ============================================================
# 6. 유휴
# ============================================================
class AssetIdle(_AssetCommonMixin, Base):
    """유휴 자산. 엑셀 [유휴] 시트.
    유휴는 종류가 섞여있어 raw_json으로 원본 보존 + 핵심 컬럼만 정규화."""
    __tablename__ = "assets_idle"

    구분 = Column(String(32), nullable=True, comment="서버/네트워크/스토리지/기타")
    제조사 = Column(String(64), nullable=True)
    모델명 = Column(String(128), nullable=True)
    원래용도 = Column(String(255), nullable=True)
    유휴사유 = Column(String(255), nullable=True)
    유휴시작일 = Column(String(64), nullable=True)
    raw_json = Column(Text, nullable=True)


# ============================================================
# 7. DB 정보
# ============================================================
class AssetDatabase(_AssetCommonMixin, Base):
    """데이터베이스 정보. 엑셀 [DB정보(전체)] 시트 12열.
    이건 자산이라기보다 자산위에서 동작하는 인스턴스라서 별도 관리."""
    __tablename__ = "asset_databases"

    번호 = Column(Integer, nullable=True)
    구분_대 = Column(String(32), nullable=True, comment="개발/운영/DR")
    구분_중 = Column(String(64), nullable=True, comment="계정계/정보계/단위업무 등")
    구분_소 = Column(String(64), nullable=True, comment="세부 업무명")
    서버명 = Column(String(64), nullable=True)
    DB명 = Column(String(64), nullable=True, index=True)
    SID = Column(String(64), nullable=True)
    호스트명 = Column(String(64), nullable=True, index=True)
    Physical_IP = Column(String(64), nullable=True, index=True)
    Service_IP = Column(String(64), nullable=True, index=True)
    리스너포트 = Column(Integer, nullable=True)
    DB_종류 = Column(String(32), nullable=True, comment="Oracle/Mysql/Mssql/Postgre/Maria")


# ============================================================
# 변경이력 (Asset Change History)
# ============================================================
class AssetChangeHistory(Base):
    """모든 자산 테이블의 변경이력 통합 저장.
    감사로그(audit_logs)와 별개로, '자산 카드' 화면에서 보여주기 위한 용도.
    감사로그는 시스템 감사용, 이력은 운영자 가시성용."""
    __tablename__ = "asset_change_history"

    id = Column(Integer, primary_key=True, autoincrement=True)
    asset_table = Column(String(32), nullable=False, index=True,
                         comment="assets_physical 등 테이블명")
    관리번호 = Column(String(32), nullable=False, index=True)
    change_type = Column(String(16), nullable=False,
                         comment="CREATE/UPDATE/DELETE")
    field_name = Column(String(64), nullable=True, comment="변경된 컬럼명")
    before_value = Column(Text, nullable=True)
    after_value = Column(Text, nullable=True)
    changed_by = Column(String(64), nullable=True)
    changed_at = Column(DateTime, nullable=False, default=datetime.utcnow, index=True)
    memo = Column(String(255), nullable=True, comment="변경 사유")


# ============================================================
# 시트→테이블 매핑
# ============================================================
SHEET_TO_MODEL = {
    "물리서버": AssetPhysical,
    "가상화서버": AssetVirtual,
    "네트워크": AssetNetwork,
    "스토리지": AssetStorage,
    "기타": AssetEtc,
    "유휴": AssetIdle,
    "DB정보(전체)": AssetDatabase,
}

MODEL_TO_SHEET = {v.__tablename__: k for k, v in SHEET_TO_MODEL.items()}
