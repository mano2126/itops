/**
 * v0.99 - DEVON 사전 (Tobe용어/Tobe코드/Tobe단어/도메인) import 화면.
 *
 * 운영 코딩 규칙: 기존 DEVON 분석기가 사용하던 .dat 사전 파일을
 * 그대로 import하면 디버그 로그 분석 시 변수명/코드값 자동 한글화.
 *
 * 형식 (탭 구분):
 *   TERM/WORD/DOMAIN: en_key\tkr_value
 *   CODE:             en_key\tcode_value\tkr_value
 */
import { useState, useEffect, useCallback } from "react";
import {
  Upload, BookOpen, Trash2, Search, RefreshCw, AlertTriangle, FileText
} from "lucide-react";
import api from "../../api/client";
import { useApp } from "../../store";
import { useFileDrop } from "../../hooks/useFileDrop";
import UploadHistoryPanel from "../../components/UploadHistoryPanel";  // v3.26.0_hotfix_027

const CATEGORIES = [
  { key: "TERM",   label: "용어",   desc: "영문 약어 → 한글 (rspCd → 응답코드)", color: "rgb(13 148 136)" },
  { key: "WORD",   label: "단어",   desc: "영문 단어 → 한글 (amt → 금액)", color: "rgb(37 99 235)" },
  { key: "CODE",   label: "코드",   desc: "변수+코드값 → 한글 (rsp_cd, NAFW000001 → 정상)", color: "rgb(168 85 247)" },
  { key: "DOMAIN", label: "도메인", desc: "표준 영문 (amt_v10 → amt)", color: "rgb(217 119 6)" },
];

