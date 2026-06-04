/**
 * 시스템 설정 페이지 - admin only.
 *
 * v3.25.0 - 컨테이너로 설계 (차후 백업/모니터링 등 확장 가능).
 * 현재 섹션:
 *   - AI 관리 (Ollama URL/모델/타임아웃 + 연결 테스트 + 통계)
 */
import { useState, useEffect, useCallback } from "react";
import { useApp } from "../../store";
import api from "../../api/client";
import {
  Brain, Cloud, Activity, CheckCircle2, XCircle,
  RefreshCw, Save, Sparkles, Server, AlertTriangle,
} from "lucide-react";


interface SettingRow {
  key: string;
  value: string;
  description: string | null;
  updated_by: string | null;
  updated_at: string | null;
}

interface OllamaTestResult {
  ok: boolean;
  url?: string;
  models?: string[];
  model_count?: number;
  configured_model?: string;
  model_available?: boolean;
  response_ms?: number;
  error?: string;
}

interface AiStats {
  days: number;
  daily: Array<{
    date: string;
    rule_calls: number;
    llm_calls: number;
    llm_avg_ms: number;
    llm_failures: number;
  }>;
  summary: {
    rule_calls: number;
    llm_calls: number;
    llm_avg_ms: number;
    llm_failures: number;
  };
}


export default function SystemSettings() {
  const user = useApp((s) => s.user);
  const isAdmin = user?.role === "ADMIN";
  
  if (!isAdmin) {
    return (
      <div className="p-8 text-center">
        <AlertTriangle size={48} className="mx-auto text-warning mb-3" />
        <div className="font-bold text-lg mb-1">관리자 권한이 필요합니다</div>
        <div className="text-muted">시스템 설정은 관리자(ADMIN)만 접근할 수 있습니다.</div>
      </div>
    );
  }
  
  return (
    <div className="space-y-3">
      {/* v3.26.0_hotfix_034 - 헤더를 시스템 로그 화면과 동일 패턴으로 통일
          (가운데 정렬 제거, 좌측 정렬) */}
      <div className="flex items-baseline justify-between">
        <div className="flex items-baseline gap-2">
          <h1 className="font-display font-bold text-base">시스템 설정</h1>
          <span className="text-xs text-muted">/ AI 엔진·시스템 단위 설정</span>
        </div>
        <span className="text-xs text-muted">관리자 전용</span>
      </div>

      <AIManagementSection />

      {/* 차후 확장 영역 (백업, 모니터링 등) */}
      <div className="card p-4 opacity-60">
        <div className="flex items-center gap-2 text-muted">
          <Sparkles size={14} />
          <span className="text-xs">추가 시스템 설정 항목은 차후 추가됩니다</span>
        </div>
      </div>
    </div>
  );
}


