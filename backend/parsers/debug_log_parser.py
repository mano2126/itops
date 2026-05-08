"""
디버그 로그 파서 (강화 버전).

설계 원칙:
1. 방어적 파싱: 형식이 깨져도 가능한 한 정보 추출
2. 다중 라인 형식 지원: (T)(E)(I)(D)(W) 등
3. 진단 리포트: 왜 파싱 실패했는지 본부장님 화면에서 확인 가능
4. 미파싱 샘플 보존: 새 형식 발견 시 룰 추가에 활용
5. 인코딩 자동 감지 (UTF-8 / EUC-KR / CP949)
6. CRLF/LF/CR 자동 정규화
7. 부분 파싱 허용: 한 라인이 일부 깨져도 GUID/시각이라도 추출
8. 여러 거래(GUID) 섞인 운영 로그 처리

지원 형식:
A) 데본 엔터프라이즈 풀헤더:
   (T) HH:MM:SS[ms] GUID(40자) 내용

B) MCI/모바일 풀헤더:
   (T)(E)(I)(D)(W) HH:MM:SS[ms] GUID(40자) 내용

C) 시각만 있고 GUID 없는 라인 (LOG4J 등):
   2024-10-04 18:11:14,123 [INFO] 내용

D) 일반 텍스트 (들여쓰기된 SQL 등) - 이전 GUID 컨텍스트 상속

GUID 구조 (공통 40자):
  날짜(8) + 시각ms(9) + 시작시스템(3 영문) + 나머지(20 영숫자)

서비스ID 추출 우선순위:
1) GUID 끝 8자가 영문 시작 → 그게 서비스ID (구형 데본)
2) 라인 안 "srvc_id":"XXX" JSON 필드 (신형 MCI)
3) 같은 GUID 내 이전 라인 srvc_id 캐시
4) 미상이면 'UNKNOWN-{시작시스템}' (예: UNKNOWN-MCI)
"""
import re
from datetime import datetime, date
from collections import Counter, defaultdict
from typing import Optional, List


# ============================================================
# 정규식 패턴
# ============================================================

# 메인 라인 헤더 - (T)(E)(I)(D)(W) + 시각[ms] + GUID 40자
LINE_RE = re.compile(
    r'^\(([TEIDW])\)\s+(\d{2}:\d{2}:\d{2})\[(\d+)\]\s+'
    r'(\d{8})'             # 날짜
    r'(\d{9})'             # 시각ms
    r'([A-Z]{3})'          # 시작시스템
    r'([A-Z0-9]{20})'      # 나머지 GUID 20자
    r'\s+(.*)'
)

# Fallback - GUID는 있으나 헤더가 깨진 경우
GUID_ONLY_RE = re.compile(r'(\d{8}\d{9}[A-Z]{3}[A-Z0-9]{20})')

# 시각만 있는 라인 (LOG4J 스타일) - GUID 없는 일반 로그
TIMESTAMP_LOG_RE = re.compile(
    r'^(\d{4}[-/]\d{2}[-/]\d{2})\s+(\d{2}:\d{2}:\d{2})[\.,](\d+)\s+'
    r'\[?([A-Z]+)\]?\s*(.*)'
)

# GUID 끝 8자가 영문으로 시작하면 서비스ID (구형 데본)
GUID_TAIL_SERVICE_RE = re.compile(r'([A-Z][A-Z0-9]{7})$')

# JSON 필드에서 srvc_id 추출 (신형)
SRVC_ID_JSON_RE = re.compile(r'"srvc_id"\s*:\s*"([A-Z][A-Z0-9]{4,})"')

# 서비스 한글명 추출
SERVICE_KO_RE = re.compile(r'\[LData Result\]:r([^P_]{2,30})P_(?:true|false)')

# SQL 테이블 추출
SQL_TABLE_RE = re.compile(
    r'(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM|FROM|JOIN|TABLE)\s+'
    r'(?:([A-Z][A-Z0-9_]*)\.)?'
    r'([A-Z][A-Z0-9_]{3,})',
    re.IGNORECASE
)

SQL_KEYWORDS = {
    "WHERE", "VALUES", "UNION", "SELECT", "ORDER", "GROUP", "HAVING",
    "INNER", "OUTER", "LEFT", "RIGHT", "JOIN", "ON", "AND", "OR", "NOT",
    "INTO", "FROM", "SET", "UPDATE", "DELETE", "INSERT", "DUAL",
    "TRUNCATE", "MERGE", "USING", "WHEN", "THEN", "ELSE", "END",
    "CASE", "DISTINCT", "AS", "BY", "ASC", "DESC", "LIMIT",
}

# Oracle ORA 에러
ORA_RE = re.compile(r'ORA-(\d{5}):\s*((?:\\"|[^\n\r])+?)(?:\\\\n|\\n|"\s*,|$)', re.MULTILINE)

# v3.25.5 - (E) 행 Java/비즈니스 Exception 패턴
# devonenterprise.ext.core.exception.LBizException:[BCSL000681]제휴대출 금리산출 중 오류
# com.foo.MyException:[CODE]message
# java.lang.NullPointerException
LBIZ_EX_RE = re.compile(
    r'((?:[a-z][\w]*\.){2,}[A-Z][\w]*(?:Exception|Error))'  # FQDN.Exception 패턴
    r'(?::\[(\w+)\])?'                                       # :[CODE] (optional)
    r'(.{0,500}?)(?:\n|\r|\t at |$)',                        # message
    re.MULTILINE | re.DOTALL
)

# Caused by 체인
CAUSED_BY_EX_RE = re.compile(
    r'Caused by:\s*((?:[a-z][\w]*\.){2,}[A-Z][\w]*(?:Exception|Error))'
    r'(?::\[(\w+)\])?'
    r'(.{0,300}?)(?:\n|\r|$)',
    re.MULTILINE
)

# Skip 처리 - 비즈니스 의도 (info 등급)
SKIP_EX_RE = re.compile(
    r'(?:업무적인 요건|의도된).*?Exception\s*Skip\s*처리'
)

# v3.25.5 - stack trace 라인 판정 (Exception 본문이 아닌 stack)
# Java stack: "\tat com.foo.Bar.method(Bar.java:123)"
# 또는 라인 시작에 공백 + "at " 으로 시작
STACK_TRACE_RE = re.compile(r'^\s*(?:\\t)?at\s+\w', re.IGNORECASE)

def _is_stack_trace_line(content: str) -> bool:
    """라인 본문이 stack trace인지 판정. 진짜 Exception 발생 라인만 잡고, 
    stack trace 라인은 별도 Exception으로 잡지 않기 위함."""
    if not content:
        return False
    # 라인 시작이 "\tat" 또는 공백 + "at"
    stripped = content.lstrip()
    if stripped.startswith("at ") or stripped.startswith("\\tat ") or stripped.startswith("\tat "):
        return True
    # 또는 " at " 패턴이 라인 앞쪽에 있고 그 앞이 공백/탭만
    if STACK_TRACE_RE.match(content):
        return True
    return False

