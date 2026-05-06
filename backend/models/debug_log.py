"""
디버그 로그 분석 도구 (망분리 환경 룰베이스 분석).

설계:
- debug_log_files: 업로드 단위 (파일 메타 + 파싱 통계)
- debug_log_errors: 추출된 의미있는 에러/이슈만 저장 (전체 라인 저장 X)
- debug_log_tables: 라인-테이블 매핑 (어느 거래가 어느 테이블 건드렸나)
- debug_log_assignments: 자동 할당 결과 (개발자×업무×일자)
- debug_log_queries: SQL 실행 단위 (Statement-Id, SQL, 바인딩, Laptime, 영향 테이블)  ← v0.84
- debug_log_events: 거래 이벤트 흐름 (CONNECTION_OPEN/COMMIT/ROLLBACK 등)         ← v0.84
- debug_log_parameters: 거래 파라미터 (TRAN_PARAMETER / RES_TMSG 변수=값)          ← v0.84

원본 라인 전체는 파일로 보관 (DB 비대화 방지).
"""
from sqlalchemy import (
    Column, Integer, String, Text, Date, DateTime, ForeignKey, Index, func
)
from sqlalchemy.orm import relationship
from core.database import Base


class DebugLogFile(Base):
    """업로드된 디버그 로그 파일 단위."""
    __tablename__ = "debug_log_files"

    id = Column(Integer, primary_key=True, autoincrement=True)

    # 파일 메타
    filename = Column(String(255), nullable=False)
    file_size = Column(Integer, nullable=True, comment="bytes")
    file_path = Column(String(512), nullable=True, comment="원본 보관 경로")
    file_hash = Column(String(16), nullable=True, index=True,
                       comment="MD5 앞 16자 - 동일 파일 중복 식별용")
    
    # 업로드 정보
    uploaded_by = Column(String(64), nullable=False, index=True)
    uploaded_at = Column(DateTime, nullable=False, server_default=func.now())
    description = Column(Text, nullable=True, comment="업로드자 메모")

    # 파싱 통계
    total_lines = Column(Integer, nullable=True)
    parsed_lines = Column(Integer, nullable=True)
    parse_rate = Column(Integer, nullable=True, comment="0-100")

    # 추출 통계
    unique_guids = Column(Integer, nullable=True)
    unique_services = Column(Integer, nullable=True)
    unique_tables = Column(Integer, nullable=True)
    error_count = Column(Integer, nullable=True)

    # 거래 정보 (단일 거래일 때만)
    trade_date = Column(Date, nullable=True, index=True, comment="거래 일자 (GUID 첫 8자)")
    primary_service = Column(String(16), nullable=True, index=True, comment="주 서비스ID (TOP 1)")
    primary_service_korean = Column(String(64), nullable=True, comment="주 서비스 한글명 (LData Result 추출)")

    # 분석 상태
    status = Column(String(16), nullable=False, default="parsed", index=True,
                    comment="parsed / analyzing / done / ready / failed")
    parse_errors = Column(Text, nullable=True)
    
    # v3.18 - Phase 분석 결과 캐시 (JSON 직렬화)
    # 업로드 시 백그라운드로 미리 계산해서 저장 → Phase 클릭 시 즉시 반환
    phase1_cache = Column(Text, nullable=True, comment="Phase-I (mindmap) JSON 캐시")
    phase2_cache = Column(Text, nullable=True, comment="Phase-II (timeline) JSON 캐시")
    phase3_cache = Column(Text, nullable=True, comment="Phase-III (operations + insights) JSON 캐시")
    cache_version = Column(String(8), nullable=True, comment="캐시 빌드한 코드 버전 - 변경 시 무효화")
    cache_built_at = Column(DateTime, nullable=True, comment="캐시 생성 시각")
    analysis_status = Column(String(16), nullable=True, default=None, index=True,
                             comment="pending / analyzing / done / failed - 백그라운드 분석 진행 상태")
    analysis_error = Column(Text, nullable=True, comment="백그라운드 분석 실패 시 에러 메시지")
    
    # 진단 정보 (v0.81 - 강화 파서)
    line_format_dist = Column(Text, nullable=True, comment="JSON: {'(T)': N, '(D)': M, ...}")
    guid_systems = Column(Text, nullable=True, comment="JSON: {'POR': N, 'MCI': M}")
    encoding_info = Column(String(32), nullable=True, comment="utf-8 / cp949 등")
    line_ending = Column(String(8), nullable=True, comment="LF / CRLF / CR")
    has_bom = Column(String(1), nullable=True, comment="Y/N")
    skipped_empty = Column(Integer, nullable=True)
    skipped_short = Column(Integer, nullable=True)
    unparsed_lines = Column(Integer, nullable=True)
    unparsed_samples = Column(Text, nullable=True, comment="JSON 배열 - 미파싱 샘플 + 형식 추측")

    # 관계
    errors = relationship("DebugLogError", back_populates="file", cascade="all, delete-orphan")
    tables = relationship("DebugLogTable", back_populates="file", cascade="all, delete-orphan")
    assignments = relationship("DebugLogAssignment", back_populates="file", cascade="all, delete-orphan")
    queries = relationship("DebugLogQuery", back_populates="file", cascade="all, delete-orphan")
    events = relationship("DebugLogEvent", back_populates="file", cascade="all, delete-orphan")
    parameters = relationship("DebugLogParameter", back_populates="file", cascade="all, delete-orphan")
    operations = relationship("DebugLogOperation", back_populates="file", cascade="all, delete-orphan")


