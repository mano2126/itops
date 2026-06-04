/**
 * FlowAnimationPopup - 거래 재생 (Flow Animation) 팝업.
 *
 * v3.26.0_hotfix_007 본부장님 통찰:
 *   "사람이 출발해서 딱딱 거쳐 가면서 뭘했다 뭘했다.
 *    입력값도 알고 출력값도 아는데. 획기적인거 하나 만들자."
 *
 * 본부장님 자산 결합 시각화:
 *   - 사람 (거래자) 가 lifeline 사이를 이동하는 애니메이션
 *   - 이동 경로에 번호 매겨진 trail 누적 (걸어온 길)
 *   - 첫 step: 입력값 (REQ_BIZ) 말풍선
 *   - 마지막 step: 출력값 (RES_BIZ) 말풍선
 *   - 재생/일시정지/속도/단계 이동 컨트롤
 */
import { useEffect, useState, useRef, useMemo, useCallback } from "react";
import {
  Play, Pause, RotateCcw, ChevronLeft, ChevronRight,
  FileText, Search, Loader2, AlertCircle, RefreshCw,
  Crosshair, Maximize2,
} from "lucide-react";
import api from "../../api/client";
import PopupShell from "../../components/PopupShell";


export interface Props {
  fileId: number;
  onClose: () => void;
}


interface ParamItem {
  name_en: string;
  name_ko: string;
  value: string;
}


interface FlowStep {
  step: number;
  from_lifeline: string;
  to_lifeline: string;
  from_ko: string | null;
  to_ko: string | null;
  from_tier: number;
  to_tier: number;
  from_color: string;
  to_color: string;
  action: string;
  ko_action: string;
  direction: "forward" | "return";
  trail_color: string;
  laptime_ms: number | null;
  primary_table: string | null;
  ko_table: string | null;
  ko_owner: string | null;
  ko_is_pii: boolean;
  ko_is_encrypted: boolean;
  inputs?: ParamItem[];
  outputs?: ParamItem[];
}


interface Lifeline {
  id: string;
  name: string;
  ko_name: string | null;
  label: string;
  tier: number;
  color_hex: string;
}


interface FlowData {
  steps: FlowStep[];
  lifelines: Lifeline[];
  meta: {
    total_steps: number;
    total_inputs: number;
    total_outputs: number;
    file_id: number;
    guid?: string | null;
  };
}


interface GuidItem {
  guid: string;
  query_count: number;
  total_laptime_ms: number;
  ko_meaning: string | null;
  service_id: string | null;
}


// 레이아웃 상수
const LIFELINE_WIDTH = 130;
const LIFELINE_GAP = 20;
const LEFT_PAD = 40;
const HEADER_HEIGHT = 70;
const CANVAS_PAD_TOP = 20;
const ACTOR_Y = 200;
const TRAIL_Y_BASE = 130;
const TRAIL_Y_OFFSET = 18;  // 단계마다 살짝 아래로 (겹침 방지)


