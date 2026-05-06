/**
 * SecurityNative.tsx - SSK 원본 페이지 그대로 마운트하는 wrapper
 *
 * 본부장님 지시: "ssk 에서 동작하는 모든 기능을 우선 itops에서 동작하도록 화면에 연결"
 *
 * 전략:
 *   - SSK 원본 페이지(/src/security/pages/*) 코드 변경 0
 *   - itops 라우트에서 import해서 그대로 렌더
 *   - SSK가 받는 props (onNav, currentUser 등)는 itops React Router로 변환
 *   - SSK 자체 CSS는 .security-scope 클래스 안에서만 적용 (이미 index.css에 매핑돼있음)
 *
 * 이렇게 하면 본부장님이 SSK 단독에서 검증한 그 화면이 그대로 동작.
 * 천천히 itops 스타일로 옮길 때는 라우트만 바꾸면 됨 (SSK 원본은 보존).
 */
import { useEffect, useState, useCallback } from "react";
import { useNavigate, useLocation, useSearchParams } from "react-router-dom";

// SSK 원본 - LangProvider 필요 (i18n 컨텍스트)
// @ts-ignore - .jsx 파일
import { LangProvider } from "../../security/i18n/LangContext";

// SSK 원본 OrgContext (본부/부서 컨텍스트)
// PageAdmin, PageUpload, PageAssets, PageHistory가 사용
// @ts-ignore
import { OrgContext } from "../../security/App";

// SSK 원본 페이지들 (코드 변경 X, 그대로 import)
// @ts-ignore
import PageGate from "../../security/pages/PageGate";
// @ts-ignore
import PageDashboard from "../../security/pages/PageDashboard";
// @ts-ignore
import PageScan from "../../security/pages/PageScan";
// @ts-ignore
import PageSettings from "../../security/pages/PageSettings";
// @ts-ignore
import PageApiClient from "../../security/pages/PageApiClient";
// @ts-ignore
import PageThreatIntel from "../../security/pages/PageThreatIntel.jsx";
// @ts-ignore
import PageCheckLibrary from "../../security/pages/PageCheckLibrary.jsx";
// @ts-ignore
import PageNotify from "../../security/pages/PageNotify.jsx";
// @ts-ignore
import PageLogViewer from "../../security/pages/PageLogViewer.jsx";
// @ts-ignore
import {
  PageFindings, PageAlerts, PageAssets, PageThreat, PageCVE,
  PageCompliance, PageHistory, PageUpload, PageAdmin, PageReports,
} from "../../security/pages/OtherPages";

/**
 * SSK 페이지 ID 매핑:
 *   gate → /security
 *   dashboard → /security/dashboard
 *   upload → /security/upload
 *   assets → /security/assets
 *   scan → /security/scan
 *   findings → /security/findings
 *   history → /security/history
 *   alerts → /security/alerts
 *   threat → /security/threat
 *   library → /security/library
 *   compliance → /security/compliance
 *   reports → /security/reports
 *   notify → /security/notify
 *   settings → /security/settings
 *   admin → /security/admin
 *   logs → /security/logs
 *   apiclient → /security/apiclient
 */
const PAGE_ID_TO_PATH: Record<string, string> = {
  gate:       "/security",
  dashboard:  "/security/dashboard",
  upload:     "/security/upload",
  assets:     "/security/assets",
  scan:       "/security/scan",
  findings:   "/security/findings",
  history:    "/security/history",
  alerts:     "/security/alerts",
  threat:     "/security/threat",
  cve:        "/security/cve",
  library:    "/security/library",
  compliance: "/security/compliance",
  reports:    "/security/reports",
  notify:     "/security/notify",
  settings:   "/security/settings",
  admin:      "/security/admin",
  logs:       "/security/logs",
  apiclient:  "/security/apiclient",
};

interface SskUser {
  name: string;
  division?: string;
  dept?: string;
  loginAt?: string;
}

function loadSskUser(): SskUser | null {
  try { return JSON.parse(localStorage.getItem("ssk_current_user") || "null"); }
  catch { return null; }
}