class DebugLogError(Base):
    """파싱된 에러 항목 (Oracle ORA / Java 예외 / SQLException)."""
    __tablename__ = "debug_log_errors"

    id = Column(Integer, primary_key=True, autoincrement=True)
    file_id = Column(Integer, ForeignKey("debug_log_files.id", ondelete="CASCADE"),
                     nullable=False, index=True)

    # 에러 식별
    error_type = Column(String(32), nullable=False, index=True,
                        comment="ORA / JAVA_EXCEPTION / SQL_EXCEPTION / OTHER")
    error_code = Column(String(32), nullable=True, index=True, comment="ORA-12899 등")
    error_message = Column(Text, nullable=True)

    # 위치
    line_no = Column(Integer, nullable=True)
    timestamp = Column(String(32), nullable=True, comment="HH:MM:SS[ms]")
    java_file = Column(String(128), nullable=True, index=True)
    java_method = Column(String(128), nullable=True)
    java_line = Column(Integer, nullable=True)

    # 컨텍스트
    related_table = Column(String(128), nullable=True, index=True,
                           comment="에러 발생 테이블 (ORA 메시지에서 추출)")
    related_column = Column(String(128), nullable=True, comment="에러 발생 컬럼")

    # 거래 식별
    guid = Column(String(64), nullable=True, index=True)
    service_id = Column(String(16), nullable=True, index=True)

    # 분석 메타
    severity = Column(String(8), nullable=False, default="WARN",
                      comment="CRITICAL / ERROR / WARN / INFO")
    category = Column(String(32), nullable=True, index=True,
                      comment="DATA_LIMIT / NULL_CONSTRAINT / TIMEOUT 등 (룰베이스 분류)")
    rule_diagnosis = Column(Text, nullable=True, comment="룰베이스 진단 결과")
    rule_suggestion = Column(Text, nullable=True, comment="조치 권장사항")

    # 관계
    file = relationship("DebugLogFile", back_populates="errors")

    __table_args__ = (
        Index("ix_dle_type_severity", "error_type", "severity"),
        Index("ix_dle_table_service", "related_table", "service_id"),
    )


class DebugLogTable(Base):
    """로그에서 추출된 SQL 테이블 사용 내역 (메타 매핑용)."""
    __tablename__ = "debug_log_tables"

    id = Column(Integer, primary_key=True, autoincrement=True)
    file_id = Column(Integer, ForeignKey("debug_log_files.id", ondelete="CASCADE"),
                     nullable=False, index=True)

    table_name = Column(String(128), nullable=False, index=True,
                        comment="추출된 테이블 물리명 (대문자)")
    operation = Column(String(16), nullable=True, comment="INSERT/UPDATE/DELETE/SELECT")
    occurrence_count = Column(Integer, nullable=False, default=1, comment="등장 횟수")

    # 메타 매핑 (DataModelMeta 룩업 결과)
    meta_matched = Column(String(8), nullable=False, default="N", index=True)
    meta_logical_name = Column(String(255), nullable=True)
    meta_subject_area = Column(String(255), nullable=True, index=True)
    meta_owner_id = Column(String(32), nullable=True, index=True,
                          comment="담당자ID (DataModelMeta.담당자 - 자동할당 KEY)")
    meta_is_pii = Column(String(8), nullable=True)
    meta_is_encrypted = Column(String(8), nullable=True)

    file = relationship("DebugLogFile", back_populates="tables")


