/**
 * 데이터 모델 엑셀 업로드.
 * v3.22.2 - 두 종류 엑셀 지원
 *  - "새 엑셀": 컬럼 단위 메타 (테이블_및_컬럼_용어포함_.xlsx) → /data-models/import
 *  - "이전 엑셀": 테이블 단위 + 담당자 (데이터모델조회_xxx.xlsx) → /data-models/import-legacy
 * v3.22.3 - 현재 DB 상태 표시 + 명시적 일괄 삭제 버튼
 */
import { useState, useEffect } from "react";
import { Upload, FileSpreadsheet, CheckCircle2, AlertTriangle, Database, Trash2 } from "lucide-react";
import api from "../../api/client";
import { useFileDrop } from "../../hooks/useFileDrop";
import UploadHistoryPanel from "../../components/UploadHistoryPanel";  // v3.26.0_hotfix_027

type Mode = "new" | "legacy";

export default function DataModelImport() {
  const [mode, setMode] = useState<Mode>("new");
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [result, setResult] = useState<any>(null);
  const [error, setError] = useState<string>("");
  const [elapsed, setElapsed] = useState(0);  // 업로드 진행 초
  // v3.22.3 - 현재 DB 상태
  const [stats, setStats] = useState<any>(null);
  const [deleting, setDeleting] = useState(false);

  const { isDragging, dropProps } = useFileDrop({
    accept: [".xlsx", ".xlsm", ".xls"],
    onFile: (f) => { setFile(f); setResult(null); setError(""); },
  });

  // v3.22.3 - 현재 DB 상태 조회
  async function loadStats() {
    try {
      const { data } = await api.get("/data-models/stats");
      setStats(data);
    } catch {
      setStats(null);
    }
  }

  useEffect(() => { loadStats(); }, []);
  // 업로드/삭제 완료 후 갱신
  useEffect(() => { if (result) loadStats(); }, [result]);

  async function deleteAll() {
    if (!confirm("정말 데이터 모델 메타를 전체 삭제하시겠습니까?\n\n다시 엑셀을 업로드하면 자동으로 갱신되므로, 일반적인 엑셀 갱신엔 삭제 불필요합니다.")) {
      return;
    }
    setDeleting(true);
    setError("");
    try {
      await api.delete("/data-models", {
        params: { confirm: "YES_DELETE_ALL" },
      });
      setResult({ deleted_all: true });
      await loadStats();
    } catch (e: any) {
      setError(e.response?.data?.detail || e.message || "삭제 실패");
    } finally {
      setDeleting(false);
    }
  }

  async function upload() {
    if (!file) return;
    setUploading(true);
    setResult(null);
    setError("");
    setElapsed(0);

    // 진행 시간 타이머 (timeout 안 나는지 본부장님이 보실 수 있게)
    const startTime = Date.now();
    const timer = setInterval(() => {
      setElapsed(Math.floor((Date.now() - startTime) / 1000));
    }, 1000);

    try {
      const fd = new FormData();
      fd.append("file", file);
      // v3.22.2 - 모드별 엔드포인트
      const endpoint = mode === "new" ? "/data-models/import" : "/data-models/import-legacy";
      // v3.22.2 - timeout 5분 명시 (큰 엑셀 14만 row 처리에 16초+, 안전 여유)
      const { data } = await api.post(endpoint, fd, {
        headers: { "Content-Type": "multipart/form-data" },
        timeout: 5 * 60 * 1000,
      });
      setResult(data);
    } catch (e: any) {
      // axios timeout인지 명확히 구분
      if (e.code === "ECONNABORTED" || e.message?.includes("timeout")) {
        setError(`타임아웃 - 처리에 ${elapsed}초 이상 소요. 서버는 정상 처리 중일 수 있습니다. 잠시 후 목록을 새로고침해보세요.`);
      } else {
        setError(e.response?.data?.detail || e.message || "업로드 실패");
      }
    } finally {
      clearInterval(timer);
      setUploading(false);
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex items-baseline gap-2">
        <h1 className="font-display font-bold text-base">데이터 모델 엑셀 업로드</h1>
        <span className="text-xs text-muted">/ 회사 테이블 카탈로그 일괄 등록</span>
      </div>

      {/* v3.22.3 - 현재 DB 상태 + 일괄 삭제 */}
      <div className="card p-3">
        <div className="flex items-center gap-2 mb-2">
          <Database size={12} className="text-brand" />
          <span className="text-[11px] font-semibold">현재 DB 상태</span>
          <button
            onClick={loadStats}
            className="text-[9px] text-muted hover:text-text underline ml-1"
            title="새로고침"
          >
            새로고침
          </button>
          <div className="ml-auto">
            <button
              onClick={deleteAll}
              disabled={deleting || !stats || (stats.total_columns ?? 0) === 0}
              className="text-[10px] flex items-center gap-1 px-2 py-1 rounded border border-danger/30 text-danger hover:bg-danger/5 disabled:opacity-30 disabled:cursor-not-allowed"
              title="전체 삭제 (다시 업로드하면 자동 교체되므로 보통 불필요)"
            >
              <Trash2 size={10} />
              {deleting ? "삭제 중..." : "전체 삭제"}
            </button>
          </div>
        </div>
        {stats ? (
          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="bg-surface2/50 rounded p-1.5">
              <div className="text-[9px] text-muted uppercase">테이블</div>
              <div className="text-sm font-bold tabular-nums">{(stats.total_tables ?? 0).toLocaleString()}</div>
            </div>
            <div className="bg-surface2/50 rounded p-1.5">
              <div className="text-[9px] text-muted uppercase">컬럼 row</div>
              <div className="text-sm font-bold tabular-nums">{(stats.total_columns ?? 0).toLocaleString()}</div>
            </div>
            <div className="bg-surface2/50 rounded p-1.5">
              <div className="text-[9px] text-muted uppercase">PII</div>
              <div className="text-sm font-bold tabular-nums">{(stats.security?.pii ?? 0).toLocaleString()}</div>
            </div>
          </div>
        ) : (
          <div className="text-[10px] text-muted py-2 text-center">DB 상태 로드 중...</div>
        )}
        <div className="text-[9px] text-muted mt-2 leading-snug">
          💡 다시 업로드 시 자동으로 전체 교체되므로 <span className="text-text">수동 삭제 불필요</span>합니다.
          이전 엑셀(담당자) 정보가 함께 있을 경우 새 엑셀 업로드 시 사라지므로 이전 엑셀도 다시 올려주세요.
        </div>
      </div>

      {/* v3.22.2 - 모드 선택 */}
      <div className="card p-3">
        <div className="text-[11px] font-semibold mb-2">업로드 종류 선택</div>
        <div className="grid grid-cols-2 gap-2">
          <button
            onClick={() => { setMode("new"); setResult(null); setError(""); }}
            className={`p-2.5 rounded text-left transition-all ${
              mode === "new"
                ? "border-2 border-brand bg-brand/5"
                : "border border-border hover:border-brand/50"
            }`}
          >
            <div className="text-[11px] font-semibold mb-0.5">새 엑셀 (컬럼 메타)</div>
            <div className="text-[9px] text-muted leading-tight">
              테이블_및_컬럼_용어포함_.xlsx<br/>
              컬럼 단위 + 용어 사전, 전체 교체(TRUNCATE)
            </div>
          </button>
          <button
            onClick={() => { setMode("legacy"); setResult(null); setError(""); }}
            className={`p-2.5 rounded text-left transition-all ${
              mode === "legacy"
                ? "border-2 border-brand bg-brand/5"
                : "border border-border hover:border-brand/50"
            }`}
          >
            <div className="text-[11px] font-semibold mb-0.5">이전 엑셀 (담당자 보강)</div>
            <div className="text-[9px] text-muted leading-tight">
              데이터모델조회_xxx.xlsx<br/>
              테이블 단위 담당자/암호화/시스템ID, 동기화(UPDATE)
            </div>
          </button>
        </div>
      </div>

      {/* 가이드 */}
      <div className="card p-3 text-[11px] space-y-1.5">
        <div className="font-semibold flex items-center gap-1.5">
          <FileSpreadsheet size={12} className="text-brand" />
          {mode === "new" ? "새 엑셀 형식" : "이전 엑셀 형식"}
        </div>
        <div className="text-muted leading-relaxed">
          {mode === "new" ? (
            <>
              • 시트 [계정계 테이블] 등 - 헤더에 <span className="text-text">테이블물리명 + 컬럼물리명</span> 필수<br />
              • 시트 [용어] - 헤더에 <span className="text-text">표준단어물리명 + 표준단어논리명</span><br />
              • 동작: <span className="text-text">전체 데이터 삭제 후 재등록 (TRUNCATE + INSERT)</span><br />
              • 권장 순서: <span className="text-text">새 엑셀 먼저 → 이전 엑셀</span>
            </>
          ) : (
            <>
              • 헤더에 <span className="text-text">담당자 + 테이블물리명</span> 필수<br />
              • <span className="text-text">컬럼물리명 컬럼은 없어야 함</span> (있으면 새 엑셀 모드 사용)<br />
              • 동작: 같은 테이블의 모든 컬럼 row에 담당자/시스템ID 등 <span className="text-text">UPDATE</span><br />
              • 새 엑셀에 없는 테이블은 임시 row 1개 INSERT (컬럼 NULL)
            </>
          )}
        </div>
      </div>

      {/* 업로드 */}
      <div className="card p-4 space-y-3">
        {/* 드래그앤드롭 영역 */}
        <div
          {...dropProps}
          className="border-2 border-dashed rounded-lg p-6 text-center transition-all"
          style={{
            borderColor: isDragging ? "rgb(13 148 136)" : "rgb(var(--c-border))",
            background: isDragging ? "rgb(13 148 136 / 0.06)" : "transparent",
          }}>
          <Upload size={32} className="mx-auto mb-2 transition-colors"
            style={{ color: isDragging ? "rgb(13 148 136)" : "rgb(var(--c-muted))" }} />
          <div className="text-[11px] mb-2" style={{ color: isDragging ? "rgb(13 148 136)" : "rgb(var(--c-muted))" }}>
            {isDragging ? "여기에 놓으세요" : "엑셀 파일을 끌어다 놓거나 아래에서 선택"}
          </div>
          <input
            type="file"
            accept=".xlsx,.xlsm,.xls"
            onChange={e => { setFile(e.target.files?.[0] || null); setResult(null); setError(""); }}
            className="block mx-auto text-[11px]"
          />
          {file && (
            <div className="mt-2 text-[11px] text-text">
              <span className="font-semibold">{file.name}</span>
              <span className="text-muted ml-2">({(file.size / 1024).toFixed(0)} KB)</span>
            </div>
          )}
        </div>

        <button
          onClick={upload}
          disabled={!file || uploading}
          className="btn-primary w-full"
        >
          {uploading ? `업로드 중... ${elapsed}초 (대용량 엑셀은 1~30초 소요)` : "업로드 + DB 저장"}
        </button>
        {uploading && elapsed > 30 && (
          <div className="text-[10px] text-muted text-center">
            서버에서 처리 중입니다. 잠시만 기다려주세요...
          </div>
        )}
      </div>

      {/* v3.26.0_hotfix_027 - 최근 업로드 파일 목록 (받아서 수정 후 재업로드) */}
      <UploadHistoryPanel
        kind={mode === "new" ? "data_model" : "data_model_legacy"}
        refreshKey={result ? JSON.stringify(result) : "init"}
      />

      {/* 결과 */}
      {result && (
        <div className="card p-4 space-y-3">
          <div className="flex items-center gap-2">
            <CheckCircle2 size={16} className="text-success" />
            <span className="font-semibold text-sm">
              {result.deleted_all ? "전체 삭제 완료" : "업로드 완료"}
            </span>
            {result.elapsed_sec != null && (
              <span className="text-[10px] text-muted ml-auto">소요 {result.elapsed_sec}초</span>
            )}
          </div>
          
          {result.deleted_all && (
            <div className="text-[11px] text-muted">
              data_model_meta 전체가 삭제되었습니다. 새 엑셀을 다시 업로드해주세요.
            </div>
          )}
          
          {/* v3.22.1 - 새 응답 형식: data_model + dictionary 분리 표시 */}
          {result.data_model && (
            <div>
              <div className="text-[11px] text-muted font-semibold mb-1.5">데이터 모델</div>
              <div className="grid grid-cols-2 gap-2 text-center">
                <ResultStat label="시트" value={result.data_model.sheets?.length} color="rgb(var(--c-brand))" />
                <ResultStat label="등록 row" value={result.data_model.rows_inserted} color="rgb(13 148 136)" />
              </div>
              {result.data_model.sheets?.length > 0 && (
                <div className="text-[9px] text-muted mt-1">
                  시트: {result.data_model.sheets.join(", ")}
                </div>
              )}
            </div>
          )}
          
          {result.dictionary && result.dictionary.sheets?.length > 0 && (
            <div>
              <div className="text-[11px] text-muted font-semibold mb-1.5">용어 사전</div>
              <div className="grid grid-cols-2 gap-2 text-center">
                <ResultStat label="등록 row" value={result.dictionary.rows_inserted} color="rgb(13 148 136)" />
                <ResultStat label="스킵" value={result.dictionary.skipped} color="rgb(100 116 139)" />
              </div>
              <div className="text-[9px] text-muted mt-1">
                시트: {result.dictionary.sheets.join(", ")}
              </div>
            </div>
          )}
          
          {/* 이전 엑셀 응답 (import-legacy 응답 형식) */}
          {result.tables_in_excel != null && (
            <div>
              <div className="text-[11px] text-muted font-semibold mb-1.5">이전 엑셀 (담당자 보강)</div>
              <div className="grid grid-cols-3 gap-2 text-center">
                <ResultStat label="엑셀 테이블" value={result.tables_in_excel} color="rgb(var(--c-brand))" />
                <ResultStat label="UPDATE" value={result.updated_tables} color="rgb(217 119 6)" />
                <ResultStat label="신규 INSERT" value={result.inserted_tables} color="rgb(13 148 136)" />
              </div>
              {result.updated_rows != null && (
                <div className="text-[9px] text-muted mt-1">
                  컬럼 row {result.updated_rows}건 동기화
                </div>
              )}
            </div>
          )}
          
          {/* 옛 형식 호환 fallback */}
          {result.total_rows != null && !result.data_model && (
            <div className="grid grid-cols-4 gap-2 text-center">
              <ResultStat label="전체" value={result.total_rows} color="rgb(var(--c-brand))" />
              <ResultStat label="신규" value={result.inserted} color="rgb(13 148 136)" />
              <ResultStat label="업데이트" value={result.updated} color="rgb(217 119 6)" />
              <ResultStat label="스킵" value={result.skipped} color="rgb(100 116 139)" />
            </div>
          )}
          
          {result.errors && result.errors.length > 0 && (
            <div className="mt-3 pt-3 border-t border-border">
              <div className="flex items-center gap-1.5 mb-2 text-xs">
                <AlertTriangle size={12} className="text-danger" />
                <span className="font-semibold text-danger">에러 {result.errors.length}건</span>
              </div>
              <pre className="bg-surface2 p-2 rounded text-[10px] mono max-h-40 overflow-y-auto">
{result.errors.join("\n")}
              </pre>
            </div>
          )}
          
          {result.error && (
            <div className="space-y-2">
              <div className="text-[11px] text-danger font-semibold">
                ⚠ {result.error}
              </div>
              {result.필요_조건 && (
                <div className="text-[10px] text-muted">
                  <span className="font-semibold">필요 조건:</span> {result.필요_조건}
                </div>
              )}
              {result.sheets_seen && (
                <div className="text-[10px] bg-surface2 rounded p-2 space-y-1">
                  <div className="font-semibold">엑셀에서 찾은 시트들:</div>
                  <div className="text-muted">
                    {result.sheets_seen.join(", ")}
                  </div>
                </div>
              )}
              {/* v3.22.4 - 시트별 매칭 진단 (이전 엑셀용) */}
              {result.sheet_diagnostics && result.sheet_diagnostics.length > 0 && (
                <div className="text-[10px] bg-surface2 rounded p-2 space-y-2">
                  <div className="font-semibold">시트별 진단:</div>
                  {result.sheet_diagnostics.map((d: any, i: number) => (
                    <div key={i} className={`pl-2 border-l-2 ${d.matched ? 'border-success' : 'border-danger/40'}`}>
                      <div className="font-semibold">[{d.sheet}]</div>
                      <div className="text-muted">
                        {d.matched ? "✓ 매칭됨" : "✗ "}{d.reason}
                      </div>
                      {d.headers_sample && (
                        <div className="text-[9px] text-muted mt-1 font-mono break-all">
                          헤더: {d.headers_sample.join(" | ")}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {error && (
        <div className="card p-3 text-xs text-danger flex items-start gap-2">
          <AlertTriangle size={14} className="flex-shrink-0 mt-0.5" />
          <div>{error}</div>
        </div>
      )}
    </div>
  );
}

function ResultStat({ label, value, color }: { label: string; value?: number | null; color: string }) {
  // v3.22.1 - undefined/null 방어 (옛 응답 키와 새 응답 키 혼재 시)
  const display = value != null && typeof value === "number" ? value.toLocaleString() : "-";
  return (
    <div className="card p-2">
      <div className="text-[10px] text-muted uppercase">{label}</div>
      <div className="text-lg font-bold tabular-nums" style={{ color }}>
        {display}
      </div>
    </div>
  );
}
