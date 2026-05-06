/**
 * AssetDashboard - itops 시스템 자산 통계
 * 컴팩트 KPI (한 줄) + 다양한 SVG 차트
 * 차트 클릭 시 해당 필터 적용된 자산 페이지로 이동
 */
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Server, RefreshCw, AlertTriangle, Activity } from "lucide-react";
import api from "../../api/client";

interface KindStat { label: string; total: number; operating: number; }
interface SummaryData { [kind: string]: KindStat }
interface EosItem { kind: string; kind_label: string; 관리번호: string; 이름?: string; eos_date?: string; }
interface EosData { red: EosItem[]; orange: EosItem[]; yellow: EosItem[]; unknown_count: number; }
interface OsItem {
  os: string; total: number; operating: number; physical: number; virtual: number;
  raw_details: { raw: string; count: number; physical: number; virtual: number }[];  // 원본 OS 표기들 (펼침)
  top_versions: { version: string; count: number }[];
}

const KIND_COLOR: Record<string, string> = {
  server:   "rgb(37 99 235)",
  virtual:  "rgb(13 148 136)",
  network:  "rgb(217 119 6)",
  storage:  "rgb(124 58 237)",
  etc:      "rgb(100 116 139)",
  idle:     "rgb(75 85 99)",
  personal: "rgb(220 38 38)",
};

const KIND_ORDER = ["server", "virtual", "network", "storage", "personal", "etc", "idle"];

// OS별 컬러 (브랜드 컬러 매핑)
const OS_COLOR: Record<string, string> = {
  Windows:    "rgb(0 120 212)",     // MS 블루
  Linux:      "rgb(217 119 6)",     // 앰버 (펭귄 부리)
  Unix:       "rgb(124 58 237)",    // 퍼플 (전통)
  AIX:        "rgb(99 102 241)",    // 인디고
  Solaris:    "rgb(13 148 136)",    // 틸
  HP_UX:      "rgb(20 184 166)",    // 시안
  "HP-UX":    "rgb(20 184 166)",
  RHEL:       "rgb(220 38 38)",     // 레드햇
  CentOS:     "rgb(234 88 12)",     // 오렌지
  Ubuntu:     "rgb(233 84 32)",     // 우분투 오렌지
  미분류:     "rgb(100 116 139)",   // 슬레이트
};

function getOsColor(os: string): string {
  if (OS_COLOR[os]) return OS_COLOR[os];
  // 부분 매칭
  const upper = os.toUpperCase();
  if (upper.includes("WINDOWS") || upper.includes("WIN")) return OS_COLOR.Windows;
  if (upper.includes("LINUX")) return OS_COLOR.Linux;
  if (upper.includes("UNIX") || upper.includes("AIX")) return OS_COLOR.Unix;
  if (upper.includes("SOLARIS")) return OS_COLOR.Solaris;
  return "rgb(100 116 139)";
}