class DebugLogAssignment(Base):
    """자동 할당 결과 - 개발자별 업무별 일자별 디버그 처리 책임."""
    __tablename__ = "debug_log_assignments"

    id = Column(Integer, primary_key=True, autoincrement=True)
    file_id = Column(Integer, ForeignKey("debug_log_files.id", ondelete="CASCADE"),
                     nullable=False, index=True)

    # 할당 대상
    developer_id = Column(String(32), nullable=False, index=True,
                          comment="담당자ID (DataModelMeta 매칭)")
    developer_name = Column(String(64), nullable=True)
    
    # 업무 컨텍스트
    service_id = Column(String(16), nullable=True, index=True)
    subject_area = Column(String(255), nullable=True, index=True,
                          comment="주제영역 (메타에서)")
    
    # 할당 사유
    reason = Column(String(64), nullable=False,
                    comment="OWNER_OF_TABLE / OWNER_OF_ERROR_TABLE / FALLBACK")
    affected_tables = Column(Text, nullable=True, comment="콤마로 구분된 테이블 목록")
    error_count = Column(Integer, nullable=False, default=0)

    # 할당 일자
    trade_date = Column(Date, nullable=True, index=True)
    assigned_at = Column(DateTime, nullable=False, server_default=func.now())

    # 처리 상태
    status = Column(String(16), nullable=False, default="ASSIGNED", index=True,
                    comment="ASSIGNED / IN_PROGRESS / RESOLVED / DEFERRED")
    note = Column(Text, nullable=True, comment="처리 메모")
    resolved_at = Column(DateTime, nullable=True)
    resolved_by = Column(String(64), nullable=True)

    file = relationship("DebugLogFile", back_populates="assignments")

    __table_args__ = (
        Index("ix_dla_dev_date", "developer_id", "trade_date"),
        Index("ix_dla_status_date", "status", "trade_date"),
    )


# ============================================================
# v0.84 - 강화 디버그 모델
# ============================================================

class DebugLogQuery(Base):
    """SQL 실행 단위 - Statement-Id 기준 그룹핑."""
    __tablename__ = "debug_log_queries"

    id = Column(Integer, primary_key=True, autoincrement=True)
    file_id = Column(Integer, ForeignKey("debug_log_files.id", ondelete="CASCADE"),
                     nullable=False, index=True)

    # 순서 (실행 순서대로 1, 2, 3...)
    seq = Column(Integer, nullable=False, index=True, comment="파일 내 실행 순서")
    
    # 식별
    statement_id = Column(String(255), nullable=True, index=True,
                          comment="예: devon/lower/enterprise/insertJournalData")
    no_id_key = Column(String(64), nullable=True,
                       comment="NO_ID_-397087364 같은 그룹 키 (라인 묶기용)")
    
    # 작업 종류
    operation = Column(String(16), nullable=True, index=True,
                       comment="INSERT / UPDATE / DELETE / SELECT / MERGE")
    pstmt_type = Column(String(8), nullable=True,
                        comment="PSTMT.EU(execute update) / PSTMT.EQ(execute query) / PSTMT.E(execute)")
    
    # SQL 본문
    sql_text = Column(Text, nullable=True, comment="추출한 SQL 본문 (멀티라인 합침)")
    sql_preview = Column(String(255), nullable=True, comment="SQL 첫 줄 (목록용)")
    
    # 영향 테이블 (메인 테이블만 - 자세한 매핑은 debug_log_tables)
    primary_table = Column(String(128), nullable=True, index=True)
    
    # 성능
    laptime_ms = Column(Integer, nullable=True, comment="실행 시간 (ms)")
    
    # 시각
    timestamp = Column(String(32), nullable=True, comment="HH:MM:SS[ms]")
    line_no = Column(Integer, nullable=True, comment="DB_QUERY_EXECUTE 라인 번호")
    
    # 거래
    guid = Column(String(64), nullable=True, index=True)
    service_id = Column(String(16), nullable=True, index=True)
    
    # 결과 (있으면)
    result_status = Column(String(16), nullable=True, comment="OK/ERROR")
    error_code = Column(String(32), nullable=True, comment="ORA-XXXXX 등")
    
    file = relationship("DebugLogFile", back_populates="queries")
    
    __table_args__ = (
        Index("ix_dlq_file_seq", "file_id", "seq"),
        Index("ix_dlq_op_table", "operation", "primary_table"),
    )


