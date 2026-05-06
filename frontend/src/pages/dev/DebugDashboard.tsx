/**
 * 디버그 도구 대시보드
 * - KPI 4개 (파일/에러/할당/미해결)
 * - 차트 4개 (카테고리/ORA/개발자/테이블)
 * - 최근 업로드 파일 목록
 */
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Bug, Upload, Users, AlertCircle, RefreshCw, FileWarning, Database } from "lucide-react";
import api from "../../api/client";

interface Stats {
  total_files: number;
  total_errors: number;
  total_assignments: number;
  open_assignments: number;
  by_category: { name: string; count: number }[];
  by_ora: { code: string; count: number }[];
  by_developer: { developer_id: string; assignment_count: number; error_count: number }[];
  by_table: { table_name: string; count: number; owner: string; logical_name: string }[];
}

export default function DebugDashboard() {
  const navigate = useNavigate();
  const [stats, setStats] = useState<Stats | null>(null);
  const [recent, setRecent] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  async function load() {
    setLoading(true);
    try {
      const [s, r] = await Promise.all([
        api.get("/debug-logs/dashboard/stats"),
        api.get("/debug-logs", { params: { page: 1, page_size: 10 } }),
      ]);
      setStats(s.data);
      setRecent(r.data.items || []);
    } catch {
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => { load(); }, []);

  const s = stats || { total_files: 0, total_errors: 0, total_assignments: 0, open_assignments: 0,
    by_category: [], by_ora: [], by_developer: [], by_table: [] };

  return (
    <div className="space-y-3">
      <div className="flex items-baseline justify-between">
        <div className="flex items-baseline gap-2">
          <h1 className="font-display font-bold text-base">디버그 도구</h1>
          <span className="text-xs text-muted">/ 로그 분석 + 자동 할당</span>
        </div>
        <div className="flex gap-1">
          <button onClick={() => navigate("/dev/debug/upload")} className="btn-primary">
            <Upload size={11} /> 로그 업로드
          </button>
          <button onClick={load} disabled={loading} className="btn-ghost">
            <RefreshCw size={11} className={loading ? "animate-spin" : ""} />
          </button>
        </div>
      </div>

      {/* KPI 4개 */}
      <div className="grid grid-cols-4 gap-2">
        <Kpi label="업로드 파일" value={s.total_files} accent="rgb(13 148 136)"
          onClick={() => navigate("/dev/debug/files")} />
        <Kpi label="총 에러" value={s.total_errors} accent="rgb(220 38 38)" />
        <Kpi label="자동 할당" value={s.total_assignments} accent="rgb(124 58 237)"
          onClick={() => navigate("/dev/debug/timeline")} />
        <Kpi label="미해결" value={s.open_assignments} accent="rgb(217 119 6)"
          sub={`/${s.total_assignments}`}
          onClick={() => navigate("/dev/debug/timeline?status=open")} />
      </div>

      {/* 차트 4개 */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-2">
        <div className="card p-3">
          <SectionTitle icon={AlertCircle} text="에러 카테고리" />
          <BarRows data={s.by_category.map(x => ({ name: x.name, count: x.count }))}
            color="rgb(220 38 38)" />
        </div>
        <div className="card p-3">
          <SectionTitle icon={FileWarning} text="ORA 코드 TOP 10" />
          <BarRows data={s.by_ora.map(x => ({ name: x.code, count: x.count }))}
            color="rgb(217 119 6)" />
        </div>
        <div className="card p-3">
          <SectionTitle icon={Users} text="개발자 할당 부하" />
          <BarRows
            data={s.by_developer.map(d => ({
              name: d.developer_id,
              count: d.error_count,
              extra: `${d.assignment_count}건`
            }))}
            color="rgb(124 58 237)"
            onClick={(name) => navigate(`/dev/debug/timeline?developer=${encodeURIComponent(name)}`)}
          />
        </div>
        <div className="card p-3">
          <SectionTitle icon={Database} text="영향 테이블 TOP 10" />
          <BarRows
            data={s.by_table.map(t => ({
              name: t.table_name,
              count: t.count,
              extra: t.logical_name ? `${t.logical_name} (${t.owner || "-"})` : t.owner || "메타없음"
            }))}
            color="rgb(13 148 136)"
            labelTrunc={26}
          />
        </div>
      </div>

      {/* 최근 업로드 */}
      <div className="card p-3">
        <SectionTitle icon={Bug} text={`최근 업로드 (${recent.length})`} />
        {recent.length === 0 ? (
          <div className="text-center py-4 text-muted text-xs">
            업로드된 로그가 없습니다.
            <button onClick={() => navigate("/dev/debug/upload")} className="btn-link ml-2">
              지금 업로드
            </button>
          </div>
        ) : (
          <table className="w-full text-[11px]">
            <thead className="text-[10px] uppercase tracking-wider text-muted">
              <tr className="border-b border-border">
                <th className="text-left py-1.5">파일명</th>
                <th className="text-left py-1.5 w-24">거래일자</th>
                <th className="text-left py-1.5 w-24">서비스</th>
                <th className="text-right py-1.5 w-16">테이블</th>
                <th className="text-right py-1.5 w-16">에러</th>
                <th className="text-right py-1.5 w-32">업로드</th>
              </tr>
            </thead>
            <tbody>
              {recent.map(r => (
                <tr key={r.id} onClick={() => navigate(`/dev/debug/files/${r.id}`)}
                  className="cursor-pointer hover:bg-surface2/60 border-b border-border/40">
                  <td className="py-1 truncate" title={r.filename}>{r.filename}</td>
                  <td className="py-1 mono text-[10px]">{r.trade_date || "-"}</td>
                  <td className="py-1 mono text-[10px]">{r.primary_service || "-"}</td>
                  <td className="py-1 text-right tabular-nums">{r.unique_tables}</td>
                  <td className="py-1 text-right tabular-nums">
                    {r.error_count > 0
                      ? <span className="text-danger font-bold">{r.error_count}</span>
                      : <span className="text-muted">0</span>
                    }
                  </td>
                  <td className="py-1 text-right text-[10px] text-muted">
                    {r.uploaded_at?.slice(5, 16).replace("T", " ")}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

function Kpi({ label, value, sub, accent, onClick }: any) {
  return (
    <div onClick={onClick} className={`card relative overflow-hidden ${onClick ? "cursor-pointer hover:shadow-md" : ""}`}
      style={{ padding: "10px 12px" }}>
      <div className="absolute left-0 top-0 bottom-0" style={{ width: 3, background: accent }} aria-hidden />
      <div className="text-[10px] font-semibold uppercase tracking-wider text-muted">{label}</div>
      <div className="flex items-baseline gap-1.5 mt-1">
        <span className="text-xl font-bold tabular-nums leading-none" style={{ color: accent }}>
          {(value || 0).toLocaleString()}
        </span>
        {sub && <span className="text-[10px] text-muted">{sub}</span>}
      </div>
    </div>
  );
}

function SectionTitle({ icon: Icon, text }: any) {
  return (
    <div className="flex items-center gap-2 mb-3">
      <Icon size={12} className="text-muted" />
      <span className="text-xs font-bold uppercase tracking-wider">{text}</span>
    </div>
  );
}

function BarRows({ data, color, onClick, labelTrunc = 16 }: {
  data: { name: string; count: number; extra?: string }[];
  color: string; onClick?: (name: string) => void; labelTrunc?: number;
}) {
  if (!data || data.length === 0) return <div className="text-center py-4 text-[11px] text-muted">데이터 없음</div>;
  const max = Math.max(...data.map(d => d.count), 1);
  return (
    <div className="space-y-1.5">
      {data.map(d => {
        const pct = (d.count / max) * 100;
        return (
          <div key={d.name}
            onClick={() => onClick?.(d.name)}
            className={`flex items-center gap-2 text-[11px] py-1 px-1 -mx-1 rounded ${onClick ? "cursor-pointer hover:bg-surface2/60" : ""}`}>
            <div style={{ width: labelTrunc * 7 }} className="flex flex-col">
              <span className="text-text truncate" title={d.name}>{d.name}</span>
              {d.extra && <span className="text-[9px] text-muted truncate" title={d.extra}>{d.extra}</span>}
            </div>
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
