/**
 * Query 튜너 - 개발자용 독립 SQL 튜닝 도구.
 *
 * v3.26.0_hotfix_023 (2026-05-14) 본부장님 "회심의 작품":
 *   개발자가 가장 많이 쓸 화면. SQL 을 직접 입력하거나 파일에서
 *   불러와 AI 튜닝을 받고, 결과를 복사/다운로드한다.
 *
 * 본부장님 본질:
 *   - 입력 | 결과 = 좌우 분할 (기본). 가운데 드래그 폭 조절바.
 *   - 좌우 <-> 상하 레이아웃 전환 (우상단 토글). 좁으면 자동 상하.
 *   - 상단 AI 엔진 선택: 등록 AI 드롭다운 + 직접 입력(URL/모델).
 *   - 통계정보 입력 시 더 정확한 튜닝 (수집 방법 안내 포함).
 *   - 결과 SQL 은 formatSql(hotfix_019)로 일관 포맷 + 복사 + 다운로드.
 *
 * backend: hotfix_022 의 /api/query-tuning/{tune-direct,ai-profiles,
 *          test-connection}.
 */
import { useEffect, useMemo, useRef, useState, useCallback } from "react";
import {
  Wand2, Copy, Check, Download, Upload, FileCode2,
  Plug, CircleCheck, CircleX, ChevronRight, ChevronDown,
  Columns2, Rows2, Loader2, Database, Sparkles,
  History, GitCompare, Trash2,
} from "lucide-react";
import api from "../../api/client";
import { formatSql, tokenizeSql, simpleDiffLines } from "../../utils/sqlUtils";

interface AiProfile {
  id: string;
  label: string;
  provider: string;
  url: string;
  model: string;
  timeout_sec: number;
  registered: boolean;
}

interface TuneResult {
  ok: boolean;
  tuned_sql?: string;
  explanation?: string;
  detected_issues?: string[];
  model?: string;
  duration_ms?: number;
  parse_mode?: string;
  verdict?: string;
  provider?: string;
  error?: string;
}

// ──────────────────────────────────────────────────────────────
// v3.26.0_hotfix_032 - 튜닝 이력
//   본부장님 요청: 튜닝을 반복하면 결과 위에 접이식 리스트로
//   쌓아, AI 모델별 차이를 비교할 수 있게 한다.
//   저장: localStorage (새로고침해도 유지).
// ──────────────────────────────────────────────────────────────
interface TuneHistoryItem {
  id: string;           // 고유 키 (timestamp 기반)
  seq: number;          // 사용자에게 보이는 번호 (#1, #2 ...)
  at: number;           // 튜닝 시각 (epoch ms)
  model: string;        // 사용한 AI 모델
  provider?: string;
  original_sql: string; // 튜닝 전 (입력) SQL
  tuned_sql: string;    // 튜닝 후 SQL
  explanation?: string;
  detected_issues?: string[];
  duration_ms?: number;
  parse_mode?: string;
  verdict?: string;
}

const HISTORY_KEY = "itops_query_tuning_history";
const HISTORY_MAX = 30;  // 너무 쌓이지 않도록 상한

function loadHistory(): TuneHistoryItem[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function saveHistory(items: TuneHistoryItem[]) {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(items.slice(0, HISTORY_MAX)));
  } catch {
    // localStorage 용량 초과 등 - 무시 (이력은 부가 기능)
  }
}

type Layout = "row" | "column";
type ConnState = "idle" | "testing" | "ok" | "fail";

const LS_LAYOUT = "queryTuner.layout";
const LS_SPLIT = "queryTuner.split";

// ──────────────────────────────────────────────────────────────
// v3.26.0_hotfix_033 - 통계정보 수집 SQL 을 입력 쿼리에 맞춰 생성
//   본부장님 요청: SQL 입력란에 쿼리를 붙여넣으면, 통계 안내의
//   테이블명('CRZT_DT_M' 자리)과 EXPLAIN PLAN 대상이 그 쿼리에
//   맞게 바뀌어, 그대로 복사 → DB 실행 → 결과 재붙여넣기가 된다.
// ──────────────────────────────────────────────────────────────