# v3.25.5 - 비즈니스 코드 → severity / category 매핑
# devonenterprise / 캐피탈사 환경 특화: BC* = 비즈니스 검증, BCSL = 대출 도메인 등
def _classify_biz_exception(ex_class: str, ex_code: Optional[str], ex_msg: str):
    """LBizException 분류 → (severity, category, diagnosis, suggestion).
    
    환경 (devonenterprise + 캐피탈사):
      LBizException: 비즈니스 검증 또는 비즈니스 처리 실패
      코드 prefix:
        BC*  : 비즈니스 검증 (입력 데이터 / 마스터 정합성)
        BCSL : 대출 도메인 실패
        BCUS : 고객 / 사용자 검증
      그 외 Java Exception: 시스템 오류
    """
    short = ex_class.split(".")[-1]
    
    # Skip 처리는 호출 전에 이미 분기됨 - 여기 안 옴
    
    # LBizException 류 - 비즈니스
    if "BizException" in short or "ValidationException" in short:
        # 코드별 분류
        if ex_code and ex_code.upper().startswith(("BCSL", "BCBR", "BCLO")):
            cat = "BIZ_LOAN"
            diag = f"{short} 발생: {ex_code} (대출 도메인 비즈니스 오류)"
            sugg = "1) 입력 데이터 검증 2) 마스터 정합성 확인 3) Caused by 체인 분석"
        elif ex_code and ex_code.upper().startswith(("BCUS", "BCCM")):
            cat = "BIZ_CUSTOMER"
            diag = f"{short} 발생: {ex_code} (고객/공통 비즈니스 검증 실패)"
            sugg = "1) 입력값 (주민번호/사업자번호 등) 형식 확인 2) 고객 마스터 존재 여부 확인"
        else:
            cat = "BIZ_VALIDATION"
            diag = f"{short} 발생: {ex_code or '(코드 없음)'} - 비즈니스 검증 실패"
            sugg = "1) 비즈니스 룰 위반 여부 확인 2) 입력 데이터 정합성 검증"
        return ("ERROR", cat, diag, sugg)
    
    # NullPointer / IllegalArgument / ClassCast 등 - 시스템
    if any(p in short for p in ("NullPointer", "IllegalArgument", "ClassCast", "ArrayIndex")):
        return ("CRITICAL", "JAVA_RUNTIME",
                f"{short} 발생: 시스템 오류",
                "1) 입력값 null 체크 누락 2) 타입 캐스팅 안전성 점검 3) stack trace 분석")
    
    # SQLException
    if "SQLException" in short or "DataAccessException" in short:
        return ("CRITICAL", "SQL_EXCEPTION",
                f"{short} 발생: DB 접근 오류",
                "1) DB 제약 조건 / 인덱스 / 락 점검 2) 트랜잭션 경계 확인")
    
    # 그 외 일반 Exception
    return ("ERROR", "JAVA_EXCEPTION",
            f"{short} 발생",
            "스택트레이스 확인 후 해당 코드 검토")

# Java FQDN.java(.method)?:line
JAVA_RE = re.compile(
    r'(?:\[)?([A-Z][A-Za-z0-9]+\.java)(?:[.:]([A-Za-z][\w$]*))?(?::(\d+))?(?:\])?'
)

# ORA 메시지에서 테이블.컬럼
ORA_TABLE_COL_RE = re.compile(
    r'\\?"?([A-Z][A-Z0-9_]+)\\?"?\.\\?"?([A-Z][A-Z0-9_]+)\\?"?\.\\?"?([A-Z][A-Z0-9_]+)\\?"?'
)

# err_oc_loca / 에러 메시지
ERR_LOCA_RE = re.compile(r'"err_oc_loca"\s*:\s*"([^"]+)"')
ERR_MSG_RE = re.compile(r'"prt_msg_epl"\s*:\s*"([^"]+)"')

# 응답코드 (정상/에러 거래 판별)
RESP_CD_RE = re.compile(r'"(?:rep_)?(?:prt_)?msg_cd"\s*:\s*"([A-Z0-9]+)"')

# ============================================================
# v0.84 강화 파서 패턴
# ============================================================
# 이벤트 마커 - "▶[CHI]TR_LOG_START" / "▶[PER]DB_QUERY_EXECUTE Statement-Id : ..."
EVENT_RE = re.compile(r'▶\[(CHI|PER)\]([A-Z_]+)(?:\s+(.*))?$')

# Statement-Id - "Statement-Id : devon/lower/enterprise/insertJournalData"
STMT_ID_RE = re.compile(r'Statement-Id\s*:\s*([\w\-./]+)')

# Laptime - "PSTMT.EU Laptime : 1"
LAPTIME_RE = re.compile(r'(PSTMT\.[A-Z]+)\s+Laptime\s*:\s*(\d+)')

# NO_ID 그룹 키 - "NO_ID_-397087364="
NO_ID_RE = re.compile(r'^(NO_ID_-?\d+)=(.*)$')

# SQL 첫 키워드 (멀티라인 SQL의 첫 줄에서 작업 종류 결정)
# SELECT는 컬럼이 길어서 "FROM <테이블>"을 별도로 찾음
# INSERT 의 경우 "INSERT /*주석*/ INTO" 형태도 허용 (DEVON 코드 패턴)
SQL_OP_RE = re.compile(
    r'^\s*(INSERT(?:\s+/\*[^*]*\*/)?\s+INTO|UPDATE|DELETE\s+FROM|MERGE\s+INTO)\s+(?:[A-Z][A-Z0-9_]*\.)?([A-Z][A-Z0-9_]+)',
    re.IGNORECASE | re.DOTALL
)
SQL_SELECT_FROM_RE = re.compile(
    r'\bFROM\s+(?:[A-Z][A-Z0-9_]*\.)?([A-Z][A-Z0-9_]{3,})',
    re.IGNORECASE
)
SQL_SELECT_RE = re.compile(r'^\s*SELECT\s', re.IGNORECASE)

# 변수=값 라인 - "rsp_cd_v10                    |[NAFW000001]"
# v1.0.1 - KEY|VALUE 라인. KEY는 영문/한글/숫자 허용 (DEVON 사진의 "고객번호" 같은 한글 키 포함)
KV_RE = re.compile(r'^\s*([A-Za-z_가-힣][A-Za-z0-9_가-힣]+)\s+\|\[(.*?)\]\s*$')

# v1.0.1 - LData Result 박스 마커 - 사진의 [LData Result]:i고객번호고객기본조회E_true / [LData Result]_true / [LData Result]:r고객정보조회C_true
# i 접두사 = input, r 접두사 = result(output), 접두사 없음 = 거래 전체 입력
LDATA_BOX_RE = re.compile(r'\[LData Result\](?:[:_]([ir]?)[^\]]*)?_(true|false)')

# v2.6 - LMultiData Result 마커 (테이블 데이터)
# 예: [LMultiData Result]:ResultSet_true----
# 예: [LMultiData Result]:dtlRpymSceRpymPritList_true
LMULTIDATA_RE = re.compile(r'\[LMultiData Result\]:([^_]+)_(true|false)')
# 표 컬럼 헤더 라인: |{index}|col1|col2|...|
LMULTIDATA_HEAD_RE = re.compile(r'^\s*\|\s*\{index\}\s*\|')
# 표 데이터 라인: |0_false|[v1]|[v2]|...|
LMULTIDATA_ROW_RE = re.compile(r'^\s*\|\s*\d+_(?:true|false)\s*\|')
# 표 끝: [Total Row Size ] = N
LMULTIDATA_END_RE = re.compile(r'\[Total Row Size\s*\]\s*=\s*(\d+)')

# JSON VALUE 라인 - "0 5 ▶JSON VALUE" 다음 라인의 {...}
JSON_MARK_RE = re.compile(r'▶JSON VALUE')

# v0.93 - [BIZ]OPERATION_* 마커
# 예: 0 5 ▶[BIZ]OPERATION_START(LOGICAL) : <<LOne_MODEL_CMM(업무공통)>> 2.시스템명세모델::04...::ACSD_일자조회
# 예: 0 6 ▶[BIZ]OPERATION_END(PHYSICAL) : com.lone.cmm.cpbc...
OPERATION_RE = re.compile(
    r'▶\[BIZ\]OPERATION_(START|END)\((LOGICAL|PHYSICAL|DTO)\)'
    r'(?:\s*:\s*(.*))?$'
)
# v0.98 - Job 단위 마커 (한 로그 안에 여러 거래 분리)
# ▶[BIZ_JOB]CALL_USER_JOB_START / CALL_USER_JOB_END
JOB_RE = re.compile(r'▶\[BIZ_JOB\]CALL_USER_JOB_(START|END)')
# v0.98 - 액션명 prefix 추출 (ACSD/AISD/AESD/AOSD 등 A?SD_ 형태)
ACTION_PREFIX_RE = re.compile(r'(A[A-Z]SD)_(\S+)')
# LOGICAL 마커의 모델 root - <<LOne_MODEL_CMM(업무공통)>> 또는 <> (빈 모델)
MODEL_ROOT_RE = re.compile(r'<<([^>]*)>>|<>')
# PHYSICAL 마커의 자바 - com.lone.cmm.cpbc.stndInfo.dtMg.dtMgCpbi.DtMgCpbc$$EnhancerByCGLIB$$be589ef5.inqDt (LData iInqDtC)
JAVA_PHYS_RE = re.compile(
    r'^\s*(com\.[\w.]+?)(?:\$\$EnhancerByCGLIB\$\$\w+)?\.(\w+)(?:\s*\(([^)]*)\))?\s*$'
)
# LData 라벨 - "[LData Result]:r일자조회C_true" 또는 "[LData Result]_false"
LDATA_RE = re.compile(r'\[LData Result\](?::([^_]+))?_(true|false)')

