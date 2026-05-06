// v3.17 - 클립보드 복사 + 즉시 토스트 표시 (전역 헬퍼)
// navigator.clipboard.writeText 호출 후 화면 우하단에 "복사되었습니다" 토스트 1.6초

let activeToastEl: HTMLDivElement | null = null;
let activeToastTimer: number | null = null;

export function showToast(message: string, opts?: { ms?: number }) {
  const ms = opts?.ms ?? 1600;
  
  // 기존 토스트 있으면 제거
  if (activeToastEl) {
    activeToastEl.remove();
    activeToastEl = null;
  }
  if (activeToastTimer !== null) {
    window.clearTimeout(activeToastTimer);
    activeToastTimer = null;
  }
  
  // 새 토스트 element
  const el = document.createElement("div");
  el.textContent = message;
  el.style.cssText = `
    position: fixed;
    bottom: 32px;
    left: 50%;
    transform: translateX(-50%) translateY(20px);
    z-index: 9999;
    padding: 10px 18px;
    border-radius: 8px;
    background: rgba(15, 23, 42, 0.92);
    color: white;
    font-size: 13px;
    font-weight: 600;
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.18);
    pointer-events: none;
    opacity: 0;
    transition: opacity 0.18s ease-out, transform 0.18s ease-out;
  `;
  document.body.appendChild(el);
  activeToastEl = el;
  
  // 다음 프레임에 fade-in
  requestAnimationFrame(() => {
    el.style.opacity = "1";
    el.style.transform = "translateX(-50%) translateY(0)";
  });
  
  // 자동 제거
  activeToastTimer = window.setTimeout(() => {
    el.style.opacity = "0";
    el.style.transform = "translateX(-50%) translateY(20px)";
    window.setTimeout(() => {
      el.remove();
      if (activeToastEl === el) activeToastEl = null;
    }, 200);
    activeToastTimer = null;
  }, ms);
}

export async function copyToClipboard(text: string, successMessage = "복사되었습니다"): Promise<boolean> {
  if (!text) return false;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      // fallback - execCommand
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    showToast(successMessage);
    return true;
  } catch (e) {
    showToast("복사 실패");
    return false;
  }
}