export default function AssetDashboard() {
  const navigate = useNavigate();
  const [stats, setStats] = useState<SummaryData | null>(null);
  const [eos, setEos] = useState<EosData | null>(null);
  const [osData, setOsData] = useState<OsItem[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  // 차트 클릭 → 확인 후 자산 페이지로 이동 (필터 적용)
  function goToAssets(opts: { kind?: string; eos?: string; os?: string; label: string }) {
    if (!window.confirm(`${opts.label}\n\n관련 자산 목록으로 이동하시겠습니까?`)) return;
    const params = new URLSearchParams();
    if (opts.kind) params.set("kind", opts.kind);
    if (opts.eos)  params.set("eos", opts.eos);
    if (opts.os)   params.set("os", opts.os);
    navigate(`/ops/assets?${params.toString()}`);
  }

  async function load() {
    setLoading(true);
    setError(false);
    try {
      const [s, e, o] = await Promise.all([
        api.get("/assets/summary"),
        api.get("/assets/eos"),
        api.get("/assets/by-os"),
      ]);
      setStats(s.data);
      setEos(e.data);
      setOsData(o.data);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => { load(); }, []);

  const total = stats ? Object.values(stats).reduce((s, v) => s + (v.total || 0), 0) : 0;
  const operating = stats ? Object.values(stats).reduce((s, v) => s + (v.operating || 0), 0) : 0;
  const operatingRate = total > 0 ? Math.round((operating / total) * 1000) / 10 : 0;
  const eosCount = eos ? eos.red.length + eos.orange.length + eos.yellow.length : 0;

  const kindData = stats
    ? KIND_ORDER
        .filter(k => stats[k] && stats[k].total > 0)
        .map(k => ({ kind: k, ...stats[k], color: KIND_COLOR[k] || "rgb(100 116 139)" }))
    : [];

  return (
    <div className="space-y-3">
      <div className="flex items-baseline justify-between">
        <div className="flex items-baseline gap-2">
          <h1 className="font-display font-bold text-base">자산 대시보드</h1>
          <span className="text-xs text-muted">/ 시스템 자산 통계</span>
        </div>
        <button onClick={load} disabled={loading} className="btn-ghost">
          <RefreshCw size={11} className={loading ? "animate-spin" : ""} />
          새로고침
        </button>
      </div>

      {error && (
        <div className="card p-3 text-xs text-danger">자산 통계 조회 실패. 로그인 상태를 확인해주세요.</div>
      )}

      {/* ── 컴팩트 KPI 한 줄 (4개) - 클릭하면 필터 적용 ── */}
      <div className="grid grid-cols-4 gap-2">
        <CompactKpi
          label="전체 자산"
          value={total}
          sub={`종류 ${kindData.length}`}
          accent="rgb(var(--c-brand))"
          onClick={() => goToAssets({ kind: "physical", label: `전체 자산 (${total.toLocaleString()}대)` })}
        />
        <CompactKpi
          label="운영중"
          value={operating}
          sub={`${operatingRate}%`}
          accent="rgb(13 148 136)"
          onClick={() => goToAssets({ kind: "physical", label: `운영중 자산 (${operating.toLocaleString()}대)` })}
        />
        <CompactKpi
          label="EOS 임박"
          value={eosCount}
          sub={eos ? `즉시 ${eos.red.length} · 주의 ${eos.orange.length}` : "—"}
          accent={eosCount > 0 ? "rgb(220 38 38)" : "rgb(100 116 139)"}
          alert={!!(eos && eos.red.length > 0)}
          onClick={() => eosCount > 0 && goToAssets({ kind: "physical", eos: "red", label: `EOS 즉시조치 (${eos?.red.length || 0}대)` })}
        />
        <CompactKpi
          label="유휴/기타"
          value={(stats?.idle?.total || 0) + (stats?.etc?.total || 0)}
          sub="재배치 검토"
          accent="rgb(100 116 139)"
          onClick={() => goToAssets({ kind: "idle", label: `유휴 자산` })}
        />
      </div>

      {/* ── 차트 2x3 ── */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-2">
        <div className="card p-3">
          <div className="flex items-center gap-2 mb-3">
            <Activity size={12} className="text-muted" />
            <span className="text-xs font-bold uppercase tracking-wider">종류별 자산 분포</span>
          </div>
          <KindBarChart data={kindData} onRowClick={(k, label) => goToAssets({ kind: k, label: `${label} 목록` })} />
        </div>

        <div className="card p-3">
          <div className="flex items-center gap-2 mb-3">
            <Server size={12} className="text-muted" />
            <span className="text-xs font-bold uppercase tracking-wider">운영 상태 비율</span>
          </div>
          <OperationDonut total={total} operating={operating} kindData={kindData} />
        </div>

        {/* ★ 신규: 서버 OS 분포 */}
        <div className="card p-3">
          <div className="flex items-center gap-2 mb-3">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="text-muted">
              <rect x="2" y="3" width="20" height="14" rx="2" />
              <line x1="8" y1="21" x2="16" y2="21" />
              <line x1="12" y1="17" x2="12" y2="21" />
            </svg>
            <span className="text-xs font-bold uppercase tracking-wider">서버 OS 분포</span>
            <span className="text-[10px] text-muted ml-auto">물리 + 가상화</span>
          </div>
          <OsChart
            data={osData}
            onRowClick={(os, kind) => {
              // 클릭 위치에 따라 물리만/가상만/물리+가상 분기
              const label = kind === "physical" ? `OS ${os} 물리서버`
                          : kind === "virtual"  ? `OS ${os} 가상서버`
                          : `OS ${os} 서버`;
              goToAssets({ kind: kind || "physical", os, label });
            }}
          />
        </div>

        <div className="card p-3">
          <div className="flex items-center gap-2 mb-3">
            <AlertTriangle size={12} className={eos && eos.red.length > 0 ? "text-danger" : "text-muted"} />
            <span className="text-xs font-bold uppercase tracking-wider">EOS 위험도</span>
          </div>
          <EosStackBar eos={eos} onSegmentClick={(color, label) => goToAssets({ kind: "physical", eos: color, label })} />
        </div>

        <div className="card p-3 lg:col-span-2">
          <div className="flex items-center gap-2 mb-3">
            <Activity size={12} className="text-muted" />
            <span className="text-xs font-bold uppercase tracking-wider">종류별 운영률</span>
          </div>
          <OperatingRateRows data={kindData} onRowClick={(k, label) => goToAssets({ kind: k, label: `${label} 운영현황` })} />
        </div>
      </div>
    </div>
  );
}

function CompactKpi({ label, value, sub, accent, alert = false, onClick }: {
  label: string; value: number; sub?: string; accent: string; alert?: boolean; onClick?: () => void;
}) {
  return (
    <div
      className={`card relative overflow-hidden transition-all ${onClick ? "cursor-pointer hover:shadow-md hover:-translate-y-px" : ""}`}
      style={{ padding: "10px 12px" }}
      onClick={onClick}
      role={onClick ? "button" : undefined}
      tabIndex={onClick ? 0 : undefined}
    >
      <div className="absolute left-0 top-0 bottom-0" style={{ width: 3, background: accent }} aria-hidden />
      <div className="flex items-baseline justify-between gap-2">
        <div className="text-[10px] font-semibold uppercase tracking-wider text-muted">{label}</div>
        {alert && <span className="w-1.5 h-1.5 rounded-full" style={{ background: accent }} />}
      </div>
      <div className="flex items-baseline gap-1.5 mt-1">
        <span className="text-xl font-bold tabular-nums leading-none" style={{ color: accent }}>
          {value.toLocaleString()}
        </span>
        {sub && <span className="text-[10px] text-muted truncate">{sub}</span>}
      </div>
    </div>
  );
}

function KindBarChart({ data, onRowClick }: { data: any[]; onRowClick?: (kind: string, label: string) => void }) {
  if (data.length === 0) return <EmptyChart />;
  const max = Math.max(...data.map(d => d.total), 1);

  return (
    <div className="space-y-2">
      {data.map(d => {
        const pct = (d.total / max) * 100;
        return (
          <div
            key={d.kind}
            onClick={() => onRowClick?.(d.kind, d.label)}
            className={`flex items-center gap-2 text-[11px] py-0.5 px-1 -mx-1 rounded transition-colors ${onRowClick ? "cursor-pointer hover:bg-surface2" : ""}`}
          >
            <span className="w-16 text-muted truncate" title={d.label}>{d.label}</span>
            <div className="flex-1 relative h-5 bg-surface2 rounded-sm overflow-hidden">
              <div
                className="absolute left-0 top-0 bottom-0 transition-all duration-700 ease-out"
                style={{ width: `${pct}%`, background: d.color }}
              />
              <span className="absolute inset-0 flex items-center px-1.5 text-[10px] font-semibold tabular-nums"
                style={{ color: pct > 30 ? "white" : "rgb(var(--c-text))" }}>
                {d.total.toLocaleString()}
              </span>
            </div>
            <span className="w-16 text-right text-muted tabular-nums text-[10px]">
              운영 {d.operating}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function OperationDonut({ total, operating, kindData }: { total: number; operating: number; kindData: any[] }) {
  if (total === 0) return <EmptyChart />;
  const idle = total - operating;
  const operatingRate = (operating / total) * 100;

  const r = 50, cx = 80, cy = 80;
  const circumference = 2 * Math.PI * r;
  const operatingLen = (operatingRate / 100) * circumference;
  const idleLen = circumference - operatingLen;

  return (
    <div className="flex items-center gap-3">
      <svg width="160" height="160" viewBox="0 0 160 160" className="flex-shrink-0">
        <circle cx={cx} cy={cy} r={r} fill="none" stroke="rgb(var(--c-border))" strokeWidth="14" />
        <circle
          cx={cx} cy={cy} r={r} fill="none"
          stroke="rgb(13 148 136)"
          strokeWidth="14"
          strokeDasharray={`${operatingLen} ${idleLen}`}
          strokeDashoffset="0"
          transform={`rotate(-90 ${cx} ${cy})`}
          strokeLinecap="round"
        />
        <text x={cx} y={cy - 2} textAnchor="middle" className="fill-current text-text" style={{ fontSize: 22, fontWeight: 700 }}>
          {operatingRate.toFixed(1)}%
        </text>
        <text x={cx} y={cy + 16} textAnchor="middle" className="fill-current text-muted" style={{ fontSize: 9, letterSpacing: 1 }}>
          OPERATING
        </text>
      </svg>

      <div className="flex-1 space-y-1.5 text-[11px]">
        <LegendRow color="rgb(13 148 136)" label="운영중" value={operating} total={total} />
        <LegendRow color="rgb(var(--c-border))" label="미운영" value={idle} total={total} />
        <div className="pt-1.5 mt-1.5 border-t border-border space-y-0.5">
          {kindData.slice(0, 3).map(d => (
            <div key={d.kind} className="flex justify-between text-[10px] text-muted">
              <span className="truncate">{d.label}</span>
              <span className="tabular-nums">{d.operating}/{d.total}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function LegendRow({ color, label, value, total }: { color: string; label: string; value: number; total: number }) {
  const pct = total > 0 ? ((value / total) * 100).toFixed(1) : "0.0";
  return (
    <div className="flex items-center gap-1.5">
      <span className="w-2 h-2 rounded-sm flex-shrink-0" style={{ background: color }} />
      <span className="flex-1">{label}</span>
      <span className="tabular-nums font-semibold">{value.toLocaleString()}</span>
      <span className="text-muted tabular-nums w-10 text-right">{pct}%</span>
    </div>
  );
}

function EosStackBar({ eos, onSegmentClick }: { eos: EosData | null; onSegmentClick?: (color: string, label: string) => void }) {
  if (!eos) return <EmptyChart />;
  const total = eos.red.length + eos.orange.length + eos.yellow.length;
  if (total === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-6 gap-1.5">
        <div className="w-10 h-10 rounded-full bg-success/10 flex items-center justify-center">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="text-success">
            <polyline points="20 6 9 17 4 12" />
          </svg>
        </div>
        <div className="text-xs text-muted">EOS 임박 자산 없음</div>
      </div>
    );
  }

  const items = [
    { label: "즉시조치", count: eos.red.length,    color: "rgb(220 38 38)", desc: "30일 이내·경과", key: "red" },
    { label: "예산준비", count: eos.orange.length, color: "rgb(234 88 12)", desc: "6개월 이내",     key: "orange" },
    { label: "관찰",     count: eos.yellow.length, color: "rgb(202 138 4)", desc: "1년 이내",       key: "yellow" },
  ];

  return (
    <div className="space-y-3">
      <div className="relative h-6 rounded-sm overflow-hidden flex">
        {items.map((it, i) => it.count > 0 && (
          <div
            key={i}
            onClick={() => onSegmentClick?.(it.key, `EOS ${it.label} (${it.count}대)`)}
            className={`relative transition-all ${onSegmentClick ? "cursor-pointer hover:brightness-110" : ""}`}
            style={{
              width: `${(it.count / total) * 100}%`,
              background: it.color,
              minWidth: 30,
            }}
            title={`${it.label}: ${it.count}대 (클릭하여 이동)`}
          >
            <span className="absolute inset-0 flex items-center justify-center text-[10px] font-semibold text-white tabular-nums">
              {it.count}
            </span>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-3 gap-2">
        {items.map((it, i) => (
          <div
            key={i}
            onClick={() => it.count > 0 && onSegmentClick?.(it.key, `EOS ${it.label} (${it.count}대)`)}
            className={`flex items-center gap-1.5 p-1 -m-1 rounded transition-colors ${onSegmentClick && it.count > 0 ? "cursor-pointer hover:bg-surface2" : ""}`}
          >
            <span className="w-1 h-6 rounded-sm flex-shrink-0" style={{ background: it.color }} />
            <div className="flex-1 min-w-0">
              <div className="flex items-baseline gap-1.5">
                <span className="text-sm font-bold tabular-nums" style={{ color: it.color }}>
                  {it.count}
                </span>
                <span className="text-[10px] text-text font-semibold">{it.label}</span>
              </div>
              <div className="text-[9px] text-muted truncate">{it.desc}</div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function OperatingRateRows({ data, onRowClick }: { data: any[]; onRowClick?: (kind: string, label: string) => void }) {
  if (data.length === 0) return <EmptyChart />;

  return (
    <div className="space-y-1.5">
      {data.map(d => {
        const rate = d.total > 0 ? (d.operating / d.total) * 100 : 0;
        return (
          <div
            key={d.kind}
            onClick={() => onRowClick?.(d.kind, d.label)}
            className={`flex items-center gap-2 text-[11px] py-0.5 px-1 -mx-1 rounded transition-colors ${onRowClick ? "cursor-pointer hover:bg-surface2" : ""}`}
          >
            <span className="w-16 text-muted truncate" title={d.label}>{d.label}</span>
            <div className="flex-1 relative h-3 bg-surface2 rounded-sm overflow-hidden">
              <div
                className="absolute left-0 top-0 bottom-0 transition-all duration-700"
                style={{ width: `${rate}%`, background: d.color }}
              />
            </div>
            <span className="w-12 text-right tabular-nums font-semibold" style={{ color: d.color }}>
              {rate.toFixed(0)}%
            </span>
            <span className="w-14 text-right text-muted tabular-nums text-[10px]">
              {d.operating}/{d.total}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function EmptyChart() {
  return <div className="text-center py-6 text-[11px] text-muted">데이터 없음</div>;
}

// ============================================================
// OS 분포 차트 - 가로 바 + 버전 칩
// ============================================================
function OsChart({ data, onRowClick }: { data: OsItem[] | null; onRowClick?: (os: string, kind?: "physical" | "virtual") => void }) {
  const [expandedOs, setExpandedOs] = useState<Set<string>>(new Set());
  if (!data || data.length === 0) return <EmptyChart />;
  const total = data.reduce((s, d) => s + d.total, 0);
  const totalOp = data.reduce((s, d) => s + d.operating, 0);
  const totalPhys = data.reduce((s, d) => s + d.physical, 0);
  const totalVirt = data.reduce((s, d) => s + d.virtual, 0);

  // 컬럼: 펼침버튼(굵음) | OS | 분포바 | 물리 | 가상 | 합계 | 점유%
  const cols = "22px 100px 1fr 50px 50px 56px 50px";

  function toggle(os: string) {
    setExpandedOs(prev => {
      const next = new Set(prev);
      if (next.has(os)) next.delete(os);
      else next.add(os);
      return next;
    });
  }

  return (
    <div className="text-[11px]">
      {/* 헤더 */}
      <div className="grid items-center gap-2 px-1 py-1.5 border-b border-border text-[10px] font-bold uppercase tracking-wider text-muted"
        style={{ gridTemplateColumns: cols }}>
        <span></span>
        <span>OS</span>
        <span>분포</span>
        <span className="text-right">물리</span>
        <span className="text-right">가상</span>
        <span className="text-right">합계</span>
        <span className="text-right">점유</span>
      </div>

      {/* 데이터 행 */}
      {data.map(d => {
        const color = getOsColor(d.os);
        const sharePct = total > 0 ? (d.total / total) * 100 : 0;
        const expanded = expandedOs.has(d.os);
        const hasDetail = d.raw_details && d.raw_details.length > 1;
        return (
          <div key={d.os}>
            <div
              className="grid items-center gap-2 px-1 py-2 border-b border-border/40 transition-colors hover:bg-surface2/60"
              style={{ gridTemplateColumns: cols }}
            >
              {/* 펼침 버튼 - 강조 (있으면 brand 박스 + 화살표) */}
              {hasDetail ? (
                <button
                  onClick={() => toggle(d.os)}
                  className="flex items-center justify-center rounded transition-all hover:brightness-110"
                  style={{
                    width: 18, height: 18,
                    background: expanded ? color : `${color.replace("rgb(", "rgba(").replace(")", " / 0.12)")}`,
                    color: expanded ? "white" : color,
                    border: `1px solid ${color.replace("rgb(", "rgba(").replace(")", " / 0.4)")}`,
                    fontSize: 10,
                    fontWeight: 900,
                    lineHeight: 1,
                  }}
                  title={expanded ? "접기" : `${d.raw_details.length}개 원본 표기 펼치기`}
                  aria-label={expanded ? "접기" : "펼치기"}
                >
                  {expanded ? "−" : "+"}
                </button>
              ) : (
                <span></span>
              )}
              <span
                onClick={() => onRowClick?.(d.os)}
                className={`font-semibold truncate ${onRowClick ? "cursor-pointer hover:underline" : ""}`}
                style={{ color, fontSize: 12 }}
                title={`${d.os} 전체 ${d.total}대 - 클릭하여 이동`}
              >
                {d.os}
              </span>
              <div className="relative h-3 bg-surface2 rounded-sm overflow-hidden">
                <div
                  className="absolute left-0 top-0 bottom-0 transition-all duration-700"
                  style={{ width: `${sharePct}%`, background: color }}
                />
              </div>
              <span
                onClick={() => d.physical > 0 && onRowClick?.(d.os, "physical")}
                className={`text-right tabular-nums ${d.physical > 0 && onRowClick ? "cursor-pointer hover:underline text-text" : "text-muted"}`}
                title={d.physical > 0 ? `물리서버 ${d.physical}대 - 클릭하여 이동` : ""}
              >
                {d.physical.toLocaleString()}
              </span>
              <span
                onClick={() => d.virtual > 0 && onRowClick?.(d.os, "virtual")}
                className={`text-right tabular-nums ${d.virtual > 0 && onRowClick ? "cursor-pointer hover:underline text-text" : "text-muted"}`}
                title={d.virtual > 0 ? `가상서버 ${d.virtual}대 - 클릭하여 이동` : ""}
              >
                {d.virtual.toLocaleString()}
              </span>
              <span className="text-right tabular-nums font-bold">{d.total.toLocaleString()}</span>
              <span className="text-right tabular-nums text-muted text-[10px]">{sharePct.toFixed(1)}%</span>
            </div>

            {/* 펼침 - 원본 표기들 */}
            {expanded && d.raw_details.length > 0 && (
              <div className="bg-surface2/30 py-1 border-b border-border/40">
                {d.raw_details.map(rd => (
                  <div
                    key={rd.raw}
                    className="grid items-center gap-2 px-1 py-1 text-[10px] hover:bg-surface2/60"
                    style={{ gridTemplateColumns: cols }}
                  >
                    <span></span>
                    <span
                      onClick={() => onRowClick?.(rd.raw)}
                      className={`text-muted truncate pl-3 ${onRowClick ? "cursor-pointer hover:underline" : ""}`}
                      style={{ fontSize: 10 }}
                      title={`원본 표기: ${rd.raw} (${rd.count}대) - 클릭하여 이동`}
                    >
                      └ {rd.raw}
                    </span>
                    <span></span>
                    <span
                      onClick={() => rd.physical > 0 && onRowClick?.(rd.raw, "physical")}
                      className={`text-right tabular-nums ${rd.physical > 0 && onRowClick ? "cursor-pointer hover:underline" : "text-muted"}`}
                      title={rd.physical > 0 ? `물리 ${rd.physical}대` : ""}
                    >
                      {rd.physical > 0 ? rd.physical.toLocaleString() : ""}
                    </span>
                    <span
                      onClick={() => rd.virtual > 0 && onRowClick?.(rd.raw, "virtual")}
                      className={`text-right tabular-nums ${rd.virtual > 0 && onRowClick ? "cursor-pointer hover:underline" : "text-muted"}`}
                      title={rd.virtual > 0 ? `가상 ${rd.virtual}대` : ""}
                    >
                      {rd.virtual > 0 ? rd.virtual.toLocaleString() : ""}
                    </span>
                    <span className="text-right tabular-nums" style={{ color, opacity: 0.85 }}>{rd.count}</span>
                    <span className="text-right tabular-nums text-muted text-[9px]">
                      {((rd.count / d.total) * 100).toFixed(0)}%
                    </span>
                  </div>
                ))}
                {d.top_versions.length > 0 && (
                  <div className="px-1 pt-1 flex flex-wrap gap-1">
                    {d.top_versions.map(v => (
                      <span
                        key={v.version}
                        onClick={(e) => { e.stopPropagation(); onRowClick?.(v.version); }}
                        className={`text-[9px] px-1.5 py-0.5 rounded-sm tabular-nums ${onRowClick ? "cursor-pointer hover:brightness-110" : ""}`}
                        style={{
                          background: color.replace("rgb(", "rgba(").replace(")", " / 0.10)"),
                          color: color,
                          border: `1px solid ${color.replace("rgb(", "rgba(").replace(")", " / 0.25)")}`,
                        }}
                        title={`${v.version}: ${v.count}대 (클릭하여 이동)`}
                      >
                        {v.version} <span className="opacity-60">×{v.count}</span>
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })}

      {/* 합계 행 */}
      <div className="grid items-center gap-2 px-1 py-2 mt-0.5 bg-surface2/50 font-bold rounded-sm"
        style={{ gridTemplateColumns: cols }}>
        <span></span>
        <span>합계</span>
        <span className="text-[10px] text-muted">{data.length}개 OS</span>
        <span className="text-right tabular-nums">{totalPhys.toLocaleString()}</span>
        <span className="text-right tabular-nums">{totalVirt.toLocaleString()}</span>
        <span className="text-right tabular-nums">{total.toLocaleString()}</span>
        <span className="text-right tabular-nums text-muted text-[10px]">100%</span>
      </div>

      {/* 운영중 요약 */}
      <div className="mt-1.5 text-[10px] text-muted px-1">
        운영중 <span className="font-semibold text-text tabular-nums">{totalOp.toLocaleString()}</span>대
        {total > 0 && <span> ({((totalOp / total) * 100).toFixed(1)}%)</span>}
      </div>
    </div>
  );
}
