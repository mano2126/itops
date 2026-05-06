"""
자산 자동수집용 자격증명(Credential) 모델.

설계:
- 모든 비밀값(password, private_key, snmp_community)은 암호화 컬럼에 저장
- 평문은 절대 DB에 저장하지 않음
- ADMIN만 등록/수정/삭제 가능
- TEAM_LEAD/MEMBER는 사용 가능하지만 평문 조회 불가
- 어느 자산에 적용할지는 IP/CIDR 매칭 또는 명시적 매핑

타입:
- ssh        : SSH 사용자명 + (password 또는 private_key)
- wmi        : Windows WMI 사용자명 + 비밀번호 + (도메인)
- snmp_v2c   : Community string
- snmp_v3    : Username + auth/priv 키
- vcenter    : vCenter API 사용자/비밀번호
"""
from sqlalchemy import (
    Column, Integer, String, Text, DateTime, Boolean, ForeignKey,
)
from sqlalchemy.sql import func
from sqlalchemy.orm import relationship

from core.database import Base


class Credential(Base):
    """자격증명 마스터 테이블.

    실제 비밀값은 encrypted_secret 컬럼에 AES-256-GCM 암호화 후 저장.
    """
    __tablename__ = "credentials"

    id = Column(Integer, primary_key=True, autoincrement=True)

    # 식별
    name = Column(String(100), unique=True, nullable=False, index=True)
    description = Column(String(500), default="")

    # 타입: ssh | wmi | snmp_v2c | snmp_v3 | vcenter
    cred_type = Column(String(20), nullable=False, index=True)

    # 공통 필드
    username = Column(String(100), default="")          # SSH/WMI/vCenter 사용자명, snmp_v3 username
    domain = Column(String(100), default="")            # WMI 도메인 (예: lottecap.local)

    # 암호화된 필드들 (Base64 string, 평문 길이는 다양)
    encrypted_secret = Column(Text, nullable=False)     # password / community / priv_key 등 핵심 비밀
    encrypted_aux = Column(Text, default="")            # snmp_v3 auth_password 같은 부가 비밀

    # 적용 범위
    # - target_pattern: IP 또는 CIDR 또는 와일드카드
    #   예: "10.3.0.0/16", "10.3.122.30", "192.168.*", "*"
    target_pattern = Column(String(200), default="")

    # 우선순위 (같은 IP 매칭 시 높은 숫자 우선)
    priority = Column(Integer, default=0)

    # 활성 여부
    is_active = Column(Boolean, default=True)

    # 메타
    created_by = Column(String(50))
    created_at = Column(DateTime, server_default=func.now())
    updated_by = Column(String(50))
    updated_at = Column(DateTime, server_default=func.now(), onupdate=func.now())

    # 마지막 사용
    last_used_at = Column(DateTime)
    last_used_by = Column(String(50))


class AutoCollectResult(Base):
    """자동수집 결과 임시 저장.

    수집된 즉시는 자산 테이블에 반영하지 않고 이 테이블에 저장.
    사용자가 검토 후 [적용] 누르면 그때 자산 테이블에 반영하면서 변경이력 기록.
    """
    __tablename__ = "auto_collect_results"

    id = Column(Integer, primary_key=True, autoincrement=True)

    # 자산 식별
    asset_table = Column(String(50), nullable=False, index=True)   # "physical_servers" 등
    asset_id = Column(Integer, nullable=False, index=True)
    asset_mgmt_no = Column(String(50), index=True)                 # 관리번호 (참조용)
    asset_ip = Column(String(50))                                  # 수집 시점 IP

    # 수집 메타
    collected_at = Column(DateTime, server_default=func.now())
    collected_by = Column(String(50))
    cred_id = Column(Integer, ForeignKey("credentials.id", ondelete="SET NULL"))
    collector_phase = Column(String(10))                           # "phase1" | "phase2"
    collectors_used = Column(String(200))                          # "ping,port,http,ssl,snmp_v2c"

    # 결과 (JSON 문자열)
    # 형식: {
    #   "alive": true/false,
    #   "collected": {
    #     "OS_Version": {"value": "...", "source": "snmp"},
    #     "Hostname":   {"value": "...", "source": "reverse_dns"},
    #     ...
    #   },
    #   "ports_open": [22, 80, 443, ...],
    #   "errors": ["snmp timeout", ...],
    # }
    result_json = Column(Text)

    # 상태
    status = Column(String(20), default="pending")  # pending / applied / rejected / expired
    applied_at = Column(DateTime)
    applied_by = Column(String(50))
    applied_fields = Column(Text)                   # JSON: ["OS_Version", "Hostname"]
