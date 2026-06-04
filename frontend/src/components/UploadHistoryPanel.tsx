/**
 * 최근 업로드 파일 목록 + 원본 다운로드 - 공통 컴포넌트.
 *
 * v3.26.0_hotfix_027 (2026-05-14) 본부장님 본질:
 *   "다운 받아서 그에 맞게 다시 업로드 할 것 같아."
 *   업로드 화면마다 최근 업로드한 원본 파일을 보여주고,
 *   클릭하면 그 원본을 그대로 내려받아 수정 후 재업로드한다.
 *
 * 데이터 모델 엑셀 업로드 / 디버그 사전 업로드 두 화면이
 * 동일하게 사용 (본부장님 인계 - 자산 재사용).
 *
 * backend: hotfix_026 의 upload-history API.
 *   data_model  → /data-models/upload-history
 *   debug_dict  → /debug-dict/upload-history
 */
import { useState, useEffect, useCallback } from "react";
import { History, Download, RefreshCw, FileClock } from "lucide-react";
import api from "../api/client";

export type UploadKind = "data_model" | "data_model_legacy" | "debug_dict";

interface UploadHistoryItem {
  id: number;
  kind: string;
  category?: string | null;
  original_filename: string;
  file_size?: number | null;
  uploaded_by?: string | null;
  uploaded_at?: string | null;
  row_count?: number | null;
  status: string;
  note?: string | null;
}

interface Props {
  /** data_model / data_model_legacy → /data-models/, debug_dict → /debug-dict/ */
  kind: UploadKind;
  /** 업로드 직후 이 값을 바꾸면 목록을 자동 새로고침 */
  refreshKey?: number | string;
  /** 표시 건수 (기본 10) */
  limit?: number;
}

function apiBase(kind: UploadKind): string {
  return kind === "debug_dict" ? "/debug-dict" : "/data-models";
}

function fmtSize(bytes?: number | null): string {
  if (bytes == null) return "-";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function fmtTime(iso?: string | null): string {
  if (!iso) return "-";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleString("ko-KR", {
    month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit",
  });
}

/**
 * v3.26.0_hotfix_028 - 에러 메시지를 항상 "문자열" 로 변환.
 *
 * FastAPI 의 422 응답은 detail 이 문자열이 아니라
 * 객체 배열([{type, loc, msg, input, url}, ...]) 이다.
 * 이걸 그대로 state 에 넣어 렌더하면
 * "Objects are not valid as a React child" 로 폭발한다.
 * 어떤 형태가 와도 안전하게 문자열로 만든다.
 */
function toErrorMessage(e: any): string {
  const detail = e?.response?.data?.detail;
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail)) {
    // 422 검증 에러 배열 → msg 들을 모아 한 줄로
    return detail
      .map((d) => (d && typeof d === "object" ? (d.msg || JSON.stringify(d)) : String(d)))
      .join(" / ");
  }
  if (detail && typeof detail === "object") {
    return detail.msg || JSON.stringify(detail);
  }
  return e?.message || "알 수 없는 오류";
}

export default function UploadHistoryPanel({ kind, refreshKey, limit = 10 }: Props) {
  const [items, setItems] = useState<UploadHistoryItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [downloading, setDownloading] = useState<number | null>(null);
  const [error, setError] = useState("");

  const base = apiBase(kind);
  // data_model / data_model_legacy 는 같은 API, kind 파라미터로 구분
  const queryKind = kind;

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const { data } = await api.get(
        `${base}/upload-history?kind=${queryKind}&limit=${limit}&_=${Date.now()}`
      );
      setItems(Array.isArray(data?.items) ? data.items : []);
    } catch (e: any) {
      setError(toErrorMessage(e));
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, [base, queryKind, limit]);

  useEffect(() => { load(); }, [load, refreshKey]);

  async function download(item: UploadHistoryItem) {
    setDownloading(item.id);
    try {
      const res = await api.get(
        `${base}/upload-history/${item.id}/download`,
        { responseType: "blob" }
      );
      const url = URL.createObjectURL(res.data);
      const a = document.createElement("a");
      a.href = url;
      a.download = item.original_filename || `upload_${item.id}`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (e: any) {
      // blob 응답이라 detail 추출이 안 되는 경우가 있어 상태코드로 안내
      const status = e?.response?.status;
      if (status === 410) {
        alert("이 파일은 원본이 보관되어 있지 않습니다 (기능 적용 이전 업로드분).");
      } else {
        alert("다운로드 실패: " + (e?.message || "알 수 없는 오류"));
      }
    } finally {
      setDownloading(null);
    }
  }

  return (
    <div className="card overflow-hidden">
      <div className="px-3 py-2 border-b border-border bg-surface2/30 flex items-center gap-2">
        <History size={12} className="text-brand" />
        <span className="text-[11px] font-semibold">최근 업로드 파일</span>
        <span className="text-[9px] text-muted">받아서 수정 후 다시 업로드할 수 있습니다</span>
        <button onClick={load} className="btn-ghost px-1 ml-auto" title="새로고침">
          <RefreshCw size={11} className={loading ? "animate-spin" : ""} />
        </button>
      </div>

      {error && (
        <div className="px-3 py-2 text-[10px] text-danger">{error}</div>
      )}

      {!error && items.length === 0 && !loading && (
        <div className="text-center py-6 text-muted text-[10px]">
          <FileClock size={20} className="mx-auto mb-1.5 opacity-40" />
          아직 업로드된 파일이 없습니다.
        </div>
      )}

      {items.length > 0 && (
        <table className="w-full text-[10px]">
          <thead className="bg-surface2/40">
            <tr className="border-b border-border/60 text-muted">
              <th className="text-left py-1.5 px-2 font-semibold">파일명</th>
              <th className="text-left py-1.5 px-2 font-semibold w-20">업로드</th>
              <th className="text-right py-1.5 px-2 font-semibold w-16">크기</th>
              <th className="text-right py-1.5 px-2 font-semibold w-14">건수</th>
              <th className="w-12"></th>
            </tr>
          </thead>
          <tbody>
            {items.map((it) => (
              <tr key={it.id} className="border-b border-border/30 hover:bg-surface2/30">
                <td className="py-1 px-2">
                  <div className="font-medium truncate max-w-[180px]" title={it.original_filename}>
                    {it.original_filename}
                  </div>
                  <div className="text-[9px] text-muted">
                    {it.category ? `${it.category} · ` : ""}
                    {it.uploaded_by || "-"}
                    {it.status === "failed" && (
                      <span className="text-danger ml-1">· 실패</span>
                    )}
                  </div>
                </td>
                <td className="py-1 px-2 text-muted">{fmtTime(it.uploaded_at)}</td>
                <td className="py-1 px-2 text-right text-muted tabular-nums">{fmtSize(it.file_size)}</td>
                <td className="py-1 px-2 text-right text-muted tabular-nums">
                  {it.row_count != null ? it.row_count.toLocaleString() : "-"}
                </td>
                <td className="py-1 px-2 text-right">
                  <button
                    onClick={() => download(it)}
                    disabled={downloading === it.id}
                    className="btn-ghost px-1.5 py-0.5 flex items-center gap-1 ml-auto text-brand disabled:opacity-40"
                    title="원본 파일 다운로드"
                  >
                    {downloading === it.id
                      ? <RefreshCw size={10} className="animate-spin" />
                      : <Download size={10} />}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
