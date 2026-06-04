"""
L-ONE ITOps Platform - Backend Entry Point.

실행:
    uvicorn main:app --host 0.0.0.0 --port 8000 --reload

또는 start.bat / start.sh 더블클릭.
"""
import logging
import os
import sys
from contextlib import asynccontextmanager
from datetime import datetime
from pathlib import Path
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from fastapi.responses import JSONResponse

# ============================================================
# 통합 로깅 시스템 - 본부장님 요청
# ============================================================
# - 콘솔 + 파일 동시 출력
# - 파일은 logs/itops-YYYYMMDD.log 형식
# - 로그 뷰어 화면(/security/logs)에서 조회 가능
# - 에러 발생 시 본부장님이 화면 또는 파일로 확인 가능
LOG_DIR = Path(__file__).resolve().parent / "logs"
LOG_DIR.mkdir(exist_ok=True)
LOG_FILE = LOG_DIR / f"itops-{datetime.now().strftime('%Y%m%d')}.log"

# 모든 print() 도 파일에 함께 기록되도록 stdout 라우팅
class _DualOutput:
    def __init__(self, *streams):
        self.streams = streams
    def write(self, msg):
        for s in self.streams:
            try:
                s.write(msg)
                s.flush()
            except Exception:
                pass
    def flush(self):
        for s in self.streams:
            try: s.flush()
            except: pass

# 파일 로그 핸들러도 등록
_log_file_handle = open(LOG_FILE, "a", encoding="utf-8", buffering=1)
sys.stdout = _DualOutput(sys.__stdout__, _log_file_handle)
sys.stderr = _DualOutput(sys.__stderr__, _log_file_handle)

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
    handlers=[
        logging.StreamHandler(sys.stdout),
        logging.FileHandler(LOG_FILE, encoding="utf-8"),
    ],
)
logger = logging.getLogger("itops")
logger.info(f"📝 로그 파일: {LOG_FILE}")


# ============================================================
# DB 통합 — core.database / SSK schema import 전에 실행
# ssk.db 데이터를 lone_itops.db로 이관하고 SSK용 환경변수 설정
# ============================================================
def _migrate_to_unified_db():
    """
    DB 통합 마이그레이션: ssk.db의 모든 테이블을 lone_itops.db로 이관.
    
    배경 (본부장님 지시):
    - 모든 데이터는 단일 DB (lone_itops.db) 로 관리
    - 이전: itops는 lone_itops.db, SSK는 ssk.db (분리)
    - 통합 후: 둘 다 lone_itops.db
    """
    import sqlite3
    backend_dir = Path(__file__).resolve().parent
    # ★ itops config가 backend/data/lone_itops.db 를 사용하므로 거기로 통합
    data_dir = backend_dir / "data"
    data_dir.mkdir(parents=True, exist_ok=True)
    target = data_dir / "lone_itops.db"
    legacy = data_dir / "ssk.db"

    # 환경변수 — SSK schema.py가 이걸 보고 lone_itops.db를 사용함
    os.environ["ITOPS_DB_PATH"] = str(target)

    if not legacy.exists():
        return  # ssk.db 없으면 통합할 거 없음

    if not target.exists():
        # lone_itops.db 없으면 ssk.db를 그대로 이름 변경 (가장 빠른 통합)
        legacy.rename(target)
        print(f"[DB통합] {legacy.name} → {target.name} 이름 변경 (단일 통합 DB 완성)")
        return

    print(f"[DB통합] ssk.db 발견 — lone_itops.db로 데이터 이관 시작")
    try:
        src = sqlite3.connect(str(legacy))
        dst = sqlite3.connect(str(target))
        src_tables = [r[0] for r in src.execute(
            "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"
        ).fetchall()]
        dst_tables = set(r[0] for r in dst.execute(
            "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"
        ).fetchall())

        moved = 0
        skipped = 0
        for t in src_tables:
            if t in dst_tables:
                cnt_src = src.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0]
                cnt_dst = dst.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0]
                print(f"[DB통합]   ⚠ {t}: 이미 존재 (legacy={cnt_src}건, target={cnt_dst}건) — 스킵")
                skipped += 1
                continue
            create_sql = src.execute(
                f"SELECT sql FROM sqlite_master WHERE type='table' AND name=?", (t,)
            ).fetchone()[0]
            dst.execute(create_sql)
            rows = src.execute(f"SELECT * FROM {t}").fetchall()
            if rows:
                cols = [d[0] for d in src.execute(f"SELECT * FROM {t} LIMIT 0").description]
                placeholders = ",".join("?" * len(cols))
                dst.executemany(
                    f"INSERT INTO {t} ({','.join(cols)}) VALUES ({placeholders})", rows
                )
            for idx in src.execute(
                f"SELECT sql FROM sqlite_master WHERE type='index' AND tbl_name=? AND sql IS NOT NULL", (t,)
            ).fetchall():
                try: dst.execute(idx[0])
                except: pass
            print(f"[DB통합]   ✅ {t} 이관 완료 ({len(rows)}건)")
            moved += 1

        dst.commit()
        src.close()
        dst.close()

        bak = data_dir / "ssk.db.bak"
        if bak.exists(): bak.unlink()
        legacy.rename(bak)
        print(f"[DB통합] ✅ 완료 — 이관 {moved}개 / 스킵 {skipped}개 / 원본 백업 → {bak.name}")
        print(f"[DB통합]    이제 모든 데이터는 lone_itops.db 단일 파일로 관리됩니다")
    except Exception as e:
        print(f"[DB통합] ⚠️ 마이그레이션 실패: {e}")
        print(f"[DB통합]    원본 보존 - 수동 확인 필요")