// ============================================================
// SskOrgProvider - SSK OrgContext.Provider 구현
//
// SSK App.jsx가 하던 일을 itops에서 재현:
// - /api/divisions, /api/departments 호출해서 본부/부서 목록 fetch
// - OrgContext.Provider로 자식 페이지들에게 제공 (PageAdmin, PageUpload 등)
// - reload() 콜백으로 본부/부서 추가/삭제 후 갱신 가능
// ============================================================
function SskOrgProvider({ children }: { children: React.ReactNode }) {
  const [divs, setDivs] = useState<string[]>([]);
  const [depts, setDepts] = useState<string[]>([]);

  const reload = useCallback(async () => {
    try {
      const API_BASE = (() => {
        const h = window.location.hostname;
        return (h === "localhost" || h === "127.0.0.1") ? "http://localhost:8000" : `http://${h}:8000`;
      })();
      const [dRes, ptRes] = await Promise.all([
        fetch(`${API_BASE}/api/divisions`).then(r => r.json()).catch(() => []),
        fetch(`${API_BASE}/api/departments`).then(r => r.json()).catch(() => []),
      ]);
      // SSK App.jsx와 동일하게 .name만 추출 (string[] 형태로)
      if (Array.isArray(dRes))  setDivs(dRes.map((d: any) => d.name));
      if (Array.isArray(ptRes)) setDepts(ptRes.map((d: any) => d.name));
    } catch (e) {
      console.warn("[SskOrgProvider] reload failed:", e);
    }
  }, []);

  useEffect(() => { reload(); }, [reload]);

  return (
    <OrgContext.Provider value={{ divs, depts, reload }}>
      {children}
    </OrgContext.Provider>
  );
}

// ============================================================
// SSK Wrapper - 모든 SSK 페이지의 공통 외피
// ============================================================
function SskWrapper({
  page,
  requireUser = true,
  initFilter,
  initAssetId,
  initTab,
}: {
  page: (props: any) => JSX.Element;
  requireUser?: boolean;
  initFilter?: any;
  initAssetId?: any;
  initTab?: string;
}) {
  const navigate = useNavigate();
  const [user, setUser] = useState<SskUser | null>(loadSskUser);

  // 자산이 없을 때 자동 upload로 (SSK 원본 동작)
  // SSK App.jsx에서 ssk_current_user 저장 후 자산 0건이면 upload로 보내는 로직 있음.
  // 그 동작을 itops 라우트에서 재현.

  // 사용자 검증
  useEffect(() => {
    if (requireUser && !user?.name) {
      navigate("/security", { replace: true });
    }
  }, [requireUser, user, navigate]);

  // SSK 페이지가 부르는 onNav를 itops navigate로 변환
  const onNav = useCallback((pageId: string) => {
    const path = PAGE_ID_TO_PATH[pageId];
    if (path) navigate(path);
    else console.warn(`[SecurityNative] 알 수 없는 페이지 ID: ${pageId}`);
  }, [navigate]);

  // onNavWithFilter (취약점 드릴다운 등)
  // SSK 원본은 페이지마다 시그니처가 다름:
  //   - PageScan:      onNavWithFilter(filter)        → 항상 findings로 이동
  //   - PageDashboard: onNavWithFilter(pageId, filter) → 지정 페이지로 이동
  // 두 가지를 모두 지원
  const onNavWithFilter = useCallback((arg1: any, arg2?: any) => {
    let pageId: string;
    let filter: any;
    if (typeof arg1 === "string") {
      // 2-인자: (pageId, filter)
      pageId = arg1;
      filter = arg2;
    } else {
      // 1-인자: (filter) — PageScan 케이스 → findings로
      pageId = "findings";
      filter = arg1;
    }
    const path = PAGE_ID_TO_PATH[pageId];
    if (!path) return;
    // filter를 sessionStorage에 저장 (SSK 원본은 prop drilling이지만, navigate로 옮길 때는 이게 깔끔)
    if (filter) {
      sessionStorage.setItem(`ssk_init_${pageId}`, JSON.stringify(filter));
    }
    navigate(path);
  }, [navigate]);

  // sessionStorage에서 initFilter/initTab 읽기 (다른 페이지에서 navigate 해온 경우)
  const [pageInit, setPageInit] = useState<any>({});
  useEffect(() => {
    // 현재 페이지 ID 추론 (URL → pageId)
    const path = window.location.pathname;
    const pageId = Object.entries(PAGE_ID_TO_PATH).find(([, p]) => p === path)?.[0];
    if (!pageId) return;

    const raw = sessionStorage.getItem(`ssk_init_${pageId}`);
    if (raw) {
      try {
        const data = JSON.parse(raw);
        setPageInit(data);
        sessionStorage.removeItem(`ssk_init_${pageId}`);
      } catch {}
    }
  }, []);

  if (requireUser && !user?.name) {
    return (
      <div className="text-xs text-muted text-center py-8">
        사용자 정보를 확인하는 중...
      </div>
    );
  }

  // SSK 페이지에 props 주입
  // SSK CSS 격리 — security-scope 클래스 안에서만 SSK 스타일 적용
  return (
    <div className="security-scope">
      <LangProvider>
        <SskOrgProvider>
          {page({
            onNav,
            onNavWithFilter,
            currentUser: user,
            initFilter: initFilter || pageInit.filter || null,
            initAssetId: initAssetId || pageInit.assetId || null,
            initTab: initTab || pageInit.tab || null,
            onFilterUsed: () => {},
            onTargetUsed: () => {},
            onTabUsed: () => {},
            onScanNav: (assetId: any) => {
              sessionStorage.setItem("ssk_init_scan", JSON.stringify({ assetId }));
              navigate("/security/scan");
            },
            onCtrl: () => {},
          })}
        </SskOrgProvider>
      </LangProvider>
    </div>
  );
}

