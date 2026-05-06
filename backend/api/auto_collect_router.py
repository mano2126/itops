"""
자산 자동수집 + 크리덴셜 관리 API.

엔드포인트:

  자동수집:
    POST /api/auto-collect/asset/{kind}/{asset_id}
        → 백그라운드로 Phase 1 수집 시작. 즉시 result_id 반환.
    GET  /api/auto-collect/results/{result_id}
        → 수집 진행상태 + 결과 + 제안값 조회 (폴링용)
    POST /api/auto-collect/results/{result_id}/apply
        → 사용자가 선택한 항목만 자산 테이블에 적용
    POST /api/auto-collect/results/{result_id}/reject
        → 적용 안 함 (이력만 남김)
    GET  /api/auto-collect/asset/{kind}/{asset_id}/history
        → 해당 자산의 수집 이력

  크리덴셜:
    GET  /api/credentials                     : 목록 (비밀값 마스킹)
    POST /api/credentials                     : 신규 등록
    PUT  /api/credentials/{id}                : 수정
    DELETE /api/credentials/{id}              : 삭제
    POST /api/credentials/{id}/test           : 연결 테스트 (Phase 2)
"""
import json
import ipaddress
from datetime import datetime
from typing import Optional, List, Dict, Any
from fastapi import APIRouter, Depends, HTTPException, BackgroundTasks, Request
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from core.database import get_db, SessionLocal
from core.auth import (
    get_current_user, require_roles, ROLE_ADMIN, ROLE_VIEWER,
)
from core.audit import write_audit, ACT_CREATE, ACT_UPDATE, ACT_DELETE
from core.crypto import encrypt, decrypt, mask, is_master_key_available
from models import (
    Credential, AutoCollectResult,
    AssetPhysical, AssetVirtual, AssetNetwork, AssetStorage,
    AssetEtc, AssetIdle, AssetDatabase, AssetChangeHistory,
)
from auto_collect import collect_phase1, map_to_asset_fields


router = APIRouter(prefix="/api", tags=["auto-collect"])


# ============================================================
# 자산 종류 매핑
# ============================================================
ASSET_KIND_MAP = {
    "physical": AssetPhysical,
    "virtual":  AssetVirtual,
    "network":  AssetNetwork,
    "storage":  AssetStorage,
    "etc":      AssetEtc,
    "idle":     AssetIdle,
    "database": AssetDatabase,
}


def _get_asset_model(kind: str):
    if kind not in ASSET_KIND_MAP:
        raise HTTPException(404, f"알 수 없는 자산종류: {kind}")
    return ASSET_KIND_MAP[kind]


def _get_asset_ip(asset_obj, kind: str) -> Optional[str]:
    """자산 객체에서 IP 주소 추출. 가상화는 raw_json에서 추출."""
    # 표준 IP 컬럼
    for col in ("IP_Address", "Service_IP"):
        if hasattr(asset_obj, col):
            v = getattr(asset_obj, col)
            if v:
                return v

    # 가상화는 raw_json에서
    if hasattr(asset_obj, "raw_json") and asset_obj.raw_json:
        try:
            d = json.loads(asset_obj.raw_json)
            for k, v in d.items():
                if v and isinstance(v, str) and ("IP" in k or "주소" in k):
                    import re
                    m = re.search(r"\b(?:\d{1,3}\.){3}\d{1,3}\b", v)
                    if m:
                        return m.group(0)
        except Exception:
            pass
    return None


# ============================================================
# 크리덴셜 매칭 (IP 패턴)
# ============================================================
def _ip_matches_pattern(ip: str, pattern: str) -> bool:
    """IP가 패턴에 매치되는지. 패턴 형식: CIDR / 정확한 IP / 와일드카드 / *"""
    if not pattern or pattern == "*":
        return True
    pattern = pattern.strip()
    # CIDR
    if "/" in pattern:
        try:
            return ipaddress.ip_address(ip) in ipaddress.ip_network(pattern, strict=False)
        except Exception:
            return False
    # 와일드카드
    if "*" in pattern:
        import fnmatch
        return fnmatch.fnmatch(ip, pattern)
    # 정확한 IP
    return ip == pattern


