"""
Security Scan 어댑터 라우터.

L-ONE의 자산 DB(lone_itops.db)와
SecurityScanKit의 스캐너(security_scan/scanner/*)를 연결하는 브릿지.

핵심 기능:
1. L-ONE 자산 목록에서 IP가 있는 자산을 골라 스캔 시작
2. 스캔 결과를 SSK의 ssk.db에 저장
3. L-ONE 자산카드에서 "이 자산의 스캔이력" 조회
4. 변경이력에 자동 기록 (감사로그)

3개의 데이터베이스가 함께 동작:
- lone_itops.db: L-ONE 자산/회선/사용자/감사로그
- ssk.db      : SSK 스캔 결과/취약점/CVE
- 두 DB는 자산 식별자(IP 또는 관리번호)로 연결

엔드포인트:
- GET  /api/security/health           : SSK 모듈 상태 확인
- POST /api/security/init             : SSK DB 초기화 (1회)
- POST /api/security/sync             : L-ONE 자산 → SSK 동기화
- GET  /api/security/assets           : SSK 등록 자산 (스캔 가능)
- GET  /api/security/dashboard        : 보안 대시보드
- POST /api/security/scan/start       : 스캔 시작 (비동기) ★ W5-2
- GET  /api/security/scan/jobs        : 스캔 작업 목록 ★ W5-2
- GET  /api/security/scan/jobs/{id}   : 스캔 작업 상태 ★ W5-2
- POST /api/security/scan/jobs/{id}/cancel : 스캔 취소 ★ W5-2
- GET  /api/security/findings/by-asset/{관리번호} : 자산별 취약점
- GET  /api/security/findings/{id}    : 취약점 상세 ★ W5-2
- POST /api/security/findings/{id}/status : 취약점 상태 변경 ★ W5-2
- GET  /api/security/info             : 통합 안내
"""
import sys
import re
import json as _json
from pathlib import Path
from typing import Optional, List, Any
from datetime import datetime
import uuid

from fastapi import APIRouter, Depends, HTTPException, BackgroundTasks
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from core.database import get_db as lone_get_db
from core.auth import (
    get_current_user, require_roles, ROLE_ADMIN, ROLE_TEAM_LEAD,
    TEAM_SECURITY,
)
from core.audit import write_audit, ACT_SCAN
from models import AssetPhysical, AssetVirtual, AssetNetwork


router = APIRouter(prefix="/api/security", tags=["security"])


# ============================================================
# SSK 모듈 임포트 (지연 로딩)
# ============================================================
_ssk_loaded = False
_ssk_load_error: Optional[str] = None


def _load_ssk():
    """SSK 모듈을 import. 실패시 에러 캐싱."""
    global _ssk_loaded, _ssk_load_error
    if _ssk_loaded:
        return True
    try:
        ssk_path = Path(__file__).resolve().parent.parent / "security_scan"
        if str(ssk_path) not in sys.path:
            sys.path.insert(0, str(ssk_path))

        from security_scan.db import schema as _schema  # noqa: F401
        from security_scan.scanner import port_scanner  # noqa: F401
        from security_scan.scanner import web_scanner   # noqa: F401
        from security_scan.scanner import ssl_scanner   # noqa: F401
        from security_scan.scanner import db_scanner    # noqa: F401
        from security_scan.scanner import network_scanner  # noqa: F401

        _ssk_loaded = True
        return True
    except Exception as e:
        _ssk_load_error = f"{type(e).__name__}: {e}"
        return False


@router.get("/health")
def security_health(current_user=Depends(get_current_user)):
    """SecurityScanKit 통합 상태 확인."""
    ssk_ok = _load_ssk()

    info = {
        "ssk_loaded": ssk_ok,
        "ssk_load_error": _ssk_load_error,
        "ssk_path": str(Path(__file__).resolve().parent.parent / "security_scan"),
        "scanners_available": [],
    }

    if ssk_ok:
        info["scanners_available"] = ["port", "web", "ssl", "db", "network"]
        try:
            from security_scan.db.schema import DB_PATH
            info["ssk_db_path"] = str(DB_PATH)
            info["ssk_db_exists"] = DB_PATH.exists()
            if DB_PATH.exists():
                info["ssk_db_size_kb"] = round(DB_PATH.stat().st_size / 1024, 1)
        except Exception as e:
            info["ssk_db_error"] = str(e)

    return info


