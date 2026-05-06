"""
SQLAlchemy 데이터베이스 연결.
SQLite (개발) / PostgreSQL (배포) 모두 지원.
"""
from sqlalchemy import create_engine
from sqlalchemy.orm import declarative_base, sessionmaker, Session
from .config import get_settings


settings = get_settings()

# SQLite는 thread 옵션 필요
connect_args = {}
if settings.database_url.startswith("sqlite"):
    connect_args = {"check_same_thread": False}

engine = create_engine(
    settings.database_url,
    echo=settings.db_echo,
    connect_args=connect_args,
)

SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
Base = declarative_base()


def get_db():
    """FastAPI Depends용. 요청 단위로 세션 자동 관리."""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def init_db():
    """모든 테이블 생성. 모델 import 후 호출."""
    # 모델 register를 위한 import (순환참조 방지)
    from models import user, asset, circuit, audit_log, credential, data_model_meta, debug_log  # noqa: F401
    Base.metadata.create_all(bind=engine)
