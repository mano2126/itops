"""Ollama HTTP 클라이언트.

별도 서버에서 구동되는 Ollama daemon에 HTTP로 접속해서 Gemma 모델 호출.
망분리 환경 가정: 본부장님 PC ↔ Gemma 서버 사이 통신 가능해야 함.

API 참조: https://github.com/ollama/ollama/blob/main/docs/api.md
"""
import json as _json
import time as _time
from typing import Optional, Dict, Any, List
import urllib.request
import urllib.error
import socket


class OllamaError(Exception):
    """Ollama 호출 실패 예외."""
    pass


class OllamaClient:
    """Ollama 클라이언트 - 동기 호출 (FastAPI 안에서 thread pool로 실행)."""
    
    def __init__(self, url: str = "http://localhost:11434",
                 model: str = "gemma2:9b", timeout_sec: int = 30):
        self.url = url.rstrip("/")
        self.model = model
        self.timeout = timeout_sec
    
    def _request(self, path: str, body: Optional[dict] = None,
                 method: str = "GET") -> dict:
        """HTTP 요청 + JSON 응답 파싱."""
        full_url = f"{self.url}{path}"
        
        if body is not None:
            data = _json.dumps(body).encode("utf-8")
            req = urllib.request.Request(
                full_url, data=data, method=method,
                headers={"Content-Type": "application/json"},
            )
        else:
            req = urllib.request.Request(full_url, method=method)
        
        try:
            with urllib.request.urlopen(req, timeout=self.timeout) as resp:
                raw = resp.read().decode("utf-8")
                return _json.loads(raw)
        except urllib.error.HTTPError as e:
            try:
                err_body = e.read().decode("utf-8")
            except Exception:
                err_body = str(e)
            raise OllamaError(f"HTTP {e.code}: {err_body[:300]}") from e
        except urllib.error.URLError as e:
            raise OllamaError(f"연결 실패: {e.reason}") from e
        except socket.timeout:
            raise OllamaError(f"타임아웃 ({self.timeout}초)")
        except Exception as e:
            raise OllamaError(f"{type(e).__name__}: {e}") from e
    
    def health_check(self) -> Dict[str, Any]:
        """연결 테스트 - 모델 목록 조회.
        
        Returns:
          {"ok": True, "models": [...], "response_ms": N, "model_available": bool}
        """
        _t0 = _time.time()
        try:
            data = self._request("/api/tags")
            elapsed_ms = int((_time.time() - _t0) * 1000)
            models = [m.get("name") for m in (data.get("models") or [])]
            return {
                "ok": True,
                "url": self.url,
                "models": models,
                "model_count": len(models),
                "configured_model": self.model,
                "model_available": self.model in models,
                "response_ms": elapsed_ms,
            }
        except OllamaError as e:
            elapsed_ms = int((_time.time() - _t0) * 1000)
            return {
                "ok": False,
                "url": self.url,
                "error": str(e),
                "response_ms": elapsed_ms,
            }
    
    def list_models(self) -> List[str]:
        """사용 가능한 모델 목록만 반환."""
        try:
            data = self._request("/api/tags")
            return [m.get("name") for m in (data.get("models") or [])]
        except OllamaError:
            return []
    
    def chat(self, system_prompt: str, user_message: str,
             temperature: float = 0.3) -> Dict[str, Any]:
        """채팅 호출 - non-streaming.
        
        Returns:
          {"ok": True, "content": "...", "response_ms": N, "model": "..."}
          {"ok": False, "error": "..."}
        """
        _t0 = _time.time()
        body = {
            "model": self.model,
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_message},
            ],
            "stream": False,
            "options": {
                "temperature": temperature,
                "num_predict": 1024,
            },
        }
        try:
            data = self._request("/api/chat", body=body, method="POST")
            elapsed_ms = int((_time.time() - _t0) * 1000)
            content = data.get("message", {}).get("content", "")
            return {
                "ok": True,
                "content": content,
                "model": self.model,
                "response_ms": elapsed_ms,
            }
        except OllamaError as e:
            elapsed_ms = int((_time.time() - _t0) * 1000)
            return {
                "ok": False,
                "error": str(e),
                "response_ms": elapsed_ms,
            }
    
    @classmethod
    def from_settings(cls, db) -> Optional["OllamaClient"]:
        """DB의 system_settings에서 설정 로드해 클라이언트 생성.
        
        ollama.enabled가 false거나 url이 비어있으면 None 반환.
        """
        from models import SystemSetting
        
        def _get(key: str, default=None):
            row = db.query(SystemSetting).filter(SystemSetting.key == key).first()
            return row.value if row else default
        
        enabled = (_get("ollama.enabled", "true") or "").lower() == "true"
        if not enabled:
            return None
        
        url = _get("ollama.url", "http://localhost:11434")
        model = _get("ollama.model", "gemma2:9b")
        try:
            timeout = int(_get("ollama.timeout_sec", "30") or 30)
        except (TypeError, ValueError):
            timeout = 30
        
        if not url:
            return None
        
        return cls(url=url, model=model, timeout_sec=timeout)
