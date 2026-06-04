/**
 * 전산실 실장도 — Enterprise NOC View (Cisco DCNM 스타일)
 * IT시스템기획 > 자산관리 > 전산실 실장도
 *
 * v3.26.3_hotfix_040 (2026-05-14) - 본부장님 본질:
 *   구식 엑셀 실장도를 벗어나, 실제 Rack 에 실물 장비가 장착된
 *   것처럼 보이는 운영 화면. 장비 종류별 정밀 페이스플레이트
 *   (서버 베젤 / 스위치 포트 / 스토리지 트레이) + 포트 LED 점멸.
 *   좌측 콘솔 select box 로 장비를 골라 U 위치에 장착(DB 저장).
 *
 *   데이터: rack / rack_device 테이블 (GET /api/rackmap)
 */
import React, { useState, useMemo, useEffect, useCallback } from "react";
import api from "../../api/client";

const KIND: Record<string, { label: string; c: string; glow: string; led: string }> = {
  server:   { label: "서버",     c: "#22d3a7", glow: "rgba(34,211,167,.5)",  led: "#3bf7c0" },
  network:  { label: "네트워크", c: "#4f9dff", glow: "rgba(79,157,255,.5)",  led: "#6cb6ff" },
  storage:  { label: "스토리지", c: "#c084fc", glow: "rgba(192,132,252,.45)", led: "#d8b4fe" },
  security: { label: "보안",     c: "#ff6b6b", glow: "rgba(255,107,107,.45)", led: "#ff8f8f" },
  etc:      { label: "기타",     c: "#94a3b8", glow: "rgba(148,163,184,.4)",  led: "#cbd5e1" },
};
const KIND_KEYS = ["server", "network", "storage", "security", "etc"];
const U_TOTAL = 42;

interface Dev {
  id: number; rack_id: number; asset_no: string | null; mfr: string | null;
  model: string | null; usage: string | null; kind: string; status?: string;
  u_top: number | null; u_bottom: number | null; u_size: number;
}
interface RackT {
  id: number; rack_no: string; name: string; floor: string; idx: number;
  total_u: number; devices: Dev[]; device_count: number; used_u: number;
}