export default function FlowAnimationPopup({ fileId, onClose }: Props) {
  const [guids, setGuids] = useState<GuidItem[]>([]);
  const [selectedGuid, setSelectedGuid] = useState<string | null>(null);
  const [flowData, setFlowData] = useState<FlowData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [guidFilter, setGuidFilter] = useState("");

  // 재생 상태
  const [currentStep, setCurrentStep] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1.0);  // 0.5x ~ 3x
  const playTimerRef = useRef<number | null>(null);

  // v3.26.2_hotfix_039 - 카메라 워크.
  //   cameraMode: 'follow' = 사람을 따라가며 확대,
  //               'fit'    = 전체를 한 화면에 축소.
  //   재생 시작 시 자동 follow, 일시정지/처음으로 시 자동 fit.
  //   [전체보기] 버튼으로 수동 토글도 가능.
  const [cameraMode, setCameraMode] = useState<"follow" | "fit">("fit");

  // GUID 목록 로드 (재사용)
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

  // Flow data 로드
  const loadFlow = useCallback(async () => {
    setLoading(true);
    setError(null);
    setCurrentStep(0);
    setPlaying(false);
    try {
      const params = selectedGuid ? `?guid=${encodeURIComponent(selectedGuid)}` : "";
      const r = await api.get(`/debug-logs/${fileId}/flow-animation${params}`);
      setFlowData(r.data);
    } catch (e: any) {
      setError(e?.response?.data?.detail || e?.message || "거래 재생 데이터 로드 실패");
    } finally {
      setLoading(false);
    }
  }, [fileId, selectedGuid]);

  useEffect(() => { loadFlow(); }, [loadFlow]);

  // 재생 타이머
  useEffect(() => {
    if (playTimerRef.current) {
      clearTimeout(playTimerRef.current);
      playTimerRef.current = null;
    }
    if (!playing || !flowData) return;

    const interval = 1800 / speed;
    playTimerRef.current = window.setTimeout(() => {
      if (currentStep >= flowData.steps.length - 1) {
        setPlaying(false);
      } else {
        setCurrentStep(s => s + 1);
      }
    }, interval);

    return () => {
      if (playTimerRef.current) {
        clearTimeout(playTimerRef.current);
        playTimerRef.current = null;
      }
    };
  }, [playing, currentStep, speed, flowData]);

  function togglePlay() {
    if (!flowData) return;
    if (currentStep >= flowData.steps.length - 1) {
      // 끝났으면 처음부터
      setCurrentStep(0);
      setPlaying(true);
      setCameraMode("follow");  // v3.26.2_hotfix_039
    } else {
      setPlaying(p => {
        const next = !p;
        // v3.26.2_hotfix_039 - 재생=따라가기 / 일시정지=전체보기
        setCameraMode(next ? "follow" : "fit");
        return next;
      });
    }
  }

  function reset() {
    setPlaying(false);
    setCurrentStep(0);
    setCameraMode("fit");  // v3.26.2_hotfix_039 - 처음으로 = 전체보기
  }

  function prevStep() {
    setPlaying(false);
    setCameraMode("follow");  // v3.26.2_hotfix_039 - 수동 이동도 따라감
    setCurrentStep(s => Math.max(0, s - 1));
  }

  function nextStep() {
    if (!flowData) return;
    setPlaying(false);
    setCameraMode("follow");  // v3.26.2_hotfix_039
    setCurrentStep(s => Math.min(flowData.steps.length - 1, s + 1));
  }

  // Lifeline 별 X 좌표 계산
  const lifelineX = useMemo(() => {
    if (!flowData) return new Map<string, number>();
    const m = new Map<string, number>();
    flowData.lifelines.forEach((l, i) => {
      const x = LEFT_PAD + i * (LIFELINE_WIDTH + LIFELINE_GAP) + LIFELINE_WIDTH / 2;
      m.set(l.id, x);
    });
    return m;
  }, [flowData]);

  // 캔버스 가로 너비
  const canvasWidth = useMemo(() => {
    if (!flowData) return 800;
    const n = flowData.lifelines.length;
    return LEFT_PAD * 2 + n * LIFELINE_WIDTH + (n - 1) * LIFELINE_GAP;
  }, [flowData]);

  // 현재 step 정보
  const step = flowData?.steps[currentStep];
  const actorX = step ? (lifelineX.get(step.to_lifeline) ?? LEFT_PAD) : LEFT_PAD;

  // 거래 정보
  const filteredGuids = useMemo(() => {
    if (!guidFilter) return guids;
    const f = guidFilter.toLowerCase();
    return guids.filter(g =>
      g.guid.toLowerCase().includes(f) ||
      (g.ko_meaning && g.ko_meaning.toLowerCase().includes(f)) ||
      (g.service_id && g.service_id.toLowerCase().includes(f))
    );
  }, [guids, guidFilter]);

  const selectedItem = guids.find(g => g.guid === selectedGuid);
  const subtitle = selectedItem
    ? `${selectedItem.ko_meaning || selectedItem.service_id || ""} · 단계 ${currentStep + 1}/${flowData?.steps.length || 0}`
    : "거래 흐름을 단계별 재생";

  const headerActions = (
    <>
      <button onClick={loadFlow} disabled={loading} className="btn-ghost text-[10px]">
        <RefreshCw size={11} className={loading ? "animate-spin" : ""} /> 새로고침
      </button>
    </>
  );

  return (
    <PopupShell
      storageKey="flow_animation_popup_size"
      title="거래 재생 — 사람이 객체들을 거쳐가며 입출력 추적"
      subtitle={subtitle}
      onClose={onClose}
      headerActions={headerActions}
    >
      <div className="flex h-full overflow-hidden">
        {/* 좌측: 거래 선택 (재사용) */}
        <div className="w-72 shrink-0 border-r border-border flex flex-col bg-surface2/20">
          <div className="p-3 border-b border-border/40">
            <div className="flex items-center gap-1.5 mb-2">
              <FileText size={12} className="text-brand" />
              <span className="text-[11px] font-bold">재생할 거래 선택</span>
              <span className="text-[10px] text-muted ml-auto">{filteredGuids.length}/{guids.length}</span>
            </div>
            <div className="flex items-center gap-1 mb-2">
              <Search size={10} className="text-muted" />
              <input
                type="text"
                value={guidFilter}
                onChange={e => setGuidFilter(e.target.value)}
                placeholder="거래 검색..."
                className="flex-1 text-[10px] px-2 py-0.5 rounded border border-border bg-surface"
              />
            </div>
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
                {g.ko_meaning && (
                  <div className="text-[11px] font-bold truncate" title={g.ko_meaning}>
                    {g.ko_meaning}
                  </div>
                )}
                {g.service_id && (
                  <div className="text-[10px] text-muted truncate font-semibold">
                    서비스: {g.service_id}
                  </div>
                )}
                <div className="mono text-[9px] truncate text-muted" title={g.guid}>
                  {g.guid.slice(0, 32)}…
                </div>
                <div className="flex items-center justify-between mt-1 text-[9px] text-muted">
                  <span>호출 {g.query_count}회</span>
                  <span className="tabular-nums font-semibold">{g.total_laptime_ms.toLocaleString()}ms</span>
                </div>
              </button>
            ))}
          </div>
        </div>

        {/* 중앙: 캔버스 + 컨트롤 */}
        <div className="flex-1 flex flex-col overflow-hidden">
          {/* SVG 캔버스 영역 - v3.26.2_hotfix_039: 카메라가 viewBox 로 줌/팬하므로 overflow 불필요 */}
          <div className="flex-1 overflow-hidden bg-white relative">
            {loading ? (
              <div className="flex items-center justify-center h-full">
                <Loader2 size={22} className="animate-spin text-brand" />
                <span className="ml-2 text-xs text-muted">재생 데이터 로드 중...</span>
              </div>
            ) : error ? (
              <div className="p-8 text-center">
                <AlertCircle size={22} className="inline text-danger mb-2" />
                <div className="text-xs text-danger">{error}</div>
              </div>
            ) : !flowData || flowData.steps.length === 0 ? (
              <div className="p-8 text-center text-muted text-xs">
                재생할 거래 step 이 없습니다.
              </div>
            ) : (
              <FlowSvg
                flowData={flowData}
                currentStep={currentStep}
                lifelineX={lifelineX}
                canvasWidth={canvasWidth}
                actorX={actorX}
                cameraMode={cameraMode}
                onMinimapJump={(mode) => setCameraMode(mode)}
              />
            )}
          </div>

          {/* 컨트롤 바 */}
          {flowData && flowData.steps.length > 0 && (
            <div className="border-t border-border bg-surface2/30 p-3">
              <div className="flex items-center gap-2 mb-2">
                <button onClick={togglePlay}
                  className="btn-ghost text-[11px]"
                  style={{
                    background: playing ? "rgb(220 38 38)" : "rgb(13 148 136)",
                    color: "white",
                    padding: "5px 12px",
                    fontWeight: 700,
                  }}>
                  {playing ? <><Pause size={12}/> 일시정지</> : <><Play size={12}/> 재생</>}
                </button>
                <button onClick={reset} className="btn-ghost text-[10px]">
                  <RotateCcw size={11}/> 처음으로
                </button>
                <button onClick={prevStep} disabled={currentStep === 0} className="btn-ghost text-[10px]">
                  <ChevronLeft size={11}/> 이전
                </button>
                <button onClick={nextStep} disabled={currentStep >= flowData.steps.length - 1} className="btn-ghost text-[10px]">
                  다음 <ChevronRight size={11}/>
                </button>

                {/* v3.26.2_hotfix_039 - 카메라 토글 */}
                <button
                  onClick={() => setCameraMode(m => m === "follow" ? "fit" : "follow")}
                  className="btn-ghost text-[10px]"
                  style={{
                    background: cameraMode === "follow" ? "rgb(239 159 39)" : "rgb(100 116 139)",
                    color: "white", fontWeight: 600,
                  }}
                  title={cameraMode === "follow" ? "전체보기로 전환" : "현재 단계 따라가기로 전환"}>
                  {cameraMode === "follow"
                    ? <><Crosshair size={11}/> 따라가는 중</>
                    : <><Maximize2 size={11}/> 전체보기</>}
                </button>

                <span className="text-[10px] text-muted ml-3">속도</span>
                <input
                  type="range"
                  min="0.5"
                  max="3"
                  step="0.5"
                  value={speed}
                  onChange={e => setSpeed(parseFloat(e.target.value))}
                  className="w-24"
                />
                <span className="text-[10px] font-semibold tabular-nums" style={{ minWidth: 30 }}>
                  {speed.toFixed(1)}x
                </span>

                <span className="ml-auto text-[11px] font-bold tabular-nums">
                  단계 {currentStep + 1} / {flowData.steps.length}
                </span>
              </div>

              {/* 진행률 바 */}
              <div className="h-1.5 bg-border/40 rounded overflow-hidden">
                <div
                  className="h-full transition-all duration-300"
                  style={{
                    width: `${((currentStep + 1) / flowData.steps.length) * 100}%`,
                    background: "linear-gradient(90deg, rgb(79 70 229), rgb(13 148 136), rgb(217 119 6))",
                  }}
                />
              </div>
            </div>
          )}
        </div>

        {/* 우측: 단계 정보 + 입출력 */}
        <div className="w-72 shrink-0 border-l border-border bg-surface2/20 overflow-y-auto p-3 gap-2 flex flex-col">
          {step && (
            <>
              {/* 현재 단계 정보 */}
              <div className="bg-surface rounded p-2.5 border-l-4 border border-border/40"
                style={{ borderLeftColor: step.trail_color }}>
                <div className="text-[10px] text-muted mb-0.5">
                  단계 {step.step} · {step.direction === "return" ? "응답" : "호출"}
                </div>
                <div className="text-[12px] font-bold mb-1.5">
                  {step.from_ko || step.from_lifeline}
                  <span className="mx-1 text-muted">→</span>
                  {step.to_ko || step.to_lifeline}
                </div>
                {step.ko_action && (
                  <div className="text-[10px] text-muted italic mb-0.5">
                    동작: {step.ko_action}
                  </div>
                )}
                <div className="text-[9px] mono text-muted truncate">
                  {step.action}
                </div>
                {step.laptime_ms != null && (
                  <div className="text-[10px] mt-1 tabular-nums font-semibold"
                    style={{ color: step.laptime_ms > 100 ? "rgb(220 38 38)" : "rgb(13 148 136)" }}>
                    소요: {step.laptime_ms}ms
                  </div>
                )}
              </div>

              {/* 영향 테이블 */}
              {step.primary_table && (
                <div className="bg-surface rounded p-2 border border-border/40">
                  <div className="text-[10px] text-muted font-semibold mb-1">영향 테이블</div>
                  {step.ko_table && (
                    <div className="text-[11px] font-bold">{step.ko_table}</div>
                  )}
                  <div className="text-[10px] mono text-muted truncate">{step.primary_table}</div>
                  <div className="flex items-center gap-1 mt-0.5 text-[9px]">
                    {step.ko_is_pii && (
                      <span className="px-1 rounded-sm font-bold" style={{ background: "rgb(220 38 38)", color: "white" }}>
                        개인정보
                      </span>
                    )}
                    {step.ko_is_encrypted && (
                      <span className="px-1 rounded-sm font-bold" style={{ background: "rgb(37 99 235)", color: "white" }}>
                        암호화
                      </span>
                    )}
                    {step.ko_owner && (
                      <span className="text-muted ml-auto">담당: {step.ko_owner}</span>
                    )}
                  </div>
                </div>
              )}

              {/* 입력값 (첫 step 에만) */}
              {step.inputs && step.inputs.length > 0 && (
                <div className="bg-surface rounded p-2 border-l-2 border border-border/40"
                  style={{ borderLeftColor: "rgb(13 148 136)" }}>
                  <div className="text-[10px] font-bold mb-1" style={{ color: "rgb(13 148 136)" }}>
                    📥 입력값 ({step.inputs.length}개)
                  </div>
                  {step.inputs.map((p, i) => (
                    <div key={i} className="mb-1 pb-1 border-b border-border/20 last:border-0">
                      <div className="text-[10px] font-bold">{p.name_ko}</div>
                      <div className="text-[9px] mono text-muted">{p.name_en}</div>
                      <div className="text-[10px] mono break-all" style={{ color: "rgb(13 148 136)" }}>
                        {p.value || "(빈값)"}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* 출력값 (마지막 step 에만) */}
              {step.outputs && step.outputs.length > 0 && (
                <div className="bg-surface rounded p-2 border-l-2 border border-border/40"
                  style={{ borderLeftColor: "rgb(79 70 229)" }}>
                  <div className="text-[10px] font-bold mb-1" style={{ color: "rgb(79 70 229)" }}>
                    📤 출력값 ({step.outputs.length}개)
                  </div>
                  {step.outputs.map((p, i) => (
                    <div key={i} className="mb-1 pb-1 border-b border-border/20 last:border-0">
                      <div className="text-[10px] font-bold">{p.name_ko}</div>
                      <div className="text-[9px] mono text-muted">{p.name_en}</div>
                      <div className="text-[10px] mono break-all" style={{ color: "rgb(79 70 229)" }}>
                        {p.value || "(빈값)"}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </PopupShell>
  );
}


// ============================================================
// SVG 캔버스 - lifeline + 사람 + trail + 카메라 워크
//   v3.26.2_hotfix_039:
//   - viewBox 를 동적으로 움직여 줌/팬 카메라 구현.
//   - cameraMode 'follow' = 현재 사람 위치 중심 + 확대,
//                  'fit'  = 전체를 한 화면에.
//   - viewBox 는 requestAnimationFrame 으로 ease 보간 → 부드러움.
//   - 우상단 미니맵으로 전체 흐름 + 현재 카메라 영역 표시.
// ============================================================
function FlowSvg({
  flowData, currentStep, lifelineX, canvasWidth, actorX, cameraMode, onMinimapJump,
}: {
  flowData: FlowData;
  currentStep: number;
  lifelineX: Map<string, number>;
  canvasWidth: number;
  actorX: number;
  cameraMode: "follow" | "fit";
  onMinimapJump: (mode: "follow" | "fit") => void;
}) {
  const sceneHeight = ACTOR_Y + 200;
  const step = flowData.steps[currentStep];

  // 컨테이너 크기 (뷰포트 종횡비 계산용)
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [wrap, setWrap] = useState({ w: 900, h: 460 });
  useEffect(() => {
    if (!wrapRef.current) return;
    const ro = new ResizeObserver(entries => {
      for (const e of entries) {
        const { width, height } = e.contentRect;
        if (width > 0 && height > 0) setWrap({ w: width, h: height });
      }
    });
    ro.observe(wrapRef.current);
    return () => ro.disconnect();
  }, []);

  // ── 목표 viewBox 계산 ──
  //   follow: 현재 사람을 가운데 두고 확대 (lifeline 3~4개 폭).
  //   fit:    전체 장면을 컨테이너 종횡비에 맞춰.
  const aspect = wrap.w / Math.max(1, wrap.h);
  const target = useMemo(() => {
    if (cameraMode === "follow") {
      // 확대: 화면에 lifeline 약 3.4개 폭이 보이도록
      const vw = Math.min(canvasWidth, (LIFELINE_WIDTH + LIFELINE_GAP) * 3.4);
      const vh = vw / aspect;
      let x = actorX - vw / 2;
      // 좌우 경계 클램프
      x = Math.max(0, Math.min(x, canvasWidth - vw));
      // 세로: 사람(ACTOR_Y) 이 살짝 아래쪽에 오도록
      let y = ACTOR_Y - vh * 0.62;
      y = Math.max(0, Math.min(y, Math.max(0, sceneHeight - vh)));
      return { x, y, w: vw, h: vh };
    }
    // fit: 전체
    let vw = canvasWidth;
    let vh = vw / aspect;
    if (vh < sceneHeight) { vh = sceneHeight; vw = vh * aspect; }
    const x = (canvasWidth - vw) / 2;
    const y = (sceneHeight - vh) / 2;
    return { x, y, w: vw, h: vh };
  }, [cameraMode, actorX, canvasWidth, sceneHeight, aspect]);

  // ── viewBox 보간 (ease-out) ──
  const [cam, setCam] = useState(target);
  const camRef = useRef(cam);
  const rafRef = useRef<number | null>(null);
  useEffect(() => {
    const from = { ...camRef.current };
    const to = target;
    const t0 = performance.now();
    const DUR = 620;
    const ease = (t: number) => 1 - Math.pow(1 - t, 3);  // cubic ease-out
    function tick(now: number) {
      const p = Math.min(1, (now - t0) / DUR);
      const e = ease(p);
      const c = {
        x: from.x + (to.x - from.x) * e,
        y: from.y + (to.y - from.y) * e,
        w: from.w + (to.w - from.w) * e,
        h: from.h + (to.h - from.h) * e,
      };
      camRef.current = c;
      setCam(c);
      if (p < 1) rafRef.current = requestAnimationFrame(tick);
    }
    rafRef.current = requestAnimationFrame(tick);
    return () => { if (rafRef.current) cancelAnimationFrame(rafRef.current); };
  }, [target]);

  const viewBox = `${cam.x} ${cam.y} ${cam.w} ${cam.h}`;

  return (
    <div ref={wrapRef} className="w-full h-full relative">
      <svg
        width="100%"
        height="100%"
        viewBox={viewBox}
        preserveAspectRatio="xMidYMid meet"
        xmlns="http://www.w3.org/2000/svg"
      >
        <defs>
          <marker id="flow-trail-arrow" viewBox="0 0 10 10" refX="8" refY="5"
            markerWidth="6" markerHeight="6" orient="auto">
            <path d="M2 1L8 5L2 9" fill="none" stroke="context-stroke" strokeWidth="1.5" strokeLinecap="round"/>
          </marker>
          <filter id="flow-actor-glow" x="-80%" y="-80%" width="260%" height="260%">
            <feGaussianBlur stdDeviation="5" result="b"/>
            <feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge>
          </filter>
        </defs>

        <rect x="0" y="0" width={canvasWidth} height={sceneHeight} fill="white"/>

        {/* Trail - 현재까지의 모든 step 경로 */}
        <g>
          {flowData.steps.slice(0, currentStep + 1).map((s, i) => {
            if (i === 0) return null;
            const fromX = lifelineX.get(s.from_lifeline);
            const toX = lifelineX.get(s.to_lifeline);
            if (fromX == null || toX == null) return null;
            const isReturn = s.direction === "return";
            const isCurrent = i === currentStep;
            const opacity = isCurrent ? 0.95 : (isReturn ? 0.32 : 0.4);
            const dasharray = isReturn ? "4 3" : undefined;
            const yOffset = i * TRAIL_Y_OFFSET;
            const baseY = TRAIL_Y_BASE + yOffset;
            const midX = (fromX + toX) / 2;
            const midY = baseY - 8;
            return (
              <g key={`trail-${i}`}>
                <path
                  d={`M ${fromX} ${ACTOR_Y} Q ${midX} ${midY} ${toX} ${ACTOR_Y}`}
                  fill="none"
                  stroke={s.trail_color}
                  strokeWidth={isCurrent ? 3.5 : 2}
                  strokeLinecap="round"
                  opacity={opacity}
                  strokeDasharray={dasharray}
                  markerEnd="url(#flow-trail-arrow)"
                />
                <circle cx={midX} cy={midY} r={isCurrent ? 11 : 9}
                  fill={s.trail_color} opacity={isCurrent ? 1 : 0.9}/>
                <text x={midX} y={midY + 3} fontSize={isCurrent ? 11 : 10} fontWeight="bold"
                  fill="white" textAnchor="middle">{s.step}</text>
              </g>
            );
          })}
        </g>

        {/* Lifeline 박스 */}
        {flowData.lifelines.map(l => {
          const x = lifelineX.get(l.id);
          if (x == null) return null;
          const boxX = x - LIFELINE_WIDTH / 2;
          const isActive = step && (step.from_lifeline === l.id || step.to_lifeline === l.id);
          const isCurrent = step && step.to_lifeline === l.id;
          const isVisited = currentStep > 0 && flowData.steps.slice(0, currentStep + 1).some(
            s => s.from_lifeline === l.id || s.to_lifeline === l.id
          );
          return (
            <g key={l.id}>
              {isCurrent && (
                <rect x={boxX - 4} y={CANVAS_PAD_TOP - 4}
                  width={LIFELINE_WIDTH + 8} height={HEADER_HEIGHT + 8} rx={9}
                  fill="none" stroke={l.color_hex} strokeWidth={3} opacity={0.55}/>
              )}
              <rect
                x={boxX} y={CANVAS_PAD_TOP}
                width={LIFELINE_WIDTH} height={HEADER_HEIGHT} rx={6}
                fill={l.color_hex}
                opacity={isCurrent ? 1.0 : (isActive ? 0.95 : (isVisited ? 0.7 : 0.55))}
              />
              <text x={x} y={CANVAS_PAD_TOP + 18} fontSize={8}
                fill="white" textAnchor="middle" opacity={0.85}>{l.label}</text>
              <text x={x} y={CANVAS_PAD_TOP + 35} fontSize={11} fontWeight="bold"
                fill="white" textAnchor="middle">
                {l.name.length > 15 ? l.name.slice(0, 14) + "…" : l.name}
              </text>
              {l.ko_name && (
                <text x={x} y={CANVAS_PAD_TOP + 51} fontSize={9}
                  fill="white" textAnchor="middle" opacity={0.95} fontWeight="500">
                  {l.ko_name.length > 17 ? l.ko_name.slice(0, 16) + "…" : l.ko_name}
                </text>
              )}
              <line x1={x} y1={CANVAS_PAD_TOP + HEADER_HEIGHT + 4} x2={x} y2={sceneHeight - 10}
                stroke="rgb(180 180 180)" strokeWidth={1} strokeDasharray="3 3"/>
            </g>
          );
        })}

        {/* 사람 (거래자) */}
        <g transform={`translate(${actorX}, ${ACTOR_Y})`}>
          <circle r={22} fill="none" stroke="#EF9F27" strokeWidth={2} opacity={0.5}>
            <animate attributeName="r" from="16" to="30" dur="1.2s" repeatCount="indefinite"/>
            <animate attributeName="opacity" from="0.6" to="0" dur="1.2s" repeatCount="indefinite"/>
          </circle>
          <g filter="url(#flow-actor-glow)">
            <circle r={14} fill="#EF9F27"/>
            <circle cx={0} cy={-4} r={4} fill="white"/>
            <path d="M -4 0 Q 0 -2 4 0 L 4 8 Q 0 12 -4 8 Z" fill="white"/>
          </g>
        </g>
      </svg>

      {/* ── 미니맵 (우상단) ── */}
      <FlowMinimap
        flowData={flowData}
        lifelineX={lifelineX}
        canvasWidth={canvasWidth}
        sceneHeight={sceneHeight}
        currentStep={currentStep}
        actorX={actorX}
        cam={cam}
        cameraMode={cameraMode}
        onJump={onMinimapJump}
      />
    </div>
  );
}


// 미니맵 - 전체 흐름 축소판 + 현재 카메라 영역
function FlowMinimap({
  flowData, lifelineX, canvasWidth, sceneHeight, currentStep, actorX, cam, cameraMode, onJump,
}: {
  flowData: FlowData;
  lifelineX: Map<string, number>;
  canvasWidth: number;
  sceneHeight: number;
  currentStep: number;
  actorX: number;
  cam: { x: number; y: number; w: number; h: number };
  cameraMode: "follow" | "fit";
  onJump: (mode: "follow" | "fit") => void;
}) {
  const MM_W = 196;
  const scale = MM_W / canvasWidth;
  const MM_H = sceneHeight * scale;
  return (
    <div
      className="absolute top-2 right-2 rounded border border-border/60 shadow-lg overflow-hidden"
      style={{ width: MM_W, background: "rgba(255,255,255,0.95)" }}
      title="미니맵 — 클릭하면 전체보기 / 따라가기 전환">
      <div className="px-2 py-0.5 text-[9px] font-bold text-muted bg-surface2/60 flex items-center justify-between">
        <span>전체 흐름</span>
        <span className="tabular-nums">{currentStep + 1}/{flowData.steps.length}</span>
      </div>
      <svg
        width={MM_W} height={MM_H}
        viewBox={`0 0 ${canvasWidth} ${sceneHeight}`}
        onClick={() => onJump(cameraMode === "follow" ? "fit" : "follow")}
        style={{ cursor: "pointer", display: "block" }}
      >
        <rect x="0" y="0" width={canvasWidth} height={sceneHeight} fill="white"/>
        {/* lifeline 점 */}
        {flowData.lifelines.map(l => {
          const x = lifelineX.get(l.id);
          if (x == null) return null;
          return <rect key={l.id} x={x - LIFELINE_WIDTH / 2} y={CANVAS_PAD_TOP}
            width={LIFELINE_WIDTH} height={HEADER_HEIGHT} rx={6} fill={l.color_hex} opacity={0.6}/>;
        })}
        {/* 지나온 trail */}
        {flowData.steps.slice(0, currentStep + 1).map((s, i) => {
          if (i === 0) return null;
          const fromX = lifelineX.get(s.from_lifeline);
          const toX = lifelineX.get(s.to_lifeline);
          if (fromX == null || toX == null) return null;
          return <line key={i} x1={fromX} y1={ACTOR_Y} x2={toX} y2={ACTOR_Y}
            stroke={s.trail_color} strokeWidth={6} opacity={0.5} strokeLinecap="round"/>;
        })}
        {/* 현재 사람 위치 */}
        <circle cx={actorX} cy={ACTOR_Y} r={20} fill="#EF9F27"/>
        {/* 현재 카메라 영역 */}
        <rect x={cam.x} y={cam.y} width={cam.w} height={cam.h}
          fill="rgba(79,70,229,0.12)" stroke="rgb(79 70 229)" strokeWidth={6}/>
      </svg>
    </div>
  );
}
