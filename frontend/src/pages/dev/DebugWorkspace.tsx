/**
 * Debugging... 워크스페이스 (개발자 작업 화면).
 *
 * 변경 (v0.79):
 *  6. 헤더 "Debug 분석" → "Debugging..."
 *  7. 좌측 "내 디버그 목록" → "Debug 진행"
 *  8. 우측 헤더에 [담당자 / 일자 / 파일명] 정렬 가능 컬럼
 *  9. 좌측 하단 카운트 옆에 "+ 새 로그 업로드" 추가 노출
 *  4. 헤더 주 서비스 옆 한글명 표시
 *  5. 에러 클릭 시 해당 위치(line)로 스크롤
 */
import { useEffect, useState, useCallback, useRef } from "react";
import { useSearchParams, useNavigate } from "react-router-dom";
import {
  Upload, Search, RefreshCw, FileText, AlertCircle, Database,
  UserCheck, Trash2, Bug, Network, Code, X, Plus, ArrowUpDown,
  ArrowUp, ArrowDown, GitBranch, ListTree, Activity, Layers,
  ChevronDown, ChevronRight, Brain, Sparkles,
  // v3.26.0 - MDD 분석도 / 흐름 / 인덱스 권고
  Workflow, Lightbulb,
  // v3.26.0_hotfix_007 - 거래 재생
  PlayCircle,
  // v3.26.10_hotfix_059 - 쿼리 행 튜닝중 표시
  Loader2,
  // v3.26.10_hotfix_063 - 좌측 파일 목록 튜닝중 톱니
  Settings,
} from "lucide-react";
import api from "../../api/client";
import { copyToClipboard } from "../../utils/clipboardUtils";
import { useApp } from "../../store";
import MindMapPopup from "../../components/MindMapPopup";
import HierarchyPopup from "../../components/HierarchyPopup";
import HierarchyTimelinePopup from "../../components/HierarchyTimelinePopup";
import HierarchyBusinessPopup from "../../components/HierarchyBusinessPopup";
import { useFileDrop } from "../../hooks/useFileDrop";
import QueryTuningPanel from "./QueryTuningPanel";  // v3.25.8 - AI 쿼리 튜닝
// v3.26.0 - 개발자 필살기 3종 (hotfix_004: 팝업 모달로 변경)
import MddSequenceDiagramPopup from "./MddSequenceDiagramPopup";
import FlowTreePopup from "./FlowTreePopup";
import IndexAdvisorPopup from "./IndexAdvisorPopup";
// v3.26.0_hotfix_007 - 거래 재생
import FlowAnimationPopup from "./FlowAnimationPopup";

// v3.26.0 - Tab 타입에 mdd/flow/index 추가
type Tab = "errors" | "queries" | "events" | "parameters" | "tables" | "assignments"
         | "mdd" | "flow" | "index";
// v2.8 - 좌측 목록 정렬 키 (6가지)
type SortKey = "uploaded_at" | "uploaded_by" | "trade_date" | "filename" | "service" | "errors";

