/**
 * FlowTreePopup - 거래 흐름 트리 팝업.
 *
 * v3.26.0_hotfix_004:
 *   - 큰 화면 활용
 *   - 한글 라벨
 *   - 통계 카드 + 트리
 */
import { useEffect, useState, useCallback, useMemo } from "react";
import {
  RefreshCw, Loader2, AlertCircle, ChevronRight, ChevronDown, Search,
  Database, Info, FileText,
} from "lucide-react";
import api from "../../api/client";
import { useNamespaceColors } from "./useNamespaceColors";
import PopupShell from "../../components/PopupShell";


export interface Props {
  fileId: number;
  onClose: () => void;
}


interface FlowNode {
  id: string;
  name: string;
  base_name: string;
  suffix: string;
  label: string;
  tier: number;
  color_hex: string;
  first_seq: number;
  call_count: number;
  message_count: number;
  children: FlowNode[];
}


interface FlowData {
  tree: FlowNode[];
  meta: {
    file_id: number;
    guid: string | null;
    total_messages: number;
    total_lifelines: number;
    total_laptime_ms: number;
    has_errors: boolean;
    empty?: boolean;
  };
}


interface GuidItem {
  guid: string;
  query_count: number;
  total_laptime_ms: number;
}


export default function FlowTreePopup({ fileId, onClose }: Props) {
  const [guids, setGuids] = useState<GuidItem[]>([]);
  const [selectedGuid, setSelectedGuid] = useState<string | null>(null);
  const [data, setData] = useState<FlowData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [guidFilter, setGuidFilter] = useState("");

  const { getTooltip } = useNamespaceColors();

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

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = selectedGuid ? `?guid=${encodeURIComponent(selectedGuid)}` : "";
      const r = await api.get(`/debug-logs/${fileId}/flow${params}`);
      setData(r.data);
    } catch (e: any) {
      setError(e?.response?.data?.detail || e?.message || "흐름 로드 실패");
    } finally {
      setLoading(false);
    }
  }, [fileId, selectedGuid]);

  useEffect(() => { load(); }, [load]);

  const filteredGuids = useMemo(() => {
    if (!guidFilter) return guids;
    const f = guidFilter.toLowerCase();
    return guids.filter(g => g.guid.toLowerCase().includes(f));
  }, [guids, guidFilter]);

  const headerActions = (
    <button onClick={load} disabled={loading} className="btn-ghost text-[10px]">
      <RefreshCw size={11} className={loading ? "animate-spin" : ""} /> 새로고침
    </button>
  );

  const subtitle = selectedGuid
    ? `거래 ID: ${selectedGuid.slice(0, 32)}${selectedGuid.length > 32 ? "..." : ""}`
    : "전체 거래 통합 흐름";

  return (
    <PopupShell
      title="거래 흐름 트리 — 시스템 호출 계층 구조"
      subtitle={subtitle}
      onClose={onClose}
      headerActions={headerActions}
    >
      <div className="flex h-full overflow-hidden">
        {/* 좌측: 거래 선택 */}
        <div className="w-72 shrink-0 border-r border-border flex flex-col bg-surface2/20">
          <div className="p-3 border-b border-border/40">
            <div className="flex items-center gap-1.5 mb-2">
              <FileText size={12} className="text-brand" />
              <span className="text-[11px] font-bold">거래(GUID) 선택</span>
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
            <button
              onClick={() => setSelectedGuid(null)}
              className={`text-[10px] px-2 py-1 rounded w-full text-left ${
                !selectedGuid ? "bg-brand/10 border border-brand/40 font-bold" : "hover:bg-surface2/60"
              }`}
            >
              📋 전체 거래 (통합)
            </button>
          </div>
          <div className="flex-1 overflow-y-auto p-2 space-y-1">
            {filteredGuids.map(g => (
              <button
                key={g.guid}
                onClick={() => setSelectedGuid(g.guid)}
                className={`w-full text-left text-[10px] p-2 rounded ${
                  selectedGuid === g.guid
                    ? "bg-brand/10 border border-brand/40"
                    : "hover:bg-surface2/60 border border-transparent"
                }`}
              >
                <div className="mono text-[10px] truncate font-semibold">{g.guid.slice(0, 28)}…</div>
                <div className="flex items-center justify-between mt-0.5 text-[9px] text-muted">
                  <span>호출 {g.query_count}회</span>
                  <span className="tabular-nums">{g.total_laptime_ms}ms</span>
                </div>
              </button>
            ))}
          </div>
        </div>

        {/* 중앙: 트리 */}
        <div className="flex-1 overflow-auto p-4">
          {loading ? (
            <div className="text-center py-8">
              <Loader2 size={20} className="inline animate-spin text-brand" />
              <span className="ml-2 text-xs text-muted">흐름 트리 생성 중...</span>
            </div>
          ) : error ? (
            <div className="text-center py-8 text-xs text-danger">
              <AlertCircle size={18} className="inline mr-1" /> {error}
            </div>
          ) : !data || data.meta.empty || data.tree.length === 0 ? (
            <div className="text-center py-8 text-xs text-muted">
              표시할 거래 흐름이 없습니다.
            </div>
          ) : (
            <div className="space-y-1">
              {data.tree.map(node => (
                <FlowNodeView key={node.id} node={node} level={0} getTooltip={getTooltip} />
              ))}
            </div>
          )}
        </div>

        {/* 우측: 통계 */}
        <div className="w-56 shrink-0 border-l border-border bg-surface2/20 p-3 space-y-2 overflow-y-auto">
          {data && !data.meta.empty && (
            <>
              <Stat label="참여 객체" value={`${data.meta.total_lifelines}개`} />
              <Stat label="호출 메시지" value={`${data.meta.total_messages}개`} />
              <Stat
                label="실측 응답시간"
                value={`${data.meta.total_laptime_ms.toLocaleString()}ms`}
                accent={data.meta.has_errors ? "rgb(220 38 38)" : "rgb(13 148 136)"}
              />
              <Stat
                label="에러 발생"
                value={data.meta.has_errors ? "있음" : "없음"}
                accent={data.meta.has_errors ? "rgb(220 38 38)" : "rgb(13 148 136)"}
              />

              <div className="bg-surface rounded p-2 border border-border/40 mt-3">
                <div className="text-[10px] text-muted mb-1 font-semibold">계층 색상 범례</div>
                <Legend color="#185FA5" label="client (외부 호출자)" />
                <Legend color="#7F77DD" label="Pbi (호출단위)" />
                <Legend color="#1D9E75" label="Cibi (작업단위)" />
                <Legend color="#378ADD" label="Ebi (쿼리단위)" />
                <Legend color="#D85A30" label="Jebi (외부 쿼리)" />
              </div>

              <div className="bg-surface rounded p-2 border border-border/40">
                <div className="text-[10px] text-muted mb-1 font-semibold">사용 안내</div>
                <div className="text-[10px] leading-relaxed">
                  각 노드 클릭하면 펼침/접힘<br />
                  뱃지 hover 시 클래스 정의 풍선도움말
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </PopupShell>
  );
}


function FlowNodeView({
  node, level, getTooltip,
}: {
  node: FlowNode;
  level: number;
  getTooltip: (suffix: string) => string;
}) {
  const [open, setOpen] = useState(true);
  const hasChildren = node.children && node.children.length > 0;
  const tooltip = getTooltip(node.suffix);

  return (
    <div>
      <div
        className="flex items-center gap-2 py-1.5 px-2 rounded hover:bg-surface2/40 cursor-pointer"
        style={{ paddingLeft: 8 + level * 24 }}
        onClick={() => setOpen(o => !o)}
      >
        {hasChildren ? (
          open ? <ChevronDown size={12} className="text-muted" /> : <ChevronRight size={12} className="text-muted" />
        ) : (
          <span style={{ width: 12, display: "inline-block" }} />
        )}
        <span
          className="text-[10px] font-bold px-2 py-0.5 rounded inline-flex items-center gap-1"
          style={{ background: node.color_hex, color: "white", cursor: "help" }}
          title={tooltip}
        >
          {node.suffix || "?"}
          {tooltip && <Info size={9} style={{ opacity: 0.7 }} />}
        </span>
        <span className="text-[11px] font-semibold mono">{node.name}</span>
        <span
          className="text-[10px] text-muted"
          title={tooltip}
          style={{ cursor: "help" }}
        >
          — {node.label}
        </span>
        <span className="ml-auto text-[10px] text-muted tabular-nums">
          호출 {node.message_count}회
        </span>
      </div>
      {hasChildren && open && (
        <div>
          {node.children.map(c => (
            <FlowNodeView key={c.id} node={c} level={level + 1} getTooltip={getTooltip} />
          ))}
        </div>
      )}
    </div>
  );
}


function Stat({ label, value, accent }: { label: string; value: string; accent?: string }) {
  return (
    <div className="bg-surface rounded p-2 border border-border/40">
      <div className="text-[10px] text-muted">{label}</div>
      <div className="text-[15px] font-bold tabular-nums" style={{ color: accent }}>
        {value}
      </div>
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