_migrate_to_unified_db()


def _auto_backup_db():
    """
    백엔드 시작 시 lone_itops.db 자동 백업.
    - backend/data/backups/ 폴더에 일자별 백업
    - 같은 날 재시작 시 시간까지 포함해서 추가 백업
    - 최근 14일치만 유지 (오래된 백업 자동 삭제)
    """
    from datetime import datetime
    import shutil
    backend_dir = Path(__file__).resolve().parent
    db_file = backend_dir / "data" / "lone_itops.db"
    backup_dir = backend_dir / "data" / "backups"

    if not db_file.exists():
        return

    backup_dir.mkdir(parents=True, exist_ok=True)
    today = datetime.now().strftime("%Y%m%d")
    backup_file = backup_dir / f"lone_itops_{today}.db"

    try:
        if backup_file.exists():
            backup_file = backup_dir / f"lone_itops_{today}_{datetime.now().strftime('%H%M%S')}.db"
        shutil.copy2(db_file, backup_file)
        print(f"[자동백업] ✅ {backup_file.name} ({backup_file.stat().st_size//1024}KB)")

        cutoff = datetime.now().timestamp() - (14 * 86400)
        deleted = 0
        for old in backup_dir.glob("lone_itops_*.db"):
            if old.stat().st_mtime < cutoff:
                old.unlink()
                deleted += 1
        if deleted:
            print(f"[자동백업]    오래된 백업 {deleted}개 정리")
    except Exception as e:
        print(f"[자동백업] ⚠️ 실패: {e}")

_auto_backup_db()


def _backfill_virtual_operating():
    """
    가상화서버 운영유무가 NULL인 행이 있으면 일괄 '운영중'으로 보정.
    
    배경: 이전 import 시 운영유무 매핑 누락되어 NULL로 저장된 데이터를
    백엔드 기동 시 1회 보정 (v0.68 import 로직 수정과 함께).
    """
    import sqlite3
    backend_dir = Path(__file__).resolve().parent
    db_file = backend_dir / "data" / "lone_itops.db"
    if not db_file.exists():
        return
    try:
        conn = sqlite3.connect(str(db_file))
        cur = conn.cursor()
        # 가상서버
        n_v = cur.execute(
            "SELECT COUNT(*) FROM assets_virtual WHERE 운영유무 IS NULL OR 운영유무 = ''"
        ).fetchone()[0]
        if n_v > 0:
            cur.execute(
                "UPDATE assets_virtual SET 운영유무 = '운영중' "
                "WHERE 운영유무 IS NULL OR 운영유무 = ''"
            )
            conn.commit()
            print(f"[보정] assets_virtual 운영유무 NULL → '운영중' {n_v}건 일괄 보정")
        conn.close()
    except Exception as e:
        print(f"[보정] 가상서버 운영유무 보정 실패: {e}")

_backfill_virtual_operating()


def _migrate_debug_log_columns():
    """v0.79~v0.81: debug_log_files에 진단 컬럼들 추가."""
    import sqlite3
    backend_dir = Path(__file__).resolve().parent
    db_file = backend_dir / "data" / "lone_itops.db"
    if not db_file.exists():
        return
    try:
        conn = sqlite3.connect(str(db_file))
        cur = conn.cursor()
        rows = cur.execute("SELECT name FROM sqlite_master WHERE type='table' AND name='debug_log_files'").fetchall()
        if not rows:
            conn.close()
            return
        cols = [r[1] for r in cur.execute("PRAGMA table_info(debug_log_files)").fetchall()]
        # v0.79 컬럼
        new_cols = [
            ("primary_service_korean", "VARCHAR(64)"),
            # v0.81 진단 컬럼
            ("line_format_dist", "TEXT"),
            ("guid_systems", "TEXT"),
            ("encoding_info", "VARCHAR(32)"),
            ("line_ending", "VARCHAR(8)"),
            ("has_bom", "VARCHAR(1)"),
            ("skipped_empty", "INTEGER"),
            ("skipped_short", "INTEGER"),
            ("unparsed_lines", "INTEGER"),
            ("unparsed_samples", "TEXT"),
            # v0.94 - 파일 식별 hash
            ("file_hash", "VARCHAR(16)"),
        ]
        added = []
        for name, type_ in new_cols:
            if name not in cols:
                cur.execute(f"ALTER TABLE debug_log_files ADD COLUMN {name} {type_}")
                added.append(name)
        if added:
            conn.commit()
            print(f"[마이그레이션] debug_log_files에 컬럼 {len(added)}개 추가: {', '.join(added)}")
        conn.close()
    except Exception as e:
        print(f"[마이그레이션] debug_log 실패: {e}")

_migrate_debug_log_columns()


