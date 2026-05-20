/**
 * FlowTreePanel - 거래 흐름을 트리 구조로.
 *
 * v3.26.0 본부장님 통찰:
 *   "PowerPoint 박스/화살표 수동 작성 -> 자동 트리"
 *
 * 본질:
 *   tier 별 계층 (Pbi -> Cibi -> Ebi/Jebi)
 *   각 노드의 호출 횟수 + 응답시간
 */
import { useEffect, useState, useCallback } from "react";
import { RefreshCw, Loader2, AlertCircle, ChevronRight, ChevronDown, Database, Info } from "lucide-react";
import api from "../../api/client";
import { useNamespaceColors } from "./useNamespaceColors";


export interface Props {
  fileId: number;
}


interface FlowNode {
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


export default function FlowTreePanel({ fileId }: Props) {
  const [guids, setGuids] = useState<GuidItem[]>([]);
  const [selectedGuid, setSelectedGuid] = useState<string | null>(null);
  const [data, setData] = useState<FlowData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
        setError(e?.response?.data?.detail || e?.message || "GUID 목록 로드 실패");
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

  return (
    <div className="flex flex-col h-full">
      <div className="flex items-center gap-2 pb-2 border-b border-border/40 flex-wrap">
        <Database size={13} className="text-brand" />
        <span className="text-[12px] font-bold">거래 흐름 트리</span>

        <select
          value={selectedGuid || ""}
          onChange={e => setSelectedGuid(e.target.value || null)}
          className="text-[10px] px-2 py-0.5 rounded border border-border bg-surface min-w-[200px] ml-2"
        >
          <option value="">전체 (모든 거래)</option>
          {guids.map(g => (
            <option key={g.guid} value={g.guid}>
              {g.guid.slice(0, 18)}... · {g.query_count}건 · {g.total_laptime_ms}ms
            </option>
          ))}
        </select>

        <button onClick={load} disabled={loading} className="btn-ghost text-[10px] ml-auto">
          <RefreshCw size={10} className={loading ? "animate-spin" : ""} /> 새로고침
        </button>
      </div>

      <div className="flex-1 overflow-auto mt-2 p-2">
        {loading ? (
          <div className="text-center py-6">
            <Loader2 size={18} className="inline animate-spin text-brand" />
            <span className="ml-2 text-xs text-muted">로딩 중...</span>
          </div>
        ) : error ? (
          <div className="text-center py-6 text-xs text-danger">
            <AlertCircle size={16} className="inline mr-1" /> {error}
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
    </div>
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
        className="flex items-center gap-2 py-1 px-2 rounded hover:bg-surface2/40 cursor-pointer"
        style={{ paddingLeft: 8 + level * 18 }}
        onClick={() => setOpen(o => !o)}
      >
        {hasChildren ? (
          open ? <ChevronDown size={11} className="text-muted" /> : <ChevronRight size={11} className="text-muted" />
        ) : (
          <span style={{ width: 11, display: "inline-block" }} />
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
        <span className="text-[10px] text-muted" title={tooltip} style={{ cursor: "help" }}>— {node.label}</span>
        <span className="ml-auto text-[10px] text-muted flex items-center gap-2">
          <span>호출 {node.message_count}회</span>
        </span>
      </div>
      {hasChildren && open && (
        <div className="ml-2">
          {node.children.map(c => (
            <FlowNodeView key={c.id} node={c} level={level + 1} getTooltip={getTooltip} />
          ))}
        </div>
      )}
    </div>
  );
}
