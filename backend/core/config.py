"""
설정 로더. config.json을 읽고 환경변수로 오버라이드 가능.
"""
import json
import os
from pathlib import Path
from functools import lru_cache


CONFIG_PATH = Path(__file__).resolve().parent.parent.parent / "config.json"


class Settings:
    def __init__(self):
        if not CONFIG_PATH.exists():
            raise FileNotFoundError(f"config.json not found at {CONFIG_PATH}")
        with open(CONFIG_PATH, "r", encoding="utf-8") as f:
            self._cfg = json.load(f)

    def get(self, *keys, default=None):
        """예: settings.get('database', 'url')"""
        v = self._cfg
        for k in keys:
            if not isinstance(v, dict) or k not in v:
                return default
            v = v[k]
        return v

    @property
    def app_name(self) -> str:
        return self.get("app", "name", default="L-ONE ITOps")

    @property
    def app_version(self) -> str:
        return self.get("app", "version", default="0.1.0")

    @property
    def debug(self) -> bool:
        return bool(self.get("app", "debug", default=False))

    @property
    def database_url(self) -> str:
        # 환경변수 우선
        url = os.getenv("DATABASE_URL") or self.get(
            "database", "url", default="sqlite:///./data/lone_itops.db"
        )
        # SQLite의 상대경로는 프로젝트 루트 기준으로 절대경로화
        if url.startswith("sqlite:///./"):
            project_root = CONFIG_PATH.parent
            rel_path = url.replace("sqlite:///./", "")
            abs_path = project_root / rel_path
            abs_path.parent.mkdir(parents=True, exist_ok=True)
            return f"sqlite:///{abs_path}"
        return url

    @property
    def db_echo(self) -> bool:
        return bool(self.get("database", "echo", default=False))

    @property
    def secret_key(self) -> str:
        return os.getenv("SECRET_KEY") or self.get(
            "auth", "secret_key", default="dev-secret"
        )

    @property
    def algorithm(self) -> str:
        return self.get("auth", "algorithm", default="HS256")

    @property
    def access_token_expire_minutes(self) -> int:
        return int(self.get("auth", "access_token_expire_minutes", default=480))

    @property
    def cors_origins(self) -> list:
        return self.get("server", "cors_origins", default=["*"])

    @property
    def cors_origin_regex(self) -> str:
        """사내 IP 대역 자동 허용 정규식 (다른 직원 PC에서 사내망 접속 가능)."""
        return self.get("server", "cors_origin_regex", default="")

    @property
    def initial_admin(self) -> tuple:
        return (
            self.get("auth", "initial_admin_id", default="admin"),
            self.get("auth", "initial_admin_password", default="Admin@2026!"),
        )

    @property
    def eos_thresholds(self) -> dict:
        return {
            "red": int(self.get("eos", "red_days", default=30)),
            "orange": int(self.get("eos", "orange_days", default=180)),
            "yellow": int(self.get("eos", "yellow_days", default=365)),
        }

    @property
    def upload_max_mb(self) -> int:
        return int(self.get("upload", "max_file_size_mb", default=50))


@lru_cache()
def get_settings() -> Settings:
    return Settings()