@router.post("/init")
def init_ssk_db(
    current_user=Depends(require_roles(ROLE_ADMIN)),
):
    """SSK DB 초기화 (최초 1회). 이미 있으면 그대로 둠."""
    if not _load_ssk():
        raise HTTPException(500, f"SSK 모듈 로드 실패: {_ssk_load_error}")

    try:
        from security_scan.db.schema import init_db, DB_PATH
        init_db()
        return {
            "ok": True,
            "db_path": str(DB_PATH),
            "message": "SSK DB 초기화 완료. 이어서 /api/security/sync 호출하여 자산 동기화하세요.",
        }
    except Exception as e:
        raise HTTPException(500, f"SSK DB 초기화 실패: {type(e).__name__}: {e}")


# ============================================================
# 가상화서버 raw_json에서 IP 추출 (W5-2)
# ============================================================
_IP_PATTERN = re.compile(r"\b(?:\d{1,3}\.){3}\d{1,3}\b")
_IP_KEY_HINTS = ("IP", "ip", "주소", "Address")


def _extract_ip_from_raw_json(raw_json_str: Optional[str]) -> Optional[str]:
    """가상화서버 raw_json에서 IP 주소를 추출.

    원본 엑셀의 가상화 시트는 169열로 IP 컬럼명이 다양해 정규식+키 힌트 결합.
    우선순위:
      1. "IP", "주소" 등이 들어간 키의 값 (가장 확실)
      2. 그 외 값들 중 IP 패턴 첫 번째 매치
    """
    if not raw_json_str:
        return None
    try:
        d = _json.loads(raw_json_str)
    except Exception:
        return None
    if not isinstance(d, dict):
        return None

    # 1순위: IP 관련 키 우선
    for k, v in d.items():
        if not v or not isinstance(v, str):
            continue
        if any(hint in k for hint in _IP_KEY_HINTS):
            m = _IP_PATTERN.search(v)
            if m:
                ip = m.group(0)
                # 0.0.0.0, 255.255.255.255 같은 무의미한 IP 제외
                if ip not in ("0.0.0.0", "255.255.255.255", "127.0.0.1"):
                    return ip

    # 2순위: 그 외 값에서 IP 패턴 매치
    for v in d.values():
        if isinstance(v, str):
            m = _IP_PATTERN.search(v)
            if m:
                ip = m.group(0)
                if ip not in ("0.0.0.0", "255.255.255.255", "127.0.0.1"):
                    return ip
    return None


# ============================================================
# L-ONE 자산을 SSK로 동기화
# ============================================================
class SyncResult(BaseModel):
    synced_physical: int = 0
    synced_virtual: int = 0
    synced_network: int = 0
    skipped_no_ip: int = 0
    total_in_ssk: int = 0