// SQL 에서 테이블명 추출 (FROM / JOIN 뒤). 스키마.테이블 → 테이블만.
function extractTableNames(sql: string): string[] {
  if (!sql || !sql.trim()) return [];
  const found: string[] = [];
  const seen = new Set<string>();
  // FROM 또는 JOIN 뒤의 식별자 (스키마.테이블, 별칭 무시)
  const re = /\b(?:FROM|JOIN)\s+([A-Za-z_][\w$]*(?:\.[A-Za-z_][\w$]*)?)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(sql)) !== null) {
    let name = m[1];
    if (name.includes(".")) name = name.split(".").pop() as string;
    const up = name.toUpperCase();
    // 서브쿼리 시작 '(' 등은 정규식상 안 잡히지만, 흔한 노이즈 방어
    if (up && !seen.has(up)) {
      seen.add(up);
      found.push(up);
    }
  }
  return found;
}

// 통계 수집 SQL 생성. table 없으면 플레이스홀더.
function buildStatGuide(tables: string[], userSql: string): string {
  const tbl = tables[0] || "YOUR_TABLE";
  const planQuery = userSql && userSql.trim()
    ? userSql.trim()
    : "<쿼리>";
  return `-- 테이블 통계
SELECT table_name, num_rows, blocks, last_analyzed
FROM   user_tables
WHERE  table_name = '${tbl}';

-- 컬럼 카디널리티
SELECT column_name, num_distinct, num_nulls, density
FROM   user_tab_col_statistics
WHERE  table_name = '${tbl}';

-- 인덱스 분포
SELECT i.index_name, c.column_name, i.distinct_keys, i.clustering_factor
FROM   user_indexes i
JOIN   user_ind_columns c USING (index_name)
WHERE  i.table_name = '${tbl}';

-- 실행계획 (선택)
EXPLAIN PLAN FOR
${planQuery};
SELECT * FROM TABLE(DBMS_XPLAN.DISPLAY);`;
}

