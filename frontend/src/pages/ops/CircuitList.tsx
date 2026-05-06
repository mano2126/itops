import React, { useEffect, useState, useCallback } from "react";
import api from "../../api/client";
import { downloadExcel } from "../../api/download";
import {
  Search, X, RefreshCw, Edit2, Trash2, Plus, Save, ChevronUp, ChevronDown,
  ChevronsUpDown, ChevronRight, Download,
} from "lucide-react";
import { useApp } from "../../store";

const KINDS = [
  { value: "dedicated",    label: "전용회선(VPN)" },
  { value: "dmz",          label: "DMZ회선" },
  { value: "branch",       label: "지점회선" },
  { value: "subscription", label: "청약대상" },
  { value: "contact",      label: "대외기관 연락처" },
];

type ColDef = {
  key: string;
  label: string;
  w?: number;
  mono?: boolean;
  sortable?: boolean;
  editable?: boolean;
  type?: "text" | "int";
};

const COLS_BY_KIND: Record<string, ColDef[]> = {
  dedicated: [
    { key: "구간",         label: "구간",       w: 60,  sortable: true, editable: true },
    { key: "시스템명",     label: "시스템명",   w: 160, sortable: true, editable: true },
    { key: "업무명",       label: "업무명",     w: 120, sortable: true, editable: true },
    { key: "캐피탈_IP",    label: "캐피탈 IP",  w: 110, mono: true, sortable: true, editable: true },
    { key: "캐피탈_PORT",  label: "Port",       w: 60,  mono: true, editable: true },
    { key: "기관_IP",      label: "기관 IP",    w: 110, mono: true, sortable: true, editable: true },
    { key: "기관_PORT",    label: "Port",       w: 60,  mono: true, editable: true },
    { key: "CS구분",       label: "C/S",        w: 50,  editable: true },
    { key: "어댑터코드",   label: "어댑터",     w: 90,  sortable: true, editable: true },
  ],
  dmz: [
    { key: "구간",         label: "구간",       w: 80,  sortable: true, editable: true },
    { key: "시스템명",     label: "시스템명",   w: 160, sortable: true, editable: true },
    { key: "업무명",       label: "업무명",     w: 130, editable: true },
    { key: "캐피탈_IP",    label: "캐피탈 IP",  w: 110, mono: true, sortable: true, editable: true },
    { key: "NGINX_IP",     label: "NGINX",      w: 110, mono: true, editable: true },
    { key: "NGINX_Port",   label: "Port",       w: 60,  mono: true, editable: true },
    { key: "기관_IP",      label: "기관 IP",    w: 110, mono: true, editable: true },
    { key: "기관_PORT",    label: "Port",       w: 60,  mono: true, editable: true },
    { key: "어댑터코드",   label: "어댑터",     w: 90,  sortable: true, editable: true },
  ],
  branch: [
    { key: "용도",          label: "사업장",     w: 130, sortable: true, editable: true },
    { key: "내외부망구분",  label: "구분",       w: 60,  sortable: true, editable: true },
    { key: "주보조",        label: "주/보조",    w: 60,  editable: true },
    { key: "통신사",        label: "통신사",     w: 70,  sortable: true, editable: true },
    { key: "회선번호",      label: "회선번호",   w: 130, mono: true, sortable: true, editable: true },
    { key: "회선종류",      label: "종류",       w: 70,  editable: true },
    { key: "속도",          label: "속도",       w: 70,  editable: true },
    { key: "IP_Address",    label: "IP",         w: 110, mono: true, editable: true },
    { key: "주소",          label: "주소",       w: 240, editable: true },
  ],
  subscription: [
    { key: "청약구분",   label: "청약구분",   w: 80,  sortable: true, editable: true },
    { key: "개통여부",   label: "개통",       w: 60,  sortable: true, editable: true },
    { key: "개통일",     label: "개통일",     w: 90,  sortable: true, editable: true },
    { key: "전용회선명", label: "회선명",     w: 130, editable: true },
    { key: "회선사업자", label: "사업자",     w: 80,  sortable: true, editable: true },
    { key: "회선번호",   label: "회선번호",   w: 130, mono: true, sortable: true, editable: true },
    { key: "속도",       label: "속도",       w: 60,  editable: true },
    { key: "하위국",     label: "하위국",     w: 200, editable: true },
  ],
  contact: [
    { key: "기관명",     label: "기관명",     w: 160, sortable: true, editable: true },
    { key: "부서",       label: "부서",       w: 130, editable: true },
    { key: "담당자명",   label: "담당자",     w: 80,  sortable: true, editable: true },
    { key: "직급",       label: "직급",       w: 60,  editable: true },
    { key: "전화",       label: "전화",       w: 110, mono: true, editable: true },
    { key: "휴대폰",     label: "휴대폰",     w: 110, mono: true, editable: true },
    { key: "이메일",     label: "이메일",     w: 180, mono: true, editable: true },
    { key: "업무내용",   label: "업무",       w: 200, editable: true },
  ],
};