@router.post("/sync", response_model=SyncResult)
def sync_lone_assets_to_ssk(
    db: Session = Depends(lone_get_db),
    current_user=Depends(require_roles(ROLE_ADMIN, ROLE_TEAM_LEAD)),
):
    """L-ONE 자산 → SSK Asset 동기화.

    IP가 있는 자산만 SSK에 등록. 관리번호를 SSK Asset의 'name'으로 사용.
    이미 등록된 SSK 자산은 IP만 업데이트.
    """
    if not _load_ssk():
        raise HTTPException(500, f"SSK 모듈 로드 실패: {_ssk_load_error}")

    from security_scan.db.schema import SessionLocal as SSKSession, Asset as SSKAsset, init_db
    init_db()

    result = SyncResult()
    ssk_db = SSKSession()
    try:
        # 1. 물리서버
        for a in db.query(AssetPhysical).filter(AssetPhysical.IP_Address.isnot(None)).all():
            if not a.IP_Address:
                result.skipped_no_ip += 1
                continue
            existing = ssk_db.query(SSKAsset).filter(SSKAsset.name == a.관리번호).first()
            if existing:
                if existing.ip != a.IP_Address:
                    existing.ip = a.IP_Address
            else:
                ssk_db.add(SSKAsset(
                    id=str(uuid.uuid4()),
                    name=a.관리번호,
                    ip=a.IP_Address,
                    asset_type="물리서버",
                    environment=a.운영유무 or "Production",
                    os_type=a.OS_Version or "",
                    department="IT시스템기획팀",
                    priority="medium",
                    scan_types="port,web,ssl",
                    is_active=True,
                    note=f"L-ONE 동기화: {a.서버명 or ''} / {a.현재서버용도 or ''}",
                ))
                result.synced_physical += 1

        # 2. 가상화서버 (raw_json에서 IP 추출 - W5-2)
        for a in db.query(AssetVirtual).all():
            ip = _extract_ip_from_raw_json(a.raw_json)
            if not ip:
                result.skipped_no_ip += 1
                continue
            existing = ssk_db.query(SSKAsset).filter(SSKAsset.name == a.관리번호).first()
            if existing:
                if existing.ip != ip:
                    existing.ip = ip
            else:
                ssk_db.add(SSKAsset(
                    id=str(uuid.uuid4()),
                    name=a.관리번호,
                    ip=ip,
                    asset_type="가상화서버",
                    environment=a.서버환경 or "Production",
                    os_type=f"{a.OS or ''} {a.OS_Version or ''}".strip(),
                    department="IT시스템기획팀",
                    priority="medium",
                    scan_types="port,web,ssl",
                    is_active=True,
                    note=f"L-ONE 동기화(가상): {a.서버명 or ''} / {a.서버용도 or ''}",
                ))
                result.synced_virtual += 1

        # 3. 네트워크 장비
        for a in db.query(AssetNetwork).filter(AssetNetwork.IP_Address.isnot(None)).all():
            if not a.IP_Address:
                continue
            existing = ssk_db.query(SSKAsset).filter(SSKAsset.name == a.관리번호).first()
            if existing:
                if existing.ip != a.IP_Address:
                    existing.ip = a.IP_Address
            else:
                ssk_db.add(SSKAsset(
                    id=str(uuid.uuid4()),
                    name=a.관리번호,
                    ip=a.IP_Address,
                    asset_type=f"네트워크({a.구분 or '기타'})",
                    environment=a.운영유무 or "Production",
                    department="IT시스템기획팀",
                    priority="high",  # 네트워크 장비는 우선순위 높게
                    scan_types="port,network",
                    is_active=True,
                    note=f"L-ONE 동기화: {a.장비명 or ''}",
                ))
                result.synced_network += 1

        ssk_db.commit()
        result.total_in_ssk = ssk_db.query(SSKAsset).count()

        write_audit(
            db, user_id=current_user.user_id, action=ACT_SCAN,
            target_type="security.sync", target_id="all",
            detail=result.dict(),
        )
        db.commit()

    except Exception as e:
        ssk_db.rollback()
        raise HTTPException(500, f"동기화 실패: {type(e).__name__}: {e}")
    finally:
        ssk_db.close()

    return result


# ============================================================
# SSK 자산 조회
# ============================================================
@router.get("/assets")
def list_ssk_assets(
    current_user=Depends(get_current_user),
):
    """SSK에 등록된 자산(=스캔 가능한 자산) 목록."""
    if not _load_ssk():
        return {"items": [], "total": 0, "ssk_loaded": False}

    from security_scan.db.schema import SessionLocal as SSKSession, Asset as SSKAsset
    ssk_db = SSKSession()
    try:
        rows = ssk_db.query(SSKAsset).filter(SSKAsset.is_active == True).all()
        items = [
            {
                "id": r.id,
                "관리번호": r.name,
                "ip": r.ip,
                "asset_type": r.asset_type,
                "environment": r.environment,
                "os_type": r.os_type,
                "priority": r.priority,
                "scan_types": r.scan_types,
                "risk_score": r.risk_score,
                "last_scan": r.last_scan.isoformat() if r.last_scan else None,
            }
            for r in rows
        ]
        return {"items": items, "total": len(items)}
    finally:
        ssk_db.close()


