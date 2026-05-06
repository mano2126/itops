"""
회선(Circuit) 정보 모델.
원본 엑셀: L-ONE_회선정보_v_1_2.xlsx의 9개 시트.
시트별 컬럼 차이가 매우 커서 4개 그룹으로 분리:
  1. 전용회선 (전용회선VPN)
  2. DMZ회선 (DMZ-VPN, DMZ-NGINX 통합)
  3. 지점회선 (지점및기관, VPN및회선)
  4. 청약대상회선
"""
from datetime import datetime
from sqlalchemy import Column, Integer, String, DateTime, Text, Date
from core.database import Base


class _CircuitMixin:
    id = Column(Integer, primary_key=True, autoincrement=True)
    담당팀 = Column(String(32), nullable=False, default="OPS")
    created_at = Column(DateTime, nullable=False, default=datetime.utcnow)
    updated_at = Column(DateTime, nullable=False, default=datetime.utcnow,
                        onupdate=datetime.utcnow)
    created_by = Column(String(64), nullable=True)
    updated_by = Column(String(64), nullable=True)


# ============================================================
# 전용회선 (대외기관 연결용)
# ============================================================
class CircuitDedicated(_CircuitMixin, Base):
    """전용회선. [전용회선(VPN)] 시트."""
    __tablename__ = "circuits_dedicated"

    구간 = Column(String(64), nullable=True, comment="대외계 등")
    시스템명 = Column(String(128), nullable=True, index=True,
                  comment="SGI서울보증보험[SGIC] 등")
    회선정보 = Column(Text, nullable=True, comment="주회선/보조회선 통합 텍스트")
    상하위국정보 = Column(Text, nullable=True)

    # 라우터/시리얼
    라우터정보 = Column(Text, nullable=True)
    serial = Column(String(128), nullable=True)

    # 캐피탈측
    서버구분 = Column(String(64), nullable=True, comment="운영계/개발계")
    캐피탈_IP = Column(String(64), nullable=True)
    캐피탈_NAT = Column(String(64), nullable=True)
    캐피탈_PORT = Column(String(32), nullable=True)
    CS구분 = Column(String(16), nullable=True, comment="CLIENT/SERVER")

    # 연계기관측
    기관_IP = Column(String(64), nullable=True)
    기관_PORT = Column(String(32), nullable=True)

    업무명 = Column(String(128), nullable=True)
    대외기관VPN = Column(String(128), nullable=True)
    어댑터코드 = Column(String(32), nullable=True, index=True)
    비고 = Column(Text, nullable=True)


# ============================================================
# DMZ 회선 (VPN/NGINX 공용)
# ============================================================
class CircuitDMZ(_CircuitMixin, Base):
    """DMZ 회선. [DMZ(VPN,서버존)] + [DMZ(NGINX)] 시트."""
    __tablename__ = "circuits_dmz"

    구간 = Column(String(32), nullable=True, comment="DMZ-VPN/DMZ-NGINX/지점메인")
    시스템명 = Column(String(128), nullable=True, index=True)

    # 캐피탈측
    서버구분 = Column(String(64), nullable=True)
    캐피탈_IP = Column(String(64), nullable=True)
    캐피탈_NAT = Column(String(64), nullable=True)

    # NGINX (해당시)
    NGINX_IP = Column(String(64), nullable=True)
    NGINX_Port = Column(String(32), nullable=True)
    공인NAT_IP = Column(String(64), nullable=True)

    # 연계기관측
    기관_IP = Column(String(64), nullable=True)
    기관_PORT = Column(String(32), nullable=True)
    CS구분 = Column(String(16), nullable=True)

    업무명 = Column(String(128), nullable=True)
    대외기관VPN = Column(String(128), nullable=True)
    어댑터코드 = Column(String(32), nullable=True, index=True)
    비고 = Column(Text, nullable=True)


# ============================================================
# 지점/사업장 회선
# ============================================================
class CircuitBranch(_CircuitMixin, Base):
    """지점 및 사업장 회선. [지점및기관간략정보] + [VPN및회선] 시트."""
    __tablename__ = "circuits_branch"

    No = Column(Integer, nullable=True)
    용도 = Column(String(64), nullable=True, comment="가산IDC/역삼본사/동궁빌딩 등")
    내외부망구분 = Column(String(32), nullable=True, comment="내부망/외부망/대외계 등")
    주보조 = Column(String(16), nullable=True, comment="주/백업")
    통신사 = Column(String(32), nullable=True, comment="SK/KT/LGU+/세종 등")
    회선번호 = Column(String(64), nullable=True, index=True)
    회선종류 = Column(String(32), nullable=True, comment="인터넷/전용 등")
    속도 = Column(String(32), nullable=True, comment="1G/100M 등")
    IP_Address = Column(String(64), nullable=True)
    참고 = Column(String(255), nullable=True)
    주소 = Column(String(255), nullable=True)


# ============================================================
# 청약대상 회선
# ============================================================
class CircuitSubscription(_CircuitMixin, Base):
    """청약대상 회선목록. [청약대상회선목록_20221209] 시트."""
    __tablename__ = "circuits_subscription"

    순번 = Column(Integer, nullable=True)
    청약구분 = Column(String(64), nullable=True)
    개통여부 = Column(String(32), nullable=True)
    개통일 = Column(String(64), nullable=True)
    전용회선명 = Column(String(128), nullable=True)
    이중화형태 = Column(String(64), nullable=True)
    회선사업자 = Column(String(64), nullable=True)
    회선번호 = Column(String(64), nullable=True, index=True)
    종류 = Column(String(32), nullable=True)
    속도 = Column(String(32), nullable=True)
    상위국 = Column(String(64), nullable=True)
    하위국 = Column(String(128), nullable=True)
    하위국주소 = Column(String(255), nullable=True)
    하위국담당자 = Column(String(64), nullable=True)
    하위국담당자연락처 = Column(String(64), nullable=True)
    하위국담당자이메일 = Column(String(128), nullable=True)
    개발계전환여부 = Column(String(64), nullable=True)
    운영계전환공지 = Column(String(64), nullable=True)
    IP_PORT_메일발송 = Column(String(255), nullable=True)
    IP_PORT_특이사항 = Column(Text, nullable=True)


# ============================================================
# 대외기관 연락처
# ============================================================
class ExternalContact(_CircuitMixin, Base):
    """대외기관 연락처. [대외기관 연락처_2023] 시트."""
    __tablename__ = "external_contacts"

    기관명 = Column(String(128), nullable=True, index=True)
    부서 = Column(String(128), nullable=True)
    담당자명 = Column(String(64), nullable=True)
    직급 = Column(String(32), nullable=True)
    전화 = Column(String(64), nullable=True)
    휴대폰 = Column(String(64), nullable=True)
    이메일 = Column(String(128), nullable=True)
    업무내용 = Column(String(255), nullable=True)
    비고 = Column(Text, nullable=True)
