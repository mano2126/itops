import { useState, useEffect, useRef } from "react";
import { NavLink, Outlet, useNavigate, useLocation, Link } from "react-router-dom";
import { useApp, Theme } from "../store";
import api from "../api/client";
import {
  LayoutDashboard, ShieldCheck, Code2, Server, AlertTriangle,
  Network, Upload, Users, FileText, LogOut, Palette, ChevronDown, ChevronRight,
  PanelLeftClose, PanelLeftOpen,
  HardDrive, ClipboardList, Bug, Activity, Search, Bell, Settings, BookOpen,
  Database, Globe, FileSearch, ShieldAlert, BarChart3, ScrollText, UserCog,
  Terminal, Wand2,
} from "lucide-react";

const themes: { value: Theme; label: string; color: string }[] = [
  { value: "capital", label: "Capital Red", color: "#C41E3A" },
  { value: "paran", label: "Paran", color: "#2563EB" },
  { value: "dark", label: "Dark", color: "#0E1116" },
  { value: "clean", label: "Clean", color: "#171717" },
];

// ============================================================
// NavItem - 메뉴 항목 (실제 클릭 가능한 leaf 노드)
//
// 들여쓰기 단계:
//   indent 1 = L2 단독 항목 (예: "보안 시작", "대시보드")
//              padding-left 32px, 12px 폰트
//   indent 2 = L3 그룹 안 항목 (예: "자산 등록", "자산 점검")
//              padding-left 44px, 11.5px 폰트, 좌측 연결선 표시
//
// Active 상태:
//   - 좌측 3px brand 막대 (시각 앵커)
//   - 옅은 brand 배경 (4% opacity)
//   - 텍스트 brand 색상 + semibold
//
// Hover: 옅은 surface2 배경 (active 아닐 때만)
// ============================================================
// ============================================================
// 단정한 트리 메뉴 (v0.83 재설계)
// - 단일 색상 (도메인별 색 제거)
// - 깔끔한 들여쓰기 + chevron
// - 좌측 가이드 라인 (트리 정렬용)
// - active = brand bar + 옅은 배경
// ============================================================

// 트리 가이드 라인 - 들여쓰기마다 좌측 1px 회색 라인
function TreeGuides({ depth }: { depth: number }) {
  if (depth === 0) return null;
  return (
    <>
      {Array.from({ length: depth }).map((_, i) => (
        <span
          key={i}
          className="absolute top-0 bottom-0 w-px bg-border/50"
          style={{ left: 14 + i * 28 + 5 }}
          aria-hidden
        />
      ))}
    </>
  );
}

// 트리 leaf (실제 메뉴 항목)
function TreeLeaf({
  to, icon: Icon, label, end, depth = 0, highlight = false,
}: {
  to: string; icon?: any; label: string; end?: boolean; depth?: number; highlight?: boolean;
}) {
  // v0.96 - 자식 글자가 부모 글자 시작 위치 바로 아래에 오도록
  // 부모 paddingLeft(14) + chevron(11) + gap(8) + icon(12) + gap(8) = 53
  // depth 1부터는 부모 글자 위치(53)를 시작점으로 + 자식의 chevron/icon이 또 차지
  // → 들여쓰기 단위는 더 크게 (28~30px)
  const paddingLeft = depth === 0 ? 14 : 14 + depth * 28;
  
  return (
    <NavLink
      to={to}
      end={end}
      className={({ isActive }) =>
        `relative flex items-center gap-2 py-[5px] pr-2 text-[12px] transition-colors ${
          isActive
            ? "bg-brand/[0.08] text-brand"
            : "text-text/85 hover:bg-surface2 hover:text-text"
        } ${highlight ? "nav-blink" : ""}`
      }
      style={{ paddingLeft }}
    >
      {({ isActive }) => (
        <>
          <TreeGuides depth={depth} />
          {isActive && (
            <span className="absolute left-0 top-0 bottom-0 w-[3px] bg-brand" aria-hidden />
          )}
          {Icon && (
            <Icon size={12} className={`relative flex-shrink-0 ${isActive ? "text-brand" : "text-muted"}`} />
          )}
          <span className={`relative flex-1 truncate leading-tight ${isActive ? "font-semibold" : ""}`}>
            {label}
          </span>
          {/* v0.95 - 선택 메뉴 우측 톱니바퀴 회전 */}
          {isActive && (
            <Settings size={11} className="relative flex-shrink-0 text-brand nav-spin" aria-hidden />
          )}
        </>
      )}
    </NavLink>
  );
}

