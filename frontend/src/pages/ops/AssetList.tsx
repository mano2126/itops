import React, { useEffect, useState, useCallback } from "react";
import { useSearchParams } from "react-router-dom";
import api from "../../api/client";
import {
  Search, X, RefreshCw, Edit2, Trash2, Plus, ChevronUp, ChevronDown,
  ChevronsUpDown, ChevronRight, Download,
} from "lucide-react";
import { useApp } from "../../store";
import { downloadExcel } from "../../api/download";

const KINDS = [
  { value: "physical",  label: "물리서버" },
  { value: "virtual",   label: "가상화서버" },
  { value: "network",   label: "네트워크" },
  { value: "storage",   label: "스토리지" },
  { value: "etc",       label: "기타" },
  { value: "idle",      label: "유휴" },
  { value: "database",  label: "DB정보" },
];

const EOS_BADGES: Record<string, { class: string; label: string }> = {
  red:     { class: "badge-red",    label: "즉시조치" },
  orange:  { class: "badge-orange", label: "예산준비" },
  yellow:  { class: "badge-yellow", label: "계획수립" },
  green:   { class: "badge-green",  label: "정상" },
  unknown: { class: "badge-gray",   label: "미정" },
};

// EOS 색상 정렬 순서 (위험할수록 큰 값 - desc 정렬 시 빨강이 위로)
const EOS_ORDER: Record<string, number> = {
  red: 4, orange: 3, yellow: 2, green: 1, unknown: 0,
};

// 시트별 컬럼 정의 (key, label, width, monoFont, sortable, editable, type)
type ColDef = {
  key: string;
  label: string;
  w?: number;
  mono?: boolean;
  sortable?: boolean;
  editable?: boolean;
  type?: "text" | "int" | "select";
  options?: string[];
};

const COLS_BY_KIND: Record<string, ColDef[]> = {
  physical: [
    { key: "관리번호",       label: "관리번호",  w: 80,  mono: true, sortable: true },
    { key: "운영유무",       label: "운영",      w: 50,  sortable: true, editable: true,
      type: "select", options: ["운영중", "유지보수", "유휴", "폐기"] },
    { key: "서버명",         label: "서버명",    w: 110, sortable: true, editable: true },
    { key: "현재서버용도",   label: "용도",      w: 180, editable: true },
    { key: "IP_Address",     label: "IP",        w: 100, mono: true, sortable: true, editable: true },
    { key: "OS_Version",     label: "OS",        w: 130, sortable: true, editable: true },
    { key: "OS_EOS",         label: "OS EOS",    w: 90,  sortable: true, editable: true },
    { key: "CPU_총Core수",   label: "Core",      w: 50,  sortable: true, editable: true, type: "int" },
    { key: "Memory_용량GB",  label: "Mem",       w: 50,  sortable: true, editable: true, type: "int" },
    { key: "설치장소",       label: "위치",      w: 80,  editable: true },
  ],
  virtual: [
    { key: "관리번호",   label: "Hostname",  w: 100, mono: true, sortable: true },
    { key: "서버명",     label: "서버명",    w: 130, sortable: true, editable: true },
    { key: "서버용도",   label: "용도",      w: 150, editable: true },
    { key: "서버환경",   label: "환경",      w: 60,  sortable: true, editable: true },
    { key: "OS",         label: "OS",        w: 80,  sortable: true, editable: true },
    { key: "OS_Version", label: "Ver",       w: 80,  editable: true },
    { key: "OS_EOS",     label: "OS EOS",    w: 90,  sortable: true, editable: true },
    { key: "vCPU",       label: "vCPU",      w: 50,  sortable: true, editable: true, type: "int" },
    { key: "Memory_GB",  label: "Mem",       w: 50,  sortable: true, editable: true, type: "int" },
    { key: "클러스터구분", label: "클러스터",  w: 90,  sortable: true },
  ],
  network: [
    { key: "관리번호",   label: "관리번호",  w: 80,  mono: true, sortable: true },
    { key: "구분",       label: "구분",      w: 50,  sortable: true, editable: true },
    { key: "운영유무",   label: "운영",      w: 50,  sortable: true, editable: true,
      type: "select", options: ["운영중", "유지보수", "폐기"] },
    { key: "장비명",     label: "장비명",    w: 180, sortable: true, editable: true },
    { key: "현재용도",   label: "용도",      w: 200, editable: true },
    { key: "IP_Address", label: "IP",        w: 100, mono: true, sortable: true, editable: true },
    { key: "EOS",        label: "EOS",       w: 90,  sortable: true, editable: true },
    { key: "도입일자",   label: "도입일",    w: 90,  sortable: true, editable: true },
    { key: "설치장소",   label: "위치",      w: 80,  editable: true },
  ],
  storage: [
    { key: "관리번호",     label: "관리번호",  w: 80,  mono: true, sortable: true },
    { key: "운영유무",     label: "운영",      w: 50,  sortable: true, editable: true },
    { key: "장비명",       label: "장비명",    w: 160, sortable: true, editable: true },
    { key: "현재용도",     label: "용도",      w: 220, editable: true },
    { key: "DAE",          label: "DAE",       w: 50,  editable: true },
    { key: "디스크사이즈", label: "사이즈",    w: 80,  editable: true },
    { key: "디스크갯수",   label: "갯수",      w: 50,  editable: true, type: "int" },
    { key: "물리용량",     label: "용량",      w: 80,  editable: true },
    { key: "EOS",          label: "EOS",       w: 90,  sortable: true, editable: true },
    { key: "설치장소",     label: "위치",      w: 80,  editable: true },
  ],
  etc: [
    { key: "관리번호",   label: "관리번호",  w: 80,  mono: true, sortable: true },
    { key: "구분",       label: "구분",      w: 60,  sortable: true, editable: true },
    { key: "운영유무",   label: "운영",      w: 50,  sortable: true, editable: true },
    { key: "제조사",     label: "제조사",    w: 100, sortable: true, editable: true },
    { key: "모델명",     label: "모델",      w: 140, editable: true },
    { key: "현재용도",   label: "용도",      w: 220, editable: true },
    { key: "EOS",        label: "EOS",       w: 90,  sortable: true, editable: true },
    { key: "도입일자",   label: "도입일",    w: 90,  editable: true },
  ],
  idle: [
    { key: "관리번호",   label: "관리번호",  w: 80,  mono: true, sortable: true },
    { key: "구분",       label: "구분",      w: 70,  sortable: true, editable: true },
    { key: "제조사",     label: "제조사",    w: 100, editable: true },
    { key: "모델명",     label: "모델",      w: 160, editable: true },
    { key: "원래용도",   label: "원래용도",  w: 200, editable: true },
    { key: "유휴사유",   label: "유휴사유",  w: 200, editable: true },
    { key: "유휴시작일", label: "시작일",    w: 90,  sortable: true, editable: true },
  ],
  database: [
    { key: "관리번호",    label: "ID",         w: 130, mono: true, sortable: true },
    { key: "구분_대",     label: "구분",       w: 50,  sortable: true, editable: true },
    { key: "구분_중",     label: "분류",       w: 80,  sortable: true, editable: true },
    { key: "DB명",        label: "DB명",       w: 80,  mono: true, sortable: true, editable: true },
    { key: "SID",         label: "SID",        w: 80,  mono: true, editable: true },
    { key: "호스트명",    label: "Host",       w: 100, mono: true, sortable: true, editable: true },
    { key: "Service_IP",  label: "Service IP", w: 100, mono: true, sortable: true, editable: true },
    { key: "Physical_IP", label: "Phys IP",    w: 100, mono: true, editable: true },
    { key: "리스너포트",  label: "Port",       w: 50,  mono: true, editable: true, type: "int" },
    { key: "DB_종류",     label: "Type",       w: 70,  sortable: true, editable: true },
  ],
};