const PAGE_SIZE_OPTIONS = [50, 100, 200, 500];

interface CircuitItem { id: number; [key: string]: any; }

export default function CircuitList() {
  const { user } = useApp();
  const canEdit = user?.role !== "VIEWER";

  const [kind, setKind] = useState("dedicated");
  const [items, setItems] = useState<CircuitItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(() =>
    Number(localStorage.getItem("pageSize")) || 100
  );
  const [q, setQ] = useState("");
  const [sortBy, setSortBy] = useState<string>("");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [loading, setLoading] = useState(false);

  const [editingId, setEditingId] = useState<number | null>(null);
  const [editBuffer, setEditBuffer] = useState<Record<string, any>>({});
  const [expandedIds, setExpandedIds] = useState<Set<number>>(new Set());
  const [showCreate, setShowCreate] = useState(false);

  const cols = COLS_BY_KIND[kind] || [];
  const kindLabel = KINDS.find((k) => k.value === kind)?.label || kind;

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await api.get(`/circuits/${kind}`, {
        params: {
          page, page_size: pageSize,
          q: q || undefined,
          sort_by: sortBy || undefined,
          sort_dir: sortDir,
        },
      });
      setItems(data.items || []);
      setTotal(data.total || 0);
    } finally {
      setLoading(false);
    }
  }, [kind, page, pageSize, q, sortBy, sortDir]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { localStorage.setItem("pageSize", String(pageSize)); }, [pageSize]);

  function toggleExpand(id: number) {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function changeSort(col: string) {
    if (sortBy === col) setSortDir(sortDir === "asc" ? "desc" : "asc");
    else { setSortBy(col); setSortDir("asc"); }
    setPage(1);
  }

  function startEdit(item: CircuitItem) {
    if (!canEdit) return;
    setEditingId(item.id);
    const buf: Record<string, any> = {};
    cols.forEach((c) => { if (c.editable) buf[c.key] = item[c.key]; });
    setEditBuffer(buf);
  }

  function cancelEdit() {
    setEditingId(null);
    setEditBuffer({});
  }

  async function saveEdit(item: CircuitItem) {
    try {
      await api.put(`/circuits/${kind}/${item.id}`, { data: editBuffer });
      setEditingId(null);
      setEditBuffer({});
      load();
    } catch (e: any) {
      alert(`저장 실패: ${e.response?.data?.detail || e.message}`);
    }
  }

  async function deleteItem(item: CircuitItem) {
    const name = item.시스템명 || item.회선번호 || item.기관명 || item.전용회선명 || `id ${item.id}`;
    if (!confirm(`정말 삭제할까요?\n${name}\n(이 작업은 취소할 수 없습니다)`)) return;
    try {
      await api.delete(`/circuits/${kind}/${item.id}`);
      load();
    } catch (e: any) {
      alert(`삭제 실패: ${e.response?.data?.detail || e.message}`);
    }
  }

  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div className="space-y-3">
      {/* 헤더 */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-baseline gap-2">
          <h1 className="font-display font-bold text-base">회선 정보</h1>
          <span className="text-xs text-muted">/ IT시스템기획</span>
        </div>
        <div className="flex items-center gap-1">
          <button
            onClick={() => downloadExcel(
              `/circuits/export/${kind}`,
              {
                q: q || undefined,
                sort_by: sortBy || undefined,
                sort_dir: sortDir,
              },
              `회선_${kindLabel}.xlsx`
            ).catch((e) => alert(`다운로드 실패: ${e.message}`))}
            className="btn-ghost"
          >
            <Download size={12} />엑셀 다운로드
          </button>
          <button onClick={load} className="btn-ghost" disabled={loading}>
            <RefreshCw size={12} className={loading ? "animate-spin" : ""} />새로고침
          </button>
        </div>
      </div>

      {/* 회선 종류 탭 + 등록 버튼 */}
      <div className="flex items-center justify-between border-b border-border">
        <div className="flex flex-wrap gap-0">
          {KINDS.map((k) => (
            <button
              key={k.value}
              onClick={() => { setKind(k.value); setPage(1); setQ(""); setSortBy(""); cancelEdit(); }}
              className={`px-3 py-1.5 text-xs font-medium border-b-2 -mb-px transition-colors ${
                kind === k.value ? "border-brand text-brand" : "border-transparent text-muted hover:text-text"
              }`}
            >
              {k.label}
            </button>
          ))}
        </div>
        {canEdit && (
          <button
            onClick={() => setShowCreate(true)}
            className="btn-primary mb-1 mr-1"
            title={`${kindLabel} 신규 등록`}
          >
            <Plus size={12} />{kindLabel} 등록
          </button>
        )}
      </div>

      {/* 검색 + 페이지크기 */}
      <form onSubmit={(e) => { e.preventDefault(); setPage(1); load(); }} className="flex items-center gap-2">
        <div className="flex-1 relative">
          <Search size={12} className="absolute left-2 top-1/2 -translate-y-1/2 text-muted" />
          <input
            type="text"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={`${kindLabel} 검색`}
            className="input pl-7"
          />
          {q && (
            <button type="button" onClick={() => setQ("")}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-muted hover:text-text">
              <X size={12} />
            </button>
          )}
        </div>
        <select value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }}
          className="input w-20">
          {PAGE_SIZE_OPTIONS.map((n) => <option key={n} value={n}>{n}행</option>)}
        </select>
        <button type="submit" className="btn-primary">검색</button>
      </form>

      {/* 결과 카운트 */}
      <div className="flex items-center justify-between text-[11px] text-muted">
        <div>
          {kindLabel} <span className="font-bold text-text tabular-nums">{total.toLocaleString()}</span>건
          {sortBy && <span className="ml-2">정렬: {sortBy} {sortDir === "asc" ? "↑" : "↓"}</span>}
        </div>
        <div>
          {total > 0 && `${((page - 1) * pageSize + 1).toLocaleString()}-${Math.min(page * pageSize, total).toLocaleString()} / ${total.toLocaleString()}`}
        </div>
      </div>

      {/* 테이블 */}
      <div className="card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="data-table">
            <thead>
              <tr>
                {cols.map((c) => (
                  <th
                    key={c.key}
                    className={c.sortable ? "sortable" : ""}
                    style={{ width: c.w ? `${c.w}px` : undefined }}
                    onClick={c.sortable ? () => changeSort(c.key) : undefined}
                  >
                    <span className="inline-flex items-center gap-0.5">
                      {c.label}
                      {c.sortable && (
                        sortBy === c.key
                          ? (sortDir === "asc" ? <ChevronUp size={10} /> : <ChevronDown size={10} />)
                          : <ChevronsUpDown size={10} className="opacity-30" />
                      )}
                    </span>
                  </th>
                ))}
                {canEdit && <th className="w-20 text-right">작업</th>}
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={cols.length + (canEdit ? 1 : 0)} className="text-center py-6 text-muted">불러오는 중...</td></tr>
              ) : items.length === 0 ? (
                <tr><td colSpan={cols.length + (canEdit ? 1 : 0)} className="text-center py-6 text-muted">데이터가 없습니다.</td></tr>
              ) : items.map((item) => {
                const isEditing = editingId === item.id;
                const isExpanded = expandedIds.has(item.id);
                const totalCols = cols.length + (canEdit ? 1 : 0);
                return (
                  <React.Fragment key={item.id}>
                    <tr
                      className={isExpanded ? "bg-surface2" : "cursor-pointer"}
                      onClick={(e) => {
                        if (isEditing) return;
                        const target = e.target as HTMLElement;
                        if (target.closest("button") || target.closest("input") || target.closest("select")) return;
                        toggleExpand(item.id);
                      }}
                    >
                      {cols.map((c) => (
                        <td key={c.key} className={c.mono ? "mono" : ""}
                          title={item[c.key] != null ? String(item[c.key]) : ""}>
                          {isEditing && c.editable ? (
                            <input
                              type={c.type === "int" ? "number" : "text"}
                              className="input input-sm"
                              value={editBuffer[c.key] ?? ""}
                              onChange={(e) => setEditBuffer({
                                ...editBuffer,
                                [c.key]: c.type === "int" ? (e.target.value ? Number(e.target.value) : null) : e.target.value
                              })}
                            />
                          ) : (
                            item[c.key] != null && item[c.key] !== "" ? String(item[c.key]) : "-"
                          )}
                        </td>
                      ))}
                      {canEdit && (
                        <td className="text-right">
                          {isEditing ? (
                            <div className="inline-flex gap-1">
                              <button onClick={() => saveEdit(item)} className="btn-ghost text-success">
                                <Save size={11} />저장
                              </button>
                              <button onClick={cancelEdit} className="btn-ghost">취소</button>
                            </div>
                          ) : (
                            <div className="inline-flex gap-1">
                              <button onClick={() => toggleExpand(item.id)} className="btn-ghost">
                                {isExpanded ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                                상세보기
                              </button>
                              <button onClick={() => startEdit(item)} className="btn-ghost">
                                <Edit2 size={11} />수정
                              </button>
                              <button onClick={() => deleteItem(item)} className="btn-ghost text-danger">
                                <Trash2 size={11} />삭제
                              </button>
                            </div>
                          )}
                        </td>
                      )}
                    </tr>
                    {isExpanded && (
                      <tr className="bg-surface2">
                        <td colSpan={totalCols} className="!p-0">
                          <ExpandedDetail kind={kind} item={item} />
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {totalPages > 1 && (
        <div className="flex items-center justify-center gap-1 text-xs">
          <button className="btn-ghost" disabled={page === 1} onClick={() => setPage(1)}>«</button>
          <button className="btn-ghost" disabled={page === 1} onClick={() => setPage(page - 1)}>‹</button>
          <span className="px-3 py-1 mono">{page} / {totalPages}</span>
          <button className="btn-ghost" disabled={page === totalPages} onClick={() => setPage(page + 1)}>›</button>
          <button className="btn-ghost" disabled={page === totalPages} onClick={() => setPage(totalPages)}>»</button>
        </div>
      )}

      {showCreate && (
        <CreateModal
          kind={kind}
          kindLabel={kindLabel}
          onClose={() => setShowCreate(false)}
          onCreated={() => { setShowCreate(false); load(); }}
        />
      )}
    </div>
  );
}

// ============================================================
// 펼침 상세 (인라인)
// ============================================================
function ExpandedDetail({ kind, item }: { kind: string; item: CircuitItem }) {
  const [history, setHistory] = useState<any[]>([]);
  const [tab, setTab] = useState<"info" | "history">("info");
  const [historyLoading, setHistoryLoading] = useState(true);

  useEffect(() => {
    setHistoryLoading(true);
    api.get(`/circuits/${kind}/${item.id}/history`)
      .then((r) => setHistory(r.data))
      .catch(() => setHistory([]))
      .finally(() => setHistoryLoading(false));
  }, [kind, item.id]);

  const skipKeys = new Set(["id", "created_at", "updated_at", "created_by", "updated_by"]);
  const entries = Object.entries(item).filter(([k, v]) => !skipKeys.has(k) && v != null && v !== "");

  return (
    <div className="border-l-4 border-l-brand bg-surface px-4 py-3 fade-in">
      <div className="flex items-center gap-3 border-b border-border mb-2 text-xs">
        {[
          { id: "info", label: "상세 정보", count: entries.length },
          { id: "history", label: "변경이력", count: history.length },
        ].map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id as any)}
            className={`py-1.5 px-1 font-medium border-b-2 -mb-px transition-colors ${
              tab === t.id ? "border-brand text-brand" : "border-transparent text-muted hover:text-text"
            }`}
          >
            {t.label}<span className="ml-1 text-[10px] text-muted">({t.count})</span>
          </button>
        ))}
      </div>

      <div className="text-xs">
        {tab === "info" && (
          <dl className="grid grid-cols-3 lg:grid-cols-4 gap-x-4 gap-y-1">
            {entries.map(([k, v]) => (
              <div key={k} className="grid grid-cols-[100px,1fr] gap-2 py-0.5 border-b border-border/30 min-w-0">
                <dt className="text-muted text-[10px] uppercase tracking-wider pt-0.5 truncate">{k}</dt>
                <dd className="break-all" title={String(v)}>{String(v)}</dd>
              </div>
            ))}
          </dl>
        )}
        {tab === "history" && (
          historyLoading ? (
            <div className="text-center py-3 text-muted">불러오는 중...</div>
          ) : history.length === 0 ? (
            <div className="text-center py-3 text-muted">변경이력이 없습니다.</div>
          ) : (
            <div className="space-y-1 max-h-64 overflow-y-auto">
              {history.map((h) => (
                <div key={h.id} className="border border-border rounded px-2 py-1 bg-surface">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className={`badge ${
                        h.change_type === "CREATE" ? "badge-green" :
                        h.change_type === "DELETE" ? "badge-red" : "badge-yellow"
                      }`}>{h.change_type}</span>
                      {h.field_name && (
                        <span className="text-[11px]">
                          <span className="text-muted">{h.field_name}:</span>{" "}
                          <span className="line-through text-muted">{h.before_value || "-"}</span>
                          <span className="mx-1 text-brand">→</span>
                          <span>{h.after_value || "-"}</span>
                        </span>
                      )}
                    </div>
                    <span className="text-[10px] text-muted mono">
                      {h.changed_by} · {new Date(h.changed_at).toLocaleString("ko-KR")}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )
        )}
      </div>
    </div>
  );
}

// ============================================================
// 신규 등록 모달
// ============================================================
function CreateModal({
  kind, kindLabel, onClose, onCreated,
}: {
  kind: string; kindLabel: string;
  onClose: () => void; onCreated: () => void;
}) {
  const [schema, setSchema] = useState<any>(null);
  const [data, setData] = useState<Record<string, any>>({ 담당팀: "OPS" });
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [schemaLoading, setSchemaLoading] = useState(true);

  useEffect(() => {
    setSchemaLoading(true);
    api.get(`/circuits/schema/${kind}`)
      .then((r) => setSchema(r.data))
      .catch((e) => setError(`스키마 로드 실패: ${e.message}`))
      .finally(() => setSchemaLoading(false));
  }, [kind]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    e.stopPropagation();
    setError("");
    setLoading(true);
    console.log("[CircuitCreate] 등록 시작:", { kind, data });
    try {
      const payload: Record<string, any> = {};
      for (const [k, v] of Object.entries(data)) {
        if (v !== "" && v !== null && v !== undefined) payload[k] = v;
      }
      const resp = await api.post(`/circuits/${kind}`, { data: payload });
      console.log("[CircuitCreate] 등록 성공:", resp.data);
      onCreated();
    } catch (e: any) {
      console.error("[CircuitCreate] 등록 실패:", e);
      const detail = e.response?.data?.detail;
      const status = e.response?.status;
      let msg = "등록 실패";
      if (status === 401) msg = "로그인이 만료되었습니다.";
      else if (status === 403) msg = "권한이 없습니다.";
      else if (detail) msg = String(detail);
      else if (e.message) msg = e.message;
      setError(msg);
    } finally {
      setLoading(false);
    }
  }

  const fields = schema?.fields || [];

  function renderField(f: any) {
    const value = data[f.name] ?? "";
    const isLong = f.type === "textarea" || ["비고", "주소", "하위국주소"].includes(f.name);
    const isMono = ["IP_Address", "캐피탈_IP", "기관_IP", "NGINX_IP",
                    "회선번호", "이메일", "전화", "휴대폰"].includes(f.name);

    return (
      <div key={f.name} className={isLong ? "col-span-2" : ""}>
        <label className="label flex items-center gap-1">
          {f.label}
          {f.required && <span className="text-danger">*</span>}
          {f.comment && <span className="text-[9px] text-muted normal-case font-normal">— {f.comment}</span>}
        </label>
        {f.options ? (
          <select className="input" value={value}
            onChange={(e) => setData({ ...data, [f.name]: e.target.value })}>
            <option value=""></option>
            {f.options.map((o: string) => <option key={o} value={o}>{o}</option>)}
          </select>
        ) : isLong ? (
          <textarea
            rows={2}
            className={`input ${isMono ? "mono" : ""}`}
            value={value}
            onChange={(e) => setData({ ...data, [f.name]: e.target.value })}
            maxLength={f.max_length || undefined}
          />
        ) : (
          <input
            type={f.type === "number" ? "number" : f.type === "date" ? "date" : "text"}
            className={`input ${isMono ? "mono" : ""}`}
            value={value}
            onChange={(e) => setData({
              ...data,
              [f.name]: f.type === "number" && e.target.value ? Number(e.target.value) : e.target.value
            })}
            maxLength={f.max_length || undefined}
          />
        )}
      </div>
    );
  }

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4 fade-in" onClick={onClose}>
      <form onSubmit={submit}
        className="card w-full max-w-4xl max-h-[90vh] overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-2.5 border-b border-border flex items-center justify-between">
          <div>
            <h2 className="font-display font-semibold text-sm">신규 {kindLabel} 등록</h2>
            {schema && (
              <div className="text-[10px] text-muted">
                {fields.length}개 입력 필드
              </div>
            )}
          </div>
          <button type="button" onClick={onClose} className="btn-icon"><X size={14} /></button>
        </div>

        {/* 에러 메시지 - 모달 상단 고정 */}
        {error && (
          <div className="bg-danger/15 border-y-2 border-danger px-4 py-2.5 flex items-center gap-2 text-danger fade-in">
            <span className="text-lg leading-none">⚠️</span>
            <div className="flex-1 text-sm font-semibold">{error}</div>
            <button type="button" onClick={() => setError("")}
              className="text-danger hover:opacity-70 px-2 py-0.5 text-xs">
              ✕ 닫기
            </button>
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-4">
          {schemaLoading ? (
            <div className="text-center py-8 text-muted">스키마 로드 중...</div>
          ) : !schema ? (
            <div className="text-center py-8 text-danger">스키마 로드 실패</div>
          ) : (
            <div className="grid grid-cols-2 lg:grid-cols-3 gap-x-3 gap-y-2 text-xs">
              {fields.map(renderField)}
            </div>
          )}
        </div>
        <div className="px-4 py-2.5 border-t border-border flex justify-end gap-2">
          <button type="button" onClick={onClose} className="btn-ghost">취소</button>
          <button type="submit" className="btn-primary" disabled={loading || schemaLoading}>
            {loading ? "등록 중..." : "등록"}
          </button>
        </div>
      </form>
    </div>
  );
}
