"""
디버그 로그 분석 API.

엔드포인트:
- POST   /api/debug-logs                 로그 업로드 + 즉시 파싱
- GET    /api/debug-logs                 파일 목록 (페이지네이션)
- GET    /api/debug-logs/{id}            파일 상세 (통계 + 테이블 + 에러)
- GET    /api/debug-logs/{id}/errors     에러 목록
- GET    /api/debug-logs/{id}/tables     테이블 사용 내역 + 메타 매핑
- GET    /api/debug-logs/{id}/assignments  자동 할당 결과
- DELETE /api/debug-logs/{id}            파일 + 관련 데이터 삭제
- GET    /api/debug-logs/timeline        개발자×일자 타임라인
- GET    /api/debug-logs/dashboard-stats 대시보드 통계
"""
import os
import re
import tempfile
import hashlib
from datetime import date, datetime
from collections import defaultdict
from typing import Optional, List
from fastapi import APIRouter, Depends, Query, HTTPException, UploadFile, File, Form, BackgroundTasks
from pydantic import BaseModel  # v3.25.6 - batch delete 요청 본문
from sqlalchemy import or_, func, distinct
from sqlalchemy.orm import Session

from core.database import get_db
from core.auth import get_current_user
from models import (
    DebugLogFile, DebugLogError, DebugLogTable, DebugLogAssignment,
    DebugLogQuery, DebugLogEvent, DebugLogParameter, DebugLogOperation,
    DataModelMeta, User
)
from parsers.debug_log_parser import parse_debug_log, ORA_CATALOG


router = APIRouter(prefix="/api/debug-logs", tags=["debug-logs"])

# v3.18 - 분석 캐시 버전. 알고리즘 변경 시 bump → 기존 캐시 자동 무효화
_CACHE_VERSION = "3.26.1"  # v3.26.1_hotfix_038 - transaction 에 한글명(name_kr) + 출력 다건(multidata) 추가

# v3.20 - 파일 상세(헤더+counts+guids) 응답 메모리 캐시 (60초 TTL)
# 키: f"detail:{file_id}:{user_id}" → (timestamp, response_dict)
# 같은 파일 다시 클릭 시 즉시. 60초 후 자동 만료. 쓰기 작업 후엔 invalidate 호출.
import threading as _threading
_detail_cache: dict = {}
_detail_cache_lock = _threading.Lock()
_DETAIL_CACHE_TTL = 60  # seconds

def _detail_cache_get(key: str):
    """캐시 hit 시 dict 반환, miss 또는 만료 시 None."""
    import time as _time
    with _detail_cache_lock:
        item = _detail_cache.get(key)
        if item is None:
            return None
        ts, value = item
        if _time.time() - ts > _DETAIL_CACHE_TTL:
            _detail_cache.pop(key, None)
            return None
        return value

def _detail_cache_set(key: str, value):
    import time as _time
    with _detail_cache_lock:
        _detail_cache[key] = (_time.time(), value)
        # 너무 커지면 가장 오래된 절반 정리 (간이 LRU)
        if len(_detail_cache) > 500:
            sorted_keys = sorted(_detail_cache.items(), key=lambda x: x[1][0])
            for k, _ in sorted_keys[:250]:
                _detail_cache.pop(k, None)

def _detail_cache_invalidate(file_id: int):
    """파일 데이터 변경 시 호출. 모든 사용자 캐시 무효화."""
    with _detail_cache_lock:
        prefix = f"detail:{file_id}:"
        for k in list(_detail_cache.keys()):
            if k.startswith(prefix):
                _detail_cache.pop(k, None)



# v3.18 - 백그라운드 분석 빌더
# 업로드 직후 또는 관리자 재분석에서 호출됨.
# 자체 DB 세션을 만들어 라우트 함수를 직접 호출 (HTTP 우회) → Phase 캐시 채움.
def _build_phase_caches(file_id: int, user_id: str) -> None:
    """파일 ID에 대해 Phase-I/II/III 분석을 미리 빌드 + DB JSON 캐시.
    
    별도 DB 세션 사용 (BackgroundTasks는 메인 요청 응답 후 실행).
    """
    from core.database import SessionLocal
    from models import User as _User
    
    print(f"[_build_phase_caches] file={file_id} START")
    db = SessionLocal()
    try:
        # 가짜 current_user (분석은 권한 체크가 필요한 read 동작)
        # _check_file_access는 ADMIN 또는 본인 / 그 외 read는 모두 허용
        # → 업로드한 user_id로 충분
        user = db.query(_User).filter(_User.user_id == user_id).first()
        if not user:
            print(f"[_build_phase_caches] file={file_id} user not found: {user_id}")
            return
        
        # 상태 → analyzing
        f = db.query(DebugLogFile).filter(DebugLogFile.id == file_id).first()
        if not f:
            print(f"[_build_phase_caches] file={file_id} not found")
            return
        f.analysis_status = "analyzing"
        db.commit()
        
        import time as _time
        _t0 = _time.time()
        
        # 1) Phase-I (mindmap)
        try:
            get_mindmap(file_id=file_id, nocache=True, db=db, current_user=user)
            print(f"[_build_phase_caches] file={file_id} Phase-I OK")
        except Exception as e:
            print(f"[_build_phase_caches] file={file_id} Phase-I 실패: {e}")
        
        # 2) Phase-II (timeline)
        try:
            get_timeline(file_id=file_id, nocache=True, db=db, current_user=user)
            print(f"[_build_phase_caches] file={file_id} Phase-II OK")
        except Exception as e:
            print(f"[_build_phase_caches] file={file_id} Phase-II 실패: {e}")
        
        # 3) Phase-III (operations) - 가장 무거움
        try:
            get_operations(file_id=file_id, nocache=True, db=db, current_user=user)
            print(f"[_build_phase_caches] file={file_id} Phase-III OK")
        except Exception as e:
            print(f"[_build_phase_caches] file={file_id} Phase-III 실패: {e}")
        
        # 상태 → done
        # 새 세션이 보는 file 객체는 위 라우트 호출이 끝낸 commit으로 갱신됨
        f = db.query(DebugLogFile).filter(DebugLogFile.id == file_id).first()
        if f:
            f.analysis_status = "done"
            db.commit()
        
        elapsed = (_time.time() - _t0) * 1000
        print(f"[_build_phase_caches] file={file_id} DONE | {elapsed:.0f}ms")
    except Exception as e:
        print(f"[_build_phase_caches] file={file_id} ERROR: {e}")
        try:
            f = db.query(DebugLogFile).filter(DebugLogFile.id == file_id).first()
            if f:
                f.analysis_status = "failed"
                f.analysis_error = f"{type(e).__name__}: {e}"
                db.commit()
        except Exception:
            db.rollback()
    finally:
        db.close()



# =================================================================
# v3.3 - 디버그 사전 메모리 캐시
# 매 /operations 호출마다 DB 풀스캔하던 것을 → 첫 호출 시 한번만 빌드.
# /api/debug-dict/* 변경 작업 후 invalidate_dict_cache() 호출하면 다음 요청 때 재빌드.
# =================================================================
class _DictCache:
    def __init__(self):
        self.term: dict = {}      # (cat, en_key_lower) -> kr  (cat in TERM/WORD/DOMAIN)
        self.code: dict = {}      # (en_key_lower, code_value) -> kr
        self.total: int = 0
        self.built_at: Optional[datetime] = None
        self.dirty: bool = True   # True면 다음 호출 시 재빌드
    
    def build(self, db: Session):
        from models import DebugDictionary as _Dict
        rows = db.query(_Dict).all()
        term: dict = {}
        code: dict = {}
        for r in rows:
            cat = r.category
            en = (r.en_key or "").lower()
            if not en: continue
            if cat == "CODE":
                code[(en, r.code_value or "")] = r.kr_value
            else:
                term[(cat, en)] = r.kr_value
        self.term = term
        self.code = code
        self.total = len(rows)
        self.built_at = datetime.utcnow()
        self.dirty = False
        print(f"[사전 캐시] 빌드 완료: {self.total}건 (TERM/WORD/DOMAIN={len(term)}, CODE={len(code)})")
    
    def get(self, db: Session) -> tuple:
        """(term_dict, code_dict, total) 반환. dirty면 재빌드."""
        if self.dirty or self.built_at is None:
            self.build(db)
        return self.term, self.code, self.total

_dict_cache = _DictCache()

def invalidate_dict_cache():
    """사전 import/add/replace/delete 직후 호출. 다음 요청 때 재빌드."""
    _dict_cache.dirty = True
    print("[사전 캐시] 무효화됨 (다음 요청 시 재빌드)")


# ──────────────────────────────────────────────────────────────
# v3.26.1_hotfix_038 - 변수 한글명 매핑 헬퍼 (모듈 레벨).
#   기존엔 get_operation_detail 안의 지역 함수였으나, transaction
#   INPUT/OUTPUT 에도 한글명이 필요해 모듈 레벨로 추출해 공용화한다.
#   make_kr_mappers(term_dict, code_dict) 가 (_name_kr, _value_kr)
#   메모이즈 클로저 한 쌍을 돌려준다.
def _kr_normalize_var(name):
    return re.sub(r'_[vn]\d+$', '', (name or '').lower())

def _kr_snake_to_camel(s):
    s = re.sub(r'_[vn]\d+$', '', s)
    parts = s.split("_")
    if len(parts) <= 1:
        return s
    return parts[0] + "".join(p.capitalize() for p in parts[1:])

def _kr_camel_to_snake(s):
    return re.sub(r'(?<!^)(?=[A-Z])', '_', s).lower()

def make_kr_mappers(term_dict, code_dict):
    """term_dict/code_dict 로 (_name_kr, _value_kr) 메모이즈 함수 쌍 생성."""
    _name_memo = {}
    def _name_kr(name):
        if name is None:
            return None
        if name in _name_memo:
            return _name_memo[name]
        ln = (name or "").lower()
        norm = _kr_normalize_var(name)
        candidates = [ln, norm, _kr_snake_to_camel(norm).lower(), _kr_camel_to_snake(norm)]
        seen = set()
        result = None
        for cand in candidates:
            if not cand or cand in seen:
                continue
            seen.add(cand)
            for cat in ("TERM", "WORD"):
                if (cat, cand) in term_dict:
                    result = term_dict[(cat, cand)]
                    break
            if result:
                break
        _name_memo[name] = result
        return result
    _value_memo = {}
    def _value_kr(name, value):
        if not value:
            return None
        key = (name, value)
        if key in _value_memo:
            return _value_memo[key]
        v = value.strip()
        norm = _kr_normalize_var(name)
        result = None
        for cand in [norm, _kr_snake_to_camel(norm).lower(), _kr_camel_to_snake(norm)]:
            r = code_dict.get((cand, v))
            if r:
                result = r
                break
        _value_memo[key] = result
        return result
    return _name_kr, _value_kr



# 업로드 보관 경로
UPLOAD_DIR = os.path.join(os.path.dirname(__file__), "..", "data", "debug_logs")
os.makedirs(UPLOAD_DIR, exist_ok=True)


