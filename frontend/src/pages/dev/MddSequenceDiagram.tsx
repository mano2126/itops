/**
 * MddSequenceDiagram - 본부장님 통찰의 핵심 화면.
 *
 * v3.26.0 본부장님 이미지의 ITOps 자동 생성 버전.
 *   - 좌: GUID 선택 드롭다운 + Sequence Diagram SVG
 *   - 우: 통계 카드 + AI 요약 (옵션)
 *
 * 본부장님 인계 #1 본질:
 *   - 모든 데이터는 DebugLogQuery 실측에서 자동 추출
 *   - 추측 처방 없음
 *   - AI 호출은 본부장님 클릭 시에만 (PC 메모리 부담 고려)
 */
import { useEffect, useState, useRef, useMemo, useCallback } from "react";
import {
  Download, RefreshCw, Sparkles, Loader2, AlertCircle, FileText,
  ChevronDown, Search, Image as ImageIcon, FileCode,
} from "lucide-react";
import api from "../../api/client";
import {
  DiagramData, Message, Lifeline,
  computeLifelineLayout, computeMessageLayout, computeDiagramSize,
  LAYOUT, laptimeColor, downloadSvg, downloadPng,
} from "../../utils/mddUtils";
import { useNamespaceColors } from "./useNamespaceColors";


export interface Props {
  fileId: number;
}


interface GuidItem {
  guid: string;
  query_count: number;
  total_laptime_ms: number;
  first_ts: string | null;
}