def _migrate_v14_fix_sql_dup():
    """v2.1 fix: 모든 자손 op 범위 제외 (직계뿐 아니라).
    
    이전(v1.4): 직계 자식 범위만 제외 → d2 → 중간 → d3 구조에서 d3 SQL이 d2에 남음
    이후(v2.1): 모든 자손 LOGICAL 범위 제외 → SQL은 가장 깊은 op에만 표시
    재계산 idempotent.
    """
    try:
        import sqlite3
        import json as _json
        import os
        db_path = os.path.join(os.path.dirname(__file__), "data", "lone_itops.db")
        if not os.path.exists(db_path): return
        
        conn = sqlite3.connect(db_path)
        cur = conn.cursor()
        
        cur.execute("SELECT name FROM sqlite_master WHERE type='table' AND name='debug_log_operation'")
        if not cur.fetchone():
            conn.close()
            return
        
        cur.execute("SELECT DISTINCT file_id FROM debug_log_operation")
        file_ids = [r[0] for r in cur.fetchall()]
        if not file_ids:
            conn.close()
            return
        
        total_fixed = 0
        for fid in file_ids:
            cur.execute("""
                SELECT id, seq, parent_seq, start_line, end_line, related_query_ids
                FROM debug_log_operation WHERE file_id = ?
            """, (fid,))
            ops = [{"id": r[0], "seq": r[1], "parent_seq": r[2],
                    "start_line": r[3], "end_line": r[4],
                    "related_query_ids": r[5]} for r in cur.fetchall()]
            
            cur.execute("SELECT seq, line_no FROM debug_log_query WHERE file_id = ?", (fid,))
            queries = [{"seq": r[0], "line_no": r[1]} for r in cur.fetchall()]
            
            for o in ops:
                if not (o["start_line"] and o["end_line"]): continue
                # v2.1: 모든 자손 범위 (BFS)
                descendant_ranges = []
                stack = [o["seq"]]
                visited = set()
                while stack:
                    cur_seq = stack.pop()
                    if cur_seq in visited: continue
                    visited.add(cur_seq)
                    for c in ops:
                        if c["parent_seq"] == cur_seq:
                            if c["start_line"] and c["end_line"]:
                                descendant_ranges.append((c["start_line"], c["end_line"]))
                            stack.append(c["seq"])
                
                new_related = []
                for q in queries:
                    ln = q["line_no"]
                    if not ln: continue
                    if not (o["start_line"] <= ln <= o["end_line"]): continue
                    if any(cs <= ln <= ce for cs, ce in descendant_ranges): continue
                    new_related.append(q["seq"])
                
                old_str = o["related_query_ids"]
                new_str = _json.dumps(new_related) if new_related else None
                if old_str != new_str:
                    cur.execute("UPDATE debug_log_operation SET related_query_ids = ? WHERE id = ?",
                                (new_str, o["id"]))
                    total_fixed += 1
        
        if total_fixed > 0:
            conn.commit()
            print(f"[마이그레이션 v2.1] 부모/자손 SQL 중복 정리: {total_fixed}개 op 갱신")
        conn.close()
    except Exception as e:
        print(f"[마이그레이션 v2.1] 실패: {e}")

_migrate_v14_fix_sql_dup()


from core.config import get_settings
from core.database import init_db, SessionLocal
from core.auth import hash_password, ROLE_ADMIN
from models import User
from api import (
    auth_router, user_router, asset_router,
    circuit_router, import_router, audit_router,
    security_router, auto_collect_router,
    data_model_router, debug_log_router,
    system_settings_router, advisor_router,  # v3.25.0
    query_tuning_router,  # v3.25.8
    mdd_router,  # v3.26.0 - MDD/Flow/Index advisor - AI 쿼리 튜닝
    rack_router,  # v3.26.3_hotfix_040 - 전산실 실장도
)


settings = get_settings()


def ensure_initial_admin():
    """최초 1회: admin 계정이 없으면 생성."""
    db = SessionLocal()
    try:
        if db.query(User).count() == 0:
            admin_id, admin_pw = settings.initial_admin
            user = User(
                user_id=admin_id,
                name="시스템 관리자",
                email="admin@lottecap.local",
                password_hash=hash_password(admin_pw),
                role=ROLE_ADMIN,
                team=None,
                is_active=True,
            )
            db.add(user)
            db.commit()
            print("=" * 70)
            print(f"  ✅ 최초 관리자 계정 생성됨")
            print(f"     ID  : {admin_id}")
            print(f"     PW  : {admin_pw}")
            print(f"     ⚠️  로그인 후 즉시 비밀번호를 변경해주세요.")
            print("=" * 70)
    finally:
        db.close()


@asynccontextmanager
async def lifespan(app: FastAPI):
    # 기동시
    print(f"🚀 {settings.app_name} v{settings.app_version} starting...")
    # data 디렉토리 보장
    for d in ("postgres", "uploads", "exports"):
        Path(__file__).resolve().parent.parent.joinpath("data", d).mkdir(parents=True, exist_ok=True)

    # DB 통합은 이미 모듈 로드 시점에 처리됨 (SSK import 전에 환경변수 설정 필요)
    init_db()
    # 자동 마이그레이션 (스키마 변경 자동 적용)
    from core.database import engine
    from core.migrations import run_migrations
    run_migrations(engine)
    ensure_initial_admin()
    
    # v3.25.0 - 신규 테이블 (system_settings, advisor_findings, advisor_feedback,
    # advisor_usage_stats) + 초기 설정값 자동 등록
    try:
        from core.database import Base
        from models import SystemSetting, DEFAULT_SETTINGS  # 신규 import 트리거
        Base.metadata.create_all(bind=engine)  # 누락 테이블만 생성 (있으면 skip)
        # 초기 설정값 insert
        with SessionLocal() as _db:
            existing = {s.key for s in _db.query(SystemSetting).all()}
            added = 0
            for d in DEFAULT_SETTINGS:
                if d["key"] not in existing:
                    _db.add(SystemSetting(
                        key=d["key"], value=d["value"], description=d["description"],
                    ))
                    added += 1
            if added:
                _db.commit()
                print(f"✅ v3.25.0 system_settings 초기값 {added}건 등록")
            else:
                print(f"✅ v3.25.0 신규 테이블 확인 완료 (system_settings 기존)")
    except Exception as e:
        print(f"⚠️ v3.25.0 마이그레이션 실패: {e}")

    # SSK DB 초기화 (SSK 백엔드의 startup 이벤트에 해당)
    try:
        from ssk_backend.db.schema import init_db as ssk_init_db
        ssk_init_db()
        print("✅ SSK DB 초기화 완료 (findings, scan_jobs, assets 등)")
    except Exception as e:
        print(f"⚠️ SSK DB 초기화 실패: {e}")
    print(f"✅ {settings.app_name} ready. http://localhost:{settings.get('server','backend_port',default=8000)}/docs")
    yield
    # 종료시
    print(f"👋 {settings.app_name} shutting down.")


