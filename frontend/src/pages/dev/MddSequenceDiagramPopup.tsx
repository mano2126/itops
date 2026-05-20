/**
 * MddSequenceDiagramPopup - MDD 분석도 팝업.
 *
 * v3.26.0_hotfix_005 본부장님 7가지 본질:
 *   1. 바탕 클릭 무시 → PopupShell 에서 처리
 *   2. 사이즈 조정 → PopupShell 리사이즈 핸들
 *   3. Pan (마우스 드래그) → SVG 영역 드래그로 이동
 *   4. GUID 목록 풍부한 한글 (ko_meaning 표시)
 *   5. 좌측 패널 접힘/펼침 토글
 *   6. 마우스 휠 Zoom (커서 위치 기준)
 *   7. 영문 + 한글 라벨 둘 다 표시 (Lifeline / Action / Table)
 */
import { useEffect, useState, useRef, useMemo, useCallback, WheelEvent, MouseEvent } from "react";
import {
  RefreshCw, Sparkles, Loader2, AlertCircle, FileText, Search,
  Image as ImageIcon, FileCode, ZoomIn, ZoomOut, Maximize,
  PanelLeftClose, PanelLeftOpen, Move,
} from "lucide-react";
import api from "../../api/client";
import {
  DiagramData,
  computeLifelineLayout, computeMessageLayout, computeDiagramSize,
  LAYOUT, laptimeColor, downloadSvg, downloadPng,
} from "../../utils/mddUtils";
import { useNamespaceColors } from "./useNamespaceColors";
import PopupShell from "../../components/PopupShell";


export interface Props {
  fileId: number;
  onClose: () => void;
}


interface GuidItem {
  guid: string;
  query_count: number;
  total_laptime_ms: number;
  first_ts: string | null;
  service_id: string | null;
  ko_meaning: string | null;  // ⭐ v3.26.0_hotfix_005
}


// v3.26.0_hotfix_005 - 좌측 패널 접힘 localStorage 키
const SIDEBAR_STATE_KEY = "mdd_popup_sidebar_open";