export default function DebugDictionary() {
  const { user } = useApp();
  const [stats, setStats] = useState<any>(null);
  const [items, setItems] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [category, setCategory] = useState<string>("TERM");
  const [q, setQ] = useState("");
  const [loading, setLoading] = useState(false);
  
  const loadStats = useCallback(async () => {
    try {
      const { data } = await api.get(`/debug-dict/stats?_=${Date.now()}`);
      setStats(data);
    } catch {}
  }, []);
  
  const loadList = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await api.get(`/debug-dict?category=${category}&q=${encodeURIComponent(q)}&page=${page}&page_size=50&_=${Date.now()}`);
      setItems(data.items || []);
      setTotal(data.total || 0);
    } catch {}
    finally { setLoading(false); }
  }, [category, q, page]);
  
  useEffect(() => { loadStats(); }, [loadStats]);
  useEffect(() => { loadList(); }, [loadList]);
  
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <BookOpen size={16} className="text-brand" />
        <h1 className="font-display font-bold text-lg">디버그 사전</h1>
        <span className="text-muted text-[11px]">DEVON 분석기 Tobe용어/Tobe코드 흡수 - 변수/코드값 한글화</span>
      </div>
      
      {/* 카테고리 통계 */}
      <div className="grid grid-cols-4 gap-2">
        {CATEGORIES.map(c => (
          <button key={c.key}
            onClick={() => { setCategory(c.key); setPage(1); }}
            className={`card p-3 text-left transition-colors ${category === c.key ? "ring-2 ring-brand" : "hover:bg-surface2/50"}`}>
            <div className="flex items-center gap-2 mb-0.5">
              <span className="font-bold" style={{ color: c.color }}>{c.label}</span>
              <span className="text-muted text-[10px]">{c.key}</span>
            </div>
            <div className="text-2xl font-bold tabular-nums">
              {stats?.by_category?.[c.key]?.toLocaleString() || 0}
            </div>
            <div className="text-[10px] text-muted">{c.desc}</div>
          </button>
        ))}
      </div>
      
      {/* import + 검색 */}
      <div className="grid grid-cols-1 lg:grid-cols-[400px_1fr] gap-3">
        <ImportPanel category={category} onDone={() => { loadStats(); loadList(); }} isAdmin={user?.role === "ADMIN"} />
        
        <div className="card overflow-hidden flex flex-col" style={{ minHeight: 480 }}>
          <div className="px-3 py-2 border-b border-border bg-surface2/30 flex items-center gap-2">
            <span className="font-bold text-[12px]">{CATEGORIES.find(c => c.key === category)?.label} 사전 ({total}건)</span>
            <div className="flex-1 relative ml-3">
              <Search size={11} className="absolute left-2 top-1/2 -translate-y-1/2 text-muted" />
              <input value={q} onChange={e => { setQ(e.target.value); setPage(1); }}
                placeholder="영문/한글/코드값 검색"
                className="input w-full pl-7 text-[11px]" />
            </div>
            <button onClick={loadList} className="btn-ghost px-1">
              <RefreshCw size={11} className={loading ? "animate-spin" : ""} />
            </button>
          </div>
          
          <div className="flex-1 overflow-y-auto">
            {items.length === 0 ? (
              <div className="text-center py-12 text-muted text-[11px]">
                <BookOpen size={24} className="mx-auto mb-2 opacity-40" />
                {q ? `"${q}" 검색 결과 없음` : `${CATEGORIES.find(c => c.key === category)?.label} 사전이 비어있습니다.`}
              </div>
            ) : (
              <table className="w-full text-[11px]">
                <thead className="sticky top-0 bg-surface2/50 backdrop-blur z-10">
                  <tr className="border-b border-border">
                    <th className="text-left py-1.5 px-2 font-bold">영문 키</th>
                    {category === "CODE" && <th className="text-left py-1.5 px-2 font-bold">코드값</th>}
                    <th className="text-left py-1.5 px-2 font-bold">한글</th>
                    <th className="text-left py-1.5 px-2 font-bold text-muted">출처</th>
                    <th className="w-8"></th>
                  </tr>
                </thead>
                <tbody>
                  {items.map(d => (
                    <tr key={d.id} className="border-b border-border/40 hover:bg-surface2/40">
                      <td className="py-1 px-2 mono">{d.en_key}</td>
                      {category === "CODE" && <td className="py-1 px-2 mono text-muted">{d.code_value}</td>}
                      <td className="py-1 px-2 font-semibold">{d.kr_value}</td>
                      <td className="py-1 px-2 text-muted text-[10px]">{d.source}</td>
                      <td className="py-1 px-2">
                        <button
                          onClick={async () => {
                            if (!confirm("삭제하시겠습니까?")) return;
                            await api.delete(`/debug-dict/${d.id}`);
                            loadList(); loadStats();
                          }}
                          className="text-danger hover:bg-danger/10 rounded p-0.5"
                          title="삭제">
                          <Trash2 size={10} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
          
          {total > 50 && (
            <div className="px-3 py-1.5 border-t border-border flex items-center justify-between text-[10px]">
              <span className="text-muted">{((page - 1) * 50 + 1)}-{Math.min(page * 50, total)} / {total}</span>
              <div className="flex gap-1">
                <button onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page === 1}
                  className="btn-ghost px-1.5 py-0.5 disabled:opacity-30">이전</button>
                <button onClick={() => setPage(p => p + 1)} disabled={page * 50 >= total}
                  className="btn-ghost px-1.5 py-0.5 disabled:opacity-30">다음</button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}


function ImportPanel({ category, onDone, isAdmin }: { category: string; onDone: () => void; isAdmin: boolean }) {
  const [file, setFile] = useState<File | null>(null);
  const [overwrite, setOverwrite] = useState(false);
  const [source, setSource] = useState("Tobe사전");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<any>(null);
  
  const { isDragging, dropProps } = useFileDrop({
    accept: [".dat", ".txt", ".tsv"],
    onFile: (f) => { setFile(f); setResult(null); },
  });
  
  async function doImport() {
    if (!file) return;
    setBusy(true); setResult(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("category", category);
      fd.append("source", source);
      fd.append("overwrite", String(overwrite));
      const { data } = await api.post("/debug-dict/import", fd, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      setResult(data);
      onDone();
    } catch (e: any) {
      alert("Import 실패: " + (e.response?.data?.detail || e.message));
    } finally {
      setBusy(false);
    }
  }
  
  async function clearCategory() {
    if (!confirm(`${category} 카테고리 전체를 삭제하시겠습니까?`)) return;
    try {
      const { data } = await api.delete(`/debug-dict/category/${category}`);
      alert(`${data.deleted}건 삭제됨`);
      onDone();
    } catch (e: any) {
      alert("삭제 실패: " + (e.response?.data?.detail || e.message));
    }
  }
  
  return (
    <div className="card overflow-hidden flex flex-col">
      <div className="px-3 py-2 border-b border-border bg-surface2/30">
        <span className="font-bold text-[12px]">사전 Import - {category}</span>
      </div>
      <div className="p-3 space-y-3">
        <div {...dropProps}
          className="border-2 border-dashed rounded-lg p-5 text-center transition-all"
          style={{
            borderColor: isDragging ? "rgb(13 148 136)" : "rgb(var(--c-border))",
            background: isDragging ? "rgb(13 148 136 / 0.06)" : "transparent",
          }}>
          <Upload size={28} className="mx-auto mb-2 transition-colors"
            style={{ color: isDragging ? "rgb(13 148 136)" : "rgb(var(--c-muted))" }} />
          <div className="text-[11px] mb-2" style={{ color: isDragging ? "rgb(13 148 136)" : "rgb(var(--c-muted))" }}>
            {isDragging ? "여기에 놓으세요" : ".dat / .txt 파일 드래그 또는 선택"}
          </div>
          <input type="file" accept=".dat,.txt,.tsv"
            onChange={e => { setFile(e.target.files?.[0] || null); setResult(null); }}
            className="block mx-auto text-[11px]" />
          {file && (
            <div className="mt-2 text-[11px]">
              <FileText size={11} className="inline mr-1 text-brand" />
              <span className="font-semibold">{file.name}</span>
              <span className="text-muted ml-2">({(file.size / 1024).toFixed(1)} KB)</span>
            </div>
          )}
        </div>
        
        <div className="space-y-2 text-[11px]">
          <div>
            <label className="text-muted block mb-1">출처 (source)</label>
            <input value={source} onChange={e => setSource(e.target.value)}
              placeholder="예: Tobe용어 / Tobe코드 / 수동입력"
              className="input w-full text-[11px]" />
          </div>
          <label className="flex items-center gap-1.5 cursor-pointer">
            <input type="checkbox" checked={overwrite} onChange={e => setOverwrite(e.target.checked)}
              className="cursor-pointer" />
            <span>덮어쓰기 (기존 항목 삭제 후 재입력)</span>
          </label>
        </div>
        
        <div className="flex gap-2">
          <button onClick={doImport} disabled={!file || busy}
            className="btn-primary flex-1 text-[11px]">
            {busy ? "Import 중..." : "Import 실행"}
          </button>
          {isAdmin && (
            <button onClick={clearCategory}
              className="btn-ghost text-danger text-[11px] flex items-center gap-1">
              <Trash2 size={11} /> 카테고리 비우기
            </button>
          )}
        </div>
        
        {result && (
          <div className="border border-border rounded p-2 bg-surface2/30 text-[11px]">
            <div className="flex items-center gap-1.5 font-semibold mb-1">
              {result.added > 0 ? "✅ Import 완료" : "⚠ 추가 없음"}
            </div>
            <div className="grid grid-cols-2 gap-x-3 gap-y-0.5 mono text-[10px]">
              <div><span className="text-muted">카테고리:</span> {result.category}</div>
              <div><span className="text-muted">추가/갱신:</span> <strong>{result.added}</strong></div>
              <div><span className="text-muted">스킵:</span> {result.skipped}</div>
            </div>
          </div>
        )}
        
        <div className="text-[10px] text-muted pt-2 border-t border-border/40">
          <div className="flex items-start gap-1.5">
            <AlertTriangle size={10} className="text-warning mt-0.5 flex-shrink-0" />
            <div>
              <strong>파일 형식</strong> (탭 구분):<br />
              {category === "CODE" ? (
                <code className="text-[10px]">en_key\tcode_value\tkr_value</code>
              ) : (
                <code className="text-[10px]">en_key\tkr_value</code>
              )}<br />
              인코딩: UTF-8 / CP949 / EUC-KR / UTF-16 자동 인식.
            </div>
          </div>
        </div>

        {/* v3.26.0_hotfix_027 - 최근 업로드 파일 목록 (받아서 수정 후 재업로드) */}
        <UploadHistoryPanel kind="debug_dict" refreshKey={result ? JSON.stringify(result) : "init"} />
      </div>
    </div>
  );
}