# ============================================================
# 룰베이스 ORA 코드 사전
# ============================================================
ORA_CATALOG = {
    "00001": ("UNIQUE_VIOLATION",  "유니크 제약조건 위반",       "중복 키 입력 시도. INSERT 전 EXISTS 체크 또는 ON DUPLICATE 처리 필요."),
    "00060": ("DEADLOCK",          "데드락 감지",                "두 트랜잭션이 서로의 락을 대기. 처리 순서 일관화 또는 타임아웃 설정 검토."),
    "00942": ("TABLE_NOT_FOUND",   "테이블/뷰 없음",             "테이블명 오타 또는 권한 부족. 스키마 prefix 누락 가능성. GRANT 확인."),
    "00904": ("INVALID_COLUMN",    "유효하지 않은 식별자",       "컬럼명 오타 또는 Alias 잘못 사용. 쿼리 컬럼명을 메타에서 재확인."),
    "01400": ("NOT_NULL_VIOLATION","NOT NULL 컬럼에 NULL 입력",  "필수 컬럼 누락. INSERT 전 값 검증 추가."),
    "01403": ("NO_DATA_FOUND",     "조회 결과 없음 (INTO)",      "SELECT INTO 결과 0건. EXCEPTION 핸들러 또는 BULK COLLECT 사용."),
    "01422": ("TOO_MANY_ROWS",     "단일행 SELECT INTO에 다수행", "WHERE 조건 누락 또는 부족. ROWNUM=1 또는 BULK 처리."),
    "01438": ("VALUE_TOO_LARGE",   "정밀도 초과 (NUMBER)",       "NUMBER 정밀도 초과. 컬럼 정의 확인 또는 입력값 자릿수 점검."),
    "01861": ("DATE_FORMAT",       "날짜 포맷 불일치",           "TO_DATE 포맷 마스크 확인. NLS_DATE_FORMAT 의존 코드 제거."),
    "02291": ("FK_PARENT_MISSING", "FK 무결성 - 부모행 없음",   "참조 테이블에 부모 키 입력 후 자식 INSERT. 트랜잭션 순서 검토."),
    "02292": ("FK_CHILD_EXISTS",   "FK 무결성 - 자식행 존재",   "자식 테이블 데이터 먼저 삭제 후 부모 삭제. CASCADE 검토."),
    "12899": ("VALUE_TOO_LARGE_FOR_COLUMN", "컬럼 길이 초과", "VARCHAR2 컬럼 정의 길이보다 입력값이 큼. 컬럼 확장 또는 입력 트림 처리."),
    "01017": ("INVALID_LOGIN",     "잘못된 사용자명/비밀번호",   "DB 접속 정보 점검. 비밀번호 만료 가능성."),
    "00054": ("RESOURCE_BUSY",     "리소스 점유 중",             "다른 세션이 락 보유. NOWAIT 옵션 또는 KILL SESSION 검토."),
    "08177": ("SERIALIZATION",     "직렬화 액세스 실패",         "동시성 충돌. 격리 수준 변경 또는 재시도 로직."),
}


# ============================================================
# 유틸: 인코딩 자동 감지 + 라인 정규화
# ============================================================
def _read_text(file_path: str) -> tuple[str, dict]:
    """
    파일을 텍스트로 읽으며 인코딩/CRLF 진단 정보 반환.
    """
    diag = {"encoding": None, "has_bom": False, "line_ending": "LF",
            "raw_size": 0, "decode_errors": 0}
    
    # v3.23 - gzip 압축 파일 자동 감지 (.gz 확장자 또는 magic bytes)
    # v3.24 - zip 압축도 추가 지원 (망분리 안전, 표준 포맷)
    # 240MB 텍스트가 10MB로 압축되는 케이스 대응. 메모리 안 올리고 스트리밍 해제.
    
    # 확장자 또는 magic bytes로 압축 형식 감지
    fname_lower = file_path.lower()
    is_gz = fname_lower.endswith(".gz")
    is_zip = fname_lower.endswith(".zip")
    
    if not (is_gz or is_zip):
        # 확장자 없어도 magic bytes로 감지
        try:
            with open(file_path, 'rb') as _f:
                magic = _f.read(4)
            if magic[:2] == b'\x1f\x8b':
                is_gz = True
            elif magic[:4] == b'PK\x03\x04':  # ZIP 표준 시그니처
                is_zip = True
        except Exception:
            pass
    
    # v3.24.2 - 진단 로그 추가 (어디서 실패하는지 즉시 보임)
    import time as _time
    _t0 = _time.time()
    
    if is_gz:
        import gzip as _gzip
        try:
            with _gzip.open(file_path, 'rb') as f:
                raw = f.read()
        except Exception as e:
            raise RuntimeError(f"gzip 압축 해제 실패: {type(e).__name__}: {e}")
        diag["compressed"] = True
        diag["compression_format"] = "gzip"
        print(f"[parser] gzip 해제: {len(raw):,} bytes ({(_time.time()-_t0):.1f}s)")
    elif is_zip:
        import zipfile as _zip
        try:
            with _zip.ZipFile(file_path, 'r') as zf:
                infos = [i for i in zf.infolist() if not i.is_dir()]
                if not infos:
                    raise ValueError("ZIP 파일이 비어있습니다")
                
                # 우선순위:
                # 1) .log 파일 중 가장 큰 것
                # 2) .txt 중 가장 큰 것
                # 3) 그 외 가장 큰 파일
                log_files = [i for i in infos if i.filename.lower().endswith('.log')]
                txt_files = [i for i in infos if i.filename.lower().endswith('.txt')]
                
                if log_files:
                    target_info = max(log_files, key=lambda i: i.file_size)
                elif txt_files:
                    target_info = max(txt_files, key=lambda i: i.file_size)
                else:
                    target_info = max(infos, key=lambda i: i.file_size)
                target = target_info.filename
                target_size_mb = target_info.file_size / (1024*1024)
                
                print(f"[parser] zip 내부 선택: {target} ({target_size_mb:.1f}MB 압축 후→{target_info.compress_size/(1024*1024):.1f}MB)")
                
                with zf.open(target) as f:
                    raw = f.read()
        except Exception as e:
            raise RuntimeError(f"zip 압축 해제 실패: {type(e).__name__}: {e}")
        diag["compressed"] = True
        diag["compression_format"] = "zip"
        diag["zip_inner_file"] = target
        if len(infos) > 1:
            diag["zip_other_files_skipped"] = [i.filename for i in infos if i.filename != target]
        print(f"[parser] zip 해제 완료: {len(raw):,} bytes ({(_time.time()-_t0):.1f}s)")
    else:
        with open(file_path, 'rb') as f:
            raw = f.read()
        diag["compressed"] = False
        print(f"[parser] 평문: {len(raw):,} bytes")
    diag["raw_size"] = len(raw)
    
    # BOM 감지
    if raw.startswith(b'\xef\xbb\xbf'):
        diag["has_bom"] = True
        raw = raw[3:]
    
    # 인코딩 시도 순서: UTF-8 → CP949 → EUC-KR → latin-1 (마지막 안전망)
    text = None
    for enc in ("utf-8", "cp949", "euc-kr"):
        try:
            text = raw.decode(enc)
            diag["encoding"] = enc
            break
        except UnicodeDecodeError:
            continue
    
    if text is None:
        # 마지막 수단 - 깨진 바이트는 ?로
        text = raw.decode("utf-8", errors="replace")
        diag["encoding"] = "utf-8 (replace)"
        diag["decode_errors"] = text.count('\ufffd')
    
    # 줄바꿈 정규화
    if '\r\n' in text:
        diag["line_ending"] = "CRLF"
    elif '\r' in text and '\n' not in text:
        diag["line_ending"] = "CR (Mac legacy)"
    text = text.replace('\r\n', '\n').replace('\r', '\n')
    
    return text, diag