export default function MddSequenceDiagram({ fileId }: Props) {
  const [guids, setGuids] = useState<GuidItem[]>([]);
  const [selectedGuid, setSelectedGuid] = useState<string | null>(null);
  const [diagram, setDiagram] = useState<DiagramData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [guidFilter, setGuidFilter] = useState("");

  const [aiSummary, setAiSummary] = useState<any>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);

  const svgRef = useRef<SVGSVGElement>(null);

  const { getTooltip } = useNamespaceColors();

  // 1. GUID 목록 로드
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
        setError(e?.response?.data?.detail || e?.message || "GUID 목록 로드 실패");
      }
    })();
    return () => { cancel = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fileId]);

  // 2. Sequence Diagram 데이터 로드
  const loadDiagram = useCallback(async () => {
    setLoading(true);
    setError(null);
    setAiSummary(null);
    setAiError(null);
    try {
      const params = selectedGuid ? `?guid=${encodeURIComponent(selectedGuid)}` : "";
      const r = await api.get(`/debug-logs/${fileId}/mdd${params}`);
      setDiagram(r.data);
    } catch (e: any) {
      setError(e?.response?.data?.detail || e?.message || "다이어그램 로드 실패");
    } finally {
      setLoading(false);
    }
  }, [fileId, selectedGuid]);

  useEffect(() => { loadDiagram(); }, [loadDiagram]);

  // 3. AI 요약 호출 (본부장님 클릭 시에만)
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
        setAiError(r.data.error || "AI 호출 실패");
      }
    } catch (e: any) {
      setAiError(e?.response?.data?.detail || e?.message || "AI 호출 실패");
    } finally {
      setAiLoading(false);
    }
  }

  // 4. 다운로드
  function exportSvg() {
    if (!svgRef.current) return;
    const fname = `mdd_file${fileId}${selectedGuid ? "_" + selectedGuid.slice(0, 8) : ""}.svg`;
    downloadSvg(svgRef.current, fname);
  }

  function exportPng() {
    if (!svgRef.current) return;
    const fname = `mdd_file${fileId}${selectedGuid ? "_" + selectedGuid.slice(0, 8) : ""}.png`;
    downloadPng(svgRef.current, fname, 2);
  }

  // 5. GUID 필터링
  const filteredGuids = useMemo(() => {
    if (!guidFilter) return guids;
    const f = guidFilter.toLowerCase();
    return guids.filter(g => g.guid.toLowerCase().includes(f));
  }, [guids, guidFilter]);

  return (
    <div className="flex flex-col h-full">
      {/* 상단 컨트롤 바 */}
      <div className="flex items-center gap-2 pb-2 border-b border-border/40 flex-wrap">
        <FileText size={13} className="text-brand" />
        <span className="text-[12px] font-bold">MDD 분석도</span>

        {/* GUID 선택 */}
        <div className="flex items-center gap-1 ml-2">
          <Search size={11} className="text-muted" />
          <input
            type="text"
            value={guidFilter}
            onChange={e => setGuidFilter(e.target.value)}
            placeholder="GUID 검색"
            className="text-[10px] px-2 py-0.5 rounded border border-border w-32 bg-surface"
          />
          <select
            value={selectedGuid || ""}
            onChange={e => setSelectedGuid(e.target.value || null)}
            className="text-[10px] px-2 py-0.5 rounded border border-border bg-surface min-w-[200px]"
          >
            <option value="">전체 (모든 거래)</option>
            {filteredGuids.map(g => (
              <option key={g.guid} value={g.guid}>
                {g.guid.slice(0, 18)}... · {g.query_count}건 · {g.total_laptime_ms}ms
              </option>
            ))}
          </select>
          <span className="text-[10px] text-muted">{filteredGuids.length}/{guids.length}</span>
        </div>

        <span className="ml-auto flex items-center gap-1">
          <button onClick={loadDiagram} disabled={loading} className="btn-ghost text-[10px]">
            <RefreshCw size={10} className={loading ? "animate-spin" : ""} /> 새로고침
          </button>
          <button onClick={exportSvg} className="btn-ghost text-[10px]" title="SVG 저장">
            <FileCode size={10} /> SVG
          </button>
          <button onClick={exportPng} className="btn-ghost text-[10px]" title="PNG 저장">
            <ImageIcon size={10} /> PNG
          </button>
        </span>
      </div>

      {/* 본문 - 좌(다이어그램) / 우(메타 + AI) */}
      <div className="flex-1 flex overflow-hidden mt-2 gap-3">
        {/* 좌측: SVG */}
        <div className="flex-1 overflow-auto border border-border rounded bg-surface">
          {loading ? (
            <div className="flex items-center justify-center h-full p-8">
              <Loader2 size={20} className="animate-spin text-brand" />
              <span className="ml-2 text-xs text-muted">다이어그램 생성 중...</span>
            </div>
          ) : error ? (
            <div className="p-6 text-center">
              <AlertCircle size={20} className="inline text-danger mb-2" />
              <div className="text-xs text-danger">{error}</div>
              <button onClick={loadDiagram} className="btn-ghost text-[10px] mt-2">
                <RefreshCw size={10} /> 재시도
              </button>
            </div>
          ) : !diagram || diagram.meta.empty ? (
            <div className="p-8 text-center text-muted text-xs">
              표시할 거래 데이터가 없습니다.
            </div>
          ) : (
            <SvgDiagram diagram={diagram} svgRef={svgRef} getTooltip={getTooltip} />
          )}
        </div>

        {/* 우측: 메타 + AI */}
        <div className="w-56 shrink-0 flex flex-col gap-2 overflow-y-auto">
          {diagram && !diagram.meta.empty && (
            <>
              <MetaCard label="자동 추출" main={`${diagram.meta.total_lifelines} Lifelines`}
                sub={`${diagram.meta.total_messages} Messages`} />
              <MetaCard label="실측 응답"
                main={`${diagram.meta.total_laptime_ms}ms`}
                sub={diagram.meta.has_errors ? "에러 발생" : "정상 완료"}
                accent={diagram.meta.has_errors ? "rgb(220 38 38)" : "rgb(13 148 136)"} />

              {/* 주요 테이블 */}
              {diagram.meta.primary_table_top && diagram.meta.primary_table_top.length > 0 && (
                <div className="bg-surface2/50 rounded p-2">
                  <div className="text-[10px] text-muted mb-1 font-semibold">주요 테이블</div>
                  {diagram.meta.primary_table_top.map(t => (
                    <div key={t.table} className="text-[10px] flex items-center justify-between mb-0.5">
                      <span className="mono truncate" title={t.table}>{t.table}</span>
                      <span className="text-muted tabular-nums ml-1">{t.count}</span>
                    </div>
                  ))}
                </div>
              )}

              {/* AI 요약 패널 */}
              <div className="bg-surface2/50 rounded p-2 border-l-2" style={{ borderColor: "rgb(79 70 229)" }}>
                <div className="flex items-center gap-1 mb-1.5">
                  <Sparkles size={11} style={{ color: "rgb(79 70 229)" }} />
                  <span className="text-[10px] font-bold" style={{ color: "rgb(79 70 229)" }}>AI 요약</span>
                </div>
                {!aiSummary && !aiLoading && !aiError && (
                  <button
                    onClick={requestAiSummary}
                    className="text-[10px] px-2 py-1 rounded w-full font-bold"
                    style={{ background: "rgb(79 70 229)", color: "white" }}
                  >
                    <Sparkles size={10} className="inline" /> AI 분석 요청
                  </button>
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
                        <div className="text-[9px] text-muted">비즈니스 의미</div>
                        <div>{aiSummary.business_meaning}</div>
                      </div>
                    )}
                    {aiSummary.flow_summary && (
                      <div>
                        <div className="text-[9px] text-muted">흐름 요약</div>
                        <div>{aiSummary.flow_summary}</div>
                      </div>
                    )}
                    {aiSummary.anomalies && aiSummary.anomalies !== "특이사항 없음" && (
                      <div>
                        <div className="text-[9px] text-muted">이상 패턴</div>
                        <div className="text-warning">{aiSummary.anomalies}</div>
                      </div>
                    )}
                    {aiSummary.performance && (
                      <div>
                        <div className="text-[9px] text-muted">성능 평가</div>
                        <div>{aiSummary.performance}</div>
                      </div>
                    )}
                    <button
                      onClick={requestAiSummary}
                      className="btn-ghost text-[9px] mt-1 w-full"
                    >
                      <RefreshCw size={9} /> 재분석
                    </button>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}


// ============================================================
// SvgDiagram 컴포넌트 - 핵심 SVG 렌더링
// ============================================================
function SvgDiagram({
  diagram, svgRef, getTooltip,
}: {
  diagram: DiagramData;
  svgRef: React.RefObject<SVGSVGElement>;
  getTooltip: (suffix: string) => string;
}) {
  const lifelineLayout = useMemo(
    () => computeLifelineLayout(diagram.lifelines),
    [diagram.lifelines],
  );
  const messageLayout = useMemo(
    () => computeMessageLayout(diagram.messages, lifelineLayout),
    [diagram.messages, lifelineLayout],
  );
  const { width, height } = useMemo(
    () => computeDiagramSize(lifelineLayout, messageLayout),
    [lifelineLayout, messageLayout],
  );

  return (
    <svg
      ref={svgRef}
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      xmlns="http://www.w3.org/2000/svg"
      style={{ display: "block", margin: 0 }}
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
      </defs>

      <rect x="0" y="0" width={width} height={height} fill="white" />

      {/* Lifeline 박스들 (상단) + 점선 (세로) - v3.26.0_hotfix_002: title 풍선도움말 */}
      {lifelineLayout.map(l => {
        const tooltip = getTooltip(l.suffix);
        return (
          <g key={l.id} style={{ cursor: tooltip ? "help" : "default" }}>
            {/* SVG <title> 요소는 hover 시 풍선도움말로 표시됨 */}
            <title>{tooltip || l.name}</title>
            <rect
              x={l.box_x}
              y={10}
              width={LAYOUT.LIFELINE_WIDTH}
              height={LAYOUT.HEADER_HEIGHT - 10}
              rx={4}
              fill={l.color_hex}
              stroke={l.color_hex}
              strokeWidth={1}
              opacity={0.9}
            />
            <text
              x={l.x}
              y={LAYOUT.HEADER_HEIGHT / 2 + 5}
              fontSize={11}
              fontWeight="bold"
              fill="white"
              textAnchor="middle"
              dominantBaseline="middle"
            >
              {l.name.length > 14 ? l.name.slice(0, 13) + "…" : l.name}
            </text>
            <text
              x={l.x}
              y={LAYOUT.HEADER_HEIGHT / 2 - 8}
              fontSize={8}
              fill="white"
              textAnchor="middle"
              opacity={0.85}
            >
              {l.label}
            </text>
            <line
              x1={l.x}
              y1={LAYOUT.HEADER_HEIGHT + 4}
              x2={l.x}
              y2={height - 10}
              stroke="rgb(180 180 180)"
              strokeWidth={1}
              strokeDasharray="3 3"
            />
          </g>
        );
      })}

      {/* Fragment 박스 (par/try/catch) - Message 보다 먼저 (아래 레이어) */}
      {diagram.fragments.map((f, i) => {
        const fromMsg = messageLayout.find(m => m.seq === f.from_seq);
        const toMsg = messageLayout.find(m => m.seq === f.to_seq);
        if (!fromMsg || !toMsg) return null;
        const y0 = fromMsg.y - 14;
        const y1 = toMsg.y + 14;
        const xMin = LAYOUT.LEFT_PADDING + LAYOUT.LIFELINE_WIDTH / 2;
        const xMax = width - LAYOUT.RIGHT_PADDING - LAYOUT.LIFELINE_WIDTH / 2;

        return (
          <g key={`frag-${i}`}>
            <rect
              x={xMin}
              y={y0}
              width={xMax - xMin}
              height={y1 - y0}
              fill="none"
              stroke={f.color_hex}
              strokeWidth={1}
              strokeDasharray="4 2"
              rx={4}
              opacity={0.6}
            />
            <rect
              x={xMin}
              y={y0}
              width={50}
              height={14}
              fill={f.color_hex}
              opacity={0.85}
            />
            <text
              x={xMin + 25}
              y={y0 + 10}
              fontSize={9}
              fill="white"
              textAnchor="middle"
              fontWeight="bold"
            >
              {f.type}
            </text>
          </g>
        );
      })}

      {/* Message 화살표들 */}
      {messageLayout.map((m, i) => {
        const isReturn = m.action === "RETURN" || m.operation === "RETURN";
        const stroke = isReturn ? "rgb(100 116 139)" : "rgb(60 60 60)";
        const markerEnd = isReturn ? "url(#mdd-arrow-dashed)" : "url(#mdd-arrow)";
        const x1 = m.from_x;
        const x2 = m.to_x;
        const y = m.y;

        // Self-call
        if (m.direction === "self") {
          const xR = x1 + 30;
          return (
            <g key={`msg-${i}`}>
              <path
                d={`M ${x1} ${y} L ${xR} ${y} L ${xR} ${y + 14} L ${x1 + 2} ${y + 14}`}
                fill="none"
                stroke={stroke}
                strokeWidth={1.2}
                markerEnd={markerEnd}
              />
              <text x={xR + 4} y={y - 2} fontSize={10} fill={stroke}>
                {m.seq}: {m.action}
              </text>
            </g>
          );
        }

        const labelX = (x1 + x2) / 2;
        const lapColor = laptimeColor(m.laptime_ms);

        return (
          <g key={`msg-${i}`}>
            <line
              x1={x1}
              y1={y}
              x2={x2}
              y2={y}
              stroke={stroke}
              strokeWidth={1.2}
              strokeDasharray={isReturn ? "4 2" : undefined}
              markerEnd={markerEnd}
            />
            <text
              x={labelX}
              y={y - 4}
              fontSize={10}
              fill={stroke}
              textAnchor="middle"
              fontWeight="500"
            >
              {m.seq}: {m.action}
              {m.primary_table ? ` [${m.primary_table}]` : ""}
            </text>
            {m.laptime_ms != null && (
              <text
                x={labelX}
                y={y + 11}
                fontSize={8}
                fill={lapColor}
                textAnchor="middle"
                fontWeight="bold"
              >
                {m.laptime_ms}ms
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}


// ============================================================
// MetaCard - 우측 통계 카드
// ============================================================
function MetaCard({
  label, main, sub, accent,
}: {
  label: string;
  main: string | number;
  sub?: string;
  accent?: string;
}) {
  return (
    <div className="bg-surface2/50 rounded p-2">
      <div className="text-[10px] text-muted">{label}</div>
      <div className="text-[14px] font-bold tabular-nums" style={{ color: accent }}>
        {main}
      </div>
      {sub && <div className="text-[10px] text-muted">{sub}</div>}
    </div>
  );
}
