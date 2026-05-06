/**
 * 드래그 가능한 윈도우 셸 (계층 I, 계층 II 등에서 재사용).
 *
 * 기능:
 *  1. 헤더 드래그로 이동
 *  2. 우하단 핸들로 리사이즈
 *  3. 우상단 폰트 슬라이더 (10~16px)
 *  4. 위치/크기/폰트 localStorage 영구 저장 (storageKey별로)
 *  5. 검색 입력 + [모두 펼침/접기] 툴바 (선택적)
 *
 * 사용 예:
 *   <DraggableWindow
 *     storageKey="hierarchy1"
 *     title="디버그 계층 I"
 *     subtitle="테이블 중심"
 *     icon={ListTree}
 *     onClose={onClose}
 *     showSearch
 *     searchPlaceholder="..."
 *     onSearchChange={setSearch}
 *     onExpandAll={expandAll}
 *     onCollapseAll={collapseAll}
 *   >
 *     {(fontSize, search) => <YourContent ... />}
 *   </DraggableWindow>
 */
import { useState, useEffect, useRef, useCallback, ReactNode } from "react";
import {
  X, Move, Type, Search, FoldVertical, UnfoldVertical, ArrowLeft, Palette
} from "lucide-react";

interface Props {
  storageKey: string;       // localStorage 네임스페이스
  title: string;
  subtitle?: string;
  icon?: React.ComponentType<{ size?: number; className?: string }>;
  onClose: () => void;
  
  // 옵션 - 검색 / 펼침 토글
  showSearch?: boolean;
  searchPlaceholder?: string;
  onSearchChange?: (q: string) => void;
  onExpandAll?: () => void;
  onCollapseAll?: () => void;
  // v1.2 - 뒤로가기 (히스토리 있을 때만 활성화)
  onBack?: () => void;
  canGoBack?: boolean;
  
  // 디폴트 크기/위치
  defaultWidth?: number;
  defaultHeight?: number;
  
  // 본문 - fontSize/search/accentColor를 받아 자식 렌더 (accentColor는 v3.14 추가, 옵셔널)
  children: (fontSize: number, search: string, accentColor?: string, mainColor?: string) => ReactNode;
}

