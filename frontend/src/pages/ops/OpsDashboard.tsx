/**
 * OpsDashboard - IT시스템기획 도메인 대시보드 (placeholder)
 *
 * 추후 자산/회선/EOS 통합 통계 표시 예정.
 */
import { LayoutDashboard, Server, Network, AlertTriangle } from "lucide-react";
import { useNavigate } from "react-router-dom";

export default function OpsDashboard() {
  const navigate = useNavigate();
  return (
    <div className="space-y-3">
      <div className="flex items-baseline gap-2">
        <h1 className="font-display font-bold text-base">IT시스템기획 대시보드</h1>
        <span className="text-xs text-muted">/ 운영 현황 요약</span>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-2">
        <button
          onClick={() => navigate("/ops/assets/dashboard")}
          className="card hover:bg-surface2 text-left transition-colors p-4"
        >
          <Server size={18} className="text-brand mb-2" />
          <div className="font-display font-semibold text-sm">자산 대시보드</div>
          <p className="text-xs text-muted mt-1">서버/네트워크/스토리지 통계</p>
        </button>
        <button
          onClick={() => navigate("/ops/circuits")}
          className="card hover:bg-surface2 text-left transition-colors p-4"
        >
          <Network size={18} className="text-brand mb-2" />
          <div className="font-display font-semibold text-sm">회선 관리</div>
          <p className="text-xs text-muted mt-1">통신 회선 현황</p>
        </button>
        <button
          onClick={() => navigate("/ops/eos")}
          className="card hover:bg-surface2 text-left transition-colors p-4"
        >
          <AlertTriangle size={18} className="text-warn mb-2" />
          <div className="font-display font-semibold text-sm">EOS 알람</div>
          <p className="text-xs text-muted mt-1">단종/지원종료 알림</p>
        </button>
      </div>

      <div className="card p-4 text-center text-xs text-muted">
        💡 통합 KPI / 차트 / 최근 변경분 등이 추후 추가됩니다.
      </div>
    </div>
  );
}