# ============================================================
# 스캔 실행 (비동기 큐) - W5-2
# ============================================================
class ScanStartRequest(BaseModel):
    """스캔 시작 요청.

    두 가지 형식 지원:
    1. itops 형식: {관리번호, scan_types} - 1대 스캔
    2. SSK 형식:  {asset_ids: [...], scan_types} - N대 스캔 (SSK 프론트와 호환)
    """
    관리번호: Optional[str] = Field(None, description="L-ONE 자산 관리번호 (서18-007 등) - 1대용")
    asset_ids: Optional[List[Any]] = Field(None, description="SSK Asset.id 배열 - N대용 (SSK 호환). int 또는 str(UUID) 모두 가능")
    scan_types: Optional[str] = Field(
        None,
        description="콤마구분 스캔타입. 미지정시 SSK Asset의 기본값 사용. 예: 'port,web,ssl'"
    )


@router.post("/scan/start")
def start_scan(
    body: ScanStartRequest,
    bg: BackgroundTasks,
    db: Session = Depends(lone_get_db),
    current_user=Depends(get_current_user),
):
    """자산 스캔 시작 (비동기). 두 가지 형식 지원:

    1. itops 형식: {관리번호: "서18-007"} - 1대 스캔
    2. SSK 형식: {asset_ids: [1,2,3]} - N대 스캔 (SSK 프론트와 호환)

    SSK의 _run_scan을 BackgroundTask로 호출. 즉시 job 정보 반환.
    진행 상황은 GET /api/security/scan/jobs/{job_id} 로 폴링.
    """
    if not _load_ssk():
        raise HTTPException(500, f"SSK 모듈 로드 실패: {_ssk_load_error}")

    if current_user.role == "VIEWER":
        raise HTTPException(403, "조회전용 권한입니다.")

    # 입력 검증
    if not body.관리번호 and not body.asset_ids:
        raise HTTPException(400, "관리번호 또는 asset_ids 중 하나는 필수입니다.")

    from security_scan.db.schema import SessionLocal as SSKSession, Asset as SSKAsset
    from security_scan.db.crud import create_scan_job
    from security_scan import _ssk_main

    ssk_db = SSKSession()
    try:
        # 대상 자산 결정
        if body.asset_ids:
            ssk_assets = ssk_db.query(SSKAsset).filter(SSKAsset.id.in_(body.asset_ids)).all()
            if not ssk_assets:
                raise HTTPException(404, "해당 asset_ids 자산을 찾을 수 없습니다.")
        else:
            ssk_asset = ssk_db.query(SSKAsset).filter(SSKAsset.name == body.관리번호).first()
            if not ssk_asset:
                raise HTTPException(
                    404,
                    f"'{body.관리번호}'는 SSK에 동기화되지 않은 자산입니다. "
                    f"먼저 /api/security/sync 를 호출하거나, IP가 등록된 자산만 스캔 가능합니다.",
                )
            ssk_assets = [ssk_asset]

        # 자산별 ScanJob 생성 + 백그라운드 작업 등록
        jobs_info = []
        for asset in ssk_assets:
            scan_types = body.scan_types or asset.scan_types or "port,web,ssl"
            job = create_scan_job(ssk_db, asset.id, scan_types)
            bg.add_task(_ssk_main._run_scan, job.id, asset.id, scan_types)

            # L-ONE 감사로그
            write_audit(
                db, user_id=current_user.user_id, action=ACT_SCAN,
                target_type="security.scan", target_id=asset.name,
                detail={"job_id": job.id, "scan_types": scan_types, "ip": asset.ip},
            )

            jobs_info.append({
                "job_id": job.id,
                "asset_id": asset.id,
                "asset_name": asset.name,
                "관리번호": asset.name,  # SSK Asset.name = itops 관리번호
                "ssk_asset_id": asset.id,
                "ip": asset.ip,
                "scan_types": scan_types,
                "status": "queued",
            })
        db.commit()

        # SSK 호환 응답 형식: { message, jobs: [...] }
        # itops 단건일 때는 첫 번째 job 정보를 평탄화도 함께 반환
        if body.관리번호 and not body.asset_ids and jobs_info:
            j = jobs_info[0]
            return {
                "ok": True,
                "message": f"{len(jobs_info)}건 스캔 시작",
                "jobs": jobs_info,
                # itops 단건 호환 (구버전 클라이언트용)
                "job_id": j["job_id"],
                "관리번호": j["관리번호"],
                "ssk_asset_id": j["ssk_asset_id"],
                "ip": j["ip"],
                "scan_types": j["scan_types"],
                "status": j["status"],
                "poll_url": f"/api/security/scan/jobs/{j['job_id']}",
            }
        return {
            "ok": True,
            "message": f"{len(jobs_info)}건 스캔 시작",
            "jobs": jobs_info,
        }
    finally:
        ssk_db.close()