app = FastAPI(
    title=settings.app_name,
    version=settings.app_version,
    description="롯데캐피탈 IT통합운영 플랫폼 - 정보보호/IT개발/IT시스템기획",
    lifespan=lifespan,
)

# CORS - 사내 IP 대역 모두 허용 (regex)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_origin_regex=settings.cors_origin_regex or None,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# v0.94 - API 응답 캐시 비활성화 (브라우저 캐싱 방지)
# 디버그 로그처럼 매번 다른 파일을 업로드하는 경우 stale 응답이 보이지 않도록
@app.middleware("http")
async def no_cache_api(request: Request, call_next):
    response = await call_next(request)
    if request.url.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
        response.headers["Pragma"] = "no-cache"
        response.headers["Expires"] = "0"
    return response

# ============================================================
# 모든 요청 / 에러 자동 로깅 - 본부장님이 화면에서 즉시 확인 가능
# ============================================================
@app.middleware("http")
async def log_requests(request: Request, call_next):
    try:
        response = await call_next(request)
        # 4xx, 5xx 응답만 로깅 (성공은 너무 많아서 스킵)
        if response.status_code >= 400:
            logger.warning(
                f"  HTTP {response.status_code} {request.method} {request.url.path}"
                f" (client={request.client.host if request.client else 'unknown'})"
            )
        return response
    except Exception as e:
        logger.error(f"❌ {request.method} {request.url.path} 예외: {e}", exc_info=True)
        raise


# ============================================================
# itops 자체 로그 API (정보보호 → 시스템 → 로그 뷰어 화면용)
# ============================================================
# SSK도 /api/logs를 가지고 있지만 우선순위가 itops 미만일 때를 대비해
# itops 자체 로그 조회 API를 노출. SSK 로그와 itops 로그 모두 조회 가능.
@app.get("/api/itops/logs", tags=["logs"])
def get_itops_logs(lines: int = 500, level: str = ""):
    """
    itops 백엔드 로그 조회 (오늘자).
    - lines: 마지막 N줄 (기본 500)
    - level: 필터 (ERROR, WARNING, INFO 등)
    """
    if not LOG_FILE.exists():
        return {"file": str(LOG_FILE), "lines": [], "total": 0}
    try:
        with open(LOG_FILE, "r", encoding="utf-8", errors="replace") as f:
            all_lines = f.readlines()
        # 필터
        if level:
            all_lines = [ln for ln in all_lines if f"[{level.upper()}]" in ln or level.upper() in ln]
        # 마지막 N줄
        tail = all_lines[-lines:] if len(all_lines) > lines else all_lines
        return {
            "file": str(LOG_FILE),
            "lines": [ln.rstrip("\n") for ln in tail],
            "total": len(all_lines),
            "showing": len(tail),
        }
    except Exception as e:
        return {"error": str(e), "file": str(LOG_FILE)}


@app.get("/api/itops/logs/files", tags=["logs"])
def list_log_files():
    """logs/ 폴더의 모든 로그 파일 목록"""
    if not LOG_DIR.exists():
        return []
    files = []
    for f in sorted(LOG_DIR.glob("itops-*.log"), reverse=True):
        try:
            files.append({
                "name": f.name,
                "path": str(f),
                "size_kb": round(f.stat().st_size / 1024, 1),
                "modified": datetime.fromtimestamp(f.stat().st_mtime).isoformat(),
            })
        except Exception:
            pass
    return files


@app.get("/api/itops/health-detail", tags=["logs"])
def health_detail():
    """본부장님이 시스템 상태 한눈에 볼 수 있는 진단 API"""
    from pathlib import Path as _P
    ssk_be = _P(__file__).resolve().parent / "ssk_backend"
    ssk_root = _P(__file__).resolve().parent.parent / "ssk_root"

    # SSK 라우트 흡수 여부 확인
    ssk_routes_count = 0
    for route in app.router.routes:
        path = getattr(route, "path", "")
        # SSK 특유의 경로 (itops에 없는 것)
        if path in ("/api/dashboard", "/api/findings", "/api/scan/history", "/api/my-ip"):
            ssk_routes_count += 1

    return {
        "app_name": settings.app_name,
        "version": settings.app_version,
        "ssk_backend_folder": str(ssk_be),
        "ssk_backend_exists": ssk_be.exists(),
        "ssk_root_folder": str(ssk_root),
        "ssk_root_exists": ssk_root.exists(),
        "ssk_config_exists": (ssk_root / "config.json").exists(),
        "ssk_routes_absorbed": ssk_routes_count >= 4,
        "ssk_indicator_routes_found": ssk_routes_count,
        "ssk_status": _ssk_status,  # ★ 누락 모듈, 에러 메시지 포함
        "log_file": str(LOG_FILE),
        "log_file_exists": LOG_FILE.exists(),
        "total_routes": len(app.router.routes),
    }


