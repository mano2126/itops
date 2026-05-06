import { useEffect, useState } from "react";
import api from "../../api/client";
import { downloadExcel } from "../../api/download";
import { AlertTriangle, AlertCircle, Clock, RefreshCw, Calendar, Download } from "lucide-react";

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
interface EosData {
  red: EosItem[];
  orange: EosItem[];
  yellow: EosItem[];
  unknown_count: number;
}

export default function EOSAlert() {
  const [data, setData] = useState<EosData | null>(null);
  const [loading, setLoading] = useState(false);

  function load() {
    setLoading(true);
    api.get("/assets/eos")
      .then((r) => setData(r.data))
      .finally(() => setLoading(false));
  }

  useEffect(() => { load(); }, []);

  const red = data?.red || [];
  const orange = data?.orange || [];
  const yellow = data?.yellow || [];

  return (
    <div className="space-y-6">
      {/* 헤더 */}
      <div className="flex items-end justify-between">
        <div>
          <p className="text-xs text-muted uppercase tracking-widest mb-1">
            IT시스템기획 · EOS 모니터링
          </p>
          <h1 className="font-display font-bold text-2xl">EOS 임박 자산 알람</h1>
          <p className="text-muted text-sm mt-1">
            제조사 지원종료(End of Support) 기한이 다가오는 자산 현황
          </p>
        </div>
        <div className="flex items-center gap-1">
          <button
            onClick={() => downloadExcel(
              "/assets/eos/export",
              {},
              "EOS임박자산.xlsx"
            ).catch((e) => alert(`다운로드 실패: ${e.message}`))}
            className="btn-ghost"
            title="EOS 임박 자산 전체를 엑셀로 다운로드"
          >
            <Download size={12} />엑셀 다운로드
          </button>
          <button onClick={load} className="btn-ghost" disabled={loading}>
            <RefreshCw size={12} className={loading ? "animate-spin" : ""} />새로고침
          </button>
        </div>
      </div>

      {/* 요약 KPI */}
      <div className="grid grid-cols-4 gap-4">
        <KpiBox
          color="red"
          icon={AlertTriangle}
          label="즉시조치"
          desc="EOS 경과 또는 30일 이내"
          count={red.length}
        />
        <KpiBox
          color="orange"
          icon={AlertCircle}
          label="예산준비"
          desc="6개월 이내"
          count={orange.length}
        />
        <KpiBox
          color="yellow"
          icon={Clock}
          label="계획수립"
          desc="1년 이내"
          count={yellow.length}
        />
        <div className="card p-5">
          <Calendar size={18} className="text-muted mb-2" />
          <div className="text-xs text-muted uppercase tracking-wider mb-1">
            EOS 미정
          </div>
          <div className="font-display font-bold text-3xl tabular-nums">
            {data?.unknown_count ?? 0}
          </div>
          <div className="text-xs text-muted mt-1">정보 보완 필요</div>
        </div>
      </div>

      {/* 빨강: 즉시조치 — 가장 눈에 띄게 */}
      <Section
        title="🔴 즉시조치 필요"
        subtitle="EOS가 경과했거나 30일 이내 도래합니다. 예산/장비교체/계약갱신 즉시 검토."
        items={red}
        accentClass="border-danger/40 bg-danger/5"
        badgeClass="badge-red"
      />

      {/* 주황: 예산준비 */}
      <Section
        title="🟠 예산 준비 필요"
        subtitle="6개월 이내 EOS 도래. 차년도 예산 편성 검토 권장."
        items={orange}
        accentClass="border-warn/30 bg-warn/5"
        badgeClass="badge-orange"
      />

      {/* 노랑: 계획수립 */}
      <Section
        title="🟡 계획 수립"
        subtitle="1년 이내 EOS 도래. 교체/연장 계획 수립 시점."
        items={yellow}
        accentClass="border-yellow-500/30"
        badgeClass="badge-yellow"
      />

      {red.length === 0 && orange.length === 0 && yellow.length === 0 && !loading && (
        <div className="card p-12 text-center">
          <div className="text-success text-4xl mb-2">✓</div>
          <div className="font-display font-semibold text-lg">
            EOS 임박 자산이 없습니다
          </div>
          <div className="text-muted text-sm mt-1">
            모든 자산이 정상 범위 내에 있습니다.
          </div>
        </div>
      )}
    </div>
  );
}

// ============================================================
function KpiBox({
  color, icon: Icon, label, desc, count,
}: {
  color: "red" | "orange" | "yellow";
  icon: any;
  label: string;
  desc: string;
  count: number;
}) {
  const colorClass = {
    red: "text-danger",
    orange: "text-warn",
    yellow: "text-yellow-600",
  }[color];

  return (
    <div className={`card p-5 ${count > 0 ? `ring-1` : ""}`} style={{
      ...(count > 0 ? {} : {})
    }}>
      <Icon size={18} className={`${colorClass} mb-2`} />
      <div className="text-xs text-muted uppercase tracking-wider mb-1">{label}</div>
      <div className={`font-display font-bold text-3xl tabular-nums ${colorClass}`}>
        {count.toLocaleString()}
      </div>
      <div className="text-xs text-muted mt-1">{desc}</div>
    </div>
  );
}

function Section({
  title, subtitle, items, accentClass, badgeClass,
}: {
  title: string;
  subtitle: string;
  items: EosItem[];
  accentClass: string;
  badgeClass: string;
}) {
  if (items.length === 0) return null;

  return (
    <section>
      <div className="flex items-baseline justify-between mb-3">
        <div>
          <h2 className="font-display font-semibold text-lg">{title}</h2>
          <p className="text-xs text-muted">{subtitle}</p>
        </div>
        <span className="text-xs text-muted">총 {items.length}건</span>
      </div>

      <div className="card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-surface2 border-b border-border">
              <tr>
                <th className="px-3 py-2.5 text-left text-xs font-semibold text-muted uppercase tracking-wider w-32">
                  잔여
                </th>
                <th className="px-3 py-2.5 text-left text-xs font-semibold text-muted uppercase tracking-wider w-24">
                  종류
                </th>
                <th className="px-3 py-2.5 text-left text-xs font-semibold text-muted uppercase tracking-wider w-32">
                  관리번호
                </th>
                <th className="px-3 py-2.5 text-left text-xs font-semibold text-muted uppercase tracking-wider">
                  자산명
                </th>
                <th className="px-3 py-2.5 text-left text-xs font-semibold text-muted uppercase tracking-wider">
                  용도
                </th>
                <th className="px-3 py-2.5 text-left text-xs font-semibold text-muted uppercase tracking-wider w-32">
                  EOS
                </th>
              </tr>
            </thead>
            <tbody>
              {items.map((it) => (
                <tr key={`${it.kind}-${it.관리번호}`} className="table-row">
                  <td className="px-3 py-2">
                    <span className={`badge ${badgeClass} font-mono`}>
                      {it.days_remaining < 0
                        ? `${Math.abs(it.days_remaining)}일 경과`
                        : `D-${it.days_remaining}`}
                    </span>
                  </td>
                  <td className="px-3 py-2 text-muted">{it.kind_label}</td>
                  <td className="px-3 py-2 font-mono text-xs">{it.관리번호}</td>
                  <td className="px-3 py-2 font-medium">{it.이름 || "-"}</td>
                  <td className="px-3 py-2 text-muted">{it.용도 || "-"}</td>
                  <td className="px-3 py-2 text-xs">{it.EOS || it.eos_date || "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
