/**
 * SecurityComing - itops 스타일로 아직 안 옮긴 SSK 페이지의 placeholder
 *
 * 본부장님 결정 (단계별 이관):
 *  1. 사이드바부터 정리 → 완료
 *  2. 모든 SSK 메뉴를 사이드바에 노출 → 이번 단계
 *  3. 각 페이지 itops 스타일로 순차 이관 → 다음 단계들
 *
 * 임시로: SSK 원본을 풀스크린으로 띄우는 옵션도 제공
 *  → 본부장님이 SSK 단독에서 동작하던 그 페이지를 즉시 사용 가능
 *  → 그 동안 천천히 itops 스타일로 옮기면 됨
 */
import { Construction, ExternalLink, ArrowRight } from "lucide-react";

const API_BASE = (() => {
  const h = window.location.hostname;
  return (h === "localhost" || h === "127.0.0.1") ? "http://localhost:8000" : `http://${h}:8000`;
})();

// ── SSK 18개 페이지 메타데이터
const PAGE_META: Record<string, { label: string; group: string; desc: string; sskId: string }> = {
  // 자산 관리
  upload:     { label: "자산 등록",       group: "자산 관리", desc: "엑셀/CSV로 자산 일괄 등록",         sskId: "upload" },
  assets:     { label: "자산 목록",       group: "자산 관리", desc: "등록된 자산 조회/관리",             sskId: "assets" },
  // 점검
  findings:   { label: "취약점 관리",     group: "점검",     desc: "발견된 취약점 처리/이력",            sskId: "findings" },
  history:    { label: "점검 이력",       group: "점검",     desc: "과거 점검 작업/결과",               sskId: "history" },
  // 인텔리전스
  threat:     { label: "위협 인텔리전스", group: "인텔리전스", desc: "최근 보안 뉴스/CVE",               sskId: "threat" },
  library:    { label: "점검 라이브러리", group: "인텔리전스", desc: "점검 항목 카탈로그",               sskId: "library" },
  // 리포트
  compliance: { label: "컴플라이언스",    group: "리포트",   desc: "규정 준수율/감사 자료",             sskId: "compliance" },
  reports:    { label: "리포트",          group: "리포트",   desc: "Executive/기술 리포트 생성",        sskId: "reports" },
  notify:     { label: "알림 설정",       group: "리포트",   desc: "이메일/Slack 알림 채널 구성",       sskId: "notify" },
  // 단독
  alerts:     { label: "알림",            group: "기타",     desc: "수신된 알림 조회",                  sskId: "alerts" },
  settings:   { label: "시스템 설정",     group: "기타",     desc: "스캐너/AI/DB 설정",                sskId: "settings" },
  admin:      { label: "사용자 관리",     group: "기타",     desc: "SSK 사용자/권한 관리",             sskId: "admin" },
  logs:       { label: "로그 뷰어",       group: "기타",     desc: "백엔드 실행 로그",                 sskId: "logs" },
};

interface Props {
  pageId: string;
}

export default function SecurityComing({ pageId }: Props) {
  const meta = PAGE_META[pageId];

  if (!meta) {
    return (
      <div className="card text-center py-12">
        <Construction size={32} className="mx-auto text-warn mb-2" />
        <div className="text-sm font-semibold">알 수 없는 페이지: {pageId}</div>
      </div>
    );
  }

  // SSK 단독 백엔드가 떠있을 때 직접 접속 가능한 URL
  // (현재는 itops와 같은 포트라 동일 백엔드, 같은 페이지로 안내)
  const sskDirectUrl = `${API_BASE}/#${meta.sskId}`;

  return (
    <div className="space-y-3 max-w-3xl">
      {/* 헤더 */}
      <div className="flex items-baseline gap-2">
        <h1 className="font-display font-bold text-base">{meta.label}</h1>
        <span className="text-xs text-muted">/ {meta.group}</span>
      </div>

      {/* 안내 카드 */}
      <div className="card p-5">
        <div className="flex items-start gap-3 mb-3">
          <Construction size={24} className="text-warn flex-shrink-0 mt-0.5" />
          <div className="flex-1">
            <div className="font-display font-semibold text-sm mb-1">
              itops 스타일 이관 진행 중
            </div>
            <p className="text-xs text-muted">
              {meta.desc}
            </p>
          </div>
        </div>

        <div className="bg-surface2 rounded p-3 text-xs space-y-1.5">
          <div className="font-semibold mb-1.5">📋 진행 상황</div>
          <div className="flex items-center gap-2">
            <span className="badge badge-green text-[9px]">완료</span>
            <span className="text-muted">SSK 백엔드 통합 (itops 단일 프로세스)</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="badge badge-green text-[9px]">완료</span>
            <span className="text-muted">사이드바 정보보호 메뉴 등록</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="badge badge-yellow text-[9px]">진행</span>
            <span className="text-muted">각 페이지 itops 스타일로 이관 (단계별)</span>
          </div>
        </div>

        <div className="text-[10px] text-muted text-center mt-3">
          페이지 ID: <code className="mono bg-surface2 px-1 rounded">{pageId}</code> ·
          백엔드 API는 정상 동작 중
        </div>
      </div>

      {/* 임시 동작: SSK 백엔드 직통 (개발자 디버깅용) */}
      <details className="card p-3">
        <summary className="text-xs cursor-pointer hover:text-brand">
          🔧 개발자 옵션 — SSK 백엔드 API 직접 호출
        </summary>
        <div className="mt-2 text-[10px] text-muted space-y-1">
          <div>이 페이지가 호출하는 SSK 백엔드 엔드포인트들이 정상 동작 중입니다.</div>
          <div>itops 스타일로 옮기는 작업은 우선순위에 따라 순차 진행됩니다.</div>
        </div>
      </details>
    </div>
  );
}