# ============================================================
# 롯데캐피탈 본부/부서 일괄 시드 API
# ============================================================
# 본부장님 지시: 본부장님 PC SSK DB가 비어있을 때
# /api/itops/seed/lottecap 한 번 호출로 본부 14개 + 부서 83개 자동 등록
LOTTECAP_DIVISIONS = [
    "AI Biz TF", "Auto본부", "ContactCenter", "Corporate본부",
    "Global사업", "IT본부", "Lease본부", "Medical리스",
    "RM본부", "Retail본부", "Risk관리",
    "경영전략본부", "경영지원본부", "신용관리본부",
]

LOTTECAP_DEPARTMENTS = [
    # (부서명, 소속본부명)
    ("AI Biz TF팀", "AI Biz TF"),
    ("Auto본부", "Auto본부"), ("Auto대구센타", "Auto본부"), ("Auto부산센타", "Auto본부"),
    ("오토기획팀", "Auto본부"), ("오토심사팀", "Auto본부"),
    ("오토영업1팀", "Auto본부"), ("오토영업2팀", "Auto본부"), ("오토지원팀", "Auto본부"),
    ("ContactCenter", "ContactCenter"), ("고객관리팀", "ContactCenter"),
    ("Corporate본부", "Corporate본부"), ("Corporate기획팀", "Corporate본부"),
    ("Corporate영업1팀", "Corporate본부"), ("Corporate영업2팀", "Corporate본부"),
    ("Corporate영업3팀", "Corporate본부"), ("Corporate영업4팀", "Corporate본부"),
    ("채널영업팀", "Corporate본부"),
    ("Global사업팀", "Global사업"),
    ("IT본부", "IT본부"), ("IT감리팀", "IT본부"),
    ("IT개발1팀", "IT본부"), ("IT개발2팀", "IT본부"),
    ("IT개발3팀", "IT본부"), ("IT개발4팀", "IT본부"),
    ("IT시스템기획팀", "IT본부"), ("IT채널개발팀", "IT본부"),
    ("디지털채널팀", "IT본부"), ("정보보호팀", "IT본부"),
    ("Lease본부", "Lease본부"), ("Vendor리스팀", "Lease본부"),
    ("공공리스팀", "Lease본부"), ("리스운영팀", "Lease본부"),
    ("산업리스팀", "Lease본부"),
    ("Medical리스팀", "Medical리스"),
    ("RM본부", "RM본부"),
    ("Retail본부", "Retail본부"), ("Retail Direct영업팀", "Retail본부"),
    ("Retail기획팀", "Retail본부"), ("Retail상품개발팀", "Retail본부"),
    ("Retail심사팀", "Retail본부"), ("Retail영업지원팀", "Retail본부"),
    ("Retail영업팀", "Retail본부"),
    ("동대문론센타", "Retail본부"), ("부산론센타", "Retail본부"),
    ("부산영업팀", "Retail본부"), ("상계론센타", "Retail본부"),
    ("수원론센타", "Retail본부"),
    ("Risk관리팀", "Risk관리"), ("리스크관리팀", "Risk관리"),
    ("경영전략본부", "경영전략본부"), ("IR전략TF팀", "경영전략본부"),
    ("가치창조팀", "경영전략본부"), ("경영혁신팀", "경영전략본부"),
    ("자산관리팀", "경영전략본부"), ("자산운영팀", "경영전략본부"),
    ("전략기획팀", "경영전략본부"),
    ("경영지원본부", "경영지원본부"), ("금융소비자보호 담당임원", "경영지원본부"),
    ("소비자보호팀", "경영지원본부"), ("안전관리팀", "경영지원본부"),
    ("윤리경영팀", "경영지원본부"), ("인사팀", "경영지원본부"),
    ("임원실(관리)", "경영지원본부"), ("임원실(사외이사)", "경영지원본부"),
    ("자금팀", "경영지원본부"), ("준법감시인", "경영지원본부"),
    ("준법경영팀", "경영지원본부"), ("총무팀", "경영지원본부"),
    ("회계팀", "경영지원본부"),
    ("신용관리본부", "신용관리본부"),
    ("대구컬렉션센타", "신용관리본부"), ("대전컬렉션센타", "신용관리본부"),
    ("부산컬렉션센타", "신용관리본부"), ("서울컬렉션센타", "신용관리본부"),
    ("신용분석1팀", "신용관리본부"), ("신용분석2팀", "신용관리본부"),
    ("심사팀", "신용관리본부"), ("컬렉션관리팀", "신용관리본부"),
    ("컬렉션기획팀", "신용관리본부"), ("컬렉션분석TF팀", "신용관리본부"),
    ("컬렉션운영1팀", "신용관리본부"), ("컬렉션운영2팀", "신용관리본부"),
]