class DebugLogEvent(Base):
    """거래 이벤트 흐름 - CONNECTION_OPEN/CLOSE, COMMIT/ROLLBACK, TR_LOG_START/END 등."""
    __tablename__ = "debug_log_events"
    
    id = Column(Integer, primary_key=True, autoincrement=True)
    file_id = Column(Integer, ForeignKey("debug_log_files.id", ondelete="CASCADE"),
                     nullable=False, index=True)
    
    seq = Column(Integer, nullable=False, index=True)
    line_no = Column(Integer, nullable=True)
    timestamp = Column(String(32), nullable=True)
    
    # 이벤트 종류
    event_category = Column(String(16), nullable=False, index=True,
                            comment="CHI / PER (Channel Interface / Performance)")
    event_type = Column(String(32), nullable=False, index=True,
                        comment="TR_LOG_START / DB_CONNECTION_OPEN / DB_TRANSACTION_COMMIT / RES_TMSG 등")
    
    # 추가 정보
    detail = Column(Text, nullable=True, comment="processType, Statement-Id 등 메타")
    
    guid = Column(String(64), nullable=True, index=True)
    service_id = Column(String(16), nullable=True)
    
    file = relationship("DebugLogFile", back_populates="events")
    
    __table_args__ = (
        Index("ix_dle2_file_seq", "file_id", "seq"),
    )


class DebugLogParameter(Base):
    """거래 파라미터 (TRAN_PARAMETER / 응답 변수=값 / JSON 헤더)."""
    __tablename__ = "debug_log_parameters"
    
    id = Column(Integer, primary_key=True, autoincrement=True)
    file_id = Column(Integer, ForeignKey("debug_log_files.id", ondelete="CASCADE"),
                     nullable=False, index=True)
    
    # 분류
    section = Column(String(32), nullable=False, index=True,
                     comment="REQ_HEADER / REQ_BIZ / RES_HEADER / RES_BIZ / TRAN_PARAMETER")
    name = Column(String(128), nullable=False, index=True, comment="key 이름")
    value = Column(Text, nullable=True, comment="value (긴 값 허용)")
    
    line_no = Column(Integer, nullable=True)
    timestamp = Column(String(32), nullable=True)
    guid = Column(String(64), nullable=True, index=True)
    
    file = relationship("DebugLogFile", back_populates="parameters")
    
    __table_args__ = (
        Index("ix_dlp_file_section", "file_id", "section"),
    )


# ============================================================
# v0.93 - 비즈니스 오퍼레이션 (계층 III용)
# ============================================================

