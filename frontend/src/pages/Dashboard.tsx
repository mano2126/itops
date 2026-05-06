import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import api from "../api/client";
import { useApp } from "../store";
import {
  Server, Cpu, Network, HardDrive, Box, MoonStar, Database,
  AlertTriangle, ShieldCheck, ArrowRight, Activity,
} from "lucide-react";

interface AssetSummary {
  [kind: string]: { label: string; total: number; operating: number };
}

interface EosItem {
  kind: string;
  kind_label: string;
  관리번호: string;
  이름?: string;
  용도?: string;
  EOS?: string;
  eos_date?: string;
  days_remaining: number;
}
interface EosDashboard {
  red: EosItem[];
  orange: EosItem[];
  yellow: EosItem[];
  unknown_count: number;
}

const kindIcons: Record<string, any> = {
  physical: Server,
  virtual: Cpu,
  network: Network,
  storage: HardDrive,
  etc: Box,
  idle: MoonStar,
  database: Database,
};

export default function Dashboard() {
  const { user } = useApp();
  const [assetSum, setAssetSum] = useState<AssetSummary>({});
  const [eos, setEos] = useState<EosDashboard | null>(null);
  const [circuitSum, setCircuitSum] = useState<any>({});
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    Promise.all([
      api.get("/assets/summary"),
      api.get("/assets/eos"),
      api.get("/circuits/summary"),
    ])
      .then(([a, e, c]) => {
        setAssetSum(a.data);
        setEos(e.data);
        setCircuitSum(c.data);
      })
      .finally(() => setLoading(false));
  }, []);

  const totalAssets = Object.values(assetSum).reduce(
    (a, b) => a + (b.total || 0),
    0
  );
  const totalCircuits = Object.values(circuitSum).reduce(
    (a: number, b: any) => a + (b.total || 0),
    0
  );
  const redCount = eos?.red?.length || 0;
  const orangeCount = eos?.orange?.length || 0;
  const yellowCount = eos?.yellow?.length || 0;

  const today = new Date();
  const greeting = today.getHours() < 12 ? "오전" : today.getHours() < 18 ? "오후" : "저녁";

  return (
    <div className="relative -mx-6 -my-4">
      {/* ─── 시스템 운영 배경 ─── */}
      <div className="absolute inset-0 overflow-hidden pointer-events-none" aria-hidden>
        {/* 1. 그라디언트 mesh - brand 옅게 + 따뜻한 hue */}
        <div
          className="absolute inset-0"
          style={{
            background: `
              radial-gradient(ellipse 800px 400px at 15% -10%, rgb(var(--c-brand) / 0.12), transparent 50%),
              radial-gradient(ellipse 700px 500px at 85% 100%, rgb(217 119 6 / 0.06), transparent 60%),
              radial-gradient(ellipse 500px 300px at 50% 50%, rgb(13 148 136 / 0.04), transparent 70%)
            `,
          }}
        />

        {/* 2. 사이버 그리드 SVG */}
        <svg className="absolute inset-0 w-full h-full opacity-[0.05]" xmlns="http://www.w3.org/2000/svg">
          <defs>
            <pattern id="dashGrid" width="48" height="48" patternUnits="userSpaceOnUse">
              <path d="M 48 0 L 0 0 0 48" fill="none" stroke="currentColor" strokeWidth="0.5" />
            </pattern>
            <pattern id="dashGridLg" width="240" height="240" patternUnits="userSpaceOnUse">
              <path d="M 240 0 L 0 0 0 240" fill="none" stroke="currentColor" strokeWidth="1.2" />
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill="url(#dashGrid)" />
          <rect width="100%" height="100%" fill="url(#dashGridLg)" />
        </svg>

        {/* 3. 큰 시스템 아이콘 워터마크 - 우상단 (서버 랙 형상) */}
        <svg
          className="absolute opacity-[0.035] pointer-events-none"
          style={{ right: "-100px", top: "-50px", width: 520, height: 520 }}
          viewBox="0 0 24 24"
          fill="currentColor"
        >
          <rect x="3" y="3" width="18" height="4" rx="0.5" />
          <rect x="3" y="9" width="18" height="4" rx="0.5" />
          <rect x="3" y="15" width="18" height="4" rx="0.5" />
          <circle cx="6" cy="5" r="0.5" />
          <circle cx="6" cy="11" r="0.5" />
          <circle cx="6" cy="17" r="0.5" />
        </svg>

        {/* 4. 데이터센터 노드 패턴 - 좌하단 (네트워크 다이어그램) */}
        <svg
          className="absolute opacity-[0.04]"
          style={{ left: "-40px", bottom: "-60px", width: 380, height: 380 }}
          viewBox="0 0 100 100"
        >
          {/* 중심 + 위성 노드 */}
          <circle cx="50" cy="50" r="6" fill="currentColor" />
          {[0, 60, 120, 180, 240, 300].map((deg, i) => {
            const rad = (deg * Math.PI) / 180;
            const x = 50 + Math.cos(rad) * 30;
            const y = 50 + Math.sin(rad) * 30;
            return (
              <g key={i}>
                <line x1="50" y1="50" x2={x} y2={y} stroke="currentColor" strokeWidth="0.5" />
                <circle cx={x} cy={y} r="3" fill="currentColor" />
              </g>
            );
          })}
        </svg>

        {/* 5. 떠다니는 IT 운영 키워드 (mono, 매우 옅게) */}
        <div
          className="absolute inset-0 overflow-hidden"
          style={{
            fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
            color: "rgb(var(--c-brand))",
            opacity: 0.07,
          }}
        >
          <div className="absolute" style={{ top: "8%",  right: "5%",  fontSize: 11, letterSpacing: "0.25em" }}>UPTIME · MONITORING · SLA</div>
          <div className="absolute" style={{ top: "92%", left: "30%",  fontSize: 11, letterSpacing: "0.25em" }}>INFRASTRUCTURE · ASSET · LIFECYCLE</div>
          <div className="absolute" style={{ top: "55%", left: "3%",   fontSize: 10, letterSpacing: "0.20em" }}>SERVER · NETWORK · STORAGE</div>
          <div className="absolute" style={{ top: "30%", right: "3%",  fontSize: 10, letterSpacing: "0.20em" }}>EOS · CAPACITY · BACKUP</div>
          <div className="absolute" style={{ top: "75%", right: "12%", fontSize: 9,  letterSpacing: "0.15em", opacity: 0.6 }}>
            0xDB · 0xCF · 0xAE · 0xFE
          </div>
        </div>

        {/* 6. 가는 사선 라인 - 좌하단에서 우상단 (역동적 흐름) */}
        <svg className="absolute inset-0 w-full h-full" style={{ opacity: 0.06 }}>
          <line x1="0" y1="100%" x2="100%" y2="0" stroke="rgb(var(--c-brand))" strokeWidth="0.5" strokeDasharray="2,8" />
          <line x1="0" y1="80%"  x2="100%" y2="20%" stroke="rgb(var(--c-brand))" strokeWidth="0.5" strokeDasharray="1,12" />
        </svg>
      </div>

      {/* ─── 콘텐츠 (실제 padding은 여기서) ─── */}
      <div className="relative px-6 py-4 space-y-6">
      {/* 헤더 */}
      <header className="flex items-end justify-between">
        <div>
          <p className="text-xs text-muted uppercase tracking-widest mb-1">
            {today.toLocaleDateString("ko-KR", {
              year: "numeric", month: "long", day: "numeric", weekday: "long",
            })}
          </p>
          <h1 className="font-display font-bold text-3xl tracking-tight">
            {greeting} 좋은 시간입니다, {user?.name}님
          </h1>
          <p className="text-muted mt-1">
            오늘의 IT 운영 현황을 살펴보겠습니다.
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs text-muted">
          <Activity size={14} className="text-success" />
          시스템 정상
        </div>
      </header>

      {/* 핵심 지표 4개 */}
      <div className="grid grid-cols-4 gap-4">
        <KpiCard
          label="전체 자산"
          value={totalAssets}
          unit="대"
          accent="text"
          link="/ops/assets"
          subtitle={`운영중 ${Object.values(assetSum).reduce((a, b) => a + (b.operating || 0), 0)}대`}
        />
        <KpiCard
          label="EOS 즉시조치"
          value={redCount}
          unit="대"
          accent="danger"
          link="/ops/eos"
          subtitle="30일 이내 또는 경과"
          urgent={redCount > 0}
        />
        <KpiCard
          label="EOS 예산준비"
          value={orangeCount + yellowCount}
          unit="대"
          accent="warn"
          link="/ops/eos"
          subtitle={`6개월 ${orangeCount} · 1년 ${yellowCount}`}
        />
        <KpiCard
          label="회선 정보"
          value={totalCircuits}
          unit="건"
          accent="info"
          link="/ops/circuits"
          subtitle="전용·DMZ·지점"
        />
      </div>

      {/* 두 단 — 좌: 자산종류별, 우: EOS 임박 TOP */}
      <div className="grid grid-cols-3 gap-4">
        {/* 좌 2/3: 자산 종류별 */}
        <section className="col-span-2 card p-6">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="font-display font-semibold text-lg">자산 종류별 현황</h2>
              <p className="text-xs text-muted">
                IT시스템기획팀 관리 자산 카테고리
              </p>
            </div>
            <Link to="/ops/assets" className="text-xs text-brand hover:underline flex items-center gap-1">
              전체 보기 <ArrowRight size={12} />
            </Link>
          </div>
          <div className="grid grid-cols-3 gap-3">
            {Object.entries(assetSum).map(([kind, info]) => {
              const Icon = kindIcons[kind] || Box;
              const opRate = info.total > 0 ? (info.operating / info.total) * 100 : 0;
              return (
                <Link
                  key={kind}
                  to={`/ops/assets?kind=${kind}`}
                  className="border border-border rounded-lg p-4 hover:bg-surface2 hover:border-brand/30 transition-all group"
                >
                  <div className="flex items-center justify-between mb-2">
                    <Icon size={18} className="text-muted group-hover:text-brand" />
                    <span className="text-[10px] text-muted">
                      {opRate.toFixed(0)}% 운영중
                    </span>
                  </div>
                  <div className="font-display font-bold text-2xl tabular-nums">
                    {info.total}
                  </div>
                  <div className="text-xs text-muted mt-0.5">{info.label}</div>
                  <div className="mt-2 h-1 bg-surface2 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-success"
                      style={{ width: `${opRate}%` }}
                    />
                  </div>
                </Link>
              );
            })}
          </div>
        </section>

        {/* 우 1/3: EOS 임박 TOP */}
        <section className="card p-6">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2">
              <AlertTriangle size={16} className="text-danger" />
              <h2 className="font-display font-semibold text-lg">EOS 즉시조치</h2>
            </div>
            <Link to="/ops/eos" className="text-xs text-brand hover:underline">
              전체 →
            </Link>
          </div>

          {eos && eos.red.length === 0 ? (
            <div className="text-center py-10 text-muted text-sm">
              ✓ 즉시조치 대상이 없습니다
            </div>
          ) : (
            <div className="space-y-2 max-h-[420px] overflow-y-auto">
              {eos?.red.slice(0, 8).map((item) => (
                <div
                  key={`${item.kind}-${item.관리번호}`}
                  className="border border-danger/20 bg-danger/5 rounded-md p-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="text-xs text-muted">{item.kind_label}</div>
                      <div className="font-medium text-sm truncate">
                        {item.이름 || item.관리번호}
                      </div>
                      <div className="text-xs font-mono text-muted truncate">
                        {item.관리번호}
                      </div>
                    </div>
                    <span className="badge badge-red flex-shrink-0">
                      {item.days_remaining < 0
                        ? `${Math.abs(item.days_remaining)}일 경과`
                        : `D-${item.days_remaining}`}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* 모듈 진입 카드 */}
      <div className="grid grid-cols-3 gap-4">
        <ModuleCard
          to="/security"
          icon={ShieldCheck}
          title="정보보호"
          subtitle="PC 보안 스캔 · 서버 점검 · 취약점"
          status="W5에서 SecurityScanKit 흡수 예정"
          ready={false}
        />
        <ModuleCard
          to="/ops/assets"
          icon={Server}
          title="IT시스템기획"
          subtitle="자산관리 · 회선 · DB정보 · EOS"
          status="✓ 1단계 운영중"
          ready={true}
        />
        <ModuleCard
          to="/dev"
          icon={Cpu}
          title="IT개발"
          subtitle="로그분석 · 배포자동화 · 코드품질"
          status="2단계 개발 예정"
          ready={false}
        />
      </div>
      </div>
    </div>
  );
}

// ============================================================
// 서브 컴포넌트
// ============================================================
function KpiCard({
  label, value, unit, accent, subtitle, link, urgent,
}: {
  label: string;
  value: number;
  unit: string;
  accent: "text" | "danger" | "warn" | "info";
  subtitle?: string;
  link?: string;
  urgent?: boolean;
}) {
  const colorClass = {
    text: "text-text",
    danger: "text-danger",
    warn: "text-warn",
    info: "text-info",
  }[accent];

  const Inner = (
    <div className={`card p-5 ${urgent ? "ring-2 ring-danger/30" : ""}`}>
      <div className="text-xs text-muted uppercase tracking-wider font-medium">
        {label}
      </div>
      <div className="flex items-baseline gap-1 mt-2">
        <span className={`font-display font-bold text-3xl tabular-nums ${colorClass}`}>
          {value.toLocaleString()}
        </span>
        <span className="text-sm text-muted">{unit}</span>
      </div>
      {subtitle && (
        <div className="text-xs text-muted mt-1">{subtitle}</div>
      )}
    </div>
  );

  return link ? (
    <Link to={link} className="block hover:-translate-y-0.5 transition-transform">
      {Inner}
    </Link>
  ) : Inner;
}

function ModuleCard({
  to, icon: Icon, title, subtitle, status, ready,
}: {
  to: string;
  icon: any;
  title: string;
  subtitle: string;
  status: string;
  ready: boolean;
}) {
  return (
    <Link
      to={to}
      className="card p-5 hover:border-brand/40 hover:shadow-cardHover transition-all group"
    >
      <div className="flex items-start justify-between mb-3">
        <div className={`w-10 h-10 rounded-lg flex items-center justify-center ${
          ready ? "bg-brand/10 text-brand" : "bg-surface2 text-muted"
        }`}>
          <Icon size={20} />
        </div>
        {ready && (
          <span className="badge badge-green text-[10px]">운영중</span>
        )}
      </div>
      <div className="font-display font-semibold text-base group-hover:text-brand transition-colors">
        {title}
      </div>
      <div className="text-xs text-muted mt-1">{subtitle}</div>
      <div className="text-[11px] text-muted mt-3 pt-3 border-t border-border">
        {status}
      </div>
    </Link>
  );
}