// 트리 분기 (펼침/접힘) - 단정한 한 줄 + chevron
function TreeBranch({
  title, icon: Icon, depth = 0, defaultOpen = false, autoOpen = false, children,
}: {
  title: string; icon?: any; depth?: number; defaultOpen?: boolean; autoOpen?: boolean;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen || autoOpen);
  const wasAutoOpen = useRef(autoOpen);
  
  useEffect(() => {
    if (autoOpen && !wasAutoOpen.current) setOpen(true);
    wasAutoOpen.current = autoOpen;
  }, [autoOpen]);
  
  const paddingLeft = depth === 0 ? 14 : 14 + depth * 28;  // v0.96 - 자식 글자가 부모 글자 아래에
  
  return (
    <div>
      <button
        onClick={() => setOpen(o => !o)}
        className="relative w-full flex items-center gap-2 py-[5px] pr-2 text-[12px] text-text/85 hover:bg-surface2 hover:text-text transition-colors"
        style={{ paddingLeft }}
      >
        <TreeGuides depth={depth} />
        <ChevronRight
          size={11}
          className={`relative flex-shrink-0 text-muted transition-transform ${open ? "rotate-90" : ""}`}
        />
        {Icon && <Icon size={12} className="relative flex-shrink-0 text-muted" />}
        <span className="relative flex-1 truncate leading-tight text-left">{title}</span>
      </button>
      {open && <div>{children}</div>}
    </div>
  );
}