class DebugLogOperation(Base):
    """
    [BIZ]OPERATION_START/END 마커에서 추출한 비즈니스 호출 정보.
    
    LOGICAL 마커는 한글 모델 경로 포함:
      2.시스템명세모델::04.공통프로세스컴포넌트::A.기준정보::02.일자관리::일자관리Cpbi::CORA_일자관리Cpbi::ACSD_일자조회
    
    PHYSICAL 마커는 자바 클래스 경로 포함:
      com.lone.cmm.cpbc.stndInfo.dtMg.dtMgCpbi.DtMgCpbc$$EnhancerByCGLIB$$be589ef5.inqDt
    
    LOGICAL/PHYSICAL이 START/END로 짝을 이루며 nested 호출 스택 형성.
    """
    __tablename__ = "debug_log_operations"
    
    id = Column(Integer, primary_key=True, autoincrement=True)
    file_id = Column(Integer, ForeignKey("debug_log_files.id", ondelete="CASCADE"),
                     nullable=False, index=True)
    
    # 순서/계층
    seq = Column(Integer, nullable=False, index=True, comment="실행 순서")
    depth = Column(Integer, nullable=False, default=0, index=True, comment="중첩 깊이")
    parent_seq = Column(Integer, nullable=True, comment="부모 오퍼레이션 seq")
    
    # 한글 비즈니스 경로 (LOGICAL 마커에서)
    model_root = Column(String(64), nullable=True,
                        comment="예: LOne_MODEL_CMM(업무공통) / LOne_MODEL_CSL(상담)")
    logical_path = Column(Text, nullable=True,
                          comment="2.시스템명세모델::04.공통프로세스컴포넌트::A.기준정보::02.일자관리::ACSD_일자조회")
    
    # 한글 경로 분해 (트리 노드용)
    domain = Column(String(64), nullable=True, index=True,
                    comment="예: 04.공통프로세스컴포넌트 (1단계)")
    category = Column(String(64), nullable=True, index=True,
                      comment="예: A.기준정보 (2단계)")
    subcategory = Column(String(64), nullable=True,
                         comment="예: 02.일자관리 (3단계)")
    component = Column(String(128), nullable=True, index=True,
                       comment="예: 일자관리Cpbi / 일자기본Ebi")
    operation_name = Column(String(255), nullable=True, index=True,
                            comment="예: ACSD_일자조회 (한글 액션명)")
    
    # 자바 경로 (PHYSICAL 마커에서)
    java_class = Column(String(255), nullable=True,
                        comment="예: com.lone.cmm.cpbc.stndInfo.dtMg.dtMgCpbi.DtMgCpbc")
    java_method = Column(String(64), nullable=True, comment="예: inqDt")
    java_dto = Column(String(64), nullable=True, comment="예: LData iInqDtC")
    
    # 시각/위치
    start_timestamp = Column(String(32), nullable=True)
    end_timestamp = Column(String(32), nullable=True)
    start_line = Column(Integer, nullable=True)
    end_line = Column(Integer, nullable=True)
    duration_ms = Column(Integer, nullable=True, comment="end - start (ms)")
    
    # 거래
    guid = Column(String(64), nullable=True, index=True)
    service_id = Column(String(16), nullable=True, index=True)
    
    # 결과 상태 (LData Result_true/false)
    result_status = Column(String(8), nullable=True,
                           comment="true / false / partial")
    result_label = Column(String(128), nullable=True,
                          comment="예: r일자조회C / i일자기본상세조회E (LData 라벨)")
    
    # 관련 SQL (이 오퍼레이션 안에서 실행된 SQL Statement-Id 목록 - JSON)
    related_query_ids = Column(Text, nullable=True,
                               comment="JSON 배열: 이 오퍼레이션 안에서 실행된 DebugLogQuery.id들")
    
    file = relationship("DebugLogFile", back_populates="operations")
    
    __table_args__ = (
        Index("ix_dlo_file_seq", "file_id", "seq"),
        Index("ix_dlo_file_depth", "file_id", "depth"),
    )


# ============================================================
# v0.99 - DEVON 사전 (Tobe단어/Tobe용어/Tobe코드 흡수)
# ============================================================

class DebugDictionary(Base):
    """
    DEVON 분석기의 Tobe용어.dat / Tobe단어.dat / Tobe코드.dat 흡수.
    
    카테고리:
      - TERM: 용어 사전 (영문 약어 → 한글 용어). 예: "rspCd" → "응답코드"
      - WORD: 단어 사전 (영문 단어 → 한글 단어). 예: "amt" → "금액"
      - CODE: 코드 사전 (영문변수 + 코드값 → 한글 코드명). 예: "rsp_cd-NAFW000001" → "정상처리"
      - DOMAIN: 도메인 사전 (영문 약어 → 표준 영문). 예: "amt_v10" → "amt"
    """
    __tablename__ = "debug_dictionary"
    
    id = Column(Integer, primary_key=True, autoincrement=True)
    category = Column(String(16), nullable=False, index=True,
                      comment="TERM | WORD | CODE | DOMAIN")
    en_key = Column(String(255), nullable=False, index=True,
                    comment="영문 키 (소문자) - 변수명/코드값 등")
    kr_value = Column(String(255), nullable=False, comment="한글 값")
    
    # CODE 전용
    code_value = Column(String(64), nullable=True, index=True,
                        comment="CODE 카테고리: 코드값 (예: NAFW000001)")
    
    # 메타
    source = Column(String(64), nullable=True,
                    comment="출처 - 'Tobe용어' / 'Tobe코드' / '수동입력'")
    description = Column(Text, nullable=True)
    uploaded_by = Column(String(64), nullable=True)
    uploaded_at = Column(DateTime, nullable=False, server_default=func.now())
    
    __table_args__ = (
        Index("ix_dict_cat_key", "category", "en_key"),
        Index("ix_dict_cat_code", "category", "en_key", "code_value"),
    )