# ============================================================
# 업로드 + 즉시 파싱
# ============================================================
@router.post("")
async def upload_log(
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
    description: str = Form(""),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    if not file.filename:
        raise HTTPException(status_code=400, detail="파일명 누락")

    # v3.23 - 파일 저장 (gzip 자동 인식, 압축본 그대로 디스크 보관)
    # 240MB 텍스트가 .gz로 10MB가 되면 24배 디스크 절약
    safe_name = f"{datetime.now().strftime('%Y%m%d_%H%M%S')}_{file.filename}"
    save_path = os.path.join(UPLOAD_DIR, safe_name)
    
    # v3.23 - 스트리밍 디스크 저장 (메모리에 한 번에 올리지 않음)
    # FastAPI UploadFile.file은 SpooledTemporaryFile - 작으면 메모리, 크면 디스크
    # 청크 단위로 복사하여 큰 파일도 안전하게 저장
    file_size = 0
    md5_hash = hashlib.md5()
    CHUNK = 1024 * 1024  # 1MB
    with open(save_path, "wb") as out:
        while True:
            chunk = await file.read(CHUNK)
            if not chunk:
                break
            out.write(chunk)
            md5_hash.update(chunk)
            file_size += len(chunk)
    
    file_hash = md5_hash.hexdigest()[:16]
    
    # v0.94 - 파일 hash로 동일 파일 식별
    duplicate = db.query(DebugLogFile).filter(
        DebugLogFile.file_hash == file_hash,
        DebugLogFile.uploaded_by == current_user.user_id,
    ).first()
    duplicate_warning = None
    if duplicate:
        duplicate_warning = (
            f"⚠ 동일 내용의 파일이 이미 업로드되어 있습니다 "
            f"(원본: {duplicate.filename}, 업로드일: {duplicate.uploaded_at.strftime('%Y-%m-%d %H:%M')}, ID #{duplicate.id})"
        )

    # 2) DB 레코드 생성
    file_obj = DebugLogFile(
        filename=file.filename,
        file_size=file_size,
        file_path=save_path,
        file_hash=file_hash,
        uploaded_by=current_user.user_id,
        description=description or None,
        status="parsing",
    )
    db.add(file_obj)
    db.commit()
    db.refresh(file_obj)

    # 3) 파싱 (parser가 .gz/.zip 자동 감지)
    try:
        result = parse_debug_log(save_path)
    except Exception as e:
        # v3.24.2 - 진단 강화: 트레이스백을 서버 로그 + 응답 둘 다에
        import traceback
        tb = traceback.format_exc()
        err_type = type(e).__name__
        err_msg = str(e) if str(e) else "(상세 메시지 없음)"
        
        print(f"\n[upload_log 파싱 실패] file={file.filename} size={file_size}")
        print(f"  err_type: {err_type}")
        print(f"  err_msg: {err_msg}")
        print(f"  trace:\n{tb}")
        
        file_obj.status = "failed"
        file_obj.parse_errors = f"{err_type}: {err_msg}\n{tb[:1000]}"
        db.commit()
        # 클라이언트에 좀 더 자세한 정보 전달
        raise HTTPException(
            status_code=500,
            detail=f"파싱 실패: {err_type} - {err_msg}",
        )

    # 4) 통계 저장
    # v3.24.3 - 단계별 진단 로그 추가 (어디가 느린지 즉시 보임)
    import json as _json
    import time as _time
    _stage_t0 = _time.time()
    
    file_obj.total_lines = result["total_lines"]
    file_obj.parsed_lines = result["parsed_lines"]
    file_obj.parse_rate = result["parse_rate"]
    file_obj.unique_guids = result["unique_guids"]
    file_obj.unique_services = result["unique_services"]
    file_obj.unique_tables = result["unique_tables"]
    file_obj.error_count = len(result["errors"])
    file_obj.trade_date = result["trade_date"]
    file_obj.primary_service = result["primary_service"]
    file_obj.primary_service_korean = result.get("primary_service_korean")
    file_obj.parse_errors = "\n".join(result["parse_errors"]) if result["parse_errors"] else None
    
    # 진단 정보 (v0.81)
    file_obj.line_format_dist = _json.dumps(result.get("line_format_distribution", {}), ensure_ascii=False)
    file_obj.guid_systems = _json.dumps(result.get("guid_systems", {}), ensure_ascii=False)
    enc = result.get("encoding_diag", {})
    # v3.24 - 압축 형식도 표시 (예: "utf-8 (zip:debug.log)")
    encoding_str = enc.get("encoding") or "unknown"
    if enc.get("compression_format"):
        inner = enc.get("zip_inner_file") or ""
        if inner:
            encoding_str = f"{encoding_str} ({enc.get('compression_format')}:{inner})"
        else:
            encoding_str = f"{encoding_str} ({enc.get('compression_format')})"
    file_obj.encoding_info = encoding_str[:64]  # 컬럼 길이 안전
    file_obj.line_ending = enc.get("line_ending")
    file_obj.has_bom = "Y" if enc.get("has_bom") else "N"
    file_obj.skipped_empty = result.get("skipped_empty", 0)
    file_obj.skipped_short = result.get("skipped_short", 0)
    file_obj.unparsed_lines = result.get("unparsed_lines", 0)
    file_obj.unparsed_samples = _json.dumps(result.get("unparsed_samples", []), ensure_ascii=False)

    # 5) 테이블 매핑 + 메타 룩업
    # v3.22 - 담당자/시스템ID는 이전 엑셀 import 시 채워짐 (없으면 NULL)
    table_owner_map = {}  # {table_name: owner_id}
    table_subject_map = {}  # {table_name: subject_area}
    
    for tname, tinfo in result["tables"].items():
        # 메타 룩업 (스키마 prefix 자동 처리) - 같은 테이블의 컬럼 row 중 첫 번째
        meta = db.query(DataModelMeta).filter(
            func.upper(DataModelMeta.테이블물리명) == tname.upper()
        ).first()

        tbl_obj = DebugLogTable(
            file_id=file_obj.id,
            table_name=tname,
            operation=tinfo.get("operation"),
            occurrence_count=tinfo.get("count", 0),
        )
        if meta:
            tbl_obj.meta_matched = "Y"
            tbl_obj.meta_logical_name = meta.테이블논리명
            tbl_obj.meta_subject_area = meta.주제영역
            tbl_obj.meta_owner_id = meta.담당자       # v3.22 - 부활
            tbl_obj.meta_is_pii = meta.개인정보여부
            tbl_obj.meta_is_encrypted = meta.암호화여부  # v3.22 - 부활
            if meta.담당자:
                table_owner_map[tname] = meta.담당자
            if meta.주제영역:
                table_subject_map[tname] = meta.주제영역
        db.add(tbl_obj)

    # 6) 에러 저장
    error_owner_counter = defaultdict(int)  # {owner_id: error_count}
    error_owner_tables = defaultdict(set)  # {owner_id: {table, ...}}
    error_owner_services = defaultdict(set)
    
    for err in result["errors"]:
        err_obj = DebugLogError(
            file_id=file_obj.id,
            **{k: v for k, v in err.items()}
        )
        db.add(err_obj)
        
        # 자동 할당 카운트 - related_table 우선
        owner = None
        if err.get("related_table"):
            owner = table_owner_map.get(err["related_table"].upper())
        if owner:
            error_owner_counter[owner] += 1
            error_owner_tables[owner].add(err["related_table"])
            if err.get("service_id"):
                error_owner_services[owner].add(err["service_id"])

    # 7) 자동 할당 생성 - 에러 발생 테이블 담당자 우선
    # v3.22 - 이전 엑셀 import 후 담당자 정보가 채워지면 자동 동작
    if error_owner_counter:
        for owner_id, err_count in error_owner_counter.items():
            # 담당자 이름 (메타에서 가져옴 - 새 모델에 담당자 컬럼 부활)
            owner_meta = db.query(DataModelMeta).filter(
                DataModelMeta.담당자 == owner_id
            ).first()
            
            tables_str = ", ".join(sorted(error_owner_tables[owner_id]))
            srvc = next(iter(error_owner_services[owner_id]), result["primary_service"])
            
            asgn = DebugLogAssignment(
                file_id=file_obj.id,
                developer_id=owner_id,
                developer_name=owner_id,  # 메타 담당자 = 이름 또는 사번
                service_id=srvc,
                subject_area=table_subject_map.get(list(error_owner_tables[owner_id])[0]) if error_owner_tables[owner_id] else None,
                reason="OWNER_OF_ERROR_TABLE",
                affected_tables=tables_str,
                error_count=err_count,
                trade_date=result["trade_date"],
                status="ASSIGNED",
            )
            db.add(asgn)
    elif table_owner_map and not result["errors"]:
        # 에러는 없지만 테이블 사용 → 사용 테이블 담당자에게 모니터링 할당
        # (에러 없을 때만 - 에러 있으면 에러 담당자만)
        owner_table_count = defaultdict(int)
        for tname, owner in table_owner_map.items():
            owner_table_count[owner] += 1
        # TOP 1만 (정상 거래는 핵심 담당자만)
        top_owner = max(owner_table_count.items(), key=lambda x: x[1])
        owner_id = top_owner[0]
        tables_for_owner = [t for t, o in table_owner_map.items() if o == owner_id]
        asgn = DebugLogAssignment(
            file_id=file_obj.id,
            developer_id=owner_id,
            developer_name=owner_id,
            service_id=result["primary_service"],
            subject_area=table_subject_map.get(tables_for_owner[0]) if tables_for_owner else None,
            reason="OWNER_OF_TABLE",
            affected_tables=", ".join(sorted(tables_for_owner)),
            error_count=0,
            trade_date=result["trade_date"],
            status="ASSIGNED",
        )
        db.add(asgn)

    # v0.84 - 쿼리/이벤트/파라미터 저장
    # v3.24.3 - bulk_insert_mappings + 단계별 진단 로그
    # 이전: db.add() 루프 → ORM 오버헤드, Windows 디스크 SQLite에서 매우 느림 (170만 건 5분+)
    # 이후: bulk_insert_mappings → SQL 직접 실행, 100배+ 빠름
    
    _t = _time.time()
    queries_data = []
    for q in result.get("queries", []):
        queries_data.append({
            "file_id": file_obj.id,
            "seq": q.get("seq", 0),
            "statement_id": q.get("statement_id"),
            "no_id_key": q.get("no_id_key"),
            "operation": q.get("operation"),
            "pstmt_type": q.get("pstmt_type"),
            "sql_text": q.get("sql_text"),
            "sql_preview": q.get("sql_preview"),
            "primary_table": q.get("primary_table"),
            "laptime_ms": q.get("laptime_ms"),
            "timestamp": q.get("timestamp"),
            "line_no": q.get("line_no"),
            "guid": q.get("guid"),
            "service_id": q.get("service_id"),
            "result_status": q.get("result_status"),
            "error_code": q.get("error_code"),
        })
    if queries_data:
        db.bulk_insert_mappings(DebugLogQuery, queries_data)
    print(f"[upload_log] queries {len(queries_data):,}건 저장: {(_time.time()-_t):.1f}s")
    
    _t = _time.time()
    events_data = []
    for e in result.get("events", []):
        events_data.append({
            "file_id": file_obj.id,
            "seq": e.get("seq", 0),
            "line_no": e.get("line_no"),
            "timestamp": e.get("timestamp"),
            "event_category": e.get("event_category", "?"),
            "event_type": e.get("event_type", "?"),
            "detail": e.get("detail"),
            "guid": e.get("guid"),
            "service_id": e.get("service_id"),
        })
    if events_data:
        db.bulk_insert_mappings(DebugLogEvent, events_data)
    print(f"[upload_log] events {len(events_data):,}건 저장: {(_time.time()-_t):.1f}s")
    
    _t = _time.time()
    params_data = []
    for p in result.get("parameters", []):
        # value 너무 길면 자르기 (TEXT 제한 없지만 SQLite는 OK)
        val = p.get("value")
        if val and len(val) > 8000:
            val = val[:8000] + "...[truncated]"
        params_data.append({
            "file_id": file_obj.id,
            "section": p.get("section", "UNKNOWN"),
            "name": p.get("name", "?"),
            "value": val,
            "line_no": p.get("line_no"),
            "timestamp": p.get("timestamp"),
            "guid": p.get("guid"),
        })
    
    # v1.4 - JSON VALUE 라인도 같은 테이블에 section=JSON으로 저장
    for j in result.get("json_values", []):
        jt = j.get("json_text") or ""
        if len(jt) > 8000:
            jt = jt[:8000] + "...[truncated]"
        params_data.append({
            "file_id": file_obj.id,
            "section": "JSON",
            "name": "(json)",
            "value": jt,
            "line_no": j.get("line_no"),
            "timestamp": None,
            "guid": j.get("guid"),
        })
    
    # v2.6 - LMultiData Result 저장
    for m in result.get("multidata", []):
        try:
            payload = _json.dumps({
                "label": m.get("label"),
                "status": m.get("status"),
                "columns": m.get("columns") or [],
                "rows": m.get("rows") or [],
            }, ensure_ascii=False)
        except Exception:
            continue
        if len(payload) > 100000:
            partial = {
                "label": m.get("label"),
                "status": m.get("status"),
                "columns": m.get("columns") or [],
                "rows": (m.get("rows") or [])[:50],
                "truncated": True,
                "total_rows": len(m.get("rows") or []),
            }
            payload = _json.dumps(partial, ensure_ascii=False)
        params_data.append({
            "file_id": file_obj.id,
            "section": "MULTIDATA",
            "name": m.get("label") or "(unnamed)",
            "value": payload,
            "line_no": m.get("start_line"),
            "timestamp": None,
            "guid": m.get("guid"),
        })
    
    if params_data:
        db.bulk_insert_mappings(DebugLogParameter, params_data)
    print(f"[upload_log] parameters {len(params_data):,}건 저장: {(_time.time()-_t):.1f}s")

    # v0.93 - 비즈니스 오퍼레이션 저장
    # LOGICAL을 메인으로 저장하고 동일 seq 범위의 PHYSICAL 정보는 별도 매칭
    import json as _json
    raw_ops = result.get("operations", [])
    logical_ops = [o for o in raw_ops if o.get("kind") == "LOGICAL"]
    physical_ops = [o for o in raw_ops if o.get("kind") == "PHYSICAL"]
    
    # PHYSICAL을 LOGICAL의 (start_line ~ end_line) 범위에 매칭
    # 가장 가까운 (감싸는) LOGICAL 1개에만 매칭
    for lop in logical_ops:
        # 이 LOGICAL 안에서 시작한 PHYSICAL 중 첫 번째를 java 정보로 사용
        # (보통 LOGICAL 시작 ~ END 사이에 PHYSICAL 시작이 옴)
        phys = next((p for p in physical_ops
                     if p.get("start_line") and lop.get("start_line") and lop.get("end_line")
                     and lop["start_line"] <= p["start_line"] <= lop["end_line"]
                     and p.get("depth", 0) == lop.get("depth", 0)), None)
        if phys:
            lop["java_class"] = phys.get("java_class")
            lop["java_method"] = phys.get("java_method")
            lop["java_dto"] = phys.get("java_dto")
            if not lop.get("result_status"):
                lop["result_status"] = phys.get("result_status")
                lop["result_label"] = phys.get("result_label")
        
        # v1.4/v2.1 - 이 오퍼레이션 안에서 "직접" 실행한 SQL만 (모든 자손 op 범위 제외)
        # v1.4 (직계 자식만): d2 → 중간 → d3 구조면 d3 SQL이 d2에도 남음 (직계가 중간이라서)
        # v2.1 (모든 자손): 본부장님 사진 - 같은 SQL이 d2, d3에 둘 다 보이는 진짜 fix
        # → SQL은 가장 깊은 LOGICAL (보통 ENTITY 컴포넌트) 한 곳에만 표시
        descendant_ranges = []
        # BFS로 모든 자손 LOGICAL 모음
        stack = [lop.get("seq")]
        visited = set()
        while stack:
            cur_seq = stack.pop()
            if cur_seq in visited: continue
            visited.add(cur_seq)
            for c in logical_ops:
                if c.get("parent_seq") == cur_seq:
                    if c.get("start_line") and c.get("end_line"):
                        descendant_ranges.append((c["start_line"], c["end_line"]))
                    stack.append(c.get("seq"))
        related_q = []
        for q in result.get("queries", []):
            ln = q.get("line_no")
            if not ln: continue
            if not (lop.get("start_line") and lop.get("end_line")
                    and lop["start_line"] <= ln <= lop["end_line"]):
                continue
            # 어떤 자손 op 범위 안이면 그건 그 자손의 SQL
            if any(cs <= ln <= ce for cs, ce in descendant_ranges):
                continue
            related_q.append(q.get("seq"))
        
        db.add(DebugLogOperation(
            file_id=file_obj.id,
            seq=lop["seq"],
            depth=lop.get("depth", 0),
            parent_seq=lop.get("parent_seq"),
            model_root=lop.get("model_root"),
            logical_path=lop.get("logical_path"),
            domain=lop.get("domain"),
            category=lop.get("category"),
            subcategory=lop.get("subcategory"),
            component=lop.get("component"),
            operation_name=lop.get("operation_name"),
            java_class=lop.get("java_class"),
            java_method=lop.get("java_method"),
            java_dto=lop.get("java_dto"),
            start_timestamp=lop.get("start_timestamp"),
            end_timestamp=lop.get("end_timestamp"),
            start_line=lop.get("start_line"),
            end_line=lop.get("end_line"),
            duration_ms=lop.get("duration_ms"),
            guid=lop.get("guid"),
            service_id=lop.get("service_id"),
            result_status=lop.get("result_status"),
            result_label=lop.get("result_label"),
            related_query_ids=_json.dumps(related_q) if related_q else None,
        ))

    file_obj.status = "done"
    file_obj.analysis_status = "pending"  # v3.18 - 백그라운드 분석 대기
    
    _t = _time.time()
    db.commit()
    print(f"[upload_log] 최종 commit: {(_time.time()-_t):.1f}s")
    db.refresh(file_obj)
    
    _stage_total = _time.time() - _stage_t0
    print(f"[upload_log] 전체 DB 저장 완료: {_stage_total:.1f}s (file_id={file_obj.id})")
    
    # v3.18 - Phase-I/II/III 분석을 백그라운드로 미리 빌드 → Phase 클릭 시 즉시 응답
    background_tasks.add_task(_build_phase_caches, file_obj.id, current_user.user_id)

    return {
        "id": file_obj.id,
        "filename": file_obj.filename,
        "file_size": file_obj.file_size,
        "file_hash": file_obj.file_hash,
        "duplicate_warning": duplicate_warning,
        "total_lines": file_obj.total_lines,
        "parsed_lines": file_obj.parsed_lines,
        "parse_rate": file_obj.parse_rate,
        "unique_guids": file_obj.unique_guids,
        "unique_services": file_obj.unique_services,
        "unique_tables": file_obj.unique_tables,
        "error_count": file_obj.error_count,
        "trade_date": file_obj.trade_date.isoformat() if file_obj.trade_date else None,
        "primary_service": file_obj.primary_service,
        "assignments_count": db.query(DebugLogAssignment).filter(
            DebugLogAssignment.file_id == file_obj.id
        ).count(),
        "analysis_status": "pending",  # v3.18
    }


# ============================================================
# 파일 목록
# ============================================================
@router.get("")
def list_files(
    page: int = Query(1, ge=1),
    page_size: int = Query(50, ge=1, le=200),
    q: Optional[str] = None,
    has_error: Optional[bool] = None,
    mine_only: bool = Query(False, description="본인 업로드만 (디폴트 False - 전체 공유)"),
    mine_first: bool = Query(True, description="본인 업로드를 위로 정렬 (편의성)"),
    sort_by: Optional[str] = Query(None, description="uploaded_by/trade_date/filename/uploaded_at"),
    sort_dir: str = Query("desc"),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    query = db.query(DebugLogFile)
    if mine_only:
        query = query.filter(DebugLogFile.uploaded_by == current_user.user_id)
    if q:
        qstr = f"%{q}%"
        query = query.filter(or_(
            DebugLogFile.filename.ilike(qstr),
            DebugLogFile.primary_service.ilike(qstr),
            DebugLogFile.primary_service_korean.ilike(qstr),
            DebugLogFile.description.ilike(qstr),
            DebugLogFile.uploaded_by.ilike(qstr),
        ))
    if has_error is True:
        query = query.filter(DebugLogFile.error_count > 0)
    elif has_error is False:
        query = query.filter(DebugLogFile.error_count == 0)

    total = query.count()
    
    # 정렬 우선순위: 명시적 sort_by > mine_first 본인 우선 > 최신순
    if sort_by and hasattr(DebugLogFile, sort_by):
        col = getattr(DebugLogFile, sort_by)
        order_col = col.desc() if sort_dir == "desc" else col.asc()
        rows = query.order_by(order_col).offset((page - 1) * page_size).limit(page_size).all()
    elif mine_first and not mine_only:
        from sqlalchemy import case
        is_mine = case((DebugLogFile.uploaded_by == current_user.user_id, 0), else_=1)
        rows = query.order_by(is_mine, DebugLogFile.uploaded_at.desc()).offset((page - 1) * page_size).limit(page_size).all()
    else:
        rows = query.order_by(DebugLogFile.uploaded_at.desc()).offset((page - 1) * page_size).limit(page_size).all()
    
    items = [{
        "id": r.id, "filename": r.filename, "file_size": r.file_size,
        "uploaded_by": r.uploaded_by,
        "is_mine": r.uploaded_by == current_user.user_id,
        "uploaded_at": r.uploaded_at.isoformat() if r.uploaded_at else None,
        "trade_date": r.trade_date.isoformat() if r.trade_date else None,
        "primary_service": r.primary_service,
        "primary_service_korean": r.primary_service_korean,
        "total_lines": r.total_lines, "parsed_lines": r.parsed_lines,
        "parse_rate": r.parse_rate,
        "unique_tables": r.unique_tables, "error_count": r.error_count,
        "status": r.status,
    } for r in rows]
    
    return {"total": total, "page": page, "page_size": page_size, "items": items}


# ============================================================
# 권한 헬퍼 - 조회는 모든 인증 사용자 OK, 삭제만 본인+ADMIN
# ============================================================
def _check_file_access(file_id: int, user: User, db: Session, write: bool = False) -> DebugLogFile:
    f = db.query(DebugLogFile).filter(DebugLogFile.id == file_id).first()
    if not f:
        raise HTTPException(status_code=404, detail="not found")
    # 쓰기(삭제 등)는 본인 또는 ADMIN만, 조회는 누구나
    if write and user.role != "ADMIN" and f.uploaded_by != user.user_id:
        raise HTTPException(status_code=403, detail="본인이 업로드한 파일만 삭제 가능")
    return f


# ============================================================
# 파일 상세
# ============================================================
@router.get("/{file_id}")
def get_file_detail(
    file_id: int,
    nocache: bool = Query(False, description="캐시 무시"),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    import time as _time
    _t0 = _time.time()
    f = _check_file_access(file_id, current_user, db)
    _t_access = (_time.time() - _t0) * 1000
    import json as _json
    
    # v3.20 - 헤더 응답 메모리 캐시 (60초 TTL)
    # 핵심: counts/guids는 파일이 바뀌지 않는 한 변하지 않음
    # 다만 같은 파일에 새 할당 등이 추가되면 갱신 필요 → 짧은 TTL
    cache_key = f"detail:{file_id}:{current_user.user_id}"
    if not nocache:
        cached = _detail_cache_get(cache_key)
        if cached is not None:
            print(f"[/debug-logs/{file_id}] HEADER CACHE HIT")
            return cached
    
    # v3.13 - 이 파일의 distinct GUID 목록 (거래 단위 식별자)
    # 이벤트/쿼리/파라미터 어디서든 첫 등장 line_no 작은 순서로
    from sqlalchemy import func as _sa_func
    _t1 = _time.time()
    guid_rows = db.query(
        DebugLogEvent.guid,
        _sa_func.min(DebugLogEvent.line_no).label("first_line"),
        _sa_func.count(DebugLogEvent.id).label("event_count"),
    ).filter(
        DebugLogEvent.file_id == file_id,
        DebugLogEvent.guid.isnot(None),
        DebugLogEvent.guid != "",
    ).group_by(DebugLogEvent.guid).order_by("first_line").all()
    _t_guids = (_time.time() - _t1) * 1000
    
    guids = [{
        "guid": g.guid,
        "first_line": g.first_line,
        "event_count": g.event_count,
    } for g in guid_rows]
    
    # v3.19 - 탭 카운트 (목록 클릭 시 헤더 표시용)
    # v3.20 - 진단 로그만 추가 (UNION 시도는 SQLAlchemy 호환성 이슈로 보류)
    _t2 = _time.time()
    counts = {
        "errors": db.query(_sa_func.count(DebugLogError.id)).filter(DebugLogError.file_id == file_id).scalar() or 0,
        "tables": db.query(_sa_func.count(DebugLogTable.id)).filter(DebugLogTable.file_id == file_id).scalar() or 0,
        "queries": db.query(_sa_func.count(DebugLogQuery.id)).filter(DebugLogQuery.file_id == file_id).scalar() or 0,
        "events": db.query(_sa_func.count(DebugLogEvent.id)).filter(DebugLogEvent.file_id == file_id).scalar() or 0,
        "parameters": db.query(_sa_func.count(DebugLogParameter.id)).filter(DebugLogParameter.file_id == file_id).scalar() or 0,
        "assignments": db.query(_sa_func.count(DebugLogAssignment.id)).filter(DebugLogAssignment.file_id == file_id).scalar() or 0,
    }
    _t_counts = (_time.time() - _t2) * 1000
    
    _t_total = (_time.time() - _t0) * 1000
    print(f"[/debug-logs/{file_id}] access={_t_access:.0f}ms guids={_t_guids:.0f}ms({len(guids)}) counts={_t_counts:.0f}ms total={_t_total:.0f}ms")
    
    response = {
        "id": f.id, "filename": f.filename, "description": f.description,
        "file_size": f.file_size,
        "file_hash": f.file_hash,
        "uploaded_by": f.uploaded_by,
        "uploaded_at": f.uploaded_at.isoformat() if f.uploaded_at else None,
        "total_lines": f.total_lines, "parsed_lines": f.parsed_lines, "parse_rate": f.parse_rate,
        "unique_guids": f.unique_guids, "unique_services": f.unique_services,
        "unique_tables": f.unique_tables, "error_count": f.error_count,
        "trade_date": f.trade_date.isoformat() if f.trade_date else None,
        "primary_service": f.primary_service,
        "primary_service_korean": f.primary_service_korean,
        "status": f.status,
        "parse_errors": f.parse_errors,
        # v3.13 - 거래 GUID 목록
        "guids": guids,
        # v3.19 - 탭 카운트 (lazy load 시 헤더에서 사용)
        "counts": counts,
        # v3.18 - 백그라운드 분석 상태
        "analysis_status": f.analysis_status,
        "analysis_error": f.analysis_error,
        "cache_version": f.cache_version,
        "cache_built_at": f.cache_built_at.isoformat() if f.cache_built_at else None,
        "phase_caches_ready": {
            "phase1": bool(f.phase1_cache and f.cache_version == _CACHE_VERSION),
            "phase2": bool(f.phase2_cache and f.cache_version == _CACHE_VERSION),
            "phase3": bool(f.phase3_cache and f.cache_version == _CACHE_VERSION),
        },
        # 진단 정보 (v0.81)
        "diagnostics": {
            "line_format_dist": _json.loads(f.line_format_dist) if f.line_format_dist else {},
            "guid_systems": _json.loads(f.guid_systems) if f.guid_systems else {},
            "encoding_info": f.encoding_info,
            "line_ending": f.line_ending,
            "has_bom": f.has_bom == "Y",
            "skipped_empty": f.skipped_empty or 0,
            "skipped_short": f.skipped_short or 0,
            "unparsed_lines": f.unparsed_lines or 0,
            "unparsed_samples": _json.loads(f.unparsed_samples) if f.unparsed_samples else [],
        },
    }
    
    # v3.20 - 응답 캐시 (60초)
    _detail_cache_set(cache_key, response)
    return response


# v3.18 - 분석 캐시 재빌드 (관리자 수동 또는 알고리즘 변경 후)
@router.post("/{file_id}/rebuild-cache")
def rebuild_cache(
    file_id: int,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """이 파일의 Phase 분석 캐시를 무효화 + 백그라운드 재빌드."""
    f = _check_file_access(file_id, current_user, db)
    f.phase1_cache = None
    f.phase2_cache = None
    f.phase3_cache = None
    f.cache_version = None
    f.cache_built_at = None
    f.analysis_status = "pending"
    f.analysis_error = None
    db.commit()
    # v3.20 - 헤더 캐시도 무효화
    _detail_cache_invalidate(file_id)
    background_tasks.add_task(_build_phase_caches, file_id, current_user.user_id)
    return {"status": "queued", "message": "재분석 시작됨 - analysis_status로 확인하세요"}


# ============================================================
# 에러 목록
# ============================================================
@router.get("/{file_id}/errors")
def get_errors(
    file_id: int,
    severity: Optional[str] = None,
    error_type: Optional[str] = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    f = _check_file_access(file_id, current_user, db)
    query = db.query(DebugLogError).filter(DebugLogError.file_id == file_id)
    if severity:
        query = query.filter(DebugLogError.severity == severity)
    if error_type:
        query = query.filter(DebugLogError.error_type == error_type)
    
    rows = query.order_by(DebugLogError.line_no).all()
    
    # v0.92 - 메타 룩업 (공통 함수, fallback 포함)
    table_names = set(e.related_table for e in rows if e.related_table)
    meta_map = _build_meta_map(db, table_names)
    
    return [{
        "id": e.id,
        "error_type": e.error_type, "error_code": e.error_code,
        "error_message": e.error_message,
        "line_no": e.line_no, "timestamp": e.timestamp,
        "java_file": e.java_file, "java_method": e.java_method, "java_line": e.java_line,
        "related_table": e.related_table, "related_column": e.related_column,
        "guid": e.guid, "service_id": e.service_id,
        "service_korean": f.primary_service_korean if e.service_id == f.primary_service else None,
        "severity": e.severity, "category": e.category,
        "category_ko": _category_korean(e.category),
        "rule_diagnosis": e.rule_diagnosis,
        "rule_suggestion": e.rule_suggestion,
        "meta": meta_map.get(e.related_table.upper()) if e.related_table else None,
    } for e in rows]


def _category_korean(category: str) -> str:
    """ORA 카테고리 영문 → 한글."""
    mapping = {
        "UNIQUE_VIOLATION": "유니크 제약 위반",
        "DEADLOCK": "데드락",
        "TABLE_NOT_FOUND": "테이블/뷰 없음",
        "INVALID_COLUMN": "유효하지 않은 컬럼",
        "NOT_NULL_VIOLATION": "NULL 입력 위반",
        "NO_DATA_FOUND": "조회 결과 없음",
        "TOO_MANY_ROWS": "다수행 SELECT INTO",
        "VALUE_TOO_LARGE": "정밀도 초과",
        "VALUE_TOO_LARGE_FOR_COLUMN": "컬럼 길이 초과",
        "DATE_FORMAT": "날짜 포맷 불일치",
        "FK_PARENT_MISSING": "FK 부모행 없음",
        "FK_CHILD_EXISTS": "FK 자식행 존재",
        "INVALID_LOGIN": "잘못된 로그인",
        "RESOURCE_BUSY": "리소스 점유 중",
        "SERIALIZATION": "직렬화 충돌",
        "JAVA_EXCEPTION": "Java 예외",
        "UNKNOWN": "기타",
    }
    return mapping.get(category, category)


# v0.90 - Statement-Id 메서드 prefix 한글화 사전
# 운영 코딩 규칙 (DEVON / Frame 표준)
METHOD_PREFIX_KO = {
    # 조회 계열
    "inq": "조회", "inquire": "조회", "select": "조회", "sel": "조회",
    "get": "조회", "find": "조회", "search": "검색", "list": "목록조회",
    "retrieve": "조회", "load": "로딩", "fetch": "조회",
    "count": "건수조회", "exist": "존재확인", "check": "확인",
    # 등록 계열
    "reg": "등록", "ins": "등록", "insert": "등록", "create": "생성",
    "add": "추가", "save": "저장",
    # 수정 계열
    "upd": "수정", "update": "수정", "modify": "수정", "mod": "수정",
    "chg": "변경", "edit": "편집",
    # 삭제 계열
    "del": "삭제", "delete": "삭제", "rem": "제거", "remove": "삭제",
    # 기타
    "merge": "병합", "upsert": "병합저장",
    "exec": "실행", "run": "실행", "process": "처리",
    "send": "전송", "recv": "수신", "rcv": "수신",
    "send_": "전송", "publish": "발행",
    "validate": "검증", "verify": "확인",
    "calculate": "계산", "calc": "계산", "compute": "계산",
    "approve": "승인", "cancel": "취소", "confirm": "확인",
}


def _method_to_korean(method: str) -> str:
    """
    Statement-Id 메서드명에서 한글 설명 추출.
    예: inqOnlLoangItgApl → "조회"
        regOnlLoangItrtChgHist → "등록"
        retrieveCompositeTranCtrl → "조회"
    """
    if not method:
        return ""
    lower = method.lower()
    # 가장 긴 prefix 먼저
    for prefix in sorted(METHOD_PREFIX_KO.keys(), key=lambda x: -len(x)):
        if lower.startswith(prefix):
            return METHOD_PREFIX_KO[prefix]
    return ""


# v0.92 - Statement-Id 안의 테이블명 추출 정규식
# 예: com/lone/cmm/basInfo/bas/dtBasEbi/CRZT_DT_M/inqDtBasDts → CRZT_DT_M
# 패턴: UPPER 단어 (3자 이상) + 그 다음 / + 메서드명
STMT_TABLE_RE = re.compile(r'/([A-Z][A-Z0-9_]{2,})/[a-z][a-zA-Z0-9_]+$')


def _extract_table_from_statement_id(stmt_id: Optional[str]) -> Optional[str]:
    """Statement-Id 경로에서 테이블 물리명 추출."""
    if not stmt_id:
        return None
    m = STMT_TABLE_RE.search(stmt_id)
    return m.group(1) if m else None


def _build_meta_map(db: Session, table_names: set) -> dict:
    """
    테이블명 집합 → 메타 정보 일괄 룩업.
    
    매칭 우선순위:
      1. 정확 일치 (대소문자 무시)
      2. 접미사 _TB / _TBL / _T 제거 후 재시도 (디버그 로그는 _TB 붙고 메타는 안 붙는 경우 흔함)
    """
    if not table_names:
        return {}
    
    # 1차: 정확 일치
    # v3.21 - 컬럼 단위 메타: 같은 테이블이 컬럼만큼의 row → distinct 첫 row만 사용
    upper_names = set(n.upper() for n in table_names if n)
    metas = db.query(DataModelMeta).filter(
        func.upper(DataModelMeta.테이블물리명).in_(upper_names)
    ).all()
    
    meta_map = {}
    for m in metas:
        # 같은 테이블의 다른 컬럼 row가 또 있을 수 있으니 첫 등장만
        key = m.테이블물리명.upper()
        if key not in meta_map:
            meta_map[key] = m
    
    # 2차: 매칭 안 된 테이블에 대해 접미사 제거 후 재시도
    unmatched = upper_names - set(meta_map.keys())
    if unmatched:
        # 접미사 제거 후보 생성
        suffix_candidates = {}  # {stripped_name: original_name}
        for name in unmatched:
            for suffix in ("_TB", "_TBL", "_T", "_M", "_H", "_D", "_L", "_S"):
                if name.endswith(suffix):
                    stripped = name[: -len(suffix)]
                    if stripped:
                        suffix_candidates[stripped] = name
                    break
        
        if suffix_candidates:
            metas2 = db.query(DataModelMeta).filter(
                func.upper(DataModelMeta.테이블물리명).in_(set(suffix_candidates.keys()))
            ).all()
            for m in metas2:
                original = suffix_candidates.get(m.테이블물리명.upper())
                if original and original not in meta_map:
                    meta_map[original] = m
    
    # 3차: 여전히 매칭 안 된 테이블에 대해 LIKE 검색 (한 번에)
    # 운영 환경에서 prefix만 매칭되는 케이스 ('CRZT_DT_M' vs 'CRZT_DT' 등)
    # 너무 많이 호출되면 성능 저하라서 unmatched가 적을 때만
    unmatched = upper_names - set(meta_map.keys())
    if unmatched and len(unmatched) <= 50:
        for name in unmatched:
            # 끝에서 한 단계씩 잘라가며 검색 (CRZT_DT_M → CRZT_DT)
            parts = name.split("_")
            if len(parts) >= 2:
                shorter = "_".join(parts[:-1])
                m = db.query(DataModelMeta).filter(
                    func.upper(DataModelMeta.테이블물리명) == shorter
                ).first()
                if m:
                    meta_map[name] = m
    
    # dict 변환 (운영 환경에서 사용 가능한 형태)
    # v3.22 - 담당자/암호화여부/시스템ID 부활
    result = {}
    for name, m in meta_map.items():
        result[name] = {
            "logical_name": m.테이블논리명,
            "subject_area": m.주제영역,
            "subject_leaf": (m.주제영역 or "").split(">")[-1].strip() or None,
            "owner_id": m.담당자ID,
            "owner_name": m.담당자,
            "is_pii": m.개인정보여부 in ("Y", "예"),
            "is_encrypted": m.암호화여부 in ("Y", "예"),
            "is_separated": m.분리보관대상여부 in ("Y", "예"),
            "system_id": m.시스템ID,
            "model_name": m.모델명,
            "matched_to": m.테이블물리명,
        }
    return result


# ============================================================
# 테이블 사용 내역
# ============================================================
@router.get("/{file_id}/tables")
def get_tables(
    file_id: int,
    matched_only: bool = False,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _check_file_access(file_id, current_user, db)
    query = db.query(DebugLogTable).filter(DebugLogTable.file_id == file_id)
    if matched_only:
        query = query.filter(DebugLogTable.meta_matched == "Y")
    
    rows = query.order_by(DebugLogTable.occurrence_count.desc()).all()
    return [{
        "id": t.id,
        "table_name": t.table_name,
        "operation": t.operation,
        "occurrence_count": t.occurrence_count,
        "meta_matched": t.meta_matched == "Y",
        "meta_logical_name": t.meta_logical_name,
        "meta_subject_area": t.meta_subject_area,
        "meta_owner_id": t.meta_owner_id,
        "meta_is_pii": t.meta_is_pii == "예",
        "meta_is_encrypted": t.meta_is_encrypted == "예",
    } for t in rows]


# ============================================================
# 자동 할당 결과
# ============================================================
@router.get("/{file_id}/assignments")
def get_assignments(
    file_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _check_file_access(file_id, current_user, db)
    rows = db.query(DebugLogAssignment).filter(
        DebugLogAssignment.file_id == file_id
    ).order_by(DebugLogAssignment.error_count.desc()).all()
    
    return [{
        "id": a.id,
        "developer_id": a.developer_id, "developer_name": a.developer_name,
        "service_id": a.service_id,
        "subject_area": a.subject_area,
        "reason": a.reason,
        "affected_tables": a.affected_tables,
        "error_count": a.error_count,
        "trade_date": a.trade_date.isoformat() if a.trade_date else None,
        "assigned_at": a.assigned_at.isoformat() if a.assigned_at else None,
        "status": a.status,
        "note": a.note,
        "resolved_at": a.resolved_at.isoformat() if a.resolved_at else None,
        "resolved_by": a.resolved_by,
    } for a in rows]


# ============================================================
# 할당 상태 업데이트 (개발자가 처리 시)
# ============================================================
@router.patch("/assignments/{assignment_id}")
def update_assignment(
    assignment_id: int,
    status: str = Form(...),
    note: str = Form(""),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    a = db.query(DebugLogAssignment).filter(DebugLogAssignment.id == assignment_id).first()
    if not a:
        raise HTTPException(status_code=404, detail="not found")
    
    if status not in ("ASSIGNED", "IN_PROGRESS", "RESOLVED", "DEFERRED"):
        raise HTTPException(status_code=400, detail="invalid status")
    
    a.status = status
    a.note = note or None
    if status == "RESOLVED":
        a.resolved_at = datetime.utcnow()
        a.resolved_by = current_user.user_id
    db.commit()
    # v3.20 - 헤더 캐시 무효화 (할당 카운트가 영향받지 않지만 status가 헤더에 표시될 수 있음)
    if a.file_id:
        _detail_cache_invalidate(a.file_id)
    return {"ok": True}


# ============================================================
# 삭제
# ============================================================
@router.delete("/{file_id}")
def delete_file(
    file_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    f = _check_file_access(file_id, current_user, db, write=True)
    if f.file_path and os.path.exists(f.file_path):
        try: os.unlink(f.file_path)
        except: pass
    db.delete(f)
    db.commit()
    return {"ok": True}


# v3.25.6 - 일괄 삭제 (다중 선택 + 선택 삭제)
# 본부장님 환경 100MB+ 압축 파일 N개 정리 시 1건씩 직렬 호출은 너무 느림.
# 한 번의 API 호출 + 트랜잭션으로 묶어 처리.
class BatchDeleteRequest(BaseModel):
    file_ids: List[int]


@router.post("/batch-delete")
def batch_delete_files(
    body: BatchDeleteRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """파일 여러 개 일괄 삭제.
    
    - 권한 없는 파일은 skip (skipped_count로 반환)
    - 디스크 파일 + DB row + cascade(errors/queries/etc) 모두 삭제
    - 트랜잭션 1번 (rollback 시 전체 원복)
    """
    if not body.file_ids:
        return {"ok": True, "deleted_count": 0, "skipped_count": 0,
                "deleted_ids": [], "skipped_ids": []}
    
    deleted_ids: List[int] = []
    skipped_ids: List[int] = []
    
    # 권한 + 존재 검사 (한 번에)
    files = db.query(DebugLogFile).filter(
        DebugLogFile.id.in_(body.file_ids)
    ).all()
    files_by_id = {f.id: f for f in files}
    
    is_admin = (current_user.role or "").upper() == "ADMIN"
    
    for fid in body.file_ids:
        f = files_by_id.get(fid)
        if not f:
            skipped_ids.append(fid)  # 존재 안 함
            continue
        # 권한 체크: 본인 또는 admin
        if not is_admin and f.uploaded_by != current_user.user_id:
            skipped_ids.append(fid)
            continue
        # 디스크 파일 삭제 시도 (실패해도 DB는 삭제)
        if f.file_path and os.path.exists(f.file_path):
            try:
                os.unlink(f.file_path)
            except Exception as e:
                print(f"[batch-delete] 디스크 파일 삭제 실패 {f.file_path}: {e}")
        db.delete(f)  # cascade 로 errors/queries/etc 자동 삭제
        deleted_ids.append(fid)
    
    db.commit()
    
    print(f"[batch-delete] user={current_user.user_id} "
          f"deleted={len(deleted_ids)}, skipped={len(skipped_ids)}")
    
    return {
        "ok": True,
        "deleted_count": len(deleted_ids),
        "skipped_count": len(skipped_ids),
        "deleted_ids": deleted_ids,
        "skipped_ids": skipped_ids,
    }


# ============================================================
# v0.84 - 쿼리 목록 (실행 순서대로)
# ============================================================
@router.get("/{file_id}/queries")
def get_queries(
    file_id: int,
    operation: Optional[str] = None,
    table: Optional[str] = None,
    slow_only: bool = Query(False, description="Laptime > 100ms만"),
    limit: int = Query(2000, ge=1, le=50000, description="응답 row 상한 (성능)"),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _check_file_access(file_id, current_user, db)
    query = db.query(DebugLogQuery).filter(DebugLogQuery.file_id == file_id)
    if operation:
        query = query.filter(DebugLogQuery.operation == operation)
    if table:
        query = query.filter(DebugLogQuery.primary_table == table.upper())
    if slow_only:
        query = query.filter(DebugLogQuery.laptime_ms > 100)
    rows = query.order_by(DebugLogQuery.seq).limit(limit).all()
    
    # v0.92 - 메타 룩업 (공통 함수, fallback 포함)
    # primary_table + Statement-Id 안의 테이블명 모두 일괄 조회
    primary_tables = set(r.primary_table for r in rows if r.primary_table)
    stmt_tables = set(_extract_table_from_statement_id(r.statement_id) for r in rows)
    stmt_tables.discard(None)
    table_owners = _build_meta_map(db, primary_tables | stmt_tables)
    # 'owner' 필드도 추가 (구버전 호환)
    for k, v in table_owners.items():
        v["owner"] = v.get("owner_name")
    
    def _stmt_parts(sid):
        if not sid: return None, None, None
        method = sid.split("/")[-1]
        return method, _method_to_korean(method), sid
    
    def _resolve_meta(q):
        """primary_table 우선, 없으면 Statement-Id 안의 테이블."""
        if q.primary_table and q.primary_table.upper() in table_owners:
            return table_owners[q.primary_table.upper()]
        stmt_tbl = _extract_table_from_statement_id(q.statement_id)
        if stmt_tbl and stmt_tbl.upper() in table_owners:
            return table_owners[stmt_tbl.upper()]
        return None
    
    return [{
        "id": q.id, "seq": q.seq,
        "statement_id": q.statement_id,
        "statement_method": _stmt_parts(q.statement_id)[0],
        "statement_action_ko": _stmt_parts(q.statement_id)[1],
        "statement_table": _extract_table_from_statement_id(q.statement_id),
        "no_id_key": q.no_id_key,
        "operation": q.operation,
        "pstmt_type": q.pstmt_type,
        "sql_text": q.sql_text,
        "sql_preview": q.sql_preview,
        "primary_table": q.primary_table,
        "laptime_ms": q.laptime_ms,
        "timestamp": q.timestamp,
        "line_no": q.line_no,
        "result_status": q.result_status,
        "error_code": q.error_code,
        "meta": _resolve_meta(q),
    } for q in rows]


# ============================================================
# v0.84 - 이벤트 흐름
# ============================================================
@router.get("/{file_id}/events")
def get_events(
    file_id: int,
    category: Optional[str] = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _check_file_access(file_id, current_user, db)
    query = db.query(DebugLogEvent).filter(DebugLogEvent.file_id == file_id)
    if category:
        query = query.filter(DebugLogEvent.event_category == category)
    rows = query.order_by(DebugLogEvent.seq).all()
    
    # detail에 Statement-Id가 있으면 메서드 한글 추출
    def _detail_ko(detail: Optional[str]) -> Optional[str]:
        if not detail: return None
        m = re.search(r'Statement-Id\s*:\s*([\w\-./]+)', detail)
        if m:
            method = m.group(1).split("/")[-1]
            ko = _method_to_korean(method)
            return ko if ko else None
        return None
    
    return [{
        "id": e.id, "seq": e.seq,
        "line_no": e.line_no, "timestamp": e.timestamp,
        "event_category": e.event_category,
        "event_type": e.event_type,
        "detail": e.detail,
        "detail_ko": _detail_ko(e.detail),
    } for e in rows]


# ============================================================
# v0.84 - 거래 파라미터
# ============================================================
@router.get("/{file_id}/parameters")
def get_parameters(
    file_id: int,
    section: Optional[str] = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    import time as _time
    _t0 = _time.time()
    _check_file_access(file_id, current_user, db)
    query = db.query(DebugLogParameter).filter(DebugLogParameter.file_id == file_id)
    if section:
        query = query.filter(DebugLogParameter.section == section)
    rows = query.order_by(DebugLogParameter.id).all()
    
    # v0.99 - 사전 룩업 일괄 (DEVON Tobe용어/Tobe코드 흡수)
    from models import DebugDictionary as _Dict
    
    # 변수명 정규화 (도메인 사전 적용 + _v숫자/_n숫자 접미사 제거)
    def _normalize(name: str) -> str:
        # rsp_cd_v10 → rsp_cd
        n = re.sub(r'_[vn]\d+$', '', name.lower())
        return n
    
    # snake/camel 변환
    def _snake_to_camel(s: str) -> str:
        s = re.sub(r'_[vn]\d+$', '', s)
        parts = s.split("_")
        if len(parts) <= 1: return s
        return parts[0] + "".join(p.capitalize() for p in parts[1:])
    
    def _camel_to_snake(s: str) -> str:
        return re.sub(r'(?<!^)(?=[A-Z])', '_', s).lower()
    
    # v3.3 - 사전 메모리 캐시 사용 (DB 쿼리 안 함)
    term_dict, code_dict, _ = _dict_cache.get(db)
    
    # v3.12 - 메모이즈 (같은 변수가 수백 번 반복돼도 1번만 lookup)
    _name_memo: dict = {}
    def _name_kr(name: str) -> Optional[str]:
        if name is None: return None
        if name in _name_memo: return _name_memo[name]
        ln = (name or "").lower()
        norm = _normalize(name)
        candidates = [ln, norm, _snake_to_camel(norm).lower(), _camel_to_snake(norm)]
        seen = set()
        result = None
        for cand in candidates:
            if not cand or cand in seen: continue
            seen.add(cand)
            for cat in ("TERM", "WORD"):
                if (cat, cand) in term_dict:
                    result = term_dict[(cat, cand)]
                    break
            if result: break
        _name_memo[name] = result
        return result
    
    _value_memo: dict = {}
    def _value_kr(name: str, value: Optional[str]) -> Optional[str]:
        if not value: return None
        key = (name, value)
        if key in _value_memo: return _value_memo[key]
        v = value.strip()
        norm = _normalize(name)
        result = None
        for cand in [norm, _snake_to_camel(norm).lower(), _camel_to_snake(norm)]:
            r = code_dict.get((cand, v))
            if r:
                result = r
                break
        _value_memo[key] = result
        return result
    
    # 섹션별로 그룹화
    by_section = defaultdict(list)
    for p in rows:
        by_section[p.section].append({
            "name": p.name, "value": p.value,
            "name_kr": _name_kr(p.name),  # v0.99 - 변수 한글명
            "value_kr": _value_kr(p.name, p.value),  # v0.99 - 코드값 한글
            "line_no": p.line_no, "timestamp": p.timestamp,
        })
    
    _t = (_time.time() - _t0) * 1000
    print(f"[/parameters] file={file_id} rows={len(rows)} memo={len(_name_memo)} | {_t:.0f}ms")
    return [{"section": s, "items": items} for s, items in by_section.items()]


# ============================================================
# v0.84 - 거래 흐름 통합 뷰 (시간순 + 이벤트/쿼리 병합)
# ============================================================
@router.get("/{file_id}/timeline")
def get_timeline(
    file_id: int,
    nocache: bool = Query(False, description="캐시 무시"),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """이벤트 + 쿼리 + 에러를 seq 순서로 병합 + 메타 한글화."""
    file_obj = _check_file_access(file_id, current_user, db)
    
    # v3.18 - 캐시 hit
    if not nocache and file_obj.phase2_cache and file_obj.cache_version == _CACHE_VERSION:
        try:
            import json as _json
            print(f"[/timeline] file={file_id} CACHE HIT")
            return _json.loads(file_obj.phase2_cache)
        except Exception as e:
            print(f"[/timeline] cache load 실패: {e}")
    
    events = db.query(DebugLogEvent).filter(DebugLogEvent.file_id == file_id).all()
    queries = db.query(DebugLogQuery).filter(DebugLogQuery.file_id == file_id).all()
    errors = db.query(DebugLogError).filter(DebugLogError.file_id == file_id).all()
    
    # v0.92 - 메타 일괄 룩업 (공통 함수, Statement-Id 안 테이블 포함)
    table_names = set()
    for q in queries:
        if q.primary_table: table_names.add(q.primary_table)
        stmt_tbl = _extract_table_from_statement_id(q.statement_id)
        if stmt_tbl: table_names.add(stmt_tbl)
    for er in errors:
        if er.related_table: table_names.add(er.related_table)
    # 이벤트 detail에 Statement-Id가 있을 수 있으니 추출
    for e in events:
        if e.detail and "Statement-Id" in e.detail:
            m = re.search(r'Statement-Id\s*:\s*([\w\-./]+)', e.detail)
            if m:
                stmt_tbl = _extract_table_from_statement_id(m.group(1))
                if stmt_tbl: table_names.add(stmt_tbl)
    
    meta_map = _build_meta_map(db, table_names)
    
    def _resolve_event_meta(detail):
        """이벤트 detail의 Statement-Id에서 테이블 추출 후 메타 룩업."""
        if not detail or "Statement-Id" not in detail:
            return None
        m = re.search(r'Statement-Id\s*:\s*([\w\-./]+)', detail)
        if not m:
            return None
        stmt_tbl = _extract_table_from_statement_id(m.group(1))
        return meta_map.get(stmt_tbl.upper()) if stmt_tbl else None
    
    def _resolve_query_meta(q):
        if q.primary_table and q.primary_table.upper() in meta_map:
            return meta_map[q.primary_table.upper()]
        stmt_tbl = _extract_table_from_statement_id(q.statement_id)
        if stmt_tbl and stmt_tbl.upper() in meta_map:
            return meta_map[stmt_tbl.upper()]
        return None
    
    items = []
    for e in events:
        items.append({
            "kind": "event",
            "seq": e.seq, "timestamp": e.timestamp, "line_no": e.line_no,
            "category": e.event_category, "type": e.event_type,
            "detail": e.detail,
            # v0.92 - 이벤트 detail의 Statement-Id에서 추출한 테이블 메타
            "event_meta": _resolve_event_meta(e.detail),
        })
    for q in queries:
        method = q.statement_id.split("/")[-1] if q.statement_id else None
        items.append({
            "kind": "query",
            "seq": q.seq, "timestamp": q.timestamp, "line_no": q.line_no,
            "operation": q.operation, "table": q.primary_table,
            "statement_id": q.statement_id,
            "statement_method": method,
            "statement_action_ko": _method_to_korean(method) if method else None,
            "statement_table": _extract_table_from_statement_id(q.statement_id),
            "laptime_ms": q.laptime_ms,
            "sql_preview": q.sql_preview,
            "query_id": q.id,
            "meta": _resolve_query_meta(q),
        })
    for er in errors:
        meta = meta_map.get(er.related_table.upper()) if er.related_table else None
        items.append({
            "kind": "error",
            "seq": 0, "timestamp": er.timestamp, "line_no": er.line_no,
            "error_code": er.error_code,
            "category": er.category,
            "message": er.error_message[:200] if er.error_message else None,
            "table": er.related_table,
            "column": er.related_column,
            "error_id": er.id,
            "meta": meta,  # v0.86
        })
    
    items.sort(key=lambda x: (x["line_no"] or 0, x["seq"]))
    
    # v3.18 - 캐시 저장
    try:
        import json as _json
        from datetime import datetime as _dt
        file_obj.phase2_cache = _json.dumps(items, ensure_ascii=False, default=str)
        file_obj.cache_version = _CACHE_VERSION
        file_obj.cache_built_at = _dt.now()
        db.commit()
        print(f"[/timeline] file={file_id} CACHED")
    except Exception as e:
        db.rollback()
        print(f"[/timeline] cache 저장 실패: {e}")
    
    return items


# ============================================================
# v3.17 - 마커 검색 (개발자가 #### @@@@ 등 자기 표시로 로그 찍어둔 경우)
# 컴포넌트(op)별로 매칭 라인 카운트 + 매칭 텍스트 반환
# ============================================================
# marker-search - raw file grep (v3.24.5c)
# DB LIKE 4-table search FAILED for debug markers (####, @@@@)
# because parser doesn't store raw lines. Switched to file grep.
# ============================================================
# marker-search - disk cache for raw file grep (v3.24.5d)
# 8GB RAM safe: cache extracted text to disk, stream-grep instead of memory
# ============================================================
@router.get("/{file_id}/marker-search")
def search_markers(
    file_id: int,
    q: str = Query(..., description="검색어 (####, @@@@ 등 디버그 마커)"),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    원본 로그 파일에서 마커 즉석 검색 (디스크 캐시).
    
    v3.24.5d - RAM 절약 + 빠른 재검색:
      - 첫 검색: 압축 해제 + 디코드 → 캐시 파일로 저장
      - 두 번째부터: 캐시 파일에서 한 줄씩 스트림 grep
      - 메모리에 240MB 텍스트 안 올림 (8GB RAM 환경 안전)
    
    응답 구조: v3.24.5c와 동일
    """
    file_obj = _check_file_access(file_id, current_user, db)
    
    import time as _time
    import os as _os
    _t0 = _time.time()
    
    # 입력 검증
    q_str = (q or "").strip()
    if len(q_str) < 2:
        return {"query": q_str, "total_matches": 0, "groups": []}
    
    # 파일 경로 확인
    file_path = file_obj.file_path
    if not file_path or not _os.path.exists(file_path):
        print(f"[/marker-search] file={file_id} q='{q_str}' FAILED: 원본 파일 없음 path={file_path}")
        return {
            "query": q_str,
            "total_matches": 0,
            "groups": [],
            "error": "원본 로그 파일이 서버에 없습니다. 재업로드가 필요할 수 있습니다.",
        }
    
    # ============================================================
    # 1) 캐시 파일 보장 (없거나 오래되면 빌드)
    # ============================================================
    MAX_MATCHES = 1000
    MAX_SNIPPET = 200
    
    # 캐시 디렉토리 - file_path 기준 상대경로
    # file_path 예: D:\project\itops\backend\data\debug_logs\xxx.log.zip
    # cache_dir:    D:\project\itops\backend\data\marker_cache
    file_dir = _os.path.dirname(file_path)
    cache_dir = _os.path.join(_os.path.dirname(file_dir), "marker_cache")
    cache_path = _os.path.join(cache_dir, f"{file_id}.txt")
    
    cache_built = False
    cache_build_ms = 0
    
    try:
        # 캐시 유효성 검사
        cache_valid = False
        if _os.path.exists(cache_path):
            try:
                src_mtime = _os.path.getmtime(file_path)
                cache_mtime = _os.path.getmtime(cache_path)
                if cache_mtime >= src_mtime:
                    cache_valid = True
            except Exception:
                cache_valid = False
        
        # 캐시 빌드 (cache miss 또는 stale)
        if not cache_valid:
            _t_build = _time.time()
            _os.makedirs(cache_dir, exist_ok=True)
            
            # 압축 형식 감지 (파서와 동일)
            fname_lower = file_path.lower()
            is_gz = fname_lower.endswith(".gz")
            is_zip = fname_lower.endswith(".zip")
            
            if not (is_gz or is_zip):
                try:
                    with open(file_path, 'rb') as _f:
                        magic = _f.read(4)
                    if magic[:2] == b'\x1f\x8b':
                        is_gz = True
                    elif magic[:4] == b'PK\x03\x04':
                        is_zip = True
                except Exception:
                    pass
            
            # 압축 해제 → 메모리에 raw bytes
            if is_gz:
                import gzip as _gzip
                with _gzip.open(file_path, 'rb') as f:
                    raw = f.read()
            elif is_zip:
                import zipfile as _zip
                with _zip.ZipFile(file_path, 'r') as zf:
                    infos = [i for i in zf.infolist() if not i.is_dir()]
                    if not infos:
                        raise ValueError("ZIP 파일이 비어있습니다")
                    log_files = [i for i in infos if i.filename.lower().endswith('.log')]
                    txt_files = [i for i in infos if i.filename.lower().endswith('.txt')]
                    if log_files:
                        target_info = max(log_files, key=lambda i: i.file_size)
                    elif txt_files:
                        target_info = max(txt_files, key=lambda i: i.file_size)
                    else:
                        target_info = max(infos, key=lambda i: i.file_size)
                    with zf.open(target_info.filename) as f:
                        raw = f.read()
            else:
                with open(file_path, 'rb') as f:
                    raw = f.read()
            
            # BOM 제거 + 인코딩 자동 감지
            if raw.startswith(b'\xef\xbb\xbf'):
                raw = raw[3:]
            
            text = None
            for enc in ("utf-8", "cp949", "euc-kr"):
                try:
                    text = raw.decode(enc)
                    break
                except UnicodeDecodeError:
                    continue
            if text is None:
                text = raw.decode("utf-8", errors="replace")
            
            # 줄바꿈 정규화 (LF만 사용)
            text = text.replace('\r\n', '\n').replace('\r', '\n')
            
            # 디스크에 캐시 저장 (UTF-8, LF, BOM 없음)
            cache_path_tmp = cache_path + ".tmp"
            with open(cache_path_tmp, 'w', encoding='utf-8', newline='\n') as f:
                f.write(text)
            # atomic rename (있으면 덮어씀)
            if _os.path.exists(cache_path):
                _os.remove(cache_path)
            _os.rename(cache_path_tmp, cache_path)
            
            del raw, text  # 메모리 즉시 해제
            cache_built = True
            cache_build_ms = (_time.time() - _t_build) * 1000
    except Exception as e:
        _t_total = (_time.time() - _t0) * 1000
        print(f"[/marker-search] file={file_id} q='{q_str}' CACHE_BUILD_FAILED: {type(e).__name__}: {e} | {_t_total:.0f}ms")
        return {
            "query": q_str,
            "total_matches": 0,
            "groups": [],
            "error": f"캐시 빌드 실패: {type(e).__name__}",
        }
    
    # ============================================================
    # 2) 캐시 파일 스트림 grep (메모리 안 올림)
    # ============================================================
    _t_grep_start = _time.time()
    matches: list = []
    total_lines = 0
    
    try:
        with open(cache_path, 'r', encoding='utf-8') as f:
            for line_no, line in enumerate(f, start=1):
                total_lines += 1
                if q_str in line:
                    snippet = line.rstrip('\n').strip()[:MAX_SNIPPET]
                    matches.append((line_no, snippet))
                    if len(matches) >= MAX_MATCHES:
                        break
    except Exception as e:
        _t_total = (_time.time() - _t0) * 1000
        print(f"[/marker-search] file={file_id} q='{q_str}' GREP_FAILED: {type(e).__name__}: {e} | {_t_total:.0f}ms")
        return {
            "query": q_str,
            "total_matches": 0,
            "groups": [],
            "error": f"캐시 grep 실패: {type(e).__name__}",
        }
    
    _t_grep = (_time.time() - _t_grep_start) * 1000
    
    # ============================================================
    # 3) 매칭 0건이면 즉시 반환
    # ============================================================
    if not matches:
        _t_total = (_time.time() - _t0) * 1000
        cache_str = f" cache_built={cache_build_ms:.0f}ms" if cache_built else " cache=hit"
        print(f"[/marker-search] file={file_id} q='{q_str}' lines={total_lines} matches=0{cache_str} | grep={_t_grep:.0f}ms total={_t_total:.0f}ms")
        return {"query": q_str, "total_matches": 0, "groups": []}
    
    # ============================================================
    # 4) sweep-line으로 line_no → owner op 매핑 (기존 알고리즘)
    # ============================================================
    ops = db.query(DebugLogOperation).filter(
        DebugLogOperation.file_id == file_id,
        DebugLogOperation.start_line.isnot(None),
        DebugLogOperation.end_line.isnot(None),
    ).order_by(DebugLogOperation.seq).all()
    
    owner_matches: dict = {}
    orphan_matches: list = []
    
    if ops:
        ops_by_start = sorted(ops, key=lambda x: x.start_line)
        ops_by_end = sorted(ops, key=lambda x: x.end_line)
        
        active_ops: dict = {}
        start_idx = 0
        end_idx = 0
        n_ops = len(ops_by_start)
        
        for line_no, snippet in matches:
            while start_idx < n_ops and ops_by_start[start_idx].start_line <= line_no:
                o = ops_by_start[start_idx]
                active_ops[o.seq] = o
                start_idx += 1
            while end_idx < n_ops and ops_by_end[end_idx].end_line < line_no:
                o = ops_by_end[end_idx]
                active_ops.pop(o.seq, None)
                end_idx += 1
            
            if not active_ops:
                orphan_matches.append((line_no, snippet))
                continue
            
            owner = max(active_ops.values(), key=lambda x: (x.depth or 0))
            owner_matches.setdefault(owner.seq, []).append((line_no, snippet))
    else:
        orphan_matches = list(matches)
    
    # ============================================================
    # 5) 응답 조립
    # ============================================================
    op_by_seq = {o.seq: o for o in ops}
    groups = []
    
    sorted_seqs = sorted(owner_matches.keys(), key=lambda s: -len(owner_matches[s]))
    for seq in sorted_seqs:
        op = op_by_seq.get(seq)
        if not op:
            continue
        op_matches = owner_matches[seq]
        groups.append({
            "seq": op.seq,
            "operation_name": op.operation_name,
            "java_class": op.java_class,
            "domain": op.domain,
            "depth": op.depth,
            "match_count": len(op_matches),
            "matches": [
                {"line_no": ln, "snippet": sn, "kind": "raw"}
                for ln, sn in op_matches[:30]
            ],
        })
    
    if orphan_matches:
        groups.append({
            "seq": -1,
            "operation_name": "(파일 직접 매칭 - op 외)",
            "java_class": None,
            "domain": None,
            "depth": 0,
            "match_count": len(orphan_matches),
            "matches": [
                {"line_no": ln, "snippet": sn, "kind": "raw"}
                for ln, sn in orphan_matches[:30]
            ],
        })
    
    _t_total = (_time.time() - _t0) * 1000
    cache_str = f" cache_built={cache_build_ms:.0f}ms" if cache_built else " cache=hit"
    print(f"[/marker-search] file={file_id} q='{q_str}' lines={total_lines} matches={len(matches)} "
          f"groups={len(groups)} owner={len(owner_matches)} orphans={len(orphan_matches)}{cache_str} | "
          f"grep={_t_grep:.0f}ms total={_t_total:.0f}ms")
    
    return {
        "query": q_str,
        "total_matches": len(matches),
        "groups": groups,
    }


@router.get("/{file_id}/operations")
# 종료 마커: @router.get("/{file_id}/mindmap")
# -----------------------------------------------------------

@router.get("/{file_id}/operations")
def get_operations(
    file_id: int,
    nocache: bool = Query(False, description="캐시 무시하고 재계산"),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """비즈니스 오퍼레이션 트리 + 카운트만 반환 (lazy detail).
    
    v3.24.5 - 응답 슬림화:
      - params_in/params_out/json_values/multidata 본문 제거 → *_count만
      - related_queries의 sql_text 제거 → sql_preview만 (full은 detail 라우트)
      - 응답 크기 56MB → ~5MB 목표
      - op 1개의 무거운 데이터는 /operations/{seq}/detail 에서 lazy fetch
    
    v3.24.4 - MemoryError fix:
      - parameters 88만 건 yield_per 스트림
      - queries 7천 건 raw select
    """
    file_obj = _check_file_access(file_id, current_user, db)
    
    # 캐시 hit 시 즉시 반환
    if not nocache and file_obj.phase3_cache and file_obj.cache_version == _CACHE_VERSION:
        try:
            import json as _json
            print(f"[/operations] file={file_id} CACHE HIT (slim v3.24.5)")
            return _json.loads(file_obj.phase3_cache)
        except Exception as e:
            print(f"[/operations] cache load 실패, 재계산: {e}")
    
    import json as _json
    import time as _time
    from sqlalchemy import select
    _t0 = _time.time()
    
    def _mem_mb():
        try:
            import psutil, os as _os
            return psutil.Process(_os.getpid()).memory_info().rss / 1024 / 1024
        except Exception:
            return None
    
    _m_start = _mem_mb()
    
    # 1) ops 조회
    _t = _time.time()
    ops = db.query(DebugLogOperation).filter(
        DebugLogOperation.file_id == file_id
    ).order_by(DebugLogOperation.seq).all()
    _t_ops = (_time.time() - _t) * 1000
    
    # 2) queries 조회 (raw select - sql_text 제외! 슬림 응답에서는 안 씀)
    # detail 라우트에서 별도 fetch
    _t = _time.time()
    q_rows = db.execute(
        select(
            DebugLogQuery.id, DebugLogQuery.seq, DebugLogQuery.operation,
            DebugLogQuery.primary_table, DebugLogQuery.statement_id,
            DebugLogQuery.sql_preview,  # ← sql_text 빼고 sql_preview만
            DebugLogQuery.laptime_ms, DebugLogQuery.timestamp,
        ).where(DebugLogQuery.file_id == file_id)
    ).all()
    
    queries = [{
        "id": r.id, "seq": r.seq, "operation": r.operation,
        "primary_table": r.primary_table, "statement_id": r.statement_id,
        "sql_preview": r.sql_preview,
        "laptime_ms": r.laptime_ms, "timestamp": r.timestamp,
    } for r in q_rows]
    query_map = {q["seq"]: q for q in queries}
    _t_queries = (_time.time() - _t) * 1000
    
    # 3) 메타 룩업
    _t = _time.time()
    table_names = set()
    for q in queries:
        if q["primary_table"]: table_names.add(q["primary_table"])
        stmt_tbl = _extract_table_from_statement_id(q["statement_id"])
        if stmt_tbl: table_names.add(stmt_tbl)
    meta_map = _build_meta_map(db, table_names)
    _t_meta = (_time.time() - _t) * 1000
    
    # 4) related_queries 라이트 빌더 (sql_text 빼고 sql_preview만)
    def _query_brief_light(q):
        meta = None
        if q["primary_table"] and q["primary_table"].upper() in meta_map:
            meta = meta_map[q["primary_table"].upper()]
        else:
            stmt_tbl = _extract_table_from_statement_id(q["statement_id"])
            if stmt_tbl and stmt_tbl.upper() in meta_map:
                meta = meta_map[stmt_tbl.upper()]
        method = q["statement_id"].split("/")[-1] if q["statement_id"] else None
        return {
            "id": q["id"], "seq": q["seq"],
            "operation": q["operation"],
            "primary_table": q["primary_table"],
            "statement_id": q["statement_id"],
            "statement_method": method,
            "statement_action_ko": _method_to_korean(method) if method else None,
            "sql_preview": q["sql_preview"],
            # sql_text 빼버림 - detail에서만 제공
            "laptime_ms": q["laptime_ms"],
            "timestamp": q["timestamp"],
            "meta": meta,
        }
    
    # 5) sweep-line으로 카운트만 집계 (페이로드 본문 저장 안 함)
    ops_with_lines = [o for o in ops if o.start_line and o.end_line]
    ops_by_start = sorted(ops_with_lines, key=lambda x: x.start_line)
    ops_by_end = sorted(ops_with_lines, key=lambda x: x.end_line)
    
    # v3.24.5 - 페이로드 본문 X, 카운트만
    op_counts: dict = {o.seq: {
        "params_in_count": 0, "params_out_count": 0,
        "json_count": 0, "multidata_count": 0,
        # 중복 제거용 (응답엔 안 들어감)
        "_seen_in": set(), "_seen_out": set(),
    } for o in ops}
    
    n_ops = len(ops_by_start)
    active_ops: dict = {}
    start_idx = 0
    end_idx = 0
    
    _t_setup = (_time.time() - _t0) * 1000
    
    # parameters 스트림 (v3.24.4 yield_per 그대로)
    _t_loop_start = _time.time()
    
    param_stream = db.execute(
        select(
            DebugLogParameter.line_no,
            DebugLogParameter.section,
            DebugLogParameter.name,
            DebugLogParameter.value,
        )
        .where(DebugLogParameter.file_id == file_id)
        .where(DebugLogParameter.line_no.isnot(None))
        .order_by(DebugLogParameter.line_no)
        .execution_options(yield_per=5000)
    )
    
    param_count = 0
    # v3.26.0_hotfix_037 / v3.26.1_hotfix_038 - 트랜잭션 레벨 INPUT/OUTPUT.
    #   파서가 section=REQ_BIZ(입력)/RES_BIZ(출력)/JSON/MULTIDATA 로
    #   분류해 둠. 트랜잭션 전체의 입력·출력을 모아 transaction 에 싣는다.
    #   hotfix_038: 변수 한글명(name_kr/value_kr) + 출력 다건(multidata).
    txn_input_params: list = []
    txn_output_params: list = []
    txn_input_json: list = []
    txn_output_multidata: list = []   # v3.26.1_hotfix_038 - 출력 다건(표)
    _txn_in_seen: set = set()
    _txn_out_seen: set = set()
    # v3.26.1_hotfix_038 - 한글 매퍼 (모듈 헬퍼 재사용)
    _txn_term_dict, _txn_code_dict, _ = _dict_cache.get(db)
    _txn_name_kr, _txn_value_kr = make_kr_mappers(_txn_term_dict, _txn_code_dict)
    for row in param_stream:
        line_no, section, name, value = row
        param_count += 1
        line = line_no
        # v3.26.0_hotfix_037 / hotfix_038 - 트랜잭션 입출력 누적
        _su = (section or "").upper()
        if _su == "JSON":
            if value and len(txn_input_json) < 50:
                txn_input_json.append({"line_no": line_no, "json_text": value})
        elif _su == "MULTIDATA":
            # v3.26.1_hotfix_038 - 출력 다건(표). 파서가 JSON 으로 저장.
            try:
                _md = _json.loads(value or "{}")
                _cols = _md.get("columns") or []
                txn_output_multidata.append({
                    "line_no": line_no,
                    "label": _md.get("label") or name,
                    "columns": _cols,
                    "columns_kr": [_txn_name_kr(c) for c in _cols],
                    "rows": _md.get("rows") or [],
                    "total_rows": _md.get("total_rows", len(_md.get("rows") or [])),
                    "truncated": _md.get("truncated", False),
                })
            except Exception:
                pass
        elif _su in ("REQ_BIZ", "LDATA_IN", "TRAN_PARAMETER", "TRAN_EXT_PARAMETER") \
                or "REQ" in _su or "INPUT" in _su:
            if name and (name not in _txn_in_seen):
                _txn_in_seen.add(name)
                txn_input_params.append({
                    "name": name, "value": value,
                    "name_kr": _txn_name_kr(name),
                    "value_kr": _txn_value_kr(name, value),
                    "line_no": line_no,
                })
        elif _su in ("RES_BIZ", "LDATA_OUT") or "RES" in _su or "RESULT" in _su:
            if name and (name not in _txn_out_seen):
                _txn_out_seen.add(name)
                txn_output_params.append({
                    "name": name, "value": value,
                    "name_kr": _txn_name_kr(name),
                    "value_kr": _txn_value_kr(name, value),
                    "line_no": line_no,
                })
        
        while start_idx < n_ops and ops_by_start[start_idx].start_line <= line:
            o = ops_by_start[start_idx]
            active_ops[o.seq] = o
            start_idx += 1
        while end_idx < n_ops and ops_by_end[end_idx].end_line < line:
            o = ops_by_end[end_idx]
            active_ops.pop(o.seq, None)
            end_idx += 1
        
        if not active_ops: continue
        
        owner = max(active_ops.values(), key=lambda x: (x.depth or 0))
        owner_seq = owner.seq
        section_u = (section or "").upper()
        slot = op_counts[owner_seq]
        
        if section_u == "JSON":
            slot["json_count"] += 1
            continue
        
        if section_u == "MULTIDATA":
            slot["multidata_count"] += 1
            continue
        
        # IN/OUT 분류 + 중복 제거 (count 만)
        target_seen = "_seen_out"
        target_count_key = "params_out_count"
        if section_u == "LDATA_IN" or "REQ" in section_u or "INPUT" in section_u:
            target_seen = "_seen_in"
            target_count_key = "params_in_count"
        elif section_u == "LDATA_OUT" or "RES" in section_u or "RESULT" in section_u:
            target_seen = "_seen_out"
            target_count_key = "params_out_count"
        
        key = (name, value)
        seen_set = slot[target_seen]
        if key in seen_set:
            continue  # 중복은 카운트도 증가 안 함 (실제 표시될 unique 카운트)
        seen_set.add(key)
        slot[target_count_key] += 1
    
    _t_loop = (_time.time() - _t_loop_start) * 1000
    
    # _seen_* 는 응답에서 제거 (메모리만 잠시 사용)
    for seq in op_counts:
        op_counts[seq].pop("_seen_in", None)
        op_counts[seq].pop("_seen_out", None)
    
    # 6) 결과 조립 (슬림 - 페이로드 본문 없음)
    result = []
    for o in ops:
        related_seqs = []
        if o.related_query_ids:
            try: related_seqs = _json.loads(o.related_query_ids)
            except: pass
        related_queries = [_query_brief_light(query_map[s]) for s in related_seqs if s in query_map]
        
        counts = op_counts.get(o.seq, {
            "params_in_count": 0, "params_out_count": 0,
            "json_count": 0, "multidata_count": 0,
        })
        
        result.append({
            "id": o.id, "seq": o.seq,
            "depth": o.depth, "parent_seq": o.parent_seq,
            "model_root": o.model_root, "logical_path": o.logical_path,
            "domain": o.domain, "category": o.category, "subcategory": o.subcategory,
            "component": o.component, "operation_name": o.operation_name,
            "java_class": o.java_class, "java_method": o.java_method, "java_dto": o.java_dto,
            "start_timestamp": o.start_timestamp, "end_timestamp": o.end_timestamp,
            "start_line": o.start_line, "end_line": o.end_line,
            "duration_ms": o.duration_ms,
            "result_status": o.result_status, "result_label": o.result_label,
            "guid": o.guid,
            "related_queries": related_queries,
            # v3.24.5 - 페이로드는 카운트만 (본문은 detail 라우트)
            "params_in_count": counts["params_in_count"],
            "params_out_count": counts["params_out_count"],
            "json_count": counts["json_count"],
            "multidata_count": counts["multidata_count"],
            # 옛 키는 빈 배열로 유지 (구버전 프론트 호환 안전망 - 옵션)
            # "params_in": [], "params_out": [], "json_values": [], "multidata": [],
        })
    
    # 7) 인사이트 (그대로 - related_queries에서 sql_text 빠진 것 외 동일)
    from collections import Counter as _Counter
    
    sorted_by_dur = sorted(
        [r for r in result if r.get("duration_ms")],
        key=lambda x: -(x.get("duration_ms") or 0)
    )[:10]
    hotspots = [{
        "seq": r["seq"], "operation_name": r["operation_name"],
        "domain": r["domain"], "duration_ms": r["duration_ms"],
        "depth": r["depth"], "sql_count": len(r["related_queries"]),
    } for r in sorted_by_dur]
    
    # v3.25.4 - N+1 본질 fix
    # 이전 버그: (operation_name, java_method)로만 카운트 → 다른 SQL이라도 같은 메서드면 N+1로 오탐
    #   특히 채번/dual 쿼리: SELECT SEQ_X.NEXTVAL FROM dual (시퀀스 다르지만 같은 메서드)
    # fix:
    #   1) 채번/dual SQL은 N+1 분석에서 자동 제외 (비즈니스 정상 흐름)
    #   2) 매칭 키에 SQL signature 추가 (statement_id 또는 정규화된 sql_preview)
    #   3) op이 자식 SQL을 안 가진 경우 (related_queries 빈 리스트) → 기존 방식 유지
    
    import re as _re_local
    
    # 채번 패턴 - Oracle dual + NEXTVAL/CURRVAL
    _SEQ_PATTERN = _re_local.compile(r'(?i)\.(NEXTVAL|CURRVAL)\b')
    _DUAL_FROM_PATTERN = _re_local.compile(r'(?i)\bFROM\s+DUAL\b')
    
    def _is_sequence_query(q):
        """채번/시퀀스 쿼리 여부 판정.
        
        다음 중 하나면 채번:
          - primary_table이 'dual'
          - sql_preview에 .NEXTVAL / .CURRVAL 포함
          - sql_preview에 'FROM DUAL' 포함
          - statement_id에 sequence 또는 seq 키워드 (네임스페이스 또는 query 이름 어디든)
        """
        if not q:
            return False
        pt = (q.get("primary_table") or "").upper()
        if pt == "DUAL":
            return True
        sql = q.get("sql_preview") or ""
        if _SEQ_PATTERN.search(sql):
            return True
        if _DUAL_FROM_PATTERN.search(sql):
            return True
        sid = (q.get("statement_id") or "").lower()
        if not sid:
            return False
        # statement_id 어디에든 'sequence' 키워드 포함
        if "sequence" in sid:
            return True
        # query 이름 부분 (마지막 / 뒤)에 seq* 포함
        last_part = sid.split("/")[-1] if "/" in sid else sid
        if last_part.startswith("seq") or "_seq_" in last_part or last_part.endswith("seq"):
            return True
        return False
    
    def _sql_signature(q):
        """SQL의 식별 키 - statement_id 우선, 없으면 정규화된 sql_preview."""
        if not q:
            return None
        sid = q.get("statement_id")
        if sid:
            return f"sid:{sid}"
        # statement_id 없으면 sql_preview 정규화
        sql = (q.get("sql_preview") or "").strip()
        if not sql:
            return None
        # 정규화: 소문자, 공백 정리, 리터럴/숫자/파라미터 마스킹
        s = sql.lower()
        s = _re_local.sub(r"'[^']*'", "'?'", s)         # 'abc' → '?'
        s = _re_local.sub(r"\b\d+\b", "?", s)            # 숫자 → ?
        s = _re_local.sub(r":\w+", ":?", s)              # :param → :?
        s = _re_local.sub(r"\?+", "?", s)                # ?, ?? → ?
        s = _re_local.sub(r"\s+", " ", s)                # 공백 정리
        return f"sql:{s[:200]}"                           # 너무 긴 SQL 컷
    
    # N+1 후보 - op 단위로 SQL signature 추출
    op_calls = _Counter()
    for r in result:
        op_name = r.get("operation_name")
        if not op_name:
            continue
        java_method = r.get("java_method")
        related = r.get("related_queries") or []
        
        # 채번 SQL 제외한 실제 비즈니스 SQL
        non_seq_queries = [q for q in related if not _is_sequence_query(q)]
        
        if not non_seq_queries:
            # 자식 SQL 없거나 모두 채번 → op 자체로 카운트 (기존 방식)
            # (자체 호출 반복도 의미는 있을 수 있음 - 단 채번만 있는 op는 N+1 후보 아님)
            if not related:
                # 자식 SQL 자체가 없는 op (예: 비즈니스 로직만)
                key = (op_name, java_method, None)
                op_calls[key] += 1
            # 모두 채번이면 N+1 후보 아님 (skip)
            continue
        
        # 자식 SQL signature 별로 카운트
        # (한 op 안에 여러 SQL 있으면 각각 카운트 - SQL signature가 진짜 N+1 키)
        for q in non_seq_queries:
            sig = _sql_signature(q)
            key = (op_name, java_method, sig)
            op_calls[key] += 1
    
    n_plus_1 = []
    for k, v in op_calls.most_common(20):
        if v < 5:   # 임계값 5회 (이전: 2회 → 너무 민감)
            continue
        n_plus_1.append({
            "operation_name": k[0],
            "java_method": k[1],
            "sql_signature": k[2] if k[2] else None,  # v3.25.4 - 어떤 SQL인지
            "count": v,
        })
    n_plus_1 = n_plus_1[:10]   # 상위 10건
    
    domain_dist = _Counter(r.get("domain") for r in result if r.get("domain"))
    domain_stats = [{"domain": d, "count": c, "total_ms": sum(r.get("duration_ms") or 0
                     for r in result if r.get("domain") == d)}
                    for d, c in domain_dist.most_common()]
    
    depth_dist = _Counter(r["depth"] for r in result)
    depth_stats = [{"depth": d, "count": c} for d, c in sorted(depth_dist.items())]
    
    failures = [{
        "seq": r["seq"], "operation_name": r["operation_name"],
        "domain": r["domain"], "result_label": r["result_label"],
        "duration_ms": r["duration_ms"],
    } for r in result if r.get("result_status") == "false"]
    
    sql_table_calls = _Counter()
    sql_table_time = {}
    for r in result:
        for q in r["related_queries"]:
            tbl = q.get("primary_table") or "(?)"
            sql_table_calls[tbl] += 1
            sql_table_time[tbl] = sql_table_time.get(tbl, 0) + (q.get("laptime_ms") or 0)
    sql_hotspots = [{
        "table": t, "count": c, "total_ms": sql_table_time.get(t, 0)
    } for t, c in sql_table_calls.most_common(10)]
    
    total_dur = sum(r.get("duration_ms") or 0 for r in result if r.get("depth") == 0)
    total_sql = sum(len(r["related_queries"]) for r in result)
    max_depth = max((r["depth"] for r in result), default=0)
    
    call_graph = {}
    op_by_seq = {r["seq"]: r for r in result}
    for r in result:
        name = r["operation_name"]
        if not name: continue
        if name not in call_graph:
            call_graph[name] = {
                "name": name, "callers": _Counter(), "callees": _Counter(),
                "total_calls": 0, "total_ms": 0,
            }
        call_graph[name]["total_calls"] += 1
        call_graph[name]["total_ms"] += (r.get("duration_ms") or 0)
        if r["parent_seq"] and r["parent_seq"] in op_by_seq:
            parent_name = op_by_seq[r["parent_seq"]]["operation_name"]
            if parent_name:
                call_graph[name]["callers"][parent_name] += 1
                if parent_name in call_graph:
                    call_graph[parent_name]["callees"][name] += 1
    
    call_graph_list = [{
        "name": cg["name"],
        "total_calls": cg["total_calls"], "total_ms": cg["total_ms"],
        "callers": [{"name": k, "count": v} for k, v in cg["callers"].most_common(5)],
        "callees": [{"name": k, "count": v} for k, v in cg["callees"].most_common(5)],
    } for cg in call_graph.values()]
    call_graph_list.sort(key=lambda x: -x["total_calls"])
    
    # 진단 로그 (응답 크기 측정 추가)
    _t_total = (_time.time() - _t0) * 1000
    _m_end = _mem_mb()
    
    # v3.26.0_hotfix_037 - 트랜잭션 레벨 INPUT/OUTPUT.
    #   트랜잭션명 = operation 트리의 루트(부모 없는 최상위) op 이름.
    #   여러 루트면 첫 번째, 없으면 primary_service_korean 폴백.
    _root_ops = [r for r in result if not r.get("parent_seq")]
    _txn_name = None
    if _root_ops:
        _txn_name = _root_ops[0].get("operation_name")
    if not _txn_name:
        _txn_name = getattr(file_obj, "primary_service_korean", None) or "트랜잭션"
    _txn_tran_id = getattr(file_obj, "primary_service", None)
    transaction = {
        "name": _txn_name,
        "tran_id": _txn_tran_id,
        "input": {
            "params": txn_input_params,
            "json": txn_input_json,
            "param_count": len(txn_input_params),
        },
        "output": {
            "params": txn_output_params,
            "param_count": len(txn_output_params),
            "multidata": txn_output_multidata,
            "multidata_count": len(txn_output_multidata),
        },
    }

    response = {
        "operations": result,
        "transaction": transaction,
        "insights": {
            "summary": {
                "total_operations": len(result),
                "total_duration_ms": total_dur,
                "total_sql_calls": total_sql,
                "max_depth": max_depth,
                "failure_count": len(failures),
            },
            "hotspots": hotspots,
            "n_plus_1": n_plus_1,
            "domain_stats": domain_stats,
            "depth_stats": depth_stats,
            "failures": failures,
            "sql_hotspots": sql_hotspots,
            "call_graph": call_graph_list[:20],
        },
    }
    
    # 응답 크기 측정 (진단용)
    response_json = _json.dumps(response, ensure_ascii=False, default=str)
    response_mb = len(response_json.encode('utf-8')) / 1024 / 1024
    
    mem_str = ""
    if _m_start is not None:
        mem_str = f" | mem={_m_start:.0f}->{_m_end:.0f}MB"
    
    print(f"[/operations] file={file_id} ops={len(ops)} queries={len(queries)} params={param_count} | "
          f"ops={_t_ops:.0f}ms queries={_t_queries:.0f}ms meta={_t_meta:.0f}ms "
          f"setup={_t_setup:.0f}ms loop={_t_loop:.0f}ms total={_t_total:.0f}ms"
          f"{mem_str} | resp={response_mb:.2f}MB (slim v3.24.5)")
    
    # 캐시 저장
    try:
        from datetime import datetime as _dt
        file_obj.phase3_cache = response_json
        file_obj.cache_version = _CACHE_VERSION
        file_obj.cache_built_at = _dt.now()
        db.commit()
        print(f"[/operations] file={file_id} CACHED (v{_CACHE_VERSION})")
    except Exception as e:
        db.rollback()
        print(f"[/operations] cache 저장 실패: {e}")
    
    return response


@router.get("/{file_id}/operations/{seq}/detail")
def get_operation_detail(
    file_id: int,
    seq: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    op 1개의 무거운 페이로드만 반환 (lazy fetch).
    
    v3.24.5 신규 - /operations 응답 슬림화에 따른 detail 분리.
    프론트에서 노드 클릭 시 호출. op 1개 분량이라 매번 즉석 계산해도 가벼움.
    
    응답:
      {
        "params_in":  [{name, value, name_kr, value_kr, line_no, section}, ...],
        "params_out": [...],
        "json_values": [{line_no, json_text}, ...],
        "multidata":  [{line_no, label, status, columns, columns_kr, rows, ...}, ...],
        "related_queries_full": [{...with sql_text...}, ...],
      }
    """
    file_obj = _check_file_access(file_id, current_user, db)
    
    import json as _json
    import time as _time
    from sqlalchemy import select
    _t0 = _time.time()
    
    # 1) 대상 op 조회
    target_op = db.query(DebugLogOperation).filter(
        DebugLogOperation.file_id == file_id,
        DebugLogOperation.seq == seq,
    ).first()
    
    if not target_op:
        raise HTTPException(status_code=404, detail=f"operation seq={seq} not found")
    
    if not target_op.start_line or not target_op.end_line:
        # 라인 범위가 없으면 빈 detail 반환
        return {
            "seq": seq,
            "params_in": [], "params_out": [],
            "json_values": [], "multidata": [],
            "related_queries_full": [],
        }
    
    # 2) 동일 file의 모든 ops를 가져와서 sweep-line으로 owner 판정
    # (target_op만 보면 자손 ops가 더 깊은 owner라는 걸 못 알아냄)
    all_ops = db.query(DebugLogOperation).filter(
        DebugLogOperation.file_id == file_id
    ).order_by(DebugLogOperation.seq).all()
    
    ops_with_lines = [o for o in all_ops if o.start_line and o.end_line]
    
    # target의 line 범위 안에 있는 parameters만 가져옴 (전체 88만건이 아닌 수십~수천건)
    _t = _time.time()
    param_rows = db.execute(
        select(
            DebugLogParameter.line_no,
            DebugLogParameter.section,
            DebugLogParameter.name,
            DebugLogParameter.value,
        )
        .where(DebugLogParameter.file_id == file_id)
        .where(DebugLogParameter.line_no.isnot(None))
        .where(DebugLogParameter.line_no >= target_op.start_line)
        .where(DebugLogParameter.line_no <= target_op.end_line)
        .order_by(DebugLogParameter.line_no)
    ).all()
    _t_params = (_time.time() - _t) * 1000
    
    # 3) sweep-line으로 owner 판정 (target_op 안에 있는 라인이라도 자손 op가 더 깊은 owner면 자손 거)
    # target_op.line 범위 안의 ops만 활성 후보로 추리기
    candidate_ops = [
        o for o in ops_with_lines
        if (o.start_line >= target_op.start_line or o.end_line >= target_op.start_line)
        and (o.start_line <= target_op.end_line)
    ]
    cand_by_start = sorted(candidate_ops, key=lambda x: x.start_line)
    cand_by_end = sorted(candidate_ops, key=lambda x: x.end_line)
    
    # 사전 캐시
    term_dict, code_dict, _ = _dict_cache.get(db)
    
    def _normalize_var(name: str) -> str:
        return re.sub(r'_[vn]\d+$', '', (name or '').lower())
    
    def _snake_to_camel(s: str) -> str:
        s = re.sub(r'_[vn]\d+$', '', s)
        parts = s.split("_")
        if len(parts) <= 1: return s
        return parts[0] + "".join(p.capitalize() for p in parts[1:])
    
    def _camel_to_snake(s: str) -> str:
        return re.sub(r'(?<!^)(?=[A-Z])', '_', s).lower()
    
    _name_kr_memo: dict = {}
    def _name_kr(name):
        if name is None: return None
        if name in _name_kr_memo: return _name_kr_memo[name]
        ln = (name or "").lower()
        norm = _normalize_var(name)
        candidates = [ln, norm, _snake_to_camel(norm).lower(), _camel_to_snake(norm)]
        seen = set()
        result = None
        for cand in candidates:
            if not cand or cand in seen: continue
            seen.add(cand)
            for cat in ("TERM", "WORD"):
                if (cat, cand) in term_dict:
                    result = term_dict[(cat, cand)]
                    break
            if result: break
        _name_kr_memo[name] = result
        return result
    
    _value_kr_memo: dict = {}
    def _value_kr(name, value):
        if not value: return None
        key = (name, value)
        if key in _value_kr_memo: return _value_kr_memo[key]
        v = value.strip()
        norm = _normalize_var(name)
        result = None
        for cand in [norm, _snake_to_camel(norm).lower(), _camel_to_snake(norm)]:
            r = code_dict.get((cand, v))
            if r:
                result = r
                break
        _value_kr_memo[key] = result
        return result
    
    # 4) sweep-line - target seq의 페이로드만 모음
    active_ops: dict = {}
    start_idx = 0
    end_idx = 0
    n_cand = len(cand_by_start)
    
    payload_in = []
    payload_out = []
    json_vals = []
    multidata = []
    seen_in = set()
    seen_out = set()
    
    for row in param_rows:
        line_no, section, name, value = row
        line = line_no
        
        while start_idx < n_cand and cand_by_start[start_idx].start_line <= line:
            o = cand_by_start[start_idx]
            active_ops[o.seq] = o
            start_idx += 1
        while end_idx < n_cand and cand_by_end[end_idx].end_line < line:
            o = cand_by_end[end_idx]
            active_ops.pop(o.seq, None)
            end_idx += 1
        
        if not active_ops: continue
        
        owner = max(active_ops.values(), key=lambda x: (x.depth or 0))
        # target seq가 owner인 라인만 수집
        if owner.seq != seq:
            continue
        
        section_u = (section or "").upper()
        
        if section_u == "JSON":
            json_vals.append({"line_no": line_no, "json_text": value})
            continue
        
        if section_u == "MULTIDATA":
            try:
                md = _json.loads(value or "{}")
                cols = md.get("columns") or []
                cols_kr = [_name_kr(c) for c in cols]
                multidata.append({
                    "line_no": line_no,
                    "label": md.get("label") or name,
                    "status": md.get("status"),
                    "columns": cols, "columns_kr": cols_kr,
                    "rows": md.get("rows") or [],
                    "truncated": md.get("truncated", False),
                    "total_rows": md.get("total_rows", len(md.get("rows") or [])),
                })
            except Exception:
                pass
            continue
        
        target_list = payload_out
        seen_set = seen_out
        if section_u == "LDATA_IN" or "REQ" in section_u or "INPUT" in section_u:
            target_list = payload_in
            seen_set = seen_in
        elif section_u == "LDATA_OUT" or "RES" in section_u or "RESULT" in section_u:
            target_list = payload_out
            seen_set = seen_out
        
        key = (name, value)
        if key in seen_set: continue
        seen_set.add(key)
        target_list.append({
            "name": name, "value": value,
            "name_kr": _name_kr(name),
            "value_kr": _value_kr(name, value),
            "line_no": line_no, "section": section,
        })
    
    # 5) related_queries 풀 (sql_text 포함) - target_op의 related_query_ids만
    related_queries_full = []
    if target_op.related_query_ids:
        try:
            related_seqs = _json.loads(target_op.related_query_ids)
        except:
            related_seqs = []
        if related_seqs:
            q_rows = db.execute(
                select(
                    DebugLogQuery.id, DebugLogQuery.seq, DebugLogQuery.operation,
                    DebugLogQuery.primary_table, DebugLogQuery.statement_id,
                    DebugLogQuery.sql_preview, DebugLogQuery.sql_text,
                    DebugLogQuery.laptime_ms, DebugLogQuery.timestamp,
                ).where(DebugLogQuery.file_id == file_id)
                 .where(DebugLogQuery.seq.in_(related_seqs))
            ).all()
            
            # 메타 룩업
            tbls = set()
            for r in q_rows:
                if r.primary_table: tbls.add(r.primary_table)
                stmt_tbl = _extract_table_from_statement_id(r.statement_id)
                if stmt_tbl: tbls.add(stmt_tbl)
            meta_map_d = _build_meta_map(db, tbls)
            
            for r in q_rows:
                meta = None
                if r.primary_table and r.primary_table.upper() in meta_map_d:
                    meta = meta_map_d[r.primary_table.upper()]
                else:
                    stmt_tbl = _extract_table_from_statement_id(r.statement_id)
                    if stmt_tbl and stmt_tbl.upper() in meta_map_d:
                        meta = meta_map_d[stmt_tbl.upper()]
                method = r.statement_id.split("/")[-1] if r.statement_id else None
                related_queries_full.append({
                    "id": r.id, "seq": r.seq,
                    "operation": r.operation,
                    "primary_table": r.primary_table,
                    "statement_id": r.statement_id,
                    "statement_method": method,
                    "statement_action_ko": _method_to_korean(method) if method else None,
                    "sql_preview": r.sql_preview,
                    "sql_text": r.sql_text,  # ★ detail에서만 풀 SQL 제공
                    "laptime_ms": r.laptime_ms,
                    "timestamp": r.timestamp,
                    "meta": meta,
                })
    
    _t_total = (_time.time() - _t0) * 1000
    print(f"[/operations/{seq}/detail] file={file_id} params={len(param_rows)} "
          f"in={len(payload_in)} out={len(payload_out)} json={len(json_vals)} "
          f"multidata={len(multidata)} sql={len(related_queries_full)} | "
          f"params={_t_params:.0f}ms total={_t_total:.0f}ms")
    
    return {
        "seq": seq,
        "params_in": payload_in,
        "params_out": payload_out,
        "json_values": json_vals,
        "multidata": multidata,
        "related_queries_full": related_queries_full,
    }


@router.get("/{file_id}/mindmap")
def get_mindmap(
    file_id: int,
    nocache: bool = Query(False, description="캐시 무시"),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    마인드맵 시각화 데이터.
    
    중심: 파일 (서비스ID + 거래일자)
    1단계: 영향 테이블 (TOP 10)
    2단계: 각 테이블의 메타 (담당자/주제영역) + 발생 에러
    """
    f = _check_file_access(file_id, current_user, db)
    
    # v3.18 - 캐시 hit
    if not nocache and f.phase1_cache and f.cache_version == _CACHE_VERSION:
        try:
            import json as _json
            print(f"[/mindmap] file={file_id} CACHE HIT")
            return _json.loads(f.phase1_cache)
        except Exception as e:
            print(f"[/mindmap] cache load 실패: {e}")
    
    # 테이블 (TOP 15)
    tables = db.query(DebugLogTable).filter(
        DebugLogTable.file_id == file_id
    ).order_by(DebugLogTable.occurrence_count.desc()).limit(15).all()

    # 에러
    errors = db.query(DebugLogError).filter(DebugLogError.file_id == file_id).all()
    
    # 할당
    assignments = db.query(DebugLogAssignment).filter(
        DebugLogAssignment.file_id == file_id
    ).all()

    # 에러를 테이블별로 그룹화
    errors_by_table = defaultdict(list)
    errors_no_table = []
    for e in errors:
        if e.related_table:
            errors_by_table[e.related_table.upper()].append({
                "id": e.id,
                "code": e.error_code,
                "category": e.category,
                "severity": e.severity,
                "message": (e.error_message or "")[:200],
                "diagnosis": e.rule_diagnosis,
                "suggestion": e.rule_suggestion,
                "java": f"{e.java_file}:{e.java_method}:{e.java_line}" if e.java_file else None,
                "column": e.related_column,
            })
        else:
            errors_no_table.append({
                "id": e.id,
                "code": e.error_code,
                "category": e.category,
                "severity": e.severity,
                "message": (e.error_message or "")[:200],
                "java": f"{e.java_file}:{e.java_method}:{e.java_line}" if e.java_file else None,
            })

    # v0.84 - 테이블별 쿼리 매핑 (계층에서 SQL 펼침용)
    queries_by_table = defaultdict(list)
    file_queries = db.query(DebugLogQuery).filter(DebugLogQuery.file_id == file_id).order_by(DebugLogQuery.seq).all()
    for q in file_queries:
        if q.primary_table:
            queries_by_table[q.primary_table.upper()].append({
                "id": q.id,
                "seq": q.seq,
                "operation": q.operation,
                "statement_id": q.statement_id,
                "sql_preview": q.sql_preview,
                "laptime_ms": q.laptime_ms,
                "timestamp": q.timestamp,
            })

    _phase1_response = {
        "center": {
            "id": f.id,
            "filename": f.filename,
            "service": f.primary_service,
            "service_korean": f.primary_service_korean,
            "trade_date": f.trade_date.isoformat() if f.trade_date else None,
            "uploaded_by": f.uploaded_by,
            "total_lines": f.total_lines,
            "parsed_lines": f.parsed_lines,
            "error_count": f.error_count,
            "query_count": len(file_queries),
        },
        "tables": [{
            "name": t.table_name,
            "operation": t.operation,
            "count": t.occurrence_count,
            "matched": t.meta_matched == "Y",
            "logical_name": t.meta_logical_name,
            "subject_area": t.meta_subject_area,
            "owner": t.meta_owner_id,
            "is_pii": t.meta_is_pii == "예",
            "is_encrypted": t.meta_is_encrypted == "예",
            "errors": errors_by_table.get(t.table_name.upper(), []),
            "queries": queries_by_table.get(t.table_name.upper(), []),  # v0.84
        } for t in tables],
        "errors_no_table": errors_no_table,
        "assignments": [{
            "developer_id": a.developer_id,
            "subject_area": a.subject_area,
            "affected_tables": a.affected_tables,
            "error_count": a.error_count,
            "status": a.status,
        } for a in assignments],
    }
    
    # v3.18 - 캐시 저장
    try:
        import json as _json
        from datetime import datetime as _dt
        f.phase1_cache = _json.dumps(_phase1_response, ensure_ascii=False, default=str)
        f.cache_version = _CACHE_VERSION
        f.cache_built_at = _dt.now()
        db.commit()
        print(f"[/mindmap] file={file_id} CACHED")
    except Exception as e:
        db.rollback()
        print(f"[/mindmap] cache 저장 실패: {e}")
    
    return _phase1_response


# ============================================================
# 타임라인 (개발자 × 일자)
# ============================================================
@router.get("/timeline/by-developer")
def timeline_by_developer(
    days: int = Query(30, ge=1, le=365),
    developer_id: Optional[str] = None,
    status: Optional[str] = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """개발자별 일자별 디버그 처리 타임라인."""
    query = db.query(DebugLogAssignment)
    
    if developer_id:
        query = query.filter(DebugLogAssignment.developer_id == developer_id)
    if status:
        query = query.filter(DebugLogAssignment.status == status)
    
    rows = query.order_by(
        DebugLogAssignment.developer_id,
        DebugLogAssignment.trade_date.desc(),
    ).all()
    
    # 개발자별 그룹화
    by_dev = defaultdict(lambda: {"developer_id": "", "items": [], "stats": {
        "total": 0, "open": 0, "resolved": 0, "error_count": 0
    }})
    
    for a in rows:
        dev_id = a.developer_id
        bucket = by_dev[dev_id]
        bucket["developer_id"] = dev_id
        bucket["items"].append({
            "assignment_id": a.id,
            "file_id": a.file_id,
            "trade_date": a.trade_date.isoformat() if a.trade_date else None,
            "service_id": a.service_id,
            "subject_area": a.subject_area,
            "affected_tables": a.affected_tables,
            "error_count": a.error_count,
            "status": a.status,
            "note": a.note,
        })
        bucket["stats"]["total"] += 1
        if a.status == "RESOLVED":
            bucket["stats"]["resolved"] += 1
        else:
            bucket["stats"]["open"] += 1
        bucket["stats"]["error_count"] += a.error_count
    
    return list(by_dev.values())


# ============================================================
# 대시보드 통계
# ============================================================
@router.get("/dashboard/stats")
def dashboard_stats(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """디버그 대시보드 KPI + 차트."""
    total_files = db.query(func.count(DebugLogFile.id)).scalar() or 0
    total_errors = db.query(func.sum(DebugLogFile.error_count)).scalar() or 0
    total_assignments = db.query(func.count(DebugLogAssignment.id)).scalar() or 0
    open_assignments = db.query(func.count(DebugLogAssignment.id)).filter(
        DebugLogAssignment.status.in_(["ASSIGNED", "IN_PROGRESS"])
    ).scalar() or 0

    # 에러 유형별
    by_category = db.query(
        DebugLogError.category, func.count(DebugLogError.id)
    ).group_by(DebugLogError.category).order_by(func.count(DebugLogError.id).desc()).limit(10).all()

    # ORA 코드별
    by_ora = db.query(
        DebugLogError.error_code, func.count(DebugLogError.id)
    ).filter(DebugLogError.error_type == "ORA").group_by(
        DebugLogError.error_code
    ).order_by(func.count(DebugLogError.id).desc()).limit(10).all()

    # 개발자별 할당 부하 TOP 10
    by_developer = db.query(
        DebugLogAssignment.developer_id, func.count(DebugLogAssignment.id), func.sum(DebugLogAssignment.error_count)
    ).group_by(DebugLogAssignment.developer_id).order_by(
        func.sum(DebugLogAssignment.error_count).desc()
    ).limit(10).all()

    # 영향받는 테이블 TOP 10
    by_table = db.query(
        DebugLogTable.table_name, func.sum(DebugLogTable.occurrence_count),
        DebugLogTable.meta_owner_id, DebugLogTable.meta_logical_name,
    ).group_by(DebugLogTable.table_name).order_by(
        func.sum(DebugLogTable.occurrence_count).desc()
    ).limit(10).all()

    return {
        "total_files": total_files,
        "total_errors": total_errors or 0,
        "total_assignments": total_assignments,
        "open_assignments": open_assignments,
        "by_category": [{"name": n or "(미분류)", "count": c} for n, c in by_category],
        "by_ora": [{"code": n or "기타", "count": c} for n, c in by_ora],
        "by_developer": [
            {"developer_id": dev, "assignment_count": cnt, "error_count": err or 0}
            for dev, cnt, err in by_developer
        ],
        "by_table": [
            {"table_name": tn, "count": c, "owner": oid, "logical_name": ln}
            for tn, c, oid, ln in by_table
        ],
    }


# ============================================================
# ORA 코드 사전 (참조용)
# ============================================================
@router.get("/catalog/ora")
def get_ora_catalog():
    """망분리 환경 룰베이스 ORA 코드 사전."""
    return [
        {"code": f"ORA-{code}", "category": cat, "diagnosis": diag, "suggestion": sugg}
        for code, (cat, diag, sugg) in sorted(ORA_CATALOG.items())
    ]


# ============================================================
# 개발자 팁 카탈로그 (룰베이스, 망분리 친화)
# ============================================================
DEV_TIPS = [
    {
        "id": 1, "category": "성능",
        "title": "ORA-01000 (cursor 한계) 예방",
        "summary": "Statement / ResultSet은 try-with-resources로 자동 close.",
        "detail": "DB 커서는 세션당 제한 (기본 300). close 누락이 누적되면 ORA-01000 발생. PreparedStatement 재사용 패턴 권장.",
    },
    {
        "id": 2, "category": "트랜잭션",
        "title": "ORA-00060 (deadlock) 회피",
        "summary": "테이블 접근 순서를 일관화하고 트랜잭션 범위를 짧게.",
        "detail": "두 개 이상 테이블을 UPDATE하는 트랜잭션은 항상 같은 순서(예: 알파벳)로 락을 획득하도록 설계. 인덱스 없는 컬럼 락은 행 잠금 → 테이블 잠금으로 격상.",
    },
    {
        "id": 3, "category": "데이터무결성",
        "title": "ORA-12899 컬럼 길이 초과",
        "summary": "VARCHAR2 정의 길이 점검 + 입력값 trim/substr 검증.",
        "detail": "외부 시스템 연동 시 한글 1자 = UTF-8 3바이트. VARCHAR2(500 BYTE) 컬럼은 한글 약 166자만 저장 가능. CHAR_LENGTH 시맨틱 또는 VARCHAR2(500 CHAR)로 명시.",
    },
    {
        "id": 4, "category": "조회",
        "title": "ORA-01403 (NO_DATA_FOUND) 안전 처리",
        "summary": "SELECT INTO 대신 cursor + LIMIT 1 또는 COUNT 선행 체크.",
        "detail": "예상 결과 0건 가능성이 있으면 EXCEPTION 핸들러로 NO_DATA_FOUND 처리. PL/SQL이면 BEGIN/EXCEPTION/END 필수.",
    },
    {
        "id": 5, "category": "성능",
        "title": "FULL TABLE SCAN 회피",
        "summary": "WHERE 절 컬럼에 인덱스가 있는지 EXPLAIN PLAN으로 점검.",
        "detail": "함수 적용된 컬럼은 인덱스 미사용 (예: UPPER(name) = 'X'). 함수기반 인덱스 또는 UPPER 미사용 쿼리로 개선.",
    },
    {
        "id": 6, "category": "보안",
        "title": "PII 컬럼 접근 시 주의",
        "summary": "메타에서 개인정보=예 인 테이블은 마스킹 또는 권한 체크.",
        "detail": "내부 시스템도 개인정보 접근 로그를 남기는 것이 권장. 메타의 분리보관/암호화 속성을 코드 리뷰 체크리스트에 포함.",
    },
    {
        "id": 7, "category": "트랜잭션",
        "title": "FK 위반 (ORA-02291/02292)",
        "summary": "부모 테이블 INSERT → 자식 INSERT 순서 / 자식 DELETE → 부모 DELETE 순서.",
        "detail": "양방향 FK가 있는 경우 DEFERRED CONSTRAINT (SET CONSTRAINTS DEFERRED)로 트랜잭션 끝까지 검증 미루기.",
    },
    {
        "id": 8, "category": "조회",
        "title": "Statement-Id 일관 작성",
        "summary": "MyBatis/iBatis Statement-Id는 'package/module/methodName' 형식 유지.",
        "detail": "디버그 도구가 Statement-Id로 매핑하기 때문에 일관성이 분석 정확도 좌우. 예: devon/lower/enterprise/insertJournalData.",
    },
]


@router.get("/insights/tips")
def get_dev_tips(category: Optional[str] = None):
    """개발자 팁/패턴. 망분리 룰베이스 사전."""
    tips = DEV_TIPS
    if category:
        tips = [t for t in tips if t["category"] == category]
    return tips


@router.get("/insights/recent-shared")
def get_recent_shared(
    limit: int = Query(10, ge=1, le=20),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """다른 개발자의 최근 디버그 (학습/참고용)."""
    rows = db.query(DebugLogFile).filter(
        DebugLogFile.uploaded_by != current_user.user_id,
        DebugLogFile.status == "done",
    ).order_by(DebugLogFile.uploaded_at.desc()).limit(limit).all()
    
    return [{
        "id": r.id, "filename": r.filename,
        "uploaded_by": r.uploaded_by,
        "uploaded_at": r.uploaded_at.isoformat() if r.uploaded_at else None,
        "trade_date": r.trade_date.isoformat() if r.trade_date else None,
        "primary_service": r.primary_service,
        "unique_tables": r.unique_tables,
        "error_count": r.error_count,
        "description": r.description,
    } for r in rows]


@router.get("/insights/top-errors")
def get_top_errors(
    limit: int = Query(5, ge=1, le=20),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """전체에서 가장 빈번한 에러 (모든 사용자 합산)."""
    rows = db.query(
        DebugLogError.error_code,
        DebugLogError.category,
        func.count(DebugLogError.id).label("count"),
    ).filter(
        DebugLogError.error_code.isnot(None)
    ).group_by(
        DebugLogError.error_code, DebugLogError.category,
    ).order_by(func.count(DebugLogError.id).desc()).limit(limit).all()
    
    result = []
    for code, category, count in rows:
        # ORA 사전에서 진단/조치 가져오기
        ora_num = code.replace("ORA-", "") if code and code.startswith("ORA-") else None
        cat_info = ORA_CATALOG.get(ora_num) if ora_num else None
        result.append({
            "code": code,
            "category": category,
            "count": count,
            "diagnosis": cat_info[1] if cat_info else None,
            "suggestion": cat_info[2] if cat_info else None,
        })
    return result


@router.get("/insights/top-tables")
def get_top_affected_tables(
    limit: int = Query(5, ge=1, le=20),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """가장 많이 사용된/영향받은 테이블 + 담당자 (전체 합산)."""
    rows = db.query(
        DebugLogTable.table_name,
        func.sum(DebugLogTable.occurrence_count).label("total_count"),
        DebugLogTable.meta_owner_id,
        DebugLogTable.meta_logical_name,
        DebugLogTable.meta_subject_area,
    ).group_by(
        DebugLogTable.table_name
    ).order_by(func.sum(DebugLogTable.occurrence_count).desc()).limit(limit).all()
    
    return [{
        "table_name": tn,
        "count": int(c or 0),
        "owner": oid,
        "logical_name": ln,
        "subject_area": sa,
    } for tn, c, oid, ln, sa in rows]


# ============================================================
# v0.99 - DEVON 사전 (Tobe용어/Tobe코드/Tobe단어 import)
# ============================================================

# 별도 라우터로 분리 — /api/debug-dict
dict_router = APIRouter(prefix="/api/debug-dict", tags=["debug-dictionary"])


@dict_router.get("/stats")
def dict_stats(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """카테고리별 사전 등록 건수."""
    from models import DebugDictionary as _Dict
    rows = db.query(_Dict.category, func.count(_Dict.id)).group_by(_Dict.category).all()
    by_cat = {c: int(n) for c, n in rows}
    return {
        "total": sum(by_cat.values()),
        "by_category": {
            "TERM": by_cat.get("TERM", 0),
            "WORD": by_cat.get("WORD", 0),
            "CODE": by_cat.get("CODE", 0),
            "DOMAIN": by_cat.get("DOMAIN", 0),
        },
    }


@dict_router.get("")
def dict_list(
    category: Optional[str] = None,
    q: Optional[str] = None,
    page: int = 1, page_size: int = 50,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """사전 검색."""
    from models import DebugDictionary as _Dict
    qry = db.query(_Dict)
    if category:
        qry = qry.filter(_Dict.category == category.upper())
    if q:
        like = f"%{q}%"
        qry = qry.filter(or_(_Dict.en_key.ilike(like), _Dict.kr_value.ilike(like),
                              _Dict.code_value.ilike(like)))
    total = qry.count()
    items = qry.order_by(_Dict.category, _Dict.en_key).offset((page - 1) * page_size).limit(page_size).all()
    return {
        "total": total, "page": page, "page_size": page_size,
        "items": [{
            "id": d.id, "category": d.category,
            "en_key": d.en_key, "kr_value": d.kr_value,
            "code_value": d.code_value, "source": d.source,
            "uploaded_by": d.uploaded_by,
            "uploaded_at": d.uploaded_at.isoformat() if d.uploaded_at else None,
        } for d in items],
    }


@dict_router.post("/import")
async def dict_import(
    file: UploadFile = File(...),
    category: str = Form(...),  # TERM / WORD / CODE / DOMAIN
    source: str = Form("Tobe용어"),
    overwrite: str = Form("false"),  # true/false
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    DEVON 사전 파일(.dat / .txt - 탭 구분) import.
    
    형식:
      TERM/WORD/DOMAIN: en_key\tkr_value (탭 구분 2컬럼)
      CODE:             en_key\tcode_value\tkr_value (탭 구분 3컬럼)
    """
    from models import DebugDictionary as _Dict
    
    cat = category.upper()
    if cat not in ("TERM", "WORD", "CODE", "DOMAIN"):
        raise HTTPException(400, "category는 TERM/WORD/CODE/DOMAIN 중 하나")
    
    content = await file.read()
    # DEVON 사전 파일은 EUC-KR 또는 CP949
    text = None
    for enc in ("utf-8", "cp949", "euc-kr", "utf-16"):
        try:
            text = content.decode(enc)
            break
        except UnicodeDecodeError:
            continue
    if text is None:
        raise HTTPException(400, "인코딩 인식 실패 (UTF-8/CP949/EUC-KR/UTF-16 시도)")
    
    overwrite_b = overwrite.lower() == "true"
    
    if overwrite_b:
        db.query(_Dict).filter(_Dict.category == cat).delete()
        db.commit()
    
    added = 0
    skipped = 0
    errors_list = []
    
    for ln, line in enumerate(text.splitlines(), 1):
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        parts = line.split("\t")
        if cat == "CODE":
            if len(parts) < 3:
                skipped += 1
                continue
            en_key = parts[0].strip()
            code_value = parts[1].strip()
            kr_value = parts[2].strip()
            if not en_key or not code_value or not kr_value:
                skipped += 1
                continue
            # 중복 체크
            exists = db.query(_Dict).filter(
                _Dict.category == cat,
                _Dict.en_key == en_key.lower(),
                _Dict.code_value == code_value,
            ).first()
            if exists and not overwrite_b:
                skipped += 1
                continue
            if exists:
                exists.kr_value = kr_value
                exists.source = source
                exists.uploaded_by = current_user.user_id
            else:
                db.add(_Dict(
                    category=cat, en_key=en_key.lower(),
                    code_value=code_value, kr_value=kr_value,
                    source=source, uploaded_by=current_user.user_id,
                ))
            added += 1
        else:
            if len(parts) < 2:
                skipped += 1
                continue
            en_key = parts[0].strip()
            kr_value = parts[1].strip()
            if not en_key or not kr_value:
                skipped += 1
                continue
            exists = db.query(_Dict).filter(
                _Dict.category == cat,
                _Dict.en_key == en_key.lower(),
                _Dict.code_value.is_(None),
            ).first()
            if exists and not overwrite_b:
                skipped += 1
                continue
            if exists:
                exists.kr_value = kr_value
                exists.source = source
                exists.uploaded_by = current_user.user_id
            else:
                db.add(_Dict(
                    category=cat, en_key=en_key.lower(),
                    kr_value=kr_value,
                    source=source, uploaded_by=current_user.user_id,
                ))
            added += 1
        
        if added % 500 == 0:
            db.commit()
    
    db.commit()
    invalidate_dict_cache()  # v3.3 - 사전 변경됐으니 캐시 무효화
    return {
        "added": added, "skipped": skipped,
        "category": cat,
        "errors": errors_list[:10],
    }


@dict_router.delete("/{dict_id}")
def dict_delete(
    dict_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    from models import DebugDictionary as _Dict
    d = db.query(_Dict).filter(_Dict.id == dict_id).first()
    if not d:
        raise HTTPException(404)
    db.delete(d)
    db.commit()
    invalidate_dict_cache()  # v3.3
    return {"ok": True}


@dict_router.delete("/category/{category}")
def dict_clear_category(
    category: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """카테고리 전체 삭제 (관리자만)."""
    from models import DebugDictionary as _Dict
    if current_user.role != "ADMIN":
        raise HTTPException(403, "관리자만")
    n = db.query(_Dict).filter(_Dict.category == category.upper()).delete()
    db.commit()
    invalidate_dict_cache()  # v3.3
    return {"deleted": n}