@router.get("/scan/jobs")
def list_scan_jobs(
    limit: int = 50,
    status: Optional[str] = None,
    current_user=Depends(get_current_user),
):
    """스캔 작업 목록.

    - status: queued/running/completed/failed 필터
    - 최근순 정렬
    """
    if not _load_ssk():
        return {"items": [], "total": 0, "ssk_loaded": False}

    from security_scan.db.schema import (
        SessionLocal as SSKSession, ScanJob, Asset as SSKAsset,
    )
    ssk_db = SSKSession()
    try:
        q = ssk_db.query(ScanJob).order_by(ScanJob.created_at.desc())
        if status:
            q = q.filter(ScanJob.status == status)
        total = q.count()
        rows = q.limit(limit).all()

        # 자산 정보 조인
        asset_ids = {r.asset_id for r in rows}
        assets = {a.id: a for a in ssk_db.query(SSKAsset).filter(SSKAsset.id.in_(asset_ids)).all()}

        items = []
        for r in rows:
            a = assets.get(r.asset_id)
            items.append({
                "job_id": r.id,
                "관리번호": a.name if a else None,
                "ip": a.ip if a else None,
                "scan_types": r.scan_types,
                "status": r.status,
                "progress": r.progress,
                "current_step": r.current_step,
                "started_at": r.started_at.isoformat() if r.started_at else None,
                "completed_at": r.completed_at.isoformat() if r.completed_at else None,
                "duration_sec": r.duration_sec,
                "crit_count": r.crit_count,
                "high_count": r.high_count,
                "med_count": r.med_count,
                "low_count": r.low_count,
                "info_count": r.info_count,
                "error_msg": r.error_msg,
                "triggered_by": r.triggered_by,
                "created_at": r.created_at.isoformat() if r.created_at else None,
            })
        return {"items": items, "total": total}
    finally:
        ssk_db.close()


@router.get("/scan/jobs/{job_id}")
def get_scan_job(
    job_id: str,
    current_user=Depends(get_current_user),
):
    """단일 스캔 작업 상태 (폴링용).

    프론트엔드에서 progress/status를 주기적으로 조회하여
    프로그레스 바 갱신에 사용.
    """
    if not _load_ssk():
        raise HTTPException(500, "SSK 모듈 미로드")

    from security_scan.db.schema import (
        SessionLocal as SSKSession, ScanJob, Asset as SSKAsset, Finding,
    )
    ssk_db = SSKSession()
    try:
        job = ssk_db.query(ScanJob).filter(ScanJob.id == job_id).first()
        if not job:
            raise HTTPException(404, "스캔 작업을 찾을 수 없습니다.")

        asset = ssk_db.query(SSKAsset).filter(SSKAsset.id == job.asset_id).first()
        finding_count = ssk_db.query(Finding).filter(Finding.scan_job_id == job_id).count()

        return {
            "job_id": job.id,
            "관리번호": asset.name if asset else None,
            "ip": asset.ip if asset else None,
            "scan_types": job.scan_types,
            "status": job.status,
            "progress": job.progress,
            "current_step": job.current_step,
            "started_at": job.started_at.isoformat() if job.started_at else None,
            "completed_at": job.completed_at.isoformat() if job.completed_at else None,
            "duration_sec": job.duration_sec,
            "crit_count": job.crit_count,
            "high_count": job.high_count,
            "med_count": job.med_count,
            "low_count": job.low_count,
            "info_count": job.info_count,
            "finding_count": finding_count,
            "error_msg": job.error_msg,
            "triggered_by": job.triggered_by,
            "created_at": job.created_at.isoformat() if job.created_at else None,
        }
    finally:
        ssk_db.close()


