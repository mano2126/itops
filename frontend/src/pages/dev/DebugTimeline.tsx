/**
 * 개발자×일자 디버그 처리 타임라인.
 */
import { useEffect, useState } from "react";
import { useSearchParams, useNavigate } from "react-router-dom";
import { Users, RefreshCw } from "lucide-react";
import api from "../../api/client";

export default function DebugTimeline() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const [data, setData] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [filterDev, setFilterDev] = useState(params.get("developer") || "");
  const [filterStatus, setFilterStatus] = useState(params.get("status") || "");

  async function load() {
    setLoading(true);
    try {
      const p: any = { days: 365 };
      if (filterDev) p.developer_id = filterDev;
      if (filterStatus === "open") {
        // open은 ASSIGNED + IN_PROGRESS - API는 단일 상태만 받으므로 두 번 호출
        const [a, b] = await Promise.all([
          api.get("/debug-logs/timeline/by-developer", { params: { ...p, status: "ASSIGNED" } }),
          api.get("/debug-logs/timeline/by-developer", { params: { ...p, status: "IN_PROGRESS" } }),
        ]);
        // 병합
        const merged: any = {};
        [...a.data, ...b.data].forEach((d: any) => {
          if (!merged[d.developer_id]) merged[d.developer_id] = { ...d };
          else {
            merged[d.developer_id].items.push(...d.items);
            merged[d.developer_id].stats.total += d.stats.total;
            merged[d.developer_id].stats.open += d.stats.open;
            merged[d.developer_id].stats.error_count += d.stats.error_count;
          }
        });
        setData(Object.values(merged));
      } else if (filterStatus) {
        p.status = filterStatus.toUpperCase();
        const { data: r } = await api.get("/debug-logs/timeline/by-developer", { params: p });
        setData(r);
      } else {
        const { data: r } = await api.get("/debug-logs/timeline/by-developer", { params: p });
        setData(r);
      }
    } finally { setLoading(false); }
  }
  useEffect(() => { load(); }, [filterDev, filterStatus]);

  // URL 동기화
  useEffect(() => {
    const next: Record<string, string> = {};
    if (filterDev) next.developer = filterDev;
    if (filterStatus) next.status = filterStatus;
    setParams(next, { replace: true });
  }, [filterDev, filterStatus]);

  return (
    <div className="space-y-3">
      <div className="flex items-baseline justify-between">
        <h1 className="font-display font-bold text-base">개발자별 타임라인</h1>
        <button onClick={load} disabled={loading} className="btn-ghost">
          <RefreshCw size={11} className={loading ? "animate-spin" : ""} />
        </button>
      </div>

      <div className="card p-3 flex items-center gap-2 flex-wrap">
        <input value={filterDev} onChange={e => setFilterDev(e.target.value)}
          placeholder="개발자 ID/이름 필터..."
          className="input text-[11px]" style={{ width: 200 }} />
        <button onClick={() => setFilterStatus(filterStatus === "open" ? "" : "open")}
          className="btn-ghost text-[10px]"
          style={{ background: filterStatus === "open" ? "rgb(217 119 6 / 0.1)" : undefined,
                   color: filterStatus === "open" ? "rgb(217 119 6)" : undefined }}>
          미해결만
        </button>
        <button onClick={() => setFilterStatus(filterStatus === "RESOLVED" ? "" : "RESOLVED")}
          className="btn-ghost text-[10px]"
          style={{ background: filterStatus === "RESOLVED" ? "rgb(13 148 136 / 0.1)" : undefined,
                   color: filterStatus === "RESOLVED" ? "rgb(13 148 136)" : undefined }}>
          해결완료만
        </button>
        {(filterDev || filterStatus) && (
          <button onClick={() => { setFilterDev(""); setFilterStatus(""); }} className="btn-ghost text-[10px]">
            필터 해제
          </button>
        )}
        <span className="text-[10px] text-muted ml-auto">{data.length}명 개발자</span>
      </div>

      {data.length === 0 && !loading && (
        <div className="card p-6 text-center text-muted text-xs">
          할당된 디버그가 없습니다.
        </div>
      )}

      {data.map(dev => (
        <div key={dev.developer_id} className="card p-3">
          <div className="flex items-center gap-2 mb-3 pb-2 border-b border-border">
            <Users size={14} className="text-brand" />
            <span className="font-bold mono text-sm">{dev.developer_id}</span>
            <div className="ml-auto flex items-center gap-3 text-[11px]">
              <span>총 <span className="font-bold tabular-nums">{dev.stats.total}</span>건</span>
              {dev.stats.open > 0 && (
                <span className="text-warning">미해결 <span className="font-bold tabular-nums">{dev.stats.open}</span></span>
              )}
              {dev.stats.resolved > 0 && (
                <span className="text-success">해결 <span className="font-bold tabular-nums">{dev.stats.resolved}</span></span>
              )}
              <span className="text-danger">에러 <span className="font-bold tabular-nums">{dev.stats.error_count}</span></span>
            </div>
          </div>

          <div className="space-y-1">
            {dev.items.map((it: any) => (
              <div key={it.assignment_id}
                onClick={() => navigate(`/dev/debug/files/${it.file_id}`)}
                className="flex items-center gap-2 text-[11px] py-1.5 px-2 rounded cursor-pointer hover:bg-surface2/60 border border-border/40">
                <span className="mono text-[10px] text-muted w-20">{it.trade_date || "-"}</span>
                <span className="mono text-[10px] font-semibold w-20">{it.service_id || "-"}</span>
                <span className="text-[10px] text-muted truncate flex-1" title={it.affected_tables}>
                  {it.subject_area ? <span className="mr-2">{it.subject_area.split(">").slice(-1)[0]}</span> : null}
                  <span className="mono">{it.affected_tables?.slice(0, 60)}{it.affected_tables?.length > 60 && "..."}</span>
                </span>
                {it.error_count > 0 && (
                  <span className="text-danger font-bold tabular-nums w-12 text-right">{it.error_count}건</span>
                )}
                <StatusBadge status={it.status} />
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function StatusBadge({ status }: { status: string }) {
  const map: any = {
    ASSIGNED:    { color: "rgb(217 119 6)", label: "할당" },
    IN_PROGRESS: { color: "rgb(37 99 235)", label: "처리중" },
    RESOLVED:    { color: "rgb(13 148 136)", label: "해결" },
    DEFERRED:    { color: "rgb(100 116 139)", label: "보류" },
  };
  const m = map[status] || map.ASSIGNED;
  return <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-sm w-12 text-center"
    style={{ background: m.color, color: "white" }}>{m.label}</span>;
}
