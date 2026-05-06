import { useEffect, useState } from "react";
import api from "../../api/client";
import { Plus, X, RefreshCw, UserCog } from "lucide-react";

const ROLES = [
  { value: "ADMIN", label: "본부장 (ADMIN)" },
  { value: "TEAM_LEAD", label: "팀장 (TEAM_LEAD)" },
  { value: "TEAM_MEMBER", label: "팀원 (TEAM_MEMBER)" },
  { value: "VIEWER", label: "조회 전용 (VIEWER)" },
];

const TEAMS = [
  { value: "", label: "(없음)" },
  { value: "SECURITY", label: "정보보호팀" },
  { value: "DEV", label: "IT개발팀" },
  { value: "OPS", label: "IT시스템기획팀" },
];

interface User {
  id: number;
  user_id: string;
  name: string;
  email?: string;
  role: string;
  team?: string | null;
  is_active: boolean;
  last_login_at?: string;
  created_at?: string;
}

export default function UserManagement() {
  const [users, setUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [error, setError] = useState("");

  function load() {
    setLoading(true);
    api.get("/users")
      .then((r) => setUsers(r.data))
      .finally(() => setLoading(false));
  }

  useEffect(() => { load(); }, []);

  return (
    <div className="space-y-4">
      <div className="flex items-end justify-between">
        <div>
          <p className="text-xs text-muted uppercase tracking-widest mb-1">시스템 관리</p>
          <h1 className="font-display font-bold text-2xl">사용자 관리</h1>
          <p className="text-muted text-sm mt-1">
            본부장만 접근 가능. RBAC 4단계 권한과 팀 소속 관리.
          </p>
        </div>
        <div className="flex gap-2">
          <button onClick={load} className="btn-ghost" disabled={loading}>
            <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
            새로고침
          </button>
          <button onClick={() => setShowCreate(true)} className="btn-primary">
            <Plus size={14} />
            사용자 추가
          </button>
        </div>
      </div>

      <div className="card overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-surface2 border-b border-border">
            <tr>
              <th className="px-3 py-2.5 text-left text-xs font-semibold text-muted uppercase tracking-wider">ID</th>
              <th className="px-3 py-2.5 text-left text-xs font-semibold text-muted uppercase tracking-wider">이름</th>
              <th className="px-3 py-2.5 text-left text-xs font-semibold text-muted uppercase tracking-wider">이메일</th>
              <th className="px-3 py-2.5 text-left text-xs font-semibold text-muted uppercase tracking-wider">역할</th>
              <th className="px-3 py-2.5 text-left text-xs font-semibold text-muted uppercase tracking-wider">팀</th>
              <th className="px-3 py-2.5 text-left text-xs font-semibold text-muted uppercase tracking-wider">상태</th>
              <th className="px-3 py-2.5 text-left text-xs font-semibold text-muted uppercase tracking-wider">마지막 로그인</th>
            </tr>
          </thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.id} className="table-row">
                <td className="px-3 py-2 font-mono text-xs">{u.user_id}</td>
                <td className="px-3 py-2 font-medium">{u.name}</td>
                <td className="px-3 py-2 text-muted">{u.email || "-"}</td>
                <td className="px-3 py-2">
                  <span className={`badge ${u.role === "ADMIN" ? "badge-red" : "badge-gray"}`}>
                    {u.role}
                  </span>
                </td>
                <td className="px-3 py-2">{u.team || "-"}</td>
                <td className="px-3 py-2">
                  {u.is_active ? (
                    <span className="badge badge-green">활성</span>
                  ) : (
                    <span className="badge badge-gray">비활성</span>
                  )}
                </td>
                <td className="px-3 py-2 text-xs text-muted">
                  {u.last_login_at ? new Date(u.last_login_at).toLocaleString("ko-KR") : "-"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {showCreate && (
        <CreateModal
          onClose={() => setShowCreate(false)}
          onCreated={() => { setShowCreate(false); load(); }}
        />
      )}
    </div>
  );
}

function CreateModal({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const [form, setForm] = useState({
    user_id: "",
    name: "",
    email: "",
    password: "",
    role: "TEAM_MEMBER",
    team: "OPS",
  });
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      await api.post("/users", { ...form, team: form.team || null });
      onCreated();
    } catch (e: any) {
      setError(e.response?.data?.detail || "생성 실패");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-6 fade-in" onClick={onClose}>
      <form
        onSubmit={submit}
        className="card w-full max-w-md p-6 space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h2 className="font-display font-semibold text-lg">사용자 추가</h2>
          <button type="button" onClick={onClose} className="text-muted">
            <X size={20} />
          </button>
        </div>

        <div>
          <label className="label">아이디 *</label>
          <input className="input" required value={form.user_id} onChange={(e) => setForm({ ...form, user_id: e.target.value })} />
        </div>
        <div>
          <label className="label">이름 *</label>
          <input className="input" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </div>
        <div>
          <label className="label">이메일</label>
          <input type="email" className="input" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
        </div>
        <div>
          <label className="label">초기 비밀번호 (8자 이상) *</label>
          <input type="password" className="input" required minLength={8} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label">역할</label>
            <select className="input" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
              {ROLES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
            </select>
          </div>
          <div>
            <label className="label">팀</label>
            <select className="input" value={form.team} onChange={(e) => setForm({ ...form, team: e.target.value })}>
              {TEAMS.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
            </select>
          </div>
        </div>

        {error && (
          <div className="text-sm text-danger bg-danger/10 px-3 py-2 rounded-md">{error}</div>
        )}

        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={onClose} className="btn-ghost">취소</button>
          <button type="submit" className="btn-primary" disabled={loading}>
            {loading ? "추가 중..." : "추가"}
          </button>
        </div>
      </form>
    </div>
  );
}