@router.post("/scan/jobs/{job_id}/cancel")
def cancel_scan_job(
    job_id: str,
    db: Session = Depends(lone_get_db),
    current_user=Depends(get_current_user),
):
    """진행 중인 스캔 강제 종료 표시 (실제 스캐너는 다음 체크포인트에서 종료)."""
    if not _load_ssk():
        raise HTTPException(500, "SSK 모듈 미로드")
    if current_user.role == "VIEWER":
        raise HTTPException(403, "권한 없음")

    from security_scan.db.schema import SessionLocal as SSKSession, ScanJob
    ssk_db = SSKSession()
    try:
        job = ssk_db.query(ScanJob).filter(ScanJob.id == job_id).first()
        if not job:
            raise HTTPException(404)
        if job.status not in ("queued", "running"):
            raise HTTPException(400, f"이미 {job.status} 상태인 작업은 취소할 수 없습니다.")
        job.status = "failed"
        job.error_msg = f"사용자 취소 ({current_user.user_id})"
        job.completed_at = datetime.now()
        ssk_db.commit()

        write_audit(
            db, user_id=current_user.user_id, action=ACT_SCAN,
            target_type="security.scan.cancel", target_id=job_id,
        )
        db.commit()
        return {"ok": True, "job_id": job_id, "status": "cancelled"}
    finally:
        ssk_db.close()


# ============================================================
# 자산별 스캔이력 / 취약점
# ============================================================
@router.get("/findings/by-asset/{mgmt_no}")
def findings_by_lone_asset(
    mgmt_no: str,
    current_user=Depends(get_current_user),
):
    """L-ONE 관리번호로 해당 자산의 취약점 + 스캔이력 조회.

    L-ONE 자산카드의 '보안' 탭에서 호출.
    """
    if not _load_ssk():
        return {"findings": [], "scan_jobs": [], "ssk_loaded": False}

    from security_scan.db.schema import (
        SessionLocal as SSKSession, Asset as SSKAsset, Finding, ScanJob,
    )
    ssk_db = SSKSession()
    try:
        asset = ssk_db.query(SSKAsset).filter(SSKAsset.name == mgmt_no).first()
        if not asset:
            return {
                "관리번호": mgmt_no,
                "asset_synced": False,
                "message": "이 자산은 SSK에 동기화되지 않았습니다. /api/security/sync 호출 필요.",
                "findings": [],
                "scan_jobs": [],
            }

        findings = ssk_db.query(Finding).filter(Finding.asset_id == asset.id).order_by(
            Finding.severity.desc(), Finding.last_seen.desc()
        ).all()
        jobs = ssk_db.query(ScanJob).filter(ScanJob.asset_id == asset.id).order_by(
            ScanJob.created_at.desc()
        ).limit(20).all()

        return {
            "관리번호": mgmt_no,
            "asset_synced": True,
            "ssk_asset_id": asset.id,
            "ip": asset.ip,
            "asset_type": asset.asset_type,
            "risk_score": asset.risk_score,
            "last_scan": asset.last_scan.isoformat() if asset.last_scan else None,
            "scan_types": asset.scan_types,
            "findings": [
                {
                    "id": f.id,
                    "scan_job_id": f.scan_job_id,
                    "vuln_id": f.vuln_id,
                    "scan_type": f.scan_type,
                    "severity": f.severity,
                    "cvss_score": f.cvss_score,
                    "title": f.title,
                    "description": (f.description or "")[:500],
                    "port": f.port,
                    "service": f.service,
                    "status": f.status,
                    "repeat_count": f.repeat_count,
                    "first_seen": f.first_seen.isoformat() if f.first_seen else None,
                    "last_seen": f.last_seen.isoformat() if f.last_seen else None,
                }
                for f in findings
            ],
            "scan_jobs": [
                {
                    "job_id": j.id,
                    "status": j.status,
                    "progress": j.progress,
                    "scan_types": j.scan_types,
                    "started_at": j.started_at.isoformat() if j.started_at else None,
                    "completed_at": j.completed_at.isoformat() if j.completed_at else None,
                    "crit_count": j.crit_count,
                    "high_count": j.high_count,
                    "med_count": j.med_count,
                    "low_count": j.low_count,
                }
                for j in jobs
            ],
        }
    finally:
        ssk_db.close()


