"""
간단한 자동 마이그레이션 모듈.

SQLAlchemy의 metadata.create_all()은 기존 테이블에 컬럼을 추가하지 않음.
운영 환경에서 Alembic까지 도입하기 전, 이 단순 헬퍼로 누락 컬럼만 추가.

사용법:
    init_db() 직후 호출:
        ensure_columns(engine, "physical_servers", [
            ("open_ports", "TEXT"),
            ("open_ports_scanned_at", "DATETIME"),
        ])

특징:
- SQLite/PostgreSQL 모두 지원 (정보 스키마 다르므로 분기)
- 컬럼이 이미 있으면 skip
- 실패 시 경고만 출력 (서비스 기동 자체는 막지 않음)
"""
from sqlalchemy import inspect, text
from sqlalchemy.engine import Engine
from typing import List, Tuple


def ensure_columns(engine: Engine, table_name: str, columns: List[Tuple[str, str]]) -> List[str]:
    """누락된 컬럼만 ALTER TABLE ADD COLUMN으로 추가.

    Args:
        engine: SQLAlchemy Engine
        table_name: 대상 테이블명
        columns: [(컬럼명, SQL 타입), ...]

    Returns:
        실제로 추가된 컬럼명 리스트
    """
    added: List[str] = []
    try:
        inspector = inspect(engine)
        if table_name not in inspector.get_table_names():
            return added

        existing = {c["name"] for c in inspector.get_columns(table_name)}
        for col_name, col_type in columns:
            if col_name in existing:
                continue
            try:
                with engine.begin() as conn:
                    # SQLite와 PostgreSQL 모두 지원하는 가장 단순한 형태
                    # 컬럼명에 한글이 들어가면 따옴표 필요
                    conn.execute(text(
                        f'ALTER TABLE "{table_name}" ADD COLUMN "{col_name}" {col_type}'
                    ))
                added.append(col_name)
                print(f"  [migrate] {table_name} 에 컬럼 추가: {col_name} ({col_type})")
            except Exception as e:
                print(f"  [migrate] WARN: {table_name}.{col_name} 추가 실패 - {e}")
    except Exception as e:
        print(f"[migrate] {table_name} 점검 실패: {e}")
    return added


def run_migrations(engine: Engine) -> None:
    """itops 전체 자동 마이그레이션. 새 컬럼 추가 시 여기에 정의."""
    asset_tables = [
        "assets_physical",
        "assets_virtual",
        "assets_network",
        "assets_storage",
        "assets_etc",
        "assets_idle",
        "asset_databases",
    ]

    # W7-1+: 자동수집 포트 컬럼 (모든 자산 테이블에 공통)
    port_columns = [
        ("open_ports", "TEXT"),
        ("open_ports_scanned_at", "DATETIME"),
    ]

    total = 0
    for tbl in asset_tables:
        added = ensure_columns(engine, tbl, port_columns)
        total += len(added)
    
    # v3.18 - 디버그 분석 캐시 컬럼 (Phase-I/II/III JSON)
    debug_log_cache_columns = [
        ("phase1_cache", "TEXT"),
        ("phase2_cache", "TEXT"),
        ("phase3_cache", "TEXT"),
        ("cache_version", "VARCHAR(8)"),
        ("cache_built_at", "DATETIME"),
        ("analysis_status", "VARCHAR(16)"),
        ("analysis_error", "TEXT"),
    ]
    added = ensure_columns(engine, "debug_log_files", debug_log_cache_columns)
    total += len(added)
    
    # v3.21/22 - data_model_meta 스키마 전면 변경 (테이블 단위 → 컬럼+담당자 통합)
    # DROP 후 SQLAlchemy create_all로 재생성
    dropped = _migrate_data_model_meta_v321(engine)
    
    # v3.22.1 - DROP된 테이블이 있으면 create_all로 새 스키마 재생성
    # init_db()의 create_all()이 시작 시점에 실행되지만, 그건 마이그레이션 *전*이라
    # 옛 스키마가 그대로 남아있던 상태를 본 것. 마이그레이션 후 다시 create_all 필요.
    if dropped:
        try:
            from core.database import Base
            from models import data_model_meta as _dmm  # noqa: F401 - register 위해
            Base.metadata.create_all(bind=engine)
            print("[migrate] data_model_meta 새 스키마로 재생성 완료")
        except Exception as e:
            print(f"[migrate] create_all 실패: {e}")

    if total > 0:
        print(f"[migrate] 총 {total}개 컬럼 추가 완료")
    else:
        print(f"[migrate] 모든 컬럼 정상 (스키마 변경 없음)")


def _migrate_data_model_meta_v321(engine: Engine) -> bool:
    """v3.21/22 - data_model_meta 컬럼 단위로 재구성.
    
    v3.21: 컬럼 단위 13컬럼 (담당자/암호화 제거)
    v3.22: 컬럼 단위 + 담당자/시스템ID 등 테이블 단위 정보 보강 (이전 엑셀 흡수)
    
    호환되지 않는 컬럼이 다수 → DROP 후 SQLAlchemy create_all에 맡김.
    
    반환: DROP 했으면 True (호출자가 create_all 호출 필요), 아니면 False.
    """
    try:
        inspector = inspect(engine)
        if "data_model_meta" not in inspector.get_table_names():
            print("[migrate] data_model_meta 신규 테이블 - SQLAlchemy create_all에 맡김")
            return True  # create_all 필요
        
        existing_cols = {c["name"] for c in inspector.get_columns("data_model_meta")}
        # v3.22 시그니처 (컬럼물리명 + 담당자 + owner_imported_at 모두 있음)
        v322_signature = {"테이블물리명", "컬럼물리명", "컬럼논리명", "담당자", "owner_imported_at"}
        
        if v322_signature.issubset(existing_cols):
            # 이미 v3.22 구조
            return False
        
        # v3.20 이하 또는 v3.21 → DROP
        print("[migrate] data_model_meta 옛 스키마 감지 - 컬럼+담당자 통합 구조로 재생성")
        with engine.begin() as conn:
            conn.execute(text('DROP TABLE IF EXISTS "data_model_meta"'))
        print("[migrate] data_model_meta DROP 완료. SQLAlchemy create_all이 새 스키마로 재생성합니다.")
        return True  # create_all 필요
    except Exception as e:
        print(f"[migrate] data_model_meta 마이그레이션 실패: {e}")
        return False
