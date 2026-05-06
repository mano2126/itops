/**
 * 마인드맵 팝업 (SVG 자체 구현 - 외부 라이브러리 0).
 *
 * 구조:
 *   중심: 디버그 파일 (서비스 + 거래일자)
 *   1단계: 영향 테이블 (방사형 배치 - 우측)
 *   2단계: 각 테이블의 에러 (테이블 노드 옆)
 *   별도: 자동 할당된 개발자 (좌측)
 *
 * 색상 코딩:
 *   에러 테이블 = 빨강
 *   PII 테이블 = 보라
 *   메타 매핑 안 됨 = 회색
 *   정상 매핑 = 틸 (도메인 색)
 */
import { useState, useMemo } from "react";
import { X, ZoomIn, ZoomOut, Maximize2, Database, AlertCircle, UserCheck } from "lucide-react";

interface MindMapData {
  center: {
    id: number;
    filename: string;
    service: string;
    trade_date: string;
    total_lines: number;
    parsed_lines: number;
    error_count: number;
  };
  tables: {
    name: string;
    operation: string;
    count: number;
    matched: boolean;
    logical_name?: string;
    subject_area?: string;
    owner?: string;
    is_pii: boolean;
    is_encrypted: boolean;
    errors: { id: number; code: string; severity: string; message: string; column: string }[];
  }[];
  errors_no_table: any[];
  assignments: { developer_id: string; subject_area: string; affected_tables: string; error_count: number; status: string }[];
}

