/**
 * MDD (Model-Driven Documentation) 유틸.
 *
 * v3.26.0 - 본부장님 utils 그룹화 원칙.
 *
 * 기능:
 *   - Sequence Diagram 좌표 계산 (Lifeline x 위치, Message y 위치)
 *   - SVG -> PNG 변환 (Canvas API)
 *   - SVG 다운로드
 */

export interface Lifeline {
  id: string;
  name: string;
  base_name: string;
  suffix: string;
  label: string;
  tier: number;
  color_hex: string;
  color_ramp: string;
  first_seq: number;
  call_count: number;
}

export interface Message {
  seq: string;
  from: string;
  to: string;
  action: string;
  operation: string;
  laptime_ms: number | null;
  primary_table: string | null;
  level: number;
  query_id?: number;
  statement_id?: string;
  timestamp?: string;
}

export interface Fragment {
  type: string;
  label: string;
  color_hex: string;
  from_seq: string;
  to_seq: string;
  description: string;
  sub_fragments?: any[];
}

export interface DiagramData {
  lifelines: Lifeline[];
  messages: Message[];
  fragments: Fragment[];
  meta: {
    file_id: number;
    guid: string | null;
    total_messages: number;
    total_lifelines: number;
    total_laptime_ms: number;
    has_errors: boolean;
    primary_table_top: { table: string; count: number }[];
    empty?: boolean;
  };
}


// ============================================================
// 레이아웃 상수
// ============================================================
export const LAYOUT = {
  HEADER_HEIGHT: 50,        // 상단 Lifeline 박스 영역 높이
  LIFELINE_WIDTH: 110,      // 각 Lifeline 박스 폭
  LIFELINE_GAP: 20,         // Lifeline 박스 간격
  LEFT_PADDING: 20,
  RIGHT_PADDING: 20,
  MESSAGE_GAP: 40,          // Message 한 줄 높이
  TOP_PADDING: 70,          // 헤더 아래 첫 메시지 시작 y
  BOTTOM_PADDING: 30,
  ACTIVATION_WIDTH: 8,      // 활성화 박스 폭
};


// ============================================================
// 좌표 계산
// ============================================================
export interface LifelineLayout extends Lifeline {
  x: number;       // Lifeline 박스 중심 x
  box_x: number;   // Lifeline 박스 좌상단 x
}

export function computeLifelineLayout(lifelines: Lifeline[]): LifelineLayout[] {
  return lifelines.map((l, idx) => {
    const box_x = LAYOUT.LEFT_PADDING + idx * (LAYOUT.LIFELINE_WIDTH + LAYOUT.LIFELINE_GAP);
    const x = box_x + LAYOUT.LIFELINE_WIDTH / 2;
    return { ...l, x, box_x };
  });
}

export interface MessageLayout extends Message {
  y: number;
  from_x: number;
  to_x: number;
  direction: "right" | "left" | "self";
}

export function computeMessageLayout(
  messages: Message[],
  lifelineLayout: LifelineLayout[],
): MessageLayout[] {
  const idx: Record<string, number> = {};
  lifelineLayout.forEach((l, i) => { idx[l.id] = i; });

  return messages.map((m, i) => {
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
      y: LAYOUT.TOP_PADDING + i * LAYOUT.MESSAGE_GAP,
      from_x,
      to_x,
      direction,
    };
  });
}

export function computeDiagramSize(
  lifelineLayout: LifelineLayout[],
  messageLayout: MessageLayout[],
): { width: number; height: number } {
  const width = lifelineLayout.length === 0
    ? 400
    : LAYOUT.LEFT_PADDING
      + lifelineLayout.length * LAYOUT.LIFELINE_WIDTH
      + (lifelineLayout.length - 1) * LAYOUT.LIFELINE_GAP
      + LAYOUT.RIGHT_PADDING;

  const lastY = messageLayout.length === 0
    ? LAYOUT.TOP_PADDING
    : messageLayout[messageLayout.length - 1].y;
  const height = lastY + LAYOUT.MESSAGE_GAP + LAYOUT.BOTTOM_PADDING;

  return { width, height };
}


// ============================================================
// 응답시간 색상 (laptime_ms 기반)
// ============================================================
export function laptimeColor(ms: number | null | undefined): string {
  if (ms == null) return "rgb(100 116 139)";
  if (ms < 50) return "rgb(13 148 136)";   // teal
  if (ms < 100) return "rgb(37 99 235)";   // blue
  if (ms < 500) return "rgb(217 119 6)";   // amber
  return "rgb(220 38 38)";                 // red
}


// ============================================================
// SVG 다운로드
// ============================================================
export function downloadSvg(svgElement: SVGElement, filename: string) {
  const serializer = new XMLSerializer();
  const svgString = serializer.serializeToString(svgElement);
  const blob = new Blob([svgString], { type: "image/svg+xml;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}


// ============================================================
// SVG -> PNG 변환 + 다운로드
// ============================================================
export async function downloadPng(
  svgElement: SVGElement,
  filename: string,
  scale = 2,
) {
  const svgString = new XMLSerializer().serializeToString(svgElement);
  const svgBlob = new Blob([svgString], { type: "image/svg+xml;charset=utf-8" });
  const url = URL.createObjectURL(svgBlob);

  const img = new Image();
  await new Promise<void>((res, rej) => {
    img.onload = () => res();
    img.onerror = rej;
    img.src = url;
  });

  // SVG viewBox 또는 width/height 에서 크기 추출
  const vb = svgElement.getAttribute("viewBox");
  let w = 800, h = 600;
  if (vb) {
    const parts = vb.split(/\s+/).map(Number);
    if (parts.length === 4) {
      w = parts[2];
      h = parts[3];
    }
  } else {
    w = parseInt(svgElement.getAttribute("width") || "800", 10);
    h = parseInt(svgElement.getAttribute("height") || "600", 10);
  }

  const canvas = document.createElement("canvas");
  canvas.width = w * scale;
  canvas.height = h * scale;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    URL.revokeObjectURL(url);
    return;
  }
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

  canvas.toBlob((blob) => {
    if (!blob) return;
    const pngUrl = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = pngUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(pngUrl);
    URL.revokeObjectURL(url);
  }, "image/png");
}