def _find_matching_credentials(db: Session, ip: str, cred_type: str) -> List[Credential]:
    """해당 IP에 적용 가능한 크리덴셜 후보들 (priority desc)."""
    candidates = db.query(Credential).filter(
        Credential.cred_type == cred_type,
        Credential.is_active == True,
    ).order_by(Credential.priority.desc()).all()
    matched = [c for c in candidates if _ip_matches_pattern(ip, c.target_pattern or "*")]
    return matched


# ============================================================
# 자동수집 - 백그라운드 작업
# ============================================================
def _run_auto_collect(result_id: int, ip: str, kind: str, asset_id: int):
    """백그라운드 작업으로 Phase 1 수집 실행 + 포트 정보 자동 저장."""
    db = SessionLocal()
    try:
        result_row = db.query(AutoCollectResult).filter(AutoCollectResult.id == result_id).first()
        if not result_row:
            return

        # SNMP community 후보
        snmp_creds = _find_matching_credentials(db, ip, "snmp_v2c")
        communities: List[str] = []
        for c in snmp_creds:
            try:
                communities.append(decrypt(c.encrypted_secret))
            except Exception:
                pass
        for default in ("public", "lottecap_ro"):
            if default not in communities:
                communities.append(default)

        # Phase 1 수집 실행
        collect = collect_phase1(ip, snmp_communities=communities)

        # 자산 컬럼 제안값 매핑
        suggestions = map_to_asset_fields(collect, kind)
        collect["suggestions"] = suggestions

        result_row.result_json = json.dumps(collect, ensure_ascii=False)
        result_row.status = "pending"

        # 포트 정보는 사실(fact) 정보이므로 자동 저장 (사용자 선택 불필요)
        # 다른 컬럼(OS_Version 등)은 사용자가 검토 후 적용
        ports_open_services = collect.get("ports", {}).get("open_services", [])
        if ports_open_services or collect.get("ports") is not None:  # 스캔 시도가 있었다면
            model_cls = ASSET_KIND_MAP.get(kind)
            if model_cls:
                asset = db.query(model_cls).filter(model_cls.id == asset_id).first()
                if asset:
                    old_ports = asset.open_ports or ""
                    new_ports_json = json.dumps(ports_open_services, ensure_ascii=False)
                    if old_ports != new_ports_json:
                        asset.open_ports = new_ports_json
                        asset.open_ports_scanned_at = datetime.now()

                        # 변경이력에 기록 (단, 너무 자주 기록되면 노이즈 → 포트 변화 있을 때만)
                        try:
                            old_set = set((p.get("port"), p.get("service"))
                                          for p in (json.loads(old_ports) if old_ports else []))
                        except Exception:
                            old_set = set()
                        new_set = set((p["port"], p["service"]) for p in ports_open_services)

                        if old_set != new_set:
                            opened = sorted([p for p, s in (new_set - old_set)])
                            closed = sorted([p for p, s in (old_set - new_set)])
                            change_summary_parts = []
                            if opened:
                                change_summary_parts.append(f"신규 열림: {opened}")
                            if closed:
                                change_summary_parts.append(f"닫힘: {closed}")
                            db.add(AssetChangeHistory(
                                asset_table=model_cls.__tablename__,
                                관리번호=asset.관리번호,
                                change_type="UPDATE",
                                field_name="open_ports",
                                before_value=old_ports[:500] if old_ports else None,
                                after_value=new_ports_json[:500],
                                changed_by=result_row.collected_by,
                                memo=f"자동수집(포트변화) {' / '.join(change_summary_parts)}"[:500],
                            ))

        db.commit()
    except Exception as e:
        result_row = db.query(AutoCollectResult).filter(AutoCollectResult.id == result_id).first()
        if result_row:
            result_row.result_json = json.dumps({"error": str(e)})
            result_row.status = "failed"
            db.commit()
    finally:
        db.close()


class ProbeIPRequest(BaseModel):
    """등록 전 IP 사전조사 요청."""
    ip: str = Field(..., description="조사할 IP 주소")
    timeout_sec: Optional[int] = Field(15, description="최대 대기 초")


