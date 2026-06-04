"""전산실 실장도(Rack Layout) 모델.

v3.26.3_hotfix_040 (2026-05-14) - 본부장님 본질:
  IT시스템기획 > 자산관리 > 전산실 실장도.
  기존 엑셀(L-ONE 전산실실장도 v1.2) 관리를 벗어나, 실제 전산센터
  Rack 에 장착된 장비 구성을 DB 로 관리한다. 운영자가 화면에서
  장비를 선택해 Rack 의 특정 U 위치에 장착/이동/제거할 수 있고,
  Cisco DCNM 스타일의 실물 페이스플레이트로 시각화한다.

  설계:
    Rack       = 랙 1개 (마스터). 평면도상의 한 칸.
    RackDevice = 그 랙에 장착된 장비 1개 (U 위치 + 종류 + 정보).

  데이터 출처: 엑셀 '2F' 시트 372개 장비를 시드로 적재
  (scripts/seed_rackmap.py). 이후는 화면 CRUD 로 관리.
"""
from datetime import datetime
from sqlalchemy import Column, Integer, String, DateTime, Text, ForeignKey, Index
from sqlalchemy.orm import relationship
from core.database import Base


class Rack(Base):
    """랙 1개 = 1 row. 전산실 평면도의 한 칸."""
    __tablename__ = "rack"

    id = Column(Integer, primary_key=True, autoincrement=True)
    rack_no = Column(String(32), nullable=False, unique=True, index=True,
                     comment="랙 자산번호 예: 02AD62")
    name = Column(String(64), nullable=True, comment="랙 이름 예: INT-Pool1 #1")
    floor = Column(String(16), nullable=False, default="2F",
                   comment="층/구역 예: 2F / DR")
    idx = Column(Integer, nullable=False, default=0,
                 comment="평면도 배치 순서 (1~17)")
    total_u = Column(Integer, nullable=False, default=42, comment="랙 총 U 수")
    note = Column(Text, nullable=True)

    created_at = Column(DateTime, nullable=False, default=datetime.utcnow)
    updated_at = Column(DateTime, nullable=False, default=datetime.utcnow,
                        onupdate=datetime.utcnow)

    devices = relationship("RackDevice", back_populates="rack",
                           cascade="all, delete-orphan",
                           order_by="desc(RackDevice.u_top)")

    def to_dict(self, with_devices: bool = True) -> dict:
        d = {
            "id": self.id,
            "rack_no": self.rack_no,
            "name": self.name or f"RACK #{self.idx}",
            "floor": self.floor,
            "idx": self.idx,
            "total_u": self.total_u,
            "note": self.note,
        }
        if with_devices:
            d["devices"] = [dev.to_dict() for dev in self.devices]
            d["device_count"] = len(self.devices)
            d["used_u"] = sum((dev.u_size or 1) for dev in self.devices)
        return d


class RackDevice(Base):
    """랙에 장착된 장비 1개 = 1 row."""
    __tablename__ = "rack_device"

    id = Column(Integer, primary_key=True, autoincrement=True)
    rack_id = Column(Integer, ForeignKey("rack.id", ondelete="CASCADE"),
                     nullable=False, index=True)

    asset_no = Column(String(64), nullable=True, index=True,
                      comment="장비 자산번호 예: 서24-001 / 네23-021 (자산 DB 연결 키)")
    mfr = Column(String(64), nullable=True, comment="제조사 예: DELL")
    model = Column(String(128), nullable=True, comment="모델명 예: R760XA")
    usage = Column(String(255), nullable=True, comment="용도 예: AI LLM 서버 psllmap01")
    kind = Column(String(16), nullable=False, default="etc",
                  comment="server/network/storage/security/etc")
    status = Column(String(16), nullable=False, default="online",
                    comment="online/offline - v3.26.4_hotfix_041")

    u_top = Column(Integer, nullable=True, comment="장비 최상단 U (예: 25)")
    u_bottom = Column(Integer, nullable=True, comment="장비 최하단 U (1U 장비면 u_top과 동일)")
    u_size = Column(Integer, nullable=False, default=1, comment="차지하는 U 수")

    created_at = Column(DateTime, nullable=False, default=datetime.utcnow)
    updated_at = Column(DateTime, nullable=False, default=datetime.utcnow,
                        onupdate=datetime.utcnow)

    rack = relationship("Rack", back_populates="devices")

    __table_args__ = (
        Index("ix_rackdev_rack_u", "rack_id", "u_top"),
    )

    def to_dict(self) -> dict:
        return {
            "id": self.id,
            "rack_id": self.rack_id,
            "asset_no": self.asset_no,
            "mfr": self.mfr,
            "model": self.model,
            "usage": self.usage,
            "kind": self.kind,
            "status": self.status or "online",
            "u_top": self.u_top,
            "u_bottom": self.u_bottom,
            "u_size": self.u_size,
        }
