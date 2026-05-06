"""
자산 자동수집 - Phase 1 (인증 불필요).

수집 가능 정보:
- alive (ICMP ping)
- open_ports (TCP 포트 스캔)
- hostname (역방향 DNS, NetBIOS)
- os_hint (TTL, banner grab)
- web (HTTP/HTTPS 응답 헤더, 서버 종류, title)
- ssl_cert (SSL 인증서 - 만료일/CN/Issuer)
- snmp_v2c (community 시도: public, private, lottecap_ro 등)

각 수집기는 독립적으로 동작. 일부 실패해도 나머지는 계속 진행.
모든 결과는 dict로 반환. timeout은 짧게 잡아 빠르게 실패하도록.
"""
import socket
import ssl
import re
import platform
import subprocess
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime
from typing import Optional, Dict, Any, List

# Phase 1은 외부 의존성 최소화 - 표준 라이브러리만 사용
# (urllib, socket, ssl 모두 표준 라이브러리)
import urllib.request
import urllib.error


# ============================================================
# Ping (ICMP)
# ============================================================
def ping_host(ip: str, timeout_ms: int = 1000) -> Dict[str, Any]:
    """ICMP ping으로 자산 살아있는지 확인.

    Windows/Linux 모두에서 동작 (subprocess로 ping 명령).
    """
    is_windows = platform.system().lower() == "windows"
    if is_windows:
        cmd = ["ping", "-n", "1", "-w", str(timeout_ms), ip]
    else:
        cmd = ["ping", "-c", "1", "-W", str(max(1, timeout_ms // 1000)), ip]

    try:
        result = subprocess.run(
            cmd, capture_output=True, text=True,
            timeout=timeout_ms / 1000 + 2,
        )
        return {
            "alive": result.returncode == 0,
            "rtt_ms": _parse_ping_rtt(result.stdout),
        }
    except Exception as e:
        return {"alive": False, "error": str(e)[:100]}


def _parse_ping_rtt(output: str) -> Optional[float]:
    # Linux: "time=0.5 ms" / Windows: "시간=1ms" or "time=1ms"
    m = re.search(r"(?:time|시간)[=<]?\s*([\d.]+)\s*ms", output)
    return float(m.group(1)) if m else None


# ============================================================
# Port Scan (TCP)
# ============================================================
COMMON_PORTS = [
    21, 22, 23, 25, 53, 80, 110, 135, 139, 143,
    443, 445, 587, 993, 995, 1433, 1521, 2049, 3306, 3389,
    5432, 5985, 5986, 6379, 8000, 8080, 8443, 8888, 9000, 9090,
    27017,
]

PORT_SERVICE = {
    21: "FTP", 22: "SSH", 23: "Telnet", 25: "SMTP", 53: "DNS",
    80: "HTTP", 110: "POP3", 135: "MS RPC", 139: "NetBIOS", 143: "IMAP",
    443: "HTTPS", 445: "SMB", 587: "SMTP-Sub", 993: "IMAPS", 995: "POP3S",
    1433: "MSSQL", 1521: "Oracle", 2049: "NFS", 3306: "MySQL", 3389: "RDP",
    5432: "PostgreSQL", 5985: "WinRM-HTTP", 5986: "WinRM-HTTPS",
    6379: "Redis", 8000: "HTTP-Alt", 8080: "HTTP-Alt", 8443: "HTTPS-Alt",
    8888: "HTTP-Alt", 9000: "HTTP-Alt", 9090: "HTTP-Alt", 27017: "MongoDB",
}


def _scan_one_port(ip: str, port: int, timeout: float = 1.0) -> bool:
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            s.settimeout(timeout)
            return s.connect_ex((ip, port)) == 0
    except Exception:
        return False


def scan_ports(ip: str, ports: Optional[List[int]] = None, timeout: float = 1.0) -> Dict[str, Any]:
    """병렬 포트 스캔."""
    ports = ports or COMMON_PORTS
    open_ports: List[int] = []
    with ThreadPoolExecutor(max_workers=20) as ex:
        futs = {ex.submit(_scan_one_port, ip, p, timeout): p for p in ports}
        for f in as_completed(futs):
            if f.result():
                open_ports.append(futs[f])
    open_ports.sort()
    return {
        "open_ports": open_ports,
        "open_services": [
            {"port": p, "service": PORT_SERVICE.get(p, "unknown")} for p in open_ports
        ],
    }


# ============================================================
# Reverse DNS
# ============================================================
def reverse_dns(ip: str) -> Dict[str, Any]:
    """역방향 DNS 조회로 호스트명 획득."""
    try:
        hostname, aliases, _ = socket.gethostbyaddr(ip)
        return {"hostname": hostname, "aliases": aliases}
    except Exception as e:
        return {"hostname": None, "error": str(e)[:100]}


# ============================================================
# HTTP/HTTPS Header
# ============================================================
def http_probe(ip: str, port: int, use_https: bool = False, timeout: float = 3.0) -> Dict[str, Any]:
    """HTTP/HTTPS 응답 헤더에서 서버 정보 추출."""
    scheme = "https" if use_https else "http"
    url = f"{scheme}://{ip}:{port}/"
    try:
        ctx = ssl._create_unverified_context() if use_https else None
        req = urllib.request.Request(url, headers={"User-Agent": "itops-collector/1.0"})
        with urllib.request.urlopen(req, timeout=timeout, context=ctx) as resp:
            headers = dict(resp.headers)
            body_bytes = resp.read(4096)  # 첫 4KB만 (title 추출용)
            try:
                body = body_bytes.decode("utf-8", errors="ignore")
            except Exception:
                body = ""
            title_match = re.search(r"<title[^>]*>([^<]*)</title>", body, re.IGNORECASE)
            return {
                "ok": True,
                "status": resp.status,
                "server": headers.get("Server", ""),
                "x_powered_by": headers.get("X-Powered-By", ""),
                "content_type": headers.get("Content-Type", ""),
                "title": (title_match.group(1).strip() if title_match else "")[:200],
            }
    except urllib.error.HTTPError as e:
        return {
            "ok": True,  # 응답은 받음 (4xx/5xx)
            "status": e.code,
            "server": dict(e.headers).get("Server", ""),
        }
    except Exception as e:
        return {"ok": False, "error": str(e)[:100]}


# ============================================================
# SSL Certificate
# ============================================================
def get_ssl_cert(ip: str, port: int = 443, timeout: float = 3.0) -> Dict[str, Any]:
    """SSL 인증서 정보 추출 (만료일/CN/Issuer)."""
    try:
        ctx = ssl.create_default_context()
        ctx.check_hostname = False
        ctx.verify_mode = ssl.CERT_NONE
        with socket.create_connection((ip, port), timeout=timeout) as sock:
            with ctx.wrap_socket(sock, server_hostname=ip) as ssock:
                cert = ssock.getpeercert()
                # subjectAltName, subject 등에서 정보 추출
                subject = dict(x[0] for x in cert.get("subject", []))
                issuer = dict(x[0] for x in cert.get("issuer", []))
                not_after_str = cert.get("notAfter", "")
                not_after = None
                if not_after_str:
                    try:
                        not_after = datetime.strptime(not_after_str, "%b %d %H:%M:%S %Y %Z")
                    except Exception:
                        pass
                return {
                    "ok": True,
                    "subject_cn": subject.get("commonName", ""),
                    "issuer_cn": issuer.get("commonName", ""),
                    "issuer_o": issuer.get("organizationName", ""),
                    "not_after": not_after.isoformat() if not_after else None,
                    "days_until_expiry": (not_after - datetime.now()).days if not_after else None,
                    "san": [x[1] for x in cert.get("subjectAltName", []) if x[0] == "DNS"],
                }
    except Exception as e:
        return {"ok": False, "error": str(e)[:100]}


# ============================================================
# SNMP v2c (community: public 등)
# ============================================================
SNMP_OIDS = {
    "sysDescr":       "1.3.6.1.2.1.1.1.0",
    "sysName":        "1.3.6.1.2.1.1.5.0",
    "sysLocation":    "1.3.6.1.2.1.1.6.0",
    "sysContact":     "1.3.6.1.2.1.1.4.0",
    "sysUpTime":      "1.3.6.1.2.1.1.3.0",
    "sysObjectID":    "1.3.6.1.2.1.1.2.0",
}


def snmp_v2c_probe(ip: str, communities: List[str] = None, timeout: float = 2.0) -> Dict[str, Any]:
    """SNMP v2c로 시스템 정보 수집.

    여러 community 시도. 응답 받으면 그 community 사용.
    pysnmp가 설치되어 있어야 함. 없으면 그래도 동작 (skip).
    """
    if communities is None:
        communities = ["public", "private", "community"]

    try:
        from pysnmp.hlapi import (
            getCmd, SnmpEngine, CommunityData, UdpTransportTarget,
            ContextData, ObjectType, ObjectIdentity,
        )
    except ImportError:
        return {"ok": False, "error": "pysnmp 미설치 (pip install pysnmp)"}

    for community in communities:
        try:
            errorIndication, errorStatus, errorIndex, varBinds = next(
                getCmd(
                    SnmpEngine(),
                    CommunityData(community, mpModel=1),  # SNMPv2c
                    UdpTransportTarget((ip, 161), timeout=timeout, retries=0),
                    ContextData(),
                    *[ObjectType(ObjectIdentity(oid)) for oid in SNMP_OIDS.values()],
                )
            )

            if errorIndication or errorStatus:
                continue  # 다음 community 시도

            result: Dict[str, Any] = {
                "ok": True,
                "community_matched": community,
            }
            for (name, _), vb in zip(SNMP_OIDS.items(), varBinds):
                value = str(vb[1])
                if value and value != "No more variables left in this MIB View":
                    result[name] = value[:500]  # 너무 길면 자름
            return result
        except Exception:
            continue

    return {"ok": False, "error": "응답 없음 / community 모두 실패"}


# ============================================================
# 종합 실행
# ============================================================
def collect_phase1(
    ip: str,
    snmp_communities: Optional[List[str]] = None,
    timeout_short: float = 1.0,
    timeout_med: float = 3.0,
) -> Dict[str, Any]:
    """Phase 1 전체 수집을 한 번에 실행.

    각 단계는 독립 try/except로 묶어 일부 실패해도 진행.
    반환 형식은 AutoCollectResult.result_json 에 그대로 저장 가능.
    """
    started_at = datetime.now()
    out: Dict[str, Any] = {
        "ip": ip,
        "phase": "phase1",
        "started_at": started_at.isoformat(),
        "errors": [],
    }

    # 1. Ping
    try:
        out["ping"] = ping_host(ip)
    except Exception as e:
        out["errors"].append(f"ping: {e}")
        out["ping"] = {"alive": False}

    alive = out.get("ping", {}).get("alive", False)
    # Ping 실패해도 포트는 시도 (방화벽이 ICMP만 막을 수 있음)

    # 2. Port scan
    try:
        out["ports"] = scan_ports(ip, timeout=timeout_short)
    except Exception as e:
        out["errors"].append(f"ports: {e}")
        out["ports"] = {"open_ports": []}

    open_ports = out.get("ports", {}).get("open_ports", [])

    # 살아있다고 판단되면 (ping 또는 포트 응답) 추가 수집
    if alive or open_ports:
        out["alive_inferred"] = True
    else:
        out["alive_inferred"] = False
        out["completed_at"] = datetime.now().isoformat()
        return out  # 살아있지 않으면 더 안 해도 됨

    # 3. Reverse DNS
    try:
        out["reverse_dns"] = reverse_dns(ip)
    except Exception as e:
        out["errors"].append(f"rdns: {e}")

    # 4. HTTP / HTTPS (포트 열려있을 때만)
    out["http"] = {}
    for port in (80, 8080, 8000, 8888, 9000, 9090):
        if port in open_ports:
            out["http"][str(port)] = http_probe(ip, port, use_https=False, timeout=timeout_med)
            break  # 첫 응답만
    out["https"] = {}
    for port in (443, 8443):
        if port in open_ports:
            out["https"][str(port)] = http_probe(ip, port, use_https=True, timeout=timeout_med)
            out["ssl_cert"] = get_ssl_cert(ip, port, timeout=timeout_med)
            break

    # 5. SNMP v2c (UDP 161은 포트 스캔에서 빠짐 - 별도 시도)
    try:
        out["snmp"] = snmp_v2c_probe(ip, communities=snmp_communities, timeout=timeout_short)
    except Exception as e:
        out["errors"].append(f"snmp: {e}")
        out["snmp"] = {"ok": False}

    out["completed_at"] = datetime.now().isoformat()
    return out


# ============================================================
# 수집 결과 → 자산 컬럼 매핑 (제안값 생성)
# ============================================================
def map_to_asset_fields(collect_result: Dict[str, Any], asset_kind: str) -> Dict[str, Dict[str, Any]]:
    """수집 결과에서 자산 테이블 컬럼명에 해당하는 제안값을 추출.

    Returns:
        { "OS_Version": {"value": "...", "source": "snmp_sysDescr", "confidence": "high"}, ... }
    """
    suggestions: Dict[str, Dict[str, Any]] = {}

    # SNMP에서 가져올 수 있는 정보
    snmp = collect_result.get("snmp", {})
    if snmp.get("ok"):
        sys_descr = snmp.get("sysDescr", "")
        sys_name = snmp.get("sysName", "")
        sys_loc = snmp.get("sysLocation", "")

        # OS_Version 후보 (sysDescr에서 추출)
        if sys_descr:
            suggestions["OS_Version"] = {
                "value": sys_descr[:100],
                "source": "snmp:sysDescr",
                "confidence": "high",
            }
        # 호스트명 / 서버명
        if sys_name:
            for key in ("Hostname", "서버명", "장비명"):
                suggestions[key] = {
                    "value": sys_name,
                    "source": "snmp:sysName",
                    "confidence": "high",
                }
        # 설치장소
        if sys_loc:
            suggestions["설치장소"] = {
                "value": sys_loc,
                "source": "snmp:sysLocation",
                "confidence": "medium",
            }

    # 역방향 DNS에서 호스트명 (SNMP 없을 때 fallback)
    rdns = collect_result.get("reverse_dns", {})
    if rdns.get("hostname") and "Hostname" not in suggestions:
        for key in ("Hostname", "서버명"):
            suggestions[key] = {
                "value": rdns["hostname"],
                "source": "reverse_dns",
                "confidence": "medium",
            }

    # 웹서버에서 OS 힌트 (SNMP 없을 때)
    for proto in ("http", "https"):
        for _, info in (collect_result.get(proto) or {}).items():
            if info.get("server") and "OS_Version" not in suggestions:
                suggestions["OS_Version"] = {
                    "value": info["server"][:100],
                    "source": f"{proto}:Server-header",
                    "confidence": "low",
                }
                break

    return suggestions
