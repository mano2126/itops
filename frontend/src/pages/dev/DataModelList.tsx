/**
 * 데이터 모델 카탈로그 - 검색/필터/상세
 * - 다중 필터: 시스템 / 주제영역 / 담당자 / 보안속성
 * - 통합 검색 (테이블ID/물리명/논리명/주제영역/담당자)
 * - 행 클릭 시 상세 패널
 */
import { useEffect, useState, useCallback } from "react";
import { useSearchParams } from "react-router-dom";
import { Search, RefreshCw, X, Lock, Eye, Database } from "lucide-react";
import api from "../../api/client";

interface Item {
  id: number;
  시스템ID?: string | null;
  주제영역?: string | null;
  테이블ID?: string | null;
  테이블물리명: string;
  테이블논리명?: string | null;
  // v3.22 - 컬럼 단위 row
  컬럼물리명?: string | null;
  컬럼논리명?: string | null;
  담당자?: string | null;
  담당자ID?: string | null;
  암호화여부?: string | null;
  개인정보여부?: string | null;
  분리보관대상여부?: string | null;
  파기대상여부?: string | null;
}

interface FilterOpts {
  systems: string[];
  subjects: string[];
  managers: string[];
}

export default function DataModelList() {
  const [params, setParams] = useSearchParams();
  const [items, setItems] = useState<Item[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize] = useState(50);
  const [loading, setLoading] = useState(false);
  const [filterOpts, setFilterOpts] = useState<FilterOpts | null>(null);
  const [detail, setDetail] = useState<any>(null);

  // 필터 state - URL 파라미터에서 초기화
  const [q, setQ] = useState(params.get("q") || "");
  const [시스템ID, setSystem] = useState(params.get("시스템ID") || "");
  const [주제영역, setSubject] = useState(params.get("주제영역") || "");
  const [담당자, setManager] = useState(params.get("담당자") || "");
  const [암호화여부, setEnc] = useState(params.get("암호화여부") || "");
  const [개인정보여부, setPii] = useState(params.get("개인정보여부") || "");
  const [분리보관대상여부, setIsol] = useState(params.get("분리보관대상여부") || "");
  const [파기대상여부, setPurge] = useState(params.get("파기대상여부") || "");

  // 필터 옵션 로드
  useEffect(() => {
    api.get("/data-models/filters").then(r => setFilterOpts(r.data)).catch(() => {});
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const p: any = { page, page_size: pageSize };
      if (q) p.q = q;
      if (시스템ID) p.시스템ID = 시스템ID;
      if (주제영역) p.주제영역 = 주제영역;
      if (담당자) p.담당자 = 담당자;
      if (암호화여부) p.암호화여부 = 암호화여부;
      if (개인정보여부) p.개인정보여부 = 개인정보여부;
      if (분리보관대상여부) p.분리보관대상여부 = 분리보관대상여부;
      if (파기대상여부) p.파기대상여부 = 파기대상여부;

      const { data } = await api.get("/data-models", { params: p });
      setItems(data.items || []);
      setTotal(data.total || 0);
    } finally {
      setLoading(false);
    }
  }, [page, pageSize, q, 시스템ID, 주제영역, 담당자, 암호화여부, 개인정보여부, 분리보관대상여부, 파기대상여부]);

  useEffect(() => { load(); }, [load]);

  // state 변경 → URL 동기화
  useEffect(() => {
    const next: Record<string, string> = {};
    if (q) next.q = q;
    if (시스템ID) next.시스템ID = 시스템ID;
    if (주제영역) next.주제영역 = 주제영역;
    if (담당자) next.담당자 = 담당자;
    if (암호화여부) next.암호화여부 = 암호화여부;
    if (개인정보여부) next.개인정보여부 = 개인정보여부;
    if (분리보관대상여부) next.분리보관대상여부 = 분리보관대상여부;
    if (파기대상여부) next.파기대상여부 = 파기대상여부;
    setParams(next, { replace: true });
  }, [q, 시스템ID, 주제영역, 담당자, 암호화여부, 개인정보여부, 분리보관대상여부, 파기대상여부]);

  function clearAll() {
    setQ(""); setSystem(""); setSubject(""); setManager("");
    setEnc(""); setPii(""); setIsol(""); setPurge("");
    setPage(1);
  }

  async function showDetail(id: number) {
    try {
      const { data } = await api.get(`/data-models/${id}`);
      setDetail(data);
    } catch {}
  }

  const totalPages = Math.ceil(total / pageSize);
  const hasFilters = q || 시스템ID || 주제영역 || 담당자 || 암호화여부 || 개인정보여부 || 분리보관대상여부 || 파기대상여부;

  return (
    <div className="space-y-3">
      {/* 헤더 */}
      <div className="flex items-baseline justify-between">
        <div className="flex items-baseline gap-2">
          <h1 className="font-display font-bold text-base">데이터 모델 카탈로그</h1>
          <span className="text-xs text-muted">/ 회사 테이블 마스터</span>
        </div>
        <button onClick={load} disabled={loading} className="btn-ghost">
          <RefreshCw size={11} className={loading ? "animate-spin" : ""} />
          새로고침
        </button>
      </div>

      {/* 검색 + 필터 영역 */}
      <div className="card p-3 space-y-2">
        {/* 검색창 */}
        <div className="relative">
          <Search size={12} className="absolute left-2 top-1/2 -translate-y-1/2 text-muted" />
          <input
            type="text"
            value={q}
            onChange={e => { setQ(e.target.value); setPage(1); }}
            placeholder="테이블ID / 물리명 / 논리명 / 주제영역 / 담당자 / 설명 통합 검색..."
            className="input w-full pl-7"
            style={{ fontSize: 12 }}
          />
        </div>

        {/* 필터 그리드 */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
          <Select label="시스템" value={시스템ID} onChange={v => { setSystem(v); setPage(1); }} options={filterOpts?.systems || []} />
          <Select label="주제영역" value={주제영역} onChange={v => { setSubject(v); setPage(1); }} options={filterOpts?.subjects || []} />
          <Select label="담당자" value={담당자} onChange={v => { setManager(v); setPage(1); }} options={filterOpts?.managers || []} />
          <div className="flex items-center gap-2">
            <YesNoFilter label="암호화" value={암호화여부} onChange={v => { setEnc(v); setPage(1); }} />
            <YesNoFilter label="PII" value={개인정보여부} onChange={v => { setPii(v); setPage(1); }} />
            <YesNoFilter label="분리" value={분리보관대상여부} onChange={v => { setIsol(v); setPage(1); }} />
            <YesNoFilter label="파기" value={파기대상여부} onChange={v => { setPurge(v); setPage(1); }} />
          </div>
        </div>

        {/* 결과 + 클리어 */}
        <div className="flex items-center justify-between text-[11px] text-muted">
          <div>
            <span className="font-bold text-text tabular-nums">{total.toLocaleString()}</span>건
            {hasFilters && <span className="ml-1">(필터 적용)</span>}
          </div>
          {hasFilters && (
            <button onClick={clearAll} className="btn-ghost text-[10px]">
              <X size={10} /> 필터 모두 해제
            </button>
          )}
        </div>
      </div>

      {/* 테이블 */}
      <div className="card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-[11px] data-table">
            <thead className="bg-surface2 sticky top-0">
              <tr className="text-[10px] font-bold uppercase tracking-wider text-muted">
                <th className="text-left px-2 py-1.5 w-20">시스템</th>
                <th className="text-left px-2 py-1.5">주제영역</th>
                <th className="text-left px-2 py-1.5 w-44">테이블 물리명</th>
                <th className="text-left px-2 py-1.5">테이블 논리명</th>
                <th className="text-left px-2 py-1.5 w-36">컬럼 (물리/논리)</th>
                <th className="text-left px-2 py-1.5 w-24">담당자</th>
                <th className="text-center px-2 py-1.5 w-16">보안</th>
              </tr>
            </thead>
            <tbody>
              {items.map(it => (
                <tr
                  key={it.id}
                  onClick={() => showDetail(it.id)}
                  className="cursor-pointer hover:bg-surface2/60 border-t border-border/40"
                >
                  <td className="px-2 py-1 truncate">{it.시스템ID || "-"}</td>
                  <td className="px-2 py-1 truncate text-muted text-[10px]" title={it.주제영역 || ""}>
                    {(it.주제영역 || "").split(">").slice(-1)[0] || it.주제영역 || "-"}
                  </td>
                  <td className="px-2 py-1 mono font-semibold">{it.테이블물리명}</td>
                  <td className="px-2 py-1 truncate" title={it.테이블논리명 || ""}>{it.테이블논리명 || "-"}</td>
                  <td className="px-2 py-1 truncate text-[10px]" title={`${it.컬럼물리명 || ""} / ${it.컬럼논리명 || ""}`}>
                    {it.컬럼물리명 ? (
                      <>
                        <span className="mono">{it.컬럼물리명}</span>
                        {it.컬럼논리명 && <span className="text-muted ml-1">{it.컬럼논리명}</span>}
                      </>
                    ) : <span className="text-muted">-</span>}
                  </td>
                  <td className="px-2 py-1 truncate">{it.담당자 || "-"}</td>
                  <td className="px-2 py-1 text-center">
                    <SecBadges item={it} />
                  </td>
                </tr>
              ))}
              {items.length === 0 && !loading && (
                <tr>
                  <td colSpan={7} className="text-center py-6 text-muted text-xs">
                    {hasFilters ? "검색 결과가 없습니다." : "데이터가 없습니다. 엑셀을 먼저 업로드해주세요."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* 페이지네이션 */}
        {total > pageSize && (
          <div className="flex items-center justify-between p-2 border-t border-border text-[11px]">
            <span className="text-muted">
              {(page - 1) * pageSize + 1}-{Math.min(page * pageSize, total)} / {total.toLocaleString()}
            </span>
            <div className="flex gap-1">
              <button onClick={() => setPage(1)} disabled={page === 1} className="btn-ghost px-2">처음</button>
              <button onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page === 1} className="btn-ghost px-2">‹</button>
              <span className="px-2 py-1 tabular-nums">{page} / {totalPages}</span>
              <button onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={page === totalPages} className="btn-ghost px-2">›</button>
              <button onClick={() => setPage(totalPages)} disabled={page === totalPages} className="btn-ghost px-2">끝</button>
            </div>
          </div>
        )}
      </div>

      {/* 상세 모달 */}
      {detail && <DetailModal data={detail}
        onClose={() => setDetail(null)}
        onSaved={() => { setDetail(null); load(); }}
        onDeleted={() => { setDetail(null); load(); }}
      />}
    </div>
  );
}

function Select({ label, value, onChange, options }: {
  label: string; value: string; onChange: (v: string) => void; options: string[];
}) {
  return (
    <select
      value={value}
      onChange={e => onChange(e.target.value)}
      className="input"
      style={{ fontSize: 11 }}
    >
      <option value="">전체 {label}</option>
      {options.map(o => <option key={o} value={o}>{o.length > 40 ? o.slice(0, 40) + "..." : o}</option>)}
    </select>
  );
}

function YesNoFilter({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <button
      onClick={() => onChange(value === "예" ? "" : "예")}
      className="flex-1 px-2 py-1 rounded text-[10px] font-semibold transition-colors"
      style={{
        background: value === "예" ? "rgb(var(--c-brand) / 0.10)" : "rgb(var(--c-surface2))",
        color: value === "예" ? "rgb(var(--c-brand))" : "rgb(var(--c-muted))",
        border: `1px solid ${value === "예" ? "rgb(var(--c-brand) / 0.3)" : "rgb(var(--c-border))"}`,
      }}
      title={value === "예" ? `${label} 필터 적용 중 - 클릭으로 해제` : `${label} 필터`}
    >
      {label}
    </button>
  );
}

function SecBadges({ item }: { item: Item }) {
  const badges = [];
  if (item.암호화여부 === "예" || item.암호화여부 === "Y") badges.push({ key: "enc", label: "암", color: "rgb(37 99 235)" });
  if (item.개인정보여부 === "예" || item.개인정보여부 === "Y") badges.push({ key: "pii", label: "P", color: "rgb(220 38 38)" });
  if (item.분리보관대상여부 === "예" || item.분리보관대상여부 === "Y") badges.push({ key: "isol", label: "분", color: "rgb(124 58 237)" });
  if (item.파기대상여부 === "예" || item.파기대상여부 === "Y") badges.push({ key: "purge", label: "파", color: "rgb(217 119 6)" });
  if (badges.length === 0) return <span className="text-muted text-[9px]">-</span>;
  return (
    <span className="inline-flex gap-0.5">
      {badges.map(b => (
        <span key={b.key} className="text-[9px] font-bold px-1 rounded-sm"
          style={{ background: b.color, color: "white", lineHeight: "14px", minWidth: 14, display: "inline-block", textAlign: "center" }}>
          {b.label}
        </span>
      ))}
    </span>
  );
}

function DetailModal({ data, onClose, onSaved, onDeleted }: {
  data: any; onClose: () => void; onSaved: () => void; onDeleted: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [edit, setEdit] = useState<any>({ ...data });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  // v3.22 - 표시 우선순위 (새 모델 컬럼 기준)
  const order = [
    "시스템ID", "주제영역", "테이블ID", "테이블물리명", "테이블논리명",
    "컬럼물리명", "컬럼논리명",
    "담당자ID", "담당자",
    "암호화여부", "개인정보여부", "분리보관대상여부",
    "분리보관파기주기", "분리보관파기주기구분", "파기대상여부",
    "제외대상여부", "제외대상사유", "협의내용",
    "모델명", "설명",
    "imported_at", "imported_by",
    "owner_imported_at", "owner_imported_by",
  ];
  
  // v3.22 - 수정 가능한 필드 (PK 제외)
  const editable = new Set([
    "주제영역", "테이블논리명", "담당자ID", "담당자",
    "암호화여부", "개인정보여부", "분리보관대상여부",
    "분리보관파기주기", "분리보관파기주기구분", "파기대상여부",
    "제외대상여부", "제외대상사유", "협의내용",
    "모델명", "설명",
  ]);

  async function save() {
    setSaving(true);
    setError("");
    try {
      // PK는 제외
      const payload: any = {};
      for (const k of Array.from(editable)) {
        if (edit[k] !== data[k]) payload[k] = edit[k];
      }
      if (Object.keys(payload).length === 0) {
        setEditing(false);
        return;
      }
      await api.put(`/data-models/${data.id}`, payload);
      onSaved();
    } catch (e: any) {
      setError(e.response?.data?.detail || "저장 실패");
    } finally { setSaving(false); }
  }

  async function remove() {
    if (!confirm(`정말 삭제하시겠습니까?\n\n${data.테이블물리명} (${data.테이블논리명 || "-"})`)) return;
    try {
      await api.delete(`/data-models/${data.id}`);
      onDeleted();
    } catch (e: any) {
      setError(e.response?.data?.detail || "삭제 실패");
    }
  }

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4" onClick={onClose}>
      <div className="card max-w-3xl w-full max-h-[85vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
        <div className="sticky top-0 bg-surface px-4 py-3 border-b border-border flex items-center justify-between z-10">
          <div className="flex-1">
            <div className="text-xs text-muted">테이블 상세</div>
            <div className="font-display font-bold text-base mono">{data.테이블물리명}</div>
            <div className="text-xs text-text">{data.테이블논리명}</div>
          </div>
          <div className="flex items-center gap-1">
            {!editing ? (
              <>
                <button onClick={() => { setEdit({ ...data }); setEditing(true); }}
                  className="btn-primary text-[11px]">수정</button>
                <button onClick={remove} className="btn-ghost text-danger text-[11px]">삭제</button>
              </>
            ) : (
              <>
                <button onClick={save} disabled={saving} className="btn-primary text-[11px]">
                  {saving ? "저장 중..." : "저장"}
                </button>
                <button onClick={() => { setEditing(false); setEdit({ ...data }); setError(""); }}
                  className="btn-ghost text-[11px]">취소</button>
              </>
            )}
            <button onClick={onClose} className="btn-icon"><X size={16} /></button>
          </div>
        </div>

        {error && (
          <div className="px-4 py-2 bg-danger/10 text-danger text-[11px] border-b border-danger/20">{error}</div>
        )}

        <div className="p-4">
          <table className="w-full text-[11px]">
            <tbody>
              {order.map(k => {
                const v = editing ? edit[k] : data[k];
                if (!editing && (v === null || v === undefined || v === "")) return null;
                const canEdit = editable.has(k);
                return (
                  <tr key={k} className="border-b border-border/40">
                    <td className="text-muted py-1.5 pr-3 align-top" style={{ width: 140, fontSize: 10 }}>{k}</td>
                    <td className="py-1.5 break-all">
                      {editing && canEdit ? (
                        ["암호화여부", "개인정보여부", "분리보관대상여부", "파기대상여부",
                         "제외대상여부"].includes(k) ? (
                          <select value={edit[k] || ""} onChange={e => setEdit({ ...edit, [k]: e.target.value })}
                            className="input text-[11px]">
                            <option value="">(빈값)</option>
                            <option value="Y">Y</option>
                            <option value="N">N</option>
                          </select>
                        ) : ["설명", "제외대상사유", "협의내용"].includes(k) ? (
                          <textarea value={edit[k] || ""} onChange={e => setEdit({ ...edit, [k]: e.target.value })}
                            className="input w-full text-[11px]" rows={3} />
                        ) : (
                          <input type="text" value={edit[k] || ""} onChange={e => setEdit({ ...edit, [k]: e.target.value })}
                            className="input w-full text-[11px]" />
                        )
                      ) : (
                        String(v).length > 200 ? <pre className="text-[10px] whitespace-pre-wrap mono">{v}</pre> : String(v)
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