# ============================================================
# 메인 파서
# ============================================================
def parse_debug_log(file_path: str, max_errors: int = 5000,
                    max_unparsed_samples: int = 10) -> dict:
    """
    텍스트 로그 파일을 라인별 스트리밍으로 파싱.
    
    Returns dict:
        - total_lines, parsed_lines, parse_rate
        - skipped_empty, skipped_short, unparsed_lines (진단)
        - unparsed_samples: [{"line_no": N, "preview": "...", "guess": "..."}]
        - line_format_distribution: {"(T)": N, "(D)": M, ...}
        - encoding_diag: {encoding, has_bom, line_ending, ...}
        - guid_systems: 감지된 시작시스템들 (POR, MCI, MOB 등)
        - tables, errors, parse_errors 등 (기존)
    """
    # 통계
    total = 0
    parsed = 0
    skipped_empty = 0
    skipped_short = 0  # 너무 짧은 라인
    unparsed = 0
    unparsed_samples: List[dict] = []
    line_formats = Counter()
    guid_systems = Counter()  # POR, MCI 등
    
    # 핵심 데이터
    guids = set()
    services = Counter()
    service_korean = {}
    dates = Counter()
    tables = defaultdict(lambda: {"operation": "", "count": 0})
    errors: List[dict] = []
    parse_errors: List[str] = []
    
    # v0.84 강화 추출
    queries: List[dict] = []           # 쿼리 실행 단위
    events: List[dict] = []            # 이벤트 흐름
    parameters: List[dict] = []        # 거래 파라미터
    
    # v0.93 - 비즈니스 오퍼레이션
    operations: List[dict] = []        # OPERATION_START/END 쌍
    op_stack: list = []                # 열려있는 OPERATION 스택 (LOGICAL/PHYSICAL/DTO 별도)
    last_ldata_label: Optional[str] = None  # 직전 LData 라벨 (LDATA_RE 매칭)
    last_ldata_status: Optional[str] = None
    op_seq_counter = 0
    
    # v0.98 - Job 단위 (한 로그 안의 여러 거래)
    jobs: List[dict] = []              # {seq, start_line, end_line, start_ts, end_ts, guid}
    open_job: Optional[dict] = None
    job_seq_counter = 0
    
    # v1.4 - JSON VALUE 라인 추출 (파라미터 표 다음에 따라오는 {...})
    json_values: List[dict] = []       # [{line_no, json_text, op_seq_at_time}]
    next_line_is_json = False          # 직전 라인이 ▶JSON VALUE 마커였으면 True
    
    # v2.6 - LMultiData Result 추출 (표 형태 데이터)
    multidata: List[dict] = []         # [{label, status, columns, rows, start_line, end_line, guid}]
    open_md: Optional[dict] = None     # 진행 중인 LMultiData
    md_state = "idle"                  # idle/await_header/in_rows
    
    # 쿼리 빌더 (NO_ID 그룹별로 SQL 라인 누적)
    pending_queries: dict = {}        # {no_id_key: {sql_lines:[], stmt_id, pstmt, laptime, ...}}
    seq_counter = 0                   # 이벤트/쿼리 순서
    
    # 변수 섹션 추적 (REQ_TMSG / RES_TMSG / TRAN_PARAMETER 후 변수 라인이 이어짐)
    current_section: Optional[str] = None  # "REQ_BIZ" / "RES_BIZ" / "TRAN_PARAMETER"
    
    # 거래 추적 (GUID별 컨텍스트)
    last_guid_context: Optional[dict] = None  # {guid, srvc, sys_cd}
    
    # 파일 읽기
    try:
        text, encoding_diag = _read_text(file_path)
    except Exception as e:
        return _empty_result(parse_errors=[f"파일 읽기 실패: {e}"])
    
    # 라인별 처리
    for line_no, line in enumerate(text.split('\n'), start=1):
        total += 1
        
        # 1. 빈 라인 스킵
        stripped = line.strip()
        if not stripped:
            skipped_empty += 1
            continue
        
        # 2. 너무 짧은 라인 (5자 미만) 스킵
        if len(stripped) < 5:
            skipped_short += 1
            continue
        
        # 3. 메인 패턴 (T/E/I/D/W 헤더)
        m = LINE_RE.match(line)
        if m:
            level, time_, ms, date_str, hms, sys_cd, tail20, content = m.groups()
            line_formats[f"({level})"] += 1
            guid_systems[sys_cd] += 1
            
            guid = f"{date_str}{hms}{sys_cd}{tail20}"
            guids.add(guid)
            dates[date_str] += 1
            
            # 서비스ID 결정
            srvc = _resolve_service_id(tail20, content, last_guid_context, sys_cd, guid)
            services[srvc] += 1
            
            # 서비스 한글명
            if srvc not in service_korean:
                ko = SERVICE_KO_RE.search(content)
                if ko:
                    service_korean[srvc] = ko.group(1).strip()
            
            # 컨텍스트 갱신
            last_guid_context = {"guid": guid, "srvc": srvc, "sys_cd": sys_cd}
            
            # 라인 내용 분석 (테이블/에러 등)
            _extract_artifacts(line, content, line_no, time_, ms, guid, srvc,
                             tables, errors, max_errors, level)
            
            # v0.84 - 쿼리/이벤트/파라미터 추출
            seq_counter = _extract_v084(
                content, line_no, time_, ms, guid, srvc, level,
                queries, events, parameters,
                pending_queries, seq_counter,
                current_section_ref={"current": current_section},
                tables=tables,
            )
            # 섹션 상태 업데이트
            current_section = _update_section(content, current_section)
            
            # v0.93 - 비즈니스 오퍼레이션 추출
            ops_state = _extract_operations(
                content, line_no, time_, ms, guid, srvc,
                operations, op_stack, op_seq_counter,
                last_ldata_label, last_ldata_status,
            )
            op_seq_counter = ops_state["seq"]
            last_ldata_label = ops_state["ldata_label"]
            last_ldata_status = ops_state["ldata_status"]
            
            # v0.98 - Job 단위 추출 (BIZ_JOB)
            job_match = JOB_RE.search(content)
            if job_match:
                direction = job_match.group(1)
                if direction == "START":
                    job_seq_counter += 1
                    open_job = {
                        "seq": job_seq_counter,
                        "start_ts": f"{time_}[{ms}]",
                        "end_ts": None,
                        "start_line": line_no,
                        "end_line": None,
                        "guid": guid,
                        "service_id": srvc,
                    }
                    jobs.append(open_job)
                elif direction == "END" and open_job is not None:
                    open_job["end_ts"] = f"{time_}[{ms}]"
                    open_job["end_line"] = line_no
                    open_job = None
            
            # v1.4 - JSON VALUE 추출
            # 패턴: 한 라인에 "▶JSON VALUE", 다음 라인에 {...} 본문
            if next_line_is_json:
                stripped = content.strip()
                if stripped.startswith("{") and stripped.endswith("}"):
                    json_values.append({
                        "line_no": line_no,
                        "json_text": stripped,
                        "guid": guid,
                    })
                next_line_is_json = False
            if JSON_MARK_RE.search(content):
                next_line_is_json = True
            
            # v2.6 - LMultiData 추출 (표 데이터)
            md_m = LMULTIDATA_RE.search(content)
            if md_m:
                # 새 LMultiData 시작
                if open_md and open_md.get("rows"):
                    multidata.append(open_md)  # 이전 닫기
                open_md = {
                    "label": md_m.group(1),
                    "status": md_m.group(2),
                    "columns": [],
                    "rows": [],
                    "start_line": line_no,
                    "end_line": None,
                    "guid": guid,
                }
                md_state = "await_header"
            elif md_state == "await_header" and LMULTIDATA_HEAD_RE.match(content):
                # |{index}|col1|col2|... → 컬럼명 추출
                cols = [c.strip() for c in content.strip().strip("|").split("|")]
                if cols and cols[0] in ("{index}", "index"):
                    cols = cols[1:]
                if open_md is not None:
                    open_md["columns"] = cols
                md_state = "in_rows"
            elif md_state == "in_rows" and LMULTIDATA_ROW_RE.match(content):
                # |0_false|[v1]|[v2]|... → 데이터 행
                cells = [c.strip() for c in content.strip().strip("|").split("|")]
                if cells:
                    cells = cells[1:]  # 첫 셀 (0_false 같은 인덱스) 제거
                # [값] 형태에서 대괄호 제거
                cells = [c[1:-1] if c.startswith("[") and c.endswith("]") else c for c in cells]
                if open_md is not None:
                    open_md["rows"].append(cells)
            elif md_state == "in_rows" and LMULTIDATA_END_RE.search(content):
                # [Total Row Size ] = N → 표 종료
                if open_md is not None:
                    open_md["end_line"] = line_no
                    multidata.append(open_md)
                    open_md = None
                md_state = "idle"
            elif md_state == "in_rows" and content.strip().startswith("---"):
                pass  # 구분선 무시
            elif md_state in ("await_header", "in_rows"):
                # 다른 마커 (OPERATION_, [LData Result], JSON VALUE 등) 만나면 표 종료
                if any(x in content for x in ("[BIZ]OPERATION_", "[LData Result]", "▶JSON VALUE", "[LMultiData Result]")):
                    if open_md is not None and open_md.get("rows"):
                        open_md["end_line"] = line_no - 1
                        multidata.append(open_md)
                    open_md = None
                    md_state = "idle"
            
            parsed += 1
            continue
        
        # 4. Fallback - GUID만이라도 추출 시도
        guid_match = GUID_ONLY_RE.search(line)
        if guid_match:
            guid = guid_match.group(1)
            guids.add(guid)
            sys_cd = guid[17:20] if len(guid) >= 20 else "???"
            guid_systems[sys_cd] += 1
            line_formats["GUID-only"] += 1
            
            # 서비스ID는 알 수 없을 가능성 높음
            tail20 = guid[20:40] if len(guid) >= 40 else ""
            srvc = _resolve_service_id(tail20, line, last_guid_context, sys_cd, guid)
            services[srvc] += 1
            
            _extract_artifacts(line, line, line_no, "??:??:??", "0", guid, srvc,
                             tables, errors, max_errors, "?")
            parsed += 1
            continue
        
        # 5. 시각만 있는 일반 로그 (LOG4J 등)
        ts_match = TIMESTAMP_LOG_RE.match(line)
        if ts_match:
            line_formats["timestamp-only"] += 1
            # 일반 로그도 SQL/에러 추출은 진행 (GUID 컨텍스트 상속)
            ctx_guid = last_guid_context["guid"] if last_guid_context else None
            ctx_srvc = last_guid_context["srvc"] if last_guid_context else "UNKNOWN"
            _extract_artifacts(line, line, line_no, ts_match.group(2), "0",
                             ctx_guid, ctx_srvc, tables, errors, max_errors, "I")
            parsed += 1
            continue
        
        # 6. 매칭 안 된 라인 - 단, 이전 GUID 컨텍스트가 있으면 SQL/에러는 추출
        if last_guid_context:
            ctx_guid = last_guid_context["guid"]
            ctx_srvc = last_guid_context["srvc"]
            extracted = _extract_artifacts(line, line, line_no, "??:??:??", "0",
                                           ctx_guid, ctx_srvc, tables, errors, max_errors, "?",
                                           silent=True)
            if extracted:
                line_formats["context-inherited"] += 1
                parsed += 1
                continue
        
        # 7. 정말 매칭 안 됨 - 샘플 보존
        unparsed += 1
        if len(unparsed_samples) < max_unparsed_samples:
            unparsed_samples.append({
                "line_no": line_no,
                "preview": line[:150],
                "guess": _guess_format(line),
            })
    
    # 정리
    primary_service = services.most_common(1)[0][0] if services else None
    primary_date_str = dates.most_common(1)[0][0] if dates else None
    trade_date = None
    if primary_date_str:
        try:
            trade_date = datetime.strptime(primary_date_str, "%Y%m%d").date()
        except ValueError:
            pass
    
    # v0.84 - 펜딩 쿼리 모두 flush
    for no_id_key, q in pending_queries.items():
        _finalize_query(q, queries)
    
    # 진단 메시지
    if total > 0 and parsed > 0 and parsed / total < 0.5:
        parse_errors.append(
            f"⚠ 파싱율이 낮습니다 ({int(parsed/total*100)}%). "
            f"미파싱 샘플을 확인하시고 형식 추가가 필요할 수 있습니다."
        )
    if total > 0 and parsed == 0:
        parse_errors.append(
            "⚠ 파싱된 라인이 없습니다. 로그 형식이 지원되지 않거나 파일이 비어있습니다. "
            "미파싱 샘플을 확인해주세요."
        )
    if encoding_diag.get("decode_errors", 0) > 0:
        parse_errors.append(
            f"⚠ 인코딩 오류 {encoding_diag['decode_errors']}건 - 파일 인코딩 확인 필요"
        )
    if len(guid_systems) > 3:
        parse_errors.append(
            f"ℹ 시작시스템 {len(guid_systems)}종 감지: {', '.join(list(guid_systems.keys())[:5])}"
        )
    
    return {
        "total_lines": total,
        "parsed_lines": parsed,
        "parse_rate": int(parsed / total * 100) if total else 0,
        "skipped_empty": skipped_empty,
        "skipped_short": skipped_short,
        "unparsed_lines": unparsed,
        "unparsed_samples": unparsed_samples,
        "line_format_distribution": dict(line_formats),
        "encoding_diag": encoding_diag,
        "guid_systems": dict(guid_systems),
        "unique_guids": len(guids),
        "unique_services": len(services),
        "unique_tables": len(tables),
        "trade_date": trade_date,
        "primary_service": primary_service,
        "primary_service_korean": service_korean.get(primary_service) if primary_service else None,
        "service_korean_map": service_korean,
        "tables": dict(tables),
        "errors": errors,
        "parse_errors": parse_errors,
        "service_distribution": dict(services.most_common(20)),
        # v0.84 강화
        "queries": queries,
        "events": events,
        "parameters": parameters,
        # v0.93 - 비즈니스 오퍼레이션
        "operations": operations,
        # v0.98 - Job 단위
        "jobs": jobs,
        # v1.4 - JSON VALUE 라인
        "json_values": json_values,
        # v2.6 - LMultiData (표 데이터)
        "multidata": multidata,
    }


