"""
크리덴셜 암호화 모듈.

설계:
- AES-256-GCM (인증된 암호화 - 변조 감지 가능)
- per-record 랜덤 nonce (12바이트)
- 마스터키는 DB 밖에 보관:
  · 우선: 환경변수 ITOPS_MASTER_KEY (운영 서버에서 systemd EnvironmentFile 등으로 주입)
  · 차선: ~/.itops/master.key 파일 (개발 환경)
  · 둘 다 없으면 자동 생성 (최초 1회) → 파일로 저장
- 마스터키 32바이트 (256비트), Base64 인코딩

저장 형식 (DB 컬럼별):
  encrypted_value : nonce(12) + ciphertext + tag(16)  (모두 합쳐 Base64)
  // GCM 모드는 nonce가 평문이어도 OK (비밀이 아니라 유일성만 보장하면 됨)

위협 분석:
  ✅ DB만 유출 → 복호화 불가
  ✅ 코드만 유출 → 마스터키 없으니 복호화 불가
  ❌ DB + 마스터키 모두 유출 → 복호화 가능 (이 경우는 HSM/Vault만이 막을 수 있음)
  ✅ 변조 시도 → GCM 인증 태그가 자동 감지하여 InvalidTag 예외
"""
import os
import base64
import secrets
from pathlib import Path
from typing import Optional

from cryptography.hazmat.primitives.ciphers.aead import AESGCM


_master_key_cached: Optional[bytes] = None


def _get_master_key_path() -> Path:
    """마스터키 파일 위치. 운영에서는 /etc/itops/master.key 권장."""
    p = os.environ.get("ITOPS_MASTER_KEY_FILE")
    if p:
        return Path(p)
    return Path.home() / ".itops" / "master.key"


def _load_master_key() -> bytes:
    """마스터키 로드. 우선순위: 환경변수 → 파일 → 신규생성."""
    global _master_key_cached
    if _master_key_cached is not None:
        return _master_key_cached

    # 1. 환경변수 (운영 환경 권장)
    env_key = os.environ.get("ITOPS_MASTER_KEY")
    if env_key:
        try:
            key = base64.b64decode(env_key)
            if len(key) != 32:
                raise ValueError(f"ITOPS_MASTER_KEY 길이 오류: {len(key)} bytes (32 필요)")
            _master_key_cached = key
            return key
        except Exception as e:
            raise RuntimeError(f"환경변수 ITOPS_MASTER_KEY 로드 실패: {e}")

    # 2. 파일 (개발 환경 / 운영 fallback)
    key_file = _get_master_key_path()
    if key_file.exists():
        with open(key_file, "rb") as f:
            key = f.read().strip()
        if len(key) == 44:  # Base64 길이
            key = base64.b64decode(key)
        if len(key) != 32:
            raise RuntimeError(f"마스터키 파일 손상: {key_file}")
        _master_key_cached = key
        return key

    # 3. 신규 생성 (최초 1회)
    key = secrets.token_bytes(32)
    key_file.parent.mkdir(parents=True, exist_ok=True)
    with open(key_file, "wb") as f:
        f.write(base64.b64encode(key))
    # POSIX에서 파일 권한 600으로 (Windows는 자동 무시)
    try:
        os.chmod(key_file, 0o600)
    except Exception:
        pass

    _master_key_cached = key
    print(f"[crypto] 마스터키 신규 생성됨: {key_file} (Base64 인코딩 저장)")
    print(f"[crypto] ⚠️ 운영 배포 시: 이 파일을 안전한 위치에 백업하세요!")
    print(f"[crypto] ⚠️ 운영 권장: 환경변수 ITOPS_MASTER_KEY로 주입 (파일 대신)")
    return key


def encrypt(plaintext: str) -> str:
    """평문 → 암호문 (Base64 인코딩 문자열).

    Returns:
        "nonce(12) + ciphertext + tag(16)" 를 Base64 인코딩한 문자열.
    """
    if plaintext is None or plaintext == "":
        return ""
    key = _load_master_key()
    aesgcm = AESGCM(key)
    nonce = secrets.token_bytes(12)
    ct = aesgcm.encrypt(nonce, plaintext.encode("utf-8"), associated_data=None)
    return base64.b64encode(nonce + ct).decode("ascii")


def decrypt(ciphertext_b64: str) -> str:
    """암호문 → 평문.

    실패 사유:
        - 마스터키 누락
        - 데이터 변조 (GCM 태그 검증 실패)
        - Base64 형식 오류
    """
    if not ciphertext_b64:
        return ""
    key = _load_master_key()
    aesgcm = AESGCM(key)
    raw = base64.b64decode(ciphertext_b64)
    if len(raw) < 28:  # nonce(12) + 최소 tag(16)
        raise ValueError("암호문 길이 부족")
    nonce, ct = raw[:12], raw[12:]
    pt = aesgcm.decrypt(nonce, ct, associated_data=None)
    return pt.decode("utf-8")


def mask(value: str, show_last: int = 0) -> str:
    """평문 일부 노출 방지용 마스킹 (UI 표시 등).

    예:
        mask("password123", 0) → "***********"
        mask("admin@local", 4) → "*******ocal"
    """
    if not value:
        return ""
    if show_last <= 0 or show_last >= len(value):
        return "*" * len(value)
    return "*" * (len(value) - show_last) + value[-show_last:]


def is_master_key_available() -> bool:
    """마스터키 사용 가능 여부 (헬스체크용)."""
    try:
        _load_master_key()
        return True
    except Exception:
        return False
