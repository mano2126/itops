/**
 * DevDebug - IT개발 Debug 기능 (placeholder)
 */
import { Bug } from "lucide-react";

export default function DevDebug() {
  return (
    <div className="space-y-3">
      <div className="flex items-baseline gap-2">
        <h1 className="font-display font-bold text-base">Debug 도구</h1>
        <span className="text-xs text-muted">/ IT개발</span>
      </div>

      <div className="card text-center py-12">
        <Bug size={32} className="mx-auto text-brand mb-2" />
        <div className="text-sm font-semibold mb-1">준비 중</div>
        <p className="text-xs text-muted max-w-md mx-auto">
          본부장님이 개발하실 Debug 기능이 들어갈 자리입니다.
        </p>
      </div>
    </div>
  );
}
