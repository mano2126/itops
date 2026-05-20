"""네임스페이스 색상 매핑 ORM.

v3.26.0 본부장님 캐피탈사 4-tier 명명 규칙:
  Pbi  = 호출단위 클래스        (진입점/오케스트레이터)    -> purple
  Cibi = 작업단위 클래스        (비즈니스 트랜잭션)        -> teal
  Ebi  = 쿼리단위 클래스        (내부 DB 접근)             -> blue
  Jebi = 외부쿼리단위 클래스    (외부 시스템 DB)           -> coral
  Ei   = 정의필요               (잠정 회색)                 -> gray
  client                        (외부 호출자)              -> blue (진청)
  code                          (코드/유틸)                -> gray

v3.26.0_hotfix_002:
  - description 필드에 LG CNS 공식 정의 + 본부장님 캐피탈사 명명 결합
  - 풍선도움말로 개발자에게 표시
"""
from datetime import datetime
from sqlalchemy import Column, Integer, String, Text, DateTime, Boolean
from core.database import Base


class MddNamespaceColor(Base):
    """네임스페이스 접미사 -> 색상 매핑.

    예: 'Pbi' -> { color: '#7F77DD', label: '호출단위', tier: 1 }
    """
    __tablename__ = "mdd_namespace_colors"

    id = Column(Integer, primary_key=True, autoincrement=True)
    suffix = Column(String(32), nullable=False, unique=True, index=True,
                    comment="네임스페이스 접미사 (Pbi, Ebi, Cibi 등)")
    label = Column(String(64), nullable=False, comment="한국어 라벨 (호출단위 클래스)")
    tier = Column(Integer, default=99, comment="계층 (1=진입, 2=비즈, 3=DB내부, 4=DB외부)")
    color_ramp = Column(String(16), nullable=False,
                        comment="c-purple/c-teal/c-blue/c-coral/c-gray")
    color_hex = Column(String(8), nullable=False, comment="#7F77DD")
    description = Column(Text, nullable=True,
                         comment="풍선도움말 - LG CNS 공식 정의 + 본부장님 캐피탈사 설명")
    is_active = Column(Boolean, default=True)
    created_at = Column(DateTime, default=datetime.utcnow)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)

    def to_dict(self) -> dict:
        return {
            "id": self.id,
            "suffix": self.suffix,
            "label": self.label,
            "tier": self.tier,
            "color_ramp": self.color_ramp,
            "color_hex": self.color_hex,
            "description": self.description,
            "is_active": self.is_active,
        }


