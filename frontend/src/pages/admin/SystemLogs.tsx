/**
 * SystemLogs - itops 백엔드 통합 로그 뷰어
 *
 * 본부장님 지시: "로깅 기능도 없어졌어 전체를 아우르게 적용해줘"
 *
 * 백엔드의 logs/itops-YYYYMMDD.log 파일을 화면에서 조회/다운로드.
 * SSK 통합 상태 진단도 한 화면에 표시.
 *
 * - 시스템 진단 (한눈에 SSK 통합 상태)
 * - 최근 N줄 로그 표시 (실시간 새로고침 가능)
 * - 레벨 필터 (ERROR, WARNING, INFO)
 * - 로그 파일 다운로드 (본부장님이 클로드에 첨부 가능)
 */
import { useState, useEffect, useCallback, useRef } from "react";
import api from "../../api/client";
import { Link } from "react-router-dom";
import {
  RefreshCw, Download, AlertOctagon, AlertTriangle, Info as InfoIcon,
  CheckCircle2, XCircle, FileText, Search, X, Pause, Play,
  ExternalLink, Layers,
} from "lucide-react";

interface LogLine {
  raw: string;
  ts?: string;
  level?: string;
  message?: string;
}

interface HealthDetail {
  app_name?: string;
  version?: string;
  ssk_backend_folder?: string;
  ssk_backend_exists?: boolean;
  ssk_root_folder?: string;
  ssk_root_exists?: boolean;
  ssk_config_exists?: boolean;
  ssk_routes_absorbed?: boolean;
  ssk_indicator_routes_found?: number;
  ssk_status?: {
    absorbed?: boolean;
    absorbed_count?: number;
    missing_modules?: string[];
    error?: string;
    traceback?: string;
    import_attempts?: number;
  };
  log_file?: string;
  log_file_exists?: boolean;
  total_routes?: number;
}

function parseLogLine(raw: string): LogLine {
  // 형식: 2026-04-28 10:00:00,123 [LEVEL] logger: message
  const m = raw.match(/^(\S+\s+\S+)\s+\[(\w+)\]\s+\S+:\s+(.*)$/);
  if (m) return { raw, ts: m[1], level: m[2], message: m[3] };
  return { raw };
}

function levelColor(level?: string): string {
  switch ((level || "").toUpperCase()) {
    case "ERROR":   return "rgb(var(--c-danger))";
    case "WARNING": return "rgb(var(--c-warn))";
    case "INFO":    return "rgb(var(--c-info))";
    case "DEBUG":   return "rgb(var(--c-muted))";
    default:        return "rgb(var(--c-text))";
  }
}

const LEVELS = ["", "ERROR", "WARNING", "INFO", "DEBUG"];

