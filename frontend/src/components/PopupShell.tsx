/**
 * PopupShell - v3.26.0 신규 팝업의 공통 셸.
 *
 * v3.26.0_hotfix_005 본부장님 UX 본질:
 *   1. 바탕 클릭 닫힘 제거 → 닫기는 X 버튼/ESC 만 (실수 닫힘 방지)
 *   2. 우측 하단 리사이즈 핸들 (드래그)
 *   3. localStorage 사이즈 기억
 */
import { ReactNode, useState, useEffect, useRef, useCallback } from "react";
import { X, Maximize2, Minimize2 } from "lucide-react";


export interface PopupShellProps {
  /** localStorage 키 (사이즈 영구 저장 - 팝업별 분리) */
  storageKey?: string;
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
  defaultFullscreen?: boolean;
  headerActions?: ReactNode;
}


interface PopupSize {
  width: number;
  height: number;
}


function loadSavedSize(key: string | undefined): PopupSize | null {
  if (!key) return null;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (typeof parsed.width === "number" && typeof parsed.height === "number") {
      return parsed;
    }
  } catch {}
  return null;
}


function saveSize(key: string | undefined, size: PopupSize) {
  if (!key) return;
  try {
    localStorage.setItem(key, JSON.stringify(size));
  } catch {}
}


export default function PopupShell({
  storageKey,
  title,
  subtitle,
  onClose,
  children,
  defaultFullscreen = false,
  headerActions,
}: PopupShellProps) {
  const [fullscreen, setFullscreen] = useState(defaultFullscreen);

  // 저장된 사이즈 또는 디폴트 (94vw × 92vh 환산)
  const defaultW = Math.min(1600, Math.floor(window.innerWidth * 0.94));
  const defaultH = Math.min(1000, Math.floor(window.innerHeight * 0.92));
  const saved = loadSavedSize(storageKey);

  const [size, setSize] = useState<PopupSize>({
    width: saved?.width || defaultW,
    height: saved?.height || defaultH,
  });

  // ESC 닫기
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [onClose]);

  // 리사이즈 드래그 처리
  const isResizing = useRef(false);
  const startMouse = useRef({ x: 0, y: 0 });
  const startSize = useRef<PopupSize>({ width: 0, height: 0 });

  const onResizeStart = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    isResizing.current = true;
    startMouse.current = { x: e.clientX, y: e.clientY };
    startSize.current = size;
  }, [size]);

  useEffect(() => {
    function onMove(e: MouseEvent) {
      if (!isResizing.current) return;
      const dw = e.clientX - startMouse.current.x;
      const dh = e.clientY - startMouse.current.y;
      const newW = Math.max(800, Math.min(window.innerWidth - 20, startSize.current.width + dw));
      const newH = Math.max(500, Math.min(window.innerHeight - 20, startSize.current.height + dh));
      setSize({ width: newW, height: newH });
    }
    function onUp() {
      if (isResizing.current) {
        isResizing.current = false;
        saveSize(storageKey, size);
      }
    }
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, [size, storageKey]);

  // 표시 사이즈 (전체화면이면 거의 최대)
  const displaySize = fullscreen
    ? {
        width: window.innerWidth - 20,
        height: window.innerHeight - 20,
      }
    : size;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center"
      style={{ background: "rgba(0,0,0,0.55)" }}
      // v3.26.0_hotfix_005 - 바탕 클릭 닫힘 제거 (본부장님 요청)
    >
      <div
        className="bg-surface border border-border rounded shadow-2xl flex flex-col overflow-hidden relative"
        style={{
          width: displaySize.width,
          height: displaySize.height,
        }}
        onClick={e => e.stopPropagation()}
      >
        {/* 헤더 */}
        <div className="flex items-center gap-3 px-4 py-2.5 border-b border-border bg-surface2/40 shrink-0">
          <div className="flex-1 min-w-0">
            <div className="text-[13px] font-bold truncate">{title}</div>
            {subtitle && (
              <div className="text-[10px] text-muted truncate">{subtitle}</div>
            )}
          </div>
          {headerActions && (
            <div className="flex items-center gap-1">{headerActions}</div>
          )}
          <button
            onClick={() => setFullscreen(f => !f)}
            className="btn-ghost text-[10px]"
            title={fullscreen ? "기본 크기로" : "최대 크기로"}
          >
            {fullscreen ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
          </button>
          <button
            onClick={onClose}
            className="btn-ghost text-[10px]"
            title="닫기 (Esc)"
          >
            <X size={14} />
          </button>
        </div>

        {/* 본문 */}
        <div className="flex-1 overflow-hidden">{children}</div>

        {/* 우측 하단 리사이즈 핸들 (전체화면 아닐 때만) */}
        {!fullscreen && (
          <div
            onMouseDown={onResizeStart}
            className="absolute bottom-0 right-0 cursor-se-resize"
            style={{
              width: 18,
              height: 18,
              background:
                "linear-gradient(135deg, transparent 0%, transparent 50%, rgba(100,116,139,0.45) 50%, rgba(100,116,139,0.45) 55%, transparent 55%, transparent 65%, rgba(100,116,139,0.45) 65%, rgba(100,116,139,0.45) 75%, transparent 75%, transparent 85%, rgba(100,116,139,0.45) 85%, rgba(100,116,139,0.45) 95%, transparent 95%)",
            }}
            title="드래그하여 창 크기 조절"
          />
        )}
      </div>
    </div>
  );
}