export default function QueryTuner() {
  // ── AI 엔진 ──
  const [profiles, setProfiles] = useState<AiProfile[]>([]);
  const [aiMode, setAiMode] = useState<"registered" | "custom">("registered");
  const [selectedId, setSelectedId] = useState<string>("");
  const [customUrl, setCustomUrl] = useState("http://localhost:11434");
  const [customModel, setCustomModel] = useState("qwen2.5-coder:7b");
  const [conn, setConn] = useState<ConnState>("idle");
  const [connMsg, setConnMsg] = useState("");

  // ── 입력 ──
  const [sql, setSql] = useState("");
  const [statistics, setStatistics] = useState("");
  const [statOpen, setStatOpen] = useState(false);
  // v3.26.0_hotfix_033 - 입력 SQL 에서 테이블명 추출 → 통계 안내 동적 생성
  const statTables = useMemo(() => extractTableNames(sql), [sql]);
  const statGuide = useMemo(
    () => buildStatGuide(statTables, sql),
    [statTables, sql]
  );
  const [statGuideCopied, setStatGuideCopied] = useState(false);

  // ── 결과 ──
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<TuneResult | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [copied, setCopied] = useState(false);

  // v3.26.0_hotfix_032 - 튜닝 이력 (localStorage)
  const [history, setHistory] = useState<TuneHistoryItem[]>(() => loadHistory());
  const [selectedHistId, setSelectedHistId] = useState<string>("");
  const [historyOpen, setHistoryOpen] = useState(true);
  // 현재 선택된 이력 항목 (없으면 null)
  const selectedHist = useMemo(
    () => history.find((h) => h.id === selectedHistId) || null,
    [history, selectedHistId]
  );

  // ── 레이아웃 ──
  const [layout, setLayout] = useState<Layout>(
    () => (localStorage.getItem(LS_LAYOUT) as Layout) || "row"
  );
  const [split, setSplit] = useState<number>(() => {
    const v = parseFloat(localStorage.getItem(LS_SPLIT) || "50");
    return isNaN(v) ? 50 : v;
  });
  const [autoColumn, setAutoColumn] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef(false);

  // 등록 AI 프로필 로드
  useEffect(() => {
    api.get("/query-tuning/ai-profiles")
      .then((r) => {
        const list: AiProfile[] = r.data?.profiles || [];
        setProfiles(list);
        if (list.length > 0) setSelectedId(list[0].id);
      })
      .catch(() => setProfiles([]));
  }, []);

  // 좁은 화면 자동 상하
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const e of entries) setAutoColumn(e.contentRect.width < 900);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => { localStorage.setItem(LS_LAYOUT, layout); }, [layout]);
  useEffect(() => { localStorage.setItem(LS_SPLIT, String(split)); }, [split]);

  // 경과 시간 타이머
  useEffect(() => {
    if (!running) return;
    const t0 = Date.now();
    setElapsed(0);
    const id = setInterval(() => setElapsed(Math.floor((Date.now() - t0) / 1000)), 1000);
    return () => clearInterval(id);
  }, [running]);

  const effectiveLayout: Layout = autoColumn ? "column" : layout;

  // splitter 드래그
  const onDragStart = useCallback(() => { draggingRef.current = true; }, []);
  useEffect(() => {
    function move(e: MouseEvent) {
      if (!draggingRef.current || !wrapRef.current) return;
      const r = wrapRef.current.getBoundingClientRect();
      let pct: number;
      if (effectiveLayout === "row") {
        pct = ((e.clientX - r.left) / r.width) * 100;
      } else {
        pct = ((e.clientY - r.top) / r.height) * 100;
      }
      setSplit(Math.min(80, Math.max(20, pct)));
    }
    function up() { draggingRef.current = false; }
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
    return () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
    };
  }, [effectiveLayout]);

  // 현재 선택된 AI override
  function currentOverride() {
    if (aiMode === "custom") {
      return { provider: "ollama", url: customUrl.trim(), model: customModel.trim(), timeout_sec: 180 };
    }
    const p = profiles.find((x) => x.id === selectedId);
    if (p) return { provider: p.provider, url: p.url, model: p.model, timeout_sec: p.timeout_sec };
    return null;
  }

  async function handleTestConnection() {
    setConn("testing");
    setConnMsg("");
    try {
      const ov = currentOverride();
      const { data } = await api.post("/query-tuning/test-connection", ov || {});
      if (data?.ok) {
        setConn("ok");
        setConnMsg(data.model_available === false
          ? `연결됨 (모델 ${data.configured_model} 미설치)`
          : `연결됨 · ${data.configured_model || data.model || ""}`);
      } else {
        setConn("fail");
        setConnMsg(data?.error || "연결 실패");
      }
    } catch (e: any) {
      setConn("fail");
      setConnMsg(e?.response?.data?.detail || "연결 실패");
    }
  }

  async function handleTune() {
    if (!sql.trim()) return;
    setRunning(true);
    setResult(null);
    try {
      const body: any = { sql, statistics: statistics.trim() || null };
      const ov = currentOverride();
      if (ov && (aiMode === "custom")) body.ai_override = ov;
      else if (ov && aiMode === "registered") {
        // 등록 AI 도 명시 전달 - 선택한 프로필 그대로
        body.ai_override = ov;
      }
      const { data } = await api.post("/query-tuning/tune-direct", body);
      setResult(data);

      // v3.26.0_hotfix_032 - 성공한 튜닝을 이력에 기록
      if (data && data.ok && data.tuned_sql) {
        const ov = currentOverride();
        const item: TuneHistoryItem = {
          id: `t_${Date.now()}`,
          seq: (history[0]?.seq ?? 0) + 1,  // 가장 최근 seq + 1
          at: Date.now(),
          model: data.model || ov?.model || "(unknown)",
          provider: data.provider || ov?.provider,
          original_sql: sql,               // 튜닝 전 입력 SQL
          tuned_sql: data.tuned_sql,
          explanation: data.explanation,
          detected_issues: data.detected_issues,
          duration_ms: data.duration_ms,
          parse_mode: data.parse_mode,
          verdict: data.verdict,
        };
        const next = [item, ...history];   // 최신이 맨 앞
        setHistory(next);
        saveHistory(next);
        setSelectedHistId(item.id);        // 방금 튜닝을 선택 상태로
      }
    } catch (e: any) {
      setResult({ ok: false, error: e?.response?.data?.detail || "튜닝 요청 실패" });
    } finally {
      setRunning(false);
    }
  }

  // v3.26.0_hotfix_032 - 이력 전체 삭제
  function clearHistory() {
    if (!confirm("튜닝 이력을 모두 삭제하시겠습니까?")) return;
    setHistory([]);
    saveHistory([]);
    setSelectedHistId("");
  }

  function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (!f) return;
    const reader = new FileReader();
    reader.onload = () => setSql(String(reader.result || ""));
    reader.readAsText(f);
    e.target.value = "";
  }

  // v3.26.0_hotfix_032 - 표시는 "선택된 이력 항목" 기준
  //   방금 튜닝하면 그 항목이 선택되고, 과거 항목을 클릭하면
  //   그 항목으로 전환된다.
  const tunedFormatted = useMemo(
    () => (selectedHist?.tuned_sql ? formatSql(selectedHist.tuned_sql) : ""),
    [selectedHist]
  );
  const originalFormatted = useMemo(
    () => (selectedHist?.original_sql ? formatSql(selectedHist.original_sql) : ""),
    [selectedHist]
  );
  // 전·후 라인 diff (자산 재사용: sqlUtils.simpleDiffLines)
  const diff = useMemo(
    () =>
      selectedHist
        ? simpleDiffLines(originalFormatted, tunedFormatted)
        : { left: [], right: [] },
    [selectedHist, originalFormatted, tunedFormatted]
  );

  async function handleCopy() {
    if (!tunedFormatted) return;
    try {
      await navigator.clipboard.writeText(tunedFormatted);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = tunedFormatted;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand("copy"); } catch {}
      document.body.removeChild(ta);
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  }

  function handleDownload() {
    if (!tunedFormatted) return;
    const blob = new Blob([tunedFormatted], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `tuned_query_${Date.now()}.sql`;
    a.click();
    URL.revokeObjectURL(url);
  }

  // v3.26.0_hotfix_033 - 통계 수집 SQL 을 클립보드로 복사
  async function handleCopyStatGuide() {
    try {
      await navigator.clipboard.writeText(statGuide);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = statGuide;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand("copy"); } catch {}
      document.body.removeChild(ta);
    }
    setStatGuideCopied(true);
    setTimeout(() => setStatGuideCopied(false), 1800);
  }

  return (
    <div className="space-y-3">
      {/* 헤더 */}
      <div>
        <p className="text-[10px] text-muted uppercase tracking-widest mb-1">IT개발</p>
        <h1 className="font-display font-bold text-base">Query 튜너</h1>
        <p className="text-muted text-xs mt-0.5">
          SQL 을 입력하거나 파일에서 불러와 AI 튜닝 · 통계정보를 넣으면 더 정확합니다
        </p>
      </div>

      {/* AI 엔진 바 */}
      <div className="card p-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[10px] font-bold uppercase tracking-wider text-muted">AI 엔진</span>

          <div className="flex items-center gap-1 text-[11px]">
            <button
              onClick={() => { setAiMode("registered"); setConn("idle"); }}
              className="px-2 py-1 rounded border transition-colors"
              style={{
                background: aiMode === "registered" ? "rgb(13 148 136)" : "transparent",
                color: aiMode === "registered" ? "white" : "rgb(var(--c-muted))",
                borderColor: aiMode === "registered" ? "rgb(13 148 136)" : "rgb(var(--c-border))",
              }}
            >등록된 AI</button>
            <button
              onClick={() => { setAiMode("custom"); setConn("idle"); }}
              className="px-2 py-1 rounded border transition-colors"
              style={{
                background: aiMode === "custom" ? "rgb(13 148 136)" : "transparent",
                color: aiMode === "custom" ? "white" : "rgb(var(--c-muted))",
                borderColor: aiMode === "custom" ? "rgb(13 148 136)" : "rgb(var(--c-border))",
              }}
            >직접 입력</button>
          </div>

          {aiMode === "registered" ? (
            <select
              value={selectedId}
              onChange={(e) => { setSelectedId(e.target.value); setConn("idle"); }}
              className="input text-[11px]"
              style={{ width: "auto", minWidth: 220 }}
            >
              {profiles.length === 0 && <option value="">등록된 AI 없음 — 직접 입력 사용</option>}
              {profiles.map((p) => (
                <option key={p.id} value={p.id}>{p.label}</option>
              ))}
            </select>
          ) : (
            <>
              <input
                value={customUrl}
                onChange={(e) => { setCustomUrl(e.target.value); setConn("idle"); }}
                placeholder="http://서버:11434"
                className="input text-[11px] mono"
                style={{ width: 200 }}
              />
              <input
                value={customModel}
                onChange={(e) => { setCustomModel(e.target.value); setConn("idle"); }}
                placeholder="모델명 (qwen2.5-coder:7b)"
                className="input text-[11px] mono"
                style={{ width: 200 }}
              />
            </>
          )}

          <button
            onClick={handleTestConnection}
            disabled={conn === "testing"}
            className="btn-ghost text-[11px] flex items-center gap-1"
          >
            {conn === "testing"
              ? <Loader2 size={12} className="animate-spin" />
              : <Plug size={12} />}
            연결 테스트
          </button>

          {conn === "ok" && (
            <span className="flex items-center gap-1 text-[10px] text-success">
              <CircleCheck size={12} />{connMsg}
            </span>
          )}
          {conn === "fail" && (
            <span className="flex items-center gap-1 text-[10px] text-danger">
              <CircleX size={12} />{connMsg}
            </span>
          )}
        </div>
      </div>

      {/* 레이아웃 안내 + 토글 */}
      <div className="flex items-center justify-between">
        <span className="text-[10px] text-muted">
          가운데 바를 끌어 크기를 조절하고, 오른쪽 버튼으로 좌우·상하 배치를 전환할 수 있습니다
          {autoColumn && " · 화면이 좁아 상하로 자동 배치됨"}
        </span>
        <div className="flex items-center gap-1">
          <button
            onClick={() => setLayout("row")}
            disabled={autoColumn}
            className="p-1 rounded border transition-colors"
            title="좌우 배치"
            style={{
              background: effectiveLayout === "row" ? "rgb(13 148 136)" : "transparent",
              color: effectiveLayout === "row" ? "white" : "rgb(var(--c-muted))",
              borderColor: "rgb(var(--c-border))",
              opacity: autoColumn ? 0.4 : 1,
            }}
          ><Columns2 size={13} /></button>
          <button
            onClick={() => setLayout("column")}
            disabled={autoColumn}
            className="p-1 rounded border transition-colors"
            title="상하 배치"
            style={{
              background: effectiveLayout === "column" ? "rgb(13 148 136)" : "transparent",
              color: effectiveLayout === "column" ? "white" : "rgb(var(--c-muted))",
              borderColor: "rgb(var(--c-border))",
              opacity: autoColumn ? 0.4 : 1,
            }}
          ><Rows2 size={13} /></button>
        </div>
      </div>

      {/* 입력 | 결과 분할 영역 */}
      <div
        ref={wrapRef}
        className="flex"
        style={{
          flexDirection: effectiveLayout === "row" ? "row" : "column",
          minHeight: 460,
          gap: 0,
        }}
      >
        {/* ── 입력 패널 ── */}
        <div
          className="flex flex-col min-h-0"
          style={{ flexBasis: `${split}%`, flexGrow: 0, flexShrink: 0, minWidth: 0 }}
        >
          <div className="card p-3 flex-1 flex flex-col min-h-0">
            <div className="flex items-center gap-2 mb-2">
              <FileCode2 size={13} className="text-muted" />
              <span className="text-xs font-bold uppercase tracking-wider">SQL 입력</span>
              <label className="ml-auto btn-ghost text-[10px] flex items-center gap-1 cursor-pointer">
                <Upload size={11} />.sql 파일
                <input type="file" accept=".sql,.txt" onChange={handleFile} className="hidden" />
              </label>
            </div>

            <textarea
              value={sql}
              onChange={(e) => setSql(e.target.value)}
              placeholder="튜닝할 SQL 을 붙여넣으세요"
              spellCheck={false}
              className="input mono text-[11px] flex-1 min-h-[160px]"
              style={{ resize: "none", lineHeight: 1.6 }}
            />

            {/* 통계정보 접이식 */}
            <div className="mt-2 border border-border/60 rounded overflow-hidden">
              <button
                onClick={() => setStatOpen((v) => !v)}
                className="w-full flex items-center gap-1.5 px-2 py-1.5 text-[11px] hover:bg-surface2/50 transition-colors"
              >
                {statOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                <Database size={11} className="text-muted" />
                <span className="font-semibold">통계정보 추가</span>
                <span className="text-[10px] text-muted">(선택) — 넣으면 더 정확한 튜닝</span>
              </button>
              {statOpen && (
                <div className="p-2 border-t border-border/60 space-y-1.5">
                  <div className="text-[10px] text-muted leading-relaxed">
                    아래 SQL 을 DB 에서 실행한 결과를 붙여넣으면, AI 가 테이블 행수·카디널리티·
                    인덱스 분포를 근거로 더 정확히 튜닝합니다.
                  </div>

                  {/* v3.26.0_hotfix_033 - 입력 쿼리에 맞춘 통계 수집 SQL */}
                  <div className="flex items-center gap-1.5 text-[9px]">
                    {statTables.length > 0 ? (
                      <span className="text-muted">
                        대상 테이블:{" "}
                        {statTables.map((t) => (
                          <code key={t} className="mono text-info bg-info/10 rounded px-1 mr-1">{t}</code>
                        ))}
                        {statTables.length > 1 && (
                          <span className="text-muted">— 첫 테이블 기준, 나머지는 테이블명만 바꿔 실행</span>
                        )}
                      </span>
                    ) : (
                      <span className="text-warning">
                        SQL 입력란에 쿼리를 넣으면 테이블명이 자동 반영됩니다
                      </span>
                    )}
                    <button
                      onClick={handleCopyStatGuide}
                      className="btn-ghost text-[9px] flex items-center gap-0.5 ml-auto"
                      title="통계 수집 SQL 전체 복사"
                    >
                      {statGuideCopied
                        ? <><Check size={10} className="text-success" />복사됨</>
                        : <><Copy size={10} />SQL 복사</>}
                    </button>
                  </div>
                  <pre className="text-[9px] mono bg-surface2/50 rounded p-2 overflow-x-auto whitespace-pre text-muted leading-relaxed">{statGuide}</pre>

                  <div className="text-[9px] text-muted">
                    위 SQL 복사 → DB 에서 실행 → 결과를 아래에 그대로 붙여넣기
                  </div>
                  <textarea
                    value={statistics}
                    onChange={(e) => setStatistics(e.target.value)}
                    placeholder="통계정보 수집 결과를 여기에 붙여넣으세요"
                    spellCheck={false}
                    className="input mono text-[10px] w-full min-h-[80px]"
                    style={{ resize: "vertical", lineHeight: 1.5 }}
                  />
                </div>
              )}
            </div>

            <button
              onClick={handleTune}
              disabled={running || !sql.trim()}
              className="btn-primary mt-2 flex items-center justify-center gap-1.5 text-xs"
            >
              {running
                ? <><Loader2 size={14} className="animate-spin" />튜닝 중… {elapsed}초</>
                : <><Wand2 size={14} />튜닝 실행</>}
            </button>
          </div>
        </div>

        {/* ── splitter ── */}
        <div
          onMouseDown={onDragStart}
          className="shrink-0 flex items-center justify-center group"
          style={{
            cursor: effectiveLayout === "row" ? "col-resize" : "row-resize",
            width: effectiveLayout === "row" ? 10 : "auto",
            height: effectiveLayout === "row" ? "auto" : 10,
          }}
          title="드래그하여 크기 조절"
        >
          <div
            className="bg-border group-hover:bg-brand transition-colors rounded-full"
            style={{
              width: effectiveLayout === "row" ? 3 : 36,
              height: effectiveLayout === "row" ? 36 : 3,
            }}
          />
        </div>

        {/* ── 결과 패널 (v3.26.0_hotfix_032: 이력 + 전후 비교) ── */}
        <div
          className="flex flex-col min-h-0"
          style={{ flexBasis: `${100 - split}%`, flexGrow: 1, flexShrink: 1, minWidth: 0 }}
        >
          <div className="card p-3 flex-1 flex flex-col min-h-0">
            <div className="flex items-center gap-2 mb-2">
              <Sparkles size={13} className="text-muted" />
              <span className="text-xs font-bold uppercase tracking-wider">튜닝 결과</span>
            </div>

            <div className="flex-1 min-h-[160px] overflow-auto space-y-2">
              {/* 진행/대기/실패 상태 */}
              {running && (
                <div className="py-8 flex flex-col items-center justify-center gap-2 text-[11px] text-muted">
                  <Loader2 size={20} className="animate-spin text-brand" />
                  AI 튜닝 중… {elapsed}초
                </div>
              )}
              {!running && result && !result.ok && (
                <div className="text-[11px] text-danger bg-danger/10 rounded p-3 leading-relaxed">
                  <div className="font-bold mb-1">튜닝 실패</div>
                  {result.error}
                </div>
              )}
              {!running && history.length === 0 && !result && (
                <div className="py-8 flex items-center justify-center text-[11px] text-muted">
                  SQL 을 입력하고 [튜닝 실행] 을 누르세요
                </div>
              )}

              {/* [상단] 튜닝 이력 - 접이식 */}
              {history.length > 0 && (
                <div className="border border-border/40 rounded overflow-hidden">
                  <button
                    onClick={() => setHistoryOpen((v) => !v)}
                    className="w-full flex items-center gap-1.5 px-2 py-1.5 bg-surface2/40 hover:bg-surface2/70 transition-colors"
                  >
                    {historyOpen
                      ? <ChevronDown size={13} className="text-muted" />
                      : <ChevronRight size={13} className="text-muted" />}
                    <History size={12} className="text-info" />
                    <span className="text-[11px] font-semibold">튜닝 이력</span>
                    <span className="text-[9px] text-muted">{history.length}건 · AI 모델별 비교</span>
                    <span
                      onClick={(e) => { e.stopPropagation(); clearHistory(); }}
                      className="ml-auto btn-ghost px-1 text-muted hover:text-danger"
                      title="이력 전체 삭제"
                    >
                      <Trash2 size={11} />
                    </span>
                  </button>

                  {historyOpen && (
                    <div className="p-1.5 flex flex-col gap-1 max-h-[180px] overflow-auto">
                      {history.map((h) => {
                        const sel = h.id === selectedHistId;
                        return (
                          <button
                            key={h.id}
                            onClick={() => setSelectedHistId(h.id)}
                            className={`flex items-center gap-2 px-2 py-1.5 rounded text-left transition-colors ${
                              sel
                                ? "border border-brand bg-brand/5"
                                : "border border-border/40 hover:bg-surface2/40"
                            }`}
                          >
                            {sel
                              ? <CircleCheck size={12} className="text-brand flex-shrink-0" />
                              : <div className="w-3 h-3 rounded-full border border-border/60 flex-shrink-0" />}
                            <span className={`text-[10px] mono truncate ${sel ? "font-semibold text-brand" : "text-text"}`}>
                              {h.model}
                            </span>
                            <span className="text-[9px] text-muted whitespace-nowrap">
                              {fmtAgo(h.at)}
                              {h.duration_ms != null && ` · ${(h.duration_ms / 1000).toFixed(1)}초`}
                            </span>
                            <span className="ml-auto text-[9px] text-muted mono">#{h.seq}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* 선택된 이력 항목 표시 */}
              {selectedHist && (
                <>
                  {selectedHist.verdict === "unchanged" && (
                    <div className="text-[10px] text-info bg-info/10 rounded px-2 py-1">
                      원본과 동일 — 이미 잘 작성된 쿼리로 판단됨
                    </div>
                  )}

                  {/* [중단] 튜닝 후 SQL */}
                  <div className="border border-border/40 rounded overflow-hidden">
                    <div className="flex items-center gap-1 px-2 py-0.5 bg-surface2 border-b border-border/40">
                      <span className="text-[9px] text-muted">
                        튜닝 후 SQL · #{selectedHist.seq} {selectedHist.model}
                      </span>
                      <span className="ml-auto flex items-center gap-1">
                        <button onClick={handleCopy} className="btn-ghost text-[9px] flex items-center gap-0.5">
                          {copied ? <><Check size={10} className="text-success" />복사됨</> : <><Copy size={10} />복사</>}
                        </button>
                        <button onClick={handleDownload} className="btn-ghost text-[9px] flex items-center gap-0.5">
                          <Download size={10} />다운로드
                        </button>
                      </span>
                    </div>
                    <div className="bg-surface2/20 overflow-auto" style={{ maxHeight: 280 }}>
                      {tunedFormatted.split("\n").map((line, idx) => (
                        <SqlLine key={idx} text={line} />
                      ))}
                    </div>
                  </div>

                  {/* [하단] 전·후 개선점 */}
                  <div className="border border-border/40 rounded overflow-hidden">
                    <div className="flex items-center gap-1 px-2 py-0.5 bg-surface2 border-b border-border/40">
                      <GitCompare size={11} className="text-success" />
                      <span className="text-[9px] font-semibold">전 · 후 개선점</span>
                      <span className="text-[9px] text-muted">바뀐 줄 강조</span>
                    </div>

                    {/* 원본 | 튜닝 좌우 (바뀐 줄 색 강조) */}
                    <div className="grid grid-cols-2 gap-px bg-border/30">
                      <DiffPane title="BEFORE (원본)" lines={diff.left} side="left" />
                      <DiffPane title="AFTER (튜닝)" lines={diff.right} side="right" />
                    </div>

                    {/* AI 설명 */}
                    {selectedHist.explanation && (
                      <div className="text-[10px] leading-relaxed bg-surface2/30 p-2 border-t border-border/40">
                        <span className="font-bold text-warning">개선 설명 </span>
                        <span className="whitespace-pre-wrap">{selectedHist.explanation}</span>
                      </div>
                    )}

                    {/* 메타 */}
                    <div className="flex flex-wrap gap-2 text-[9px] text-muted px-2 py-1 border-t border-border/40">
                      <span className="mono">모델 {selectedHist.model}</span>
                      {selectedHist.duration_ms != null && (
                        <span>소요 {(selectedHist.duration_ms / 1000).toFixed(1)}초</span>
                      )}
                      {selectedHist.parse_mode && <span>파싱 {selectedHist.parse_mode}</span>}
                      {selectedHist.detected_issues && selectedHist.detected_issues.length > 0 && (
                        <span>감지 이슈: {selectedHist.detected_issues.join(", ")}</span>
                      )}
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

// 키워드 하이라이트 한 줄
function SqlLine({ text }: { text: string }) {
  const indentMatch = text.match(/^( *)/);
  const indent = indentMatch ? indentMatch[1] : "";
  const body = text.slice(indent.length);
  const tokens = tokenizeSql(body);
  if (!body) return <div style={{ height: 12 }} />;
  return (
    <div className="px-2 py-0.5 mono text-[11px] whitespace-pre-wrap break-all leading-relaxed">
      <span style={{ whiteSpace: "pre" }}>{indent}</span>
      {tokens.map((t, i) => (
        <span key={i} style={t.isKeyword ? { color: "rgb(79 70 229)", fontWeight: 600 } : undefined}>
          {t.text}
        </span>
      ))}
    </div>
  );
}

// v3.26.0_hotfix_032 - 전/후 한쪽 패널 (바뀐 줄 색 강조)
//   left  = 원본 → removed(삭제된 줄) 빨강 배경
//   right = 튜닝 → added(추가/변경된 줄) 초록 배경
function DiffPane({
  title, lines, side,
}: {
  title: string;
  lines: { type: "same" | "removed" | "added"; text: string; lineNo: number }[];
  side: "left" | "right";
}) {
  return (
    <div className="bg-surface2/20 overflow-auto" style={{ maxHeight: 260 }}>
      <div className="text-[9px] text-muted px-2 py-0.5 sticky top-0 bg-surface2 border-b border-border/40">
        {title}
      </div>
      {lines.length === 0 && (
        <div className="px-2 py-2 text-[10px] text-muted">(내용 없음)</div>
      )}
      {lines.map((ln, idx) => {
        const changed = side === "left" ? ln.type === "removed" : ln.type === "added";
        const bg = changed
          ? side === "left"
            ? "rgb(220 38 38 / 0.10)"
            : "rgb(13 148 136 / 0.12)"
          : undefined;
        const mark = changed ? (side === "left" ? "-" : "+") : " ";
        const markColor = side === "left" ? "rgb(220 38 38)" : "rgb(13 148 136)";
        return (
          <div
            key={idx}
            className="mono text-[11px] whitespace-pre-wrap break-all leading-relaxed flex"
            style={{ background: bg }}
          >
            <span
              className="px-1 select-none flex-shrink-0"
              style={{ color: changed ? markColor : "rgb(var(--c-muted))", fontWeight: changed ? 700 : 400 }}
            >
              {mark}
            </span>
            <span className="px-1">{ln.text || "\u00A0"}</span>
          </div>
        );
      })}
    </div>
  );
}

// v3.26.0_hotfix_032 - 상대 시각 ("방금", "3분 전", "2시간 전")
function fmtAgo(at: number): string {
  const diff = Date.now() - at;
  const sec = Math.floor(diff / 1000);
  if (sec < 10) return "방금";
  if (sec < 60) return `${sec}초 전`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}분 전`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}시간 전`;
  const d = new Date(at);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}