def _resolve_service_id(tail20: str, content: str, last_ctx: Optional[dict],
                         sys_cd: str, guid: str) -> str:
    """서비스ID 결정 (4단계 우선순위)."""
    # 1) GUID 끝 8자가 영문 시작
    if tail20:
        m = GUID_TAIL_SERVICE_RE.search(tail20)
        if m:
            return m.group(1)
    # 2) JSON에서 srvc_id 직접 추출
    j = SRVC_ID_JSON_RE.search(content)
    if j:
        return j.group(1)
    # 3) 같은 GUID의 이전 컨텍스트 srvc 재사용
    if last_ctx and last_ctx.get("guid") == guid and last_ctx.get("srvc"):
        srvc = last_ctx["srvc"]
        if not srvc.startswith("UNKNOWN"):
            return srvc
    # 4) 미상 - 시작시스템 코드 포함
    return f"UNKNOWN-{sys_cd}"


def _extract_artifacts(full_line: str, content: str, line_no: int, time_: str, ms: str,
                       guid: Optional[str], srvc: str, tables: dict, errors: list,
                       max_errors: int, level: str, silent: bool = False) -> bool:
    """라인에서 SQL 테이블 / ORA 에러 / Java 위치 추출. 추출된 게 있으면 True."""
    extracted = False
    content_upper = content.upper()
    
    # SQL 테이블
    for schema, tbl in SQL_TABLE_RE.findall(content):
        tname = tbl.upper()
        if tname in SQL_KEYWORDS or len(tname) < 5:
            continue
        tables[tname]["count"] += 1
        if "INSERT INTO" in content_upper:
            tables[tname]["operation"] = "INSERT"
        elif re.search(r'\bUPDATE\s+(?:[A-Z_]+\.)?' + re.escape(tname), content_upper):
            tables[tname]["operation"] = "UPDATE"
        elif "DELETE FROM" in content_upper:
            tables[tname]["operation"] = "DELETE"
        elif not tables[tname]["operation"]:
            tables[tname]["operation"] = "SELECT"
        extracted = True
    
    # ORA 에러
    for code, msg in ORA_RE.findall(full_line):
        if len(errors) >= max_errors:
            break
        related_table, related_column = None, None
        tc = ORA_TABLE_COL_RE.search(msg)
        if tc:
            _schema, related_table, related_column = tc.groups()
        cat_info = ORA_CATALOG.get(code)
        if cat_info:
            category, diagnosis, suggestion = cat_info
        else:
            category = "UNKNOWN"
            diagnosis = f"Oracle 에러 ORA-{code}"
            suggestion = "Oracle 매뉴얼 또는 사내 DBA 문의"
        severity = "ERROR"
        if code in ("00060", "08177"):
            severity = "CRITICAL"
        elif code == "01403":
            severity = "WARN"
        errors.append({
            "error_type": "ORA",
            "error_code": f"ORA-{code}",
            "error_message": msg.strip()[:1000],
            "line_no": line_no,
            "timestamp": f"{time_}[{ms}]",
            "guid": guid,
            "service_id": srvc,
            "related_table": related_table,
            "related_column": related_column,
            "severity": severity,
            "category": category,
            "rule_diagnosis": diagnosis,
            "rule_suggestion": suggestion,
            "java_file": None, "java_method": None, "java_line": None,
        })
        extracted = True
    
    # err_oc_loca → 가장 최근 ORA 에러에 Java 정보 보강
    for loca_str in ERR_LOCA_RE.findall(full_line):
        jm = JAVA_RE.search(loca_str)
        if jm and errors and errors[-1].get("service_id") == srvc and not errors[-1].get("java_file"):
            jfile, jmethod, jline = jm.groups()
            errors[-1]["java_file"] = jfile
            errors[-1]["java_method"] = jmethod
            errors[-1]["java_line"] = int(jline) if jline else None
        extracted = True
    
    # Java exception (prt_msg_epl 등)
    for emsg in ERR_MSG_RE.findall(full_line):
        if "ORA-" in emsg:
            continue
        if "Exception" in emsg or "Error" in emsg:
            if len(errors) >= max_errors:
                break
            jm = JAVA_RE.search(emsg)
            jfile = jmethod = None
            jline_no = None
            if jm:
                jfile, jmethod, jline = jm.groups()
                jline_no = int(jline) if jline else None
            errors.append({
                "error_type": "JAVA_EXCEPTION",
                "error_code": None,
                "error_message": emsg[:1000],
                "line_no": line_no, "timestamp": f"{time_}[{ms}]",
                "guid": guid, "service_id": srvc,
                "related_table": None, "related_column": None,
                "severity": "ERROR", "category": "JAVA_EXCEPTION",
                "rule_diagnosis": "Java 예외 발생",
                "rule_suggestion": "스택트레이스 확인 후 해당 코드 검토",
                "java_file": jfile, "java_method": jmethod, "java_line": jline_no,
            })
            extracted = True
    
    # v3.25.5 - (E) 레벨 행의 본문 Exception 패턴 추출
    # 이전 버그: ORA-가 아닌 LBizException, 일반 Java Exception이 (E) 행 본문에 있어도 안 잡힘
    # 처리:
    #   1) Skip 처리 메시지 → INFO 등급으로 별도 기록
    #   2) FQDN.Exception:[CODE]message 패턴 → ERROR/CRITICAL 등급 (코드 기반 분류)
    #   3) Caused by 체인 → 마지막 에러에 첨부
    if level == "E":
        # 이미 ORA / prt_msg_epl 으로 잡혔으면 중복 방지 위해 한번 더 검사
        already_captured_lines = {e.get("line_no") for e in errors[-3:] if e.get("line_no")}
        already_at_this_line = line_no in already_captured_lines
        
        # 1) Skip 처리 - INFO 등급 (의도된 비즈니스 처리)
        skip_match = SKIP_EX_RE.search(content)
        if skip_match and not already_at_this_line:
            if len(errors) < max_errors:
                errors.append({
                    "error_type": "JAVA_EXCEPTION",
                    "error_code": None,
                    "error_message": content.strip()[:1000],
                    "line_no": line_no,
                    "timestamp": f"{time_}[{ms}]",
                    "guid": guid,
                    "service_id": srvc,
                    "related_table": None, "related_column": None,
                    "severity": "INFO",
                    "category": "EXCEPTION_SKIPPED",
                    "rule_diagnosis": "비즈니스 의도된 Exception Skip 처리 (정상 흐름)",
                    "rule_suggestion": "정상 처리됨. catch 블록의 의도성만 확인 (코드 리뷰)",
                    "java_file": None, "java_method": None, "java_line": None,
                })
                extracted = True
        
        # 2) Skip 처리 아닐 때만 LBizException / 일반 Exception 본문 매칭
        #    단, stack trace 라인 (\tat ... 또는 ' at ' 로 시작)은 별도 Exception 아님 - 제외
        elif not already_at_this_line and not _is_stack_trace_line(content):
            for ex_match in LBIZ_EX_RE.finditer(content):
                if len(errors) >= max_errors:
                    break
                ex_class = ex_match.group(1)
                ex_code = ex_match.group(2)        # [CODE]가 있으면, 없으면 None
                ex_msg = (ex_match.group(3) or "").strip()
                
                # ORA-는 위에서 이미 처리됨 (중복 방지)
                if "ORA-" in ex_msg:
                    continue
                
                sev, cat, diag, sugg = _classify_biz_exception(ex_class, ex_code, ex_msg)
                
                # 메시지 조립 (FQDN + 코드 + 본문)
                full_msg = ex_class
                if ex_code:
                    full_msg += f":[{ex_code}]"
                if ex_msg:
                    full_msg += ex_msg
                
                errors.append({
                    "error_type": "JAVA_EXCEPTION",
                    "error_code": ex_code,           # BCSL000681 등
                    "error_message": full_msg[:1000],
                    "line_no": line_no,
                    "timestamp": f"{time_}[{ms}]",
                    "guid": guid,
                    "service_id": srvc,
                    "related_table": None, "related_column": None,
                    "severity": sev,
                    "category": cat,
                    "rule_diagnosis": diag,
                    "rule_suggestion": sugg,
                    "java_file": None, "java_method": None, "java_line": None,
                })
                extracted = True
                # 한 라인에 여러 Exception이 잡히면 첫 번째만 (대부분 한 라인 = 한 Exception)
                break
        
        # 3) Caused by - 직전 에러에 첨부 (별도 finding 안 만듦)
        for cb_match in CAUSED_BY_EX_RE.finditer(content):
            if errors and errors[-1].get("service_id") == srvc:
                cb_class = cb_match.group(1)
                cb_code = cb_match.group(2)
                cb_msg = (cb_match.group(3) or "").strip()
                cb_text = f"\nCaused by: {cb_class}"
                if cb_code:
                    cb_text += f":[{cb_code}]"
                if cb_msg:
                    cb_text += cb_msg
                existing = errors[-1].get("error_message", "")
                errors[-1]["error_message"] = (existing + cb_text)[:2000]
                extracted = True
            break  # 첫 번째 Caused by만
    
    return extracted


