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

const cachedUser = localStorage.getItem("user");
const initialUser: User | null = cachedUser ? JSON.parse(cachedUser) : null;

export const useApp = create<AppState>((set) => ({
  user: initialUser,
  theme: initialTheme,
  setUser: (u) => {
    if (u) {
      localStorage.setItem("user", JSON.stringify(u));
    } else {
      localStorage.removeItem("user");
    }
    set({ user: u });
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