@router.get("/findings/{finding_id}")
def get_finding_detail(
    finding_id: str,
    current_user=Depends(get_current_user),
):
    """취약점 상세 정보 (전체 description, 권고사항 포함)."""
    if not _load_ssk():
        raise HTTPException(500, "SSK 모듈 미로드")

    from security_scan.db.schema import SessionLocal as SSKSession, Finding, Asset as SSKAsset
    ssk_db = SSKSession()
    try:
        f = ssk_db.query(Finding).filter(Finding.id == finding_id).first()
        if not f:
            raise HTTPException(404)
        asset = ssk_db.query(SSKAsset).filter(SSKAsset.id == f.asset_id).first()

        # 모든 컬럼 dict로 변환
        detail = {c.name: getattr(f, c.name) for c in f.__table__.columns}
        # datetime → ISO
        for k, v in detail.items():
            if isinstance(v, datetime):
                detail[k] = v.isoformat()

        detail["관리번호"] = asset.name if asset else None
        detail["ip"] = asset.ip if asset else None
        return detail
    finally:
        ssk_db.close()


class FindingStatusUpdate(BaseModel):
    status: str = Field(..., description="open / in_progress / resolved / accepted")
    note: Optional[str] = None


@router.post("/findings/{finding_id}/status")
def update_finding_status(
    finding_id: str,
    body: FindingStatusUpdate,
    db: Session = Depends(lone_get_db),
    current_user=Depends(get_current_user),
):
    """취약점 상태 변경. (조치중/조치완료/수용 처리)"""
    if not _load_ssk():
        raise HTTPException(500, "SSK 모듈 미로드")
    if current_user.role == "VIEWER":
        raise HTTPException(403, "권한 없음")

    valid_status = ("open", "in_progress", "resolved", "accepted")
    if body.status not in valid_status:
        raise HTTPException(400, f"status는 {valid_status} 중 하나여야 합니다.")

    from security_scan.db.schema import SessionLocal as SSKSession, Finding
    ssk_db = SSKSession()
    try:
        f = ssk_db.query(Finding).filter(Finding.id == finding_id).first()
        if not f:
            raise HTTPException(404)
        old_status = f.status
        f.status = body.status
        # resolved/accepted로 변경 시 처리자/시각 기록
        if body.status in ("resolved", "accepted"):
            f.resolved_at = datetime.now()
            f.resolved_by = current_user.user_id
        if body.note:
            f.resolution_note = body.note
        ssk_db.commit()

        write_audit(
            db, user_id=current_user.user_id, action=ACT_SCAN,
            target_type="security.finding", target_id=finding_id,
            detail={"status_change": f"{old_status} → {body.status}", "note": body.note},
        )
        db.commit()
        return {"ok": True, "id": finding_id, "old_status": old_status, "new_status": body.status}
    finally:
        ssk_db.close()