def _guess_format(line: str) -> str:
    """미파싱 라인의 형식 추측 - 본부장님이 새 룰 추가 시 참고용."""
    if line.startswith("("):
        # (D) (W) 등이지만 헤더 형식 일치 안 함
        prefix = line[:3]
        return f"괄호접두사 {prefix} - 헤더 형식 불일치"
    if re.match(r'^\d{4}[-/]\d{2}[-/]\d{2}', line):
        return "ISO 날짜 시작 - LOG4J 스타일?"
    if re.match(r'^\s+', line):
        return "들여쓰기 라인 - 이전 라인 연속?"
    if line.startswith("---") or line.startswith("==="):
        return "구분선 - 무시 가능"
    if "Exception" in line or "Error" in line:
        return "에러 라인 - 패턴 매칭 실패"
    if len(line) < 20:
        return "짧은 라인 - 컨텍스트 부족"
    return "미상 - 헤더/날짜 패턴 모두 불일치"


def _empty_result(parse_errors=None) -> dict:
    return {
        "total_lines": 0, "parsed_lines": 0, "parse_rate": 0,
        "skipped_empty": 0, "skipped_short": 0,
        "unparsed_lines": 0, "unparsed_samples": [],
        "line_format_distribution": {},
        "encoding_diag": {},
        "guid_systems": {},
        "unique_guids": 0, "unique_services": 0, "unique_tables": 0,
        "trade_date": None, "primary_service": None,
        "primary_service_korean": None, "service_korean_map": {},
        "tables": {}, "errors": [],
        "parse_errors": parse_errors or [],
        "service_distribution": {},
    }


