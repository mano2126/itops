/**
 * 데이터 모델 메타 대시보드
 * - 시스템/주제영역/담당자별 통계
 * - 보안 속성 (암호화/PII/분리보관/파기)
 * - 모든 카드 클릭 시 카탈로그 페이지로 필터 적용 이동
 */
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Database, RefreshCw, Lock, User as UserIcon, FolderTree, AlertCircle } from "lucide-react";
import api from "../../api/client";

interface Stats {
  total: number;
  by_system: { name: string; count: number }[];
  security: { encrypted: number; pii: number; isolated: number; purgeable: number };
  top_managers: { name: string; count: number }[];
  top_subjects: { name: string; count: number }[];
}

export default function DataModelDashboard() {
  const navigate = useNavigate();
  const [stats, setStats] = useState<Stats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  async function load() {
    setLoading(true);
    setError(false);
    try {
      const { data } = await api.get("/data-models/stats");
      setStats(data);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => { load(); }, []);

  function go(params: Record<string, string>, label: string) {
    if (!window.confirm(`${label}\n\n관련 테이블 목록으로 이동하시겠습니까?`)) return;
    const q = new URLSearchParams(params);
    navigate(`/dev/data-models/list?${q.toString()}`);
  }

  const total = stats?.total || 0;
  const sec = stats?.security || { encrypted: 0, pii: 0, isolated: 0, purgeable: 0 };

  return (
    <div className="space-y-3">
      <div className="flex items-baseline justify-between">
        <div className="flex items-baseline gap-2">
          <h1 className="font-display font-bold text-base">데이터 모델 대시보드</h1>
          <span className="text-xs text-muted">/ 회사 테이블 카탈로그</span>
        </div>
        <button onClick={load} disabled={loading} className="btn-ghost">
          <RefreshCw size={11} className={loading ? "animate-spin" : ""} />
          새로고침
        </button>
      </div>

      {error && (
        <div className="card p-3 text-xs text-danger">통계 조회 실패. 데이터가 없으면 먼저 엑셀을 업로드해주세요.</div>
      )}

      {/* KPI 한 줄 (4개) */}
      <div className="grid grid-cols-4 gap-2">
        <Kpi label="전체 테이블" value={total} accent="rgb(13 148 136)"
          onClick={() => go({}, `전체 테이블 (${total.toLocaleString()}건)`)} />
        <Kpi label="암호화" value={sec.encrypted} sub={pct(sec.encrypted, total)} accent="rgb(37 99 235)"
          onClick={() => go({ 암호화여부: "예" }, `암호화 테이블 (${sec.encrypted}건)`)} />
        <Kpi label="개인정보" value={sec.pii} sub={pct(sec.pii, total)} accent="rgb(220 38 38)"
          onClick={() => go({ 개인정보여부: "예" }, `개인정보 테이블 (${sec.pii}건)`)} />
        <Kpi label="파기대상" value={sec.purgeable} sub={pct(sec.purgeable, total)} accent="rgb(217 119 6)"
          onClick={() => go({ 파기대상여부: "예" }, `파기대상 테이블 (${sec.purgeable}건)`)} />
      </div>

      {/* 차트 2x2 */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-2">
        {/* 시스템별 분포 */}
        <div className="card p-3">
          <SectionTitle icon={Database} text="시스템별 테이블 분포" />
          <BarRows
            data={stats?.by_system || []}
            color="rgb(13 148 136)"
            onClick={(name) => go({ 시스템ID: name }, `${name} 시스템 (${(stats?.by_system.find(s=>s.name===name)?.count||0)}건)`)}
          />
        </div>

        {/* 보안 속성 */}
        <div className="card p-3">
          <SectionTitle icon={Lock} text="보안 속성" />
          <SecurityBars sec={sec} total={total} go={go} />
        </div>

        {/* 담당자 TOP 10 */}
        <div className="card p-3">
          <SectionTitle icon={UserIcon} text="담당자 TOP 10" />
          <BarRows
            data={stats?.top_managers || []}
            color="rgb(124 58 237)"
            onClick={(name) => go({ 담당자: name }, `${name} 담당 테이블`)}
            labelTrunc={20}
          />
        </div>

        {/* 주제영역 TOP 10 */}
        <div className="card p-3">
          <SectionTitle icon={FolderTree} text="주제영역 TOP 10" />
          <BarRows
            data={stats?.top_subjects || []}
            color="rgb(217 119 6)"
            onClick={(name) => go({ 주제영역: name }, `주제영역 ${name}`)}
            labelTrunc={36}
          />
        </div>
      </div>

      {!stats && !loading && (
        <div className="card p-6 text-center">
          <AlertCircle className="mx-auto text-muted" size={32} />
          <div className="text-sm text-muted mt-2">아직 데이터 모델이 등록되지 않았습니다.</div>
          <button onClick={() => navigate("/dev/data-models/import")} className="btn-primary mt-3">
            엑셀 업로드하러 가기
          </button>
        </div>
      )}
    </div>
  );
}

function pct(n: number, total: number): string {
  if (!total) return "0%";
  return `${((n / total) * 100).toFixed(1)}%`;
}

function Kpi({ label, value, sub, accent, onClick }: {
  label: string; value: number; sub?: string; accent: string; onClick?: () => void;
}) {
  return (
    <div
      onClick={onClick}
      className={`card relative overflow-hidden transition-all ${onClick ? "cursor-pointer hover:shadow-md hover:-translate-y-px" : ""}`}
      style={{ padding: "10px 12px" }}
    >
      <div className="absolute left-0 top-0 bottom-0" style={{ width: 3, background: accent }} aria-hidden />
      <div className="text-[10px] font-semibold uppercase tracking-wider text-muted">{label}</div>
      <div className="flex items-baseline gap-1.5 mt-1">
        <span className="text-xl font-bold tabular-nums leading-none" style={{ color: accent }}>
          {value.toLocaleString()}
        </span>
        {sub && <span className="text-[10px] text-muted">{sub}</span>}
      </div>
    </div>
  );
}

function SectionTitle({ icon: Icon, text }: { icon: any; text: string }) {
  return (
    <div className="flex items-center gap-2 mb-3">
      <Icon size={12} className="text-muted" />
      <span className="text-xs font-bold uppercase tracking-wider">{text}</span>
    </div>
  );
}

function BarRows({ data, color, onClick, labelTrunc = 16 }: {
  data: { name: string; count: number }[]; color: string; onClick?: (name: string) => void; labelTrunc?: number;
}) {
  if (data.length === 0) return <div className="text-center py-6 text-[11px] text-muted">데이터 없음</div>;
  const max = Math.max(...data.map(d => d.count), 1);

  return (
    <div className="space-y-1.5">
      {data.map(d => {
        const pct = (d.count / max) * 100;
        return (
          <div
            key={d.name}
            onClick={() => onClick?.(d.name)}
            className={`flex items-center gap-2 text-[11px] py-1 px-1 -mx-1 rounded ${onClick ? "cursor-pointer hover:bg-surface2/60" : ""}`}
          >
            <span className="text-muted truncate" style={{ width: labelTrunc * 7 }} title={d.name}>{d.name}</span>
            <div className="flex-1 relative h-3 bg-surface2 rounded-sm overflow-hidden">
              <div className="absolute left-0 top-0 bottom-0 transition-all duration-700"
                style={{ width: `${pct}%`, background: color }} />
            </div>
            <span className="w-12 text-right tabular-nums font-semibold">{d.count.toLocaleString()}</span>
          </div>
        );
      })}
    </div>
  );
}

function SecurityBars({ sec, total, go }: { sec: any; total: number; go: (p: any, l: string) => void }) {
  const items = [
    { key: "encrypted",  label: "암호화",     value: sec.encrypted, color: "rgb(37 99 235)",   filter: { 암호화여부: "예" } },
    { key: "pii",        label: "개인정보",   value: sec.pii,       color: "rgb(220 38 38)",   filter: { 개인정보여부: "예" } },
    { key: "isolated",   label: "분리보관",   value: sec.isolated,  color: "rgb(124 58 237)",  filter: { 분리보관대상여부: "예" } },
    { key: "purgeable",  label: "파기대상",   value: sec.purgeable, color: "rgb(217 119 6)",   filter: { 파기대상여부: "예" } },
  ];
  return (
    <div className="space-y-2">
      {items.map(it => {
        const pct = total > 0 ? (it.value / total) * 100 : 0;
        return (
          <div
            key={it.key}
            onClick={() => go(it.filter, `${it.label} 테이블 (${it.value}건)`)}
            className="flex items-center gap-2 text-[11px] py-1 px-1 -mx-1 rounded cursor-pointer hover:bg-surface2/60"
          >
            <span className="w-16 font-semibold" style={{ color: it.color }}>{it.label}</span>
            <div className="flex-1 relative h-4 bg-surface2 rounded-sm overflow-hidden">
              <div className="absolute left-0 top-0 bottom-0 transition-all duration-700"
                style={{ width: `${pct}%`, background: it.color }} />
            </div>
            <span className="w-12 text-right tabular-nums font-semibold">{it.value.toLocaleString()}</span>
            <span className="w-12 text-right tabular-nums text-muted text-[10px]">{pct.toFixed(1)}%</span>
          </div>
        );
      })}
    </div>
  );
}
