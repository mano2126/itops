/**
 * IT개발 대시보드 - 개발자가 진입 시 가장 먼저 보는 화면.
 *
 * 본부장님 의도: 개발자가 다른 개발자의 디버그를 참고하고,
 *               자주 발생하는 에러 패턴 + 팁을 학습할 수 있는 허브.
 *
 * 구성:
 *   상단 KPI: 내 디버그 / 전체 디버그 / 자주 발생 에러 / 영향 테이블
 *   ① 다른 개발자 최근 디버그 (참고/학습)
 *   ② 자주 발생 에러 TOP 5 + 룰베이스 진단/조치
 *   ③ 영향 많이 받는 테이블 TOP 5 (담당자)
 *   ④ 개발자 팁 카드 (룰베이스, 카테고리별)
 */
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Bug, Users, AlertTriangle, Database, Lightbulb, FileText,
  TrendingUp, BookOpen, ArrowRight, Code2, ShieldAlert
} from "lucide-react";
import api from "../../api/client";
import { useApp } from "../../store";

interface RecentShared {
  id: number; filename: string; uploaded_by: string;
  uploaded_at: string; trade_date: string; primary_service: string;
  unique_tables: number; error_count: number; description: string;
}
interface TopError {
  code: string; category: string; count: number;
  diagnosis: string; suggestion: string;
}
interface TopTable {
  table_name: string; count: number; owner: string;
  logical_name: string; subject_area: string;
}
interface Tip {
  id: number; category: string; title: string;
  summary: string; detail: string;
}

const TIP_COLORS: Record<string, string> = {
  "성능":      "rgb(217 119 6)",
  "트랜잭션":  "rgb(124 58 237)",
  "데이터무결성": "rgb(220 38 38)",
  "조회":       "rgb(13 148 136)",
  "보안":       "rgb(37 99 235)",
};