@app.post("/api/itops/seed/lottecap", tags=["seed"])
def seed_lottecap_org():
    """
    롯데캐피탈 조직(본부 14개 + 부서 83개)을 SSK DB에 일괄 등록.
    이미 있는 항목은 스킵 (idempotent - 여러 번 호출 안전).
    """
    # SSK 라우트 흡수 됐는지 확인
    if not _ssk_status.get("absorbed"):
        return {"ok": False, "error": "SSK 라우트가 흡수되지 않았습니다. 먼저 SSK 통합을 완료하세요."}

    # SSK DB 직접 사용 (HTTP 호출 안 거치고 바로 DB 조작)
    try:
        from ssk_backend.db.schema import SessionLocal as SskSession
        from ssk_backend.db import schema as ssk_schema
    except Exception as e:
        return {"ok": False, "error": f"SSK DB 모듈 로드 실패: {e}"}

    Division = getattr(ssk_schema, "Division", None) or getattr(ssk_schema, "Divisions", None)
    Department = getattr(ssk_schema, "Department", None) or getattr(ssk_schema, "Departments", None)

    if Division is None or Department is None:
        return {"ok": False, "error": f"SSK DB에 Division/Department 모델 없음 (찾은 것: Division={Division}, Department={Department})"}

    db = SskSession()
    try:
        # 1. 기존 본부 조회
        existing_divs = {d.name: d.id for d in db.query(Division).all()}

        # 2. 본부 추가
        div_added = 0
        div_skipped = 0
        for name in LOTTECAP_DIVISIONS:
            if name in existing_divs:
                div_skipped += 1
                continue
            new_div = Division(name=name)
            db.add(new_div)
            db.flush()  # ID 생성
            existing_divs[name] = new_div.id
            div_added += 1
        if div_added > 0:
            db.commit()

        # 3. 기존 부서 조회
        existing_depts = {d.name for d in db.query(Department).all()}

        # 4. 부서 추가
        dept_added = 0
        dept_skipped = 0
        dept_failed = 0
        for dept_name, div_name in LOTTECAP_DEPARTMENTS:
            if dept_name in existing_depts:
                dept_skipped += 1
                continue
            div_id = existing_divs.get(div_name)
            if not div_id:
                dept_failed += 1
                continue
            new_dept = Department(name=dept_name, division_id=div_id)
            db.add(new_dept)
            dept_added += 1
        if dept_added > 0:
            db.commit()

        return {
            "ok": True,
            "divisions": {
                "added": div_added,
                "skipped_existing": div_skipped,
                "total_target": len(LOTTECAP_DIVISIONS),
            },
            "departments": {
                "added": dept_added,
                "skipped_existing": dept_skipped,
                "failed": dept_failed,
                "total_target": len(LOTTECAP_DEPARTMENTS),
            },
            "message": f"본부 {div_added}개 / 부서 {dept_added}개 신규 등록 완료. 자산 등록 화면 새로고침하면 드롭다운에 표시됩니다.",
        }
    except Exception as e:
        db.rollback()
        import traceback
        return {"ok": False, "error": f"{type(e).__name__}: {e}", "traceback": traceback.format_exc()}
    finally:
        db.close()


@app.get("/api/itops/seed/status", tags=["seed"])
def seed_status():
    """현재 본부/부서/사용자 등록 현황 조회"""
    if not _ssk_status.get("absorbed"):
        return {"ok": False, "error": "SSK 라우트가 흡수되지 않았습니다."}

    try:
        from ssk_backend.db.schema import SessionLocal as SskSession
        from ssk_backend.db import schema as ssk_schema
    except Exception as e:
        return {"ok": False, "error": f"SSK DB 로드 실패: {e}"}

    Division = getattr(ssk_schema, "Division", None) or getattr(ssk_schema, "Divisions", None)
    Department = getattr(ssk_schema, "Department", None) or getattr(ssk_schema, "Departments", None)
    User = getattr(ssk_schema, "SystemUser", None) or getattr(ssk_schema, "User", None)

    db = SskSession()
    try:
        return {
            "ok": True,
            "divisions_count": db.query(Division).count() if Division else -1,
            "departments_count": db.query(Department).count() if Department else -1,
            "users_count": db.query(User).count() if User else -1,
            "target_divisions": len(LOTTECAP_DIVISIONS),
            "target_departments": len(LOTTECAP_DEPARTMENTS),
        }
    except Exception as e:
        return {"ok": False, "error": str(e)}
    finally:
        db.close()


# 라우터 등록
app.include_router(auth_router.router)
app.include_router(user_router.router)
app.include_router(asset_router.router)
app.include_router(circuit_router.router)
app.include_router(import_router.router)
app.include_router(audit_router.router)
app.include_router(security_router.router)
app.include_router(auto_collect_router.router)
app.include_router(data_model_router.router)
app.include_router(debug_log_router.router)
app.include_router(debug_log_router.dict_router)  # v0.99 - 디버그 사전
# v3.25.0 - AI 분석 + 시스템 설정
app.include_router(system_settings_router.router)
app.include_router(advisor_router.router)
app.include_router(query_tuning_router.router)  # v3.25.8
app.include_router(rack_router.router)  # v3.26.3_hotfix_040 - 전산실 실장도
app.include_router(mdd_router.router)  # v3.26.0
app.include_router(mdd_router.ns_router)  # v3.26.0


# ============================================================
# SecurityScanKit 통합 - SSK 백엔드 통째로 흡수
# ============================================================
# 본부장님 결정(B): itops 단일 프로세스로 SSK 백엔드 통합.
# SSK 코드는 한 줄도 변경하지 않음. 환경변수 SSK_ROOT만 설정해서
# config.json 위치를 itops 트리 안의 ssk_root/로 지정.
#
# SSK app 객체를 import 한 뒤, 거기 등록된 모든 라우트(@app.get/post 등)를
# itops main app에 그대로 옮겨서 등록. 미들웨어/lifespan은 SSK 단독 실행 시에만
# 필요한 것이므로 itops 통합 모드에선 라우트만 흡수.
import os
import sys
from pathlib import Path as _Path