# ============================================================
# 보안 대시보드
# ============================================================
@router.get("/dashboard")
def security_dashboard(
    db: Session = Depends(lone_get_db),
    current_user=Depends(get_current_user),
):
    """보안 대시보드 - L-ONE 자산과 SSK 취약점 통합 뷰."""
    if not _load_ssk():
        return {
            "ssk_loaded": False,
            "ssk_load_error": _ssk_load_error,
            "message": "SSK 모듈이 로드되지 않았습니다. /api/security/init 호출 필요.",
        }

    from security_scan.db.schema import (
        SessionLocal as SSKSession, Asset as SSKAsset, Finding, ScanJob,
    )
    ssk_db = SSKSession()
    try:
        total_assets = ssk_db.query(SSKAsset).count()
        scanned_assets = ssk_db.query(SSKAsset).filter(SSKAsset.last_scan.isnot(None)).count()
        total_findings = ssk_db.query(Finding).count()
        open_findings = ssk_db.query(Finding).filter(Finding.status == "open").count()

        from sqlalchemy import func
        severity_counts = dict(
            ssk_db.query(Finding.severity, func.count(Finding.id))
            .filter(Finding.status == "open")
            .group_by(Finding.severity)
            .all()
        )

        # 진행중 스캔
        running_scans = ssk_db.query(ScanJob).filter(
            ScanJob.status.in_(["queued", "running"])
        ).count()

        recent_jobs = ssk_db.query(ScanJob).order_by(ScanJob.created_at.desc()).limit(10).all()

        # 자산정보 조인
        asset_ids = {j.asset_id for j in recent_jobs}
        assets = {a.id: a for a in ssk_db.query(SSKAsset).filter(SSKAsset.id.in_(asset_ids)).all()}

        return {
            "ssk_loaded": True,
            "synced_assets": total_assets,
            "scanned_assets": scanned_assets,
            "scan_coverage_percent": round(scanned_assets / total_assets * 100, 1) if total_assets > 0 else 0,
            "running_scans": running_scans,
            "total_findings": total_findings,
            "open_findings": open_findings,
            "by_severity": {
                "critical": severity_counts.get("critical", 0),
                "high": severity_counts.get("high", 0),
                "medium": severity_counts.get("medium", 0),
                "low": severity_counts.get("low", 0),
                "info": severity_counts.get("info", 0),
            },
            "recent_scans": [
                {
                    "job_id": j.id,
                    "관리번호": assets.get(j.asset_id).name if j.asset_id in assets else None,
                    "ip": assets.get(j.asset_id).ip if j.asset_id in assets else None,
                    "status": j.status,
                    "progress": j.progress,
                    "scan_types": j.scan_types,
                    "crit_count": j.crit_count,
                    "high_count": j.high_count,
                    "created_at": j.created_at.isoformat() if j.created_at else None,
                }
                for j in recent_jobs
            ],
        }
    finally:
        ssk_db.close()


@router.get("/info")
def get_ssk_info(current_user=Depends(get_current_user)):
    """SecurityScanKit 통합 안내 정보."""
    return {
        "name": "SecurityScanKit (통합 모드)",
        "original_repo": "https://github.com/mano2126/SecurityScanKit",
        "integration_status": "W5-2 진행: 비동기 스캔 큐 + 자산별 이력 + 가상화 IP 추출",
        "scanners": [
            {"name": "port", "desc": "포트 스캔 (nmap + socket)"},
            {"name": "web",  "desc": "웹 보안 (OWASP, 헤더, 경로)"},
            {"name": "ssl",  "desc": "SSL/TLS 인증서, 암호화 스위트"},
            {"name": "db",   "desc": "DB 노출 점검"},
            {"name": "network", "desc": "SNMP, Telnet, 기본 자격증명"},
        ],
        "standalone_mode": {
            "available": True,
            "description": "별도 백엔드로도 실행 가능: backend/security_scan/_ssk_main.py",
            "command": "cd backend/security_scan && uvicorn _ssk_main:app --port 8001",
        },
    }