export default function DevHub() {
  const navigate = useNavigate();
  const me = useApp(s => s.user);
  
  const [recentShared, setRecentShared] = useState<RecentShared[]>([]);
  const [topErrors, setTopErrors] = useState<TopError[]>([]);
  const [topTables, setTopTables] = useState<TopTable[]>([]);
  const [tips, setTips] = useState<Tip[]>([]);
  const [stats, setStats] = useState({ myDebugs: 0, totalDebugs: 0, totalErrors: 0, totalTables: 0 });
  const [loading, setLoading] = useState(true);
  const [tipCategory, setTipCategory] = useState<string>("");

  async function load() {
    setLoading(true);
    try {
      const [shared, errors, tables, allTips, dashStats, myFiles] = await Promise.all([
        api.get("/debug-logs/insights/recent-shared", { params: { limit: 8 } }),
        api.get("/debug-logs/insights/top-errors", { params: { limit: 5 } }),
        api.get("/debug-logs/insights/top-tables", { params: { limit: 5 } }),
        api.get("/debug-logs/insights/tips"),
        api.get("/debug-logs/dashboard/stats"),
        api.get("/debug-logs", { params: { mine_only: true, page_size: 1 } }),
      ]);
      setRecentShared(shared.data || []);
      setTopErrors(errors.data || []);
      setTopTables(tables.data || []);
      setTips(allTips.data || []);
      setStats({
        myDebugs: myFiles.data?.total || 0,
        totalDebugs: dashStats.data?.total_files || 0,
        totalErrors: dashStats.data?.total_errors || 0,
        totalTables: tables.data?.length || 0,
      });
    } catch {
    } finally { setLoading(false); }
  }
  useEffect(() => { load(); }, []);

  const filteredTips = tipCategory ? tips.filter(t => t.category === tipCategory) : tips;
  const tipCategories = Array.from(new Set(tips.map(t => t.category)));

  return (
    <div className="space-y-3">
      {/* 헤더 */}
      <div>
        <p className="text-[10px] text-muted uppercase tracking-widest mb-1">IT개발</p>
        <h1 className="font-display font-bold text-base">개발 인사이트</h1>
        <p className="text-muted text-xs mt-0.5">
          다른 개발자 디버그 참고 + 자주 발생 에러 패턴 + 개발 팁
        </p>
      </div>

      {/* KPI 4개 */}
      <div className="grid grid-cols-4 gap-2">
        <Kpi label="내 디버그" value={stats.myDebugs} accent="rgb(13 148 136)"
          onClick={() => navigate("/dev/debug")} />
        <Kpi label="전체 디버그" value={stats.totalDebugs} accent="rgb(124 58 237)"
          onClick={() => navigate("/dev/debug")} />
        <Kpi label="총 에러 발견" value={stats.totalErrors} accent="rgb(220 38 38)" />
        <Kpi label="영향 테이블" value={stats.totalTables} accent="rgb(217 119 6)" />
      </div>

      {/* 상단 행: 다른 개발자 최근 + 자주 에러 */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        {/* ① 다른 개발자 최근 디버그 */}
        <div className="card p-3">
          <SectionTitle icon={Users} text="다른 개발자 최근 디버그"
            subtitle="참고/학습용 - 클릭해서 분석 결과 확인" />
          {recentShared.length === 0 ? (
            <Empty msg="다른 개발자가 아직 업로드한 로그가 없습니다." />
          ) : (
            <div className="space-y-1.5">
              {recentShared.map(r => (
                <div key={r.id}
                  onClick={() => navigate(`/dev/debug?file=${r.id}`)}
                  className="flex items-center gap-2 px-2 py-1.5 rounded cursor-pointer hover:bg-surface2/60 border border-border/40 text-[11px]">
                  <FileText size={11} className="text-muted shrink-0" />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold truncate" title={r.filename}>{r.filename}</span>
                      {r.error_count > 0 && (
                        <span className="text-[8px] font-bold px-1 rounded-sm shrink-0"
                          style={{ background: "rgb(220 38 38)", color: "white" }}>
                          ERR {r.error_count}
                        </span>
                      )}
                    </div>
                    <div className="text-[9px] text-muted flex items-center gap-2">
                      <span className="mono">{r.uploaded_by}</span>
                      {r.primary_service && <span className="mono">{r.primary_service}</span>}
                      {r.trade_date && <span className="mono">{r.trade_date}</span>}
                      <span>·</span>
                      <span>테이블 {r.unique_tables}</span>
                    </div>
                  </div>
                  <ArrowRight size={10} className="text-muted shrink-0" />
                </div>
              ))}
            </div>
          )}
        </div>

        {/* ② 자주 발생 에러 TOP 5 */}
        <div className="card p-3">
          <SectionTitle icon={AlertTriangle} text="자주 발생 에러 TOP 5"
            subtitle="룰베이스 진단 + 조치 권장사항" />
          {topErrors.length === 0 ? (
            <Empty msg="아직 분석된 에러가 없습니다." />
          ) : (
            <div className="space-y-2">
              {topErrors.map((e, idx) => (
                <div key={`${e.code}-${idx}`} className="border border-border rounded p-2 text-[11px]">
                  <div className="flex items-center gap-2 mb-1">
                    <span className="text-[9px] text-muted tabular-nums w-4">#{idx + 1}</span>
                    <span className="mono font-bold text-danger">{e.code}</span>
                    <span className="text-[9px] uppercase text-muted">{e.category}</span>
                    <span className="ml-auto text-[10px] tabular-nums font-bold">{e.count}건</span>
                  </div>
                  {e.diagnosis && (
                    <div className="text-[10px]">
                      <span className="font-semibold text-warning">진단:</span>{" "}
                      <span>{e.diagnosis}</span>
                    </div>
                  )}
                  {e.suggestion && (
                    <div className="text-[10px] mt-0.5">
                      <span className="font-semibold text-info">권장:</span>{" "}
                      <span className="text-muted">{e.suggestion}</span>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* 중간 행: 영향 테이블 + 개발자 팁 */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        {/* ③ 영향 많이 받는 테이블 TOP 5 */}
        <div className="card p-3">
          <SectionTitle icon={Database} text="영향 많이 받는 테이블 TOP 5"
            subtitle="담당자 + 주제영역" />
          {topTables.length === 0 ? (
            <Empty msg="아직 분석된 테이블이 없습니다." />
          ) : (
            <div className="space-y-1.5">
              {topTables.map((t, idx) => (
                <div key={t.table_name} className="flex items-start gap-2 p-2 rounded border border-border/40 text-[11px]">
                  <span className="text-[9px] text-muted tabular-nums w-4 mt-0.5">#{idx + 1}</span>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="mono font-bold">{t.table_name}</span>
                      <span className="ml-auto text-[10px] tabular-nums font-bold">{t.count}회</span>
                    </div>
                    {t.logical_name && (
                      <div className="text-[10px] text-muted truncate" title={t.subject_area}>
                        {t.logical_name}
                      </div>
                    )}
                    {t.owner && (
                      <div className="text-[9px] text-muted mt-0.5">
                        담당: <span className="mono text-text">{t.owner}</span>
                        {t.subject_area && (
                          <span className="ml-2">{t.subject_area.split(">").slice(-1)[0]}</span>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* ④ 개발자 팁 (카테고리 필터) */}
        <div className="card p-3">
          <SectionTitle icon={Lightbulb} text="개발자 팁"
            subtitle="망분리 환경 룰베이스 노하우" />
          
          {/* 카테고리 토글 */}
          <div className="flex flex-wrap gap-1 mb-2">
            <button
              onClick={() => setTipCategory("")}
              className="text-[9px] px-2 py-0.5 rounded-sm border transition-colors"
              style={{
                background: tipCategory === "" ? "rgb(13 148 136)" : "transparent",
                color: tipCategory === "" ? "white" : "rgb(var(--c-muted))",
                borderColor: tipCategory === "" ? "rgb(13 148 136)" : "rgb(var(--c-border))",
              }}>전체</button>
            {tipCategories.map(c => {
              const color = TIP_COLORS[c] || "rgb(var(--c-muted))";
              const active = tipCategory === c;
              return (
                <button key={c}
                  onClick={() => setTipCategory(c)}
                  className="text-[9px] px-2 py-0.5 rounded-sm border transition-colors"
                  style={{
                    background: active ? color : "transparent",
                    color: active ? "white" : color,
                    borderColor: color,
                  }}>{c}</button>
              );
            })}
          </div>

          <div className="space-y-1.5 max-h-[300px] overflow-y-auto">
            {filteredTips.map(t => (
              <TipCard key={t.id} tip={t} />
            ))}
          </div>
        </div>
      </div>

      {/* 하단: 빠른 액션 */}
      <div className="card p-3">
        <div className="flex items-center gap-2 mb-2">
          <Code2 size={12} className="text-muted" />
          <span className="text-[10px] font-bold uppercase tracking-wider">빠른 작업</span>
        </div>
        <div className="grid grid-cols-2 lg:grid-cols-3 gap-2">
          <ActionCard
            icon={Bug} title="새 디버그 분석"
            desc="내 로그 파일 업로드"
            onClick={() => navigate("/dev/debug")}
          />
          <ActionCard
            icon={Database} title="테이블 카탈로그"
            desc="회사 데이터 모델 검색"
            onClick={() => navigate("/dev/data-models/list")}
          />
          <ActionCard
            icon={BookOpen} title="ORA 코드 사전"
            desc="에러 코드별 진단/조치"
            onClick={() => navigate("/dev/debug")}
          />
        </div>
      </div>
    </div>
  );
}

function Kpi({ label, value, accent, onClick }: any) {
  return (
    <div onClick={onClick}
      className={`card relative overflow-hidden ${onClick ? "cursor-pointer hover:shadow-md hover:-translate-y-px transition-all" : ""}`}
      style={{ padding: "10px 12px" }}>
      <div className="absolute left-0 top-0 bottom-0" style={{ width: 3, background: accent }} aria-hidden />
      <div className="text-[10px] font-semibold uppercase tracking-wider text-muted">{label}</div>
      <div className="text-xl font-bold tabular-nums leading-none mt-1" style={{ color: accent }}>
        {(value || 0).toLocaleString()}
      </div>
    </div>
  );
}

function SectionTitle({ icon: Icon, text, subtitle }: any) {
  return (
    <div className="mb-2">
      <div className="flex items-center gap-2">
        <Icon size={12} className="text-muted" />
        <span className="text-xs font-bold uppercase tracking-wider">{text}</span>
      </div>
      {subtitle && <div className="text-[9px] text-muted ml-5 mt-0.5">{subtitle}</div>}
    </div>
  );
}

function Empty({ msg }: { msg: string }) {
  return <div className="text-center py-4 text-[11px] text-muted">{msg}</div>;
}

function TipCard({ tip }: { tip: Tip }) {
  const [expanded, setExpanded] = useState(false);
  const color = TIP_COLORS[tip.category] || "rgb(var(--c-muted))";
  
  return (
    <div className="border border-border/60 rounded p-2 text-[11px] transition-colors hover:bg-surface2/30">
      <div className="flex items-start gap-2 cursor-pointer" onClick={() => setExpanded(!expanded)}>
        <span className="text-[8px] font-bold px-1 py-0.5 rounded-sm shrink-0"
          style={{ background: color, color: "white" }}>{tip.category}</span>
        <div className="flex-1 min-w-0">
          <div className="font-semibold">{tip.title}</div>
          <div className="text-[10px] text-muted mt-0.5">{tip.summary}</div>
          {expanded && tip.detail && (
            <div className="text-[10px] mt-2 pt-2 border-t border-border/40 text-muted whitespace-pre-wrap leading-relaxed">
              {tip.detail}
            </div>
          )}
        </div>
        <span className="text-[9px] text-muted shrink-0">{expanded ? "−" : "+"}</span>
      </div>
    </div>
  );
}

function ActionCard({ icon: Icon, title, desc, onClick }: any) {
  return (
    <button onClick={onClick}
      className="flex items-center gap-3 p-3 rounded border border-border hover:border-brand hover:bg-surface2/40 transition-all text-left group">
      <Icon size={20} className="text-brand group-hover:scale-110 transition-transform" />
      <div className="flex-1">
        <div className="font-semibold text-[11px]">{title}</div>
        <div className="text-[10px] text-muted">{desc}</div>
      </div>
      <ArrowRight size={12} className="text-muted group-hover:text-brand transition-colors" />
    </button>
  );
}