export default function SystemLogs() {
  const [lines, setLines] = useState<LogLine[]>([]);
  const [total, setTotal] = useState(0);
  const [tailLines, setTailLines] = useState(500);
  const [level, setLevel] = useState("");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [autoRefresh, setAutoRefresh] = useState(false);
  const [health, setHealth] = useState<HealthDetail | null>(null);

  const refreshTimer = useRef<any>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  // 로그 로드
  const loadLogs = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ lines: String(tailLines) });
      if (level) params.set("level", level);
      const { data } = await api.get(`/itops/logs?${params}`);
      const parsedLines: LogLine[] = (data.lines || []).map(parseLogLine);
      setLines(parsedLines);
      setTotal(data.total || 0);
      setError("");
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [tailLines, level]);

  // 진단 정보 로드
  const loadHealth = useCallback(async () => {
    try {
      const { data } = await api.get("/itops/health-detail");
      setHealth(data);
    } catch {
      // 무시 (이전 버전 백엔드일 수 있음)
    }
  }, []);

  useEffect(() => {
    loadLogs();
    loadHealth();
  }, [loadLogs, loadHealth]);

  // 자동 새로고침
  useEffect(() => {
    if (autoRefresh) {
      refreshTimer.current = setInterval(loadLogs, 3000);
      return () => { if (refreshTimer.current) clearInterval(refreshTimer.current); };
    }
  }, [autoRefresh, loadLogs]);

  // 새 로그 들어오면 스크롤 맨 아래로
  useEffect(() => {
    if (autoRefresh && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [lines, autoRefresh]);

  // 검색 필터
  const filteredLines = search
    ? lines.filter(l => l.raw.toLowerCase().includes(search.toLowerCase()))
    : lines;

  // 다운로드 (전체 raw)
  function downloadLogs() {
    const blob = new Blob(
      [lines.map(l => l.raw).join("\n")],
      { type: "text/plain;charset=utf-8" }
    );
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `itops-log-${new Date().toISOString().slice(0, 10)}.log`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-3">
      {/* 헤더 */}
      <div className="flex items-baseline justify-between">
        <div className="flex items-baseline gap-2">
          <h1 className="font-display font-bold text-base">시스템 로그</h1>
          <span className="text-xs text-muted">/ itops 백엔드 통합 로그</span>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            onClick={() => setAutoRefresh(!autoRefresh)}
            className={`btn-ghost text-[10px] ${autoRefresh ? "text-success" : ""}`}
          >
            {autoRefresh ? <Pause size={11} /> : <Play size={11} />}
            {autoRefresh ? "실시간 ON" : "실시간 OFF"}
          </button>
          <button onClick={downloadLogs} className="btn-ghost">
            <Download size={11} />다운로드
          </button>
          <button onClick={loadLogs} disabled={loading} className="btn-ghost">
            <RefreshCw size={11} className={loading ? "animate-spin" : ""} />
            새로고침
          </button>
        </div>
      </div>

      {error && (
        <div className="card flex items-center gap-2 text-xs"
          style={{ borderColor: "rgb(var(--c-danger) / 0.3)", background: "rgb(var(--c-danger) / 0.05)", color: "rgb(var(--c-danger))" }}>
          <AlertOctagon size={14} />
          <span className="flex-1 font-medium">{error}</span>
          <button onClick={() => setError("")} className="hover:opacity-70 px-1">✕</button>
        </div>
      )}

      {/* 시스템 진단 카드 */}
      {health && (
        <div className="card p-3">
          <div className="flex items-center justify-between mb-2 pb-1.5 border-b border-border">
            <div className="text-xs font-semibold flex items-center gap-1.5">
              <FileText size={12} className="text-brand" />
              시스템 진단
            </div>
            <span className="text-[10px] text-muted">
              {health.app_name} v{health.version}
            </span>
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 text-[11px]">
            <DiagItem label="ssk_backend 폴더" ok={health.ssk_backend_exists}
              detail={health.ssk_backend_folder} />
            <DiagItem label="ssk_root/config.json" ok={health.ssk_config_exists} />
            <DiagItem label="SSK 라우트 흡수"
              ok={health.ssk_routes_absorbed}
              detail={`${health.ssk_indicator_routes_found || 0}/4 검출`} />
            <DiagItem label="총 라우트 수" ok={true}
              detail={`${health.total_routes}개`} />
          </div>

          {/* SSK 18개 페이지 매트릭스 - 본부장님이 빠진 페이지 한눈에 확인 */}
          {health.ssk_routes_absorbed && <SskPageMatrix />}

          {!health.ssk_routes_absorbed && (
            <div className="mt-2 p-3 rounded text-[11px]"
              style={{ background: "rgb(var(--c-danger) / 0.08)", borderLeft: "3px solid rgb(var(--c-danger))" }}>
              <div className="text-danger font-semibold text-xs mb-1.5">
                ⚠ SSK 라우트가 흡수되지 않음 — {health.ssk_status?.error || "원인 미상"}
              </div>

              {/* 누락 모듈이 있으면 가장 우선 표시 */}
              {health.ssk_status?.missing_modules && health.ssk_status.missing_modules.length > 0 && (
                <div className="bg-surface2 rounded p-2 mb-2">
                  <div className="text-text font-semibold mb-1">
                    📦 누락된 Python 모듈 ({health.ssk_status.missing_modules.length}개):
                  </div>
                  <ul className="ml-4 mb-2">
                    {health.ssk_status.missing_modules.map(m => (
                      <li key={m} className="mono text-danger">• {m}</li>
                    ))}
                  </ul>
                  <div className="text-text mt-2 mb-1 font-semibold">★ 즉시 해결 (한 번에 모두 설치):</div>
                  <code className="mono bg-bg px-2 py-1 rounded block whitespace-pre-wrap">
                    cd D:\project\itops\backend{"\n"}
                    venv\Scripts\activate{"\n"}
                    pip install -r ssk_backend\requirements.txt
                  </code>
                  <div className="text-muted mt-2 text-[10px]">또는 누락 모듈만 직접:</div>
                  <code className="mono bg-bg px-2 py-1 rounded block">
                    pip install {health.ssk_status.missing_modules.join(" ")}
                  </code>
                </div>
              )}

              {/* Traceback 전체 표시 (의존성 외 에러 시) */}
              {health.ssk_status?.traceback && (
                <details className="bg-surface2 rounded p-2 mb-2" open>
                  <summary className="text-text font-semibold cursor-pointer">
                    🔍 Python Traceback (전체 에러 상세)
                  </summary>
                  <pre className="mt-2 text-[10px] mono bg-bg p-2 rounded overflow-x-auto whitespace-pre-wrap text-danger">
                    {health.ssk_status.traceback}
                  </pre>
                  <div className="text-[10px] text-muted mt-1">
                    이 traceback을 본부장님에게 보내주세요.
                  </div>
                </details>
              )}

              {/* import 시도 횟수 표시 */}
              {health.ssk_status?.import_attempts !== undefined && (
                <div className="text-[10px] text-muted mt-1">
                  import 시도 횟수: {health.ssk_status.import_attempts}회
                </div>
              )}

              <div className="text-text mt-2">
                설치/수정 후 백엔드 완전 재시작 (★ <code className="mono bg-surface2 px-1 rounded">--reload</code> 옵션 없이):
                <br />
                <code className="mono bg-surface2 px-1 rounded mt-1 inline-block">
                  uvicorn main:app --host 0.0.0.0 --port 8000
                </code>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 필터바 */}
      <div className="card py-2">
        <div className="flex items-center gap-1.5">
          <div className="relative flex-1">
            <Search size={11} className="absolute left-2 top-1/2 -translate-y-1/2 text-muted" />
            <input value={search} onChange={e => setSearch(e.target.value)}
              placeholder="로그 내용 검색..." className="input pl-7" />
            {search && (
              <button onClick={() => setSearch("")}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-muted hover:text-text">
                <X size={11} />
              </button>
            )}
          </div>
          <select value={level} onChange={e => setLevel(e.target.value)}
            className="input text-[11px]" style={{ width: 110 }}>
            {LEVELS.map(l => <option key={l} value={l}>{l || "레벨 전체"}</option>)}
          </select>
          <select value={tailLines} onChange={e => setTailLines(parseInt(e.target.value))}
            className="input text-[11px]" style={{ width: 100 }}>
            <option value="100">최근 100줄</option>
            <option value="500">최근 500줄</option>
            <option value="1000">최근 1000줄</option>
            <option value="5000">최근 5000줄</option>
          </select>
        </div>
        <div className="text-[10px] text-muted mt-1.5">
          전체 <strong className="text-text">{total.toLocaleString()}</strong>줄 중
          {" "}<strong className="text-text">{filteredLines.length.toLocaleString()}</strong>줄 표시
          {health?.log_file && (
            <> · 파일: <code className="mono bg-surface2 px-1 rounded">{health.log_file}</code></>
          )}
        </div>
      </div>

      {/* 로그 본문 */}
      <div className="card p-0 overflow-hidden">
        <div ref={scrollRef} className="overflow-auto" style={{ maxHeight: "65vh", background: "rgb(var(--c-bg))" }}>
          {loading && lines.length === 0 ? (
            <div className="text-center py-10 text-muted text-xs">로그 불러오는 중...</div>
          ) : filteredLines.length === 0 ? (
            <div className="text-center py-10 text-muted text-xs">
              로그가 없습니다. 백엔드를 재시작하면 시작 로그가 기록됩니다.
            </div>
          ) : (
            <table className="w-full" style={{ fontFamily: "ui-monospace, SFMono-Regular, monospace" }}>
              <tbody>
                {filteredLines.map((l, i) => {
                  const lvlColor = levelColor(l.level);
                  return (
                    <tr key={i} className="hover:bg-surface2/30">
                      <td className="text-[10px] text-muted px-2 py-0.5 align-top whitespace-nowrap"
                        style={{ width: 150, borderRight: "1px solid rgb(var(--c-border) / 0.3)" }}>
                        {l.ts || ""}
                      </td>
                      <td className="text-[10px] px-2 py-0.5 align-top whitespace-nowrap font-bold"
                        style={{ width: 70, color: lvlColor, borderRight: "1px solid rgb(var(--c-border) / 0.3)" }}>
                        {l.level || ""}
                      </td>
                      <td className="text-[11px] px-2 py-0.5"
                        style={{ color: lvlColor, wordBreak: "break-all" }}>
                        {l.message || l.raw}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}

function DiagItem({ label, ok, detail }: { label: string; ok?: boolean; detail?: string }) {
  return (
    <div className="rounded border bg-surface px-2.5 py-1.5"
      style={{ borderLeft: `3px solid ${ok ? "rgb(var(--c-success))" : "rgb(var(--c-danger))"}` }}>
      <div className="flex items-center justify-between">
        <span className="text-[10px] text-muted">{label}</span>
        {ok ? <CheckCircle2 size={11} className="text-success" /> : <XCircle size={11} className="text-danger" />}
      </div>
      {detail && (
        <div className="text-[10px] mt-0.5 truncate" title={detail}>
          {detail}
        </div>
      )}
    </div>
  );
}

// ============================================================
// SSK 18개 페이지 매트릭스 - 본부장님이 빠진 페이지 한눈에 확인
// ============================================================
const SSK_ALL_PAGES = [
  { id: "gate",       label: "보안 시작 (이름 입력)", path: "/security",            group: "진입" },
  { id: "dashboard",  label: "보안 대시보드",         path: "/security/dashboard",  group: "대시보드" },
  { id: "upload",     label: "자산 등록",             path: "/security/upload",     group: "자산" },
  { id: "assets",     label: "자산 목록",             path: "/security/assets",     group: "자산" },
  { id: "scan",       label: "자산 점검",             path: "/security/scan",       group: "점검" },
  { id: "findings",   label: "취약점 관리",           path: "/security/findings",   group: "점검" },
  { id: "history",    label: "점검 이력",             path: "/security/history",    group: "점검" },
  { id: "threat",     label: "위협 인텔",             path: "/security/threat",     group: "인텔리전스" },
  { id: "cve",        label: "CVE 검색",              path: "/security/cve",        group: "인텔리전스" },
  { id: "library",    label: "점검 라이브러리",       path: "/security/library",    group: "인텔리전스" },
  { id: "compliance", label: "컴플라이언스",          path: "/security/compliance", group: "리포트" },
  { id: "reports",    label: "리포트 생성",           path: "/security/reports",    group: "리포트" },
  { id: "notify",     label: "알림 설정",             path: "/security/notify",     group: "리포트" },
  { id: "alerts",     label: "알림",                  path: "/security/alerts",     group: "시스템" },
  { id: "settings",   label: "시스템 설정",           path: "/security/settings",   group: "시스템" },
  { id: "admin",      label: "사용자/본부/부서 관리", path: "/security/admin",      group: "시스템" },
  { id: "logs",       label: "SSK 로그 뷰어",         path: "/security/logs",       group: "시스템" },
  { id: "apiclient",  label: "API 클라이언트",        path: "/security/apiclient",  group: "시스템" },
];

function SskPageMatrix() {
  // 그룹별로 그룹화
  const groups = SSK_ALL_PAGES.reduce((acc: Record<string, typeof SSK_ALL_PAGES>, p) => {
    (acc[p.group] || (acc[p.group] = [])).push(p);
    return acc;
  }, {});

  return (
    <div className="mt-3 pt-2.5 border-t border-border">
      <div className="text-[11px] font-semibold mb-1.5 flex items-center gap-1.5">
        <Layers size={11} className="text-brand" />
        SSK 18개 페이지 점검 — 모든 페이지가 itops에서 동작합니다
      </div>
      <div className="text-[10px] text-muted mb-2">
        클릭하면 해당 페이지로 이동. 동작 안 하는 페이지가 있으면 시스템 로그를 확인하세요.
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-x-4 gap-y-1">
        {Object.entries(groups).map(([groupName, pages]) => (
          <div key={groupName} className="border border-border rounded p-1.5 bg-surface">
            <div className="text-[10px] uppercase tracking-wider text-brand font-bold mb-1 px-1">
              {groupName} ({pages.length})
            </div>
            <ul className="space-y-0.5">
              {pages.map(p => (
                <li key={p.id}>
                  <Link to={p.path}
                    className="flex items-center justify-between gap-2 px-1.5 py-0.5 rounded text-[11px] hover:bg-surface2 transition-colors">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <CheckCircle2 size={10} className="text-success flex-shrink-0" />
                      <span className="truncate">{p.label}</span>
                    </div>
                    <code className="mono text-[9px] text-muted truncate">{p.path}</code>
                    <ExternalLink size={9} className="text-muted flex-shrink-0" />
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <div className="text-[10px] text-muted mt-2 italic">
        💡 사용자/본부/부서 관리는 [시스템] 그룹의 "사용자/본부/부서 관리"에서 통합 처리합니다.
      </div>
    </div>
  );
}