export default function DraggableWindow({
  storageKey, title, subtitle, icon: Icon, onClose,
  showSearch = false, searchPlaceholder = "검색...",
  onSearchChange, onExpandAll, onCollapseAll,
  onBack, canGoBack = false,
  defaultWidth = 1100, defaultHeight = 720,
  children,
}: Props) {
  const KEY_FONT = `${storageKey}.fontSize`;
  const KEY_POS = `${storageKey}.pos`;
  const KEY_SIZE = `${storageKey}.size`;
  const KEY_THEME = `${storageKey}.theme`;  // v3.14
  const KEY_THEME_AREA = `${storageKey}.theme_area`;  // v3.15 - outline/main
  
  // v3.14 - 테마 컬러 (디버그에 적합한 4가지)
  const THEMES = [
    { key: "teal",   label: "청록",   color: "rgb(13 148 136)",  hint: "기본" },
    { key: "blue",   label: "블루",   color: "rgb(37 99 235)",   hint: "차분" },
    { key: "indigo", label: "인디고", color: "rgb(79 70 229)",   hint: "진중" },
    { key: "slate",  label: "슬레이트", color: "rgb(71 85 105)", hint: "중립" },
  ];
  
  // v3.15 - 색상 적용 영역
  const AREAS = [
    { key: "outline", label: "테두리" },
    { key: "main",    label: "메인창" },
  ];
  const DEFAULT_THEMES = { outline: "teal", main: "teal" };  // 초기화 시 기본값
  
  const [themeArea, setThemeArea] = useState<"outline" | "main">(() => {
    try {
      const v = localStorage.getItem(KEY_THEME_AREA);
      return (v === "main" ? "main" : "outline");
    } catch { return "outline"; }
  });
  useEffect(() => {
    try { localStorage.setItem(KEY_THEME_AREA, themeArea); } catch {}
  }, [KEY_THEME_AREA, themeArea]);
  
  // outline / main 각각의 themeKey
  const [themeMap, setThemeMap] = useState<Record<string, string>>(() => {
    try {
      const saved = localStorage.getItem(KEY_THEME + "_map");
      if (saved) return { ...DEFAULT_THEMES, ...JSON.parse(saved) };
    } catch {}
    // 마이그레이션: 옛 단일 키
    try {
      const old = localStorage.getItem(KEY_THEME);
      if (old) return { outline: old, main: old };
    } catch {}
    return DEFAULT_THEMES;
  });
  useEffect(() => {
    try { localStorage.setItem(KEY_THEME + "_map", JSON.stringify(themeMap)); } catch {}
  }, [KEY_THEME, themeMap]);
  
  function setAreaTheme(area: string, key: string) {
    setThemeMap(prev => ({ ...prev, [area]: key }));
  }
  function resetThemes() {
    setThemeMap(DEFAULT_THEMES);
  }
  
  const outlineColor = (THEMES.find(t => t.key === themeMap.outline) || THEMES[0]).color;
  const mainColor = (THEMES.find(t => t.key === themeMap.main) || THEMES[0]).color;
  // 하위 호환 - children에 outline 색을 기본으로 보냄 (기존 accentColor 자리)
  const accentColor = outlineColor;
  
  const [themePickerOpen, setThemePickerOpen] = useState(false);
  
  // 폰트
  const [fontSize, setFontSize] = useState(() => {
    try {
      const saved = localStorage.getItem(KEY_FONT);
      if (saved) {
        const v = parseFloat(saved);
        if (v >= 10 && v <= 16) return v;
      }
    } catch {}
    return 11;
  });
  useEffect(() => {
    try { localStorage.setItem(KEY_FONT, String(fontSize)); } catch {}
  }, [KEY_FONT, fontSize]);
  
  // 위치
  const [pos, setPos] = useState(() => {
    try {
      const saved = localStorage.getItem(KEY_POS);
      if (saved) {
        const p = JSON.parse(saved);
        if (typeof p.x === "number" && typeof p.y === "number") {
          return {
            x: Math.max(0, Math.min(window.innerWidth - 200, p.x)),
            y: Math.max(0, Math.min(window.innerHeight - 60, p.y)),
          };
        }
      }
    } catch {}
    return {
      x: Math.max(40, (window.innerWidth - defaultWidth) / 2),
      y: Math.max(20, (window.innerHeight - defaultHeight) / 2),
    };
  });
  useEffect(() => {
    try { localStorage.setItem(KEY_POS, JSON.stringify(pos)); } catch {}
  }, [KEY_POS, pos]);
  
  // 크기
  const [size, setSize] = useState(() => {
    try {
      const saved = localStorage.getItem(KEY_SIZE);
      if (saved) {
        const s = JSON.parse(saved);
        if (typeof s.w === "number" && typeof s.h === "number") {
          return {
            w: Math.max(560, Math.min(window.innerWidth - 40, s.w)),
            h: Math.max(320, Math.min(window.innerHeight - 40, s.h)),
          };
        }
      }
    } catch {}
    return {
      w: Math.min(defaultWidth, window.innerWidth - 40),
      h: Math.min(defaultHeight, window.innerHeight - 40),
    };
  });
  useEffect(() => {
    try { localStorage.setItem(KEY_SIZE, JSON.stringify(size)); } catch {}
  }, [KEY_SIZE, size]);
  
  // 검색
  const [search, setSearch] = useState("");
  useEffect(() => { onSearchChange?.(search); }, [search, onSearchChange]);
  
  // 드래그 / 리사이즈 핸들러
  const draggingRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);
  const resizingRef = useRef<{ startX: number; startY: number; origW: number; origH: number } | null>(null);
  
  const onDragStart = useCallback((e: React.MouseEvent) => {
    draggingRef.current = {
      startX: e.clientX, startY: e.clientY,
      origX: pos.x, origY: pos.y,
    };
    e.preventDefault();
  }, [pos]);
  
  const onResizeStart = useCallback((e: React.MouseEvent) => {
    resizingRef.current = {
      startX: e.clientX, startY: e.clientY,
      origW: size.w, origH: size.h,
    };
    e.preventDefault();
    e.stopPropagation();
  }, [size]);
  
  useEffect(() => {
    function onMove(e: MouseEvent) {
      if (draggingRef.current) {
        const d = draggingRef.current;
        setPos({
          x: Math.max(0, Math.min(window.innerWidth - 200, d.origX + e.clientX - d.startX)),
          y: Math.max(0, Math.min(window.innerHeight - 60, d.origY + e.clientY - d.startY)),
        });
      } else if (resizingRef.current) {
        const r = resizingRef.current;
        setSize({
          w: Math.max(560, Math.min(window.innerWidth - 40, r.origW + e.clientX - r.startX)),
          h: Math.max(320, Math.min(window.innerHeight - 40, r.origH + e.clientY - r.startY)),
        });
      }
    }
    function onUp() {
      draggingRef.current = null;
      resizingRef.current = null;
    }
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, []);
  
  return (
    <div className="fixed inset-0 z-50 pointer-events-none">
      {/* v3.14 - backdrop 클릭으로 닫힘 제거 (실수로 닫는 것 방지). X 버튼으로만 닫힘. */}
      <div className="absolute inset-0 bg-black/30 pointer-events-auto" />
      
      <div
        className="absolute card overflow-hidden pointer-events-auto flex flex-col"
        style={{
          left: pos.x, top: pos.y,
          width: size.w, height: size.h,
          fontSize: `${fontSize}px`,
          boxShadow: "0 10px 40px rgba(0,0,0,0.3)",
        }}
        onClick={e => e.stopPropagation()}
      >
        {/* 헤더 - 드래그 핸들 */}
        <div
          onMouseDown={onDragStart}
          className="px-3 py-2 border-b border-border flex items-center justify-between bg-surface2/50 cursor-move select-none"
        >
          <div className="flex items-center gap-2">
            <Move size={12} className="text-muted" />
            {Icon && <Icon size={13} className="text-brand" />}
            <span className="font-display font-bold" style={{ fontSize: fontSize + 2 }}>
              {title}
            </span>
            {subtitle && (
              <span className="text-muted" style={{ fontSize: fontSize - 1 }}>
                — {subtitle}
              </span>
            )}
            <span className="text-muted" style={{ fontSize: fontSize - 1 }}>
              · 헤더 드래그 이동 · 우하단 핸들 크기조정
            </span>
          </div>
          
          <div className="flex items-center gap-2" onMouseDown={e => e.stopPropagation()}>
            <div className="flex items-center gap-1.5 px-2 py-1 rounded border border-border bg-surface">
              <Type size={10} className="text-muted" />
              <input
                type="range"
                min={10}
                max={16}
                step={0.5}
                value={fontSize}
                onChange={e => setFontSize(parseFloat(e.target.value))}
                className="w-20 cursor-pointer"
                title={`폰트 ${fontSize}px (저장됨)`}
              />
              <span className="mono text-muted tabular-nums" style={{ fontSize: 10, minWidth: 26 }}>
                {fontSize.toFixed(1)}
              </span>
            </div>
            
            {/* v3.14/v3.15 - 테마 컬러 (영역별 + 초기화) */}
            <div className="relative flex items-center gap-1 px-2 py-1 rounded border border-border bg-surface">
              <Palette size={10} className="text-muted shrink-0" />
              {/* 영역 셀렉트 */}
              <select
                value={themeArea}
                onChange={e => setThemeArea(e.target.value as "outline" | "main")}
                className="bg-transparent text-[10px] cursor-pointer outline-none"
                style={{ paddingRight: 2 }}
                title="색상을 적용할 영역">
                {AREAS.map(a => (
                  <option key={a.key} value={a.key}>{a.label}</option>
                ))}
              </select>
              {/* 현재 영역의 색상 picker */}
              <button
                onClick={() => setThemePickerOpen(o => !o)}
                className="flex items-center gap-1 hover:bg-surface2 px-1 py-0.5 rounded transition-colors"
                title={`현재 ${AREAS.find(a => a.key === themeArea)?.label} 색상`}>
                <span className="rounded-sm border border-border/50"
                  style={{ width: 12, height: 12, background: themeArea === "outline" ? outlineColor : mainColor }} />
              </button>
              {/* 초기화 */}
              <button
                onClick={resetThemes}
                className="text-[9px] text-muted hover:text-text px-1 py-0.5 rounded hover:bg-surface2 transition-colors"
                title="모든 색상을 추천 기본값(청록)으로 되돌림">
                초기화
              </button>
              {themePickerOpen && (
                <>
                  <div className="fixed inset-0 z-40" onClick={() => setThemePickerOpen(false)} />
                  <div className="absolute right-0 top-full mt-1 z-50 rounded-lg border border-border bg-surface shadow-lg p-1 min-w-[160px]">
                    <div className="px-2 py-1 text-[9px] text-muted font-bold uppercase tracking-wider border-b border-border mb-1">
                      {AREAS.find(a => a.key === themeArea)?.label} 색상
                    </div>
                    {THEMES.map(t => {
                      const currentKey = themeMap[themeArea];
                      return (
                        <button key={t.key}
                          onClick={() => { setAreaTheme(themeArea, t.key); setThemePickerOpen(false); }}
                          className={`w-full flex items-center gap-2 px-2 py-1.5 rounded text-left transition-colors ${
                            currentKey === t.key ? "bg-surface2" : "hover:bg-surface2/50"
                          }`}
                          style={{ fontSize: 11 }}>
                          <span className="rounded-sm flex-shrink-0"
                            style={{
                              width: 14, height: 14, background: t.color,
                              border: currentKey === t.key ? "2px solid white" : "none",
                              outline: currentKey === t.key ? `1px solid ${t.color}` : "none",
                            }} />
                          <span className="font-semibold flex-1">{t.label}</span>
                          <span className="text-muted text-[9px]">{t.hint}</span>
                          {currentKey === t.key && <span className="text-[9px]" style={{ color: t.color }}>✓</span>}
                        </button>
                      );
                    })}
                  </div>
                </>
              )}
            </div>
            
            <button onClick={onClose} className="btn-ghost"><X size={14} /></button>
          </div>
        </div>
        
        {/* 툴바 - 검색 + 펼침/접기 (옵션) */}
        {showSearch && (
          <div className="px-3 py-2 border-b border-border flex items-center gap-2 bg-surface">
            <div className="flex-1 relative">
              <Search size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted" />
              <input
                type="text"
                value={search}
                onChange={e => setSearch(e.target.value)}
                placeholder={searchPlaceholder}
                className="input w-full pl-8 pr-8"
                style={{ fontSize: `${fontSize}px`, height: fontSize + 18 }}
              />
              {search && (
                <button onClick={() => setSearch("")}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-muted hover:text-text">
                  <X size={12} />
                </button>
              )}
            </div>
            {onExpandAll && (
              <button onClick={onExpandAll} className="btn-ghost flex items-center gap-1"
                style={{ fontSize: fontSize - 1 }} title="모두 펼침 (포커스된 패널 기준)">
                <UnfoldVertical size={12} /> 모두 펼침
              </button>
            )}
            {onCollapseAll && (
              <button onClick={onCollapseAll} className="btn-ghost flex items-center gap-1"
                style={{ fontSize: fontSize - 1 }} title="모두 접기 (포커스된 패널 기준)">
                <FoldVertical size={12} /> 모두 접기
              </button>
            )}
            {onBack && (
              <button onClick={onBack} disabled={!canGoBack}
                className="btn-ghost flex items-center gap-1 disabled:opacity-30 disabled:cursor-not-allowed"
                style={{ fontSize: fontSize - 1 }}
                title={canGoBack ? "이전에 선택했던 노드로" : "뒤로 갈 위치 없음"}>
                <ArrowLeft size={12} /> 뒤로
              </button>
            )}
          </div>
        )}

        {/* 본문 - children에 fontSize/search/accentColor 전달 */}
        <div className="flex-1 overflow-y-auto" style={{ fontSize: `${fontSize}px` }}>
          {children(fontSize, search, accentColor, mainColor)}
        </div>
        
        {/* 리사이즈 핸들 */}
        <div
          onMouseDown={onResizeStart}
          className="absolute bottom-0 right-0 w-4 h-4 cursor-nwse-resize"
          style={{
            background: "linear-gradient(135deg, transparent 50%, rgb(var(--c-muted) / 0.6) 50%, rgb(var(--c-muted) / 0.6) 60%, transparent 60%, transparent 70%, rgb(var(--c-muted) / 0.6) 70%, rgb(var(--c-muted) / 0.6) 80%, transparent 80%)",
          }}
          title="크기 조정"
        />
      </div>
    </div>
  );
}