interface AssetItem {
  id: number;
  관리번호: string;
  운영유무?: string;
  _eos_color?: string;
  _eos_label?: string;
  _eos_days?: number | null;
  [key: string]: any;
}

const PAGE_SIZE_OPTIONS = [50, 100, 200, 500];

export default function AssetList() {
  const [params, setParams] = useSearchParams();
  const initialKind = params.get("kind") || "physical";
  const initialQ    = params.get("q") || "";
  const initialEos  = params.get("eos") || "";
  const initialOs   = params.get("os") || "";
  const { user } = useApp();
  const canEdit = user?.role !== "VIEWER";

  const [kind, setKind] = useState(initialKind);
  const [items, setItems] = useState<AssetItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(() =>
    Number(localStorage.getItem("pageSize")) || 100
  );
  const [q, setQ] = useState(initialQ);
  const [eosFilter, setEosFilter] = useState(initialEos);
  const [osFilter, setOsFilter] = useState(initialOs);  // 신규 OS 필터
  const [sortBy, setSortBy] = useState<string>("관리번호");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [loading, setLoading] = useState(false);
  const [expandedIds, setExpandedIds] = useState<Set<number>>(new Set());
  const [showCreate, setShowCreate] = useState(false);
  const [editTarget, setEditTarget] = useState<AssetItem | null>(null);

  function toggleExpand(id: number) {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const cols = COLS_BY_KIND[kind] || [];
  const kindLabel = KINDS.find((k) => k.value === kind)?.label || kind;

  // EOS는 백엔드에 없는 가상 컬럼이므로 클라 사이드에서 정렬
  const isVirtualSort = sortBy === "_eos_color" || sortBy === "_eos_days";

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params: any = {
        page, page_size: pageSize,
        q: q || undefined,
        eos_color: eosFilter || undefined,
        os: osFilter || undefined,  // ★ 백엔드 OS 필터 (Linux 그룹/원본 모두 매칭)
      };
      if (!isVirtualSort) {
        params.sort_by = sortBy;
        params.sort_dir = sortDir;
      }
      const { data } = await api.get(`/assets/${kind}`, { params });
      let arr = data.items || [];

      // 가상 컬럼 정렬 (EOS 색상)
      if (isVirtualSort) {
        arr = [...arr].sort((a: any, b: any) => {
          if (sortBy === "_eos_color") {
            const va = EOS_ORDER[a._eos_color || "unknown"] ?? 0;
            const vb = EOS_ORDER[b._eos_color || "unknown"] ?? 0;
            return sortDir === "asc" ? va - vb : vb - va;
          } else {
            const va = a._eos_days;
            const vb = b._eos_days;
            if (va == null && vb == null) return 0;
            if (va == null) return 1;
            if (vb == null) return -1;
            return sortDir === "asc" ? va - vb : vb - va;
          }
        });
      }

      setItems(arr);
      setTotal(data.total || 0);
    } finally {
      setLoading(false);
    }
  }, [kind, page, pageSize, q, eosFilter, osFilter, sortBy, sortDir, isVirtualSort]);

  useEffect(() => { load(); }, [load]);

  // URL 파라미터 → state 동기화 (대시보드에서 필터 적용된 링크로 진입 시)
  useEffect(() => {
    const urlKind = params.get("kind") || "physical";
    const urlQ    = params.get("q") || "";
    const urlEos  = params.get("eos") || "";
    const urlOs   = params.get("os") || "";
    if (urlKind !== kind) setKind(urlKind);
    if (urlQ    !== q)    setQ(urlQ);
    if (urlEos  !== eosFilter) setEosFilter(urlEos);
    if (urlOs   !== osFilter)  setOsFilter(urlOs);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params]);

  // state 변경 → URL 갱신 (다른 곳에서 공유/재방문 가능)
  useEffect(() => {
    const next: Record<string, string> = { kind };
    if (q)         next.q   = q;
    if (eosFilter) next.eos = eosFilter;
    if (osFilter)  next.os  = osFilter;
    setParams(next, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, q, eosFilter, osFilter]);

  useEffect(() => { localStorage.setItem("pageSize", String(pageSize)); }, [pageSize]);

  function changeSort(col: string) {
    if (sortBy === col) {
      setSortDir(sortDir === "asc" ? "desc" : "asc");
    } else {
      setSortBy(col);
      setSortDir("asc");
    }
    setPage(1);
  }

  function startEdit(item: AssetItem) {
    if (!canEdit) return;
    setEditTarget(item);
  }

  async function deleteItem(item: AssetItem) {
    if (!confirm(`정말 삭제할까요?\n관리번호: ${item.관리번호}\n(이 작업은 취소할 수 없습니다)`)) return;
    try {
      await api.delete(`/assets/${kind}/${item.id}`);
      load();
    } catch (e: any) {
      alert(`삭제 실패: ${e.response?.data?.detail || e.message}`);
    }
  }

  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div className="space-y-3">
      {/* 헤더 - 한 줄로 압축 */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-baseline gap-2">
          <h1 className="font-display font-bold text-base">자산 목록</h1>
          <span className="text-xs text-muted">/ IT시스템기획</span>
        </div>
        <div className="flex items-center gap-1">
          <button
            onClick={() => downloadExcel(
              `/assets/export/${kind}`,
              {
                q: q || undefined,
                eos_color: eosFilter || undefined,
                sort_by: !isVirtualSort ? sortBy : undefined,
                sort_dir: !isVirtualSort ? sortDir : undefined,
              },
              `자산_${kindLabel}.xlsx`
            ).catch((e) => alert(`다운로드 실패: ${e.message}`))}
            className="btn-ghost"
            title="현재 필터/검색/정렬 결과를 엑셀로 다운로드"
          >
            <Download size={12} />엑셀 다운로드
          </button>
          <button onClick={load} className="btn-ghost" disabled={loading}>
            <RefreshCw size={12} className={loading ? "animate-spin" : ""} />새로고침
          </button>
        </div>
      </div>

      {/* 자산 종류 탭 + 자산등록 버튼 */}
      <div className="flex items-center justify-between border-b border-border">
        <div className="flex flex-wrap gap-0">
          {KINDS.map((k) => (
            <button
              key={k.value}
              onClick={() => { setKind(k.value); setPage(1); setQ(""); setEosFilter(""); }}
              className={`px-3 py-1.5 text-xs font-medium border-b-2 -mb-px transition-colors ${
                kind === k.value
                  ? "border-brand text-brand"
                  : "border-transparent text-muted hover:text-text"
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

      {/* 검색 + 필터 + 페이지크기 - 한 줄 */}
      <form onSubmit={(e) => { e.preventDefault(); setPage(1); load(); }} className="flex items-center gap-2">
        <div className="flex-1 relative">
          <Search size={12} className="absolute left-2 top-1/2 -translate-y-1/2 text-muted" />
          <input
            type="text"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={`${kindLabel} 검색 (관리번호 / IP / 이름 / 용도)`}
            className="input pl-7"
          />
          {q && (
            <button type="button" onClick={() => setQ("")}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-muted hover:text-text">
              <X size={12} />
            </button>
          )}
        </div>
        <select value={eosFilter} onChange={(e) => { setEosFilter(e.target.value); setPage(1); }}
          className="input w-32">
          <option value="">EOS 전체</option>
          <option value="red">🔴 즉시조치</option>
          <option value="orange">🟠 예산준비</option>
          <option value="yellow">🟡 계획수립</option>
          <option value="green">🟢 정상</option>
          <option value="unknown">⚪ 미정</option>
        </select>
        <select value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }}
          className="input w-20" title="페이지당 행 수">
          {PAGE_SIZE_OPTIONS.map((n) => <option key={n} value={n}>{n}행</option>)}
        </select>
        <button type="submit" className="btn-primary">검색</button>
      </form>

      {/* 결과 카운트 - 컴팩트 한 줄 */}
      <div className="flex items-center justify-between text-[11px] text-muted">
        <div className="flex items-center gap-1.5 flex-wrap">
          <span>{kindLabel} <span className="font-bold text-text tabular-nums">{total.toLocaleString()}</span>건</span>
          {(q || eosFilter || osFilter) && <span className="text-muted">(필터)</span>}
          {osFilter && (
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-sm text-[10px] font-semibold"
              style={{ background: "rgb(var(--c-brand) / 0.10)", color: "rgb(var(--c-brand))", border: "1px solid rgb(var(--c-brand) / 0.25)" }}>
              OS: {osFilter}
              <button onClick={() => { setOsFilter(""); setPage(1); }}
                className="hover:opacity-70" title="OS 필터 해제">
                <X size={10} />
              </button>
            </span>
          )}
          <span className="ml-2 text-muted">정렬: {sortBy} {sortDir === "asc" ? "↑" : "↓"}</span>
        </div>
        <div>
          {((page - 1) * pageSize + 1).toLocaleString()}-
          {Math.min(page * pageSize, total).toLocaleString()} / {total.toLocaleString()}
        </div>
      </div>

      {/* 테이블 */}
      <div className="card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="data-table">
            <thead>
              <tr>
                <th
                  className="sortable w-16"
                  onClick={() => changeSort("_eos_color")}
                  title="EOS 등급별 정렬"
                >
                  <span className="inline-flex items-center gap-0.5">
                    EOS
                    {sortBy === "_eos_color"
                      ? (sortDir === "asc" ? <ChevronUp size={10} /> : <ChevronDown size={10} />)
                      : <ChevronsUpDown size={10} className="opacity-30" />}
                  </span>
                </th>
                <th
                  className="sortable w-14 text-right"
                  onClick={() => changeSort("_eos_days")}
                  title="잔여일 / 경과일 정렬 (음수=경과)"
                >
                  <span className="inline-flex items-center gap-0.5 justify-end">
                    잔여일
                    {sortBy === "_eos_days"
                      ? (sortDir === "asc" ? <ChevronUp size={10} /> : <ChevronDown size={10} />)
                      : <ChevronsUpDown size={10} className="opacity-30" />}
                  </span>
                </th>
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
                <tr><td colSpan={cols.length + (canEdit ? 3 : 2)} className="text-center py-6 text-muted">불러오는 중...</td></tr>
              ) : items.length === 0 ? (
                <tr><td colSpan={cols.length + (canEdit ? 3 : 2)} className="text-center py-6 text-muted">데이터가 없습니다.</td></tr>
              ) : items.map((item) => {
                const eosBadge = EOS_BADGES[item._eos_color || "unknown"];
                const isExpanded = expandedIds.has(item.id);
                const dimmed = item.운영유무 && item.운영유무 !== "운영중";
                const totalCols = cols.length + (canEdit ? 3 : 2);
                return (
                  <React.Fragment key={item.id}>
                    {/* 메인 데이터 행 */}
                    <tr
                      className={`${dimmed ? "opacity-60" : ""} ${
                        isExpanded ? "bg-surface2" : "cursor-pointer"
                      }`}
                      onClick={(e) => {
                        const target = e.target as HTMLElement;
                        if (target.closest("button") || target.closest("input") || target.closest("select")) return;
                        toggleExpand(item.id);
                      }}
                    >
                      {/* EOS 등급 */}
                      <td>
                        <span className={`badge ${eosBadge.class}`}>{eosBadge.label}</span>
                      </td>
                      {/* 잔여일 */}
                      <td className={`mono text-right ${
                        item._eos_days != null && item._eos_days < 0 ? "text-danger font-semibold" :
                        item._eos_days != null && item._eos_days <= 30 ? "text-warn" : ""
                      }`}>
                        {item._eos_days != null ? item._eos_days.toLocaleString() : "-"}
                      </td>
                      {/* 데이터 셀 - 항상 표시 (편집은 모달에서) */}
                      {cols.map((c) => (
                        <td
                          key={c.key}
                          className={c.mono ? "mono" : ""}
                          title={item[c.key] != null ? String(item[c.key]) : ""}
                        >
                          {item[c.key] != null && item[c.key] !== "" ? String(item[c.key]) : "-"}
                        </td>
                      ))}
                      {/* 작업 버튼 */}
                      {canEdit && (
                        <td className="text-right">
                          <div className="inline-flex gap-1">
                            <button
                              onClick={() => toggleExpand(item.id)}
                              className="btn-ghost"
                              title="상세 펼치기/접기"
                            >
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
                        </td>
                      )}
                    </tr>

                    {/* 펼침 상세 행 */}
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

      {/* 페이징 */}
      {totalPages > 1 && (
        <div className="flex items-center justify-center gap-1 text-xs">
          <button className="btn-ghost" disabled={page === 1} onClick={() => setPage(1)}>«</button>
          <button className="btn-ghost" disabled={page === 1} onClick={() => setPage(page - 1)}>‹</button>
          <span className="px-3 py-1 mono">{page} / {totalPages}</span>
          <button className="btn-ghost" disabled={page === totalPages} onClick={() => setPage(page + 1)}>›</button>
          <button className="btn-ghost" disabled={page === totalPages} onClick={() => setPage(totalPages)}>»</button>
        </div>
      )}

      {/* 신규 등록 모달 */}
      {showCreate && (
        <CreateModal
          kind={kind}
          kindLabel={kindLabel}
          mode="create"
          onClose={() => setShowCreate(false)}
          onCreated={() => { setShowCreate(false); load(); }}
        />
      )}

      {/* 수정 모달 */}
      {editTarget && (
        <CreateModal
          kind={kind}
          kindLabel={kindLabel}
          mode="edit"
          editItem={editTarget}
          onClose={() => setEditTarget(null)}
          onCreated={() => { setEditTarget(null); load(); }}
        />
      )}
    </div>
  );
}

// ============================================================
// 펼침 상세 (인라인) - 모달 대신 행 아래 펼쳐지는 영역
// ============================================================
function ExpandedDetail({ kind, item }: { kind: string; item: AssetItem }) {
  const [history, setHistory] = useState<any[]>([]);
  const [tab, setTab] = useState<"info" | "history" | "security" | "collect">("info");
  const [security, setSecurity] = useState<any>(null);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [collectState, setCollectState] = useState<{
    status: "idle" | "running" | "pending" | "failed" | "applied";
    resultId?: number;
    result?: any;
    error?: string;
  }>({ status: "idle" });
  const [selectedFields, setSelectedFields] = useState<Set<string>>(new Set());

  useEffect(() => {
    setHistoryLoading(true);
    api.get(`/assets/${kind}/${item.id}/history`)
      .then((r) => setHistory(r.data))
      .finally(() => setHistoryLoading(false));
  }, [kind, item.id]);

  useEffect(() => {
    if (tab === "security" && !security) {
      api.get(`/security/findings/by-asset/${encodeURIComponent(item.관리번호)}`)
        .then((r) => setSecurity(r.data))
        .catch(() => setSecurity({ asset_synced: false, findings: [], scan_jobs: [] }));
    }
  }, [tab, item.관리번호]);

  // 자동수집 시작
  async function startCollect() {
    setCollectState({ status: "running" });
    try {
      const { data } = await api.post(`/auto-collect/asset/${kind}/${item.id}`);
      const rid = data.result_id;
      setCollectState({ status: "running", resultId: rid });
      // 폴링
      pollCollect(rid);
    } catch (e: any) {
      setCollectState({ status: "failed", error: e.response?.data?.detail || e.message });
    }
  }

  async function pollCollect(rid: number, attempt = 0) {
    if (attempt > 30) {
      setCollectState({ status: "failed", error: "타임아웃 (60초)", resultId: rid });
      return;
    }
    try {
      const { data } = await api.get(`/auto-collect/results/${rid}`);
      if (data.status === "running") {
        setTimeout(() => pollCollect(rid, attempt + 1), 2000);
        setCollectState({ status: "running", resultId: rid });
      } else {
        setCollectState({ status: data.status, resultId: rid, result: data.result });
        // 모든 제안값 기본 체크
        if (data.result?.suggestions) {
          setSelectedFields(new Set(Object.keys(data.result.suggestions)));
        }
      }
    } catch (e: any) {
      setCollectState({ status: "failed", error: e.message, resultId: rid });
    }
  }

  async function applyCollect() {
    if (!collectState.resultId) return;
    try {
      const { data } = await api.post(
        `/auto-collect/results/${collectState.resultId}/apply`,
        { fields_to_apply: Array.from(selectedFields) }
      );
      alert(`${data.count}개 항목이 자산에 반영되었습니다.\n변경이력에 자동 기록됩니다.`);
      setCollectState({ status: "applied", resultId: collectState.resultId });
      window.location.reload();
    } catch (e: any) {
      alert(`적용 실패: ${e.response?.data?.detail || e.message}`);
    }
  }

  function toggleField(f: string) {
    const next = new Set(selectedFields);
    if (next.has(f)) next.delete(f);
    else next.add(f);
    setSelectedFields(next);
  }

  const skipKeys = new Set([
    "id", "_eos_color", "_eos_days", "_eos_label", "raw_json",
    "created_at", "updated_at", "created_by", "updated_by",
    "open_ports", "open_ports_scanned_at",  // 별도 섹션에서 표시
  ]);
  const entries = Object.entries(item).filter(([k, v]) => !skipKeys.has(k) && v != null && v !== "");
  const hasIp = !!(item.IP_Address || item.Service_IP);

  // 열린 포트 파싱
  let openPorts: { port: number; service: string }[] = [];
  if (item.open_ports) {
    try { openPorts = JSON.parse(item.open_ports); } catch {}
  }
  const portsScannedAt = item.open_ports_scanned_at;

  return (
    <div className="border-l-4 border-l-brand bg-surface px-4 py-3 fade-in">
      {/* 탭 헤더 */}
      <div className="flex items-center gap-3 border-b border-border mb-2 text-xs">
        {[
          { id: "info", label: "상세 정보", count: entries.length },
          { id: "history", label: "변경이력", count: history.length },
          { id: "security", label: "보안", count: null },
          { id: "collect", label: "🔄 자동수집", count: null },
        ].map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id as any)}
            className={`py-1.5 px-1 font-medium border-b-2 -mb-px transition-colors ${
              tab === t.id ? "border-brand text-brand" : "border-transparent text-muted hover:text-text"
            }`}
          >
            {t.label}
            {t.count !== null && <span className="ml-1 text-[10px] text-muted">({t.count})</span>}
          </button>
        ))}
      </div>

      <div className="text-xs">
        {tab === "info" && (
          <>
            <dl className="grid grid-cols-3 lg:grid-cols-4 gap-x-4 gap-y-1">
              {entries.map(([k, v]) => (
                <div key={k} className="grid grid-cols-[80px,1fr] gap-2 py-0.5 border-b border-border/30 min-w-0">
                  <dt className="text-muted text-[10px] uppercase tracking-wider pt-0.5 truncate">{k}</dt>
                  <dd className="break-all" title={String(v)}>{String(v)}</dd>
                </div>
              ))}
            </dl>

            {/* 열린 포트 섹션 (자동수집 결과) */}
            {(openPorts.length > 0 || portsScannedAt) && (
              <div className="mt-3 pt-2 border-t border-border">
                <div className="flex items-center gap-2 mb-1.5">
                  <span className="text-[10px] text-muted uppercase tracking-wider">🔌 열린 포트</span>
                  {portsScannedAt && (
                    <span className="text-[10px] text-muted">
                      · 마지막 스캔: {new Date(portsScannedAt).toLocaleString("ko-KR")}
                    </span>
                  )}
                  <span className="text-[10px] text-muted">
                    · {openPorts.length}개
                  </span>
                </div>
                {openPorts.length > 0 ? (
                  <div className="flex flex-wrap gap-1">
                    {openPorts.map((p) => (
                      <span key={p.port} className="badge badge-blue mono">
                        {p.port}/{p.service}
                      </span>
                    ))}
                  </div>
                ) : (
                  <div className="text-[11px] text-muted">열린 포트 없음 (모든 포트 닫혀있거나 응답 없음)</div>
                )}
              </div>
            )}
          </>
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
                      {h.memo && h.memo.startsWith("자동수집") && (
                        <span className="badge badge-blue text-[10px]">자동</span>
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

        {tab === "security" && (
          !security ? (
            <div className="text-center py-3 text-muted">불러오는 중...</div>
          ) : !security.asset_synced ? (
            <div className="text-center py-3 text-muted">
              이 자산은 보안 스캔 대상으로 등록되지 않았습니다.
              <span className="ml-1 text-[10px]">(/api/security/sync 호출 필요)</span>
            </div>
          ) : (
            <div className="space-y-2">
              <div className="grid grid-cols-4 gap-2">
                <div className="border border-border rounded px-2 py-1 bg-surface">
                  <div className="text-muted text-[10px]">SSK IP</div>
                  <div className="mono text-[11px]">{security.ip}</div>
                </div>
                <div className="border border-border rounded px-2 py-1 bg-surface">
                  <div className="text-muted text-[10px]">위험점수</div>
                  <div className="font-bold">{security.risk_score ?? "-"}</div>
                </div>
                <div className="border border-border rounded px-2 py-1 bg-surface">
                  <div className="text-muted text-[10px]">최종 스캔</div>
                  <div className="text-[11px]">
                    {security.last_scan ? new Date(security.last_scan).toLocaleDateString("ko-KR") : "미실행"}
                  </div>
                </div>
                <div className="border border-border rounded px-2 py-1 bg-surface">
                  <div className="text-muted text-[10px]">취약점 수</div>
                  <div className="font-bold">{security.findings.length}</div>
                </div>
              </div>
            </div>
          )
        )}

        {tab === "collect" && (
          !hasIp ? (
            <div className="text-center py-3 text-muted">
              이 자산은 IP가 등록되어 있지 않아 자동수집할 수 없습니다.<br/>
              먼저 [수정] 버튼으로 IP를 입력해주세요.
            </div>
          ) : (
            <div className="space-y-2">
              {/* 시작 영역 */}
              {collectState.status === "idle" && (
                <div className="text-center py-2">
                  <button onClick={startCollect} className="btn-primary">
                    🔄 자동수집 시작 (Phase 1)
                  </button>
                  <div className="text-[10px] text-muted mt-1.5">
                    Ping / 포트스캔 / SSL인증서 / SNMP / 역DNS / HTTP 헤더로 정보 수집<br/>
                    인증정보 불필요. 약 5~30초 소요.
                  </div>
                </div>
              )}

              {collectState.status === "running" && (
                <div className="text-center py-3">
                  <div className="inline-flex items-center gap-2">
                    <RefreshCw size={14} className="animate-spin text-brand" />
                    <span>수집 중...</span>
                  </div>
                  <div className="text-[10px] text-muted mt-1">최대 60초 소요</div>
                </div>
              )}

              {collectState.status === "failed" && (
                <div className="bg-danger/10 border border-danger/30 rounded p-2 text-danger">
                  수집 실패: {collectState.error}
                </div>
              )}

              {(collectState.status === "pending" || collectState.status === "applied") && collectState.result && (
                <div className="space-y-2">
                  {/* 수집 요약 */}
                  <div className="grid grid-cols-4 gap-2">
                    <SummaryCard label="살아있음" value={
                      collectState.result.ping?.alive ? "✓" : "✗"
                    } color={collectState.result.ping?.alive ? "green" : "red"} />
                    <SummaryCard label="열린 포트"
                      value={collectState.result.ports?.open_ports?.length || 0} />
                    <SummaryCard label="DNS"
                      value={collectState.result.reverse_dns?.hostname || "-"} />
                    <SummaryCard label="SNMP"
                      value={collectState.result.snmp?.ok ? "✓ 응답" : "✗ 미응답"} />
                  </div>

                  {/* 열린 포트 상세 */}
                  {collectState.result.ports?.open_services?.length > 0 && (
                    <div>
                      <div className="text-[10px] text-muted uppercase mb-0.5">열린 포트</div>
                      <div className="flex flex-wrap gap-1">
                        {collectState.result.ports.open_services.map((p: any) => (
                          <span key={p.port} className="badge badge-blue">
                            {p.port}/{p.service}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* 제안값 */}
                  {collectState.result.suggestions && Object.keys(collectState.result.suggestions).length > 0 ? (
                    <div className="border border-border rounded p-2 bg-surface">
                      <div className="flex items-center justify-between mb-1.5">
                        <div className="text-[11px] font-semibold">
                          제안값 ({Object.keys(collectState.result.suggestions).length})
                        </div>
                        {collectState.status === "pending" && (
                          <div className="flex gap-1">
                            <button onClick={applyCollect} className="btn-primary"
                              disabled={selectedFields.size === 0}>
                              ✓ {selectedFields.size}개 적용
                            </button>
                          </div>
                        )}
                      </div>
                      <div className="space-y-1">
                        {Object.entries(collectState.result.suggestions).map(([field, info]: any) => {
                          const currentValue = (item as any)[field];
                          const newValue = info.value;
                          const isSame = String(currentValue || "") === String(newValue || "");
                          return (
                            <div key={field}
                              className="flex items-start gap-2 text-[11px] p-1.5 border border-border/50 rounded bg-bg">
                              <input
                                type="checkbox"
                                disabled={collectState.status !== "pending" || isSame}
                                checked={selectedFields.has(field) && !isSame}
                                onChange={() => toggleField(field)}
                                className="mt-0.5"
                              />
                              <div className="flex-1 min-w-0">
                                <div className="flex items-center gap-1">
                                  <span className="font-mono text-[10px] text-brand">{field}</span>
                                  <span className={`badge ${
                                    info.confidence === "high" ? "badge-green" :
                                    info.confidence === "medium" ? "badge-yellow" : "badge-gray"
                                  }`}>{info.confidence}</span>
                                  <span className="text-[10px] text-muted">{info.source}</span>
                                </div>
                                <div className="mt-0.5">
                                  <span className="text-muted line-through">{String(currentValue || "(없음)").slice(0, 50)}</span>
                                  <span className="mx-1 text-brand">→</span>
                                  <span className="font-medium">{String(newValue).slice(0, 60)}</span>
                                  {isSame && <span className="ml-2 text-[10px] text-muted">(변경 없음)</span>}
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ) : (
                    <div className="text-center py-2 text-muted text-[11px]">
                      자동 적용 가능한 제안값이 없습니다.<br/>
                      <span className="text-[10px]">(SNMP/HTTP 응답이 없거나 자산 컬럼과 매칭되는 항목이 없음)</span>
                    </div>
                  )}

                  {/* 다시 수집 */}
                  {collectState.status === "pending" && (
                    <div className="text-center pt-1">
                      <button onClick={startCollect} className="btn-ghost text-[10px]">다시 수집</button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )
        )}
      </div>
    </div>
  );
}

function SummaryCard({ label, value, color }: { label: string; value: any; color?: string }) {
  const colorClass = color === "green" ? "text-success" : color === "red" ? "text-danger" : "";
  return (
    <div className="border border-border rounded px-2 py-1 bg-surface">
      <div className="text-muted text-[10px]">{label}</div>
      <div className={`font-bold text-[11px] ${colorClass}`}>{value}</div>
    </div>
  );
}

// ============================================================
// 신규 등록 모달
// ============================================================
// ============================================================
// 스마트 등록/수정 모달 (mode: "create" | "edit")
//   - create: 신규 등록 (관리번호 권고 + IP 조사 + 풀필드)
//   - edit:   수정 (기존 데이터로 채움, 관리번호 read-only, 자동기능 비활성)
//   - 양쪽 모두 백엔드 스키마 기반 모든 필드 동적 생성
// ============================================================
function CreateModal({
  kind, kindLabel, mode = "create", editItem, onClose, onCreated,
}: {
  kind: string;
  kindLabel: string;
  mode?: "create" | "edit";
  editItem?: AssetItem;
  onClose: () => void;
  onCreated: () => void;
}) {
  const isEdit = mode === "edit";
  const [schema, setSchema] = useState<any>(null);
  const [data, setData] = useState<Record<string, any>>(
    isEdit && editItem
      ? { ...editItem }
      : { 운영유무: "운영중", 담당팀: "OPS" }
  );
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [schemaLoading, setSchemaLoading] = useState(true);

  // 관리번호 권고 (수정 모드에선 미사용)
  const [suggestedMgmtNo, setSuggestedMgmtNo] = useState<string | null>(null);

  // IP 사전 검사 / 자동수집 (수정 모드에선 미사용)
  const [ipChecking, setIpChecking] = useState(false);
  const [ipDuplicate, setIpDuplicate] = useState<any>(null);
  const [probing, setProbing] = useState(false);
  const [probeResult, setProbeResult] = useState<any>(null);
  const [autoFilled, setAutoFilled] = useState<Set<string>>(new Set());

  // 1. 스키마 로드
  useEffect(() => {
    setSchemaLoading(true);
    api.get(`/assets/schema/${kind}`)
      .then((r) => setSchema(r.data))
      .catch((e) => setError(`스키마 로드 실패: ${e.message}`))
      .finally(() => setSchemaLoading(false));
  }, [kind]);

  // 2. 관리번호 권고 받기 (등록 모드만)
  useEffect(() => {
    if (isEdit) return;
    api.get(`/assets/suggest-mgmt-no/${kind}`)
      .then((r) => setSuggestedMgmtNo(r.data.suggested))
      .catch(() => setSuggestedMgmtNo(null));
  }, [kind, isEdit]);

  // 3. IP 사전 검사 + 자동수집
  async function checkAndProbeIp() {
    const ip = (data.IP_Address || "").trim();
    if (!ip) {
      alert("IP 주소를 먼저 입력하세요.");
      return;
    }
    // IP 형식 간단 검증
    if (!/^(?:\d{1,3}\.){3}\d{1,3}$/.test(ip)) {
      alert("올바른 IPv4 형식이 아닙니다 (예: 10.3.122.30)");
      return;
    }
    setIpChecking(true);
    setIpDuplicate(null);
    setProbeResult(null);
    setAutoFilled(new Set());

    try {
      // (a) 중복 검사
      const { data: dup } = await api.get(`/assets/check-ip`, { params: { ip } });
      if (dup.duplicate) {
        setIpDuplicate(dup);
        setIpChecking(false);
        return;
      }

      // (b) 미등록이면 자동수집
      setProbing(true);
      try {
        const { data: probe } = await api.post("/auto-collect/probe-ip", { ip });
        setProbeResult(probe);

        // 폼에 자동 채움 (현재 비어있는 필드만 채움)
        if (probe.field_suggestions) {
          const filled = new Set<string>();
          const newData = { ...data };
          for (const [k, v] of Object.entries(probe.field_suggestions)) {
            if (k in newData && (newData[k] === undefined || newData[k] === "" || newData[k] === null)) {
              newData[k] = v;
              filled.add(k);
            } else if (!(k in newData) && v) {
              // 스키마에 있는 필드인지 확인
              const exists = schema?.fields?.some((f: any) => f.name === k);
              if (exists) {
                newData[k] = v;
                filled.add(k);
              }
            }
          }
          setData(newData);
          setAutoFilled(filled);
        }
      } finally {
        setProbing(false);
      }
    } catch (e: any) {
      setError(`IP 조사 실패: ${e.response?.data?.detail || e.message}`);
    } finally {
      setIpChecking(false);
    }
  }

  function applySuggestedMgmtNo() {
    if (suggestedMgmtNo) {
      setData({ ...data, 관리번호: suggestedMgmtNo });
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    e.stopPropagation();
    setError("");

    // 1) 필수 검증
    if (!data.관리번호 || !String(data.관리번호).trim()) {
      setError("관리번호는 필수입니다");
      return;
    }

    // 2) IP 중복일 때 사용자에게 확인 (등록 모드만)
    if (!isEdit && ipDuplicate) {
      const ok = confirm(
        `이 IP는 이미 ${ipDuplicate.matches[0].관리번호}에 등록되어 있습니다.\n` +
        `정말 다른 자산으로 등록하시겠습니까?`
      );
      if (!ok) return;
    }

    setLoading(true);
    console.log(`[${isEdit ? "Edit" : "Create"}Modal] ${isEdit ? "수정" : "등록"} 시작:`, { kind, data });

    try {
      const payload: Record<string, any> = {};
      for (const [k, v] of Object.entries(data)) {
        // 수정 모드에선 시스템 필드 제외
        if (isEdit && [
          "id", "created_at", "updated_at", "created_by", "updated_by",
          "_eos_color", "_eos_days", "_eos_label",
          "open_ports", "open_ports_scanned_at", "raw_json", "eos_date",
        ].includes(k)) continue;
        // 빈 값은 안 보냄 (등록), 수정에선 null로 명시 보냄 (값 지우기 위해)
        if (v === "" || v === undefined) continue;
        payload[k] = v;
      }

      let resp;
      if (isEdit && editItem) {
        resp = await api.put(`/assets/${kind}/${editItem.id}`, {
          data: payload, memo: "사용자 모달 수정"
        });
      } else {
        resp = await api.post(`/assets/${kind}`, { data: payload });
      }
      console.log(`[${isEdit ? "Edit" : "Create"}Modal] 성공:`, resp.data);
      onCreated();
    } catch (e: any) {
      console.error(`[${isEdit ? "Edit" : "Create"}Modal] 실패:`, e);
      const detail = e.response?.data?.detail;
      const status = e.response?.status;
      let msg = isEdit ? "수정 실패" : "등록 실패";
      if (status === 401) msg = "로그인이 만료되었습니다. 다시 로그인하세요.";
      else if (status === 403) msg = "권한이 없습니다. 본부장(ADMIN) 또는 팀원 이상 필요합니다.";
      else if (status === 409 || status === 400) msg = String(detail || "중복 또는 검증 실패");
      else if (detail) msg = String(detail);
      else if (e.message) msg = e.message;
      setError(msg);
    } finally {
      setLoading(false);
    }
  }

  const fields = schema?.fields || [];
  const PRIMARY_FIELDS = new Set(["관리번호", "IP_Address", "Service_IP", "운영유무", "담당팀", "설치장소", "구분"]);
  const primary = fields.filter((f: any) => PRIMARY_FIELDS.has(f.name));
  const secondary = fields.filter((f: any) => !PRIMARY_FIELDS.has(f.name));

  function renderField(f: any) {
    const value = data[f.name] ?? "";
    const isLong = f.type === "textarea" || f.name === "비고";
    const isMono = ["관리번호", "IP_Address", "Service_IP", "Physical_IP", "MAC_Address",
                    "Hostname", "SID", "DB명", "호스트명"].includes(f.name);
    const isAutoFilled = autoFilled.has(f.name);
    const isMgmtNo = f.name === "관리번호";
    const isIpField = f.name === "IP_Address" || f.name === "Service_IP";

    return (
      <div key={f.name} className={isLong ? "col-span-2" : ""}>
        <label className="label flex items-center gap-1">
          {f.label}
          {f.required && <span className="text-danger">*</span>}
          {isAutoFilled && <span className="badge badge-blue text-[9px]">자동</span>}
          {f.comment && <span className="text-[9px] text-muted normal-case font-normal">— {f.comment}</span>}
        </label>
        <div className="flex items-stretch gap-1">
          {f.options ? (
            <select
              className="input flex-1"
              value={value}
              onChange={(e) => {
                setData({ ...data, [f.name]: e.target.value });
                if (isAutoFilled) { const s = new Set(autoFilled); s.delete(f.name); setAutoFilled(s); }
              }}
            >
              <option value=""></option>
              {f.options.map((o: string) => <option key={o} value={o}>{o}</option>)}
            </select>
          ) : isLong ? (
            <textarea
              rows={2}
              className={`input flex-1 ${isMono ? "mono" : ""}`}
              value={value}
              onChange={(e) => setData({ ...data, [f.name]: e.target.value })}
              maxLength={f.max_length || undefined}
            />
          ) : (
            <input
              type={f.type === "number" ? "number" : f.type === "date" ? "date" : "text"}
              className={`input flex-1 ${isMono ? "mono" : ""} ${isAutoFilled ? "border-info" : ""}`}
              value={value}
              disabled={isEdit && isMgmtNo}
              onChange={(e) => {
                setData({ ...data, [f.name]: f.type === "number" && e.target.value ? Number(e.target.value) : e.target.value });
                if (isAutoFilled) { const s = new Set(autoFilled); s.delete(f.name); setAutoFilled(s); }
              }}
              maxLength={f.max_length || undefined}
              placeholder={!isEdit && isMgmtNo && suggestedMgmtNo ? `권고: ${suggestedMgmtNo}` : undefined}
            />
          )}
          {/* 관리번호 옆 [권고 적용] - 등록 모드만 */}
          {!isEdit && isMgmtNo && suggestedMgmtNo && value !== suggestedMgmtNo && (
            <button type="button" onClick={applySuggestedMgmtNo}
              className="btn-ghost text-[10px] whitespace-nowrap">
              ✓ {suggestedMgmtNo}
            </button>
          )}
          {/* IP 옆 [검색] - 등록 모드만 */}
          {!isEdit && isIpField && (
            <button type="button" onClick={checkAndProbeIp}
              disabled={ipChecking || probing || !value}
              className="btn-ghost text-[10px] whitespace-nowrap">
              {ipChecking || probing ? <RefreshCw size={11} className="animate-spin" /> : "🔍"}
              {ipChecking ? "검사중" : probing ? "수집중" : "IP 조사"}
            </button>
          )}
        </div>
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
            <h2 className="font-display font-semibold text-sm">
              {isEdit
                ? `${editItem?.관리번호 || ""} 수정`
                : `신규 ${kindLabel} 등록`}
            </h2>
            {schema && (
              <div className="text-[10px] text-muted">
                {fields.length}개 입력 필드 · 필수 {fields.filter((f: any) => f.required).length}개
                {autoFilled.size > 0 && <span className="ml-2 text-info">· 자동채움 {autoFilled.size}개</span>}
              </div>
            )}
          </div>
          <button type="button" onClick={onClose} className="btn-icon"><X size={14} /></button>
        </div>

        {/* 에러 메시지 - 모달 상단 고정 (절대 스크롤 안에 숨겨지지 않음) */}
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
            <div className="space-y-4">
              {/* IP 중복 경고 */}
              {ipDuplicate && (
                <div className="bg-danger/10 border border-danger/30 rounded p-2.5 text-xs">
                  <div className="font-semibold text-danger mb-1">
                    ⚠️ 이 IP는 이미 등록되어 있습니다
                  </div>
                  {ipDuplicate.matches.map((m: any, i: number) => (
                    <div key={i} className="text-text">
                      <span className="badge badge-red">{m.kind_label}</span>
                      <span className="ml-2 mono">{m.관리번호}</span>
                      <span className="ml-2">{m.이름}</span>
                      {m.운영유무 && <span className="ml-2 text-muted">({m.운영유무})</span>}
                      {m.matched_field && <span className="ml-2 text-[10px] text-muted">· 필드: {m.matched_field}</span>}
                    </div>
                  ))}
                  <div className="mt-1.5 text-[10px] text-muted">
                    같은 IP를 다시 등록하시려면 IP를 수정하거나, 이 경고를 무시하고 진행할 수 있습니다.
                  </div>
                </div>
              )}

              {/* 자동수집 결과 요약 */}
              {probeResult && probeResult.ok && !ipDuplicate && (
                <div className="bg-success/10 border border-success/30 rounded p-2.5 text-xs">
                  <div className="font-semibold text-success mb-1">
                    ✅ IP 조사 완료 — 자동 채움 {autoFilled.size}개
                  </div>
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 mt-1.5">
                    <SummaryItem label="응답" value={probeResult.alive ? "✓ alive" : "✗ no response"} />
                    <SummaryItem label="역DNS" value={probeResult.rdns_hostname || "-"} />
                    <SummaryItem label="SNMP" value={probeResult.snmp_ok ? "✓ 응답" : "✗ 미응답"} />
                    <SummaryItem label="열린 포트" value={(probeResult.open_ports || []).length + "개"} />
                  </div>
                  {probeResult.open_services?.length > 0 && (
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {probeResult.open_services.map((p: any) => (
                        <span key={p.port} className="badge badge-blue mono text-[10px]">
                          {p.port}/{p.service}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* 기본 정보 (관리번호, IP, 운영, 담당팀, 위치) */}
              {primary.length > 0 && (
                <div>
                  <div className="text-[10px] font-semibold text-muted uppercase tracking-wider mb-1.5 pb-1 border-b border-border">
                    기본 정보
                  </div>
                  <div className="grid grid-cols-2 lg:grid-cols-3 gap-x-3 gap-y-2 text-xs">
                    {primary.map(renderField)}
                  </div>
                </div>
              )}

              {/* 상세 정보 */}
              {secondary.length > 0 && (
                <div>
                  <div className="text-[10px] font-semibold text-muted uppercase tracking-wider mb-1.5 pb-1 border-b border-border">
                    상세 정보
                  </div>
                  <div className="grid grid-cols-2 lg:grid-cols-3 gap-x-3 gap-y-2 text-xs">
                    {secondary.map(renderField)}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="px-4 py-2.5 border-t border-border flex justify-end gap-2">
          <button type="button" onClick={onClose} className="btn-ghost">취소</button>
          <button type="submit" className="btn-primary"
            disabled={loading || schemaLoading}>
            {loading
              ? (isEdit ? "수정 중..." : "등록 중...")
              : isEdit
                ? "수정 저장"
                : ipDuplicate ? "IP 중복 — 그래도 등록" : "등록"}
          </button>
        </div>
      </form>
    </div>
  );
}

function SummaryItem({ label, value }: { label: string; value: any }) {
  return (
    <div className="bg-surface border border-border rounded px-1.5 py-1">
      <div className="text-[9px] text-muted">{label}</div>
      <div className="text-[11px] font-medium truncate" title={String(value)}>{value}</div>
    </div>
  );
}