export default function MddSequenceDiagramPopup({ fileId, onClose }: Props) {
  const [guids, setGuids] = useState<GuidItem[]>([]);
  const [selectedGuid, setSelectedGuid] = useState<string | null>(null);
  const [diagram, setDiagram] = useState<DiagramData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [guidFilter, setGuidFilter] = useState("");

  const [aiSummary, setAiSummary] = useState<any>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);

  // v3.26.0_hotfix_005 - 좌측 패널 접힘/펼침
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(() => {
    try {
      const v = localStorage.getItem(SIDEBAR_STATE_KEY);
      return v === null ? true : v === "1";
    } catch { return true; }
  });
  useEffect(() => {
    try { localStorage.setItem(SIDEBAR_STATE_KEY, sidebarOpen ? "1" : "0"); } catch {}
  }, [sidebarOpen]);

  // v3.26.0_hotfix_005 - Pan / Zoom 상태
  const [zoom, setZoom] = useState(1.0);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const isPanning = useRef(false);
  const panStart = useRef({ mx: 0, my: 0, px: 0, py: 0 });

  const svgRef = useRef<SVGSVGElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const { getTooltip } = useNamespaceColors();

  // GUID 목록 로드
  useEffect(() => {
    let cancel = false;
    (async () => {
      try {
        const r = await api.get(`/debug-logs/${fileId}/guids`);
        if (cancel) return;
        const items = r.data?.items || [];
        setGuids(items);
        if (items.length > 0 && !selectedGuid) {
          setSelectedGuid(items[0].guid);
        }
      } catch (e: any) {
        setError(e?.response?.data?.detail || e?.message || "거래 목록 로드 실패");
      }
    })();
    return () => { cancel = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fileId]);

  // 다이어그램 로드
  const loadDiagram = useCallback(async () => {
    setLoading(true);
    setError(null);
    setAiSummary(null);
    setAiError(null);
    // 새 다이어그램 로드 시 Pan/Zoom 초기화
    setZoom(1.0);
    setPan({ x: 0, y: 0 });
    try {
      const params = selectedGuid ? `?guid=${encodeURIComponent(selectedGuid)}` : "";
      const r = await api.get(`/debug-logs/${fileId}/mdd${params}`);
      setDiagram(r.data);
    } catch (e: any) {
      setError(e?.response?.data?.detail || e?.message || "분석도 로드 실패");
    } finally {
      setLoading(false);
    }
  }, [fileId, selectedGuid]);

  useEffect(() => { loadDiagram(); }, [loadDiagram]);

  // AI 분석
  async function requestAiSummary() {
    if (!diagram) return;
    setAiLoading(true);
    setAiError(null);
    try {
      const r = await api.post(`/debug-logs/${fileId}/mdd/ai-summary`, {
        guid: selectedGuid,
        diagram_json: diagram,
      }, { timeout: 180000 });
      if (r.data.ok) {
        setAiSummary(r.data.summary);
      } else {
        setAiError(r.data.error || "AI 분석 실패");
      }
    } catch (e: any) {
      setAiError(e?.response?.data?.detail || e?.message || "AI 분석 호출 실패");
    } finally {
      setAiLoading(false);
    }
  }

  function exportSvg() {
    if (!svgRef.current) return;
    const fname = `mdd_분석도_파일${fileId}${selectedGuid ? "_" + selectedGuid.slice(0, 8) : ""}.svg`;
    downloadSvg(svgRef.current, fname);
  }

  function exportPng() {
    if (!svgRef.current) return;
    const fname = `mdd_분석도_파일${fileId}${selectedGuid ? "_" + selectedGuid.slice(0, 8) : ""}.png`;
    downloadPng(svgRef.current, fname, 2);
  }

  // v3.26.0_hotfix_005 - 마우스 휠 Zoom (커서 위치 기준)
  const onCanvasWheel = useCallback((e: WheelEvent<HTMLDivElement>) => {
    // Ctrl 또는 모든 휠을 줌으로 (스크롤바와 충돌 방지)
    if (!e.ctrlKey && !e.metaKey) {
      // ctrl/cmd 없으면 일반 스크롤
      return;
    }
    e.preventDefault();
    const canvas = canvasRef.current;
    if (!canvas) return;

    const rect = canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;

    const delta = -e.deltaY * 0.001;
    const newZoom = Math.max(0.2, Math.min(4.0, zoom * (1 + delta * 3)));

    // 커서 위치 기준 줌 (Pan 보정)
    const ratio = newZoom / zoom;
    const newPanX = mx - (mx - pan.x) * ratio;
    const newPanY = my - (my - pan.y) * ratio;

    setZoom(newZoom);
    setPan({ x: newPanX, y: newPanY });
  }, [zoom, pan]);

  // v3.26.0_hotfix_005 - Pan (마우스 드래그)
  const onCanvasMouseDown = useCallback((e: MouseEvent<HTMLDivElement>) => {
    // 좌클릭만 + 빈 영역 (SVG 요소 외)
    if (e.button !== 0) return;
    // 인터랙티브 요소 위가 아닐 때만
    const target = e.target as HTMLElement;
    if (target.tagName === "BUTTON" || target.tagName === "INPUT") return;
    isPanning.current = true;
    panStart.current = { mx: e.clientX, my: e.clientY, px: pan.x, py: pan.y };
    e.preventDefault();
  }, [pan]);

  useEffect(() => {
    function onMove(e: globalThis.MouseEvent) {
      if (!isPanning.current) return;
      const dx = e.clientX - panStart.current.mx;
      const dy = e.clientY - panStart.current.my;
      setPan({
        x: panStart.current.px + dx,
        y: panStart.current.py + dy,
      });
    }
    function onUp() {
      isPanning.current = false;
    }
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, []);

  function resetView() {
    setZoom(1.0);
    setPan({ x: 0, y: 0 });
  }

  const filteredGuids = useMemo(() => {
    if (!guidFilter) return guids;
    const f = guidFilter.toLowerCase();
    return guids.filter(g =>
      g.guid.toLowerCase().includes(f) ||
      (g.service_id && g.service_id.toLowerCase().includes(f)) ||
      (g.ko_meaning && g.ko_meaning.toLowerCase().includes(f))
    );
  }, [guids, guidFilter]);

  const headerActions = (
    <>
      <button onClick={() => setZoom(z => Math.max(0.2, z - 0.1))} className="btn-ghost text-[10px]" title="축소">
        <ZoomOut size={11} />
      </button>
      <span className="text-[10px] text-muted tabular-nums" style={{ minWidth: 36, textAlign: "center" }}>
        {Math.round(zoom * 100)}%
      </span>
      <button onClick={() => setZoom(z => Math.min(4.0, z + 0.1))} className="btn-ghost text-[10px]" title="확대">
        <ZoomIn size={11} />
      </button>
      <button onClick={resetView} className="btn-ghost text-[10px]" title="원래 크기 / 위치">
        <Maximize size={11} />
      </button>
      <span className="mx-1 h-4 border-l border-border" />
      <button onClick={loadDiagram} disabled={loading} className="btn-ghost text-[10px]">
        <RefreshCw size={11} className={loading ? "animate-spin" : ""} /> 새로고침
      </button>
      <button onClick={exportSvg} className="btn-ghost text-[10px]" title="SVG 저장">
        <FileCode size={11} /> SVG
      </button>
      <button onClick={exportPng} className="btn-ghost text-[10px]" title="그림 저장">
        <ImageIcon size={11} /> 그림
      </button>
    </>
  );

  const selectedItem = guids.find(g => g.guid === selectedGuid);
  const subtitle = selectedItem
    ? `${selectedItem.ko_meaning || selectedItem.service_id || ""} · ${selectedGuid?.slice(0, 24)}...`
    : "전체 거래 통합 분석";

  return (
    <PopupShell
      storageKey="mdd_popup_size"
      title="MDD 분석도 — 시스템 호출 시퀀스 다이어그램"
      subtitle={subtitle}
      onClose={onClose}
      headerActions={headerActions}
    >
      <div className="flex h-full overflow-hidden">
        {/* 좌측: 거래 선택 사이드바 (접힘/펼침) */}
        {sidebarOpen ? (
          <div className="w-80 shrink-0 border-r border-border flex flex-col bg-surface2/20">
            <div className="p-3 border-b border-border/40">
              <div className="flex items-center gap-1.5 mb-2">
                <FileText size={12} className="text-brand" />
                <span className="text-[11px] font-bold">거래(GUID) 목록</span>
                <span className="text-[10px] text-muted ml-auto">{filteredGuids.length}/{guids.length}</span>
                <button
                  onClick={() => setSidebarOpen(false)}
                  className="btn-ghost text-[10px] ml-1"
                  title="패널 접기"
                >
                  <PanelLeftClose size={11} />
                </button>
              </div>
              <div className="flex items-center gap-1 mb-2">
                <Search size={10} className="text-muted" />
                <input
                  type="text"
                  value={guidFilter}
                  onChange={e => setGuidFilter(e.target.value)}
                  placeholder="거래 / 서비스 / 한글 검색..."
                  className="flex-1 text-[10px] px-2 py-0.5 rounded border border-border bg-surface"
                />
              </div>
              <button
                onClick={() => setSelectedGuid(null)}
                className={`text-[10px] px-2 py-1 rounded w-full text-left ${
                  !selectedGuid ? "bg-brand/10 border border-brand/40 font-bold" : "hover:bg-surface2/60"
                }`}
              >
                📋 전체 거래 (통합 분석)
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-2 space-y-1">
              {filteredGuids.map(g => (
                <button
                  key={g.guid}
                  onClick={() => setSelectedGuid(g.guid)}
                  className={`w-full text-left p-2 rounded ${
                    selectedGuid === g.guid
                      ? "bg-brand/10 border border-brand/40"
                      : "hover:bg-surface2/60 border border-transparent"
                  }`}
                >
                  {/* 한글 비즈니스 의미 (메인) ⭐ */}
                  {g.ko_meaning && (
                    <div className="text-[11px] font-bold truncate" title={g.ko_meaning}>
                      {g.ko_meaning}
                    </div>
                  )}
                  {/* 서비스 ID */}
                  {g.service_id && (
                    <div className="text-[10px] text-muted truncate font-semibold">
                      서비스: {g.service_id}
                    </div>
                  )}
                  {/* GUID (참고) */}
                  <div className="mono text-[9px] truncate text-muted" title={g.guid}>
                    {g.guid.slice(0, 32)}…
                  </div>
                  <div className="flex items-center justify-between mt-1 text-[9px] text-muted">
                    <span>호출 {g.query_count}회</span>
                    <span className="tabular-nums font-semibold">{g.total_laptime_ms.toLocaleString()}ms</span>
                  </div>
                </button>
              ))}
              {filteredGuids.length === 0 && (
                <div className="text-center py-4 text-[10px] text-muted">검색 결과 없음</div>
              )}
            </div>
          </div>
        ) : (
          /* 접힘 상태 - 펼침 버튼만 */
          <div className="w-8 shrink-0 border-r border-border bg-surface2/20 flex flex-col items-center pt-2">
            <button
              onClick={() => setSidebarOpen(true)}
              className="btn-ghost text-[10px] mb-2"
              title="거래 목록 펼치기"
            >
              <PanelLeftOpen size={14} />
            </button>
            <div
              className="text-[9px] text-muted font-bold"
              style={{ writingMode: "vertical-rl", textOrientation: "mixed", whiteSpace: "nowrap" }}
            >
              거래 목록 ({guids.length})
            </div>
          </div>
        )}

        {/* 중앙: SVG 캔버스 (Pan/Zoom) */}
        <div
          ref={canvasRef}
          onWheel={onCanvasWheel}
          onMouseDown={onCanvasMouseDown}
          className="flex-1 overflow-auto bg-white relative"
          style={{ cursor: isPanning.current ? "grabbing" : "grab" }}
        >
          {/* 사용 안내 (오른쪽 위) */}
          <div className="absolute top-2 right-2 z-10 bg-surface2/80 backdrop-blur rounded px-2 py-1 text-[9px] text-muted pointer-events-none flex items-center gap-2">
            <Move size={10} /> 드래그로 이동
            <span>·</span>
            <span>Ctrl+휠 확대/축소</span>
          </div>

          {loading ? (
            <div className="flex items-center justify-center h-full">
              <Loader2 size={22} className="animate-spin text-brand" />
              <span className="ml-2 text-xs text-muted">분석도 생성 중...</span>
            </div>
          ) : error ? (
            <div className="p-8 text-center">
              <AlertCircle size={22} className="inline text-danger mb-2" />
              <div className="text-xs text-danger">{error}</div>
              <button onClick={loadDiagram} className="btn-ghost text-[10px] mt-2">
                <RefreshCw size={11} /> 다시 시도
              </button>
            </div>
          ) : !diagram || diagram.meta.empty ? (
            <div className="p-8 text-center text-muted text-xs">
              표시할 거래 데이터가 없습니다.
            </div>
          ) : (
            <div
              style={{
                transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
                transformOrigin: "0 0",
                padding: 16,
                display: "inline-block",
              }}
            >
              <SvgDiagram diagram={diagram} svgRef={svgRef} getTooltip={getTooltip} />
            </div>
          )}
        </div>

        {/* 우측: 통계 + AI */}
        <div className="w-64 shrink-0 border-l border-border flex flex-col bg-surface2/20 overflow-y-auto p-3 gap-2">
          {diagram && !diagram.meta.empty && (
            <>
              <MetaCard
                label="자동 추출 결과"
                main={`참여 객체 ${diagram.meta.total_lifelines}개`}
                sub={`호출 메시지 ${diagram.meta.total_messages}개`}
              />
              <MetaCard
                label="실측 응답 시간"
                main={`${diagram.meta.total_laptime_ms.toLocaleString()}ms`}
                sub={diagram.meta.has_errors ? "⚠ 에러 발생" : "✓ 정상 완료"}
                accent={diagram.meta.has_errors ? "rgb(220 38 38)" : "rgb(13 148 136)"}
              />

              {/* v3.26.0_hotfix_008 - BadQuery 요약 카드 ⭐ */}
              {(() => {
                const badMsgs = diagram.messages.filter((m: any) => m.bad_query?.severity);
                if (badMsgs.length === 0) return null;
                const critical = badMsgs.filter((m: any) => m.bad_query.severity === "critical");
                const warning = badMsgs.filter((m: any) => m.bad_query.severity === "warning");
                return (
                  <div className="bg-surface rounded p-2 border-l-4 border border-border/40"
                    style={{ borderLeftColor: critical.length ? "rgb(220 38 38)" : "rgb(217 119 6)" }}>
                    <div className="text-[10px] text-muted font-semibold mb-1">BadQuery 자동 감지</div>
                    {critical.length > 0 && (
                      <div className="text-[11px] font-bold mb-0.5" style={{ color: "rgb(220 38 38)" }}>
                        ⚠️ 위험 {critical.length}건
                      </div>
                    )}
                    {warning.length > 0 && (
                      <div className="text-[11px] font-bold mb-0.5" style={{ color: "rgb(217 119 6)" }}>
                        ⚠️ 주의 {warning.length}건
                      </div>
                    )}
                    <div className="text-[9px] text-muted mt-1">
                      다이어그램의 ⚠️ 마커를 호버하면 상세 이슈 표시
                    </div>
                  </div>
                );
              })()}

              {/* v3.26.0_hotfix_008 - Combined Fragment 요약 카드 ⭐ */}
              {diagram.fragments && diagram.fragments.length > 0 && (
                <div className="bg-surface rounded p-2 border-l-4 border border-border/40"
                  style={{ borderLeftColor: "rgb(79 70 229)" }}>
                  <div className="text-[10px] text-muted font-semibold mb-1">자동 감지된 분기/반복</div>
                  {diagram.fragments.map((f: any, i: number) => (
                    <div key={i} className="mb-1 text-[10px]">
                      <span className="px-1 rounded-sm font-bold mr-1 text-[9px]"
                        style={{ background: f.color_hex, color: "white" }}>
                        {f.type}
                      </span>
                      <span>{f.label_ko || f.label}</span>
                    </div>
                  ))}
                </div>
              )}

              {/* 주요 영향 테이블 - 한글 매핑 ⭐ */}
              {diagram.meta.primary_table_top && diagram.meta.primary_table_top.length > 0 && (
                <div className="bg-surface rounded p-2 border border-border/40">
                  <div className="text-[10px] text-muted mb-1 font-semibold">주요 영향 테이블</div>
                  {diagram.meta.primary_table_top.map((t: any) => (
                    <div key={t.table} className="mb-1.5 pb-1.5 border-b border-border/20 last:border-0">
                      {/* 한글 논리명 (강조) */}
                      {t.ko_name && (
                        <div className="text-[11px] font-bold truncate" title={t.ko_name}>
                          {t.ko_name}
                        </div>
                      )}
                      {/* 영문 물리명 */}
                      <div className="text-[10px] mono text-muted truncate" title={t.table}>
                        {t.table}
                      </div>
                      <div className="flex items-center gap-1 mt-0.5 text-[9px]">
                        <span className="text-muted">{t.count}회</span>
                        {t.is_pii && (
                          <span className="px-1 rounded-sm font-bold" style={{ background: "rgb(220 38 38)", color: "white" }}>
                            개인정보
                          </span>
                        )}
                        {t.is_encrypted && (
                          <span className="px-1 rounded-sm font-bold" style={{ background: "rgb(37 99 235)", color: "white" }}>
                            암호화
                          </span>
                        )}
                        {t.owner && (
                          <span className="text-muted ml-auto truncate">담당: {t.owner}</span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* AI 분석 패널 */}
              <div
                className="bg-surface rounded p-2 border-l-2 border border-border/40"
                style={{ borderLeftColor: "rgb(79 70 229)" }}
              >
                <div className="flex items-center gap-1 mb-2">
                  <Sparkles size={11} style={{ color: "rgb(79 70 229)" }} />
                  <span className="text-[10px] font-bold" style={{ color: "rgb(79 70 229)" }}>
                    AI 분석 (선택)
                  </span>
                </div>
                {!aiSummary && !aiLoading && !aiError && (
                  <>
                    <div className="text-[10px] text-muted mb-1.5">
                      이 거래의 비즈니스 의미를 AI 가 분석합니다.
                    </div>
                    <button
                      onClick={requestAiSummary}
                      className="text-[10px] px-2 py-1.5 rounded w-full font-bold"
                      style={{ background: "rgb(79 70 229)", color: "white" }}
                    >
                      <Sparkles size={10} className="inline mr-1" />
                      AI 분석 요청
                    </button>
                  </>
                )}
                {aiLoading && (
                  <div className="text-[10px] text-muted">
                    <Loader2 size={11} className="inline animate-spin mr-1" />
                    AI 분석 중 (10-30초)...
                  </div>
                )}
                {aiError && (
                  <div className="text-[10px] text-danger">
                    <AlertCircle size={10} className="inline mr-0.5" /> {aiError}
                  </div>
                )}
                {aiSummary && (
                  <div className="text-[10px] space-y-1.5">
                    {aiSummary.business_meaning && (
                      <div>
                        <div className="text-[9px] text-muted font-semibold">비즈니스 의미</div>
                        <div>{aiSummary.business_meaning}</div>
                      </div>
                    )}
                    {aiSummary.flow_summary && (
                      <div>
                        <div className="text-[9px] text-muted font-semibold">호출 흐름 요약</div>
                        <div>{aiSummary.flow_summary}</div>
                      </div>
                    )}
                    {aiSummary.anomalies && aiSummary.anomalies !== "특이사항 없음" && (
                      <div>
                        <div className="text-[9px] text-muted font-semibold">이상 패턴</div>
                        <div className="text-warning">{aiSummary.anomalies}</div>
                      </div>
                    )}
                    {aiSummary.performance && (
                      <div>
                        <div className="text-[9px] text-muted font-semibold">성능 평가</div>
                        <div>{aiSummary.performance}</div>
                      </div>
                    )}
                    <button
                      onClick={requestAiSummary}
                      className="btn-ghost text-[9px] mt-1 w-full"
                    >
                      <RefreshCw size={9} /> 다시 분석
                    </button>
                  </div>
                )}
              </div>

              {/* 범례 */}
              <div className="bg-surface rounded p-2 border border-border/40">
                <div className="text-[10px] text-muted mb-1 font-semibold">참여 객체 색상</div>
                <Legend color="#185FA5" label="client (외부 호출자)" />
                <Legend color="#7F77DD" label="Pbi (호출단위)" />
                <Legend color="#1D9E75" label="Cibi (작업단위)" />
                <Legend color="#378ADD" label="Ebi (쿼리단위)" />
                <Legend color="#D85A30" label="Jebi (외부 쿼리)" />
                <Legend color="#5F5E5A" label="code (유틸/공통)" />
              </div>
            </>
          )}
        </div>
      </div>
    </PopupShell>
  );
}


// ============================================================
// SVG 시퀀스 다이어그램 - 한글 라벨 ⭐
// ============================================================
function SvgDiagram({
  diagram, svgRef, getTooltip,
}: {
  diagram: DiagramData;
  svgRef: React.RefObject<SVGSVGElement>;
  getTooltip: (suffix: string) => string;
}) {
  // v3.26.0_hotfix_005 - 한글 라벨 들어가서 박스 사이즈 키움
  const ENHANCED_LAYOUT = {
    ...LAYOUT,
    HEADER_HEIGHT: 70,        // 한글 줄 추가로 높이 증가
    LIFELINE_WIDTH: 130,      // 한글 표시 위해 폭 증가
    MESSAGE_GAP: 50,          // action + ko_action 두 줄 + lap
  };

  const lifelineLayout = useMemo(() => {
    const layout = computeLifelineLayout(diagram.lifelines);
    // 폭 재계산
    return layout.map((l, idx) => {
      const box_x = ENHANCED_LAYOUT.LEFT_PADDING + idx * (ENHANCED_LAYOUT.LIFELINE_WIDTH + ENHANCED_LAYOUT.LIFELINE_GAP);
      const x = box_x + ENHANCED_LAYOUT.LIFELINE_WIDTH / 2;
      return { ...l, x, box_x };
    });
  }, [diagram.lifelines]);

  const messageLayout = useMemo(() => {
    const idx: Record<string, number> = {};
    lifelineLayout.forEach((l, i) => { idx[l.id] = i; });
    return diagram.messages.map((m, i) => {
      const fromL = lifelineLayout[idx[m.from]];
      const toL = lifelineLayout[idx[m.to]];
      const from_x = fromL ? fromL.x : 0;
      const to_x = toL ? toL.x : 0;
      let direction: "right" | "left" | "self" = "right";
      if (from_x < to_x) direction = "right";
      else if (from_x > to_x) direction = "left";
      else direction = "self";
      return {
        ...m,
        y: ENHANCED_LAYOUT.TOP_PADDING + i * ENHANCED_LAYOUT.MESSAGE_GAP,
        from_x,
        to_x,
        direction,
      };
    });
  }, [diagram.messages, lifelineLayout]);

  const width = lifelineLayout.length === 0
    ? 600
    : ENHANCED_LAYOUT.LEFT_PADDING
      + lifelineLayout.length * ENHANCED_LAYOUT.LIFELINE_WIDTH
      + (lifelineLayout.length - 1) * ENHANCED_LAYOUT.LIFELINE_GAP
      + ENHANCED_LAYOUT.RIGHT_PADDING;
  // v3.26.0_hotfix_008 - MESSAGE_GAP 늘림 (SQL 라벨 한 줄 더 표시 위해)
  const HAS_SQL_LABELS = diagram.messages.some((m: any) => m.sql_label);
  const dynamicMessageGap = HAS_SQL_LABELS ? 62 : 50;
  const FRAGMENT_MESSAGE_GAP = dynamicMessageGap;

  const lastY = messageLayout.length === 0
    ? ENHANCED_LAYOUT.TOP_PADDING
    : messageLayout[messageLayout.length - 1].y;
  const height = lastY + FRAGMENT_MESSAGE_GAP + ENHANCED_LAYOUT.BOTTOM_PADDING;

  // Y 위치 재계산 (SQL 라벨 있으면 더 넉넉히)
  const messagesY = messageLayout.map((m, i) => ({
    ...m,
    y: ENHANCED_LAYOUT.TOP_PADDING + i * dynamicMessageGap,
  }));

  return (
    <svg
      ref={svgRef}
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      xmlns="http://www.w3.org/2000/svg"
      style={{ display: "block" }}
    >
      <defs>
        <marker id="mdd-arrow" viewBox="0 0 10 10" refX="9" refY="5"
          markerWidth="8" markerHeight="8" orient="auto-start-reverse">
          <path d="M0,0 L10,5 L0,10 Z" fill="rgb(60 60 60)" />
        </marker>
        <marker id="mdd-arrow-dashed" viewBox="0 0 10 10" refX="9" refY="5"
          markerWidth="8" markerHeight="8" orient="auto-start-reverse">
          <path d="M2,1 L9,5 L2,9" fill="none" stroke="rgb(100 116 139)" strokeWidth="1.2"/>
        </marker>
        {/* v3.26.0_hotfix_008 - 응답시간별 화살촉 색상 */}
        <marker id="mdd-arrow-critical" viewBox="0 0 10 10" refX="9" refY="5"
          markerWidth="8" markerHeight="8" orient="auto-start-reverse">
          <path d="M0,0 L10,5 L0,10 Z" fill="rgb(220 38 38)" />
        </marker>
        <marker id="mdd-arrow-warning" viewBox="0 0 10 10" refX="9" refY="5"
          markerWidth="8" markerHeight="8" orient="auto-start-reverse">
          <path d="M0,0 L10,5 L0,10 Z" fill="rgb(217 119 6)" />
        </marker>
      </defs>

      <rect x="0" y="0" width={width} height={height} fill="white" />

      {/* Lifeline 박스 - 한글 라벨 표시 ⭐ */}
      {lifelineLayout.map((l: any) => {
        const tooltip = getTooltip(l.suffix);
        const ko = l.ko_name;
        return (
          <g key={l.id} style={{ cursor: tooltip ? "help" : "default" }}>
            <title>{tooltip || l.name}</title>
            <rect
              x={l.box_x}
              y={10}
              width={ENHANCED_LAYOUT.LIFELINE_WIDTH}
              height={ENHANCED_LAYOUT.HEADER_HEIGHT - 10}
              rx={4}
              fill={l.color_hex}
              stroke={l.color_hex}
              strokeWidth={1}
              opacity={0.9}
            />
            <text x={l.x} y={22} fontSize={8} fill="white" textAnchor="middle" opacity={0.85}>
              {l.label}
            </text>
            <text x={l.x} y={38} fontSize={11} fontWeight="bold" fill="white" textAnchor="middle">
              {l.name.length > 16 ? l.name.slice(0, 15) + "…" : l.name}
            </text>
            {ko && (
              <text x={l.x} y={54} fontSize={9} fill="white" textAnchor="middle" opacity={0.95} fontWeight="500">
                {ko.length > 18 ? ko.slice(0, 17) + "…" : ko}
              </text>
            )}
            <line x1={l.x} y1={ENHANCED_LAYOUT.HEADER_HEIGHT + 4} x2={l.x} y2={height - 10}
              stroke="rgb(180 180 180)" strokeWidth={1} strokeDasharray="3 3" />
          </g>
        );
      })}

      {/* v3.26.0_hotfix_008 (Tier-1 ②) - Combined Fragment Eclipse 풍 강화 */}
      {diagram.fragments.map((f: any, i: number) => {
        const fromMsg = messagesY.find((m: any) => m.seq === f.from_msg_seq || m.seq === f.from_seq);
        const toMsg = messagesY.find((m: any) => m.seq === f.to_msg_seq || m.seq === f.to_seq);
        if (!fromMsg || !toMsg) return null;
        const condLines = (f.conditions || []) as string[];
        const headerH = 18 + condLines.length * 13;  // 조건 줄 수에 따라
        const y0 = fromMsg.y - 20;
        const y1 = toMsg.y + 24;
        const xMin = ENHANCED_LAYOUT.LEFT_PADDING + ENHANCED_LAYOUT.LIFELINE_WIDTH / 2;
        const xMax = width - ENHANCED_LAYOUT.RIGHT_PADDING - ENHANCED_LAYOUT.LIFELINE_WIDTH / 2;

        // Eclipse 풍 타입 라벨
        const typeLabel = f.type === "alt" ? "alt"
          : f.type === "loop" ? "loop"
          : f.type === "critical" ? "critical"
          : f.type === "par" ? "par"
          : f.type;
        const labelKo = f.label_ko || "";

        // 라벨 박스 폭 (조건 길이에 따라 동적)
        const labelBoxW = Math.max(60, typeLabel.length * 8 + 16);

        return (
          <g key={`frag-${i}`}>
            {/* 외곽 박스 */}
            <rect x={xMin} y={y0} width={xMax - xMin} height={y1 - y0}
              fill="none" stroke={f.color_hex} strokeWidth={1.2} strokeDasharray="4 2"
              rx={2} opacity={0.7} />
            {/* 좌상단 타입 모서리 (Eclipse 풍 - 5각형 모서리) */}
            <path d={`M ${xMin} ${y0} L ${xMin + labelBoxW} ${y0} L ${xMin + labelBoxW + 8} ${y0 + 8} L ${xMin + labelBoxW + 8} ${y0 + headerH} L ${xMin} ${y0 + headerH} Z`}
              fill={f.color_hex} opacity={0.92} />
            <text x={xMin + 8} y={y0 + 13} fontSize={10} fill="white" fontWeight="bold">
              {typeLabel}
            </text>
            {/* 우측 한글 부제 */}
            {labelKo && (
              <text x={xMin + labelBoxW + 14} y={y0 + 13} fontSize={9}
                fill={f.color_hex} fontWeight="500">
                {labelKo}
              </text>
            )}
            {/* 조건 라벨 (Eclipse 풍 - 좌측 정렬) */}
            {condLines.map((cond: string, ci: number) => (
              <text key={`cond-${ci}`} x={xMin + 12} y={y0 + 26 + ci * 12}
                fontSize={9} fill="rgb(60 60 60)" fontWeight="500">
                <tspan fill={f.color_hex} fontWeight="bold">[{ci + 1}]</tspan>
                <tspan dx="4">{cond.length > 80 ? cond.slice(0, 79) + "…" : cond}</tspan>
              </text>
            ))}
          </g>
        );
      })}

      {/* Message 화살표 - SQL 라벨 + 굵기 + BadQuery 마커 ⭐ */}
      {messagesY.map((m: any, i: number) => {
        const isReturn = m.action === "RETURN" || m.operation === "RETURN";
        // v3.26.0_hotfix_008 (Tier-2 ③) - 응답시간 심각도 색상
        let stroke = "rgb(60 60 60)";
        let markerEnd = "url(#mdd-arrow)";
        if (isReturn) {
          stroke = "rgb(100 116 139)";
          markerEnd = "url(#mdd-arrow-dashed)";
        } else if (m.latency_severity === "critical") {
          stroke = "rgb(220 38 38)";
          markerEnd = "url(#mdd-arrow-critical)";
        } else if (m.latency_severity === "warning") {
          stroke = "rgb(217 119 6)";
          markerEnd = "url(#mdd-arrow-warning)";
        }
        // v3.26.0_hotfix_008 (Tier-2 ③) - 화살표 굵기
        const strokeWidth = m.stroke_width || 1.2;

        const x1 = m.from_x;
        const x2 = m.to_x;
        const y = m.y;
        const labelX = (x1 + x2) / 2;
        const lapColor = laptimeColor(m.laptime_ms);

        if (m.direction === "self") {
          const xR = x1 + 30;
          return (
            <g key={`msg-${i}`}>
              <path d={`M ${x1} ${y} L ${xR} ${y} L ${xR} ${y + 14} L ${x1 + 2} ${y + 14}`}
                fill="none" stroke={stroke} strokeWidth={strokeWidth} markerEnd={markerEnd} />
              <text x={xR + 4} y={y - 2} fontSize={10} fill={stroke}>
                {m.seq}: {m.action}
              </text>
            </g>
          );
        }

        return (
          <g key={`msg-${i}`}>
            {/* 화살표 - 굵기 + 색상 모두 응답시간 기반 ⭐ */}
            <line x1={x1} y1={y} x2={x2} y2={y}
              stroke={stroke} strokeWidth={strokeWidth}
              strokeDasharray={isReturn ? "4 2" : undefined}
              markerEnd={markerEnd} />
            {/* 영문 액션 + 테이블 */}
            <text x={labelX} y={y - 24} fontSize={10} fill={stroke}
              textAnchor="middle" fontWeight="500">
              {m.seq}: {m.action}
              {m.primary_table ? ` [${m.primary_table}]` : ""}
            </text>
            {/* 한글 액션 + 한글 테이블 */}
            {(m.ko_action || m.ko_table) && (
              <text x={labelX} y={y - 13} fontSize={9} fill="rgb(100 116 139)"
                textAnchor="middle" fontStyle="italic">
                {m.ko_action || ""}
                {m.ko_table ? ` [${m.ko_table}]` : ""}
              </text>
            )}
            {/* v3.26.0_hotfix_008 (Tier-1 ①) - SQL WHERE 라벨 (Eclipse 풍) ⭐ */}
            {m.sql_label && (
              <g style={{ cursor: "help" }}>
                <title>{m.sql_label_raw || m.sql_label}</title>
                <text x={labelX} y={y - 2} fontSize={8.5}
                  fill="rgb(79 70 229)" textAnchor="middle" fontWeight="500">
                  ⓘ {m.sql_label.length > 70 ? m.sql_label.slice(0, 69) + "…" : m.sql_label}
                </text>
              </g>
            )}
            {/* 응답시간 */}
            {m.laptime_ms != null && (
              <text x={labelX} y={y + 11} fontSize={8} fill={lapColor}
                textAnchor="middle" fontWeight="bold">
                {m.laptime_ms}ms
              </text>
            )}
            {/* v3.26.0_hotfix_008 (Tier-2 ④) - BadQuery 마커 ⭐ */}
            {m.bad_query && m.bad_query.severity && (
              <g style={{ cursor: "help" }}>
                <title>BadQuery: {(m.bad_query.issues_ko || []).join(", ")}</title>
                <rect
                  x={labelX + 50}
                  y={y - 32}
                  width={36}
                  height={14}
                  rx={2}
                  fill={m.bad_query.severity === "critical" ? "rgb(220 38 38)" : "rgb(217 119 6)"}
                />
                <text x={labelX + 68} y={y - 22} fontSize={8.5} fill="white"
                  textAnchor="middle" fontWeight="bold">
                  ⚠️ {m.bad_query.severity === "critical" ? "위험" : "주의"}
                </text>
              </g>
            )}
          </g>
        );
      })}
    </svg>
  );
}


function MetaCard({ label, main, sub, accent }: any) {
  return (
    <div className="bg-surface rounded p-2 border border-border/40">
      <div className="text-[10px] text-muted">{label}</div>
      <div className="text-[14px] font-bold tabular-nums" style={{ color: accent }}>
        {main}
      </div>
      {sub && <div className="text-[10px] text-muted">{sub}</div>}
    </div>
  );
}


function Legend({ color, label }: { color: string; label: string }) {
  return (
    <div className="flex items-center gap-1.5 text-[10px] mb-0.5">
      <div style={{ width: 10, height: 10, background: color, borderRadius: 2 }} />
      <span>{label}</span>
    </div>
  );
}
