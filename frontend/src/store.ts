import { create } from "zustand";

export type Theme = "capital" | "paran" | "dark" | "clean";

export interface User {
  id: number;
  user_id: string;
  name: string;
  email?: string;
  role: "ADMIN" | "TEAM_LEAD" | "TEAM_MEMBER" | "VIEWER";
  team?: "SECURITY" | "DEV" | "OPS" | null;
  is_active: boolean;
}

interface AppState {
  user: User | null;
  theme: Theme;
  setUser: (u: User | null) => void;
  setTheme: (t: Theme) => void;
  logout: () => void;
}

const initialTheme: Theme =
  (localStorage.getItem("theme") as Theme) || "capital";

// ────────────────────────────────────────────────────────────
// v3.26.0_hotfix_031 - 개발/테스트 단계: 전체 ADMIN.
//   본부장님 지시: 개발 중 모든 사용자에게 관리자 권한.
//   SystemSettings 등 화면 곳곳이 user.role === "ADMIN" 을
//   직접 검사하므로, store 에 저장되는 user.role 을 한 곳에서
//   ADMIN 으로 덮으면 모든 role 가드가 일괄 통과한다.
//   (각 화면 소스는 건드리지 않음 - DB 값도 건드리지 않음)
//
//   ※ 운영 전환 시: DEV_FORCE_ADMIN = false 로 바꾸면 끝.
// ────────────────────────────────────────────────────────────
const DEV_FORCE_ADMIN = true;

function applyDevAdmin(u: User | null): User | null {
  if (u && DEV_FORCE_ADMIN) {
    return { ...u, role: "ADMIN" };
  }
  return u;
}

const cachedUser = localStorage.getItem("user");
const initialUser: User | null = applyDevAdmin(
  cachedUser ? JSON.parse(cachedUser) : null
);

export const useApp = create<AppState>((set) => ({
  user: initialUser,
  theme: initialTheme,
  setUser: (u) => {
    // v3.26.0_hotfix_031 - 저장 시 role 을 ADMIN 으로 (개발 단계)
    const finalUser = applyDevAdmin(u);
    if (finalUser) {
      localStorage.setItem("user", JSON.stringify(finalUser));
    } else {
      localStorage.removeItem("user");
    }
    set({ user: finalUser });
  },
  setTheme: (t) => {
    localStorage.setItem("theme", t);
    document.documentElement.setAttribute("data-theme", t);
    set({ theme: t });
  },
  logout: () => {
    localStorage.removeItem("token");
    localStorage.removeItem("user");
    set({ user: null });
  },
}));

// 초기 테마 적용
document.documentElement.setAttribute("data-theme", initialTheme);
