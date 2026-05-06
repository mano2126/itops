import { useState, FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { useApp, Theme } from "../store";
import api from "../api/client";
import { Lock, User as UserIcon, Palette } from "lucide-react";

const themes: { value: Theme; label: string; description: string }[] = [
  { value: "capital", label: "Capital Red", description: "롯데 빨강 (기본)" },
  { value: "paran", label: "Paran", description: "파랑 - 안정감" },
  { value: "dark", label: "Dark", description: "다크 - 운영도구" },
  { value: "clean", label: "Clean", description: "흑백 미니멀" },
];

export default function Login() {
  const nav = useNavigate();
  const { setUser, theme, setTheme } = useApp();
  const [userId, setUserId] = useState("admin");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [showThemes, setShowThemes] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const formData = new URLSearchParams();
      formData.append("username", userId);
      formData.append("password", password);
      const { data } = await api.post("/auth/login", formData, {
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
      });
      localStorage.setItem("token", data.access_token);
      setUser(data.user);
      nav("/dashboard");
    } catch (err: any) {
      setError(err.response?.data?.detail || "로그인 실패");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen login-bg flex items-center justify-center p-6">
      {/* 우상단 테마 토글 */}
      <div className="absolute top-6 right-6">
        <button
          className="btn-ghost"
          onClick={() => setShowThemes(!showThemes)}
        >
          <Palette size={16} />
          테마
        </button>
        {showThemes && (
          <div className="mt-2 card p-2 w-56 absolute right-0 fade-in z-10">
            {themes.map((t) => (
              <button
                key={t.value}
                onClick={() => setTheme(t.value)}
                className={`w-full text-left px-3 py-2 rounded-md text-sm hover:bg-surface2 ${
                  theme === t.value ? "bg-surface2" : ""
                }`}
              >
                <div className="flex items-center gap-2">
                  <span
                    className="w-3 h-3 rounded-full border border-border"
                    style={{
                      background:
                        t.value === "capital" ? "#C41E3A" :
                        t.value === "paran"   ? "#2563EB" :
                        t.value === "dark"    ? "#0E1116" : "#171717",
                    }}
                  />
                  <div>
                    <div className="font-medium">{t.label}</div>
                    <div className="text-xs text-muted">{t.description}</div>
                  </div>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="w-full max-w-md fade-in">
        {/* 헤더 */}
        <div className="text-center mb-10">
          <div className="inline-flex items-center gap-3 mb-4">
            <div className="w-11 h-11 rounded-lg bg-brand text-white flex items-center justify-center font-display font-bold text-xl">
              L1
            </div>
            <div className="text-left">
              <div className="font-display font-bold text-2xl tracking-tight">
                L-ONE ITOps
              </div>
              <div className="text-xs text-muted -mt-0.5">
                Lotte Capital · IT 통합운영 플랫폼
              </div>
            </div>
          </div>
          <p className="text-sm text-muted mt-2">
            정보보호 · IT개발 · IT시스템기획 통합 운영 도구
          </p>
        </div>

        {/* 로그인 카드 */}
        <form onSubmit={handleSubmit} className="card p-8">
          <h2 className="font-display font-semibold text-lg mb-6">로그인</h2>

          <div className="mb-4">
            <label className="label">아이디</label>
            <div className="relative">
              <UserIcon
                size={16}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-muted"
              />
              <input
                type="text"
                className="input pl-10"
                value={userId}
                onChange={(e) => setUserId(e.target.value)}
                autoFocus
                required
              />
            </div>
          </div>

          <div className="mb-6">
            <label className="label">비밀번호</label>
            <div className="relative">
              <Lock
                size={16}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-muted"
              />
              <input
                type="password"
                className="input pl-10"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
            </div>
          </div>

          {error && (
            <div className="mb-4 px-3 py-2 rounded-md text-sm bg-danger/10 text-danger border border-danger/30">
              {error}
            </div>
          )}

          <button
            type="submit"
            className="btn-primary w-full"
            disabled={loading}
          >
            {loading ? "확인 중..." : "로그인"}
          </button>
        </form>

        <p className="text-center text-xs text-muted mt-6">
          최초 관리자 : <span className="font-mono">admin / Admin@2026!</span>
          <br />
          로그인 후 즉시 비밀번호를 변경하세요.
        </p>
      </div>
    </div>
  );
}