@router.post("/auto-collect/probe-ip")
def probe_ip_for_registration(
    body: ProbeIPRequest,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """등록 화면에서 IP만 가지고 정보 수집 (동기 호출).

    아직 자산이 DB에 없는 상태에서 IP만으로 정보 수집.
    백그라운드 큐 대신 동기 호출 - 등록 화면 UX를 위해 짧은 timeout.

    Returns:
        - duplicate_check: 다른 자산에 이미 쓰는 IP인지
        - probe_result: 자동수집 결과 (suggestions 포함)
        - field_suggestions: { 컬럼명: 값 } 형식의 폼 자동채움용
    """
    if current_user.role == ROLE_VIEWER:
        raise HTTPException(403, "조회전용 권한입니다.")

    import re
    if not re.match(r"^(?:\d{1,3}\.){3}\d{1,3}$", body.ip):
        raise HTTPException(400, "올바른 IPv4 형식이 아닙니다.")

    # 1. SNMP community 후보 수집
    snmp_creds = _find_matching_credentials(db, body.ip, "snmp_v2c")
    communities: List[str] = []
    for c in snmp_creds:
        try:
            communities.append(decrypt(c.encrypted_secret))
        except Exception:
            pass
    for default in ("public", "lottecap_ro"):
        if default not in communities:
            communities.append(default)

    # 2. 동기 수집 실행 (timeout 짧게)
    try:
        collect = collect_phase1(
            body.ip,
            snmp_communities=communities,
            timeout_short=1.0,  # 빠른 응답 우선
            timeout_med=2.5,
        )
    except Exception as e:
        return {
            "ip": body.ip,
            "ok": False,
            "error": f"수집 실패: {type(e).__name__}: {e}",
        }

    # 3. 자산 컬럼 제안값 생성 (kind 무관 공통)
    suggestions = map_to_asset_fields(collect, asset_kind="generic")

    # 4. 폼 자동채움용 평탄화 (값만 추출, source/confidence 제외)
    field_suggestions = {}
    for field_name, info in suggestions.items():
        field_suggestions[field_name] = info["value"]

    # 5. IP 자체와 열린 포트 정보도 추가
    field_suggestions["IP_Address"] = body.ip
    open_ports = collect.get("ports", {}).get("open_services", [])
    if open_ports:
        # open_ports는 등록 시 자동 저장 안 됨 (등록 후 수동 자동수집 시 저장)
        # 다만 화면 표시는 함
        pass

    return {
        "ip": body.ip,
        "ok": True,
        "alive": collect.get("alive_inferred", False),
        "open_ports": [p["port"] for p in open_ports],
        "open_services": open_ports,
        "rdns_hostname": collect.get("reverse_dns", {}).get("hostname"),
        "snmp_ok": collect.get("snmp", {}).get("ok", False),
        "snmp_sysDescr": collect.get("snmp", {}).get("sysDescr"),
        "snmp_sysName": collect.get("snmp", {}).get("sysName"),
        "ssl_cert": collect.get("ssl_cert"),
        "field_suggestions": field_suggestions,
        "suggestions_with_meta": suggestions,  # 어떤 source인지도 표시 가능
    }


@router.post("/auto-collect/asset/{kind}/{asset_id}")
def start_auto_collect(
    kind: str,
    asset_id: int,
    bg: BackgroundTasks,
    request: Request,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    if current_user.role == ROLE_VIEWER:
        raise HTTPException(403, "조회전용 권한입니다.")

    model_cls = _get_asset_model(kind)
    asset = db.query(model_cls).filter(model_cls.id == asset_id).first()
    if not asset:
        raise HTTPException(404, "자산을 찾을 수 없습니다.")

    ip = _get_asset_ip(asset, kind)
    if not ip:
        raise HTTPException(400, "이 자산은 IP 주소가 등록되어 있지 않습니다. 먼저 IP를 입력하세요.")

    # 결과 행 생성 (status=running)
    result_row = AutoCollectResult(
        asset_table=model_cls.__tablename__,
        asset_id=asset_id,
        asset_mgmt_no=asset.관리번호,
        asset_ip=ip,
        collected_by=current_user.user_id,
        collector_phase="phase1",
        collectors_used="ping,port,http,ssl,snmp_v2c,reverse_dns",
        status="running",
    )
    db.add(result_row)
    db.commit()
    db.refresh(result_row)

    # 백그라운드 작업
    bg.add_task(_run_auto_collect, result_row.id, ip, kind, asset_id)

    write_audit(
        db, user_id=current_user.user_id, action="AUTO_COLLECT",
        target_type=f"asset.{kind}", target_id=str(asset_id),
        detail={"result_id": result_row.id, "ip": ip},
        ip_address=request.client.host if request.client else None,
    )
    db.commit()

    return {
        "ok": True,
        "result_id": result_row.id,
        "ip": ip,
        "status": "running",
        "poll_url": f"/api/auto-collect/results/{result_row.id}",
    }


@router.get("/auto-collect/results/{result_id}")
def get_collect_result(
    result_id: int,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """수집 결과 조회 (폴링용)."""
    row = db.query(AutoCollectResult).filter(AutoCollectResult.id == result_id).first()
    if not row:
        raise HTTPException(404)

    out = {
        "result_id": row.id,
        "asset_table": row.asset_table,
        "asset_id": row.asset_id,
        "asset_mgmt_no": row.asset_mgmt_no,
        "asset_ip": row.asset_ip,
        "collected_at": row.collected_at.isoformat() if row.collected_at else None,
        "collected_by": row.collected_by,
        "phase": row.collector_phase,
        "collectors": row.collectors_used,
        "status": row.status,
        "applied_at": row.applied_at.isoformat() if row.applied_at else None,
        "applied_by": row.applied_by,
        "applied_fields": json.loads(row.applied_fields) if row.applied_fields else None,
    }
    if row.result_json:
        try:
            out["result"] = json.loads(row.result_json)
        except Exception:
            out["result"] = {"raw": row.result_json}
    return out


class ApplyBody(BaseModel):
    fields_to_apply: List[str] = Field(..., description="적용할 컬럼명 리스트")


@router.post("/auto-collect/results/{result_id}/apply")
def apply_collect_result(
    result_id: int, body: ApplyBody, request: Request,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """수집된 제안값 중 사용자가 선택한 항목만 자산 테이블에 적용."""
    if current_user.role == ROLE_VIEWER:
        raise HTTPException(403)

    row = db.query(AutoCollectResult).filter(AutoCollectResult.id == result_id).first()
    if not row:
        raise HTTPException(404)
    if row.status != "pending":
        raise HTTPException(400, f"적용 가능 상태가 아닙니다 (현재: {row.status})")

    # 자산 모델 로드
    kind = None
    for k, m in ASSET_KIND_MAP.items():
        if m.__tablename__ == row.asset_table:
            kind = k
            model_cls = m
            break
    if kind is None:
        raise HTTPException(500, f"알 수 없는 테이블: {row.asset_table}")

    asset = db.query(model_cls).filter(model_cls.id == row.asset_id).first()
    if not asset:
        raise HTTPException(404, "자산이 삭제되었습니다.")

    # 제안값 추출
    result_data = json.loads(row.result_json)
    suggestions = result_data.get("suggestions", {})

    valid_cols = {c.name for c in model_cls.__table__.columns}
    applied: List[str] = []

    for field in body.fields_to_apply:
        if field not in suggestions:
            continue
        if field not in valid_cols:
            continue
        new_value = suggestions[field]["value"]
        old_value = getattr(asset, field, None)
        if old_value == new_value:
            continue

        # 변경이력 기록 (자동수집 표시)
        db.add(AssetChangeHistory(
            asset_table=model_cls.__tablename__,
            관리번호=asset.관리번호,
            change_type="UPDATE",
            field_name=field,
            before_value=str(old_value) if old_value is not None else None,
            after_value=str(new_value) if new_value is not None else None,
            changed_by=current_user.user_id,
            memo=f"자동수집(source={suggestions[field].get('source','?')})",
        ))
        setattr(asset, field, new_value)
        applied.append(field)

    asset.updated_by = current_user.user_id
    row.status = "applied"
    row.applied_at = datetime.now()
    row.applied_by = current_user.user_id
    row.applied_fields = json.dumps(applied, ensure_ascii=False)

    write_audit(
        db, user_id=current_user.user_id, action="AUTO_COLLECT_APPLY",
        target_type=f"asset.{kind}", target_id=str(row.asset_id),
        detail={"applied_fields": applied, "result_id": result_id},
        ip_address=request.client.host if request.client else None,
    )
    db.commit()

    return {"ok": True, "applied_fields": applied, "count": len(applied)}


@router.post("/auto-collect/results/{result_id}/reject")
def reject_collect_result(
    result_id: int,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """수집 결과 거부 (이력만 남기고 적용하지 않음)."""
    row = db.query(AutoCollectResult).filter(AutoCollectResult.id == result_id).first()
    if not row:
        raise HTTPException(404)
    row.status = "rejected"
    row.applied_by = current_user.user_id
    row.applied_at = datetime.now()
    db.commit()
    return {"ok": True}


@router.get("/auto-collect/asset/{kind}/{asset_id}/history")
def collect_history(
    kind: str, asset_id: int,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """자산의 자동수집 이력."""
    model_cls = _get_asset_model(kind)
    rows = db.query(AutoCollectResult).filter(
        AutoCollectResult.asset_table == model_cls.__tablename__,
        AutoCollectResult.asset_id == asset_id,
    ).order_by(AutoCollectResult.collected_at.desc()).limit(20).all()
    return [
        {
            "result_id": r.id,
            "collected_at": r.collected_at.isoformat() if r.collected_at else None,
            "collected_by": r.collected_by,
            "phase": r.collector_phase,
            "status": r.status,
            "applied_fields": json.loads(r.applied_fields) if r.applied_fields else None,
            "applied_at": r.applied_at.isoformat() if r.applied_at else None,
        }
        for r in rows
    ]


# ============================================================
# 크리덴셜 관리 (ADMIN 전용)
# ============================================================
class CredentialCreate(BaseModel):
    name: str
    description: Optional[str] = ""
    cred_type: str = Field(..., description="ssh/wmi/snmp_v2c/snmp_v3/vcenter")
    username: Optional[str] = ""
    domain: Optional[str] = ""
    secret: str = Field(..., description="평문 비밀번호 / community / private_key")
    aux_secret: Optional[str] = ""
    target_pattern: Optional[str] = "*"
    priority: Optional[int] = 0
    is_active: Optional[bool] = True


class CredentialUpdate(BaseModel):
    description: Optional[str] = None
    username: Optional[str] = None
    domain: Optional[str] = None
    secret: Optional[str] = None              # 미입력 시 기존 값 유지
    aux_secret: Optional[str] = None
    target_pattern: Optional[str] = None
    priority: Optional[int] = None
    is_active: Optional[bool] = None


def _serialize_cred(c: Credential) -> dict:
    """크리덴셜 직렬화. 비밀값은 마스킹."""
    return {
        "id": c.id,
        "name": c.name,
        "description": c.description,
        "cred_type": c.cred_type,
        "username": c.username,
        "domain": c.domain,
        "secret_masked": "*" * 8 + " (암호화됨)" if c.encrypted_secret else "",
        "has_aux_secret": bool(c.encrypted_aux),
        "target_pattern": c.target_pattern,
        "priority": c.priority,
        "is_active": c.is_active,
        "created_by": c.created_by,
        "created_at": c.created_at.isoformat() if c.created_at else None,
        "updated_by": c.updated_by,
        "updated_at": c.updated_at.isoformat() if c.updated_at else None,
        "last_used_at": c.last_used_at.isoformat() if c.last_used_at else None,
        "last_used_by": c.last_used_by,
    }


@router.get("/credentials")
def list_credentials(
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """크리덴셜 목록. 모든 사용자 조회 가능하지만 비밀값은 마스킹."""
    rows = db.query(Credential).order_by(Credential.cred_type, Credential.name).all()
    return {
        "items": [_serialize_cred(c) for c in rows],
        "total": len(rows),
        "master_key_available": is_master_key_available(),
    }


@router.post("/credentials")
def create_credential(
    body: CredentialCreate, request: Request,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles(ROLE_ADMIN)),
):
    """크리덴셜 신규 등록 (ADMIN 전용)."""
    if not is_master_key_available():
        raise HTTPException(500, "마스터키 사용 불가. core/crypto.py 점검 필요.")

    if db.query(Credential).filter(Credential.name == body.name).first():
        raise HTTPException(400, f"이미 존재하는 이름: {body.name}")

    valid_types = {"ssh", "wmi", "snmp_v2c", "snmp_v3", "vcenter"}
    if body.cred_type not in valid_types:
        raise HTTPException(400, f"cred_type은 {valid_types} 중 하나여야 합니다.")

    obj = Credential(
        name=body.name,
        description=body.description or "",
        cred_type=body.cred_type,
        username=body.username or "",
        domain=body.domain or "",
        encrypted_secret=encrypt(body.secret),
        encrypted_aux=encrypt(body.aux_secret) if body.aux_secret else "",
        target_pattern=body.target_pattern or "*",
        priority=body.priority or 0,
        is_active=body.is_active if body.is_active is not None else True,
        created_by=current_user.user_id,
        updated_by=current_user.user_id,
    )
    db.add(obj)
    write_audit(
        db, user_id=current_user.user_id, action=ACT_CREATE,
        target_type="credential", target_id=body.name,
        detail={"cred_type": body.cred_type, "target_pattern": body.target_pattern},
        ip_address=request.client.host if request.client else None,
    )
    db.commit()
    db.refresh(obj)
    return _serialize_cred(obj)


@router.put("/credentials/{cred_id}")
def update_credential(
    cred_id: int, body: CredentialUpdate, request: Request,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles(ROLE_ADMIN)),
):
    """크리덴셜 수정. secret이 None이면 기존 값 유지."""
    obj = db.query(Credential).filter(Credential.id == cred_id).first()
    if not obj:
        raise HTTPException(404)

    changes = []
    for field in ("description", "username", "domain", "target_pattern", "priority", "is_active"):
        new_v = getattr(body, field)
        if new_v is not None and getattr(obj, field) != new_v:
            changes.append(field)
            setattr(obj, field, new_v)
    if body.secret is not None and body.secret != "":
        obj.encrypted_secret = encrypt(body.secret)
        changes.append("secret")
    if body.aux_secret is not None:
        obj.encrypted_aux = encrypt(body.aux_secret) if body.aux_secret else ""
        changes.append("aux_secret")

    obj.updated_by = current_user.user_id

    if changes:
        write_audit(
            db, user_id=current_user.user_id, action=ACT_UPDATE,
            target_type="credential", target_id=obj.name,
            detail={"changed_fields": changes},
            ip_address=request.client.host if request.client else None,
        )
    db.commit()
    db.refresh(obj)
    return _serialize_cred(obj)


@router.delete("/credentials/{cred_id}")
def delete_credential(
    cred_id: int, request: Request,
    db: Session = Depends(get_db),
    current_user=Depends(require_roles(ROLE_ADMIN)),
):
    """크리덴셜 삭제 (ADMIN 전용)."""
    obj = db.query(Credential).filter(Credential.id == cred_id).first()
    if not obj:
        raise HTTPException(404)
    name = obj.name
    write_audit(
        db, user_id=current_user.user_id, action=ACT_DELETE,
        target_type="credential", target_id=name,
        ip_address=request.client.host if request.client else None,
    )
    db.delete(obj)
    db.commit()
    return {"ok": True, "deleted": name}


@router.get("/credentials/health")
def credential_health(current_user=Depends(get_current_user)):
    """크리덴셜 시스템 상태 점검."""
    return {
        "master_key_available": is_master_key_available(),
        "encryption_algorithm": "AES-256-GCM",
        "key_storage": "환경변수 ITOPS_MASTER_KEY 또는 ~/.itops/master.key",
    }