// ============================================================
// 메인 레이아웃
// ============================================================
export default function MainLayout() {
  const nav = useNavigate();
  const location = useLocation();
  const { user, theme, setTheme, logout } = useApp();
  const [showThemeMenu, setShowThemeMenu] = useState(false);
  const [showUserMenu, setShowUserMenu] = useState(false);

  // 현재 경로별로 어느 도메인에 속하는지 — 자동 펼침 신호
  const path = location.pathname;
  const inOps      = path.startsWith("/ops");
  const inSecurity = path === "/security" || path.startsWith("/security/");
  // v3.26.0_hotfix_025 - 디버그 사전·데이터 모델은 시스템 관리로 이동.
  // 해당 경로(/dev/debug-dict, /dev/data-models)에서는 IT개발이 아니라
  // 시스템 관리가 열려야 하므로 inDev 에서 제외한다.
  const inDev      = (path === "/dev" || path.startsWith("/dev/"))
                     && !path.startsWith("/dev/debug-dict")
                     && !path.startsWith("/dev/data-models");
  const inAdmin    = path.startsWith("/admin");
  const inAssets   = path.startsWith("/ops/assets") || path === "/ops/circuits" || path === "/ops/eos";

  // 정보보호 도메인 펼침 시 "보안점검시작" 메뉴를 5초 깜박임 (사용자 시선 유도)
  const [highlightSecurity, setHighlightSecurity] = useState(false);
  const prevInSecurity = useRef(inSecurity);
  useEffect(() => {
    // 정보보호 영역 밖 → 안으로 처음 진입했고 아직 보안점검시작 화면이 아닐 때만 깜박임
    if (inSecurity && !prevInSecurity.current && path !== "/security") {
      // 정보보호 다른 메뉴로 진입 → 보안점검시작을 강조해서 보여줌
    }
    prevInSecurity.current = inSecurity;
  }, [inSecurity, path]);

  // 사이드바 표시 상태
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(() => {
    const saved = localStorage.getItem("sidebarOpen");
    return saved === null ? true : saved === "true";
  });

  useEffect(() => {
    localStorage.setItem("sidebarOpen", String(sidebarOpen));
  }, [sidebarOpen]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "b") {
        e.preventDefault();
        setSidebarOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  async function handleLogout() {
    try { await api.post("/auth/logout"); } catch {}
    logout();
    nav("/login");
  }

  // v3.26.0_hotfix_025 - 본부장님 지시: 당분간(개발·테스트 단계) 로그인한
  // 모든 사용자가 모든 메뉴를 볼 수 있도록 임시로 전체 ADMIN 처리.
  // ※ 운영 전환 시 아래 한 줄을 원래대로 복원:
  //    const isAdmin = user?.role === "ADMIN";
  // DB 의 사용자 role 값은 건드리지 않음 - 메뉴 표시만 임시 개방.
  const isAdmin = true;
  const currentTheme = themes.find((t) => t.value === theme)!;

  return (
    <div className="flex h-screen bg-bg">
      {/* ===== 좌측 사이드바 ===== */}
      {sidebarOpen && (
        <aside className="w-56 bg-surface border-r border-border flex flex-col flex-shrink-0">

          {/* ── 로고 영역 (시스템 전체) ── */}
          <div className="px-3 py-3 border-b border-border flex items-center gap-2 flex-shrink-0">
            <Link
              to="/dashboard"
              className="flex items-center gap-2 flex-1 hover:opacity-80 transition-opacity"
              title="메인 대시보드로 이동"
            >
              <div className="w-9 h-9 rounded bg-brand text-white flex items-center justify-center font-display font-bold text-xs flex-shrink-0">
                L-One
              </div>
              <div className="leading-tight overflow-hidden">
                <div className="font-display font-bold text-xs truncate">Lotte Capital IT Ops</div>
                <div className="text-[10px] text-muted">통합운영 플랫폼</div>
              </div>
            </Link>
            <button
              onClick={() => setSidebarOpen(false)}
              className="btn-icon flex-shrink-0"
              title="메뉴 숨기기 (Ctrl+B)"
            >
              <PanelLeftClose size={14} />
            </button>
          </div>

          {/* ── 메뉴 영역 (v0.83 단정한 트리) ── */}
          <nav className="flex-1 overflow-y-auto py-2">

            {/* 대시보드 */}
            <TreeLeaf to="/" end icon={LayoutDashboard} label="대시보드" depth={0} />

            {/* IT시스템기획 */}
            <TreeBranch title="IT시스템기획" icon={Server} depth={0} autoOpen={inOps}>
              <TreeLeaf to="/ops" end icon={LayoutDashboard} label="대시보드" depth={1} />
              <TreeBranch title="자산관리" icon={HardDrive} depth={1} autoOpen={inAssets}>
                <TreeLeaf to="/ops/assets/dashboard" icon={LayoutDashboard} label="자산 대시보드" depth={2} />
                <TreeLeaf to="/ops/assets" end icon={Server} label="서버/네트워크/스토리지" depth={2} />
                <TreeLeaf to="/ops/assets/rackmap" icon={HardDrive} label="전산실 실장도" depth={2} />  {/* v3.26.3_hotfix_040 */}
                <TreeLeaf to="/ops/circuits" icon={Network} label="회선" depth={2} />
                <TreeLeaf to="/ops/eos" icon={AlertTriangle} label="EOS 알람" depth={2} />
                <TreeLeaf to="/ops/import" icon={Upload} label="엑셀 import" depth={2} />
              </TreeBranch>
              <TreeLeaf to="/ops/planning" icon={ClipboardList} label="기획업무 관리" depth={1} />
            </TreeBranch>

            {/* 정보보호 */}
            <TreeBranch title="정보보호" icon={ShieldCheck} depth={0} autoOpen={inSecurity}>
              <TreeLeaf to="/security" end icon={ShieldCheck} label="보안점검시작" depth={1} highlight={highlightSecurity} />
              <TreeLeaf to="/security/dashboard" icon={LayoutDashboard} label="대시보드" depth={1} />
              
              <TreeBranch title="자산 관리" icon={HardDrive} depth={1}
                autoOpen={path === "/security/upload" || path === "/security/assets"}>
                <TreeLeaf to="/security/upload" icon={Upload} label="자산 등록" depth={2} />
                <TreeLeaf to="/security/assets" icon={Server} label="자산 목록" depth={2} />
              </TreeBranch>
              
              <TreeBranch title="점검" icon={Activity} depth={1}
                autoOpen={path === "/security/scan" || path === "/security/findings" || path === "/security/history"}>
                <TreeLeaf to="/security/scan" icon={Activity} label="자산 점검" depth={2} />
                <TreeLeaf to="/security/findings" icon={ShieldAlert} label="취약점 관리" depth={2} />
                <TreeLeaf to="/security/history" icon={FileSearch} label="점검 이력" depth={2} />
              </TreeBranch>
              
              <TreeBranch title="인텔리전스" icon={Globe} depth={1}
                autoOpen={path === "/security/threat" || path === "/security/library" || path === "/security/cve"}>
                <TreeLeaf to="/security/threat" icon={Globe} label="위협 인텔" depth={2} />
                <TreeLeaf to="/security/cve" icon={ShieldAlert} label="CVE 검색" depth={2} />
                <TreeLeaf to="/security/library" icon={BookOpen} label="점검 라이브러리" depth={2} />
              </TreeBranch>
              
              <TreeBranch title="리포트" icon={BarChart3} depth={1}
                autoOpen={path === "/security/compliance" || path === "/security/reports" || path === "/security/notify"}>
                <TreeLeaf to="/security/compliance" icon={ShieldCheck} label="컴플라이언스" depth={2} />
                <TreeLeaf to="/security/reports" icon={FileText} label="리포트 생성" depth={2} />
                <TreeLeaf to="/security/notify" icon={Bell} label="알림 설정" depth={2} />
              </TreeBranch>
              
              <TreeBranch title="시스템" icon={Settings} depth={1}
                autoOpen={path === "/security/alerts" || path === "/security/settings" || path === "/security/logs" || path === "/security/apiclient"}>
                <TreeLeaf to="/security/alerts" icon={Bell} label="알림" depth={2} />
                <TreeLeaf to="/security/settings" icon={Settings} label="시스템 설정" depth={2} />
                {/* v3.26.0_hotfix_016 - "사용자/본부/부서 관리" 는 시스템 관리 대메뉴로 이동 */}
                <TreeLeaf to="/security/logs" icon={ScrollText} label="SSK 로그" depth={2} />
                <TreeLeaf to="/security/apiclient" icon={Terminal} label="API 클라이언트" depth={2} />
              </TreeBranch>
            </TreeBranch>

            {/* IT개발 */}
            <TreeBranch title="IT개발" icon={Code2} depth={0} autoOpen={inDev}>
              <TreeLeaf to="/dev" end icon={LayoutDashboard} label="대시보드" depth={1} />
              {/* v3.26.0_hotfix_025 - Debug 진행 브랜치 해체: 디버그 사전이
                  시스템 관리로 이동하여 하위가 1개뿐 → 로그분석하기를 leaf 로 */}
              <TreeLeaf to="/dev/debug" icon={Bug} label="로그분석하기" depth={1} />
              {/* v3.26.0_hotfix_023 - 개발자용 Query 튜너 */}
              <TreeLeaf to="/dev/query-tuner" icon={Wand2} label="Query 튜너" depth={1} />
            </TreeBranch>

            {/* 시스템 관리 (관리자만) */}
            {isAdmin && (
              <TreeBranch title="시스템 관리" icon={Users} depth={0}
                autoOpen={inAdmin || path === "/security/admin"
                  || path.startsWith("/dev/debug-dict")
                  || path.startsWith("/dev/data-models")}>
                {/* v3.26.0_hotfix_020 - "사용자 관리" → "사용자 조회" (순수 조회 화면) */}
                <TreeLeaf to="/admin/users" icon={Users} label="사용자 조회" depth={1} />
                {/* v3.26.0_hotfix_016 - 정보보호에서 이동: 사용자·부서 관리 */}
                <TreeLeaf to="/security/admin" icon={UserCog} label="사용자·부서 관리" depth={1} />
                <TreeLeaf to="/admin/audit" icon={FileText} label="감사 로그" depth={1} />
                <TreeLeaf to="/admin/logs" icon={ScrollText} label="시스템 로그" depth={1} />
                {/* v3.26.0_hotfix_016 - "시스템 설정" → "공통 설정" 으로 이름 변경 */}
                <TreeLeaf to="/admin/system-settings" icon={Settings} label="공통 설정" depth={1} />
                {/* v3.26.0_hotfix_025 - IT개발에서 이동: 디버그 사전 */}
                <TreeLeaf to="/dev/debug-dict" icon={BookOpen} label="디버그 사전" depth={1} />
                {/* v3.26.0_hotfix_025 - IT개발에서 이동: 데이터 모델 */}
                <TreeBranch title="데이터 모델" icon={Database} depth={1}
                  autoOpen={path.startsWith("/dev/data-models")}>
                  <TreeLeaf to="/dev/data-models/list" icon={Database} label="테이블 카탈로그" depth={2} />
                  <TreeLeaf to="/dev/data-models/import" icon={Upload} label="엑셀 업로드" depth={2} />
                </TreeBranch>
              </TreeBranch>
            )}

            <div className="mt-2 pt-2 border-t border-border/60">
              <TreeLeaf to="/dashboard" end icon={LayoutDashboard} label="전체 대시보드" depth={0} />
            </div>
          </nav>

          {/* ── 하단: 테마 + 사용자 ── */}
          <div className="border-t border-border p-2 space-y-1 flex-shrink-0">
            <div className="relative">
              <button onClick={() => setShowThemeMenu(!showThemeMenu)}
                className="w-full flex items-center gap-2 px-2 py-1.5 rounded text-[11px] text-muted hover:bg-surface2 hover:text-text">
                <Palette size={12} />
                <span className="flex-1 text-left">{currentTheme.label}</span>
                <span className="w-2.5 h-2.5 rounded border border-border"
                  style={{ background: currentTheme.color }} />
              </button>
              {showThemeMenu && (
                <div className="absolute bottom-full left-0 right-0 mb-1 card p-1 fade-in z-10">
                  {themes.map((t) => (
                    <button key={t.value}
                      onClick={() => { setTheme(t.value); setShowThemeMenu(false); }}
                      className={`w-full flex items-center gap-2 px-2 py-1 rounded text-[11px] ${
                        theme === t.value ? "bg-surface2" : "hover:bg-surface2"
                      }`}>
                      <span className="w-2.5 h-2.5 rounded border border-border"
                        style={{ background: t.color }} />
                      {t.label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="relative">
              <button onClick={() => setShowUserMenu(!showUserMenu)}
                className="w-full flex items-center gap-2 px-2 py-1.5 rounded hover:bg-surface2">
                <div className="w-6 h-6 rounded-full bg-brand text-white flex items-center justify-center text-[10px] font-bold flex-shrink-0">
                  {user?.name?.charAt(0) || "?"}
                </div>
                <div className="flex-1 text-left leading-tight overflow-hidden">
                  <div className="text-[11px] font-medium truncate">{user?.name}</div>
                  <div className="text-[9px] text-muted truncate">
                    {user?.role === "ADMIN" ? "본부장" :
                     user?.role === "TEAM_LEAD" ? "팀장" :
                     user?.role === "TEAM_MEMBER" ? "팀원" : "조회"}
                    {user?.team && ` · ${user.team}`}
                  </div>
                </div>
                <ChevronDown size={12} className="text-muted" />
              </button>
              {showUserMenu && (
                <div className="absolute bottom-full left-0 right-0 mb-1 card p-1 fade-in z-10">
                  <button onClick={handleLogout}
                    className="w-full flex items-center gap-2 px-2 py-1.5 rounded text-[11px] hover:bg-surface2 text-danger">
                    <LogOut size={12} />로그아웃
                  </button>
                </div>
              )}
            </div>
          </div>
        </aside>
      )}

      {/* ===== 본문 ===== */}
      <main className="flex-1 overflow-y-auto relative">
        {!sidebarOpen && (
          <div className="sticky top-0 z-20 bg-bg border-b border-border px-3 py-2 flex items-center gap-2">
            <button
              onClick={() => setSidebarOpen(true)}
              className="btn-icon flex-shrink-0"
              title="메뉴 펼치기 (Ctrl+B)"
            >
              <PanelLeftOpen size={14} />
            </button>
            <Link
              to="/dashboard"
              className="flex items-center gap-2 hover:opacity-80"
              title="메인 대시보드로 이동"
            >
              <div className="w-7 h-7 rounded bg-brand text-white flex items-center justify-center font-display font-bold text-[10px]">
                L-One
              </div>
              <span className="font-display font-bold text-xs">Lotte Capital IT Ops</span>
            </Link>
          </div>
        )}

        <div className="px-4 py-4 max-w-[1800px] mx-auto fade-in">
          <Outlet />
        </div>
      </main>
    </div>
  );
}
