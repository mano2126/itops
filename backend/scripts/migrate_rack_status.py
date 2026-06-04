"""rack_device.status 컬럼 추가 마이그레이션.

v3.26.4_hotfix_041 - 온/오프라인 상태 필드.
기존 rack_device 테이블에 status 컬럼이 없으면 추가한다 (SQLite).

실행:
  cd D:\\project\\itops\\backend
  .\\venv\\Scripts\\python.exe scripts\\migrate_rack_status.py
"""
import sys, os
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import core.database as _dbmod

engine = getattr(_dbmod, "engine", None)


def main():
    if engine is None:
        print("[FAIL] engine 을 찾을 수 없습니다")
        return
    from sqlalchemy import text
    with engine.connect() as conn:
        # 기존 컬럼 확인
        cols = [row[1] for row in conn.execute(text("PRAGMA table_info(rack_device)"))]
        if not cols:
            print("[INFO] rack_device 테이블이 아직 없습니다. backend 재시작 시 자동 생성됩니다.")
            return
        if "status" in cols:
            print("[SKIP] status 컬럼이 이미 있습니다.")
            return
        conn.execute(text(
            "ALTER TABLE rack_device ADD COLUMN status VARCHAR(16) NOT NULL DEFAULT 'online'"
        ))
        conn.commit()
        print("[OK] rack_device.status 컬럼 추가 완료 (기본값 online)")


if __name__ == "__main__":
    main()