# ============================================================
# 디폴트 시드 데이터 (LG CNS 공식 정의 + 본부장님 캐피탈사 명명)
# ============================================================
DEFAULT_NAMESPACE_COLORS = [
    {
        "suffix": "Pbi",
        "label": "호출단위 클래스 (PBI)",
        "tier": 1,
        "color_ramp": "c-purple",
        "color_hex": "#7F77DD",
        "description": (
            "PBI (Process Business Interface) — 호출단위 클래스\n"
            "\n"
            "[캐피탈사 설명]\n"
            "서비스를 가장 먼저 처리하는 가장 바깥쪽 프로그램 (Java)\n"
            "\n"
            "[LG CNS MDD 공식 정의]\n"
            "사용자에게 결과를 제공하기 위한 완전한 비즈니스 처리 흐름을 가지는 컴포넌트.\n"
            "UI(화면)에 의해 호출됨. 다른 컴포넌트들의 조합으로 설계.\n"
            "\n"
            "[예시] 당행이체Pbi, 품의등록Pbi, 고객관리Pbi\n"
            "[호출 흐름] UI → Pbi → CPbi → Ebi → DAO → DB"
        ),
    },
    {
        "suffix": "Cibi",
        "label": "작업단위 클래스 (CPBI/CiBi)",
        "tier": 2,
        "color_ramp": "c-teal",
        "color_hex": "#1D9E75",
        "description": (
            "CPBI / CiBi (Common Process Business Interface) — 작업단위 클래스\n"
            "\n"
            "[캐피탈사 설명]\n"
            "PBI 에 존재하는 소스 중에서 공통으로 사용할 수 있는 것들을\n"
            "모아서 모듈화 (Java)\n"
            "\n"
            "[LG CNS MDD 공식 정의]\n"
            "업무 내에서 공통적으로 사용하는 비즈니스 처리 흐름.\n"
            "동일한 비즈니스 처리 흐름이 반복적으로 사용될 때 공통화.\n"
            "(영업일자 계산, 숫자 포맷 같은 단순 기능은 컴포넌트가 아닌 Util 클래스로 별도)\n"
            "\n"
            "[예시] 이체한도검증CPbi, 한도검증CiBi"
        ),
    },
    {
        "suffix": "Ebi",
        "label": "쿼리단위 클래스 (EBI)",
        "tier": 3,
        "color_ramp": "c-blue",
        "color_hex": "#378ADD",
        "description": (
            "EBI (Entity Business Interface) — 쿼리단위 클래스\n"
            "\n"
            "[캐피탈사 설명]\n"
            "쿼리를 호출하기 위한 프로그램 (Java)\n"
            "\n"
            "[LG CNS MDD 공식 정의]\n"
            "엔터티 비즈니스 컴포넌트. 비즈니스 정보를 DB에 저장/수정/삭제/조회하는\n"
            "작업을 처리. DAO의 오퍼레이션들과 상호작용을 통해 데이터 처리.\n"
            "일반적으로 엔터티 컴포넌트의 관리군에 포함되는 테이블마다 하나의 DAO 식별.\n"
            "\n"
            "[예시] 이체서비스Ebi, 고객Ebi, 계좌Ebi\n"
            "[명명규칙] (의미있는 명) + Ebi"
        ),
    },
    {
        "suffix": "Jebi",
        "label": "외부쿼리단위 클래스 (JEBI/IBI)",
        "tier": 4,
        "color_ramp": "c-coral",
        "color_hex": "#D85A30",
        "description": (
            "JEBI (외부쿼리단위) ≈ IBI (Integration Business Interface) — 외부쿼리단위 클래스\n"
            "\n"
            "[캐피탈사 설명]\n"
            "외부 시스템의 쿼리를 호출하기 위한 프로그램 (Java)\n"
            "\n"
            "[LG CNS MDD 공식 정의 - IBI 기준]\n"
            "연동 비즈니스 컴포넌트. 자신의 업무 기능을 타 업무에게 제공하기 위한 컴포넌트.\n"
            "타 업무 구분의 컴포넌트 상호작용 결과는 해당 업무의 연동 컴포넌트를 통해 제공.\n"
            "업무 구분마다 최소 하나의 연동 컴포넌트 식별.\n"
            "\n"
            "[예시] 자동이체신청Jebi, 신용평가연계Jebi"
        ),
    },
    {
        "suffix": "Ei",
        "label": "정의 필요",
        "tier": 5,
        "color_ramp": "c-gray",
        "color_hex": "#888780",
        "description": (
            "Ei — 정의 필요\n"
            "\n"
            "본부장님 캐피탈사 환경에서 추가 정의 예정.\n"
            "현재는 회색 처리로 표시되며, 본부장님이 정의 입력 시\n"
            "DB의 mdd_namespace_colors 테이블에서 자유롭게 변경 가능.\n"
            "\n"
            "[참고] LG CNS DevOn MDD 의 4가지 컴포넌트 분류:\n"
            "  PBI/PBC  - 프로세스 비즈니스 컴포넌트\n"
            "  CPBI/CPBC - 공통 프로세스 컴포넌트\n"
            "  EBI/EBC  - 엔터티 비즈니스 컴포넌트\n"
            "  IBI/IBC  - 연동 비즈니스 컴포넌트"
        ),
    },
    {
        "suffix": "client",
        "label": "외부 호출자 (UI/Channel)",
        "tier": 0,
        "color_ramp": "c-blue",
        "color_hex": "#185FA5",
        "description": (
            "client — 거래 진입 클라이언트 (외부 호출자)\n"
            "\n"
            "사용자 인터페이스(화면) 또는 외부 채널이 거래를 시작하는 진입점.\n"
            "Sequence Diagram의 가장 왼쪽 Lifeline 으로 표현됨.\n"
            "\n"
            "[LG CNS MDD] PBI 컴포넌트는 화면에 해당하는 UI(=client)에 의해 호출됨.\n"
            "\n"
            "[예시] 모바일뱅킹앱, 인터넷뱅킹 웹, ATM, 영업점 단말"
        ),
    },
    {
        "suffix": "code",
        "label": "코드/유틸 (Util)",
        "tier": 6,
        "color_ramp": "c-gray",
        "color_hex": "#5F5E5A",
        "description": (
            "code — 공통 코드/검증/유틸리티\n"
            "\n"
            "비즈니스 로직과 상관없는 단순 기능 처리.\n"
            "\n"
            "[LG CNS MDD] 단순한 공통 기능(영업일자 계산, 숫자 포맷 등)은\n"
            "컴포넌트가 아닌 Util 클래스를 통해 제공.\n"
            "\n"
            "[예시] 입력 검증, 영업일 계산, 통화 포맷, 마스킹 처리"
        ),
    },
]