# ============================================================
# v0.84 강화 추출 헬퍼
# ============================================================

# 섹션 추적용 - 이 이벤트가 나오면 그 다음 변수=값 라인이 해당 섹션에 속함
SECTION_EVENTS = {
    "REQ_TMSG": "REQ_BIZ",
    "RES_TMSG": "RES_BIZ",
    "TRAN_PARAMETER": "TRAN_PARAMETER",
    "TRAN_EXT_PARAMETER": "TRAN_EXT_PARAMETER",
}


def _update_section(content: str, current: Optional[str]) -> Optional[str]:
    """이벤트 마커를 만나면 섹션 전환. 새 GUID 라인이면 초기화.
    v1.0.1 - [LData Result] 박스 마커도 섹션 전환 (사진의 KEY/VALUE 표 매칭).
    """
    # v1.0.1 - LData 박스 - i 접두사면 입력, r 접두사면 결과, 그 외(전체 메시지)도 입력으로 취급
    lm = LDATA_BOX_RE.search(content)
    if lm:
        prefix = lm.group(1) or ""
        if prefix == "r":
            return "LDATA_OUT"
        else:  # "i" 또는 빈 문자열 (i_고객번호고객기본조회E_true / [LData Result]_true 둘 다 입력)
            return "LDATA_IN"
    
    em = EVENT_RE.search(content)
    if em:
        event_type = em.group(2)
        if event_type in SECTION_EVENTS:
            return SECTION_EVENTS[event_type]
        # JSON VALUE / OPERATION_START/END 등이 오면 LData 박스 종료 처리
        if event_type in ("DB_QUERY_EXECUTE", "DB_CONNECTION_OPEN",
                          "DB_CONNECTION_CLOSE", "TR_LOG_END", "JSON"):
            return None
    # OPERATION_START/END (BIZ 마커)도 박스 닫음
    if "[BIZ]OPERATION_" in content or "▶JSON VALUE" in content:
        if current in ("LDATA_IN", "LDATA_OUT"):
            return None
    return current


def _extract_v084(content: str, line_no: int, time_: str, ms: str,
                  guid: Optional[str], srvc: str, level: str,
                  queries: list, events: list, parameters: list,
                  pending_queries: dict, seq_counter: int,
                  current_section_ref: dict, tables: dict) -> int:
    """쿼리/이벤트/파라미터 추출. seq_counter 갱신 후 반환."""
    
    # 1. 이벤트 마커 (▶[CHI]/[PER]...)
    em = EVENT_RE.search(content)
    if em:
        seq_counter += 1
        category, event_type, detail = em.groups()
        events.append({
            "seq": seq_counter,
            "line_no": line_no,
            "timestamp": f"{time_}[{ms}]",
            "event_category": category,
            "event_type": event_type,
            "detail": detail.strip() if detail else None,
            "guid": guid,
            "service_id": srvc,
        })
        
        # DB_QUERY_EXECUTE - Statement-Id 추출
        if event_type == "DB_QUERY_EXECUTE" and detail:
            stmt_match = STMT_ID_RE.search(detail)
            if stmt_match:
                # 다음 NO_ID 그룹과 매칭하기 위해 임시 보관
                # (NO_ID 라인이 따로 나옴)
                pass  # NO_ID 라인에서 stmt_id 다시 추출
    
    # 2. NO_ID 그룹 - SQL 빌드
    no_id_match = NO_ID_RE.match(content.strip())
    if no_id_match:
        no_id_key = no_id_match.group(1)
        body = no_id_match.group(2)
        
        # 그룹 시작 또는 누적
        if no_id_key not in pending_queries:
            seq_counter += 1
            pending_queries[no_id_key] = {
                "seq": seq_counter,
                "no_id_key": no_id_key,
                "line_no": line_no,
                "timestamp": f"{time_}[{ms}]",
                "guid": guid,
                "service_id": srvc,
                "sql_lines": [],
                "statement_id": None,
                "pstmt_type": None,
                "laptime_ms": None,
            }
        q = pending_queries[no_id_key]
        
        # PSTMT.EU Laptime : 1
        lap = LAPTIME_RE.search(body)
        if lap:
            q["pstmt_type"] = lap.group(1)
            q["laptime_ms"] = int(lap.group(2))
            return seq_counter
        
        # Statement-Id : ...
        stmt = STMT_ID_RE.search(body)
        if stmt:
            q["statement_id"] = stmt.group(1)
            return seq_counter
        
        # 나머지는 SQL 본문
        q["sql_lines"].append(body)
        return seq_counter
    
    # 3. NO_ID가 아닌 라인이 오면 - 현재 NO_ID들 중 완료된 것 finalize
    # (NO_ID는 한 라인에 하나만 나오고, 다른 라인이 오면 보통 종료됨)
    # 너무 공격적으로 닫으면 안 되니, 일정 라인 수 지나면 닫는 방식으로
    if pending_queries:
        # 100라인 이상 차이나면 강제 종료
        to_finalize = []
        for key, q in pending_queries.items():
            if line_no - q["line_no"] > 100:
                to_finalize.append(key)
        for key in to_finalize:
            _finalize_query(pending_queries.pop(key), queries)
    
    # 4. 파라미터 - 변수=값 라인 (current_section이 설정된 경우만)
    section = current_section_ref.get("current")
    if section:
        kv = KV_RE.match(content)
        if kv:
            name, value = kv.groups()
            parameters.append({
                "section": section,
                "name": name,
                "value": value,
                "line_no": line_no,
                "timestamp": f"{time_}[{ms}]",
                "guid": guid,
            })
    
    return seq_counter


def _finalize_query(q: dict, queries: list):
    """SQL 본문 합치고 작업 종류 판별 후 queries에 추가."""
    sql_lines = q.pop("sql_lines", [])
    sql_text = "\n".join(sql_lines).strip()
    q["sql_text"] = sql_text if sql_text else None
    
    # 첫 줄 = preview
    sql_preview = None
    primary_table = None
    operation = None
    
    if sql_text:
        # 작업 종류 + 첫 테이블
        sql_compact = re.sub(r'\s+', ' ', sql_text)
        sql_preview = sql_compact[:255]
        
        sql_clean = sql_text.lstrip()
        # SELECT 인 경우 FROM 절에서 첫 의미있는 테이블 찾기
        if SQL_SELECT_RE.match(sql_clean):
            operation = "SELECT"
            for tbl in SQL_SELECT_FROM_RE.findall(sql_clean):
                if tbl.upper() not in SQL_KEYWORDS and len(tbl) >= 4:
                    primary_table = tbl.upper()
                    break
        else:
            op_match = SQL_OP_RE.match(sql_clean)
            if op_match:
                op_kw = op_match.group(1).upper()
                if "INSERT" in op_kw:
                    operation = "INSERT"
                elif "UPDATE" in op_kw:
                    operation = "UPDATE"
                elif "DELETE" in op_kw:
                    operation = "DELETE"
                elif "MERGE" in op_kw:
                    operation = "MERGE"
                
                tbl = op_match.group(2)
                if tbl and tbl.upper() not in SQL_KEYWORDS:
                    primary_table = tbl.upper()
    
    # Fallback: SQL 본문에서 못 찾았으면 Statement-Id 메서드 prefix로 추론
    # DEVON 코딩 규칙: inq*/select*/get*/retrieve* = SELECT, reg*/insert* = INSERT,
    #                  upd*/modify* = UPDATE, del*/remove* = DELETE
    if not operation and q.get("statement_id"):
        method = q["statement_id"].split("/")[-1].lower()
        if method.startswith(("inq", "sel", "get", "retrieve", "list", "find", "search", "load", "fetch")):
            operation = "SELECT"
        elif method.startswith(("ins", "reg", "create", "add", "save")):
            operation = "INSERT"
        elif method.startswith(("upd", "mod", "chg", "edit")):
            operation = "UPDATE"
        elif method.startswith(("del", "rem")):
            operation = "DELETE"
        elif method.startswith(("merge", "upsert")):
            operation = "MERGE"
    
    # Fallback 2: PSTMT 타입으로도 추론
    # PSTMT.EU = executeUpdate (DML - INSERT/UPDATE/DELETE 중 하나)
    # PSTMT.EQ = executeQuery (SELECT)
    if not operation and q.get("pstmt_type"):
        if q["pstmt_type"] == "PSTMT.EQ":
            operation = "SELECT"
        # PSTMT.EU만으로는 INSERT/UPDATE/DELETE 중 어느 것인지 알 수 없으므로 'DML'로 표시
        elif q["pstmt_type"] == "PSTMT.EU":
            operation = "DML"
    
    q["sql_preview"] = sql_preview
    q["operation"] = operation
    q["primary_table"] = primary_table
    q["result_status"] = "OK"  # 에러는 별도 매칭으로 채워짐
    q["error_code"] = None
    queries.append(q)


