import { useRef, useState } from "react";
import api from "../../api/client";
import { Upload, FileSpreadsheet, CheckCircle2, XCircle, AlertCircle } from "lucide-react";
import { useFileDrop } from "../../hooks/useFileDrop";

type Mode = "asset" | "circuit";

interface ImportResult {
  total_inserted: number;
  total_updated: number;
  total_skipped: number;
  sheets: Array<{
    sheet: string;
    inserted: number;
    updated: number;
    skipped: number;
    errors: string[];
  }>;
  errors: string[];
}

export default function ImportExcel() {
  const [mode, setMode] = useState<Mode>("asset");
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [error, setError] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  function pick(f: File | undefined) {
    if (!f) return;
    if (!/\.(xlsx|xlsm)$/i.test(f.name)) {
      setError(".xlsx 또는 .xlsm 파일만 업로드 가능합니다");
      return;
    }
    setFile(f);
    setError("");
    setResult(null);
  }

  const { isDragging, dropProps } = useFileDrop({
    accept: [".xlsx", ".xlsm"],
    onFile: (f) => pick(f),
  });

  async function upload() {
    if (!file) return;
    setUploading(true);
    setResult(null);
    setError("");
    const fd = new FormData();
    fd.append("file", file);
    try {
      const { data } = await api.post(`/import/${mode === "asset" ? "assets" : "circuits"}`, fd, {
        headers: { "Content-Type": "multipart/form-data" },
        timeout: 120000,
      });
      setResult(data);
    } catch (e: any) {
      setError(e.response?.data?.detail || "업로드 실패");
    } finally {
      setUploading(false);
    }
  }

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <p className="text-xs text-muted uppercase tracking-widest mb-1">
          IT시스템기획 · 데이터 가져오기
        </p>
        <h1 className="font-display font-bold text-2xl">엑셀 import</h1>
        <p className="text-muted text-sm mt-1">
          기존 자산목록 / 회선정보 엑셀 파일을 업로드하면 자동으로 파싱하여 DB에 적재합니다.
        </p>
      </div>

      {/* 모드 선택 */}
      <div className="grid grid-cols-2 gap-3">
        <button
          onClick={() => { setMode("asset"); setFile(null); setResult(null); }}
          className={`card p-5 text-left ${mode === "asset" ? "ring-2 ring-brand" : ""}`}
        >
          <FileSpreadsheet size={20} className="text-brand mb-2" />
          <div className="font-display font-semibold">자산목록</div>
          <div className="text-xs text-muted mt-1">
            물리/가상화/네트워크/스토리지/기타/유휴/DB정보 7개 시트 자동인식
          </div>
        </button>
        <button
          onClick={() => { setMode("circuit"); setFile(null); setResult(null); }}
          className={`card p-5 text-left ${mode === "circuit" ? "ring-2 ring-brand" : ""}`}
        >
          <FileSpreadsheet size={20} className="text-brand mb-2" />
          <div className="font-display font-semibold">회선정보</div>
          <div className="text-xs text-muted mt-1">
            전용회선/DMZ/지점/청약대상 시트 자동인식
          </div>
        </button>
      </div>

      {/* 업로드 영역 */}
      <div
        {...dropProps}
        className="card border-2 border-dashed p-10 text-center cursor-pointer transition-all"
        onClick={() => inputRef.current?.click()}
        style={{
          borderColor: isDragging ? "rgb(217 119 6)" : "rgb(var(--c-border))",
          background: isDragging ? "rgb(217 119 6 / 0.06)" : "transparent",
        }}
      >
        <input
          ref={inputRef}
          type="file"
          accept=".xlsx,.xlsm"
          className="hidden"
          onChange={(e) => pick(e.target.files?.[0])}
        />
        <Upload size={32} className="mx-auto mb-3 transition-colors"
          style={{ color: isDragging ? "rgb(217 119 6)" : "rgb(var(--c-muted))" }} />
        {file ? (
          <div>
            <div className="font-medium">{file.name}</div>
            <div className="text-xs text-muted">{(file.size / 1024).toFixed(1)} KB</div>
          </div>
        ) : (
          <>
            <div className="font-medium">파일을 드래그하거나 클릭해 선택</div>
            <div className="text-xs text-muted mt-1">.xlsx 또는 .xlsm</div>
          </>
        )}
      </div>

      {error && (
        <div className="card p-4 border-danger/40 bg-danger/5 flex items-start gap-2">
          <XCircle size={18} className="text-danger flex-shrink-0 mt-0.5" />
          <div className="text-sm">{error}</div>
        </div>
      )}

      <div className="flex justify-end gap-2">
        {file && (
          <button onClick={() => { setFile(null); setResult(null); }} className="btn-ghost">
            취소
          </button>
        )}
        <button onClick={upload} className="btn-primary" disabled={!file || uploading}>
          {uploading ? "처리 중..." : "업로드 및 적재"}
        </button>
      </div>

      {/* 결과 */}
      {result && (
        <div className="card p-6 fade-in">
          <div className="flex items-center gap-2 mb-4">
            <CheckCircle2 size={20} className="text-success" />
            <h3 className="font-display font-semibold text-lg">import 완료</h3>
          </div>

          <div className="grid grid-cols-3 gap-3 mb-6">
            <Stat label="신규 등록" value={result.total_inserted} accent="success" />
            <Stat label="업데이트" value={result.total_updated} accent="info" />
            <Stat label="스킵" value={result.total_skipped} accent="muted" />
          </div>

          <div>
            <div className="text-xs font-semibold text-muted uppercase tracking-wider mb-2">
              시트별 결과
            </div>
            <div className="space-y-1.5">
              {result.sheets.map((s) => (
                <div key={s.sheet} className="border border-border rounded-md p-3 text-sm">
                  <div className="flex items-center justify-between">
                    <div className="font-medium">{s.sheet}</div>
                    <div className="text-xs text-muted font-mono">
                      신규 {s.inserted} · 업데이트 {s.updated} · 스킵 {s.skipped}
                      {s.errors.length > 0 && (
                        <span className="text-warn ml-2">에러 {s.errors.length}</span>
                      )}
                    </div>
                  </div>
                  {s.errors.length > 0 && (
                    <details className="mt-2">
                      <summary className="text-xs text-warn cursor-pointer">에러 상세</summary>
                      <ul className="mt-1 text-xs font-mono text-muted space-y-0.5">
                        {s.errors.slice(0, 5).map((e, i) => (
                          <li key={i}>· {e}</li>
                        ))}
                      </ul>
                    </details>
                  )}
                </div>
              ))}
            </div>
          </div>

          {result.errors.length > 0 && (
            <div className="mt-4 p-3 border border-warn/30 bg-warn/5 rounded-md">
              <div className="flex items-start gap-2 text-sm">
                <AlertCircle size={16} className="text-warn flex-shrink-0 mt-0.5" />
                <div>
                  <div className="font-medium">전체 에러 요약</div>
                  <ul className="mt-1 text-xs font-mono text-muted">
                    {result.errors.slice(0, 5).map((e, i) => (
                      <li key={i}>· {e}</li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 사용 안내 */}
      <div className="card p-5 bg-surface2">
        <div className="font-display font-semibold mb-3 text-sm">📌 사용 안내</div>
        <ul className="text-xs text-muted space-y-1.5">
          <li>• <strong>A안 (원본 그대로)</strong>: 기존 엑셀을 그대로 업로드. 다단 헤더, 셀병합 자동 인식</li>
          <li>• <strong>B안 (정제 템플릿)</strong>: 컬럼 1행 정제된 형식도 자동 처리</li>
          <li>• <strong>UPSERT 방식</strong>: 같은 관리번호는 업데이트, 새 관리번호는 신규 등록</li>
          <li>• <strong>변경 추적</strong>: 모든 변경사항은 자산 카드의 변경이력 탭에 자동 기록</li>
        </ul>
      </div>
    </div>
  );
}

function Stat({ label, value, accent }: { label: string; value: number; accent: string }) {
  const c = {
    success: "text-success",
    info: "text-info",
    muted: "text-muted",
  }[accent] || "text-text";
  return (
    <div className="border border-border rounded-md p-3">
      <div className="text-xs text-muted">{label}</div>
      <div className={`font-display font-bold text-2xl tabular-nums ${c}`}>
        {value.toLocaleString()}
      </div>
    </div>
  );
}
