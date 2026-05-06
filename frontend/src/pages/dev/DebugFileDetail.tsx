/**
 * 디버그 로그 파일 상세
 * - 헤더 (파일 정보 + 통계)
 * - 탭: 에러 / 테이블 / 자동 할당
 */
import { useEffect, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { ArrowLeft, AlertCircle, Database, UserCheck, Trash2, FileText, Code } from "lucide-react";
import api from "../../api/client";

type Tab = "errors" | "tables" | "assignments";

export default function DebugFileDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [file, setFile] = useState<any>(null);
  const [tab, setTab] = useState<Tab>("errors");
  const [errors, setErrors] = useState<any[]>([]);
  const [tables, setTables] = useState<any[]>([]);
  const [assignments, setAssignments] = useState<any[]>([]);

  async function load() {
    try {
      const [f, e, t, a] = await Promise.all([
        api.get(`/debug-logs/${id}`),
        api.get(`/debug-logs/${id}/errors`),
        api.get(`/debug-logs/${id}/tables`),
        api.get(`/debug-logs/${id}/assignments`),
      ]);
      setFile(f.data);
      setErrors(e.data || []);
      setTables(t.data || []);
      setAssignments(a.data || []);
    } catch {}
  }
  useEffect(() => { load(); }, [id]);

  async function deleteFile() {
    if (!confirm("이 디버그 로그 파일과 모든 분석 결과를 삭제할까요?")) return;
    await api.delete(`/debug-logs/${id}`);
    navigate("/dev/debug/files");
  }

  if (!file) return <div className="text-center py-8 text-muted text-xs">로딩 중...</div>;

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <button onClick={() => navigate(-1)} className="btn-ghost">
          <ArrowLeft size={11} /> 뒤로
        </button>
        <h1 className="font-display font-bold text-base flex-1 truncate">{file.filename}</h1>
        <button onClick={deleteFile} className="btn-ghost text-danger">
          <Trash2 size={11} /> 삭제
        </button>
      </div>

      {/* 파일 메타 + 통계 */}
      <div className="card p-3 grid grid-cols-2 lg:grid-cols-4 gap-3 text-[11px]">
        <Stat label="거래 일자" value={file.trade_date || "-"} mono />
        <Stat label="주 서비스" value={file.primary_service || "-"} mono />
        <Stat label="파싱율" value={`${file.parse_rate || 0}%`} sub={`${file.parsed_lines}/${file.total_lines}`} />
        <Stat label="업로드자" value={file.uploaded_by} sub={file.uploaded_at?.slice(0,16).replace("T", " ")} />
        <Stat label="고유 거래" value={file.unique_guids} accent="rgb(124 58 237)" />
        <Stat label="고유 서비스" value={file.unique_services} accent="rgb(13 148 136)" />
        <Stat label="영향 테이블" value={file.unique_tables} accent="rgb(217 119 6)" />
        <Stat label="에러" value={file.error_count} accent="rgb(220 38 38)" />
      </div>

      {/* 탭 */}
      <div className="card overflow-hidden">
        <div className="flex border-b border-border">
          <TabBtn active={tab === "errors"} onClick={() => setTab("errors")}
            icon={AlertCircle} label={`에러 (${errors.length})`} />
          <TabBtn active={tab === "tables"} onClick={() => setTab("tables")}
            icon={Database} label={`영향 테이블 (${tables.length})`} />
          <TabBtn active={tab === "assignments"} onClick={() => setTab("assignments")}
            icon={UserCheck} label={`자동 할당 (${assignments.length})`} />
        </div>

        <div className="p-3">
          {tab === "errors" && <ErrorsList items={errors} />}
          {tab === "tables" && <TablesList items={tables} />}
          {tab === "assignments" && <AssignmentsList items={assignments} reload={load} />}
        </div>
      </div>
    </div>
  );
}

function Stat({ label, value, sub, accent, mono }: any) {
  return (
    <div className="relative overflow-hidden" style={{ paddingLeft: accent ? 8 : 0 }}>
      {accent && <div className="absolute left-0 top-0 bottom-0" style={{ width: 3, background: accent }} aria-hidden />}
      <div className="text-[10px] uppercase tracking-wider text-muted">{label}</div>
      <div className={`font-bold ${mono ? "mono" : ""}`} style={{ color: accent || undefined }}>
        {value}
      </div>
      {sub && <div className="text-[10px] text-muted">{sub}</div>}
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
      <Icon size={12} /> {label}
    </button>
  );
}