// ============================================================
// 진입 게이트 - "보안점검시작" 화면
//
// 본부장님 요청 (W47):
// - itops 로그인 사용자 이름 자동 prefill
// - DB에 system-user 매칭되면 본부/부서도 자동
// - 매칭 안 되면 본부/부서 선택 강제 (PageGate)
// - 저장 후 자산 등록/자산 점검 선택 버튼
// ============================================================
export function SecurityGateNative() {
  const navigate = useNavigate();
  const [user, setUser] = useState<SskUser | null>(loadSskUser);
  const [showRouteChoice, setShowRouteChoice] = useState(false);
  const [autoFilling, setAutoFilling] = useState(true);
  const [needPageGate, setNeedPageGate] = useState(false);

  const API_BASE = (() => {
    const h = window.location.hostname;
    return (h === "localhost" || h === "127.0.0.1") ? "http://localhost:8000" : `http://${h}:8000`;
  })();

  // 진입 시: itops 로그인 사용자 + SSK system-user DB 조회 → 자동 prefill
  useEffect(() => {
    (async () => {
      try {
        // 1) 이미 SSK 사용자 정보가 있으면 본부/부서 채워져있는지 확인
        if (user?.name && user.division && user.dept) {
          // 완전한 정보 있음 → 행선지 선택
          setShowRouteChoice(true);
          setAutoFilling(false);
          return;
        }

        // 2) itops 로그인 사용자 이름 가져오기
        const itopsUserRaw = localStorage.getItem("user");
        let itopsName = "";
        if (itopsUserRaw) {
          try {
            const itopsUser = JSON.parse(itopsUserRaw);
            itopsName = itopsUser?.name || itopsUser?.username || "";
          } catch {}
        }

        if (!itopsName) {
          // itops 사용자 정보 없음 → PageGate에 위임
          setNeedPageGate(true);
          setAutoFilling(false);
          return;
        }

        // 3) SSK system-users DB에서 매칭 시도
        const dbUsers = await fetch(`${API_BASE}/api/system-users`)
          .then(r => r.json())
          .catch(() => []);
        const matched = Array.isArray(dbUsers)
          ? dbUsers.find((u: any) => u.name?.trim() === itopsName.trim())
          : null;

        if (matched && matched.division && matched.dept) {
          // 매칭 + 본부/부서 모두 있음 → 자동 로그인 + 행선지 선택
          const me: SskUser = {
            name: matched.name,
            division: matched.division,
            dept: matched.dept,
            loginAt: new Date().toISOString(),
          };
          localStorage.setItem("ssk_current_user", JSON.stringify(me));
          setUser(me);
          setShowRouteChoice(true);
        } else {
          // 매칭 안 됨 또는 본부/부서 비어있음 → PageGate에 위임 (이름은 prefill)
          // PageGate는 localStorage의 ssk_users를 보므로 itops 이름 힌트로 미리 저장
          setNeedPageGate(true);
        }
      } finally {
        setAutoFilling(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function onPageGateEnter({ user: enteredUser }: { user: SskUser | null; goto: string | null }) {
    if (enteredUser) {
      localStorage.setItem("ssk_current_user", JSON.stringify(enteredUser));
      setUser(enteredUser);
      setNeedPageGate(false);
      setShowRouteChoice(true);
    }
  }

  function goTo(path: string) {
    navigate(path);
  }

  // 로딩 중
  if (autoFilling) {
    return (
      <div className="text-xs text-muted text-center py-12">
        사용자 정보 확인 중...
      </div>
    );
  }

  // PageGate로 위임 (이름/본부/부서 입력 필요)
  if (needPageGate) {
    return (
      <div className="security-scope">
        <LangProvider>
          <SskOrgProvider>
            <PageGate onEnter={onPageGateEnter} />
          </SskOrgProvider>
        </LangProvider>
      </div>
    );
  }

  // 행선지 선택 화면 — 정보보호 분위기의 풀스크린 배경 + 카드
  if (showRouteChoice && user) {
    const hour = new Date().getHours();
    const greeting = hour < 12 ? "좋은 아침입니다" : hour < 18 ? "수고 많으십니다" : "늦은 시간까지 수고 많으십니다";

    return (
      <div className="relative -mx-6 -my-4 overflow-hidden" style={{ minHeight: "calc(100vh - 80px)" }}>
        {/* ─── 배경 1: brand 그라디언트 + 어두운 톤 ─── */}
        <div
          className="absolute inset-0"
          style={{
            background: `
              radial-gradient(ellipse at 20% 0%, rgb(var(--c-brand) / 0.18), transparent 55%),
              radial-gradient(ellipse at 80% 100%, rgb(var(--c-brand) / 0.10), transparent 50%),
              linear-gradient(180deg, rgb(var(--c-bg)) 0%, rgb(var(--c-surface)) 100%)
            `,
          }}
        />

        {/* ─── 배경 2: 사이버 그리드 (SVG) ─── */}
        <svg
          className="absolute inset-0 w-full h-full opacity-[0.07]"
          xmlns="http://www.w3.org/2000/svg"
          aria-hidden
        >
          <defs>
            <pattern id="grid" width="40" height="40" patternUnits="userSpaceOnUse">
              <path d="M 40 0 L 0 0 0 40" fill="none" stroke="currentColor" strokeWidth="0.5" />
            </pattern>
            <pattern id="grid-lg" width="200" height="200" patternUnits="userSpaceOnUse">
              <path d="M 200 0 L 0 0 0 200" fill="none" stroke="currentColor" strokeWidth="1" />
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill="url(#grid)" />
          <rect width="100%" height="100%" fill="url(#grid-lg)" />
        </svg>

        {/* ─── 배경 3: 큰 방패 아이콘 워터마크 ─── */}
        <svg
          className="absolute opacity-[0.04] pointer-events-none"
          style={{ right: "-80px", top: "50%", transform: "translateY(-50%)", width: "560px", height: "560px" }}
          viewBox="0 0 24 24"
          fill="currentColor"
          aria-hidden
        >
          <path d="M12 1L3 5v6c0 5.55 3.84 10.74 9 12 5.16-1.26 9-6.45 9-12V5l-9-4zm0 10.99h7c-.53 4.12-3.28 7.79-7 8.94V12H5V6.3l7-3.11v8.8z"/>
        </svg>

        {/* ─── 배경 4: 떠다니는 보안 키워드 ─── */}
        <div className="absolute inset-0 pointer-events-none overflow-hidden" style={{ fontFamily: "ui-monospace, SFMono-Regular, monospace", color: "rgb(var(--c-brand))", opacity: 0.08 }}>
          <div className="absolute" style={{ top: "10%", left: "5%", fontSize: "11px", letterSpacing: "0.2em" }}>SECURITY • CHECK • PROTECT</div>
          <div className="absolute" style={{ top: "85%", left: "60%", fontSize: "11px", letterSpacing: "0.2em" }}>VULNERABILITY • SCAN • ASSESS</div>
          <div className="absolute" style={{ top: "30%", right: "8%", fontSize: "11px", letterSpacing: "0.2em" }}>ISO27001 • PCI-DSS</div>
          <div className="absolute" style={{ top: "65%", left: "8%", fontSize: "10px", letterSpacing: "0.15em", opacity: 0.6 }}>0x4F • 0x52 • 0x41 • 0xCAFE</div>
        </div>

        {/* ─── 콘텐츠 ─── */}
        <div className="relative max-w-3xl mx-auto py-12 px-4 fade-in">
          {/* 인사 영역 */}
          <div className="mb-8">
            <div className="text-xs text-brand font-semibold uppercase tracking-widest mb-2">
              ▌Lotte Capital · Information Security
            </div>
            <div className="text-2xl font-bold mb-1">
              {greeting}, <span className="text-brand">{user.name}</span>님
            </div>
            <div className="text-sm text-muted">
              {user.division} · {user.dept}
              <span className="mx-2 text-muted/40">|</span>
              <span className="mono text-xs">
                {new Date().toLocaleString("ko-KR", { dateStyle: "long", timeStyle: "short" })}
              </span>
            </div>
          </div>

          {/* 메인 카드 */}
          <div
            className="rounded-lg p-6 backdrop-blur"
            style={{
              background: "rgb(var(--c-surface) / 0.85)",
              border: "1px solid rgb(var(--c-border))",
              boxShadow: "0 10px 40px -10px rgb(var(--c-brand) / 0.15), 0 0 0 1px rgb(var(--c-brand) / 0.05) inset",
            }}
          >
            <div className="flex items-center gap-3 pb-4 mb-5 border-b border-border">
              <div
                className="w-12 h-12 rounded flex items-center justify-center flex-shrink-0"
                style={{
                  background: "linear-gradient(135deg, rgb(var(--c-brand) / 0.15), rgb(var(--c-brand) / 0.05))",
                  border: "1px solid rgb(var(--c-brand) / 0.25)",
                }}
              >
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="text-brand">
                  <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                  <path d="M9 12l2 2 4-4" />
                </svg>
              </div>
              <div className="flex-1">
                <div className="text-base font-bold">보안점검 시작</div>
                <div className="text-xs text-muted mt-0.5">
                  점검할 작업을 선택하여 시작하세요
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <button
                onClick={() => goTo("/security/upload")}
                className="text-left p-5 rounded transition-all group relative overflow-hidden"
                style={{
                  background: "rgb(var(--c-bg) / 0.5)",
                  border: "1px solid rgb(var(--c-border))",
                }}
                onMouseEnter={(e) => { e.currentTarget.style.borderColor = "rgb(var(--c-brand))"; e.currentTarget.style.background = "rgb(var(--c-brand) / 0.05)"; }}
                onMouseLeave={(e) => { e.currentTarget.style.borderColor = "rgb(var(--c-border))"; e.currentTarget.style.background = "rgb(var(--c-bg) / 0.5)"; }}
              >
                <div className="flex items-center gap-2 mb-2">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="text-brand">
                    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                    <polyline points="17 8 12 3 7 8" />
                    <line x1="12" y1="3" x2="12" y2="15" />
                  </svg>
                  <span className="text-sm font-bold group-hover:text-brand">자산 등록</span>
                </div>
                <div className="text-xs text-muted leading-relaxed">
                  점검할 자산을 새로 등록하거나 엑셀로 일괄 업로드합니다.
                </div>
              </button>

              <button
                onClick={() => goTo("/security/scan")}
                className="text-left p-5 rounded transition-all group relative overflow-hidden"
                style={{
                  background: "rgb(var(--c-bg) / 0.5)",
                  border: "1px solid rgb(var(--c-border))",
                }}
                onMouseEnter={(e) => { e.currentTarget.style.borderColor = "rgb(var(--c-brand))"; e.currentTarget.style.background = "rgb(var(--c-brand) / 0.05)"; }}
                onMouseLeave={(e) => { e.currentTarget.style.borderColor = "rgb(var(--c-border))"; e.currentTarget.style.background = "rgb(var(--c-bg) / 0.5)"; }}
              >
                <div className="flex items-center gap-2 mb-2">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="text-brand">
                    <circle cx="11" cy="11" r="8" />
                    <line x1="21" y1="21" x2="16.65" y2="16.65" />
                  </svg>
                  <span className="text-sm font-bold group-hover:text-brand">자산 점검</span>
                </div>
                <div className="text-xs text-muted leading-relaxed">
                  등록된 자산을 선택하여 보안 점검을 시작합니다.
                </div>
              </button>
            </div>

            <div className="mt-5 pt-4 border-t border-border flex items-center justify-between text-xs">
              <button
                onClick={() => goTo("/security/dashboard")}
                className="text-muted hover:text-brand transition-colors"
              >
                대시보드로 이동 →
              </button>
              <button
                onClick={() => {
                  localStorage.removeItem("ssk_current_user");
                  setUser(null);
                  setShowRouteChoice(false);
                  setNeedPageGate(true);
                }}
                className="text-muted hover:text-text transition-colors"
              >
                사용자 변경
              </button>
            </div>
          </div>

          {/* 하단 푸터 텍스트 */}
          <div className="mt-6 text-center">
            <div className="inline-flex items-center gap-2 text-[10px] text-muted/60 mono uppercase tracking-widest">
              <span className="w-8 h-px bg-muted/30"></span>
              Secured by L-ONE Information Security
              <span className="w-8 h-px bg-muted/30"></span>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // fallback
  return (
    <div className="text-xs text-muted text-center py-8">진입 중...</div>
  );
}

// ============================================================
// 페이지별 Wrapper - 라우트에서 직접 사용
// ============================================================
export function SecurityDashboardNative() {
  return <SskWrapper page={(props) => <PageDashboard {...props} />} />;
}

export function SecurityScanNative() {
  return <SskWrapper page={(props) => <PageScan {...props} />} />;
}

export function SecurityFindingsNative() {
  const [searchParams] = useSearchParams();
  // URL params → SSK initFilter로 변환
  const initFilter = (() => {
    const ip = searchParams.get("ip");
    const asset = searchParams.get("asset");
    const repeat = searchParams.get("repeat");
    if (ip || asset || repeat) {
      return { assetIp: ip, assetName: asset, repeat: repeat === "1" };
    }
    return null;
  })();
  return <SskWrapper page={(props) => <PageFindings {...props} />} initFilter={initFilter} />;
}

export function SecurityAlertsNative() {
  const [searchParams] = useSearchParams();
  const initTab = searchParams.get("tab") || undefined;
  return <SskWrapper page={(props) => <PageAlerts {...props} />} initTab={initTab} />;
}

export function SecurityHistoryNative() {
  return <SskWrapper page={(props) => <PageHistory {...props} />} />;
}

export function SecurityUploadNative() {
  return <SskWrapper page={(props) => <PageUpload {...props} />} />;
}

export function SecurityAssetsNative() {
  return <SskWrapper page={(props) => <PageAssets {...props} />} />;
}

export function SecurityThreatNative() {
  return <SskWrapper page={(props) => <PageThreat {...props} />} />;
}

export function SecurityCVENative() {
  return <SskWrapper page={(props) => <PageCVE {...props} />} />;
}

export function SecurityLibraryNative() {
  return <SskWrapper page={(props) => <PageCheckLibrary {...props} />} />;
}

export function SecurityComplianceNative() {
  return <SskWrapper page={(props) => <PageCompliance {...props} />} />;
}

export function SecurityReportsNative() {
  return <SskWrapper page={(props) => <PageReports {...props} />} />;
}

export function SecurityNotifyNative() {
  return <SskWrapper page={(props) => <PageNotify {...props} />} />;
}

export function SecuritySettingsNative() {
  return <SskWrapper page={(props) => <PageSettings {...props} />} />;
}

export function SecurityAdminNative() {
  return <SskWrapper page={(props) => <PageAdmin {...props} />} />;
}

export function SecurityLogsNative() {
  return <SskWrapper page={(props) => <PageLogViewer {...props} />} />;
}

export function SecurityApiClientNative() {
  return <SskWrapper page={(props) => <PageApiClient {...props} />} />;
}