_ssk_root = _Path(__file__).resolve().parent.parent / "ssk_root"
_ssk_backend = _Path(__file__).resolve().parent / "ssk_backend"

# SSK 통합 결과 (health-detail API에서 사용)
_ssk_status = {
    "absorbed": False,
    "absorbed_count": 0,
    "missing_modules": [],
    "error": None,
    "traceback": None,
    "import_attempts": 0,
}


def _absorb_ssk_routes():
    """SSK FastAPI app의 라우트들을 itops app에 흡수."""
    print()
    print("=" * 70)
    print("[SSK] SecurityScanKit 백엔드 통합 시작")
    print("=" * 70)

    print(f"[SSK] ssk_backend 경로 점검: {_ssk_backend}")
    if not _ssk_backend.exists():
        print(f"[SSK] ❌❌❌ ssk_backend 폴더 없음!!! ❌❌❌")
        print(f"[SSK]    경로: {_ssk_backend}")
        print(f"[SSK]    조치: itops-v0.31-FULL.tar.gz 패키지를 다시 풀어주세요.")
        print(f"[SSK]    backend/ssk_backend/ 폴더가 존재해야 합니다.")
        print("=" * 70)
        return

    print(f"[SSK] ✅ ssk_backend 폴더 존재")

    # ssk_backend/main.py 점검
    ssk_main_py = _ssk_backend / "main.py"
    if not ssk_main_py.exists():
        print(f"[SSK] ❌ ssk_backend/main.py 없음: {ssk_main_py}")
        print("=" * 70)
        return
    print(f"[SSK] ✅ ssk_backend/main.py 존재")

    # ssk_root 점검
    print(f"[SSK] ssk_root 경로 점검: {_ssk_root}")
    if not _ssk_root.exists():
        print(f"[SSK] ⚠ ssk_root 폴더 없음 - 자동 생성")
        _ssk_root.mkdir(parents=True, exist_ok=True)
        (_ssk_root / "reports").mkdir(exist_ok=True)
        (_ssk_root / "data").mkdir(exist_ok=True)

    config_path = _ssk_root / "config.json"
    if not config_path.exists():
        print(f"[SSK] ❌ ssk_root/config.json 없음!!!")
        print(f"[SSK]    경로: {config_path}")
        print(f"[SSK]    조치: itops-v0.31-FULL.tar.gz 다시 풀어주세요.")
        print("=" * 70)
        return
    print(f"[SSK] ✅ ssk_root/config.json 존재")

    # SSK_ROOT 환경변수 설정 (config_loader가 사용)
    os.environ["SSK_ROOT"] = str(_ssk_root)
    print(f"[SSK] SSK_ROOT 환경변수 설정: {_ssk_root}")

    # SSK 백엔드를 sys.path에 추가
    sys.path.insert(0, str(_ssk_backend))

    # SSK 모듈 import 시도 — 누락 모듈을 한 번에 모두 찾아서 안내
    print(f"[SSK] ssk_backend.main import 시도...")

    # 1단계: SSK가 import하는 외부 모듈을 미리 점검 (find_spec)
    # 가짜 모듈 만들지 않고 진짜 누락 모듈만 정확히 찾음
    import importlib.util
    SSK_REQUIRED_MODULES = [
        "fastapi", "uvicorn", "aiohttp", "pydantic", "multipart",
        "sqlalchemy", "openpyxl", "reportlab", "urllib3",
    ]
    missing_modules = []
    for mod_name in SSK_REQUIRED_MODULES:
        spec = importlib.util.find_spec(mod_name)
        if spec is None:
            missing_modules.append(mod_name)

    if missing_modules:
        # 전역 status에 기록
        _ssk_status["missing_modules"] = missing_modules
        _ssk_status["error"] = f"의존성 부족: {', '.join(missing_modules)}"

        print(f"[SSK] ❌❌❌ 의존성 부족 — {len(missing_modules)}개 모듈 누락 ❌❌❌")
        for m in missing_modules:
            print(f"[SSK]    - {m}")
        print(f"[SSK] ")
        print(f"[SSK] ★★★ 즉시 해결 (한 번에 모두 설치) ★★★")
        print(f"[SSK]   cd D:\\project\\itops\\backend")
        print(f"[SSK]   venv\\Scripts\\activate")
        print(f"[SSK]   pip install -r ssk_backend\\requirements.txt")
        print(f"[SSK] ")
        print(f"[SSK]   또는 누락 모듈 직접:")
        print(f"[SSK]   pip install " + " ".join(missing_modules))
        print(f"[SSK] ")
        print(f"[SSK]   설치 후 백엔드 완전 재시작:")
        print(f"[SSK]     uvicorn main:app --host 0.0.0.0 --port 8000")
        print("=" * 70)
        return

    # 2단계: 실제 import 시도
    print(f"[SSK] ✅ 모든 의존성 OK ({len(SSK_REQUIRED_MODULES)}개 모듈)")
    _ssk_status["import_attempts"] = 1
    try:
        # 캐시된 import 무효화
        for mod in list(sys.modules.keys()):
            if mod.startswith("ssk_backend"):
                del sys.modules[mod]
        from ssk_backend import main as ssk_main
        print(f"[SSK] ✅ ssk_backend.main import 성공")
    except ModuleNotFoundError as e:
        # SSK_REQUIRED_MODULES에 없는 다른 모듈 누락
        _ssk_status["missing_modules"] = [e.name] if e.name else []
        _ssk_status["error"] = f"추가 의존성 부족: {e.name}"
        print(f"[SSK] ❌❌❌ 추가 의존성 부족: {e.name} ❌❌❌")
        print(f"[SSK]    pip install {e.name}")
        print("=" * 70)
        return
    except Exception as e:
        # ModuleNotFoundError 외 진짜 에러 → traceback 전체 기록
        import traceback
        tb_str = traceback.format_exc()
        print(f"[SSK] ❌❌❌ import 실패 (의존성 외 에러) ❌❌❌")
        print(f"[SSK]    예외: {type(e).__name__}: {e}")
        print("[SSK] === Traceback ===")
        print(tb_str)
        print("=" * 70)
        # 화면 진단에 노출
        _ssk_status["error"] = f"{type(e).__name__}: {e}"
        _ssk_status["traceback"] = tb_str
        return

    ssk_app = ssk_main.app
    print(f"[SSK] SSK app 객체: {ssk_app}")
    print(f"[SSK] SSK app routes 개수: {len(ssk_app.routes)}")

    # 라우트 흡수 — SSK 라우트를 itops 라우트보다 앞쪽에 끼워넣어 우선 매칭되게 함
    # (FastAPI는 먼저 등록된 라우트가 우선 매칭됨)
    absorbed = 0
    skipped = 0
    ssk_routes_to_add = []
    for route in ssk_app.routes:
        path = getattr(route, "path", "")
        if path in ("/docs", "/openapi.json", "/redoc", "/favicon.ico"):
            skipped += 1
            continue
        if path.startswith("/static"):
            skipped += 1
            continue
        if path in ("/", "/health"):
            skipped += 1
            continue
        ssk_routes_to_add.append(route)
        absorbed += 1

    # ★ 핵심 1: SSK 라우트를 app.routes 앞쪽에 prepend
    # /api/assets, /api/dashboard 등 SSK 단독 경로가 정상 동작하도록
    app.router.routes = ssk_routes_to_add + app.router.routes

    # ★ 핵심 2: itops asset_router / circuit_router 등 itops 자체 라우트를
    # SSK 가변 경로(/api/assets/{asset_id}) 앞으로 끌어올림
    #
    # SSK도 /api/assets/* 경로를 가지고 있으므로 path prefix만으로는 구분 불가.
    # endpoint 함수의 모듈 경로로 itops 라우트만 식별.
    static_routes_lifted = []
    routes_keep = []
    for route in app.router.routes:
        path = getattr(route, "path", "")
        endpoint = getattr(route, "endpoint", None)
        # endpoint 함수의 모듈 경로 - itops는 "api.xxx_router", SSK는 "ssk_backend.xxx"
        module = getattr(endpoint, "__module__", "") if endpoint else ""
        is_itops_module = module.startswith("api.") or module == "main"
        is_ssk_module = module.startswith("ssk_backend")

        # itops 모듈이고 /api/assets/* 또는 /api/circuits 등 SSK와 충돌하는 prefix면 우선 배치
        is_conflict_prefix = (
            path.startswith("/api/assets/") or
            path == "/api/circuits" or
            path.startswith("/api/circuits/") or
            path.startswith("/api/auto-collect") or
            path.startswith("/api/import/")
        )

        if is_itops_module and is_conflict_prefix:
            static_routes_lifted.append(route)
        else:
            routes_keep.append(route)

    # itops 자체 라우트를 다시 맨 앞에 prepend (SSK 가변 경로보다 우선)
    app.router.routes = static_routes_lifted + routes_keep

    print(f"[SSK] ✅ itops 자체 라우트 {len(static_routes_lifted)}개를 SSK 가변 경로 앞으로 우선 배치")
    for route in static_routes_lifted[:8]:
        methods = list(getattr(route, 'methods', set()) or [])
        print(f"[SSK]    - {methods[0] if methods else '?'} {getattr(route, 'path', '')}")
    if len(static_routes_lifted) > 8:
        print(f"[SSK]    ... 외 {len(static_routes_lifted)-8}개")

    # 전역 status 업데이트 (health-detail API에서 노출)
    _ssk_status["absorbed"] = True
    _ssk_status["absorbed_count"] = absorbed
    _ssk_status["missing_modules"] = []
    _ssk_status["error"] = None

    print(f"[SSK] ✅✅✅ {absorbed}개 라우트 흡수 완료 (스킵 {skipped}개) ✅✅✅")
    print(f"[SSK]    → SSK 라우트는 itops보다 우선 매칭")
    print(f"[SSK]    → 단, itops 정적 경로(summary/eos 등)는 SSK 가변보다 더 우선")
    print("=" * 70)
    print()


_absorb_ssk_routes()


@app.get("/")
def root():
    return {
        "name": settings.app_name,
        "version": settings.app_version,
        "docs": "/docs",
        "modules": {
            "security": "정보보호 (W5에서 SecurityScanKit 흡수)",
            "dev": "IT개발 (2단계)",
            "ops": "IT시스템기획 (현재 1단계)",
        },
    }


@app.get("/health")
def health():
    return {"status": "ok"}


# Frontend 정적파일 서빙 (사내서버 배포 시 사용)
frontend_dist = Path(__file__).resolve().parent.parent / "frontend" / "dist"
if frontend_dist.exists():
    app.mount("/app", StaticFiles(directory=str(frontend_dist), html=True), name="frontend")


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(
        "main:app",
        host=settings.get("server", "backend_host", default="0.0.0.0"),
        port=int(settings.get("server", "backend_port", default=8000)),
        reload=settings.debug,
    )
