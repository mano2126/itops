/**
 * 디버그 로그 파일 목록 (페이지네이션 + 검색).
 */
import { useEffect, useState, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { Search, Upload, RefreshCw } from "lucide-react";
import api from "../../api/client";

export default function DebugFiles() {
  const navigate = useNavigate();
  const [items, setItems] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize] = useState(50);
  const [q, setQ] = useState("");
  const [hasError, setHasError] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params: any = { page, page_size: pageSize };
      if (q) params.q = q;
      if (hasError !== null) params.has_error = hasError;
      const { data } = await api.get("/debug-logs", { params });
      setItems(data.items || []);
      setTotal(data.total || 0);
    } finally { setLoading(false); }
  }, [page, pageSize, q, hasError]);
  useEffect(() => { load(); }, [load]);

  const totalPages = Math.ceil(total / pageSize);

  return (
    <div className="space-y-3">
      <div className="flex items-baseline justify-between">
        <h1 className="font-display font-bold text-base">디버그 로그 파일</h1>
        <div className="flex gap-1">
          <button onClick={() => navigate("/dev/debug/upload")} className="btn-primary">
            <Upload size={11} /> 업로드
          </button>
          <button onClick={load} disabled={loading} className="btn-ghost">
            <RefreshCw size={11} className={loading ? "animate-spin" : ""} />
          </button>
        </div>
      </div>

      <div className="card p-3 flex items-center gap-2">
        <div className="relative flex-1">
          <Search size={12} className="absolute left-2 top-1/2 -translate-y-1/2 text-muted" />
          <input value={q} onChange={e => { setQ(e.target.value); setPage(1); }}
            placeholder="파일명 / 서비스ID / 설명 검색..."
            className="input w-full pl-7 text-[11px]" />
        </div>
        <button
          onClick={() => { setHasError(hasError === true ? null : true); setPage(1); }}
          className="btn-ghost text-[10px]"
          style={{ background: hasError === true ? "rgb(220 38 38 / 0.1)" : undefined,
                   color: hasError === true ? "rgb(220 38 38)" : undefined }}
        >에러 있는 것만</button>
        <button
          onClick={() => { setHasError(hasError === false ? null : false); setPage(1); }}
          className="btn-ghost text-[10px]"
          style={{ background: hasError === false ? "rgb(13 148 136 / 0.1)" : undefined,
                   color: hasError === false ? "rgb(13 148 136)" : undefined }}
        >정상만</button>
        <span className="text-[10px] text-muted">총 {total.toLocaleString()}건</span>
      </div>

      <div className="card overflow-hidden">
        <table className="w-full text-[11px]">
          <thead className="bg-surface2">
            <tr className="text-[10px] uppercase tracking-wider text-muted">
              <th className="text-left px-2 py-1.5">파일명</th>
              <th className="text-left px-2 py-1.5 w-24">거래일자</th>
              <th className="text-left px-2 py-1.5 w-24">서비스</th>
              <th className="text-right px-2 py-1.5 w-16">라인</th>
              <th className="text-right px-2 py-1.5 w-14">테이블</th>
              <th className="text-right px-2 py-1.5 w-14">에러</th>
              <th className="text-left px-2 py-1.5 w-20">업로드자</th>
              <th className="text-left px-2 py-1.5 w-32">시각</th>
            </tr>
          </thead>
          <tbody>
            {items.map(r => (
              <tr key={r.id} onClick={() => navigate(`/dev/debug/files/${r.id}`)}
                className="cursor-pointer hover:bg-surface2/60 border-t border-border/40">
                <td className="px-2 py-1 truncate" title={r.filename}>{r.filename}</td>
                <td className="px-2 py-1 mono text-[10px]">{r.trade_date || "-"}</td>
                <td className="px-2 py-1 mono text-[10px]">{r.primary_service || "-"}</td>
                <td className="px-2 py-1 text-right tabular-nums text-[10px]">
                  {(r.parsed_lines || 0).toLocaleString()}<span className="text-muted">/{(r.total_lines || 0).toLocaleString()}</span>
                </td>
                <td className="px-2 py-1 text-right tabular-nums">{r.unique_tables || 0}</td>
                <td className="px-2 py-1 text-right tabular-nums">
                  {r.error_count > 0 ? <span className="text-danger font-bold">{r.error_count}</span> : <span className="text-muted">0</span>}
                </td>
                <td className="px-2 py-1 truncate text-[10px]">{r.uploaded_by}</td>
                <td className="px-2 py-1 text-[10px] text-muted">{r.uploaded_at?.slice(5, 16).replace("T", " ")}</td>
              </tr>
            ))}
            {items.length === 0 && !loading && (
              <tr><td colSpan={8} className="text-center py-6 text-muted text-xs">
                {q || hasError !== null ? "검색 결과가 없습니다." : "업로드된 로그가 없습니다."}
              </td></tr>
            )}
          </tbody>
        </table>

        {total > pageSize && (
          <div className="flex items-center justify-between p-2 border-t border-border text-[11px]">
            <span className="text-muted">{(page-1)*pageSize+1}-{Math.min(page*pageSize, total)} / {total.toLocaleString()}</span>
            <div className="flex gap-1">
              <button onClick={() => setPage(1)} disabled={page === 1} className="btn-ghost px-2">처음</button>
              <button onClick={() => setPage(p => p-1)} disabled={page === 1} className="btn-ghost px-2">‹</button>
              <span className="px-2 py-1 tabular-nums">{page} / {totalPages}</span>
              <button onClick={() => setPage(p => p+1)} disabled={page === totalPages} className="btn-ghost px-2">›</button>
              <button onClick={() => setPage(totalPages)} disabled={page === totalPages} className="btn-ghost px-2">끝</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
