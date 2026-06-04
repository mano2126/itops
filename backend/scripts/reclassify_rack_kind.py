"""rack_device.kind 재분류.

v3.26.9_hotfix_055 - 종류 자동분류 오류 수정.
  "~서버"(컴퓨팅)가 network 로 오분류된 것 등을 바로잡는다.
  분류 우선순위: 보안 → 스토리지 → 네트워크(L2/L3/스위치 명시)
              → 서버 → 기타

실행:
  cd D:\\project\\itops\\backend
  .\\venv\\Scripts\\python.exe scripts\\reclassify_rack_kind.py
"""
import sys, os
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import core.database as _dbmod
from models import RackDevice

SessionLocal = getattr(_dbmod, "SessionLocal", None)
if SessionLocal is None:
    def SessionLocal():
        return next(_dbmod.get_db())


def classify(usage, model, mfr):
    u = ((usage or "") + " " + (model or "") + " " + (mfr or "")).lower()
    sec = ["방화벽","ips","ddos","apt","백신","pms","가드존","유해","웹방화","waf","tms",
           "ahnlab","somansa","penta","secui","fortinet","genians","monitorapp","webkeeper","vpn"]
    stor = ["스토리지","storage"," san","nas ","exa stor","scaleway"," vtl","vtl ","백업 장비","백업장비","lto"]
    net = [" l2"," l3","l2#","l3#","l2 #","l3 #","스위치","switch","라우터","router",
           "백본","interconnect","tor ","san 스위치","회선","fep"]
    srv = ["서버","server","db ","db#","db서버","엔진","engine","stt","녹취","vmware",
           "node","pool","llm","디코딩","aacc","미디어","ivr","was","ldap","dns","cti"]
    if any(k in u for k in sec): return "security"
    if any(k in u for k in stor): return "storage"
    if any(k in u for k in net): return "network"
    if any(k in u for k in srv): return "server"
    if any(k in u for k in ["kvm","콘솔","모니터","pdu"]): return "etc"
    return "etc"


def main():
    db = SessionLocal()
    try:
        devs = db.query(RackDevice).all()
        changed = 0
        for d in devs:
            new = classify(d.usage, d.model, d.mfr)
            if d.kind != new:
                d.kind = new
                changed += 1
        db.commit()
        print(f"[OK] 재분류 완료: 전체 {len(devs)}건 중 {changed}건 변경")
    finally:
        db.close()


if __name__ == "__main__":
    main()
