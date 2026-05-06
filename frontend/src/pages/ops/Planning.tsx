/**
 * Planning - IT시스템기획 업무 관리 (placeholder)
 *
 * 추후 기획안/요구사항/진척률 등 추가 예정.
 */
import { ClipboardList } from "lucide-react";

export default function Planning() {
  return (
    <div className="space-y-3">
      <div className="flex items-baseline gap-2">
        <h1 className="font-display font-bold text-base">기획업무 관리</h1>
        <span className="text-xs text-muted">/ IT시스템기획</span>
      </div>

      <div className="card text-center py-12">
        <ClipboardList size={32} className="mx-auto text-brand mb-2" />
        <div className="text-sm font-semibold mb-1">준비 중</div>
        <p className="text-xs text-muted max-w-md mx-auto">
          기획업무 관리 화면을 준비하고 있습니다.
          <br />
          요구사항 수집, 진척 관리, 산출물 관리 등이 추가될 예정입니다.
        </p>
      </div>
    </div>
  );
}