export default function RackMapView() {
  const [racks, setRacks] = useState<RackT[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");
  const [selRackId, setSelRackId] = useState<number | null>(null);
  const [selDevId, setSelDevId] = useState<number | null>(null);
  const [mountingId, setMountingId] = useState<number | null>(null);
  const [query, setQuery] = useState("");

  // 장착 콘솔
  const [pkRack, setPkRack] = useState("");
  const [pkKind, setPkKind] = useState("all");
  const [pkDevId, setPkDevId] = useState("");

  // v3.26.4_hotfix_041 - 전체화면 3D / 등록폼
  const [view3d, setView3d] = useState(false);
  const [theme, setTheme] = useState<"light" | "dark">("light");  // v3.26.5_hotfix_042 - 디폴트 라이트
  const [showReg, setShowReg] = useState(false);
  const [reg, setReg] = useState({
    asset_no: "", mfr: "", model: "", usage: "", kind: "server", u_top: 1, u_size: 1,
  });
  const [busy, setBusy] = useState(false);

  // 온/오프라인 토글
  async function toggleStatus(dev: Dev) {
    const next = (dev.status === "offline") ? "online" : "offline";
    try {
      await api.patch(`/rackmap/device/${dev.id}/status`, { status: next });
      await load();
    } catch (e: any) {
      alert(e?.response?.data?.detail || "상태 변경 실패");
    }
  }

  // 삭제
  async function removeDevice(dev: Dev) {
    if (!window.confirm(`'${dev.asset_no || dev.usage || "장비"}' 를 랙에서 제거할까요?`)) return;
    try {
      await api.delete(`/rackmap/device/${dev.id}`);
      setSelDevId(null);
      await load();
    } catch (e: any) {
      alert(e?.response?.data?.detail || "삭제 실패");
    }
  }

  // 장비 상세 수정 저장 (PUT)
  async function saveDevice(dev: Dev, patch: Partial<Dev>) {
    const body = {
      asset_no: patch.asset_no ?? dev.asset_no,
      mfr: patch.mfr ?? dev.mfr,
      model: patch.model ?? dev.model,
      usage: patch.usage ?? dev.usage,
      kind: patch.kind ?? dev.kind,
      status: patch.status ?? dev.status ?? "online",
      u_top: patch.u_top ?? dev.u_top,
      u_size: patch.u_size ?? dev.u_size,
    };
    try {
      await api.put(`/rackmap/device/${dev.id}`, body);
      await load();
      focusDevice(dev.rack_id, dev.id);
      return true;
    } catch (e: any) {
      alert(e?.response?.data?.detail || "저장 실패 (U 위치 충돌일 수 있습니다)");
      return false;
    }
  }

  // 신규 등록
  async function registerDevice() {
    if (!selRackId) { alert("먼저 좌측 평면도에서 랙을 선택하세요"); return; }
    if (!reg.u_top || reg.u_top < 1) { alert("U 위치를 입력하세요"); return; }
    setBusy(true);
    try {
      const { data } = await api.post(`/rackmap/${selRackId}/device`, reg);
      setShowReg(false);
      setReg({ asset_no: "", mfr: "", model: "", usage: "", kind: "server", u_top: 1, u_size: 1 });
      await load();
      if (data?.id) focusDevice(selRackId, data.id);
    } catch (e: any) {
      alert(e?.response?.data?.detail || "등록 실패 (U 위치 충돌일 수 있습니다)");
    } finally { setBusy(false); }
  }

  const load = useCallback(async () => {
    setLoading(true); setErr("");
    try {
      const { data } = await api.get("/rackmap");
      setRacks(data.racks || []);
      if (data.racks?.length && selRackId == null) setSelRackId(data.racks[0].id);
    } catch (e: any) {
      setErr(e?.response?.data?.detail || "실장도 데이터를 불러오지 못했습니다");
    } finally { setLoading(false); }
  }, [selRackId]);

  useEffect(() => { load(); }, []);  // eslint-disable-line

  const rack = racks.find(r => r.id === selRackId) || null;

  const stats = useMemo(() => {
    const s: any = { total: 0, server: 0, network: 0, storage: 0, security: 0, etc: 0 };
    racks.forEach(r => r.devices.forEach(d => { s.total++; s[d.kind] = (s[d.kind] || 0) + 1; }));
    return s;
  }, [racks]);

  const pickerDevices = useMemo(() => {
    const list: Array<Dev & { rackName: string; rackIdx: number }> = [];
    racks.forEach(r => {
      if (pkRack && String(r.idx) !== pkRack) return;
      r.devices.forEach(d => {
        if (pkKind !== "all" && d.kind !== pkKind) return;
        list.push({ ...d, rackName: r.name, rackIdx: r.idx });
      });
    });
    return list;
  }, [racks, pkRack, pkKind]);

  const searchHits = useMemo(() => {
    if (!query.trim()) return [];
    const q = query.toLowerCase();
    const hits: Array<Dev & { rackId: number; rackIdx: number }> = [];
    racks.forEach(r => r.devices.forEach(d => {
      if (`${d.asset_no || ""}${d.model || ""}${d.usage || ""}${d.mfr || ""}`.toLowerCase().includes(q))
        hits.push({ ...d, rackId: r.id, rackIdx: r.idx });
    }));
    return hits.slice(0, 30);
  }, [query, racks]);

  function focusDevice(rackId: number, devId: number) {
    setSelRackId(rackId);
    setSelDevId(devId);
    setMountingId(devId);
    setTimeout(() => setMountingId(null), 1800);
    // 선택 장비가 화면 밖이면 스크롤 (DOM 렌더 후)
    setTimeout(() => {
      const el = document.querySelector(`[data-dev-id="${devId}"]`);
      if (el) el.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 120);
  }

  function jumpToHit(d: any) { focusDevice(d.rackId, d.id); setQuery(""); }

  function pickerMount() {
    if (!pkDevId) return;
    const d = pickerDevices.find(x => String(x.id) === pkDevId);
    if (d) focusDevice(d.rack_id, d.id);
  }

  const FLOOR_ROWS = useMemo(() => {
    const sorted = [...racks].sort((a, b) => a.idx - b.idx);
    const rows: RackT[][] = [];
    for (let i = 0; i < sorted.length; i += 9) rows.push(sorted.slice(i, i + 9));
    return rows;
  }, [racks]);

  return (
    <div className="rmv-root" data-theme={theme}>
      <style>{RMV_CSS}</style>

      <header className="rmv-header">
        <div className="rmv-title">
          <div className="rmv-logo">L·ONE</div>
          <div>
            <h1>전산실 실장도 <span className="rmv-loc">2F 상면 · 서울센터</span></h1>
            <p>IT시스템기획 / 자산관리 / Data Center Rack Map</p>
          </div>
        </div>
        <div className="rmv-stats">
          <Stat n={racks.length} label="RACK" c="#e2e8f0" />
          <Stat n={stats.total} label="장비" c="#22d3a7" />
          <Stat n={stats.server} label="서버" c={KIND.server.c} />
          <Stat n={stats.network} label="네트워크" c={KIND.network.c} />
          <Stat n={stats.storage} label="스토리지" c={KIND.storage.c} />
          <Stat n={stats.security} label="보안" c={KIND.security.c} />
          <button className="rmv-theme" onClick={() => setTheme(t => t === "light" ? "dark" : "light")}
            title="밝게/어둡게 전환">
            {theme === "light" ? "🌙" : "☀️"}
          </button>
          <button className="rmv-3dbtn" onClick={() => setView3d(v => !v)}>
            {view3d ? "▢ 정면도 보기" : "⬚ 전체화면 3D"}
          </button>
        </div>
      </header>

      {loading ? (
        <div className="rmv-loading">실장도 로딩 중…</div>
      ) : err ? (
        <div className="rmv-error">{err} <button onClick={load}>다시 시도</button></div>
      ) : view3d ? (
        <Rack3DFloor racks={racks} onPick={(rid) => { setSelRackId(rid); setView3d(false); }} />
      ) : (
        <div className="rmv-body">
          {/* 좌측 */}
          <aside className="rmv-side">
            <div className="rmv-search">
              <input value={query} onChange={e => setQuery(e.target.value)}
                placeholder="🔍 자산번호 · 모델 · 용도 검색" />
              {searchHits.length > 0 && (
                <div className="rmv-sresults">
                  {searchHits.map(d => (
                    <div key={d.id} className="rmv-sitem" onClick={() => jumpToHit(d)}>
                      <span className="dot" style={{ background: KIND[d.kind]?.c }} />
                      <b>{d.asset_no}</b> {d.usage}
                      <em>#{d.rackIdx}</em>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="rmv-mount">
              <div className="rmv-mount-t">⚙ 장비 장착 콘솔</div>
              <label>종류</label>
              <div className="rmv-kinds">
                {["all", ...KIND_KEYS].map(k => (
                  <button key={k} className={"kb" + (pkKind === k ? " on" : "")}
                    style={pkKind === k && k !== "all" ? { borderColor: KIND[k].c, color: KIND[k].c } : {}}
                    onClick={() => { setPkKind(k); setPkDevId(""); }}>
                    {k === "all" ? "전체" : KIND[k].label}
                  </button>
                ))}
              </div>
              <label>랙 선택</label>
              <select value={pkRack} onChange={e => { setPkRack(e.target.value); setPkDevId(""); }}>
                <option value="">— 전체 랙 —</option>
                {[...racks].sort((a, b) => a.idx - b.idx).map(r => (
                  <option key={r.id} value={r.idx}>RACK #{r.idx} · {r.name}</option>
                ))}
              </select>
              <label>장비 선택 ({pickerDevices.length})</label>
              <select value={pkDevId} onChange={e => setPkDevId(e.target.value)}>
                <option value="">— 장비를 선택하세요 —</option>
                {pickerDevices.map(d => (
                  <option key={d.id} value={d.id}>
                    {d.asset_no} · {d.usage || d.model} ({d.u_top}U)
                  </option>
                ))}
              </select>
              <button className="rmv-mount-btn" onClick={pickerMount} disabled={!pkDevId}>
                ▸ 해당 위치로 이동·표시
              </button>
              <button className="rmv-reg-btn" onClick={() => setShowReg(s => !s)}>
                {showReg ? "− 등록 닫기" : "＋ 신규 장비 등록"}
              </button>
              {showReg && (
                <div className="rmv-regform">
                  <div className="rf-hint">
                    {selRackId ? `RACK #${rack?.idx} · ${rack?.name} 에 등록` : "먼저 랙을 선택하세요"}
                  </div>
                  <input placeholder="자산번호 (예: 서24-099)" value={reg.asset_no}
                    onChange={e => setReg({ ...reg, asset_no: e.target.value })} />
                  <input placeholder="제조사 (예: DELL)" value={reg.mfr}
                    onChange={e => setReg({ ...reg, mfr: e.target.value })} />
                  <input placeholder="모델명 (예: R760)" value={reg.model}
                    onChange={e => setReg({ ...reg, model: e.target.value })} />
                  <input placeholder="용도 (예: 신규 DB 서버)" value={reg.usage}
                    onChange={e => setReg({ ...reg, usage: e.target.value })} />
                  <div className="rf-row">
                    <select value={reg.kind} onChange={e => setReg({ ...reg, kind: e.target.value })}>
                      {KIND_KEYS.map(k => <option key={k} value={k}>{KIND[k].label}</option>)}
                    </select>
                    <label className="rf-num">U 위치
                      <input type="number" min={1} max={42} value={reg.u_top}
                        onChange={e => setReg({ ...reg, u_top: parseInt(e.target.value) || 1 })} />
                    </label>
                    <label className="rf-num">크기(U)
                      <input type="number" min={1} max={20} value={reg.u_size}
                        onChange={e => setReg({ ...reg, u_size: parseInt(e.target.value) || 1 })} />
                    </label>
                  </div>
                  <button className="rmv-mount-btn" onClick={registerDevice} disabled={busy || !selRackId}>
                    {busy ? "등록 중…" : "▸ 이 랙에 장착 등록"}
                  </button>
                </div>
              )}
            </div>

            <div className="rmv-floor">
              <div className="rmv-floor-t">전산실 평면도 <span>({racks.length} Rack)</span></div>
              {FLOOR_ROWS.map((row, ri) => (
                <div key={ri} className="rmv-frow">
                  {row.map(r => (
                    <button key={r.id} className={"frack" + (selRackId === r.id ? " on" : "")}
                      onClick={() => setSelRackId(r.id)}
                      title={`RACK #${r.idx} · ${r.name} · ${r.device_count}대`}>
                      <span className="fid">#{r.idx}</span>
                      <span className="ffill" style={{ height: Math.min(100, (r.used_u / U_TOTAL) * 100) + "%" }} />
                    </button>
                  ))}
                </div>
              ))}
            </div>
          </aside>

          {/* 중앙 - Rack 정면도 */}
          <main className="rmv-main">
            {rack && (
              <RackCabinet rack={rack} selDevId={selDevId} mountingId={mountingId}
                onSelect={setSelDevId} />
            )}
          </main>

          {/* 우측 - 상세 */}
          <aside className="rmv-detail">
            <DeviceDetail rack={rack} devId={selDevId}
              onToggle={toggleStatus} onDelete={removeDevice} onSave={saveDevice} />
          </aside>
        </div>
      )}
    </div>
  );
}

function Stat({ n, label, c }: { n: number; label: string; c: string }) {
  return (
    <div className="rmv-stat">
      <div className="rmv-stat-n" style={{ color: c }}>{n}</div>
      <div className="rmv-stat-l">{label}</div>
    </div>
  );
}


/* ============================================================
   Rack 캐비닛 - 42U + 실물 페이스플레이트
   ============================================================ */
function RackCabinet({ rack, selDevId, mountingId, onSelect }: {
  rack: RackT; selDevId: number | null; mountingId: number | null;
  onSelect: (id: number) => void;
}) {
  const slots: number[] = [];
  for (let u = rack.total_u; u >= 1; u--) slots.push(u);

  const devAt = (u: number) =>
    rack.devices.find(d => d.u_top != null && u <= d.u_top && u >= (d.u_bottom ?? d.u_top));
  const isTop = (d: Dev | undefined, u: number) => d && d.u_top === u;

  return (
    <div className="rmv-rack-wrap">
      <div className="rmv-rack-head">
        <div>
          <span className="rno">RACK #{rack.idx}</span>
          <span className="rname">{rack.name}</span>
        </div>
        <div className="rmeta">
          <span className="rid">{rack.rack_no}</span>
          <span className="rfill">{rack.device_count}대 · {rack.used_u}U / {rack.total_u}U</span>
        </div>
      </div>

      <div className="rmv-cab">
        <div className="cab-vent">{Array.from({ length: 8 }).map((_, i) => <span key={i} />)}</div>
        <div className="cab-grid">
          {slots.map(u => {
            const d = devAt(u);
            if (!d) {
              return (
                <div key={u} className="urow uempty">
                  <span className="unum">{u}</span>
                  <div className="uslot-empty"><i /><i /><i /><i /></div>
                </div>
              );
            }
            if (isTop(d, u)) {
              const k = KIND[d.kind] || KIND.etc;
              const sel = selDevId === d.id;
              const just = mountingId === d.id;
              const off = d.status === "offline";
              return (
                <div key={u} className={"urow" + (sel ? " sel-row" : "")} style={{ position: "relative" }}>
                  {sel && (
                    <span className="sel-pointer" style={{ ["--dc" as any]: off ? "#5a6678" : k.c }}>
                      <span className="sp-tag">선택</span>
                      <svg className="sp-arrow" viewBox="0 0 40 24" width="40" height="24">
                        <path d="M2 12 H28 M28 12 L20 5 M28 12 L20 19"
                          fill="none" stroke="var(--dc)" strokeWidth="3.5"
                          strokeLinecap="round" strokeLinejoin="round" />
                        <circle cx="3" cy="12" r="3.5" fill="var(--dc)" />
                      </svg>
                    </span>
                  )}
                  <span className="unum">{u}</span>
                  <div data-dev-id={d.id}
                    className={"udev" + (sel ? " sel" : "") + (just ? " just" : "") + (off ? " off" : "")}
                    style={{
                      height: `calc(${d.u_size} * var(--uh) + ${d.u_size - 1} * var(--ug))`,
                      ["--dc" as any]: off ? "#5a6678" : k.c,
                      ["--dg" as any]: off ? "rgba(90,102,120,.3)" : k.glow,
                      ["--led" as any]: off ? "#3a4250" : k.led,
                    }}
                    onClick={() => onSelect(d.id)}>
                    <DeviceFace dev={d} k={k} off={off} />
                  </div>
                </div>
              );
            }
            return <div key={u} className="urow uocc"><span className="unum">{u}</span></div>;
          })}
        </div>
        <div className="cab-pdu">
          <span className="pdu-l">PDU</span>
          {Array.from({ length: 14 }).map((_, i) => (
            <span key={i} className="pdu-led" style={{ animationDelay: (i * 0.11) + "s" }} />
          ))}
        </div>
      </div>
    </div>
  );
}

/* 제조사 정규화 */
function normMfr(m: string | null): string {
  const u = (m || "").toUpperCase().trim();
  if (u.includes("DELL")) return "DELL";
  if (u === "HP" || u.includes("HPE")) return "HP";
  if (u.includes("CISCO")) return "CISCO";
  if (u.includes("HITACHI")) return "HITACHI";
  if (u.includes("BROCADE")) return "BROCADE";
  if (u.includes("ORACLE")) return "ORACLE";
  if (u.includes("EMC")) return "EMC";
  if (u.includes("IBM")) return "IBM";
  if (u.includes("AVAYA")) return "AVAYA";
  return "GENERIC";
}

// 아이콘 파일명용 제조사 정규화 (영문, 파일명 = {제조사}_{종류}.png)
function iconMfr(m: string | null): string {
  const u = (m || "").toUpperCase().trim();
  const raw = (m || "");
  if (u.includes("DELL")) return "DELL";
  if (u === "HP" || u.includes("HPE")) return "HP";
  if (u.includes("CISCO")) return "CISCO";
  if (u.includes("HITACHI")) return "HITACHI";
  if (u.includes("BROCADE")) return "BROCADE";
  if (u.includes("ORACLE")) return "ORACLE";
  if (u.includes("EMC")) return "EMC";
  if (u.includes("IBM")) return "IBM";
  if (u.includes("AVAYA")) return "AVAYA";
  if (u.includes("AHNLAB") || raw.includes("안랩")) return "AhnLab";
  if (u.includes("FORTINET")) return "FORTINET";
  if (u.includes("SECUI")) return "SECUI";
  if (u.includes("GENIANS")) return "Genians";
  if (u.includes("PIOLINK")) return "PIOLINK";
  if (raw.includes("소만사") || u.includes("SOMANSA")) return "Somansa";
  if (raw.includes("펜타") || u.includes("PENTA")) return "PentaSecurity";
  if (raw.includes("소프트위드")) return "Softwide";
  if (!m || m.trim() === "" || m.trim() === "-") return "unknown";
  return m.trim().replace(/\s+/g, "").replace(/\n/g, "");
}
const KIND_KR_ICON: Record<string, string> = {
  server: "server", network: "network", storage: "storage", security: "security", etc: "etc",
};
// 장비 → 아이콘 경로 (public/rack-icons/{제조사}_{종류}.png, 전부 영문)
function deviceIconUrl(dev: Dev): string {
  const mfr = iconMfr(dev.mfr);
  const kk = KIND_KR_ICON[dev.kind] || "etc";
  return `/rack-icons/${mfr}_${kk}.png`;
}
// 폴백 (제조사 매칭 안될 때 종류 기본)
function fallbackIconUrl(dev: Dev): string {
  const kk = KIND_KR_ICON[dev.kind] || "etc";
  return `/rack-icons/unknown_${kk}.png`;
}

/*
 * 장비 정밀 페이스플레이트 (Cisco DCNM 방식)
 * 레이아웃: [LED] [라벨(flex)] [시각요소(포트/베이)] — 겹치지 않게 분리.
 * 저작권 free, 372개 일관, 사내망 OK.
 */
function DeviceFace({ dev, k, off }: { dev: Dev; k: any; off?: boolean }) {
  // 좌측 상태 LED (종류별 색 다르게)
  const leds = (
    <div className="df-leds">
      <span className={"df-led" + (off ? " dead" : " pwr")} style={{ background: off ? "#9aa5b5" : k.led }} />
      <span className={"df-led" + (off ? " dead" : " act")}
        style={{ background: off ? "#9aa5b5" : k.c }} />
    </div>
  );

  // 중앙 라벨 - 1U 는 압축(자산+용도 한 줄), 2U+ 는 상세
  const compact = (dev.u_size || 1) < 2;
  const label = compact ? (
    <div className="df-label compact">
      <div className="df-l1">
        <b>{dev.asset_no}</b>
        <span className="df-use1">{dev.usage || dev.model || "—"}</span>
      </div>
    </div>
  ) : (
    <div className="df-label">
      <div className="df-l1"><b>{dev.asset_no}</b></div>
      <div className="df-l2">{dev.usage || dev.model || "—"}</div>
      <div className="df-l3">{dev.mfr} · {dev.model}</div>
    </div>
  );

  // 우측: 본부장님 제작 아이콘 (제조사_종류.png) + LED
  const visual = (
    <div className="df-vis df-icon">
      <img src={deviceIconUrl(dev)} alt={dev.kind}
        className={"dev-icon-img" + (off ? " off" : "")}
        onError={(e) => { (e.target as HTMLImageElement).src = fallbackIconUrl(dev); }} />
    </div>
  );

  return (
    <div className="df">
      {leds}
      {label}
      {visual}
    </div>
  );
}

/* ============================================================
   장비 상세
   ============================================================ */
function DeviceDetail({ rack, devId, onToggle, onDelete, onSave }: {
  rack: RackT | null; devId: number | null;
  onToggle: (d: Dev) => void; onDelete: (d: Dev) => void;
  onSave: (d: Dev, patch: Partial<Dev>) => Promise<boolean>;
}) {
  const d = rack && devId ? rack.devices.find(x => x.id === devId) : null;
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<Partial<Dev>>({});
  const [saving, setSaving] = useState(false);

  // 선택 장비 바뀌면 편집 종료
  useEffect(() => { setEditing(false); }, [devId]);

  if (!d) {
    return (
      <div className="rmv-de">
        <div className="de-ic">🖥</div>
        <p>장비를 선택하면<br />상세 정보가 표시됩니다</p>
        <span>좌측 콘솔에서 선택하거나<br />랙에서 직접 클릭하세요</span>
      </div>
    );
  }
  const k = KIND[d.kind] || KIND.etc;
  const offline = d.status === "offline";
  const pseudo = (seed: string, base: number, range: number) =>
    base + (seed.split("").reduce((a, c) => a + c.charCodeAt(0), 0) % range);

  function startEdit() {
    setForm({
      asset_no: d!.asset_no, mfr: d!.mfr, model: d!.model, usage: d!.usage,
      kind: d!.kind, u_top: d!.u_top ?? 1, u_size: d!.u_size,
    });
    setEditing(true);
  }
  async function doSave() {
    setSaving(true);
    const ok = await onSave(d!, form);
    setSaving(false);
    if (ok) setEditing(false);
  }

  // ===== 편집 모드 =====
  if (editing) {
    return (
      <div className="rmv-dc edit" style={{ ["--dc" as any]: k.c, ["--dg" as any]: k.glow }}>
        <div className="dc-top">
          <span className="dc-kind" style={{ background: KIND[form.kind || "etc"]?.c }}>수정 중</span>
          <span className="dc-editbadge">✎ 편집</span>
        </div>
        <label className="ef-l">자산번호</label>
        <input className="ef-in" value={form.asset_no || ""}
          onChange={e => setForm({ ...form, asset_no: e.target.value })} />
        <label className="ef-l">용도</label>
        <input className="ef-in" value={form.usage || ""}
          onChange={e => setForm({ ...form, usage: e.target.value })} />
        <label className="ef-l">제조사</label>
        <input className="ef-in" value={form.mfr || ""}
          onChange={e => setForm({ ...form, mfr: e.target.value })} />
        <label className="ef-l">모델명</label>
        <input className="ef-in" value={form.model || ""}
          onChange={e => setForm({ ...form, model: e.target.value })} />
        <label className="ef-l">종류</label>
        <select className="ef-in" value={form.kind}
          onChange={e => setForm({ ...form, kind: e.target.value })}>
          {KIND_KEYS.map(kk => <option key={kk} value={kk}>{KIND[kk].label}</option>)}
        </select>
        <div className="ef-row">
          <label className="ef-num">U 위치
            <input type="number" min={1} max={42} value={form.u_top ?? 1}
              onChange={e => setForm({ ...form, u_top: parseInt(e.target.value) || 1 })} />
          </label>
          <label className="ef-num">크기(U)
            <input type="number" min={1} max={20} value={form.u_size ?? 1}
              onChange={e => setForm({ ...form, u_size: parseInt(e.target.value) || 1 })} />
          </label>
        </div>
        <div className="dc-actions">
          <button className="dc-save" onClick={doSave} disabled={saving}>
            {saving ? "저장 중…" : "💾 저장"}
          </button>
          <button className="dc-cancel" onClick={() => setEditing(false)} disabled={saving}>취소</button>
        </div>
      </div>
    );
  }

  // ===== 읽기 모드 =====
  return (
    <div className="rmv-dc" style={{ ["--dc" as any]: k.c, ["--dg" as any]: k.glow }}>
      {/* 헤더: 종류 점 + 자산번호 + 수정 아이콘 */}
      <div className="dc-head">
        <div className="dc-head-l">
          <span className="dc-dot" style={{ background: k.c }} />
          <div>
            <div className="dc-asset">{d.asset_no}</div>
            <div className="dc-kindlabel">{k.label}</div>
          </div>
        </div>
        <button className="dc-edit-ico" onClick={startEdit} title="수정">✎</button>
      </div>

      {/* 상태 + 용도 */}
      <div className={"dc-status" + (offline ? " off" : "")}>
        <i className="ldot" /> {offline ? "OFFLINE" : "ONLINE"}
      </div>
      <div className="dc-usage">{d.usage || "—"}</div>

      {/* 장비 아이콘 (본부장님 제작) */}
      <div className="dc-icon-wrap">
        <img src={deviceIconUrl(d)} alt={d.kind}
          className={"dc-icon-img" + (offline ? " off" : "")}
          onError={(e) => { (e.target as HTMLImageElement).src = fallbackIconUrl(d); }} />
      </div>

      {/* 정보 그리드 */}
      <div className="dc-grid">
        <Cell k="제조사" v={d.mfr || "—"} />
        <Cell k="모델명" v={d.model || "—"} />
        <Cell k="크기" v={`${d.u_size}U`} />
        <Cell k="위치" v={`${d.u_bottom}–${d.u_top}U`} />
        <Cell k="설치 랙" v={`#${rack!.idx} ${rack!.name}`} wide />
        <Cell k="랙 자산번호" v={rack!.rack_no} wide />
      </div>

      {/* 게이지 */}
      {!offline && (
        <div className="dc-gauges">
          <Gauge label="CPU" v={pseudo(d.asset_no || "x", 22, 55)} c={k.c} />
          <Gauge label="MEM" v={pseudo(d.model || "y", 38, 48)} c={k.c} />
          <Gauge label="TEMP" v={pseudo(d.asset_no || "z", 28, 22)} c={k.c} unit="°C" />
        </div>
      )}
      {offline && <div className="dc-offmsg">⏻ 오프라인 — 모니터링 중지됨</div>}

      {/* 액션: 전원 토글(주) + 제거(보조) */}
      <div className="dc-actions">
        <button className={"dc-toggle" + (offline ? " on" : "")} onClick={() => onToggle(d)}>
          <span className="tg-track"><span className="tg-knob" /></span>
          {offline ? "전원 켜기" : "전원 끄기"}
        </button>
        <button className="dc-del-ico" onClick={() => onDelete(d)} title="장비 제거">🗑</button>
      </div>
    </div>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return <div className="dc-row"><span>{k}</span><b>{v}</b></div>;
}
function Cell({ k, v, wide }: { k: string; v: string; wide?: boolean }) {
  return (
    <div className={"dc-cell" + (wide ? " wide" : "")}>
      <span className="dc-cell-k">{k}</span>
      <span className="dc-cell-v" title={v}>{v}</span>
    </div>
  );
}
function Gauge({ label, v, c, unit = "%" }: { label: string; v: number; c: string; unit?: string }) {
  return (
    <div className="gg">
      <div className="gg-t"><span>{label}</span><b style={{ color: c }}>{v}{unit}</b></div>
      <div className="gg-b"><i style={{ width: Math.min(100, v) + "%", background: c }} /></div>
    </div>
  );
}


/* ============================================================
   스타일 — Enterprise NOC (Cisco DCNM 풍)
   ============================================================ */
/* ============================================================
   3D 전산실 평면도 — three.js (CDN 동적 로드)
   v3.26.4_hotfix_041 - 31개 Rack 입체 배치, 회전/줌, 클릭 선택
   ============================================================ */
function Rack3DFloor({ racks, onPick }: {
  racks: RackT[]; onPick: (rackId: number) => void;
}) {
  const mountRef = React.useRef<HTMLDivElement | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");

  useEffect(() => {
    let renderer: any, scene: any, camera: any, frameId: number;
    let disposed = false;
    const THREE_URL = "https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js";

    function loadThree(): Promise<any> {
      if ((window as any).THREE) return Promise.resolve((window as any).THREE);
      return new Promise((resolve, reject) => {
        const s = document.createElement("script");
        s.src = THREE_URL;
        s.onload = () => resolve((window as any).THREE);
        s.onerror = () => reject(new Error("three.js 로드 실패 (사내망에서 CDN 차단 가능)"));
        document.head.appendChild(s);
      });
    }

    loadThree().then((THREE: any) => {
      if (disposed || !mountRef.current) return;
      const el = mountRef.current;
      const W = el.clientWidth, H = el.clientHeight;

      scene = new THREE.Scene();
      scene.background = new THREE.Color(0x070b12);
      scene.fog = new THREE.Fog(0x070b12, 40, 120);

      camera = new THREE.PerspectiveCamera(50, W / H, 0.1, 500);
      camera.position.set(0, 28, 46);
      camera.lookAt(0, 0, 0);

      renderer = new THREE.WebGLRenderer({ antialias: true });
      renderer.setSize(W, H);
      renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
      el.appendChild(renderer.domElement);

      // 조명
      scene.add(new THREE.AmbientLight(0x4a5568, 1.1));
      const key = new THREE.DirectionalLight(0xffffff, 0.8);
      key.position.set(20, 40, 25); scene.add(key);
      const fill = new THREE.PointLight(0x22d3a7, 0.6, 120); fill.position.set(-20, 20, 10); scene.add(fill);

      // 바닥 그리드
      const grid = new THREE.GridHelper(80, 40, 0x1e2a3f, 0x141d2b);
      scene.add(grid);

      // 색 매핑
      const KCOL: Record<string, number> = {
        server: 0x22d3a7, network: 0x4f9dff, storage: 0xc084fc, security: 0xff6b6b, etc: 0x94a3b8,
      };

      // 랙 배치 - idx 순서로 줄 배치 (9개씩)
      const sorted = [...racks].sort((a, b) => a.idx - b.idx);
      const perRow = 9, gapX = 5.2, gapZ = 7;
      const rackMeshes: any[] = [];
      const RW = 3.6, RH = 9, RD = 4;

      sorted.forEach((r, i) => {
        const row = Math.floor(i / perRow), col = i % perRow;
        const x = (col - (perRow - 1) / 2) * gapX;
        const z = (row - 0.5) * gapZ;

        const group = new THREE.Group();
        group.position.set(x, RH / 2, z);

        // 캐비닛 (반투명 외함)
        const cab = new THREE.Mesh(
          new THREE.BoxGeometry(RW, RH, RD),
          new THREE.MeshStandardMaterial({ color: 0x1a2333, metalness: 0.6, roughness: 0.4,
            transparent: true, opacity: 0.92 })
        );
        group.add(cab);

        // 장비를 U 높이만큼 슬라이스로 (간단화: 종류별 색 띠)
        const usedRatio = Math.min(1, r.used_u / r.total_u);
        r.devices.forEach(d => {
          if (d.u_top == null) return;
          const uh = (d.u_size / r.total_u) * RH;
          const yc = ((((d.u_bottom ?? d.u_top) + (d.u_top)) / 2) / r.total_u - 0.5) * RH;
          const off = d.status === "offline";
          const slab = new THREE.Mesh(
            new THREE.BoxGeometry(RW * 0.92, Math.max(0.12, uh * 0.85), RD * 0.06),
            new THREE.MeshStandardMaterial({
              color: off ? 0x3a4250 : (KCOL[d.kind] || 0x94a3b8),
              emissive: off ? 0x000000 : (KCOL[d.kind] || 0x94a3b8),
              emissiveIntensity: off ? 0 : 0.5, metalness: 0.3, roughness: 0.5,
            })
          );
          slab.position.set(0, yc, RD / 2 + 0.02);
          group.add(slab);
        });

        cab.userData = { rackId: r.id, idx: r.idx, name: r.name };
        rackMeshes.push(cab);

        // 라벨 (스프라이트)
        const cv = document.createElement("canvas"); cv.width = 256; cv.height = 64;
        const ctx = cv.getContext("2d")!;
        ctx.fillStyle = "rgba(14,20,32,.85)"; ctx.fillRect(0, 0, 256, 64);
        ctx.fillStyle = "#22d3a7"; ctx.font = "bold 26px sans-serif"; ctx.textAlign = "center";
        ctx.fillText(`#${r.idx}`, 128, 28);
        ctx.fillStyle = "#dbe4f0"; ctx.font = "16px sans-serif";
        ctx.fillText((r.name || "").slice(0, 14), 128, 50);
        const tex = new THREE.CanvasTexture(cv);
        const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true }));
        sprite.position.set(x, RH + 1.6, z); sprite.scale.set(5, 1.25, 1);
        scene.add(sprite);

        scene.add(group);
      });

      // 마우스 회전 (간단 궤도)
      let dragging = false, px = 0, py = 0, rotY = 0, rotX = 0.35, dist = 54;
      let dragMoved = 0;  // 드래그 이동 누적 (클릭/드래그 구분용)
      function applyCam() {
        camera.position.x = Math.sin(rotY) * Math.cos(rotX) * dist;
        camera.position.z = Math.cos(rotY) * Math.cos(rotX) * dist;
        camera.position.y = Math.sin(rotX) * dist + 6;
        camera.lookAt(0, 2, 0);
      }
      applyCam();
      const dom = renderer.domElement;
      dom.style.cursor = "grab";
      dom.addEventListener("mousedown", (e: any) => {
        dragging = true; dragMoved = 0; px = e.clientX; py = e.clientY; dom.style.cursor = "grabbing";
      });
      window.addEventListener("mouseup", () => { dragging = false; dom.style.cursor = "grab"; });
      window.addEventListener("mousemove", (e: any) => {
        if (!dragging) return;
        const dx = e.clientX - px, dy = e.clientY - py;
        dragMoved += Math.abs(dx) + Math.abs(dy);
        rotY -= dx * 0.006; rotX += dy * 0.005;
        rotX = Math.max(0.1, Math.min(1.3, rotX));
        px = e.clientX; py = e.clientY; applyCam();
      });
      dom.addEventListener("wheel", (e: any) => {
        e.preventDefault(); dist += e.deltaY * 0.04;
        dist = Math.max(22, Math.min(100, dist)); applyCam();
      }, { passive: false });

      // 더블클릭 → Rack 선택 (휠 줌/드래그 회전과 분리)
      const ray = new THREE.Raycaster(); const mouse = new THREE.Vector2();
      function pickAt(e: any) {
        const rect = dom.getBoundingClientRect();
        mouse.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        mouse.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
        ray.setFromCamera(mouse, camera);
        return ray.intersectObjects(rackMeshes);
      }
      dom.addEventListener("dblclick", (e: any) => {
        const hits = pickAt(e);
        if (hits.length) onPick(hits[0].object.userData.rackId);
      });
      // 호버: 랙 위면 포인터 커서
      dom.addEventListener("mousemove", (e: any) => {
        if (dragging) return;
        dom.style.cursor = pickAt(e).length ? "pointer" : "grab";
      });

      function animate() {
        frameId = requestAnimationFrame(animate);
        renderer.render(scene, camera);
      }
      animate();
      setStatus("ready");

      function onResize() {
        if (!mountRef.current) return;
        const w = mountRef.current.clientWidth, h = mountRef.current.clientHeight;
        camera.aspect = w / h; camera.updateProjectionMatrix(); renderer.setSize(w, h);
      }
      window.addEventListener("resize", onResize);
      (Rack3DFloor as any)._cleanup = () => {
        window.removeEventListener("resize", onResize);
        cancelAnimationFrame(frameId);
      };
    }).catch((e) => { setStatus("error"); });

    return () => {
      disposed = true;
      if ((Rack3DFloor as any)._cleanup) (Rack3DFloor as any)._cleanup();
      if (renderer) { try { renderer.dispose(); renderer.domElement.remove(); } catch {} }
    };
  }, [racks, onPick]);

  return (
    <div className="rmv-3d">
      <div className="rmv-3d-hint">🖱 드래그: 회전 · 휠: 줌 · 랙 <b>더블클릭</b>: 정면도 보기</div>
      {status === "error" && (
        <div className="rmv-3d-err">
          3D 라이브러리(three.js)를 불러오지 못했습니다.<br />
          <span>사내망에서 CDN 이 차단된 경우, three.js 를 npm 으로 설치해야 합니다:</span>
          <code>npm install three</code>
        </div>
      )}
      <div ref={mountRef} className="rmv-3d-canvas" />
    </div>
  );
}



const RMV_CSS = `
.rmv-root{
  /* v3.26.5_hotfix_042 - 라이트 디폴트 테마 */
  --bg:#eef2f7; --panel:#ffffff; --panel2:#f1f5fb; --line:#d6deea;
  --txt:#1c2738; --mut:#64748b; --accent:#0ea882;
  --df-body:#e8edf4; --df-edge:#c2cdde;
  --bg-grad1:rgba(14,168,130,.05); --bg-grad2:rgba(59,130,246,.06);
  --cab:#dde4ee; --cab-edge:#b8c4d6; --cab-inner:#eef2f8;
  --unum:#9aa7bd;
}
.rmv-root[data-theme="dark"]{
  --bg:#070b12; --panel:#0e1420; --panel2:#131b2b; --line:#1e2a3f;
  --txt:#dbe4f0; --mut:#7b8aa3; --accent:#22d3a7;
  --df-body:#1a2333; --df-edge:#2a3854;
  --bg-grad1:rgba(34,211,167,.06); --bg-grad2:rgba(79,157,255,.07);
  --cab:#10161f; --cab-edge:#24314a; --cab-inner:#0a0e15;
  --unum:#46546e;
}
  font-family:'IBM Plex Sans KR','Pretendard',sans-serif;
  background:
    radial-gradient(1200px 600px at 12% -10%, var(--bg-grad1), transparent 60%),
    radial-gradient(1000px 500px at 100% 0%, var(--bg-grad2), transparent 55%),
    var(--bg);
  min-height:calc(100vh - 0px); color:var(--txt); padding:16px 18px; border-radius:12px;
}
.rmv-root *{ box-sizing:border-box; }
.rmv-loading,.rmv-error{ padding:60px; text-align:center; color:var(--mut); }
.rmv-error button{ margin-left:10px; padding:5px 12px; background:var(--accent); color:#06140e; border:none; border-radius:6px; cursor:pointer; }

.rmv-header{ display:flex; justify-content:space-between; align-items:center; gap:18px;
  padding-bottom:14px; border-bottom:1px solid var(--line); flex-wrap:wrap; }
.rmv-title{ display:flex; align-items:center; gap:14px; }
.rmv-logo{ font-family:'Orbitron',sans-serif; font-weight:800; font-size:20px; letter-spacing:1px;
  padding:9px 13px; border-radius:9px; background:linear-gradient(135deg,#22d3a7,#15a37f);
  color:#06140e; box-shadow:0 0 22px rgba(34,211,167,.4); }
.rmv-title h1{ margin:0; font-size:19px; font-weight:700; }
.rmv-loc{ font-size:11px; color:var(--accent); margin-left:8px; font-weight:600;
  border:1px solid rgba(34,211,167,.4); padding:2px 8px; border-radius:20px; }
.rmv-title p{ margin:3px 0 0; font-size:10px; color:var(--mut); letter-spacing:1.4px; text-transform:uppercase; }
.rmv-stats{ display:flex; gap:8px; }
.rmv-stat{ text-align:center; padding:7px 12px; background:var(--panel); border:1px solid var(--line); border-radius:9px; min-width:58px; }
.rmv-stat-n{ font-family:'JetBrains Mono',monospace; font-weight:800; font-size:20px; line-height:1; }
.rmv-stat-l{ font-size:9px; color:var(--mut); margin-top:3px; }

.rmv-body{ display:grid; grid-template-columns:280px 1fr 280px; gap:14px; margin-top:14px; align-items:start; }
@media(max-width:1200px){ .rmv-body{ grid-template-columns:1fr; } }
.rmv-side,.rmv-detail{ display:flex; flex-direction:column; gap:12px; }

.rmv-search{ position:relative; }
.rmv-search input{ width:100%; padding:10px 13px; background:var(--panel); border:1px solid var(--line);
  border-radius:9px; color:var(--txt); font-size:13px; font-family:inherit; outline:none; }
.rmv-search input:focus{ border-color:var(--accent); box-shadow:0 0 0 3px rgba(34,211,167,.12); }
.rmv-sresults{ position:absolute; top:44px; left:0; right:0; z-index:30; background:var(--panel2);
  border:1px solid var(--line); border-radius:9px; max-height:270px; overflow:auto; box-shadow:0 18px 40px rgba(0,0,0,.6); }
.rmv-sitem{ display:flex; align-items:center; gap:8px; padding:9px 12px; font-size:12px; cursor:pointer; border-bottom:1px solid var(--line); }
.rmv-sitem:hover{ background:rgba(34,211,167,.08); }
.rmv-sitem .dot{ width:8px; height:8px; border-radius:50%; flex:none; }
.rmv-sitem b{ color:var(--accent); font-family:'JetBrains Mono',monospace; }
.rmv-sitem em{ margin-left:auto; color:var(--mut); font-style:normal; font-size:10px; }

.rmv-mount{ background:var(--panel); border:1px solid var(--line); border-radius:11px; padding:13px; }
.rmv-mount-t{ font-weight:700; font-size:13px; margin-bottom:11px; color:var(--accent); }
.rmv-mount label{ display:block; font-size:10px; color:var(--mut); margin:9px 0 5px; letter-spacing:1px; text-transform:uppercase; }
.rmv-kinds{ display:flex; flex-wrap:wrap; gap:5px; }
.kb{ font-size:11px; padding:5px 9px; background:var(--panel2); color:var(--mut); border:1px solid var(--line); border-radius:7px; cursor:pointer; font-family:inherit; }
.kb:hover{ color:var(--txt); }
.kb.on{ background:rgba(34,211,167,.12); color:var(--accent); border-color:var(--accent); }
.rmv-mount select{ width:100%; padding:9px 10px; background:var(--panel2); border:1px solid var(--line);
  border-radius:8px; color:var(--txt); font-size:12px; font-family:inherit; outline:none; }
.rmv-mount select:focus{ border-color:var(--accent); }
.rmv-mount-btn{ width:100%; margin-top:12px; padding:10px; border:none; border-radius:9px;
  background:linear-gradient(135deg,#22d3a7,#13a07c); color:#06140e; font-weight:700; font-size:13px;
  cursor:pointer; font-family:inherit; box-shadow:0 0 16px rgba(34,211,167,.3); }
.rmv-mount-btn:hover:not(:disabled){ transform:translateY(-1px); box-shadow:0 4px 22px rgba(34,211,167,.5); }
.rmv-mount-btn:disabled{ opacity:.35; cursor:not-allowed; box-shadow:none; }

.rmv-floor{ background:var(--panel); border:1px solid var(--line); border-radius:11px; padding:13px; }
.rmv-floor-t{ font-size:12px; font-weight:600; margin-bottom:11px; }
.rmv-floor-t span{ color:var(--mut); font-weight:400; font-size:10px; }
.rmv-frow{ display:flex; gap:5px; margin-bottom:6px; flex-wrap:wrap; }
.frack{ position:relative; width:28px; height:40px; background:var(--panel2); border:1px solid var(--line);
  border-radius:5px; cursor:pointer; overflow:hidden; display:flex; align-items:flex-end; justify-content:center; padding:0; }
.frack:hover{ border-color:var(--accent); transform:translateY(-2px); }
.frack.on{ border-color:var(--accent); box-shadow:0 0 12px rgba(34,211,167,.5); background:rgba(34,211,167,.1); }
.fid{ position:absolute; top:2px; left:0; right:0; text-align:center; font-size:8px; color:var(--mut);
  font-family:'JetBrains Mono',monospace; z-index:2; }
.frack.on .fid{ color:var(--accent); }
.ffill{ width:100%; background:linear-gradient(180deg,rgba(34,211,167,.5),rgba(34,211,167,.12)); }

/* === Rack 캐비닛 === */
.rmv-main{ display:flex; justify-content:center; }
.rmv-rack-wrap{ width:100%; max-width:680px; padding-left:84px; }
.rmv-rack-head{ display:flex; justify-content:space-between; align-items:flex-end; margin-bottom:11px; }
.rno{ font-family:'Orbitron',sans-serif; font-weight:800; font-size:17px; color:var(--accent); }
.rname{ margin-left:9px; font-size:14px; font-weight:600; }
.rmeta{ text-align:right; }
.rid{ font-family:'JetBrains Mono',monospace; font-size:12px; color:var(--mut); display:block; }
.rfill{ font-size:11px; color:var(--accent); }

.rmv-cab{ --uh:22px; --ug:2px; background:linear-gradient(180deg,var(--cab),var(--cab-inner));
  border:2px solid var(--cab-edge); border-radius:13px; padding:11px;
  box-shadow:0 30px 70px rgba(0,0,0,.6), inset 0 0 0 1px rgba(255,255,255,.03); }
.cab-vent{ display:flex; gap:4px; justify-content:center; padding:2px 0 8px; }
.cab-vent span{ width:26px; height:4px; border-radius:3px; background:var(--cab-edge); }
.cab-grid{ display:flex; flex-direction:column; gap:var(--ug); }
.urow{ display:flex; align-items:stretch; gap:6px; height:var(--uh); }
.unum{ width:20px; font-size:9px; color:var(--unum); text-align:right; line-height:var(--uh);
  font-family:'JetBrains Mono',monospace; flex:none; }
.uocc{ height:calc(var(--uh) + var(--ug)); margin-top:calc(-1*var(--ug)); }
.uocc .unum{ line-height:calc(var(--uh) + var(--ug)); }
.uslot-empty{ flex:1; border-radius:4px; background:var(--panel2);
  border:1px solid var(--line); opacity:.5; display:flex; align-items:center; gap:5px; padding:0 8px; }
.uslot-empty i{ width:3px; height:3px; border-radius:50%; background:#1c2636; }

/* 장비 본체 */
.udev{ flex:1; position:relative; border-radius:5px; cursor:pointer; overflow:hidden;
  background:linear-gradient(180deg,#1a2333,#141b27); border:1px solid #2a3854; border-left:3px solid var(--dc);
  transition:.18s; box-shadow:inset 0 1px 0 rgba(255,255,255,.04); }
.udev:hover{ border-color:var(--dc); box-shadow:0 0 16px var(--dg); transform:translateX(2px); }
.udev.sel{ border-color:var(--dc); border-left-width:4px;
  box-shadow:0 0 0 2px var(--dc), 0 0 28px var(--dg), inset 0 0 14px var(--dg);
  z-index:5; transform:translateX(2px); }
.udev.sel::after{ content:""; position:absolute; inset:-3px; border-radius:6px;
  border:2px solid var(--dc); pointer-events:none; animation:selPulse 1.6s ease-in-out infinite; }
@keyframes selPulse{ 0%,100%{ opacity:.9; box-shadow:0 0 12px var(--dg); } 50%{ opacity:.35; box-shadow:0 0 22px var(--dg); } }
.udev.just{ animation:rmvSlam .7s cubic-bezier(.34,1.56,.64,1); }
@keyframes rmvSlam{ 0%{ transform:translateX(50px) scale(.9); opacity:0; } 55%{ transform:translateX(-5px) scale(1.03); } 100%{ transform:translateX(2px) scale(1); opacity:1; } }
/* 선택 시 U번호도 강조 */
.urow.sel-row .unum{ color:var(--dc); font-weight:700; }

.df{ height:100%; display:flex; align-items:center; gap:8px; padding:0 9px 0 10px; position:relative; }
.df-handle{ width:5px; height:60%; border-radius:2px; background:linear-gradient(180deg,#3a4a66,#26344c); flex:none; }
.df-leds{ display:flex; flex-direction:column; gap:3px; flex:none; }
.led{ width:6px; height:6px; border-radius:50%; }
.lpwr{ background:var(--led); box-shadow:0 0 6px var(--led); animation:bPwr 2.6s infinite; }
.lact{ background:#ffd166; box-shadow:0 0 6px #ffd166; animation:bAct 1.1s infinite; }
.lnet{ background:#4f9dff; box-shadow:0 0 6px #4f9dff; animation:bNet 1.7s infinite; }
@keyframes bPwr{ 0%,92%{opacity:1;} 95%{opacity:.3;} 100%{opacity:1;} }
@keyframes bAct{ 0%,40%{opacity:1;} 55%{opacity:.15;} 70%{opacity:1;} 85%{opacity:.4;} 100%{opacity:1;} }
@keyframes bNet{ 0%,60%{opacity:.9;} 75%{opacity:.2;} 100%{opacity:.9;} }

.cab-pdu{ display:flex; align-items:center; gap:5px; margin-top:9px; padding:6px 10px; background:#0a0e15;
  border:1px solid #1a2436; border-radius:8px; }
.pdu-l{ font-size:9px; color:var(--mut); font-family:'JetBrains Mono',monospace; margin-right:4px; }
.pdu-led{ width:5px; height:5px; border-radius:50%; background:#22d3a7; box-shadow:0 0 5px #22d3a7; animation:bPdu 1.5s infinite; }
@keyframes bPdu{ 0%,100%{opacity:.4;} 50%{opacity:1;} }

/* 상세 */
.rmv-de{ background:var(--panel); border:1px solid var(--line); border-radius:11px; padding:38px 18px; text-align:center; color:var(--mut); }
.de-ic{ font-size:38px; opacity:.4; margin-bottom:12px; }
.rmv-de p{ color:var(--txt); font-size:14px; margin:0 0 8px; }
.rmv-de span{ font-size:11px; line-height:1.7; }
.rmv-dc{ background:var(--panel); border:1px solid var(--line); border-radius:12px;
  padding:16px; box-shadow:0 8px 28px rgba(0,0,0,.12); position:relative; overflow:hidden; }
.rmv-dc::before{ content:""; position:absolute; top:0; left:0; right:0; height:3px; background:var(--dc); }
/* 헤더 */
.dc-head{ display:flex; justify-content:space-between; align-items:flex-start; gap:10px; }
.dc-head-l{ display:flex; align-items:center; gap:10px; min-width:0; }
.dc-dot{ width:11px; height:11px; border-radius:3px; flex:none; box-shadow:0 0 8px var(--dg); margin-top:3px; }
.dc-asset{ font-family:'JetBrains Mono',monospace; font-size:18px; font-weight:800; color:var(--txt); line-height:1.1; }
.dc-kindlabel{ font-size:11px; color:var(--mut); margin-top:2px; font-weight:600; }
.dc-edit-ico{ flex:none; width:30px; height:30px; border-radius:8px; background:var(--panel2);
  border:1px solid var(--line); color:var(--accent); font-size:14px; cursor:pointer;
  display:flex; align-items:center; justify-content:center; transition:.15s; }
.dc-edit-ico:hover{ background:var(--accent); color:#fff; border-color:var(--accent); }
/* 상태 */
.dc-status{ display:inline-flex; align-items:center; gap:6px; margin-top:12px; font-size:10px;
  font-weight:700; color:var(--accent); background:var(--bg-grad1); padding:4px 10px; border-radius:20px;
  letter-spacing:.5px; }
.dc-status.off{ color:var(--mut); background:var(--panel2); }
.ldot{ width:7px; height:7px; border-radius:50%; background:currentColor; box-shadow:0 0 8px currentColor; animation:bPdu 1.4s infinite; }
.dc-status.off .ldot{ box-shadow:none; animation:none; }
.dc-usage{ font-size:14px; color:var(--txt); margin:10px 0 14px; line-height:1.4; font-weight:600; }
/* 정보 그리드 */
.dc-grid{ display:grid; grid-template-columns:1fr 1fr; gap:8px; }
.dc-cell{ background:var(--panel2); border:1px solid var(--line); border-radius:8px; padding:8px 11px; min-width:0; }
.dc-cell.wide{ grid-column:1 / -1; }
.dc-cell-k{ display:block; font-size:9px; color:var(--mut); letter-spacing:.5px; text-transform:uppercase; margin-bottom:2px; }
.dc-cell-v{ display:block; font-size:13px; color:var(--txt); font-weight:600; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
/* 게이지 (슬림) */
.dc-gauges{ margin-top:14px; display:flex; flex-direction:column; gap:8px; }
.gg-t{ display:flex; justify-content:space-between; font-size:10px; margin-bottom:3px; }
.gg-t span{ color:var(--mut); font-weight:600; letter-spacing:.5px; }
.gg-t b{ font-family:'JetBrains Mono',monospace; font-size:11px; }
.gg-b{ height:4px; background:var(--panel2); border-radius:3px; overflow:hidden; }
.gg-b i{ display:block; height:100%; border-radius:3px; transition:width 1s ease; }

/* v3.26.4_hotfix_041 추가 */
.rmv-3dbtn{ margin-left:8px; padding:8px 14px; background:linear-gradient(135deg,#4f9dff,#6c5ce7);
  color:#fff; border:none; border-radius:9px; font-weight:700; font-size:12px; cursor:pointer;
  font-family:inherit; box-shadow:0 0 16px rgba(79,157,255,.4); }
.rmv-3dbtn:hover{ transform:translateY(-1px); box-shadow:0 4px 22px rgba(79,157,255,.6); }
.led.dead{ background:#3a4250 !important; box-shadow:none !important; animation:none !important; }
.udev.off{ filter:grayscale(.85) brightness(.7); }
.dc-live.off{ color:#7b8aa3; }
.dc-live.off .ldot{ background:#7b8aa3; box-shadow:none; animation:none; }
.dc-actions{ margin-top:14px; display:flex; gap:8px; align-items:stretch; }
.dc-toggle{ flex:1; display:flex; align-items:center; justify-content:center; gap:8px; padding:10px 12px;
  background:var(--panel2); border:1px solid var(--line); border-radius:9px; color:var(--txt);
  font-size:12px; font-weight:600; cursor:pointer; font-family:inherit; transition:.15s; }
.dc-toggle:hover{ border-color:var(--accent); }
.tg-track{ width:32px; height:17px; border-radius:20px; background:#8c98ac; position:relative; flex:none; transition:.2s; }
.dc-toggle.on .tg-track{ background:var(--accent); }
.tg-knob{ position:absolute; top:2px; left:2px; width:13px; height:13px; border-radius:50%; background:#fff; transition:.2s; box-shadow:0 1px 3px rgba(0,0,0,.3); }
.dc-toggle.on .tg-knob{ left:17px; }
.dc-del-ico{ flex:none; width:40px; border-radius:9px; background:rgba(239,68,68,.1);
  border:1px solid rgba(239,68,68,.3); color:#ef4444; font-size:15px; cursor:pointer; transition:.15s; }
.dc-del-ico:hover{ background:#ef4444; color:#fff; border-color:#ef4444; }
.dc-offmsg{ margin-top:14px; padding:11px; text-align:center; font-size:12px; color:var(--mut);
  background:var(--panel2); border-radius:9px; }
.rmv-reg-btn{ width:100%; margin-top:8px; padding:9px; background:var(--panel2); color:var(--accent);
  border:1px dashed rgba(34,211,167,.5); border-radius:9px; font-weight:600; font-size:12px;
  cursor:pointer; font-family:inherit; }
.rmv-reg-btn:hover{ background:rgba(34,211,167,.08); }
.rmv-regform{ margin-top:10px; padding:12px; background:var(--panel2); border:1px solid var(--line);
  border-radius:9px; display:flex; flex-direction:column; gap:7px; }
.rf-hint{ font-size:10px; color:var(--accent); margin-bottom:2px; }
.rmv-regform input{ padding:8px 10px; background:var(--panel); border:1px solid var(--line);
  border-radius:7px; color:var(--txt); font-size:12px; font-family:inherit; outline:none; }
.rmv-regform input:focus{ border-color:var(--accent); }
.rf-row{ display:flex; gap:6px; align-items:flex-end; }
.rmv-regform select{ flex:1; padding:8px; background:var(--panel); border:1px solid var(--line);
  border-radius:7px; color:var(--txt); font-size:12px; font-family:inherit; }
.rf-num{ display:flex; flex-direction:column; gap:3px; font-size:9px; color:var(--mut); }
.rf-num input{ width:58px; }
.rmv-3d{ position:relative; margin-top:14px; height:calc(100vh - 160px); min-height:480px;
  border:1px solid var(--line); border-radius:12px; overflow:hidden; background:#070b12; }
.rmv-3d-canvas{ width:100%; height:100%; }
.rmv-3d-hint{ position:absolute; top:12px; left:12px; z-index:5; font-size:11px; color:var(--mut);
  background:rgba(14,20,32,.8); padding:6px 12px; border-radius:20px; border:1px solid var(--line); }
.rmv-3d-err{ position:absolute; inset:0; display:flex; flex-direction:column; align-items:center;
  justify-content:center; gap:10px; text-align:center; color:#ff8f8f; font-size:14px; z-index:10; }
.rmv-3d-err span{ color:var(--mut); font-size:12px; }
.rmv-3d-err code{ background:var(--panel2); padding:6px 12px; border-radius:6px; color:var(--accent);
  font-family:monospace; font-size:12px; }

/* v3.26.5_hotfix_042 - 테마 토글 + SVG 페이스플레이트 */
.rmv-theme{ margin-left:8px; padding:7px 11px; background:var(--panel2); border:1px solid var(--line);
  border-radius:9px; font-size:15px; cursor:pointer; line-height:1; }
.rmv-theme:hover{ border-color:var(--accent); }

/* 장비 페이스플레이트 - 3분할 (LED · 라벨 · 시각요소), 겹침 없음 */
.udev .df{ height:100%; display:flex; align-items:center; gap:8px; padding:0 10px; }
/* 좌측 LED */
.df-leds{ display:flex; flex-direction:column; gap:4px; flex:none; }
.df-led{ width:6px; height:6px; border-radius:50%; }
.df-led.pwr{ box-shadow:0 0 5px currentColor; animation:svgPwr 2.6s infinite; }
.df-led.act{ box-shadow:0 0 5px currentColor; animation:svgAct 1.1s infinite; }
.df-led.dead{ background:#9aa5b5 !important; box-shadow:none !important; animation:none !important; }
/* 중앙 라벨 (flex, 시각요소와 안 겹침) */
.df-label{ flex:1; min-width:0; display:flex; flex-direction:column; justify-content:center; align-items:flex-start; overflow:hidden; line-height:1.15; }
.df-label.compact{ flex-direction:row; align-items:center; justify-content:flex-start; }
.df-l1{ display:flex; align-items:baseline; gap:6px; min-width:0; max-width:100%; }
.df-l1 b{ font-family:'JetBrains Mono',monospace; font-size:11px; font-weight:700; color:var(--txt); flex:none; }
.df-use1{ font-size:11px; color:var(--txt); opacity:.92; font-weight:600; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.df-l2{ width:100%; font-size:11px; color:var(--txt); opacity:.9; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; font-weight:600; }
.df-l3{ width:100%; font-size:8.5px; color:var(--mut); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
/* 우측 시각요소 (고정폭) */
.df-vis{ flex:none; display:flex; align-items:center; }

/* ── 본부장님 제작 아이콘 (랙 미니) ── */
.df-icon{ justify-content:center; }
.dev-icon-img{ width:26px; height:26px; object-fit:contain; }
.dev-icon-img.off{ filter:grayscale(1) opacity(.5); }

@keyframes svgPwr{ 0%,92%{opacity:1;} 95%{opacity:.3;} 100%{opacity:1;} }
@keyframes svgAct{ 0%,40%{opacity:1;} 55%{opacity:.2;} 70%{opacity:1;} 85%{opacity:.5;} 100%{opacity:1;} }

/* ── 상세 패널 큰 아이콘 ── */
.dc-icon-wrap{ display:flex; justify-content:center; margin:14px 0 4px; }
.dc-icon-img{ width:130px; height:130px; object-fit:contain;
  filter:drop-shadow(0 4px 12px rgba(0,0,0,.12)); }
.dc-icon-img.off{ filter:grayscale(1) opacity(.55); }

/* 라이트 테마 그림자 보정 */
.rmv-root[data-theme="light"] .rmv-cab{ box-shadow:0 20px 50px rgba(100,116,139,.25), inset 0 0 0 1px rgba(255,255,255,.5); }
.rmv-root[data-theme="light"] .udev{ background:var(--df-body); box-shadow:inset 0 1px 0 rgba(255,255,255,.6); }
.rmv-root[data-theme="light"] .rmv-logo{ box-shadow:0 0 18px rgba(14,168,130,.25); }
.rmv-root[data-theme="light"] .dc-del{ color:#dc2626; background:rgba(220,38,38,.08); border-color:rgba(220,38,38,.35); }

/* v3.26.6_hotfix_045 - 장비 상세 인라인 수정/저장 */
.dc-edit{ padding:9px 12px; background:rgba(34,211,167,.1); border:1px solid var(--accent);
  border-radius:9px; color:var(--accent); font-size:12px; font-weight:700; cursor:pointer; font-family:inherit; }
.dc-edit:hover{ background:rgba(34,211,167,.2); }
.dc-editbadge{ font-size:11px; color:var(--accent); font-weight:700; }
.rmv-dc.edit{ border-top-color:var(--accent); }
.ef-l{ display:block; font-size:10px; color:var(--mut); margin:10px 0 4px; letter-spacing:.5px; text-transform:uppercase; }
.ef-in{ width:100%; padding:9px 11px; background:var(--panel2); border:1px solid var(--line);
  border-radius:8px; color:var(--txt); font-size:13px; font-family:inherit; outline:none; }
.ef-in:focus{ border-color:var(--accent); box-shadow:0 0 0 3px var(--bg-grad1); }
select.ef-in{ cursor:pointer; }
.ef-row{ display:flex; gap:8px; margin-top:6px; }
.ef-num{ flex:1; display:flex; flex-direction:column; gap:4px; font-size:10px; color:var(--mut);
  letter-spacing:.5px; text-transform:uppercase; }
.ef-num input{ padding:9px 11px; background:var(--panel2); border:1px solid var(--line);
  border-radius:8px; color:var(--txt); font-size:13px; font-family:inherit; outline:none; }
.ef-num input:focus{ border-color:var(--accent); }
.dc-save{ flex:1; padding:11px; background:linear-gradient(135deg,var(--accent),#13a07c);
  color:#fff; border:none; border-radius:9px; font-weight:700; font-size:13px; cursor:pointer; font-family:inherit; }
.dc-save:hover:not(:disabled){ transform:translateY(-1px); box-shadow:0 4px 18px var(--dg); }
.dc-save:disabled{ opacity:.5; cursor:not-allowed; }
.dc-cancel{ padding:11px 16px; background:var(--panel2); border:1px solid var(--line);
  border-radius:9px; color:var(--mut); font-size:13px; font-weight:600; cursor:pointer; font-family:inherit; }
.dc-cancel:hover{ color:var(--txt); }
.rmv-root[data-theme="light"] .dc-save{ color:#fff; }

/* v3.26.7_hotfix_046 - 선택 장비 손가락 포인터 */
.sel-pointer{ position:absolute; right:100%; margin-right:8px; top:50%; transform:translateY(-50%);
  display:flex; align-items:center; gap:5px; z-index:20; pointer-events:none;
  animation:spIn .3s ease-out; }
.sp-tag{ font-size:9px; font-weight:800; color:#fff; background:var(--dc); padding:3px 8px;
  border-radius:20px; letter-spacing:1px; white-space:nowrap; box-shadow:0 2px 8px var(--dg); }
.sp-arrow{ flex:none; animation:spPush 1s ease-in-out infinite;
  filter:drop-shadow(0 1px 3px rgba(0,0,0,.35)); }
@keyframes spPush{ 0%,100%{ transform:translateX(0); } 50%{ transform:translateX(6px); } }
@keyframes spIn{ 0%{ opacity:0; transform:translateY(-50%) translateX(-12px); } 100%{ opacity:1; transform:translateY(-50%) translateX(0); } }
`;