export default function MindMapPopup({ data, onClose, onErrorClick }: {
  data: MindMapData; onClose: () => void; onErrorClick?: (errorId: number) => void;
}) {
  const [zoom, setZoom] = useState(1);
  const [hoveredNode, setHoveredNode] = useState<string | null>(null);
  const [selectedTable, setSelectedTable] = useState<any>(null);

  // SVG 좌표 계산 - 방사형 배치
  const layout = useMemo(() => {
    const W = 1100, H = 700;
    const cx = W / 2, cy = H / 2;

    // 테이블을 우측 방사형으로
    const tables = data.tables.slice(0, 12);  // 너무 많으면 12개로 제한
    const angleStep = Math.PI * 1.4 / Math.max(tables.length, 1);
    const startAngle = -Math.PI * 0.7;
    const radius = 280;

    const tableNodes = tables.map((t, i) => {
      const angle = startAngle + angleStep * i + Math.PI;  // 우측 반원
      const x = cx + Math.cos(angle) * radius;
      const y = cy + Math.sin(angle) * radius;
      // 노드 크기 = 등장 횟수 비례
      const maxCount = Math.max(...tables.map(x => x.count));
      const size = 24 + (t.count / maxCount) * 20;
      return { ...t, x, y, size, angle };
    });

    // 개발자 노드 - 좌측에
    const assignments = data.assignments.slice(0, 6);
    const devAngleStep = (Math.PI * 0.8) / Math.max(assignments.length, 1);
    const devStartAngle = Math.PI * 0.6;
    const devRadius = 240;
    const devNodes = assignments.map((a, i) => {
      const angle = devStartAngle + devAngleStep * i;
      const x = cx + Math.cos(angle) * devRadius;
      const y = cy + Math.sin(angle) * devRadius;
      return { ...a, x, y };
    });

    return { W, H, cx, cy, tableNodes, devNodes };
  }, [data]);

  function getTableColor(t: any) {
    if (t.errors.length > 0) return "rgb(220 38 38)";  // 빨강 - 에러
    if (t.is_pii) return "rgb(124 58 237)";            // 보라 - PII
    if (!t.matched) return "rgb(100 116 139)";         // 회색 - 메타 없음
    return "rgb(13 148 136)";                          // 틸 - 정상
  }

  return (
    <div className="fixed inset-0 bg-black/70 z-50 flex items-center justify-center p-4" onClick={onClose}>
      <div className="card w-full max-w-6xl max-h-[90vh] overflow-hidden flex flex-col"
        onClick={e => e.stopPropagation()}>
        
        {/* 헤더 */}
        <div className="px-4 py-3 border-b border-border flex items-center justify-between bg-surface2/30">
          <div className="flex items-center gap-2">
            <Database size={14} className="text-brand" />
            <span className="font-display font-bold text-sm">디버그 흐름 마인드맵</span>
            <span className="text-[10px] text-muted">
              {data.center.service} · {data.center.trade_date} · 테이블 {data.tables.length} · 에러 {data.center.error_count}
            </span>
          </div>
          <div className="flex items-center gap-1">
            <button onClick={() => setZoom(z => Math.max(0.5, z - 0.1))} className="btn-ghost"><ZoomOut size={12} /></button>
            <span className="text-[10px] text-muted tabular-nums w-10 text-center">{Math.round(zoom * 100)}%</span>
            <button onClick={() => setZoom(z => Math.min(2, z + 0.1))} className="btn-ghost"><ZoomIn size={12} /></button>
            <button onClick={() => setZoom(1)} className="btn-ghost"><Maximize2 size={12} /></button>
            <div className="w-px h-4 bg-border mx-1" />
            <button onClick={onClose} className="btn-ghost"><X size={14} /></button>
          </div>
        </div>

        {/* 범례 */}
        <div className="px-4 py-1.5 border-b border-border flex items-center gap-3 text-[10px] bg-surface2/10">
          <Legend color="rgb(220 38 38)" label="에러 발생" />
          <Legend color="rgb(124 58 237)" label="PII 테이블" />
          <Legend color="rgb(13 148 136)" label="정상 사용" />
          <Legend color="rgb(100 116 139)" label="메타 없음" />
          <span className="text-muted ml-auto">노드 크기 = 등장 횟수 · 클릭하면 상세</span>
        </div>

        {/* SVG 캔버스 */}
        <div className="flex-1 overflow-auto bg-surface relative">
          <svg
            viewBox={`0 0 ${layout.W} ${layout.H}`}
            style={{ width: "100%", maxHeight: "100%", display: "block",
                     transform: `scale(${zoom})`, transformOrigin: "center center", transition: "transform 0.2s" }}
          >
            {/* 연결선 - 중심에서 테이블로 */}
            {layout.tableNodes.map(t => {
              const stroke = getTableColor(t);
              const opacity = hoveredNode && hoveredNode !== t.name ? 0.15 : 0.5;
              return (
                <line key={`line-${t.name}`}
                  x1={layout.cx} y1={layout.cy} x2={t.x} y2={t.y}
                  stroke={stroke} strokeWidth={1 + t.count / 10}
                  opacity={opacity} />
              );
            })}

            {/* 연결선 - 중심에서 개발자로 */}
            {layout.devNodes.map(d => {
              const opacity = hoveredNode && hoveredNode !== `dev-${d.developer_id}` ? 0.15 : 0.4;
              return (
                <line key={`devline-${d.developer_id}`}
                  x1={layout.cx} y1={layout.cy} x2={d.x} y2={d.y}
                  stroke="rgb(217 119 6)" strokeWidth={2}
                  strokeDasharray="4,2" opacity={opacity} />
              );
            })}

            {/* 중심 노드 (디버그 파일) */}
            <g>
              <ellipse cx={layout.cx} cy={layout.cy} rx={90} ry={50}
                fill="rgb(var(--c-bg))"
                stroke="rgb(13 148 136)" strokeWidth={3} />
              <text x={layout.cx} y={layout.cy - 14} textAnchor="middle"
                fontSize={11} fontWeight={700} fill="rgb(13 148 136)">
                {data.center.service}
              </text>
              <text x={layout.cx} y={layout.cy + 2} textAnchor="middle"
                fontSize={9} fill="rgb(var(--c-muted))">
                {data.center.trade_date}
              </text>
              <text x={layout.cx} y={layout.cy + 16} textAnchor="middle"
                fontSize={8} fill="rgb(var(--c-muted))">
                테이블 {data.tables.length} · 에러 {data.center.error_count}
              </text>
              <text x={layout.cx} y={layout.cy + 30} textAnchor="middle"
                fontSize={8} fill="rgb(var(--c-muted))" fontStyle="italic">
                {data.center.filename.length > 20 ? data.center.filename.slice(0, 20) + "…" : data.center.filename}
              </text>
            </g>

            {/* 테이블 노드들 */}
            {layout.tableNodes.map(t => {
              const color = getTableColor(t);
              const isHovered = hoveredNode === t.name;
              const opacity = !hoveredNode || isHovered ? 1 : 0.4;
              return (
                <g key={t.name}
                  style={{ cursor: "pointer", opacity, transition: "opacity 0.2s" }}
                  onMouseEnter={() => setHoveredNode(t.name)}
                  onMouseLeave={() => setHoveredNode(null)}
                  onClick={() => setSelectedTable(t)}
                >
                  <circle cx={t.x} cy={t.y} r={t.size}
                    fill={color}
                    fillOpacity={isHovered ? 0.95 : 0.85}
                    stroke={isHovered ? color : "rgb(var(--c-bg))"}
                    strokeWidth={isHovered ? 4 : 2} />
                  
                  {/* 에러 배지 */}
                  {t.errors.length > 0 && (
                    <g>
                      <circle cx={t.x + t.size * 0.7} cy={t.y - t.size * 0.7} r={9}
                        fill="rgb(var(--c-bg))" stroke="rgb(220 38 38)" strokeWidth={1.5} />
                      <text x={t.x + t.size * 0.7} y={t.y - t.size * 0.7 + 3} textAnchor="middle"
                        fontSize={9} fontWeight={700} fill="rgb(220 38 38)">
                        {t.errors.length}
                      </text>
                    </g>
                  )}
                  
                  {/* 테이블명 */}
                  <text x={t.x} y={t.y + 4} textAnchor="middle"
                    fontSize={Math.max(7, t.size * 0.28)} fontWeight={700}
                    fill="white" fontFamily="monospace"
                    style={{ pointerEvents: "none" }}>
                    {t.name.length > 10 ? t.name.slice(0, 9) + "…" : t.name}
                  </text>
                  
                  {/* 호버 시 상세 (외부) */}
                  {isHovered && t.logical_name && (
                    <g>
                      <rect x={t.x - 80} y={t.y + t.size + 4} width={160} height={28}
                        fill="rgb(var(--c-bg))" stroke={color} strokeWidth={1} rx={3} />
                      <text x={t.x} y={t.y + t.size + 16} textAnchor="middle"
                        fontSize={9} fill="rgb(var(--c-text))">
                        {t.logical_name.length > 22 ? t.logical_name.slice(0, 22) + "…" : t.logical_name}
                      </text>
                      {t.owner && (
                        <text x={t.x} y={t.y + t.size + 28} textAnchor="middle"
                          fontSize={8} fontFamily="monospace" fill="rgb(var(--c-muted))">
                          {t.owner}
                        </text>
                      )}
                    </g>
                  )}
                </g>
              );
            })}

            {/* 개발자 노드들 */}
            {layout.devNodes.map(d => {
              const isHovered = hoveredNode === `dev-${d.developer_id}`;
              const opacity = !hoveredNode || isHovered ? 1 : 0.4;
              return (
                <g key={`dev-${d.developer_id}`}
                  style={{ cursor: "pointer", opacity, transition: "opacity 0.2s" }}
                  onMouseEnter={() => setHoveredNode(`dev-${d.developer_id}`)}
                  onMouseLeave={() => setHoveredNode(null)}
                >
                  <rect x={d.x - 50} y={d.y - 20} width={100} height={40}
                    fill="rgb(var(--c-bg))"
                    stroke="rgb(217 119 6)" strokeWidth={2} rx={5} />
                  <text x={d.x} y={d.y - 4} textAnchor="middle"
                    fontSize={10} fontWeight={700} fill="rgb(217 119 6)" fontFamily="monospace">
                    {d.developer_id}
                  </text>
                  <text x={d.x} y={d.y + 10} textAnchor="middle"
                    fontSize={8} fill="rgb(var(--c-muted))">
                    {d.error_count > 0 ? `${d.error_count}건 에러` : "사용 담당"}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>

        {/* 하단 통계 */}
        <div className="px-4 py-2 border-t border-border bg-surface2/30 grid grid-cols-4 gap-3 text-[10px]">
          <div>
            <div className="text-muted uppercase">매핑됨</div>
            <div className="font-bold tabular-nums">{data.tables.filter(t => t.matched).length} / {data.tables.length}</div>
          </div>
          <div>
            <div className="text-muted uppercase">PII 테이블</div>
            <div className="font-bold tabular-nums" style={{ color: "rgb(124 58 237)" }}>
              {data.tables.filter(t => t.is_pii).length}
            </div>
          </div>
          <div>
            <div className="text-muted uppercase">에러 테이블</div>
            <div className="font-bold tabular-nums" style={{ color: "rgb(220 38 38)" }}>
              {data.tables.filter(t => t.errors.length > 0).length}
            </div>
          </div>
          <div>
            <div className="text-muted uppercase">자동 할당</div>
            <div className="font-bold tabular-nums" style={{ color: "rgb(217 119 6)" }}>
              {data.assignments.length}명
            </div>
          </div>
        </div>

        {/* 테이블 상세 팝업 */}
        {selectedTable && (
          <TableDetailPopup table={selectedTable}
            onClose={() => setSelectedTable(null)}
            onErrorClick={onErrorClick} />
        )}
      </div>
    </div>
  );
}

function Legend({ color, label }: { color: string; label: string }) {
  return (
    <div className="flex items-center gap-1">
      <span className="w-2.5 h-2.5 rounded-full" style={{ background: color }} />
      <span className="text-muted">{label}</span>
    </div>
  );
}

function TableDetailPopup({ table, onClose, onErrorClick }: {
  table: any; onClose: () => void; onErrorClick?: (id: number) => void;
}) {
  return (
    <div className="absolute inset-0 bg-black/30 flex items-center justify-center p-4" onClick={onClose}>
      <div className="card max-w-md w-full" onClick={e => e.stopPropagation()}>
        <div className="px-3 py-2 border-b border-border flex items-center justify-between">
          <div>
            <div className="font-bold mono text-sm">{table.name}</div>
            {table.logical_name && <div className="text-[10px] text-muted">{table.logical_name}</div>}
          </div>
          <button onClick={onClose} className="btn-ghost"><X size={12} /></button>
        </div>
        <div className="p-3 space-y-2 text-[11px]">
          <div className="grid grid-cols-2 gap-2">
            <div><span className="text-muted">작업:</span> <span className="mono font-semibold">{table.operation || "-"}</span></div>
            <div><span className="text-muted">횟수:</span> <span className="tabular-nums font-semibold">{table.count}</span></div>
            {table.owner && <div><span className="text-muted">담당:</span> <span className="mono">{table.owner}</span></div>}
            <div className="flex gap-1">
              {table.is_pii && <span className="text-[9px] font-bold px-1 rounded-sm" style={{ background: "rgb(220 38 38)", color: "white" }}>PII</span>}
              {table.is_encrypted && <span className="text-[9px] font-bold px-1 rounded-sm" style={{ background: "rgb(37 99 235)", color: "white" }}>암호화</span>}
            </div>
          </div>
          {table.subject_area && (
            <div className="text-[10px] text-muted">주제: {table.subject_area.split(">").slice(-1)[0]}</div>
          )}
          {table.errors.length > 0 && (
            <div className="pt-2 border-t border-border space-y-1.5">
              <div className="font-bold text-danger flex items-center gap-1">
                <AlertCircle size={11} /> 에러 {table.errors.length}건
              </div>
              {table.errors.map((e: any) => (
                <div key={e.id}
                  onClick={() => onErrorClick?.(e.id)}
                  className={`bg-surface2 rounded p-2 text-[10px] ${onErrorClick ? "cursor-pointer hover:bg-surface2/80" : ""}`}>
                  <div className="flex items-center gap-1.5">
                    {e.code && <span className="mono font-bold text-danger">{e.code}</span>}
                    {e.column && <span className="mono">.{e.column}</span>}
                    {onErrorClick && <span className="ml-auto text-[9px] text-muted">클릭→이동</span>}
                  </div>
                  <div className="mt-1 mono break-all">{e.message?.slice(0, 150)}{e.message?.length > 150 && "…"}</div>
                  {e.diagnosis && (
                    <div className="mt-1 text-warning">
                      <span className="font-bold">진단:</span> {e.diagnosis}
                    </div>
                  )}
                  {e.suggestion && (
                    <div className="text-info text-muted">
                      <span className="font-bold">권장:</span> {e.suggestion}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