export default function DebugWorkspace() {
  const me = useApp(s => s.user);
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();  // v3.25.0 - AI 분석 화면으로 이동
  
  // v3.25.2 - 좌측 패널 폭 (드래그 + localStorage 영구 저장)
  const [leftWidth, setLeftWidth] = useState<number>(() => {
    try {
      const saved = localStorage.getItem("debug-workspace.leftWidth");
      if (saved) {
        const v = parseInt(saved);
        if (v >= 280 && v <= 800) return v;
      }
    } catch {}
    return 420;  // 기본값 (260 → 420)
  });
  useEffect(() => {
    try { localStorage.setItem("debug-workspace.leftWidth", String(leftWidth)); } catch {}
  }, [leftWidth]);
  
  // 드래그 핸들러
  const draggingRef = useRef<{ startX: number; origW: number } | null>(null);
  const onLeftResizeStart = useCallback((e: React.MouseEvent) => {
    draggingRef.current = { startX: e.clientX, origW: leftWidth };
    e.preventDefault();
  }, [leftWidth]);
  useEffect(() => {
    function onMove(e: MouseEvent) {
      if (!draggingRef.current) return;
      const d = draggingRef.current;
      const next = Math.max(280, Math.min(800, d.origW + e.clientX - d.startX));
      setLeftWidth(next);
    }
    function onUp() { draggingRef.current = null; }
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, []);
  
  // 좌측
  const [files, setFiles] = useState<any[]>([]);
  const [filesLoading, setFilesLoading] = useState(false);
  // v3.9 - 파일 클릭 시 상세 데이터 로딩 (큰 로그면 시간 걸림)
  const [detailLoading, setDetailLoading] = useState(false);
  const [q, setQ] = useState("");
  const [showMine, setShowMine] = useState(false);
  // v2.8 - 좌측 목록 정렬 (기본: 최신순)
  const [sortKey, setSortKey] = useState<SortKey>("uploaded_at");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");

  // v1.2 - 페이지 이동 후 복귀 시 상태 유지 (sessionStorage)
  // URL ?file=N 우선, 없으면 sessionStorage
  function _readSession(): any {
    try {
      const raw = sessionStorage.getItem("debug-workspace-state");
      return raw ? JSON.parse(raw) : {};
    } catch { return {}; }
  }
  const _savedState = _readSession();
  
  // 선택
  const [selectedId, setSelectedId] = useState<number | null>(
    params.get("file") ? parseInt(params.get("file")!) : (_savedState.selectedId ?? null)
  );
  
  // v3.26.10_hotfix_063 - AI 튜닝 진행중인 파일 (좌측 목록 톱니 표시)
  //   서버 /in-progress(hotfix_057) 의 items[].file_id 기준, 4초 폴링.
  const [tuningFileIds, setTuningFileIds] = useState<Set<number>>(new Set());
  useEffect(() => {
    // 톱니 회전 keyframes 1회 주입 (인라인 animation 이 참조)
    if (!document.getElementById("dw-gear-kf")) {
      const st = document.createElement("style");
      st.id = "dw-gear-kf";
      st.textContent = "@keyframes dwGearSpin{ from{ transform:rotate(0deg);} to{ transform:rotate(360deg);} }";
      document.head.appendChild(st);
    }
    let alive = true;
    async function poll() {
      try {
        const { data } = await api.get("/query-tuning/in-progress", { timeout: 10000 });
        if (!alive) return;
        const fids = (data?.items || []).map((x: any) => x.file_id).filter((v: any) => v != null);
        setTuningFileIds(new Set(fids));
      } catch { /* 폴링은 조용히 실패 */ }
    }
    poll();
    const t = setInterval(poll, 4000);
    return () => { alive = false; clearInterval(t); };
  }, []);
  
  // 우측 데이터
  const [file, setFile] = useState<any>(null);
  const [errors, setErrors] = useState<any[]>([]);
  const [tables, setTables] = useState<any[]>([]);
  const [assignments, setAssignments] = useState<any[]>([]);
  const [queries, setQueries] = useState<any[]>([]);
  const [events, setEvents] = useState<any[]>([]);
  const [parameters, setParameters] = useState<any[]>([]);
  const [tab, setTab] = useState<Tab>(_savedState.tab ?? "errors");
  
  // v3.19 - 탭 데이터 클라이언트 캐시 (file_id → tab → data)
  // 같은 파일 다시 클릭하면 즉시 표시, 다른 탭 클릭 시 lazy load
  const tabCacheRef = useRef<Map<string, any>>(new Map());
  const [tabLoading, setTabLoading] = useState<Tab | null>(null);

  // 모달 - v1.2 페이지 이동 후 복귀 시 자동 재오픈
  const [uploadOpen, setUploadOpen] = useState(false);
  const [mindmapOpen, setMindmapOpen] = useState(false);
  const [hierarchyOpen, setHierarchyOpen] = useState(_savedState.hierarchyOpen ?? false);
  const [hierarchy2Open, setHierarchy2Open] = useState(_savedState.hierarchy2Open ?? false);
  const [hierarchy3Open, setHierarchy3Open] = useState(_savedState.hierarchy3Open ?? false);
  // v3.26.0_hotfix_004 - 개발자 필살기 팝업 (탭 클릭 시 열림)
  const [mddPopupOpen, setMddPopupOpen] = useState(false);
  const [flowPopupOpen, setFlowPopupOpen] = useState(false);
  const [indexPopupOpen, setIndexPopupOpen] = useState(false);
  // v3.26.0_hotfix_007 - 거래 재생 팝업
  const [flowPlayPopupOpen, setFlowPlayPopupOpen] = useState(false);
  // v3.1 - Phase 분석 로딩 모달 (큰 로그는 시간 걸림 → 사용자에게 시각적 피드백)
  const [analyzing, setAnalyzing] = useState<{ phase: "II" | "III" | null; fileName?: string }>({ phase: null });
  const [timeline, setTimeline] = useState<any[]>([]);
  const [opsData, setOpsData] = useState<any>(null);  // {operations, insights}
  const [checkedIds, setCheckedIds] = useState<Set<number>>(new Set());  // v0.97 - 다중 선택
  
  // v3.0 - 파일 한 개 드래그 / 모달 둘 다 처리
  // v3.23 - .gz 압축 파일 지원 + 큰 파일 안내
  // v3.24 - .zip 압축도 추가 (알집/7-Zip/Windows 표준)
  const [quickUploading, setQuickUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<{ percent: number; sizeMb: number } | null>(null);
  const handleDroppedFile = useCallback(async (f: File) => {
    if (quickUploading) return;
    
    // v3.23/24 - 50MB 이상 비압축 파일이면 압축 권장 안내 (취소 가능)
    const sizeMb = f.size / (1024 * 1024);
    const lname = f.name.toLowerCase();
    const isCompressed = lname.endsWith(".gz") || lname.endsWith(".zip");
    if (sizeMb >= 50 && !isCompressed) {
      const ok = confirm(
        `${f.name} (${sizeMb.toFixed(1)} MB)\n\n` +
        `이 파일을 .gz 또는 .zip으로 압축하시면 전송이 훨씬 빨라집니다 ` +
        `(텍스트 로그는 보통 90% 이상 압축).\n\n` +
        `이대로 업로드하시겠습니까?`
      );
      if (!ok) return;
    }
    
    setQuickUploading(true);
    setUploadProgress({ percent: 0, sizeMb });
    try {
      const fd = new FormData();
      fd.append("file", f);
      fd.append("description", "");
      const { data } = await api.post("/debug-logs", fd, {
        headers: { "Content-Type": "multipart/form-data" },
        onUploadProgress: (e) => {
          if (e.total) {
            const pct = Math.round((e.loaded / e.total) * 100);
            setUploadProgress({ percent: pct, sizeMb });
          }
        },
      });
      setSelectedId(data.id);
      await loadFiles();
    } catch (e: any) {
      alert("업로드 실패: " + (e.response?.data?.detail || e.message));
    } finally {
      setQuickUploading(false);
      setUploadProgress(null);
    }
  }, [quickUploading]);
  const { isDragging: cardDragging, dropProps: cardDropProps } = useFileDrop({
    accept: [".txt", ".log", ".gz", ".zip"],
    onFile: handleDroppedFile,
  });
  const [vizData, setVizData] = useState<any>(null);

  // 5번 - 에러 라인 클릭 시 해당 에러 카드로 스크롤
  const errorRefs = useRef<Record<number, HTMLDivElement | null>>({});
  const [highlightedErrorId, setHighlightedErrorId] = useState<number | null>(null);

  const loadFiles = useCallback(async () => {
    setFilesLoading(true);
    try {
      // v2.8 - 백엔드 정렬은 일부 키만 지원, 나머지는 클라이언트 정렬 (mine_first도 sortKey 따라 OFF)
      const backendKeys = ["uploaded_at", "uploaded_by", "trade_date", "filename"] as const;
      const useBackend = (backendKeys as readonly string[]).includes(sortKey);
      const p: any = { page: 1, page_size: 100, mine_only: showMine, mine_first: !useBackend };
      if (q) p.q = q;
      if (useBackend) {
        p.sort_by = sortKey;
        p.sort_dir = sortDir;
      }
      const { data } = await api.get("/debug-logs", { params: p });
      setFiles(data.items || []);
      if (!selectedId && data.items?.length > 0) {
        const myFirst = data.items.find((x: any) => x.is_mine);
        setSelectedId(myFirst ? myFirst.id : data.items[0].id);
      }
    } finally { setFilesLoading(false); }
  }, [q, showMine, sortKey, sortDir]);

  useEffect(() => { loadFiles(); }, [loadFiles]);

  const loadDetail = useCallback(async () => {
    if (!selectedId) {
      setFile(null);
      setErrors([]); setTables([]); setAssignments([]);
      setQueries([]); setEvents([]); setParameters([]);
      // v3.5 - opsData/vizData/timeline은 Phase-III/II 데이터 → 캐시로 관리, 여기선 손대지 않음
      return;
    }
    // v3.5 - selectedId 바뀌어도 opsData는 클리어하지 않음 (Phase-III 분석 직후 selectedId effect로 인한 덮어쓰기 방지)
    // 캐시는 file_id별이므로 다른 파일 선택 시 자연스레 다른 데이터 로드됨
    setDetailLoading(true);  // v3.9
    const _t0 = performance.now();
    try {
      // v3.20 - cache-busting 제거 (백엔드가 60초 메모리 캐시 적용 → 적극 활용)
      // 쓰기 작업(할당 변경 등) 후엔 backend가 자동 invalidate
      const f = await api.get(`/debug-logs/${selectedId}`);
      const _t_api = performance.now() - _t0;
      setFile(f.data);
      
      // 클라이언트 캐시 복원 (다른 파일 갔다 돌아와도 즉시 표시)
      const cacheKey = (t: Tab) => `${selectedId}:${t}`;
      const restore = (t: Tab, setter: (v: any[]) => void) => {
        const cached = tabCacheRef.current.get(cacheKey(t));
        setter(cached || []);
      };
      restore("errors", setErrors);
      restore("tables", setTables);
      restore("queries", setQueries);
      restore("events", setEvents);
      restore("parameters", setParameters);
      restore("assignments", setAssignments);
      const _t_total = performance.now() - _t0;
      console.log(`[loadDetail] file=${selectedId} api=${_t_api.toFixed(0)}ms total=${_t_total.toFixed(0)}ms`);
    } catch (e: any) {
      setFile(null);
      // v3.12 - 에러를 콘솔에만 기록 (loadDetail은 effect라 alert는 부담)
      console.error("[loadDetail] 실패:", e?.message, e?.config?.url);
    } finally {
      setDetailLoading(false);
    }
  }, [selectedId]);
  
  // v3.19 - 탭별 lazy load + 클라이언트 캐시
  // 활성 탭이 바뀌거나 새 파일 선택 시 호출됨. 캐시 hit 시 즉시 반환, miss 시 fetch.
  const loadTabData = useCallback(async (targetTab: Tab) => {
    if (!selectedId) return;
    // v3.26.0 - mdd/flow/index 탭은 자체 컴포넌트가 직접 API 호출
    if (targetTab === "mdd" || targetTab === "flow" || targetTab === "index") {
      return;
    }
    const cacheKey = `${selectedId}:${targetTab}`;
    const cached = tabCacheRef.current.get(cacheKey);
    if (cached) {
      // 캐시 hit - 즉시 적용
      switch (targetTab) {
        case "errors": setErrors(cached); break;
        case "tables": setTables(cached); break;
        case "queries": setQueries(cached); break;
        case "events": setEvents(cached); break;
        case "parameters": setParameters(cached); break;
        case "assignments": setAssignments(cached); break;
      }
      return;
    }
    // 캐시 miss - fetch
    setTabLoading(targetTab);
    const _t0 = performance.now();
    try {
      // v3.20 - cache-busting 제거
      const r = await api.get(`/debug-logs/${selectedId}/${targetTab}`);
      const _t_api = performance.now() - _t0;
      const data = r.data || [];
      tabCacheRef.current.set(cacheKey, data);
      switch (targetTab) {
        case "errors": setErrors(data); break;
        case "tables": setTables(data); break;
        case "queries": setQueries(data); break;
        case "events": setEvents(data); break;
        case "parameters": setParameters(data); break;
        case "assignments": setAssignments(data); break;
      }
      const size = Array.isArray(data) ? data.length : 0;
      console.log(`[loadTabData ${targetTab}] file=${selectedId} api=${_t_api.toFixed(0)}ms size=${size}`);
    } catch (e: any) {
      console.error(`[loadTabData ${targetTab}]`, e?.message);
    } finally {
      setTabLoading(null);
    }
  }, [selectedId]);
  
  // 활성 탭 변경 또는 파일 변경 시 lazy load (캐시 hit 시 즉시)
  useEffect(() => {
    if (selectedId && file) loadTabData(tab);
  }, [selectedId, tab, file, loadTabData]);

  useEffect(() => { loadDetail(); }, [loadDetail]);

  useEffect(() => {
    const next: Record<string, string> = {};
    if (selectedId) next.file = String(selectedId);
    setParams(next, { replace: true });
  }, [selectedId]);
  
  // v1.2 - 상태 변경 시마다 sessionStorage 저장 (페이지 이동 후 복귀 시 복원)
  useEffect(() => {
    try {
      sessionStorage.setItem("debug-workspace-state", JSON.stringify({
        selectedId, tab,
        hierarchyOpen, hierarchy2Open, hierarchy3Open,
      }));
    } catch {}
  }, [selectedId, tab, hierarchyOpen, hierarchy2Open, hierarchy3Open]);
  
  // v1.2 - 복귀 시 hierarchy3가 열려있어야 하면 데이터 다시 로드
  useEffect(() => {
    if (hierarchy3Open && selectedId && !opsData) {
      const cb = `?_=${Date.now()}`;
      Promise.all([
        api.get(`/debug-logs/${selectedId}/mindmap${cb}`, { timeout: 300000 }),
        api.get(`/debug-logs/${selectedId}/operations${cb}`, { timeout: 300000 }),
      ]).then(([m, ops]) => {
        setVizData(m.data);
        setOpsData(ops.data || null);
      }).catch(() => {});
    }
    if (hierarchy2Open && selectedId && !timeline.length) {
      const cb = `?_=${Date.now()}`;
      Promise.all([
        api.get(`/debug-logs/${selectedId}/mindmap${cb}`, { timeout: 300000 }),
        api.get(`/debug-logs/${selectedId}/timeline${cb}`, { timeout: 300000 }),
      ]).then(([m, tl]) => {
        setVizData(m.data);
        setTimeline(tl.data || []);
      }).catch(() => {});
    }
    if (hierarchyOpen && selectedId && !vizData) {
      api.get(`/debug-logs/${selectedId}/mindmap?_=${Date.now()}`, { timeout: 300000 })
        .then(({ data }) => setVizData(data)).catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId]);

  // v3.4 - Phase-II/III 결과 캐시 (file_id별)
  // 같은 파일 재분석 시 즉시 표시 (네트워크 호출 X)
  // file 삭제/재업로드 시 selectedId 변경되면 자동 무효화
  const phase3CacheRef = useRef<Map<number, { vizData: any; opsData: any }>>(new Map());
  const phase2CacheRef = useRef<Map<number, { vizData: any; timeline: any[] }>>(new Map());

  async function deleteFile(id: number) {
    if (!confirm("이 디버그 로그를 삭제하시겠습니까?")) return;
    await api.delete(`/debug-logs/${id}`);
    if (selectedId === id) setSelectedId(null);
    setCheckedIds(prev => { const n = new Set(prev); n.delete(id); return n; });
    // v3.4 - 캐시 클리어 (재업로드 시 옛 데이터 안 보이게)
    phase3CacheRef.current.delete(id);
    phase2CacheRef.current.delete(id);
    loadFiles();
  }

  // v0.97 - 다중 체크 + 일괄 삭제
  // v3.25.6 - 백엔드 batch API로 1번 호출 (이전: 1건씩 직렬 호출 → 100MB+ N개면 매우 느림)
  async function deleteCheckedFiles() {
    const ids = Array.from(checkedIds);
    if (ids.length === 0) return;
    if (!confirm(`선택한 ${ids.length}건의 디버그 로그를 삭제하시겠습니까?`)) return;
    
    try {
      // batch-delete - 한 번의 API 호출로 모두 삭제 (백엔드에서 트랜잭션 처리)
      const { data } = await api.post(
        "/debug-logs/batch-delete",
        { file_ids: ids },
        { timeout: 300000 }  // 5분 (큰 파일 cascade 삭제는 시간 걸림)
      );
      
      // 캐시 정리
      ids.forEach(id => {
        phase3CacheRef.current.delete(id);
        phase2CacheRef.current.delete(id);
      });
      
      // 결과 안내
      const deleted = data?.deleted_count ?? ids.length;
      const skipped = data?.skipped_count ?? 0;
      if (skipped > 0) {
        alert(`${deleted}건 삭제 완료, ${skipped}건 권한 없어 건너뜀.`);
      }
      
      if (selectedId !== null && checkedIds.has(selectedId)) setSelectedId(null);
      setCheckedIds(new Set());
      loadFiles();
    } catch (e: any) {
      alert(`일괄 삭제 실패: ${e?.response?.data?.detail || e?.message}`);
    }
  }
  
  function toggleChecked(id: number) {
    setCheckedIds(prev => {
      const n = new Set(prev);
      if (n.has(id)) n.delete(id); else n.add(id);
      return n;
    });
  }
  
  function toggleAllChecked(visibleIds: number[]) {
    setCheckedIds(prev => {
      const allChecked = visibleIds.every(id => prev.has(id));
      if (allChecked) {
        const n = new Set(prev);
        visibleIds.forEach(id => n.delete(id));
        return n;
      } else {
        const n = new Set(prev);
        visibleIds.forEach(id => n.add(id));
        return n;
      }
    });
  }

  async function showMindmap() {
    if (!selectedId) return;
    try {
      const { data } = await api.get(`/debug-logs/${selectedId}/mindmap?_=${Date.now()}`, { timeout: 300000 });
      setVizData(data);
      setMindmapOpen(true);
    } catch {}
  }

  async function showHierarchy() {
    if (!selectedId) return;
    try {
      const { data } = await api.get(`/debug-logs/${selectedId}/mindmap?_=${Date.now()}`, { timeout: 300000 });
      setVizData(data);
      setHierarchyOpen(true);
    } catch {}
  }

  // v0.85 - 시간순 트리 (계층 II)
  async function showHierarchy2() {
    if (!selectedId) return;
    
    // v3.4 - 캐시 hit이면 즉시 표시
    const cached = phase2CacheRef.current.get(selectedId);
    if (cached) {
      setVizData(cached.vizData);
      setTimeline(cached.timeline);
      setHierarchy2Open(true);
      return;
    }
    
    const fileName = files.find(f => f.id === selectedId)?.filename;
    setAnalyzing({ phase: "II", fileName });
    try {
      const cb = `?_=${Date.now()}`;
      const [m, tl] = await Promise.all([
        api.get(`/debug-logs/${selectedId}/mindmap${cb}`, { timeout: 300000 }),
        api.get(`/debug-logs/${selectedId}/timeline${cb}`, { timeout: 300000 }),
      ]);
      const tlPayload = tl.data || [];
      setVizData(m.data);
      setTimeline(tlPayload);
      phase2CacheRef.current.set(selectedId, { vizData: m.data, timeline: tlPayload });
      setHierarchy2Open(true);
    } catch (e: any) {
      const msg = e?.response?.data?.detail || e?.message || "알 수 없는 오류";
      alert(`Phase-II 분석 실패\n${msg}`);
      console.error("[Phase-II] 실패:", e);
    }
    finally {
      setAnalyzing({ phase: null });
    }
  }

  // v3.4 - Phase-II/III 결과 캐시는 위에서 선언됨
  
  // v0.93 - 비즈니스 컴포넌트 트리
  async function showHierarchy3() {
    if (!selectedId) return;
    
    // v3.4 - 캐시 hit이면 즉시 표시
    const cached = phase3CacheRef.current.get(selectedId);
    if (cached) {
      setVizData(cached.vizData);
      setOpsData(cached.opsData);
      setHierarchy3Open(true);
      return;
    }
    
    const fileName = files.find(f => f.id === selectedId)?.filename;
    setAnalyzing({ phase: "III", fileName });
    try {
      const cb = `?_=${Date.now()}`;
      const [m, ops] = await Promise.all([
        api.get(`/debug-logs/${selectedId}/mindmap${cb}`, { timeout: 300000 }),
        api.get(`/debug-logs/${selectedId}/operations${cb}`, { timeout: 300000 }),
      ]);
      const opsPayload = ops.data || null;
      setVizData(m.data);
      setOpsData(opsPayload);
      // v3.4 - 캐시에 저장
      phase3CacheRef.current.set(selectedId, { vizData: m.data, opsData: opsPayload });
      // v3.4 - 응답에 데이터 있어야 창 열림
      if (opsPayload && Array.isArray(opsPayload.operations) && opsPayload.operations.length > 0) {
        setHierarchy3Open(true);
      } else {
        alert("Phase-III 분석 결과가 없습니다.\n로그를 다시 업로드한 뒤 시도하세요.\n(operations 데이터 없음)");
      }
    } catch (e: any) {
      // v3.4 - 에러 표시 (이전엔 catch {}로 묻혀서 사용자가 무슨 일인지 모름)
      const msg = e?.response?.data?.detail || e?.message || "알 수 없는 오류";
      alert(`Phase-III 분석 실패\n${msg}`);
      console.error("[Phase-III] 실패:", e);
    }
    finally {
      setAnalyzing({ phase: null });
    }
  }

  async function updateAssignment(id: number, status: string) {
    const fd = new FormData();
    fd.append("status", status);
    await api.patch(`/debug-logs/assignments/${id}`, fd);
    loadDetail();
  }

  // 5번: 에러 카드 ref 등록 + 스크롤
  function scrollToError(errorId: number) {
    setTab("errors");
    setHighlightedErrorId(errorId);
    setTimeout(() => {
      const el = errorRefs.current[errorId];
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "center" });
      }
      setTimeout(() => setHighlightedErrorId(null), 2000);
    }, 50);
  }

  // 정렬 헤더 클릭 핸들러 (8번)
  function toggleSort(key: SortKey) {
    if (sortKey === key) {
      setSortDir(d => d === "asc" ? "desc" : "asc");
    } else {
      setSortKey(key);
      setSortDir("desc");
    }
  }

  function SortIcon({ k }: { k: SortKey }) {
    if (sortKey !== k) return <ArrowUpDown size={9} className="text-muted/50" />;
    return sortDir === "asc" ? <ArrowUp size={9} className="text-brand" /> : <ArrowDown size={9} className="text-brand" />;
  }

  return (
    <div className="space-y-3">
      {/* 6번: Debugging... */}
      <div className="flex items-baseline justify-between">
        <div className="flex items-baseline gap-2">
          <h1 className="font-display font-bold text-base">Debugging...</h1>
          <span className="text-xs text-muted">/ 내 로그 업로드 + 자동 분석</span>
        </div>
        <button onClick={() => setUploadOpen(true)} className="btn-primary">
          <Plus size={11} /> 새 로그 업로드
        </button>
      </div>

      {/* v3.25.2 - 좌측 폭 드래그 가능 (260 → 420 default, 280~800 범위) */}
      <div className="lg:flex gap-2 relative" style={{ display: "flex" }}>
        {/* ============================================================ */}
        {/* 좌측 - 7번: "Debug 진행" - v0.98 카드 전체 드래그앤드롭 */}
        {/* ============================================================ */}
        <div {...cardDropProps}
          style={{
            width: `${leftWidth}px`,  // v3.25.2 - 동적 폭
            flexShrink: 0,
            maxHeight: "calc(100vh - 180px)",
            outline: cardDragging ? "2px dashed rgb(13 148 136)" : "none",
            outlineOffset: -2,
          }}
          className="card overflow-hidden flex flex-col relative">
          {cardDragging && (
            <div className="absolute inset-0 z-20 bg-brand/10 backdrop-blur-sm flex items-center justify-center pointer-events-none">
              <div className="bg-surface border-2 border-brand rounded-lg p-6 text-center">
                <Upload size={36} className="mx-auto mb-2 text-brand" />
                <div className="font-bold text-brand">여기에 놓으세요</div>
                <div className="text-[10px] text-muted mt-1">.txt / .log / .gz / .zip 파일 즉시 업로드</div>
                <div className="text-[9px] text-muted mt-0.5">큰 파일은 .gz / .zip 압축 권장 (24배↑ 빠름)</div>
              </div>
            </div>
          )}
          {quickUploading && (
            <div className="absolute inset-0 z-20 bg-surface/80 flex items-center justify-center pointer-events-none">
              <div className="text-center">
                <RefreshCw size={28} className="mx-auto mb-2 text-brand animate-spin" />
                <div className="text-[11px] font-semibold">업로드 중...</div>
                {uploadProgress && (
                  <>
                    <div className="text-[10px] text-muted mt-1">
                      {uploadProgress.percent}% ({uploadProgress.sizeMb.toFixed(1)} MB)
                    </div>
                    <div className="w-32 h-1 bg-surface2 rounded-full mx-auto mt-1.5 overflow-hidden">
                      <div className="h-full bg-brand transition-all" style={{ width: `${uploadProgress.percent}%` }} />
                    </div>
                  </>
                )}
              </div>
            </div>
          )}
          <div className="px-2 py-1.5 border-b border-border bg-surface2/30">
            <div className="text-[10px] font-bold uppercase tracking-wider text-muted">Debug 진행 <span className="ml-1 text-muted/60 normal-case font-normal">(파일 드롭 OK)</span></div>
          </div>

          <div className="p-2 border-b border-border space-y-1.5">
            <div className="relative">
              <Search size={11} className="absolute left-2 top-1/2 -translate-y-1/2 text-muted" />
              <input value={q} onChange={e => setQ(e.target.value)}
                placeholder="파일/서비스/한글명/업로드자"
                className="input w-full pl-7 text-[11px]" />
            </div>
            <div className="flex items-center justify-between text-[10px]">
              <label className="flex items-center gap-1 cursor-pointer">
                <input type="checkbox" checked={showMine}
                  onChange={e => { setShowMine(e.target.checked); setCheckedIds(new Set()); }}
                  className="cursor-pointer" />
                <span className="text-muted">내 것만 보기</span>
              </label>
              <button onClick={loadFiles} className="btn-ghost px-1">
                <RefreshCw size={10} className={filesLoading ? "animate-spin" : ""} />
              </button>
            </div>
            
            {/* v0.97 + v3.25.6 - 일괄 작업 컨트롤 (admin도 보임) */}
            {(() => {
              // v3.25.6 - 삭제 가능한 파일들 (본인 + admin이면 전부)
              const deletableFiles = files.filter(f =>
                me && (f.uploaded_by === me.user_id || me.role === "ADMIN")
              );
              if (deletableFiles.length === 0) return null;
              
              const deletableIds = deletableFiles.map(f => f.id);
              const allChecked = deletableIds.length > 0 && deletableIds.every(id => checkedIds.has(id));
              const someChecked = deletableIds.some(id => checkedIds.has(id));
              return (
                <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-border/40">
                  <label className="flex items-center gap-1 cursor-pointer text-[10px]">
                    <input type="checkbox" checked={allChecked}
                      ref={el => { if (el) el.indeterminate = someChecked && !allChecked; }}
                      onChange={() => toggleAllChecked(deletableIds)}
                      className="cursor-pointer" />
                    <span className="text-muted">
                      전체 선택
                      {me?.role === "ADMIN" && deletableFiles.length !== files.filter(f => f.is_mine).length
                        ? ` (전체 ${deletableFiles.length}건)` : ""}
                    </span>
                  </label>
                  {checkedIds.size > 0 && (
                    <button onClick={deleteCheckedFiles}
                      className="btn-ghost text-danger text-[10px] flex items-center gap-1 px-1.5 py-0.5 rounded hover:bg-danger/10">
                      <Trash2 size={10} /> {checkedIds.size}건 삭제
                    </button>
                  )}
                </div>
              );
            })()}
          </div>

          <div className="flex-1 overflow-y-auto">
            {files.length === 0 ? (
              <div className="text-center py-8 px-4 text-[11px] text-muted">
                <Upload size={28} className="mx-auto mb-2 opacity-50" />
                <div>{showMine ? "내가 업로드한 로그가 없습니다." : "업로드된 로그가 없습니다."}</div>
                <div className="mt-2 text-[10px] opacity-75">
                  파일을 이 영역으로 드래그하거나
                </div>
                <button onClick={() => setUploadOpen(true)}
                  className="block mx-auto mt-2 btn-primary text-[10px]">
                  지금 업로드
                </button>
              </div>
            ) : (
              <>
              {/* v2.8 - 정렬 바 (컬럼명 클릭 시 정렬) - v2.9 한 줄 컴팩트 */}
              <div className="px-1.5 py-1 border-b border-border bg-surface2/30 flex items-center gap-0.5 text-[10px] text-muted whitespace-nowrap overflow-hidden">
                {([
                  ["uploaded_at", "일시"],
                  ["filename", "이름"],
                  ["trade_date", "거래"],
                  ["service", "서비스"],
                  ["uploaded_by", "업로더"],
                  ["errors", "ERR"],
                ] as Array<[SortKey, string]>).map(([k, label]) => {
                  const active = sortKey === k;
                  return (
                    <button key={k}
                      onClick={() => {
                        if (active) setSortDir(sortDir === "asc" ? "desc" : "asc");
                        else { setSortKey(k); setSortDir((k === "filename" || k === "service" || k === "uploaded_by") ? "asc" : "desc"); }
                      }}
                      className={`px-1 py-0.5 rounded-sm transition-colors shrink-0 ${
                        active ? "bg-brand/15 text-brand font-bold" : "hover:bg-surface2"
                      }`}>
                      {label}{active && (sortDir === "asc" ? "▲" : "▼")}
                    </button>
                  );
                })}
              </div>
              <div className="divide-y divide-border/40">
                {/* v2.8 - 정렬 적용된 사본 */}
                {(() => {
                  const sorted = [...files];
                  sorted.sort((a, b) => {
                    let av: any, bv: any;
                    switch (sortKey) {
                      case "filename": av = a.filename || ""; bv = b.filename || ""; break;
                      case "trade_date": av = a.trade_date || ""; bv = b.trade_date || ""; break;
                      case "service": av = a.primary_service || ""; bv = b.primary_service || ""; break;
                      case "uploaded_by": av = a.uploaded_by || ""; bv = b.uploaded_by || ""; break;
                      case "errors": av = a.error_count || 0; bv = b.error_count || 0; break;
                      default: av = a.uploaded_at || ""; bv = b.uploaded_at || "";
                    }
                    if (typeof av === "number" && typeof bv === "number") {
                      return sortDir === "asc" ? av - bv : bv - av;
                    }
                    const cmp = String(av).localeCompare(String(bv), "ko");
                    return sortDir === "asc" ? cmp : -cmp;
                  });
                  return sorted;
                })().map(f => {
                  const active = f.id === selectedId;
                  const checked = checkedIds.has(f.id);
                  const canDelete = me && (f.uploaded_by === me.user_id || me.role === "ADMIN");
                  return (
                    <div key={f.id}
                      onClick={() => setSelectedId(f.id)}
                      className="cursor-pointer px-2 py-1.5 transition-colors relative group"
                      style={{
                        background: active ? "rgb(13 148 136 / 0.08)"
                                  : checked ? "rgb(13 148 136 / 0.04)"
                                  : "transparent",
                        borderLeft: active ? "3px solid rgb(13 148 136)"
                                  : f.is_mine ? "3px solid rgb(13 148 136 / 0.3)"
                                  : "3px solid transparent",
                      }}>
                      {/* 줄1: 체크박스 + 파일명 + 배지 + 삭제 */}
                      <div className="flex items-center gap-1 mb-0.5">
                        {/* v3.25.6 - admin도 체크박스 보이도록 (이전: f.is_mine만) */}
                        {canDelete && (
                          <input type="checkbox"
                            checked={checked}
                            onChange={() => toggleChecked(f.id)}
                            onClick={e => e.stopPropagation()}
                            className="cursor-pointer shrink-0"
                            title="삭제 대상으로 선택" />
                        )}
                        <FileText size={10} className="text-muted shrink-0" />
                        <span className="font-semibold text-[11px] truncate flex-1" title={f.filename}>
                          {f.filename}
                        </span>
                        {f.is_mine && (
                          <span className="text-[8px] font-bold px-1 rounded-sm shrink-0"
                            style={{ background: "rgb(13 148 136 / 0.15)", color: "rgb(13 148 136)" }}
                            title="내가 업로드">내</span>
                        )}
                        {f.error_count > 0 && (
                          <span className="text-[8px] font-bold px-1 rounded-sm shrink-0"
                            style={{ background: "rgb(220 38 38)", color: "white" }}
                            title={`에러 ${f.error_count}건`}>
                            E{f.error_count}
                          </span>
                        )}
                        {/* v3.26.10_hotfix_063 - AI 튜닝 진행중 톱니 */}
                        {tuningFileIds.has(f.id) && (
                          <Settings size={11} className="shrink-0"
                            style={{ color: "rgb(79 70 229)", animation: "dwGearSpin 1.6s linear infinite" }}
                            title="이 파일에서 AI 튜닝 진행중" />
                        )}
                        {canDelete && (
                          <button
                            onClick={e => { e.stopPropagation(); deleteFile(f.id); }}
                            className="opacity-0 group-hover:opacity-100 transition-opacity shrink-0 text-danger hover:bg-danger/10 rounded p-0.5"
                            title="이 로그 삭제">
                            <Trash2 size={10} />
                          </button>
                        )}
                      </div>
                      {/* 줄2: 거래일 · 서비스 · 테이블 · 업로더 · 일시 (컴팩트 한 줄) */}
                      <div className="flex items-center gap-1 text-[9px] text-muted ml-3.5 whitespace-nowrap overflow-hidden">
                        {f.trade_date && (
                          <span className="mono shrink-0">{f.trade_date.slice(4)}</span>
                        )}
                        {f.primary_service && (
                          <>
                            <span className="text-muted/50">·</span>
                            <span className="mono shrink-0 truncate"
                              title={f.primary_service_korean ? `${f.primary_service} (${f.primary_service_korean})` : f.primary_service}>
                              {f.primary_service}
                            </span>
                          </>
                        )}
                        <span className="text-muted/50">·</span>
                        <span className="shrink-0">T{f.unique_tables}</span>
                        <span className="ml-auto shrink-0 truncate"
                          title={`${f.uploaded_by} / ${f.uploaded_at || ""}`}>
                          {f.uploaded_at?.slice(5,10)} {f.uploaded_by}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
              </>
            )}
          </div>

          {/* 9번: 하단에 카운트 + 새 로그 업로드 버튼 */}
          <div className="p-2 border-t border-border flex items-center justify-between gap-2">
            <span className="text-[10px] text-muted">
              {showMine
                ? `내 ${files.length}건`
                : `전체 ${files.length}건 (내 것 ${files.filter(f => f.is_mine).length})`}
            </span>
            <button onClick={() => setUploadOpen(true)} className="btn-primary text-[10px] py-0.5 px-2">
              <Plus size={9} /> 새 로그 업로드
            </button>
          </div>
        </div>

        {/* v3.25.2 - 좌/우 사이 드래그 핸들 (4px wide) */}
        <div
          onMouseDown={onLeftResizeStart}
          className="hidden lg:block flex-shrink-0 cursor-ew-resize transition-colors hover:bg-brand/30"
          style={{
            width: 4,
            background: "rgb(var(--c-border))",
            position: "relative",
          }}
          title="드래그하여 좌측 폭 조정 (저장됨)">
          <div className="absolute inset-y-0 -left-1 -right-1" />
        </div>

        {/* ============================================================ */}
        {/* 우측 - 분석 결과 (v3.25.2: flex 1로 나머지 차지) */}
        {/* ============================================================ */}
        <div className="flex-1 min-w-0">
        {!file ? (
          <div className="card p-8 flex items-center justify-center text-center">
            <div className="text-muted text-xs">
              <Bug size={32} className="mx-auto mb-2 opacity-40" />
              왼쪽 Debug 진행에서 분석할 디버그 로그를 선택하거나<br />
              새 로그를 업로드하세요.
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            {/* 8번: 헤더에 [담당자 / 일자 / 파일명] 정렬 가능 컬럼 + 4번 한글명 */}
            <div className="card p-3">
              {/* 정렬 헤더 (8번) */}
              <div className="grid items-center gap-2 px-1 py-1 mb-2 border-b border-border text-[10px] font-bold uppercase tracking-wider text-muted"
                style={{ gridTemplateColumns: "100px 90px 1fr auto" }}>
                <button onClick={() => toggleSort("uploaded_by")}
                  className="flex items-center gap-1 hover:text-text transition-colors text-left">
                  담당자 <SortIcon k="uploaded_by" />
                </button>
                <button onClick={() => toggleSort("trade_date")}
                  className="flex items-center gap-1 hover:text-text transition-colors text-left">
                  거래일자 <SortIcon k="trade_date" />
                </button>
                <button onClick={() => toggleSort("filename")}
                  className="flex items-center gap-1 hover:text-text transition-colors text-left">
                  파일명 <SortIcon k="filename" />
                </button>
                <span></span>
              </div>

              <div className="grid items-center gap-2 px-1" style={{ gridTemplateColumns: "100px 90px 1fr auto" }}>
                <div className="flex items-center gap-1.5">
                  <span className="font-semibold text-[12px] mono">{file.uploaded_by}</span>
                  {me && file.uploaded_by === me.user_id && (
                    <span className="text-[8px] font-bold px-1 py-0.5 rounded-sm"
                      style={{ background: "rgb(13 148 136 / 0.15)", color: "rgb(13 148 136)" }}>나</span>
                  )}
                </div>
                <span className="mono text-[12px] font-semibold">{file.trade_date || "-"}</span>
                <div className="flex items-center gap-2 min-w-0">
                  <FileText size={12} className="text-brand shrink-0" />
                  <span className="font-bold text-sm truncate" title={file.filename}>{file.filename}</span>
                  {file.description && (
                    <span className="text-[10px] text-muted truncate">· {file.description}</span>
                  )}
                </div>
                <div className="flex items-center gap-1">
                  {/* v0.85 - 계층 I (테이블 중심) + 계층 II (시간순) + v0.93 계층 III (비즈니스) */}
                  <button onClick={showHierarchy} className="btn-primary text-[10px]"
                    title="Phase-I (테이블 중심) - 어느 테이블 영향, 누구 담당, SQL/에러">
                    <ListTree size={11} /> Phase-I
                  </button>
                  <button onClick={showHierarchy2} className="btn-primary text-[10px]"
                    title="Phase-II (시간순 트리) - 거래 흐름, SQL 실행 순서, 결과">
                    <Activity size={11} /> Phase-II
                  </button>
                  <button onClick={showHierarchy3} className="btn-primary text-[10px]"
                    title="Phase-III (비즈니스 트리) - 한글 모델 경로 + 관련 SQL">
                    <Layers size={11} /> Phase-III
                  </button>
                  {/* v3.25.0 - AI 분석 버튼 (인디고 색, Phase-III 옆) */}
                  <button
                    onClick={(e) => { e.stopPropagation(); navigate(`/dev/advisor/${file.id}`); }}
                    className="text-[10px] px-2 py-1 rounded inline-flex items-center gap-1 transition-colors"
                    style={{
                      background: "rgb(79 70 229)",
                      color: "white",
                      fontWeight: 600,
                    }}
                    title="AI 분석 - 룰 기반 어드바이저 + LLM 자세히 보기 (Phase-III 분석 후 사용 가능)">
                    <Brain size={11} /> AI 분석
                  </button>
                  <button onClick={showMindmap} className="btn-primary text-[10px]">
                    <Network size={11} /> 마인드맵
                  </button>
                  {me && (file.uploaded_by === me.user_id || me.role === "ADMIN") && (
                    <button onClick={() => deleteFile(file.id)} className="btn-ghost text-danger text-[10px]"
                      title="삭제">
                      <Trash2 size={11} />
                    </button>
                  )}
                </div>
              </div>

              {/* v3.13.2 - GUID 전용 한 줄 (풀 GUID, 줄임 없음, 복사용) */}
              {file.guids && file.guids.length > 0 && (
                <div className="mt-2 flex items-center gap-2 flex-wrap">
                  <span className="text-[9px] text-muted font-bold uppercase tracking-wider shrink-0">GUID</span>
                  {file.guids.map((g: any) => (
                    <button key={g.guid}
                      onClick={() => copyToClipboard(g.guid, `GUID 복사됨: ${g.guid}`)}
                      className="px-2 py-0.5 rounded-sm mono font-bold text-[11px] flex items-center gap-1.5 hover:bg-brand hover:text-white hover:border-brand transition-colors"
                      style={{
                        background: "rgb(20 184 166 / 0.08)",
                        color: "rgb(13 148 136)",
                        border: "1px solid rgb(20 184 166 / 0.3)",
                      }}
                      title={`첫 등장 L${g.first_line} · 이벤트 ${g.event_count}건\n클릭 시 클립보드 복사`}>
                      {g.guid}
                      <span className="text-[8px] opacity-50 font-normal">L{g.first_line}</span>
                    </button>
                  ))}
                  
                  {/* v3.18 - 분석 캐시 상태 뱃지 */}
                  {file.analysis_status && (
                    <span className="ml-auto px-2 py-0.5 rounded-sm font-bold text-[10px] flex items-center gap-1"
                      style={
                        file.analysis_status === "done" ? { background: "rgb(220 252 231)", color: "rgb(22 101 52)" }
                        : file.analysis_status === "analyzing" ? { background: "rgb(254 243 199)", color: "rgb(133 77 14)" }
                        : file.analysis_status === "failed" ? { background: "rgb(254 226 226)", color: "rgb(153 27 27)" }
                        : { background: "rgb(226 232 240)", color: "rgb(71 85 105)" }
                      }
                      title={
                        file.analysis_status === "done" ? `분석 완료 (${file.cache_built_at ? new Date(file.cache_built_at).toLocaleString("ko-KR") : ""})\nPhase 클릭 시 즉시 표시됩니다`
                        : file.analysis_status === "analyzing" ? "백그라운드 분석 중... Phase 클릭 시 분석 후 표시"
                        : file.analysis_status === "failed" ? `분석 실패: ${file.analysis_error || "원인 불명"}\nPhase 클릭 시 자동 재시도`
                        : "분석 대기"
                      }>
                      {file.analysis_status === "done" ? "✓ 분석완료"
                        : file.analysis_status === "analyzing" ? "⏳ 분석중"
                        : file.analysis_status === "failed" ? "✗ 분석실패"
                        : "⊙ 대기"}
                    </span>
                  )}
                  
                  {/* v3.18 - 재분석 버튼 (관리자/본인) */}
                  {me && (file.uploaded_by === me.user_id || me.role === "ADMIN") && file.analysis_status !== "analyzing" && (
                    <button
                      onClick={async () => {
                        try {
                          await api.post(`/debug-logs/${file.id}/rebuild-cache`);
                          loadFiles();
                          loadDetail();
                        } catch (e) {
                          console.error("[rebuild-cache]", e);
                        }
                      }}
                      className="px-1.5 py-0.5 rounded-sm font-bold text-[9px] hover:bg-brand hover:text-white border border-border text-muted transition-colors"
                      title="이 파일의 Phase 분석 캐시를 무효화하고 백그라운드로 다시 빌드">
                      ↻ 재분석
                    </button>
                  )}
                </div>
              )}
              
              {/* 4번: 주 서비스 + 한글명 + 통계 */}
              <div className="grid grid-cols-4 gap-2 mt-3 pt-3 border-t border-border">
                <Stat label="주 서비스" value={file.primary_service || "-"}
                  sub={file.primary_service_korean}
                  mono accent="rgb(124 58 237)" />
                <Stat label="파싱율" value={`${file.parse_rate || 0}%`}
                  sub={`${(file.parsed_lines||0).toLocaleString()}/${(file.total_lines||0).toLocaleString()}`} />
                <Stat label="영향 테이블" value={file.unique_tables || 0} accent="rgb(13 148 136)" />
                <Stat label="에러" value={file.error_count || 0}
                  accent={file.error_count > 0 ? "rgb(220 38 38)" : "rgb(13 148 136)"} />
              </div>
            </div>

            {/* 진단 패널 (v0.81) */}
            <DiagnosticsPanel file={file} />

            {/* 탭 */}
            <div className="card overflow-hidden">
              <div className="flex border-b border-border bg-surface2/30 overflow-x-auto">
                <TabBtn active={tab === "errors"} onClick={() => setTab("errors")}
                  icon={AlertCircle} label={`에러 ${file?.counts?.errors ?? errors.length}`} />
                <TabBtn active={tab === "queries"} onClick={() => setTab("queries")}
                  icon={Database} label={`쿼리 ${file?.counts?.queries ?? queries.length}`} />
                <TabBtn active={tab === "events"} onClick={() => setTab("events")}
                  icon={Activity} label={`이벤트 ${file?.counts?.events ?? events.length}`} />
                <TabBtn active={tab === "parameters"} onClick={() => setTab("parameters")}
                  icon={FileText} label={`파라미터 ${file?.counts?.parameters ?? parameters.reduce((s,p) => s+(p.items?.length || 0), 0)}`} />
                <TabBtn active={tab === "tables"} onClick={() => setTab("tables")}
                  icon={Database} label={`테이블 ${file?.counts?.tables ?? tables.length}`} />
                <TabBtn active={tab === "assignments"} onClick={() => setTab("assignments")}
                  icon={UserCheck} label={`할당 ${file?.counts?.assignments ?? assignments.length}`} />
                {/* v3.26.0_hotfix_006 - 개발자 필살기 3종 강조 영역 시작 */}
                <div className="flex items-stretch border-l-2 border-dashed border-brand/40 ml-1 pl-1 relative">
                  <span className="absolute -top-0.5 left-2 text-[8px] font-bold px-1.5 rounded-sm tracking-wider"
                        style={{ background: "linear-gradient(135deg, rgb(79 70 229), rgb(13 148 136))", color: "white" }}>
                    ⚡ NEW
                  </span>
                  <TabBtnHighlight active={mddPopupOpen} onClick={() => setMddPopupOpen(true)}
                    icon={Workflow} label="MDD 분석도"
                    accent="rgb(79 70 229)" tabKey="mdd" />
                  <TabBtnHighlight active={flowPopupOpen} onClick={() => setFlowPopupOpen(true)}
                    icon={GitBranch} label="흐름 트리"
                    accent="rgb(13 148 136)" tabKey="flow" />
                  <TabBtnHighlight active={indexPopupOpen} onClick={() => setIndexPopupOpen(true)}
                    icon={Lightbulb} label="인덱스 권고"
                    accent="rgb(217 119 6)" tabKey="index" />
                  {/* v3.26.0_hotfix_007 - 거래 재생 (보라→청록 그라데이션) */}
                  <TabBtnHighlight active={flowPlayPopupOpen} onClick={() => setFlowPlayPopupOpen(true)}
                    icon={PlayCircle} label="거래 재생"
                    accent="rgb(168 85 247)" tabKey="flowplay" />
                </div>
              </div>

              <div className="p-3">
                {/* v3.19 - 활성 탭 lazy load 중 표시 */}
                {tabLoading === tab && (
                  <div className="text-center text-muted py-6 text-[12px]">
                    <span className="inline-block w-3 h-3 mr-2 align-middle border-2 border-brand border-t-transparent rounded-full animate-spin" />
                    탭 데이터 불러오는 중...
                  </div>
                )}
                {tabLoading !== tab && tab === "errors" && (
                  <ErrorsView items={errors} highlightedId={highlightedErrorId}
                    refMap={errorRefs} />
                )}
                {tabLoading !== tab && tab === "queries" && <QueriesView items={queries} fileId={selectedId} />}
                {tabLoading !== tab && tab === "events" && <EventsView items={events} />}
                {tabLoading !== tab && tab === "parameters" && <ParametersView sections={parameters} />}
                {tabLoading !== tab && tab === "tables" && <TablesView items={tables} />}
                {tabLoading !== tab && tab === "assignments" && <AssignmentsView items={assignments} onUpdate={updateAssignment} />}
                {/* v3.26.0_hotfix_004 - 탭 내부 렌더 제거, 팝업으로 처리 (아래) */}
              </div>
            </div>
          </div>
        )}
        </div>{/* v3.25.2 - 우측 wrapper 닫기 */}
      </div>

      {/* 모달들 */}
      {uploadOpen && (
        <UploadModal
          onClose={() => setUploadOpen(false)}
          onSuccess={(result) => { setUploadOpen(false); setSelectedId(result.id); loadFiles(); }}
        />
      )}
      {mindmapOpen && vizData && (
        <MindMapPopup data={vizData} onClose={() => setMindmapOpen(false)}
          onErrorClick={(id) => { setMindmapOpen(false); scrollToError(id); }} />
      )}
      {hierarchyOpen && vizData && (
        <HierarchyPopup data={vizData} onClose={() => setHierarchyOpen(false)}
          onErrorClick={(id) => { setHierarchyOpen(false); scrollToError(id); }} />
      )}
      {hierarchy2Open && vizData && (
        <HierarchyTimelinePopup
          data={vizData}
          timeline={timeline}
          onClose={() => setHierarchy2Open(false)}
          onErrorClick={(id) => { setHierarchy2Open(false); scrollToError(id); }}
        />
      )}
      {hierarchy3Open && opsData && (
        <HierarchyBusinessPopup
          data={opsData}
          centerInfo={vizData}
          fileId={selectedId}
          onClose={() => setHierarchy3Open(false)}
        />
      )}
      {/* v3.26.0_hotfix_004 - 개발자 필살기 3종 팝업 */}
      {mddPopupOpen && selectedId && (
        <MddSequenceDiagramPopup
          fileId={selectedId}
          onClose={() => setMddPopupOpen(false)}
        />
      )}
      {flowPopupOpen && selectedId && (
        <FlowTreePopup
          fileId={selectedId}
          onClose={() => setFlowPopupOpen(false)}
        />
      )}
      {indexPopupOpen && selectedId && (
        <IndexAdvisorPopup
          fileId={selectedId}
          onClose={() => setIndexPopupOpen(false)}
        />
      )}
      {/* v3.26.0_hotfix_007 - 거래 재생 팝업 */}
      {flowPlayPopupOpen && selectedId && (
        <FlowAnimationPopup
          fileId={selectedId}
          onClose={() => setFlowPlayPopupOpen(false)}
        />
      )}
      
      {/* v3.1 - Phase 분석 중 로딩 모달 */}
      {analyzing.phase && (
        <AnalyzingModal phase={analyzing.phase} fileName={analyzing.fileName} />
      )}
      
      {/* v3.9 - 가벼운 로딩 토스트 (파일 목록 로딩 / 상세 로딩) */}
      {(filesLoading || detailLoading) && !analyzing.phase && (
        <LoadingToast
          message={
            filesLoading && detailLoading ? "파일 목록과 상세 데이터를 불러오는 중..."
            : filesLoading ? "파일 목록을 불러오는 중..."
            : "선택한 로그 데이터를 불러오는 중..."
          } />
      )}
    </div>
  );
}

// v3.9 - 우측 하단 고정 로딩 토스트 (가벼움 - 단일 스피너만)
function LoadingToast({ message }: { message: string }) {
  return (
    <div className="fixed bottom-6 right-6 z-40 flex items-center gap-2.5 px-4 py-2.5 rounded-xl"
      style={{
        background: "white",
        boxShadow: "0 8px 24px rgba(0, 0, 0, 0.12), 0 0 0 1px rgba(0, 0, 0, 0.04)",
        animation: "ito-toast-in 0.25s ease-out",
      }}>
      <div className="relative w-5 h-5 flex-shrink-0">
        <div className="absolute inset-0 rounded-full border-2 border-slate-200" />
        <div className="absolute inset-0 rounded-full border-2 border-transparent animate-spin"
          style={{ borderTopColor: "rgb(20 184 166)", animationDuration: "0.8s" }} />
      </div>
      <span className="text-[12px] font-semibold text-slate-700">{message}</span>
      <style>{`
        @keyframes ito-toast-in {
          from { transform: translateY(20px); opacity: 0; }
          to { transform: translateY(0); opacity: 1; }
        }
      `}</style>
    </div>
  );
}


// =================================================================
// v3.5 - Phase 분석 로딩 모달 (밝고 활기찬 디자인)
// =================================================================
// =================================================================
// v3.8 - Phase 분석 로딩 모달 (단순 안전 버전)
// 이전 버전(v3.7/3.7.1)에서 transform 충돌 + 과도한 SVG 애니메이션으로
// 크롬이 멈추는 사고 발생. 모든 백그라운드 애니메이션 제거.
// 가운데 카드 + 단순 스피너만 유지.
// =================================================================
function AnalyzingModal({ phase, fileName }: { phase: "II" | "III"; fileName?: string }) {
  const messages = phase === "III"
    ? [
        "🌳 비즈니스 컴포넌트 트리 구성",
        "📊 오퍼레이션 계층 분석",
        "🔗 LData 입력/결과 매칭",
        "💾 SQL 호출 관계 매핑",
        "📦 JSON 값 + 멀티데이터 추출",
        "🇰🇷 한글 사전 대조",
        "🔥 성능 핫스팟 탐지",
      ]
    : [
        "📅 타임라인 정렬",
        "🌊 이벤트 흐름 재구성",
        "🗺️ 마인드맵 노드 배치",
      ];
  
  const [msgIdx, setMsgIdx] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const t = setInterval(() => {
      setMsgIdx(i => (i + 1) % messages.length);
    }, 800);
    const e = setInterval(() => {
      setElapsed(s => s + 1);
    }, 1000);
    return () => { clearInterval(t); clearInterval(e); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase]);
  
  const encourageMsg =
    elapsed < 10 ? "잠시만요, 거의 다 됐어요" :
    elapsed < 30 ? "조금만 더 기다려 주세요" :
    elapsed < 60 ? "큰 로그라 시간이 좀 걸려요" :
                   `${elapsed}초 경과... 거의 다 됐을 거에요`;
  
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center"
      style={{
        background: "rgba(15, 23, 42, 0.4)",
        backdropFilter: "blur(4px)",
      }}>
      
      {/* 메인 카드 - 흰 배경 + 부드러운 그림자 */}
      <div className="relative px-8 py-7 min-w-[400px] max-w-md rounded-2xl"
        style={{
          background: "white",
          boxShadow: "0 20px 60px rgba(0, 0, 0, 0.15)",
        }}>
        
        {/* 단순 스피너 (CSS 회전 1개만) */}
        <div className="flex items-center justify-center mb-5">
          <div className="relative w-14 h-14">
            <div className="absolute inset-0 rounded-full border-4 border-slate-200" />
            <div className="absolute inset-0 rounded-full border-4 border-transparent animate-spin"
              style={{
                borderTopColor: "rgb(20 184 166)",
                animationDuration: "1s",
              }} />
          </div>
        </div>
        
        {/* 타이틀 */}
        <div className="text-center mb-1">
          <div className="font-bold text-xl text-slate-800">
            Phase-{phase} 분석 중
          </div>
          <div className="text-[12px] text-slate-500 mt-1">
            {phase === "III" ? "비즈니스 흐름을 분석하고 있어요" : "타임라인을 정리하고 있어요"}
          </div>
        </div>
        
        {/* 동적 메시지 - 단순 텍스트 (애니메이션 없음) */}
        <div className="my-5 mx-2 px-4 py-3 rounded-xl flex items-center justify-center min-h-[44px]"
          style={{
            background: "rgb(240 253 250)",
            border: "1px solid rgb(204 251 241)",
          }}>
          <div className="text-[13px] font-semibold text-teal-700">
            {messages[msgIdx]}
          </div>
        </div>
        
        {/* 진행 단계 인디케이터 (정적, 색만 변함) */}
        <div className="flex items-center justify-center gap-1.5 mb-4">
          {messages.map((_, i) => (
            <div key={i} className="rounded-full"
              style={{
                width: i === msgIdx ? "20px" : "8px",
                height: "8px",
                background: i === msgIdx
                  ? "rgb(20 184 166)"
                  : i < msgIdx
                  ? "rgb(94 234 212)"
                  : "rgb(226 232 240)",
                transition: "width 0.3s, background 0.3s",
              }} />
          ))}
        </div>
        
        {/* 파일명 */}
        {fileName && (
          <div className="px-3 py-2 rounded-lg flex items-center gap-2"
            style={{
              background: "rgb(248 250 252)",
              border: "1px solid rgb(226 232 240)",
            }}>
            <span className="text-base">📄</span>
            <span className="text-[12px] mono text-slate-600 truncate flex-1" title={fileName}>
              {fileName}
            </span>
          </div>
        )}
        
        {/* 경과 시간 */}
        <div className="mt-4 text-center text-[11px] text-slate-500 flex items-center justify-center gap-2">
          <span>{encourageMsg}</span>
          {elapsed >= 5 && (
            <span className="px-1.5 py-0.5 rounded-full mono font-bold text-[10px]"
              style={{
                background: elapsed < 30 ? "rgb(220 252 231)" : elapsed < 60 ? "rgb(254 243 199)" : "rgb(254 226 226)",
                color: elapsed < 30 ? "rgb(22 101 52)" : elapsed < 60 ? "rgb(133 77 14)" : "rgb(153 27 27)",
              }}>
              {elapsed}s
            </span>
          )}
        </div>
      </div>
    </div>
  );
}



// =================================================================

// =================================================================
// 진단 패널 (v0.81) - 파싱 품질 + 형식 분포 + 미파싱 샘플
// =================================================================
function DiagnosticsPanel({ file }: { file: any }) {
  const [open, setOpen] = useState(false);
  const d = file.diagnostics;
  if (!d) return null;
  
  const hasIssue = (d.unparsed_lines || 0) > 0 || (file.parse_errors && file.parse_errors.length > 0);
  const issueColor = hasIssue ? "rgb(217 119 6)" : "rgb(13 148 136)";
  
  const formatEntries = Object.entries(d.line_format_dist || {}) as [string, number][];
  const guidEntries = Object.entries(d.guid_systems || {}) as [string, number][];
  
  return (
    <div className="card overflow-hidden">
      <button onClick={() => setOpen(!open)}
        className="w-full px-3 py-2 flex items-center gap-2 hover:bg-surface2/40 transition-colors">
        {open ? <ChevronDown size={12} className="text-muted" /> : <ChevronRight size={12} className="text-muted" />}
        <Activity size={12} style={{ color: issueColor }} />
        <span className="text-[11px] font-bold">파싱 진단</span>
        <span className="text-[10px] text-muted">
          {file.parse_rate}% 성공 · {formatEntries.length}개 형식 · {guidEntries.length}개 시스템
        </span>
        {hasIssue && (
          <span className="ml-auto text-[9px] font-bold px-1.5 py-0.5 rounded-sm"
            style={{ background: issueColor, color: "white" }}>
            검토 필요
          </span>
        )}
      </button>

      {open && (
        <div className="p-3 border-t border-border space-y-3 text-[11px]">
          {/* 진단 메시지 */}
          {file.parse_errors && (
            <div className="bg-warn/10 rounded p-2 text-[10px] whitespace-pre-wrap leading-relaxed">
              {file.parse_errors}
            </div>
          )}
          
          <div className="grid grid-cols-2 gap-3">
            {/* 라인 형식 분포 */}
            <div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-muted mb-1.5">
                라인 형식 분포
              </div>
              <div className="space-y-1">
                {formatEntries.length === 0 && <div className="text-muted text-[10px]">(없음)</div>}
                {formatEntries.sort((a, b) => b[1] - a[1]).map(([fmt, cnt]) => {
                  const pct = file.parsed_lines ? (cnt / file.parsed_lines * 100) : 0;
                  return (
                    <div key={fmt} className="flex items-center gap-2 text-[10px]">
                      <span className="mono w-20">{fmt}</span>
                      <div className="flex-1 h-2 bg-surface2 rounded-sm overflow-hidden">
                        <div className="h-full" style={{ width: `${pct}%`, background: "rgb(13 148 136)" }} />
                      </div>
                      <span className="tabular-nums w-12 text-right">{cnt.toLocaleString()}</span>
                      <span className="tabular-nums w-10 text-right text-muted">{pct.toFixed(0)}%</span>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* GUID 시작시스템 */}
            <div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-muted mb-1.5">
                GUID 시작시스템
              </div>
              <div className="space-y-1">
                {guidEntries.length === 0 && <div className="text-muted text-[10px]">(없음)</div>}
                {guidEntries.sort((a, b) => b[1] - a[1]).map(([sys, cnt]) => (
                  <div key={sys} className="flex items-center gap-2 text-[10px]">
                    <span className="mono font-bold w-10">{sys}</span>
                    <span className="text-muted text-[9px] flex-1">
                      {sys === "POR" ? "포털/데본 엔터프라이즈" :
                       sys === "MCI" ? "Mobile Channel Interface" :
                       sys === "MOB" ? "모바일 앱" :
                       sys === "COR" ? "Core 시스템" :
                       sys === "???" ? "미상" : "(분류 미정)"}
                    </span>
                    <span className="tabular-nums w-12 text-right">{cnt.toLocaleString()}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* 파일 메타 */}
          <div className="grid grid-cols-4 gap-2 pt-2 border-t border-border">
            <DiagItem label="인코딩" value={d.encoding_info || "-"} />
            <DiagItem label="줄바꿈" value={d.line_ending || "-"} />
            <DiagItem label="BOM" value={d.has_bom ? "있음" : "없음"} />
            <DiagItem label="빈/짧은 라인" value={`${(d.skipped_empty || 0) + (d.skipped_short || 0)}`} />
          </div>

          {/* 미파싱 샘플 */}
          {d.unparsed_samples && d.unparsed_samples.length > 0 && (
            <div className="pt-2 border-t border-border">
              <div className="text-[10px] font-bold uppercase tracking-wider text-warning mb-1.5 flex items-center gap-1">
                <AlertCircle size={11} /> 미파싱 샘플 ({d.unparsed_lines}건 중 최대 10개)
              </div>
              <div className="space-y-1.5">
                {d.unparsed_samples.map((s: any, i: number) => (
                  <div key={i} className="bg-surface2 rounded p-2 text-[10px]">
                    <div className="flex items-center gap-2 mb-1">
                      <span className="text-muted mono">L{s.line_no}</span>
                      <span className="text-warning text-[9px] uppercase">[{s.guess}]</span>
                    </div>
                    <pre className="mono whitespace-pre-wrap break-all text-[10px]">{s.preview}</pre>
                  </div>
                ))}
              </div>
              <div className="mt-2 text-[10px] text-muted">
                ℹ 새 형식이 보이면 파서 룰 추가가 필요합니다.
                미파싱 샘플 + 형식 추측을 본부장님께 보고하면 다음 버전에 반영됩니다.
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function DiagItem({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="text-[9px] uppercase tracking-wider text-muted">{label}</div>
      <div className="text-[11px] font-semibold mono">{value}</div>
    </div>
  );
}

function Stat({ label, value, sub, accent, mono }: any) {
  return (
    <div className="relative" style={{ paddingLeft: accent ? 8 : 0 }}>
      {accent && <div className="absolute left-0 top-0 bottom-0" style={{ width: 3, background: accent }} aria-hidden />}
      <div className="text-[10px] uppercase tracking-wider text-muted">{label}</div>
      <div className={`font-bold text-[13px] ${mono ? "mono" : ""}`} style={{ color: accent || undefined }}>
        {value}
      </div>
      {sub && <div className="text-[10px] text-muted truncate" title={sub}>{sub}</div>}
    </div>
  );
}

function TabBtn({ active, onClick, icon: Icon, label }: any) {
  return (
    <button onClick={onClick}
      className="flex items-center gap-1.5 px-3 py-2 text-[11px] border-b-2 transition-colors"
      style={{
        borderColor: active ? "rgb(13 148 136)" : "transparent",
        color: active ? "rgb(13 148 136)" : "rgb(var(--c-muted))",
        fontWeight: active ? 700 : 500,
      }}>
      <Icon size={11} /> {label}
    </button>
  );
}

// v3.26.0_hotfix_006 - 개발자 필살기 3종 강조 탭
// 본부장님 UX 본질: "선택할 수 있는 메뉴라고 보이게 눈에 띄게"
//   - 그라데이션 배경 (각 accent 색상의 옅은 톤)
//   - 좌측 컬러바 (강한 accent)
//   - 첫 방문 시 펄스 애니메이션 (3초간, localStorage 로 1회만)
//   - hover 시 강한 배경 (클릭 가능 시그널)
function TabBtnHighlight({
  active, onClick, icon: Icon, label, accent, tabKey
}: { active: boolean; onClick: () => void; icon: any; label: string; accent: string; tabKey: string }) {
  const storageKey = `mdd_tab_seen_${tabKey}`;
  const [pulse, setPulse] = useState<boolean>(() => {
    try { return localStorage.getItem(storageKey) !== "1"; } catch { return false; }
  });
  const [hover, setHover] = useState(false);

  function handleClick() {
    if (pulse) {
      try { localStorage.setItem(storageKey, "1"); } catch {}
      setPulse(false);
    }
    onClick();
  }

  // 배경 - 활성 시 강조, hover 시 그라데이션, 평소 옅은 톤
  const bg = active
    ? `linear-gradient(180deg, ${accent}22, ${accent}11)`
    : hover
      ? `linear-gradient(180deg, ${accent}1a, ${accent}08)`
      : `linear-gradient(180deg, ${accent}0d, transparent)`;

  return (
    <button
      onClick={handleClick}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      className="relative flex items-center gap-1.5 px-3 py-2 text-[11px] border-b-2 transition-all"
      style={{
        background: bg,
        borderBottomColor: active ? accent : "transparent",
        borderLeftWidth: 2,
        borderLeftStyle: "solid",
        borderLeftColor: active ? accent : `${accent}40`,
        color: active ? accent : "rgb(var(--c-text))",
        fontWeight: 700,
        animation: pulse ? "tabPulse 1.8s ease-in-out 0s 3" : undefined,
      }}
      title={`${label} - 클릭하여 큰 화면으로 열기`}
    >
      <Icon size={12} style={{ color: accent }} />
      <span>{label}</span>
      {!active && (
        <span
          className="text-[8px] px-1 rounded-sm font-bold ml-0.5"
          style={{ background: accent, color: "white", opacity: 0.85 }}
        >
          열기
        </span>
      )}
      {/* CSS keyframes 인라인 주입 (한 번만) */}
      <style>{`
        @keyframes tabPulse {
          0%, 100% { box-shadow: inset 0 0 0 0 ${accent}00; transform: translateY(0); }
          50%      { box-shadow: inset 0 -3px 0 0 ${accent}aa; transform: translateY(-1px); }
        }
      `}</style>
    </button>
  );
}

// 5번: 에러 카드 - id로 ref 등록 + 하이라이트
function ErrorsView({ items, highlightedId, refMap }: {
  items: any[]; highlightedId: number | null;
  refMap: React.MutableRefObject<Record<number, HTMLDivElement | null>>;
}) {
  const [expanded, setExpanded] = useState<Record<number, boolean>>({});
  
  if (items.length === 0) {
    return <div className="text-center py-6 text-muted text-xs">에러가 없습니다 ✓</div>;
  }
  
  return (
    <div className="text-[11px]">
      {/* 헤더 (그리드 컬럼) */}
      <div className="grid items-center gap-2 px-2 py-1.5 border-b border-border text-[10px] uppercase tracking-wider text-muted font-bold sticky top-0 bg-surface"
        style={{ gridTemplateColumns: "16px 64px 90px 1fr 24px" }}>
        <span></span>
        <span>코드</span>
        <span>분류</span>
        <span>영향 / 메시지</span>
        <span></span>
      </div>
      
      {items.map(e => {
        const isHl = highlightedId === e.id;
        const isOpen = !!expanded[e.id];
        const sevColor = e.severity === "CRITICAL" ? "rgb(220 38 38)"
          : e.severity === "ERROR" ? "rgb(217 119 6)"
          : "rgb(202 138 4)";
        
        return (
          <div key={e.id}
            ref={el => refMap.current[e.id] = el}
            className="border-b border-border/40 transition-all"
            style={{
              background: isHl ? "rgb(13 148 136 / 0.06)"
                : isOpen ? "rgb(var(--c-surface2) / 0.3)" : undefined,
              boxShadow: isHl ? "inset 0 0 0 2px rgb(13 148 136)" : undefined,
            }}>
            
            {/* 한 줄 - 좌측 컬러 바 + 코드 + 분류 + 영향(한글) + 메시지 + 펼침 */}
            <div onClick={() => setExpanded(p => ({...p, [e.id]: !p[e.id]}))}
              className="grid items-center gap-2 px-2 py-1.5 cursor-pointer hover:bg-surface2/40"
              style={{ gridTemplateColumns: "16px 64px 90px 1fr 24px" }}>
              
              {/* 좌측 심각도 컬러 바 */}
              <span className="w-1 h-4 rounded-sm flex-shrink-0" style={{ background: sevColor }}
                title={e.severity} />
              
              {/* ORA 코드 */}
              <span className="mono font-bold text-danger truncate" title={e.error_code}>
                {e.error_code || "-"}
              </span>
              
              {/* 분류 한글 */}
              <span className="truncate" title={`${e.category_ko || e.category} (${e.category})`}>
                {e.category_ko || e.category}
              </span>
              
              {/* 영향 / 메시지 - 한 줄 핵심 */}
              <span className="truncate flex items-center gap-1.5">
                {e.related_table && (
                  <>
                    <span className="mono font-semibold text-text flex-shrink-0">
                      {e.related_table}{e.related_column && `.${e.related_column}`}
                    </span>
                    {e.meta?.logical_name && (
                      <span className="text-[10px] flex-shrink-0">── {e.meta.logical_name}</span>
                    )}
                    {e.meta?.owner_name && (
                      <span className="text-[10px] mono flex-shrink-0" style={{ color: "rgb(124 58 237)" }}>
                        / {e.meta.owner_name}
                      </span>
                    )}
                    {e.meta?.is_pii && (
                      <span className="text-[8px] font-bold px-1 rounded-sm flex-shrink-0"
                        style={{ background: "rgb(220 38 38)", color: "white" }} title="개인정보">P</span>
                    )}
                    {e.meta?.is_encrypted && (
                      <span className="text-[8px] font-bold px-1 rounded-sm flex-shrink-0"
                        style={{ background: "rgb(37 99 235)", color: "white" }} title="암호화">암</span>
                    )}
                    <span className="text-muted flex-shrink-0">·</span>
                  </>
                )}
                <span className="text-muted truncate" title={e.error_message}>
                  {e.error_message?.slice(0, 200)}
                </span>
              </span>
              
              {/* 펼침 표시 */}
              <span className="text-muted flex justify-center">
                {isOpen ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
              </span>
            </div>
            
            {/* 펼침 영역 - 상세 */}
            {isOpen && (
              <div className="px-3 py-2 border-t border-border/30 space-y-1.5 text-[10px] bg-surface2/20">
                {/* 메시지 전체 */}
                <div>
                  <div className="text-muted text-[9px] uppercase tracking-wider mb-0.5">메시지</div>
                  <pre className="bg-surface p-1.5 rounded text-[10px] mono whitespace-pre-wrap break-all max-h-32 overflow-auto border border-border/40">
{e.error_message}
                  </pre>
                </div>
                
                {/* 메타 상세 (한 줄) */}
                {e.meta && (e.meta.subject_leaf || e.meta.is_pii || e.meta.is_encrypted) && (
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
                    {e.meta.subject_leaf && (
                      <span><span className="text-muted">주제영역:</span> <span className="font-semibold">{e.meta.subject_leaf}</span></span>
                    )}
                    {e.meta.owner_id && e.meta.owner_name && (
                      <span><span className="text-muted">담당:</span> <span className="mono" style={{ color: "rgb(124 58 237)" }}>{e.meta.owner_name} ({e.meta.owner_id})</span></span>
                    )}
                  </div>
                )}
                
                {/* 진단 + 권장 */}
                {e.rule_diagnosis && (
                  <div><span className="font-bold text-warning">진단:</span> {e.rule_diagnosis}</div>
                )}
                {e.rule_suggestion && (
                  <div><span className="font-bold text-info">권장:</span> <span className="text-muted">{e.rule_suggestion}</span></div>
                )}
                
                {/* Java 위치 */}
                {e.java_file && (
                  <div className="flex items-center gap-1 text-muted">
                    <Code size={10} />
                    <span className="mono">
                      {e.java_file}
                      {e.java_method && `.${e.java_method}`}
                      {e.java_line && `:${e.java_line}`}
                    </span>
                  </div>
                )}
                
                {/* 서비스 + 위치 (메타로 작게) */}
                <div className="flex items-center gap-2 text-muted text-[9px] pt-1 border-t border-border/30">
                  {e.service_id && (
                    <span>
                      서비스 <span className="mono">{e.service_id}</span>
                      {e.service_korean && <span> ({e.service_korean})</span>}
                    </span>
                  )}
                  <span className="ml-auto mono">L{e.line_no} · {e.timestamp}</span>
                </div>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

// =================================================================
// v0.84 - 쿼리 / 이벤트 / 파라미터 뷰
// =================================================================
function QueriesView({ items, fileId }: { items: any[]; fileId?: number | null }) {
  const [expanded, setExpanded] = useState<Record<number, boolean>>({});
  const [filter, setFilter] = useState<string>("");
  const [opFilter, setOpFilter] = useState<string>("");
  const [slowOnly, setSlowOnly] = useState(false);
  // v3.26.10_hotfix_061 - 튜닝완료만 보기 필터
  const [tunedOnly, setTunedOnly] = useState(false);
  // v3.26.10_hotfix_059 - 진행중 AI 튜닝 query_id (서버 /in-progress, hotfix_057)
  //   펼침이 닫혀 있어도 레코드 줄에 "튜닝중" 표시.
  //   화면 이동/새로고침/다른 개발자 튜닝까지 보임 (서버 기준).
  const [runningIds, setRunningIds] = useState<Set<number>>(new Set());
  // v3.26.10_hotfix_060 - AI 튜닝 완료된 query_id (✨ 뱃지)
  const [tunedIds, setTunedIds] = useState<Set<number>>(new Set());

  useEffect(() => {
    let alive = true;
    async function poll() {
      try {
        const { data } = await api.get("/query-tuning/in-progress", { timeout: 10000 });
        if (!alive) return;
        setRunningIds(new Set(data?.query_ids || []));
      } catch { /* 폴링은 조용히 실패 */ }
      // v3.26.10_hotfix_060 - 완료된 튜닝 목록 (✨ 뱃지)
      if (fileId != null) {
        try {
          const { data } = await api.get(`/query-tuning/tuned-ids/${fileId}`, { timeout: 10000 });
          if (!alive) return;
          setTunedIds(new Set(data?.query_ids || []));
        } catch { /* 조용히 */ }
      }
    }
    poll();
    const t = setInterval(poll, 4000);
    return () => { alive = false; clearInterval(t); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fileId]);
  
  if (items.length === 0) {
    return <div className="text-center py-6 text-muted text-xs">추출된 쿼리가 없습니다.</div>;
  }
  
  const filtered = items.filter(q => {
    if (filter && !(
      (q.statement_id || "").toLowerCase().includes(filter.toLowerCase()) ||
      (q.primary_table || "").toLowerCase().includes(filter.toLowerCase()) ||
      (q.sql_preview || "").toLowerCase().includes(filter.toLowerCase())
    )) return false;
    if (opFilter && q.operation !== opFilter) return false;
    if (slowOnly && (q.laptime_ms || 0) < 100) return false;
    if (tunedOnly && !tunedIds.has(q.id)) return false;  // v3.26.10_hotfix_061
    return true;
  });

  const totalLap = items.reduce((s, q) => s + (q.laptime_ms || 0), 0);
  
  return (
    <div className="space-y-2">
      {/* v3.26.10_hotfix_059 - 튜닝중 진행바 애니메이션 */}
      <style>{`
        .qv-runbar{ height:100%; width:38%; background:rgb(79 70 229); border-radius:2px;
          animation:qvSlide 1.2s ease-in-out infinite; }
        @keyframes qvSlide{ 0%{ margin-left:-38%; } 100%{ margin-left:100%; } }
      `}</style>
      {/* 통계 + 필터 */}
      <div className="flex flex-wrap items-center gap-2 pb-2 border-b border-border text-[11px]">
        <span className="text-muted">총 {items.length}건 · 총 {totalLap}ms</span>
        {(() => {
          const n = items.filter((q) => runningIds.has(q.id)).length;
          return n > 0 ? (
            <span className="text-[10px] font-semibold flex items-center gap-1"
              style={{ color: "rgb(79 70 229)" }}>
              <Loader2 size={10} className="animate-spin" /> AI 튜닝중 {n}건
            </span>
          ) : null;
        })()}
        <div className="flex gap-1 ml-auto">
          {/* v3.26.10_hotfix_061 - 전체 (필터 초기화) */}
          <button onClick={() => { setOpFilter(""); setSlowOnly(false); setTunedOnly(false); }}
            className="text-[10px] px-2 py-0.5 rounded-sm border transition"
            style={{
              background: !opFilter && !slowOnly && !tunedOnly ? "rgb(100 116 139)" : "transparent",
              color: !opFilter && !slowOnly && !tunedOnly ? "white" : "rgb(100 116 139)",
              borderColor: "rgb(100 116 139)",
            }}>전체</button>
          {["INSERT", "UPDATE", "DELETE", "SELECT"].map(op => (
            <button key={op} onClick={() => setOpFilter(opFilter === op ? "" : op)}
              className="text-[10px] px-2 py-0.5 rounded-sm border transition"
              style={{
                background: opFilter === op ? opColor(op) : "transparent",
                color: opFilter === op ? "white" : opColor(op),
                borderColor: opColor(op),
              }}>{op}</button>
          ))}
          <button onClick={() => setSlowOnly(!slowOnly)}
            className="text-[10px] px-2 py-0.5 rounded-sm border transition"
            style={{
              background: slowOnly ? "rgb(217 119 6)" : "transparent",
              color: slowOnly ? "white" : "rgb(217 119 6)",
              borderColor: "rgb(217 119 6)",
            }}>느린 쿼리</button>
          {/* v3.26.10_hotfix_061 - 튜닝완료만 조회 */}
          <button onClick={() => setTunedOnly(!tunedOnly)}
            className="text-[10px] px-2 py-0.5 rounded-sm border transition"
            style={{
              background: tunedOnly ? "rgb(13 148 136)" : "transparent",
              color: tunedOnly ? "white" : "rgb(13 148 136)",
              borderColor: "rgb(13 148 136)",
            }}>✨ 튜닝완료{tunedIds.size > 0 ? ` ${tunedIds.size}` : ""}</button>
        </div>
        <input value={filter} onChange={e => setFilter(e.target.value)}
          placeholder="Statement-Id / 테이블 / SQL 검색"
          className="input text-[10px] w-full" />
      </div>

      {filtered.map(q => {
        const isOpen = !!expanded[q.id];
        return (
          <div key={q.id} className="border rounded text-[11px] overflow-hidden"
            style={{ borderColor: "rgb(100 116 139 / 0.5)" }}>{/* v3.26.10_hotfix_062 - 테두리 강조 */}
            <div onClick={() => setExpanded(e => ({...e, [q.id]: !isOpen}))}
              className="cursor-pointer p-2 flex items-center gap-2 hover:bg-surface2/40 transition-colors">
              {isOpen ? <ChevronDown size={11} className="text-muted" /> : <ChevronRight size={11} className="text-muted" />}
              <span className="text-[9px] text-muted tabular-nums w-8">#{q.seq}</span>
              {q.operation && (
                <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-sm"
                  style={{ background: opColor(q.operation), color: "white" }}>
                  {q.operation}
                </span>
              )}
              <span className="mono font-semibold text-[11px]" style={{ minWidth: 140 }}>
                {q.primary_table || <span className="text-muted">(table?)</span>}
              </span>
              {q.meta?.logical_name && (
                <span className="text-[10px] text-muted">── {q.meta.logical_name}</span>
              )}
              {q.meta?.owner && (
                <span className="text-[10px] mono ml-1" style={{ color: "rgb(124 58 237)" }}>/ {q.meta.owner}</span>
              )}
              {q.meta?.is_pii && (
                <span className="text-[8px] font-bold px-1 rounded-sm cursor-help"
                  style={{ background: "rgb(220 38 38)", color: "white" }}
                  title="개인정보(PII) 포함">P</span>
              )}
              {q.meta?.is_encrypted && (
                <span className="text-[8px] font-bold px-1 rounded-sm cursor-help"
                  style={{ background: "rgb(37 99 235)", color: "white" }}
                  title="암호화 적용">암</span>
              )}
              <span className="ml-auto flex items-center gap-2">
                {!runningIds.has(q.id) && tunedIds.has(q.id) && (
                  <span className="text-[9px] font-semibold flex items-center gap-1 px-1.5 py-0.5 rounded-sm"
                    style={{ background: "rgb(13 148 136 / 0.12)", color: "rgb(13 148 136)" }}
                    title="AI 튜닝 완료 — 펼치면 결과 확인">
                    ✨ 튜닝완료
                  </span>
                )}
                {runningIds.has(q.id) && (
                  <span className="text-[9px] font-semibold flex items-center gap-1 px-1.5 py-0.5 rounded-sm"
                    style={{ background: "rgb(79 70 229 / 0.1)", color: "rgb(79 70 229)" }}>
                    <Loader2 size={9} className="animate-spin" /> AI 튜닝중
                  </span>
                )}
                {q.laptime_ms !== null && (
                  <span className="text-[10px] tabular-nums font-bold"
                    style={{ color: q.laptime_ms > 100 ? "rgb(220 38 38)" :
                      q.laptime_ms > 10 ? "rgb(217 119 6)" : "rgb(13 148 136)" }}>
                    {q.laptime_ms}ms
                  </span>
                )}
                <span className="text-[10px] text-muted mono">{q.timestamp}</span>
              </span>
            </div>

            {/* v3.26.10_hotfix_059 - 튜닝 진행바 (접힘/펼침 무관 표시) */}
            {runningIds.has(q.id) && (
              <div style={{ height: 3, overflow: "hidden", background: "rgb(79 70 229 / 0.12)" }}>
                <div className="qv-runbar" />
              </div>
            )}

            {/* 펼침 - v3.25.8: 2분할 (좌: SQL 본문 / 우: AI 튜닝) */}
            {isOpen && (
              <div className="border-t border-border/40 bg-surface2/20 p-2">
                <div className="grid gap-3" style={{ gridTemplateColumns: "1fr 1fr" }}>
                  {/* ===== 좌측: 기존 SQL 본문 + 메타 ===== */}
                  <div className="space-y-2 min-w-0">
                {/* v0.86 - 메타 상세 (한글명/주제영역/담당자/보안) */}
                {q.meta && (q.meta.subject_leaf || q.meta.is_pii || q.meta.is_encrypted) && (
                  <div className="text-[10px] flex flex-wrap items-center gap-x-3 gap-y-0.5 pb-1.5 border-b border-border/30">
                    {q.meta.subject_leaf && (
                      <span>
                        <span className="text-muted">주제영역:</span>{" "}
                        <span className="font-semibold">{q.meta.subject_leaf}</span>
                        {q.meta.system_id && <span className="text-muted ml-1">[{q.meta.system_id}]</span>}
                      </span>
                    )}
                    {q.meta.owner_id && q.meta.owner && (
                      <span>
                        <span className="text-muted">담당:</span>{" "}
                        <span className="mono" style={{ color: "rgb(124 58 237)" }}>
                          {q.meta.owner} ({q.meta.owner_id})
                        </span>
                      </span>
                    )}
                    {(q.meta.is_pii || q.meta.is_encrypted || q.meta.is_separated) && (
                      <span className="flex items-center gap-1.5">
                        <span className="text-muted">보안:</span>
                        {q.meta.is_pii && <span className="text-danger font-bold">개인정보</span>}
                        {q.meta.is_encrypted && <span style={{ color: "rgb(37 99 235)" }} className="font-bold">암호화</span>}
                        {q.meta.is_separated && <span className="text-warning font-bold">분리보관</span>}
                      </span>
                    )}
                  </div>
                )}
                {q.statement_id && (
                  <div className="text-[10px]">
                    <span className="text-muted">Statement-Id:</span>{" "}
                    <span className="mono break-all">
                      <span className="text-muted">{q.statement_id.split("/").slice(0,-1).join("/")}/</span>
                      <span className="font-bold">{q.statement_id.split("/").slice(-1)[0]}</span>
                    </span>
                    {q.statement_action_ko && (
                      <span className="ml-2 px-1.5 py-0.5 rounded-sm font-semibold text-[9px]"
                        style={{ background: "rgb(13 148 136 / 0.15)", color: "rgb(13 148 136)" }}>
                        {q.statement_action_ko}
                      </span>
                    )}
                  </div>
                )}
                {q.pstmt_type && (
                  <div className="text-[10px]">
                    <span className="text-muted">PSTMT 타입:</span>{" "}
                    <span className="mono">{q.pstmt_type}</span>
                    <span className="text-muted ml-2">
                      ({q.pstmt_type === "PSTMT.EU" ? "executeUpdate (DML)"
                       : q.pstmt_type === "PSTMT.EQ" ? "executeQuery (SELECT)"
                       : q.pstmt_type === "PSTMT.E" ? "execute (일반)"
                       : ""})
                    </span>
                  </div>
                )}
                {q.sql_text ? (
                  <div>
                    <div className="text-[10px] text-muted mb-1">SQL 본문:</div>
                    <pre className="bg-surface p-2 rounded text-[10px] mono whitespace-pre-wrap break-all max-h-72 overflow-auto border border-border/40">
{q.sql_text}
                    </pre>
                  </div>
                ) : q.sql_preview && (
                  <div className="text-[10px] mono text-muted">{q.sql_preview}</div>
                )}
                <div className="text-[10px] text-muted">
                  L{q.line_no} · {q.timestamp}
                </div>
                  </div>
                  {/* ===== 우측: AI 튜닝 (v3.25.8 신규) ===== */}
                  <div className="border-l border-border/40 pl-3 min-w-0">
                    <QueryTuningPanel
                      queryId={q.id}
                      originalSql={q.sql_text || q.sql_preview || ""}
                      compact={true}
                    />
                  </div>
                </div>
              </div>
            )}
          </div>
        );
      })}
      {filtered.length === 0 && (
        <div className="text-center py-4 text-muted text-xs">필터 조건에 맞는 쿼리 없음</div>
      )}
    </div>
  );
}

function opColor(op: string): string {
  return op === "INSERT" ? "rgb(13 148 136)"
    : op === "UPDATE" ? "rgb(217 119 6)"
    : op === "DELETE" ? "rgb(220 38 38)"
    : op === "SELECT" ? "rgb(37 99 235)"
    : op === "DML" ? "rgb(168 85 247)"
    : op === "MERGE" ? "rgb(168 85 247)"
    : "rgb(100 116 139)";
}

function EventsView({ items }: { items: any[] }) {
  if (items.length === 0) {
    return <div className="text-center py-6 text-muted text-xs">추출된 이벤트가 없습니다.</div>;
  }
  return (
    <div className="space-y-0.5">
      {items.map(e => {
        const catColor = e.event_category === "PER" ? "rgb(13 148 136)" : "rgb(124 58 237)";
        const isStart = e.event_type.includes("START") || e.event_type.includes("OPEN");
        const isEnd = e.event_type.includes("END") || e.event_type.includes("CLOSE");
        const isCommit = e.event_type.includes("COMMIT");
        const isRollback = e.event_type.includes("ROLLBACK");
        return (
          <div key={e.id}
            className="flex items-center gap-2 px-2 py-1 rounded text-[11px] hover:bg-surface2/40 border-l-2"
            style={{ borderColor: isCommit ? "rgb(13 148 136)"
                            : isRollback ? "rgb(220 38 38)"
                            : isStart ? "rgb(37 99 235)"
                            : isEnd ? "rgb(100 116 139)"
                            : catColor }}>
            <span className="text-[9px] text-muted tabular-nums w-8">#{e.seq}</span>
            <span className="text-[10px] text-muted mono w-24">{e.timestamp}</span>
            <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-sm"
              style={{ background: catColor + " / 0.15", color: catColor, border: `1px solid ${catColor}` }}>
              {e.event_category}
            </span>
            <span className="font-semibold mono">{e.event_type}</span>
            {e.detail && (
              <span className="text-[10px] text-muted truncate flex-1" title={e.detail}>
                {e.detail}
              </span>
            )}
            <span className="text-[9px] text-muted ml-auto">L{e.line_no}</span>
          </div>
        );
      })}
    </div>
  );
}

function ParametersView({ sections }: { sections: any[] }) {
  const [filter, setFilter] = useState("");
  if (sections.length === 0) {
    return <div className="text-center py-6 text-muted text-xs">추출된 파라미터가 없습니다.</div>;
  }
  return (
    <div className="space-y-3">
      <input value={filter} onChange={e => setFilter(e.target.value)}
        placeholder="이름 / 한글 / 값 검색"
        className="input text-[11px] w-full" />
      {sections.map(s => {
        const items = s.items.filter((i: any) =>
          !filter ||
          i.name.toLowerCase().includes(filter.toLowerCase()) ||
          (i.value || "").toLowerCase().includes(filter.toLowerCase()) ||
          (i.name_kr || "").toLowerCase().includes(filter.toLowerCase()) ||
          (i.value_kr || "").toLowerCase().includes(filter.toLowerCase())
        );
        if (items.length === 0) return null;
        const hasKr = items.some((i: any) => i.name_kr || i.value_kr);
        return (
          <div key={s.section} className="border border-border rounded overflow-hidden">
            <div className="px-2 py-1.5 bg-surface2/40 border-b border-border flex items-center gap-2">
              <span className="text-[10px] font-bold uppercase tracking-wider">{s.section}</span>
              <span className="text-[10px] text-muted">{items.length}개</span>
              {hasKr && (
                <span className="text-[9px] text-brand ml-auto">사전 한글화 적용</span>
              )}
            </div>
            <table className="w-full text-[11px]">
              <thead className="bg-surface2/20 border-b border-border/40 text-[9px] text-muted">
                <tr>
                  <th className="text-left py-1 px-2 font-normal" style={{ width: "30%" }}>변수명</th>
                  {/* v3.25.2 - 한글명 컬럼 분리 (이전: 변수명 셀 안에 두 줄) */}
                  <th className="text-left py-1 px-2 font-normal" style={{ width: "20%" }}>한글명</th>
                  <th className="text-left py-1 px-2 font-normal">값</th>
                </tr>
              </thead>
              <tbody>
                {items.map((i: any, idx: number) => (
                  <tr key={idx} className="border-b border-border/40 hover:bg-surface2/30">
                    {/* v3.25.2 - 변수명만 (한 줄) */}
                    <td className="py-1 px-2 align-top">
                      <div className="mono text-muted break-all">{i.name}</div>
                    </td>
                    {/* v3.25.2 - 한글명 별도 컬럼 */}
                    <td className="py-1 px-2 align-top">
                      {i.name_kr ? (
                        <div className="text-[10px] font-semibold" style={{ color: "rgb(13 148 136)" }}>
                          {i.name_kr}
                        </div>
                      ) : (
                        <span className="text-muted text-[10px]">—</span>
                      )}
                    </td>
                    <td className="py-1 px-2 break-all align-top">
                      <div className="mono">
                        {i.value === "" ? <span className="text-muted italic">(empty)</span> : i.value}
                      </div>
                      {i.value_kr && (
                        <div className="text-[10px] font-semibold mt-0.5"
                          style={{ color: "rgb(168 85 247)" }}>
                          → {i.value_kr}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      })}
    </div>
  );
}


// 2번: 폭 조정 - 메타 컬럼을 더 넓게, 한 줄로
function TablesView({ items }: { items: any[] }) {
  if (items.length === 0) {
    return <div className="text-center py-6 text-muted text-xs">추출된 테이블이 없습니다.</div>;
  }
  // 컬럼 폭 명시: 테이블 200 / 작업 60 / 횟수 50 / 메타 1fr (남는 공간) / 담당자 100 / 보안 80
  const cols = "200px 60px 50px 1fr 100px 80px";
  
  return (
    <div className="overflow-x-auto">
      <div className="min-w-[800px]">
        {/* 헤더 */}
        <div className="grid gap-2 px-2 py-1.5 border-b border-border text-[10px] uppercase tracking-wider text-muted font-bold"
          style={{ gridTemplateColumns: cols }}>
          <span>테이블 물리명</span>
          <span>작업</span>
          <span className="text-right">횟수</span>
          <span>메타 (논리명 · 주제영역)</span>
          <span>담당자</span>
          <span className="text-center">보안</span>
        </div>
        {/* 행들 */}
        {items.map(t => (
          <div key={t.id}
            className="grid gap-2 px-2 py-2 border-b border-border/40 hover:bg-surface2/60 text-[11px] items-center"
            style={{ gridTemplateColumns: cols }}>
            <span className="mono font-semibold truncate" title={t.table_name}>{t.table_name}</span>
            <span>
              <span className="badge text-[9px]" style={{
                background: t.operation === "INSERT" ? "rgb(13 148 136 / 0.10)" :
                  t.operation === "UPDATE" ? "rgb(217 119 6 / 0.10)" :
                  t.operation === "DELETE" ? "rgb(220 38 38 / 0.10)" : "rgb(var(--c-surface2))",
                color: t.operation === "INSERT" ? "rgb(13 148 136)" :
                  t.operation === "UPDATE" ? "rgb(217 119 6)" :
                  t.operation === "DELETE" ? "rgb(220 38 38)" : "rgb(var(--c-muted))",
              }}>{t.operation || "-"}</span>
            </span>
            <span className="text-right tabular-nums">{t.occurrence_count}</span>
            <span className="truncate text-[10px]" title={t.meta_subject_area}>
              {t.meta_matched ? (
                <>
                  <span className="text-text font-semibold">{t.meta_logical_name}</span>
                  {t.meta_subject_area && (
                    <span className="text-muted ml-2">· {(t.meta_subject_area || "").split(">").slice(-1)[0]}</span>
                  )}
                </>
              ) : <span className="text-muted">메타 없음</span>}
            </span>
            <span className="mono text-[10px] truncate">{t.meta_owner_id || "-"}</span>
            {/* 3번: 풍선도움말 */}
            <span className="text-center">
              {t.meta_is_pii && (
                <span className="text-[9px] font-bold px-1 rounded-sm mr-0.5 cursor-help"
                  style={{ background: "rgb(220 38 38)", color: "white" }}
                  title="개인정보(PII) 포함 테이블 - 접근 시 권한/감사 필수, 분리보관 검토">P</span>
              )}
              {t.meta_is_encrypted && (
                <span className="text-[9px] font-bold px-1 rounded-sm cursor-help"
                  style={{ background: "rgb(37 99 235)", color: "white" }}
                  title="암호화 적용 테이블 - 컬럼 단위 암호화, SELECT 시 복호화 함수 필요">암</span>
              )}
              {!t.meta_is_pii && !t.meta_is_encrypted && <span className="text-muted text-[9px]">-</span>}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

function AssignmentsView({ items, onUpdate }: { items: any[]; onUpdate: (id: number, s: string) => void }) {
  if (items.length === 0) {
    return <div className="text-center py-6 text-muted text-xs">자동 할당된 항목이 없습니다.</div>;
  }
  return (
    <div className="space-y-2">
      {items.map(a => (
        <div key={a.id} className="border border-border rounded p-2.5 text-[11px]">
          <div className="flex items-center gap-2 mb-1.5">
            <UserCheck size={12} className="text-brand" />
            <span className="font-semibold mono">{a.developer_id}</span>
            <span className="text-[9px] text-muted">
              {a.reason === "OWNER_OF_ERROR_TABLE" ? "에러 테이블 담당" : "사용 테이블 담당"}
            </span>
            {a.error_count > 0 && <span className="text-danger font-bold text-[10px]">{a.error_count}건</span>}
            <span className="ml-auto text-[9px] font-bold px-1.5 py-0.5 rounded-sm" style={{
              background: a.status === "RESOLVED" ? "rgb(13 148 136)" :
                a.status === "IN_PROGRESS" ? "rgb(37 99 235)" :
                a.status === "DEFERRED" ? "rgb(100 116 139)" : "rgb(217 119 6)",
              color: "white"
            }}>{a.status}</span>
          </div>
          {a.subject_area && (
            <div className="text-[10px] text-muted mb-1">
              주제: {a.subject_area.split(">").slice(-1)[0]}
              {a.service_id && <span className="ml-2">거래: <span className="mono text-text">{a.service_id}</span></span>}
            </div>
          )}
          {a.affected_tables && (
            <div className="text-[10px] mono text-muted truncate">테이블: {a.affected_tables}</div>
          )}
          <div className="flex gap-1 mt-2">
            {a.status !== "IN_PROGRESS" && <button onClick={() => onUpdate(a.id, "IN_PROGRESS")} className="btn-ghost text-[10px]">처리중</button>}
            {a.status !== "RESOLVED" && <button onClick={() => onUpdate(a.id, "RESOLVED")} className="btn-ghost text-[10px] text-success">해결</button>}
            {a.status !== "DEFERRED" && <button onClick={() => onUpdate(a.id, "DEFERRED")} className="btn-ghost text-[10px] text-muted">보류</button>}
          </div>
        </div>
      ))}
    </div>
  );
}

// =================================================================
// 업로드 모달
// =================================================================
function UploadModal({ onClose, onSuccess }: { onClose: () => void; onSuccess: (result: any) => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [description, setDescription] = useState("");
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<any>(null);  // v0.94 - 결과 표시용
  const [progress, setProgress] = useState(0);  // v3.23 - 업로드 진행률

  const { isDragging, dropProps } = useFileDrop({
    accept: [".txt", ".log", ".gz", ".zip"],  // v3.24 - .zip 추가
    onFile: (f) => { setFile(f); setError(""); setResult(null); },
  });

  async function upload() {
    if (!file) return;
    
    // v3.23/24 - 50MB 이상 비압축 파일이면 압축 권장
    const sizeMb = file.size / (1024 * 1024);
    const lname = file.name.toLowerCase();
    const isCompressed = lname.endsWith(".gz") || lname.endsWith(".zip");
    if (sizeMb >= 50 && !isCompressed) {
      const ok = confirm(
        `${file.name} (${sizeMb.toFixed(1)} MB)\n\n` +
        `이 파일을 .gz 또는 .zip으로 압축하시면 전송이 훨씬 빨라집니다 ` +
        `(텍스트 로그는 보통 90% 이상 압축).\n\n이대로 업로드하시겠습니까?`
      );
      if (!ok) return;
    }
    
    setUploading(true);
    setError("");
    setResult(null);
    setProgress(0);
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("description", description);
      const { data } = await api.post("/debug-logs", fd, {
        headers: { "Content-Type": "multipart/form-data" },
        onUploadProgress: (e) => {
          if (e.total) setProgress(Math.round((e.loaded / e.total) * 100));
        },
      });
      setResult(data);
      if (!data.duplicate_warning) {
        setTimeout(() => onSuccess(data), 500);
      }
    } catch (e: any) {
      setError(e.response?.data?.detail || e.message || "업로드 실패");
      setUploading(false);
    }
  }

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4" onClick={onClose}>
      <div className="card max-w-md w-full" onClick={e => e.stopPropagation()}>
        <div className="px-4 py-3 border-b border-border flex items-center justify-between">
          <span className="font-semibold text-sm">새 디버그 로그 업로드</span>
          <button onClick={onClose} className="btn-ghost"><X size={14} /></button>
        </div>
        <div className="p-4 space-y-3">
          {!result && (
            <>
              <div {...dropProps}
                className="border-2 border-dashed rounded-lg p-6 text-center transition-all"
                style={{
                  borderColor: isDragging ? "rgb(13 148 136)" : "rgb(var(--c-border))",
                  background: isDragging ? "rgb(13 148 136 / 0.06)" : "transparent",
                }}>
                <Upload size={28} className="mx-auto mb-2 transition-colors"
                  style={{ color: isDragging ? "rgb(13 148 136)" : "rgb(var(--c-muted))" }} />
                <div className="text-[11px] mb-2" style={{ color: isDragging ? "rgb(13 148 136)" : "rgb(var(--c-muted))" }}>
                  {isDragging ? "여기에 놓으세요" : "파일을 끌어다 놓거나 아래에서 선택"}
                </div>
                <input type="file" accept=".txt,.log,.gz,.zip"
                  onChange={e => { setFile(e.target.files?.[0] || null); setError(""); setResult(null); }}
                  className="block mx-auto text-[11px]" />
                {file && (
                  <div className="mt-2 text-[11px]">
                    <span className="font-semibold">{file.name}</span>
                    <span className="text-muted ml-2">({(file.size / 1024 / 1024).toFixed(2)} MB)</span>
                    {file.name.toLowerCase().endsWith(".gz") && (
                      <span className="ml-2 text-[9px] badge badge-blue">GZ 압축</span>
                    )}
                    {file.name.toLowerCase().endsWith(".zip") && (
                      <span className="ml-2 text-[9px] badge badge-blue">ZIP 압축</span>
                    )}
                  </div>
                )}
                <div className="text-[9px] text-muted mt-1.5">
                  대용량 로그는 .gz / .zip 압축 권장 (24배↑ 빠름)
                </div>
              </div>
              <input type="text" value={description} onChange={e => setDescription(e.target.value)}
                placeholder="설명 (선택)" className="input w-full text-[11px]" />
              {error && <div className="text-[11px] text-danger">{error}</div>}
              <button onClick={upload} disabled={!file || uploading} className="btn-primary w-full">
                {uploading
                  ? (progress < 100 ? `업로드 중 ${progress}%...` : "분석 중... (서버 처리)")
                  : "업로드 + 자동 분석"}
              </button>
              {uploading && progress > 0 && progress < 100 && (
                <div className="w-full h-1 bg-surface2 rounded-full overflow-hidden">
                  <div className="h-full bg-brand transition-all" style={{ width: `${progress}%` }} />
                </div>
              )}
            </>
          )}
          
          {/* v0.94 - 업로드 결과 표시 */}
          {result && (
            <div className="space-y-2 text-[11px]">
              {result.duplicate_warning && (
                <div className="p-2 rounded border-l-2 border-warning bg-warning/10">
                  <div className="font-bold text-warning mb-1">중복 파일 감지</div>
                  <div className="text-muted">{result.duplicate_warning}</div>
                </div>
              )}
              <div className="p-2 rounded border border-border bg-surface2/30">
                <div className="font-bold mb-1.5 flex items-center gap-1.5">
                  <FileText size={12} className="text-brand" />
                  분석 완료 #{result.id}
                </div>
                <div className="grid grid-cols-2 gap-x-3 gap-y-0.5 mono text-[10px]">
                  <div><span className="text-muted">파일명:</span> {result.filename}</div>
                  <div><span className="text-muted">크기:</span> {(result.file_size / 1024).toFixed(1)}KB</div>
                  <div><span className="text-muted">해시:</span> <span className="font-bold">{result.file_hash}</span></div>
                  <div><span className="text-muted">파싱율:</span> {result.parse_rate}%</div>
                  <div><span className="text-muted">총 라인:</span> {result.total_lines?.toLocaleString()}</div>
                  <div><span className="text-muted">파싱:</span> {result.parsed_lines?.toLocaleString()}</div>
                  <div><span className="text-muted">서비스:</span> {result.primary_service || "-"}</div>
                  <div><span className="text-muted">테이블:</span> {result.unique_tables}</div>
                  <div><span className="text-muted">에러:</span> <span className={result.error_count > 0 ? "text-danger font-bold" : ""}>{result.error_count}</span></div>
                  <div><span className="text-muted">할당:</span> {result.assignments_count}</div>
                </div>
              </div>
              <div className="flex gap-2">
                <button onClick={() => onSuccess(result)} className="btn-primary flex-1">
                  분석 화면으로 이동
                </button>
                <button onClick={() => { setResult(null); setFile(null); setUploading(false); }} className="btn-ghost">
                  새 파일 업로드
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
