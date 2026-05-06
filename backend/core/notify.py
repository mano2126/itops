"""
알림 모듈. 1단계는 SMTP 이메일만 지원.
2단계에서 Teams/Slack 추가 예정.
"""
import smtplib
from email.mime.text import MIMEText
from email.mime.multipart import MIMEMultipart
from email.utils import formataddr
from typing import List, Optional
from .config import get_settings


_settings = get_settings()


def send_email(
    to: List[str],
    subject: str,
    body_html: str,
    body_text: Optional[str] = None,
) -> bool:
    """SMTP 이메일 발송. 설정이 비활성화된 경우 콘솔 출력."""
    cfg = _settings.get("notify") or {}
    if not cfg.get("smtp_enabled"):
        print(f"[NOTIFY-DRYRUN] To={to} / Subject={subject}")
        print(f"[NOTIFY-DRYRUN] Body={body_text or body_html[:200]}")
        return True

    try:
        msg = MIMEMultipart("alternative")
        msg["Subject"] = subject
        msg["From"] = formataddr(("L-ONE ITOps", cfg.get("smtp_from", "")))
        msg["To"] = ", ".join(to)

        if body_text:
            msg.attach(MIMEText(body_text, "plain", "utf-8"))
        msg.attach(MIMEText(body_html, "html", "utf-8"))

        with smtplib.SMTP(cfg["smtp_host"], cfg["smtp_port"], timeout=10) as server:
            server.starttls()
            if cfg.get("smtp_user"):
                server.login(cfg["smtp_user"], cfg["smtp_password"])
            server.send_message(msg)
        return True
    except Exception as e:
        print(f"[NOTIFY-ERROR] {e}")
        return False