function AIManagementSection() {
  const [settings, setSettings] = useState<Record<string, SettingRow>>({});
  const [loading, setLoading] = useState(true);
  
  // 폼 상태
  const [ollamaUrl, setOllamaUrl] = useState("");
  const [ollamaModel, setOllamaModel] = useState("");
  const [ollamaTimeout, setOllamaTimeout] = useState("30");
  const [ollamaEnabled, setOllamaEnabled] = useState(true);

  // v3.26.0_hotfix_034 - 모델 드롭다운 (설치된 모델 목록)
  const [modelList, setModelList] = useState<string[]>([]);
  const [modelLoading, setModelLoading] = useState(false);
  const [modelManual, setModelManual] = useState(false);  // 직접 입력 모드
  
  // 테스트 결과
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<OllamaTestResult | null>(null);
  
  // 통계
  const [stats, setStats] = useState<AiStats | null>(null);
  
  // 저장 상태
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  
  
  // v3.26.0_hotfix_034 - 설치된 모델 목록 로드 (드롭다운용)
  //   별도 모델목록 API 가 없으므로 ollama/test 를 호출해
  //   응답의 models[] 를 재사용한다 (인계 - 자산 재사용).
  //   url 인자가 있으면 그 url 로, 없으면 현재 상태값으로.
  const loadModels = useCallback(async (urlArg?: string) => {
    const url = urlArg?.trim();
    if (!url) return;
    setModelLoading(true);
    try {
      const { data } = await api.post<OllamaTestResult>(
        "/system-settings/ollama/test",
        { url, model: null, timeout_sec: 10 }
      );
      const list = Array.isArray(data?.models) ? data.models : [];
      setModelList(list);
      if (list.length === 0) setModelManual(true);
    } catch {
      setModelList([]);
      setModelManual(true);  // 연결 실패 → 직접 입력 폴백
    } finally {
      setModelLoading(false);
    }
  }, []);

  const loadSettings = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await api.get<SettingRow[]>("/system-settings");
      const map: Record<string, SettingRow> = {};
      data.forEach(s => { map[s.key] = s; });
      setSettings(map);
      
      const url = map["ollama.url"]?.value || "http://localhost:11434";
      setOllamaUrl(url);
      setOllamaModel(map["ollama.model"]?.value || "gemma2:9b");
      setOllamaTimeout(map["ollama.timeout_sec"]?.value || "30");
      setOllamaEnabled((map["ollama.enabled"]?.value || "true").toLowerCase() === "true");

      // v3.26.0_hotfix_034 - 설정 url 로 모델 목록 자동 로드
      loadModels(url);
    } catch (e) {
      console.error("[settings] 로드 실패:", e);
    } finally {
      setLoading(false);
    }
  }, [loadModels]);
  
  const loadStats = useCallback(async () => {
    try {
      const { data } = await api.get<AiStats>("/system-settings/ai/stats?days=7");
      setStats(data);
    } catch (e) {
      console.error("[stats] 로드 실패:", e);
    }
  }, []);

  useEffect(() => {
    loadSettings();
    loadStats();
  }, [loadSettings, loadStats]);
  
  
  async function handleTest() {
    setTesting(true);
    setTestResult(null);
    try {
      const { data } = await api.post<OllamaTestResult>(
        "/system-settings/ollama/test",
        {
          url: ollamaUrl || null,
          model: ollamaModel || null,
          timeout_sec: parseInt(ollamaTimeout) || 30,
        }
      );
      setTestResult(data);
      // v3.26.0_hotfix_034 - 테스트로 받은 모델 목록을 드롭다운에도 반영
      if (data && Array.isArray(data.models) && data.models.length > 0) {
        setModelList(data.models);
      }
    } catch (e: any) {
      setTestResult({
        ok: false,
        error: e?.response?.data?.detail || e?.message || "연결 실패",
      });
    } finally {
      setTesting(false);
    }
  }
  
  
  async function handleSave() {
    setSaving(true);
    try {
      const updates = [
        { key: "ollama.url", value: ollamaUrl },
        { key: "ollama.model", value: ollamaModel },
        { key: "ollama.timeout_sec", value: ollamaTimeout },
        { key: "ollama.enabled", value: ollamaEnabled ? "true" : "false" },
      ];
      
      for (const u of updates) {
        await api.put(`/system-settings/${u.key}`, { value: u.value });
      }
      
      setSavedAt(new Date());
      await loadSettings();
    } catch (e: any) {
      alert(`저장 실패: ${e?.response?.data?.detail || e?.message || "알 수 없는 오류"}`);
    } finally {
      setSaving(false);
    }
  }
  
  if (loading) {
    return (
      <div className="card p-4">
        <div className="text-center text-muted py-8">불러오는 중...</div>
      </div>
    );
  }
  
  return (
    <div className="card overflow-hidden">
      {/* 헤더 - 인디고 색 (AI 분석 버튼과 통일) */}
      <div className="px-4 py-3 border-b border-border flex items-center gap-2"
        style={{ background: "rgb(79 70 229 / 0.08)" }}>
        <Brain size={18} style={{ color: "rgb(79 70 229)" }} />
        <span className="font-bold text-base" style={{ color: "rgb(79 70 229)" }}>
          AI 관리
        </span>
        <span className="text-xs text-muted">— Gemma + Ollama 연결 설정</span>
      </div>
      
      <div className="p-4 space-y-5">
        {/* 활성화 토글 */}
        <div className="flex items-center gap-3 p-3 rounded-lg"
          style={{ background: "rgb(var(--c-surface2) / 0.4)" }}>
          <Sparkles size={16} className={ollamaEnabled ? "text-brand" : "text-muted"} />
          <div className="flex-1">
            <div className="font-semibold">AI 분석 LLM 사용</div>
            <div className="text-xs text-muted">
              비활성화 시에도 룰 기반 분석은 계속 동작합니다.
            </div>
          </div>
          <button
            onClick={() => setOllamaEnabled(!ollamaEnabled)}
            className={`relative w-12 h-6 rounded-full transition-colors ${
              ollamaEnabled ? "bg-brand" : "bg-border"
            }`}
            title={ollamaEnabled ? "활성화됨" : "비활성화됨"}>
            <span className={`absolute top-0.5 w-5 h-5 bg-white rounded-full transition-transform ${
              ollamaEnabled ? "translate-x-6" : "translate-x-0.5"
            }`} />
          </button>
        </div>
        
        {/* URL */}
        <div className="space-y-1">
          <label className="text-sm font-semibold flex items-center gap-1">
            <Server size={12} /> Ollama 서버 URL
          </label>
          <input
            type="text"
            value={ollamaUrl}
            onChange={(e) => setOllamaUrl(e.target.value)}
            placeholder="http://gemma-srv:11434"
            disabled={!ollamaEnabled}
            className="input w-full"
            style={{ fontFamily: "monospace" }}
          />
          <div className="text-xs text-muted">
            예: <code>http://localhost:11434</code> (개발) /
            <code className="ml-1">http://192.168.x.x:11434</code> (별도 서버)
          </div>
        </div>
        
        {/* 모델 - v3.26.0_hotfix_034: 설치된 모델 드롭다운 선택 */}
        <div className="space-y-1">
          <label className="text-sm font-semibold flex items-center gap-1">
            <Cloud size={12} /> 모델명
            <span className="ml-auto flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => loadModels(ollamaUrl)}
                disabled={modelLoading || !ollamaUrl}
                className="btn-ghost text-[10px] flex items-center gap-1"
                title="설치된 모델 목록 새로고침"
              >
                <RefreshCw size={10} className={modelLoading ? "animate-spin" : ""} />
                목록 새로고침
              </button>
              <button
                type="button"
                onClick={() => setModelManual((v) => !v)}
                className="btn-ghost text-[10px]"
                title="드롭다운 / 직접 입력 전환"
              >
                {modelManual ? "드롭다운 선택" : "직접 입력"}
              </button>
            </span>
          </label>

          {modelManual ? (
            <input
              type="text"
              value={ollamaModel}
              onChange={(e) => setOllamaModel(e.target.value)}
              placeholder="qwen2.5-coder:7b"
              disabled={!ollamaEnabled}
              className="input w-full"
              style={{ fontFamily: "monospace" }}
            />
          ) : (
            <select
              value={ollamaModel}
              onChange={(e) => setOllamaModel(e.target.value)}
              disabled={!ollamaEnabled || modelLoading}
              className="input w-full"
              style={{ fontFamily: "monospace" }}
            >
              {/* 현재 설정값이 목록에 없을 수도 있으니 항상 한 항목 보장 */}
              {ollamaModel && !modelList.includes(ollamaModel) && (
                <option value={ollamaModel}>{ollamaModel} (현재 설정 · 미설치)</option>
              )}
              {modelList.length === 0 && !ollamaModel && (
                <option value="">— 설치된 모델 없음 —</option>
              )}
              {modelList.map((m) => (
                <option key={m} value={m}>{m}</option>
              ))}
            </select>
          )}

          <div className="text-xs text-muted">
            {modelLoading ? (
              <span>설치된 모델 목록을 불러오는 중…</span>
            ) : modelList.length > 0 ? (
              <span className="text-success">
                Ollama 서버에 {modelList.length}개 모델 설치됨 — 드롭다운에서 선택
              </span>
            ) : (
              <span className="text-warning">
                모델 목록을 불러오지 못했습니다 (Ollama 미실행 / URL 확인) — 직접 입력으로 지정하세요
              </span>
            )}
          </div>
        </div>
        
        {/* 타임아웃 */}
        <div className="space-y-1">
          <label className="text-sm font-semibold flex items-center gap-1">
            <Activity size={12} /> 타임아웃 (초)
          </label>
          <input
            type="number"
            value={ollamaTimeout}
            onChange={(e) => setOllamaTimeout(e.target.value)}
            min="5"
            max="900"
            disabled={!ollamaEnabled}
            className="input w-32"
          />
          <div className="text-xs text-muted">
            9B 10~30초, 27B 30~60초 권장. 14B CPU 구동 시 300~600초까지 필요할 수 있습니다.
          </div>
        </div>
        
        {/* 액션 버튼 */}
        <div className="flex items-center gap-2 pt-2 border-t border-border">
          <button
            onClick={handleTest}
            disabled={testing || !ollamaUrl}
            className="btn-ghost flex items-center gap-1.5">
            {testing ? <RefreshCw size={14} className="animate-spin" /> : <CheckCircle2 size={14} />}
            연결 테스트
          </button>
          <button
            onClick={handleSave}
            disabled={saving}
            className="btn-primary flex items-center gap-1.5"
            style={{ background: "rgb(79 70 229)" }}>
            {saving ? <RefreshCw size={14} className="animate-spin" /> : <Save size={14} />}
            저장
          </button>
          {savedAt && (
            <span className="text-xs text-success ml-2 flex items-center gap-1">
              <CheckCircle2 size={12} /> 저장됨 ({savedAt.toLocaleTimeString()})
            </span>
          )}
        </div>
        
        {/* 테스트 결과 */}
        {testResult && (
          <div className={`p-3 rounded-lg border-2 ${
            testResult.ok ? "border-success/50 bg-success/5" : "border-danger/50 bg-danger/5"
          }`}>
            <div className="flex items-center gap-2 mb-1">
              {testResult.ok ? (
                <><CheckCircle2 size={16} className="text-success" />
                <span className="font-bold text-success">연결 성공</span></>
              ) : (
                <><XCircle size={16} className="text-danger" />
                <span className="font-bold text-danger">연결 실패</span></>
              )}
              {testResult.response_ms !== undefined && (
                <span className="text-xs text-muted ml-auto">{testResult.response_ms}ms</span>
              )}
            </div>
            {testResult.ok ? (
              <div className="text-sm space-y-1">
                <div>📦 사용 가능한 모델: <strong>{testResult.model_count}개</strong></div>
                {testResult.models && testResult.models.length > 0 && (
                  <div className="text-xs text-muted ml-4">
                    {testResult.models.slice(0, 6).map(m => (
                      <code key={m} className="mr-1 px-1 rounded bg-surface2">{m}</code>
                    ))}
                    {testResult.models.length > 6 && <span>...외 {testResult.models.length - 6}개</span>}
                  </div>
                )}
                <div>
                  설정 모델 <code>{testResult.configured_model}</code>:{" "}
                  {testResult.model_available ? (
                    <span className="text-success font-semibold">✓ 사용 가능</span>
                  ) : (
                    <span className="text-danger font-semibold">
                      ✗ 서버에 없음 (위 목록 중 선택하세요)
                    </span>
                  )}
                </div>
              </div>
            ) : (
              <div className="text-sm">
                <code className="block bg-danger/10 p-2 rounded mt-1 text-xs">
                  {testResult.error}
                </code>
                <div className="text-xs text-muted mt-2">
                  체크: 1) Ollama 서버 실행 중? 2) URL 정확? 3) 방화벽/네트워크?
                </div>
              </div>
            )}
          </div>
        )}
        
        {/* 통계 */}
        {stats && (
          <div className="border-t border-border pt-4 mt-4">
            <div className="flex items-center gap-2 mb-2">
              <Activity size={14} className="text-muted" />
              <span className="font-semibold text-sm">최근 7일 사용 통계</span>
            </div>
            <div className="grid grid-cols-4 gap-2">
              <StatBox label="룰 분석" value={stats.summary.rule_calls} unit="회" />
              <StatBox label="LLM 호출" value={stats.summary.llm_calls} unit="회"
                color="rgb(79 70 229)" />
              <StatBox label="평균 응답" value={Math.round(stats.summary.llm_avg_ms)} unit="ms"
                color={stats.summary.llm_avg_ms > 5000 ? "rgb(217 119 6)" : "rgb(13 148 136)"} />
              <StatBox label="실패" value={stats.summary.llm_failures} unit="회"
                color={stats.summary.llm_failures > 0 ? "rgb(220 38 38)" : "rgb(100 116 139)"} />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}


function StatBox({ label, value, unit, color }: {
  label: string; value: number; unit: string; color?: string;
}) {
  return (
    <div className="border border-border rounded p-2">
      <div className="text-xs text-muted">{label}</div>
      <div className="font-bold tabular-nums" style={{ fontSize: 18, color }}>
        {value.toLocaleString()}
        <span className="text-xs text-muted font-normal ml-1">{unit}</span>
      </div>
    </div>
  );
}
