import { useEffect, useState } from "react";
import api from "../../api/client";
import { RefreshCw, Filter } from "lucide-react";

const ACTION_BADGES: Record<string, string> = {
  LOGIN: "badge-green",
  LOGOUT: "badge-gray",
  LOGIN_FAILED: "badge-red",
  CREATE: "badge-green",
  UPDATE: "badge-yellow",
  DELETE: "badge-red",
  IMPORT: "badge-orange",
  EXPORT: "badge-orange",
  VIEW: "badge-gray",
};

interface AuditItem {
  id: number;
  user_id?: string;
  action: string;
  target_type?: string;
  target_id?: string;
  detail?: string;
  ip_address?: string;
  success: boolean;
  created_at: string;
}

export default function AuditLog() {
  const [items, setItems] = useState<AuditItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [filter, setFilter] = useState({ user_id: "", action: "", days: 7 });
  const [loading, setLoading] = useState(false);
  const pageSize = 100;

  function load() {
    setLoading(true);
    api.get("/audit", {
      params: {
        page, page_size: pageSize, days: filter.days,
        user_id: filter.user_id || undefined,
        action: filter.action || undefined,
      },
    })
      .then((r) => { setItems(r.data.items); setTotal(r.data.total); })
      .finally(() => setLoading(false));
  }

  useEffect(() => { load(); }, [page, filter.days]);

  return (
    <div className="space-y-4">
      <div className="flex items-end justify-between">
        <div>
          <p className="text-xs text-muted uppercase tracking-widest mb-1">시스템 관리</p>
          <h1 className="font-display font-bold text-2xl">감사 로그</h1>
          <p className="text-muted text-sm mt-1">
            모든 사용자 활동·변경·접근 기록 (금융 IT 표준)
          </p>
        </div>
        <button onClick={load} className="btn-ghost" disabled={loading}>
          <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
          새로고침
        </button>
      </div>

      {/* 필터 */}
      <div className="card p-4 flex items-end gap-3">
        <div className="flex-1">
          <label className="label">사용자 ID</label>
          <input
            className="input"
            placeholder="(전체)"
            value={filter.user_id}
            onChange={(e) => setFilter({ ...filter, user_id: e.target.value })}
          />
        </div>
        <div className="flex-1">
          <label className="label">액션</label>
          <select className="input" value={filter.action} onChange={(e) => setFilter({ ...filter, action: e.target.value })}>
            <option value="">(전체)</option>
            {Object.keys(ACTION_BADGES).map((a) => <option key={a} value={a}>{a}</option>)}
          </select>
        </div>
        <div className="w-40">
          <label className="label">기간</label>
          <select className="input" value={filter.days} onChange={(e) => { setFilter({ ...filter, days: Number(e.target.value) }); setPage(1); }}>
            <option value="1">최근 1일</option>
            <option value="7">최근 7일</option>
            <option value="30">최근 30일</option>
            <option value="90">최근 90일</option>
          </select>
        </div>
        <button onClick={() => { setPage(1); load(); }} className="btn-primary">
          <Filter size={14} />
          적용
        </button>
      </div>

      <div className="text-sm text-muted">
        총 <span className="font-bold text-text tabular-nums">{total.toLocaleString()}</span>건
      </div>

      <div className="card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-surface2 border-b border-border">
              <tr>
                <th className="px-3 py-2.5 text-left text-xs font-semibold text-muted uppercase tracking-wider w-44">시각</th>
                <th className="px-3 py-2.5 text-left text-xs font-semibold text-muted uppercase tracking-wider w-24">사용자</th>
                <th className="px-3 py-2.5 text-left text-xs font-semibold text-muted uppercase tracking-wider w-28">액션</th>
                <th className="px-3 py-2.5 text-left text-xs font-semibold text-muted uppercase tracking-wider w-36">대상유형</th>
                <th className="px-3 py-2.5 text-left text-xs font-semibold text-muted uppercase tracking-wider w-32">대상ID</th>
                <th className="px-3 py-2.5 text-left text-xs font-semibold text-muted uppercase tracking-wider">상세</th>
                <th className="px-3 py-2.5 text-left text-xs font-semibold text-muted uppercase tracking-wider w-32">IP</th>
              </tr>
            </thead>
            <tbody>
              {items.length === 0 ? (
                <tr><td colSpan={7} className="text-center py-10 text-muted">로그가 없습니다.</td></tr>
              ) : items.map((it) => (
                <tr key={it.id} className={`table-row ${!it.success ? "bg-danger/5" : ""}`}>
                  <td className="px-3 py-2 text-xs font-mono text-muted">
                    {new Date(it.created_at).toLocaleString("ko-KR", { hour12: false })}
                  </td>
                  <td className="px-3 py-2 font-mono text-xs">{it.user_id || "-"}</td>
                  <td className="px-3 py-2">
                    <span className={`badge ${ACTION_BADGES[it.action] || "badge-gray"}`}>
                      {it.action}
                    </span>
                  </td>
                  <td className="px-3 py-2 text-xs text-muted">{it.target_type || "-"}</td>
                  <td className="px-3 py-2 font-mono text-xs">{it.target_id || "-"}</td>
                  <td className="px-3 py-2 text-xs text-muted truncate max-w-md">{it.detail || "-"}</td>
                  <td className="px-3 py-2 text-xs font-mono text-muted">{it.ip_address || "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {total > pageSize && (
        <div className="flex items-center justify-center gap-1">
          <button className="btn-ghost" disabled={page === 1} onClick={() => setPage(page - 1)}>이전</button>
          <span className="px-4 py-2 text-sm text-muted">{page} / {Math.ceil(total / pageSize)}</span>
          <button className="btn-ghost" disabled={page >= Math.ceil(total / pageSize)} onClick={() => setPage(page + 1)}>다음</button>
        </div>
      )}
    </div>
  );
}