function SeverityBadge({ severity }: { severity: string }) {
  const map: any = {
    CRITICAL: { color: "rgb(220 38 38)", label: "치명" },
    ERROR:    { color: "rgb(217 119 6)", label: "에러" },
    WARN:     { color: "rgb(202 138 4)", label: "주의" },
    INFO:     { color: "rgb(100 116 139)", label: "정보" },
  };
  const m = map[severity] || map.INFO;
  return <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-sm"
    style={{ background: m.color, color: "white" }}>{m.label}</span>;
}

function ErrorsList({ items }: { items: any[] }) {
  if (items.length === 0) return <Empty msg="추출된 에러가 없습니다. (정상 거래)" />;
  return (
    <div className="space-y-2">
      {items.map(e => (
        <div key={e.id} className="border border-border rounded p-2.5 text-[11px]">
          <div className="flex items-start gap-2 mb-1.5">
            <SeverityBadge severity={e.severity} />
            {e.error_code && <span className="mono font-bold text-danger text-[10px]">{e.error_code}</span>}
            <span className="text-[9px] uppercase text-muted">{e.category}</span>
            <span className="text-[10px] text-muted ml-auto">line {e.line_no} • {e.timestamp}</span>
          </div>
          
          {e.related_table && (
            <div className="text-[10px] text-muted mb-1">
              영향: <span className="mono font-semibold text-text">{e.related_table}{e.related_column && `.${e.related_column}`}</span>
              {e.service_id && <span className="ml-2">서비스: <span className="mono text-text">{e.service_id}</span></span>}
            </div>
          )}

          <pre className="bg-surface2 p-2 rounded text-[10px] mono whitespace-pre-wrap break-all max-h-32 overflow-auto">
{e.error_message}
          </pre>

          {e.java_file && (
            <div className="text-[10px] mt-1 flex items-center gap-1">
              <Code size={10} className="text-muted" />
              <span className="mono">{e.java_file}</span>
              {e.java_method && <span className="mono text-muted">.{e.java_method}</span>}
              {e.java_line && <span className="mono text-muted">:{e.java_line}</span>}
            </div>
          )}

          {/* 룰베이스 진단 */}
          {(e.rule_diagnosis || e.rule_suggestion) && (
            <div className="mt-2 pt-2 border-t border-border/40 text-[10px] space-y-1">
              {e.rule_diagnosis && (
                <div><span className="font-bold text-warning">진단:</span> <span>{e.rule_diagnosis}</span></div>
              )}
              {e.rule_suggestion && (
                <div><span className="font-bold text-info">권장:</span> <span className="text-muted">{e.rule_suggestion}</span></div>
              )}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

function TablesList({ items }: { items: any[] }) {
  if (items.length === 0) return <Empty msg="추출된 테이블이 없습니다." />;
  return (
    <table className="w-full text-[11px]">
      <thead className="text-[10px] uppercase tracking-wider text-muted">
        <tr className="border-b border-border">
          <th className="text-left py-1.5">테이블 물리명</th>
          <th className="text-left py-1.5 w-16">작업</th>
          <th className="text-right py-1.5 w-14">횟수</th>
          <th className="text-left py-1.5">메타 (논리명)</th>
          <th className="text-left py-1.5 w-24">담당자</th>
          <th className="text-center py-1.5 w-16">보안</th>
        </tr>
      </thead>
      <tbody>
        {items.map(t => (
          <tr key={t.id} className="border-b border-border/40 hover:bg-surface2/60">
            <td className="py-1.5 mono font-semibold">{t.table_name}</td>
            <td className="py-1.5 text-[10px]">
              <span className="badge text-[9px]" style={{
                background: t.operation === "INSERT" ? "rgb(13 148 136 / 0.10)" :
                            t.operation === "UPDATE" ? "rgb(217 119 6 / 0.10)" :
                            t.operation === "DELETE" ? "rgb(220 38 38 / 0.10)" :
                            "rgb(var(--c-surface2))",
                color: t.operation === "INSERT" ? "rgb(13 148 136)" :
                       t.operation === "UPDATE" ? "rgb(217 119 6)" :
                       t.operation === "DELETE" ? "rgb(220 38 38)" :
                       "rgb(var(--c-muted))",
              }}>{t.operation || "-"}</span>
            </td>
            <td className="py-1.5 text-right tabular-nums">{t.occurrence_count}</td>
            <td className="py-1.5 truncate text-[10px]">
              {t.meta_matched ? (
                <div>
                  <div>{t.meta_logical_name}</div>
                  <div className="text-muted text-[9px] truncate" title={t.meta_subject_area}>
                    {(t.meta_subject_area || "").split(">").slice(-1)[0]}
                  </div>
                </div>
              ) : <span className="text-muted">메타 없음</span>}
            </td>
            <td className="py-1.5 mono text-[10px]">{t.meta_owner_id || "-"}</td>
            <td className="py-1.5 text-center">
              {t.meta_is_pii && <span className="text-[9px] font-bold px-1 rounded-sm mr-0.5"
                style={{ background: "rgb(220 38 38)", color: "white" }}>P</span>}
              {t.meta_is_encrypted && <span className="text-[9px] font-bold px-1 rounded-sm"
                style={{ background: "rgb(37 99 235)", color: "white" }}>암</span>}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function AssignmentsList({ items, reload }: { items: any[]; reload: () => void }) {
  if (items.length === 0) return <Empty msg="자동 할당된 항목이 없습니다." />;

  async function update(id: number, status: string) {
    const fd = new FormData();
    fd.append("status", status);
    await api.patch(`/debug-logs/assignments/${id}`, fd);
    reload();
  }

  return (
    <div className="space-y-2">
      {items.map(a => (
        <div key={a.id} className="border border-border rounded p-2.5 text-[11px]">
          <div className="flex items-start gap-2 mb-1.5">
            <UserCheck size={14} className="text-brand mt-0.5" />
            <div className="flex-1">
              <div className="font-semibold mono">{a.developer_id}</div>
              <div className="text-[10px] text-muted">
                할당 사유: {a.reason === "OWNER_OF_ERROR_TABLE" ? "에러 테이블 담당자" : "사용 테이블 담당자"} 
                {a.error_count > 0 && <span className="ml-2 text-danger font-bold">{a.error_count}건 에러</span>}
              </div>
            </div>
            <StatusBadge status={a.status} />
          </div>

          {a.subject_area && (
            <div className="text-[10px] text-muted mb-1">
              주제영역: <span className="text-text">{a.subject_area.split(">").slice(-1)[0]}</span>
              {a.service_id && <span className="ml-2">거래: <span className="mono text-text">{a.service_id}</span></span>}
              {a.trade_date && <span className="ml-2 mono">{a.trade_date}</span>}
            </div>
          )}
          
          {a.affected_tables && (
            <div className="text-[10px] mono text-muted truncate" title={a.affected_tables}>
              영향 테이블: {a.affected_tables}
            </div>
          )}

          {a.note && (
            <div className="text-[10px] mt-1 px-2 py-1 bg-surface2 rounded">
              메모: {a.note}
            </div>
          )}

          <div className="flex gap-1 mt-2">
            {a.status !== "IN_PROGRESS" && (
              <button onClick={() => update(a.id, "IN_PROGRESS")} className="btn-ghost text-[10px]">
                처리중
              </button>
            )}
            {a.status !== "RESOLVED" && (
              <button onClick={() => update(a.id, "RESOLVED")} className="btn-ghost text-[10px] text-success">
                해결
              </button>
            )}
            {a.status !== "DEFERRED" && (
              <button onClick={() => update(a.id, "DEFERRED")} className="btn-ghost text-[10px] text-muted">
                보류
              </button>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}

function StatusBadge({ status }: { status: string }) {
  const map: any = {
    ASSIGNED:    { color: "rgb(217 119 6)", label: "할당" },
    IN_PROGRESS: { color: "rgb(37 99 235)", label: "처리중" },
    RESOLVED:    { color: "rgb(13 148 136)", label: "해결" },
    DEFERRED:    { color: "rgb(100 116 139)", label: "보류" },
  };
  const m = map[status] || map.ASSIGNED;
  return <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-sm"
    style={{ background: m.color, color: "white" }}>{m.label}</span>;
}

function Empty({ msg }: { msg: string }) {
  return <div className="text-center py-6 text-muted text-xs">{msg}</div>;
}