# ============================================================
# v0.93 - 비즈니스 오퍼레이션 추출
# ============================================================

def _parse_logical_path(payload: str) -> dict:
    """
    LOGICAL 마커 페이로드 파싱:
      <<LOne_MODEL_CMM(업무공통)>> 2.시스템명세모델::04.공통프로세스컴포넌트::A.기준정보::02.일자관리::일자관리Cpbi::CORA_일자관리Cpbi::ACSD_일자조회
    
    반환: model_root, logical_path, domain, category, subcategory, component, operation_name
    """
    result = {
        "model_root": None,
        "logical_path": None,
        "domain": None, "category": None, "subcategory": None,
        "component": None, "operation_name": None,
    }
    
    if not payload:
        return result
    
    # 모델 root 추출
    root_match = MODEL_ROOT_RE.search(payload)
    if root_match:
        result["model_root"] = root_match.group(1) or None  # <> 인 경우 None
        # 모델 root 제거
        payload = payload[root_match.end():].strip()
    
    result["logical_path"] = payload or None
    if not payload:
        return result
    
    # :: 로 분해
    parts = [p.strip() for p in payload.split("::") if p.strip()]
    # 예: ["2.시스템명세모델", "04.공통프로세스컴포넌트", "A.기준정보", "02.일자관리",
    #      "일자관리Cpbi", "CORA_일자관리Cpbi", "ACSD_일자조회"]
    
    # 첫 부분이 "N.시스템명세모델" 같은 루트면 스킵
    if parts and re.match(r'^\d+\.', parts[0]) and "시스템명세모델" in parts[0]:
        parts = parts[1:]
    
    # 마지막 부분이 액션명 (ACSD_/ACS_ 등으로 시작하거나 한글 끝)
    if parts:
        result["operation_name"] = parts[-1]
        parts = parts[:-1]
    # 그 앞 부분이 컴포넌트 (CORA_/Cpbi/Ebi 등 끝남)
    if parts:
        result["component"] = parts[-1]
        parts = parts[:-1]
    # 그 앞이 또 컴포넌트 (Cpbi/Ebi 등)
    if parts and (parts[-1].endswith("Cpbi") or parts[-1].endswith("Ebi") or parts[-1].endswith("Pbi")):
        # 두 컴포넌트 중복이면 하나만 (이 경우 component는 더 구체적인 CORA_쪽 유지)
        parts = parts[:-1]
    
    # 남은 것: domain / category / subcategory
    if parts: result["domain"] = parts[0]
    if len(parts) >= 2: result["category"] = parts[1]
    if len(parts) >= 3: result["subcategory"] = parts[2]
    
    return result


def _parse_physical(payload: str) -> dict:
    """PHYSICAL 마커 페이로드 파싱: java_class.method (DTO)"""
    result = {"java_class": None, "java_method": None, "java_dto": None}
    if not payload:
        return result
    m = JAVA_PHYS_RE.match(payload)
    if m:
        result["java_class"] = m.group(1)
        result["java_method"] = m.group(2)
        result["java_dto"] = m.group(3)
    return result


def _ts_to_ms(ts: str, ms: str) -> Optional[int]:
    """시각 'HH:MM:SS'와 'NNN'을 절대 ms로 변환 (단순 일자 내 비교용)."""
    try:
        h, m, s = ts.split(":")
        return (int(h)*3600 + int(m)*60 + int(s)) * 1000 + int(ms)
    except Exception:
        return None


def _extract_operations(
    content: str, line_no: int, time_: str, ms: str,
    guid: Optional[str], srvc: str,
    operations: list, op_stack: list, seq: int,
    last_ldata_label: Optional[str], last_ldata_status: Optional[str],
) -> dict:
    """[BIZ]OPERATION_START/END 추출 + 스택 매칭."""
    
    # LData 라벨 트래킹 (직전 LData가 다음 OPERATION_END의 결과로 보임)
    ldata_match = LDATA_RE.search(content)
    if ldata_match:
        last_ldata_label = ldata_match.group(1)
        last_ldata_status = ldata_match.group(2)
    
    op_match = OPERATION_RE.search(content)
    if not op_match:
        return {
            "seq": seq,
            "ldata_label": last_ldata_label,
            "ldata_status": last_ldata_status,
        }
    
    direction, kind, payload = op_match.groups()  # START/END, LOGICAL/PHYSICAL/DTO, 페이로드
    payload = (payload or "").strip()
    
    if direction == "START":
        seq += 1
        op = {
            "seq": seq,
            "depth": len([s for s in op_stack if s["kind"] == kind]),
            "parent_seq": next((s["seq"] for s in reversed(op_stack) if s["kind"] == kind), None),
            "kind": kind,  # 임시 (DB 저장 시 LOGICAL만 메인 행으로)
            "model_root": None, "logical_path": None,
            "domain": None, "category": None, "subcategory": None,
            "component": None, "operation_name": None,
            "java_class": None, "java_method": None, "java_dto": None,
            "start_timestamp": f"{time_}[{ms}]",
            "start_line": line_no,
            "start_ms": _ts_to_ms(time_, ms),
            "end_timestamp": None, "end_line": None, "end_ms": None,
            "duration_ms": None,
            "guid": guid, "service_id": srvc,
            "result_status": None, "result_label": None,
            "related_query_ids": [],
        }
        if kind == "LOGICAL":
            op.update(_parse_logical_path(payload))
        elif kind == "PHYSICAL":
            op.update(_parse_physical(payload))
        op_stack.append(op)
        return {"seq": seq, "ldata_label": last_ldata_label, "ldata_status": last_ldata_status}
    
    # END - 스택에서 매칭되는 것 찾아 닫기
    matched = None
    for i in range(len(op_stack) - 1, -1, -1):
        if op_stack[i]["kind"] == kind:
            matched = op_stack.pop(i)
            break
    
    if matched is None:
        return {"seq": seq, "ldata_label": last_ldata_label, "ldata_status": last_ldata_status}
    
    matched["end_timestamp"] = f"{time_}[{ms}]"
    matched["end_line"] = line_no
    matched["end_ms"] = _ts_to_ms(time_, ms)
    if matched["start_ms"] is not None and matched["end_ms"] is not None:
        matched["duration_ms"] = matched["end_ms"] - matched["start_ms"]
    
    # PHYSICAL 종료 시 - 직전 LData를 결과로
    if kind == "PHYSICAL" and last_ldata_label:
        matched["result_label"] = last_ldata_label
        matched["result_status"] = last_ldata_status
    
    # PHYSICAL/LOGICAL/DTO 모두 저장 (DB 저장 시 kind 별로)
    operations.append(matched)
    
    return {"seq": seq, "ldata_label": last_ldata_label, "ldata_status": last_ldata_status}
