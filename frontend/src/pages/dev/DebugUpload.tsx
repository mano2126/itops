/**
 * 디버그 로그 업로드 + 즉시 파싱 + 결과 표시.
 */
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Upload, FileText, CheckCircle2, AlertTriangle, ArrowRight } from "lucide-react";
import api from "../../api/client";

export default function DebugUpload() {
  const navigate = useNavigate();
  const [file, setFile] = useState<File | null>(null);
  const [description, setDescription] = useState("");
  const [uploading, setUploading] = useState(false);
  const [result, setResult] = useState<any>(null);
  const [error, setError] = useState("");

  async function upload() {
    if (!file) return;
    setUploading(true);
    setResult(null);
    setError("");
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("description", description);
      const { data } = await api.post("/debug-logs", fd, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      setResult(data);
    } catch (e: any) {
      setError(e.response?.data?.detail || e.message || "업로드 실패");
    } finally {
      setUploading(false);
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex items-baseline gap-2">
        <h1 className="font-display font-bold text-base">디버그 로그 업로드</h1>
        <span className="text-xs text-muted">/ 텍스트 로그 자동 분석</span>
      </div>

      <div className="card p-3 text-[11px] space-y-1.5">
        <div className="font-semibold flex items-center gap-1.5">
          <FileText size={12} className="text-brand" />
          지원 형식 (망분리 환경 룰베이스 분석)
        </div>
        <div className="text-muted leading-relaxed">
          • 데본 엔터프라이즈 트랜잭션 로그 (`(T) HH:MM:SS[ms] GUID...` 형식)<br />
          • 자동 추출: 거래ID(GUID) / 서비스ID / 테이블 사용 / Oracle 에러 / Java 위치<br />
          • 자동 매핑: 추출된 테이블 → 데이터 모델 메타 → 담당자 자동 할당<br />
          • 룰베이스 분석: ORA-XXXXX 코드별 진단 + 조치 권장사항 (15종 사전 등록)<br />
          • 외부 AI 호출 없음 (망분리 환경 호환)
        </div>
      </div>

      <div className="card p-4 space-y-3">
        <div className="border-2 border-dashed border-border rounded-lg p-6 text-center">
          <Upload size={32} className="mx-auto text-muted mb-2" />
          <input
            type="file"
            accept=".txt,.log"
            onChange={e => { setFile(e.target.files?.[0] || null); setResult(null); setError(""); }}
            className="block mx-auto text-[11px]"
          />
          {file && (
            <div className="mt-2 text-[11px]">
              <span className="font-semibold">{file.name}</span>
              <span className="text-muted ml-2">({(file.size / 1024 / 1024).toFixed(2)} MB)</span>
            </div>
          )}
        </div>

        <input
          type="text"
          value={description}
          onChange={e => setDescription(e.target.value)}
          placeholder="설명 (선택, 예: 2024-10-04 운영 장애 로그)"
          className="input w-full text-[11px]"
        />

        <button onClick={upload} disabled={!file || uploading} className="btn-primary w-full">
          {uploading ? "업로드 + 파싱 중..." : "업로드 + 자동 분석"}
        </button>
      </div>

      {result && (
        <div className="card p-4 space-y-3">
          <div className="flex items-center gap-2">
            <CheckCircle2 size={16} className="text-success" />
            <span className="font-semibold text-sm">분석 완료</span>
          </div>

          <div className="grid grid-cols-3 gap-2 text-center">
            <ResultStat label="전체 라인" value={result.total_lines} />
            <ResultStat label="파싱 성공" value={result.parsed_lines} sub={`${result.parse_rate}%`} />
            <ResultStat label="고유 거래(GUID)" value={result.unique_guids} />
            <ResultStat label="고유 테이블" value={result.unique_tables} color="rgb(13 148 136)" />
            <ResultStat label="에러 발견" value={result.error_count} color="rgb(220 38 38)" />
            <ResultStat label="자동 할당" value={result.assignments_count} color="rgb(124 58 237)" />
          </div>

          {result.trade_date && (
            <div className="text-[11px] text-muted">
              거래 일자: <span className="text-text font-semibold mono">{result.trade_date}</span> /
              주 서비스: <span className="text-text font-semibold mono">{result.primary_service}</span>
            </div>
          )}

          <div className="flex gap-2">
            <button onClick={() => navigate(`/dev/debug/files/${result.id}`)} className="btn-primary flex-1">
              상세 분석 보기 <ArrowRight size={11} />
            </button>
            <button onClick={() => { setFile(null); setResult(null); setDescription(""); }} className="btn-ghost">
              새 파일 업로드
            </button>
          </div>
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

function ResultStat({ label, value, sub, color = "rgb(var(--c-text))" }: any) {
  return (
    <div className="card p-2">
      <div className="text-[9px] text-muted uppercase">{label}</div>
      <div className="flex items-baseline gap-1 justify-center">
        <span className="text-lg font-bold tabular-nums" style={{ color }}>
          {(value || 0).toLocaleString()}
        </span>
        {sub && <span className="text-[10px] text-muted">{sub}</span>}
      </div>
    </div>
  );
}
