"""upload_history 테이블만 안전하게 DROP.

v3.26.0_hotfix_029 - 본부장님 환경에서 upload_history 테이블이
kind 컬럼 없이 만들어져 있었다. SQLAlchemy create_all 은 이미
존재하는 테이블에 컬럼을 추가하지 않으므로(create_all 의 한계),
이 테이블만 DROP 한 뒤 backend 재시작 시 create_all 이 올바른
스키마(kind 등 포함)로 재생성하게 한다.

upload_history 는 hotfix_026 에서 새로 생긴 테이블로, 사용자
데이터가 아니라 업로드 이력일 뿐이며, 잘못된 스키마라 어차피
쓸 수 없었다. 따라서 DROP 해도 손실이 없다.

다른 테이블은 절대 건드리지 않는다.
"""
import os
import sqlite3
import sys

# .env 의 ITOPS_DB_PATH 와 동일하게 - backend 기준 ./data/lone_itops.db
BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DB_PATH = os.path.join(BACKEND_DIR, "data", "lone_itops.db")

if not os.path.exists(DB_PATH):
    print(f"[FAIL] DB not found: {DB_PATH}")
    sys.exit(1)

print(f"[INFO] DB: {DB_PATH}")

conn = sqlite3.connect(DB_PATH)
cur = conn.cursor()

# upload_history 존재 여부 + 현재 컬럼 확인
cur.execute(
    "SELECT name FROM sqlite_master WHERE type='table' AND name='upload_history'"
)
exists = cur.fetchone() is not None

if not exists:
    print("[INFO] upload_history table does not exist - nothing to drop.")
    print("[OK] backend restart will create it fresh.")
    conn.close()
    sys.exit(0)

# 현재 컬럼 출력 (진단용)
cur.execute("PRAGMA table_info(upload_history)")
cols = [row[1] for row in cur.fetchall()]
print(f"[INFO] current upload_history columns: {cols}")

# 행 수 (손실 없음을 확인시켜 주기 위해)
cur.execute("SELECT COUNT(*) FROM upload_history")
n = cur.fetchone()[0]
print(f"[INFO] upload_history rows: {n} (upload log only - safe to drop)")

# upload_history 만 DROP - 다른 테이블 절대 안 건드림
cur.execute("DROP TABLE upload_history")
conn.commit()
print("[OK] upload_history table dropped.")
print("[OK] restart backend -> create_all rebuilds it with 'kind' column.")

conn.close()
