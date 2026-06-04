/**
 * 사용자 조회 - admin only.
 *
 * v3.26.0_hotfix_020 (2026-05-14) 본부장님 본질:
 *   "사용자 관리" → "사용자 조회" 로 전환. 순수 조회 화면.
 *   - 검색(이름/아이디/이메일), 정렬(컬럼 헤더), 필터(역할/팀/상태) 강화.
 *   - "사용자 추가" 버튼 → 사용자·부서 관리(/security/admin) 로 이동.
 *     실제 등록·수정·역할 변경은 사용자·부서 관리에서 담당.
 *   - 이 화면은 읽기 전용 (편집 UI 없음).
 *
 * 역할 체계 4단계 유지: ADMIN / TEAM_LEAD / TEAM_MEMBER / VIEWER.
 */
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import api from "../../api/client";
import {
  Plus, RefreshCw, Search, ArrowUp, ArrowDown, ArrowUpDown,
} from "lucide-react";

const ROLE_LABEL: Record<string, string> = {
  ADMIN: "본부장",
  TEAM_LEAD: "팀장",
  TEAM_MEMBER: "팀원",
  VIEWER: "조회 전용",
};

const ROLE_OPTIONS = ["ADMIN", "TEAM_LEAD", "TEAM_MEMBER", "VIEWER"];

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

type SortKey = "name" | "user_id" | "role" | "team" | "last_login_at";
type SortDir = "asc" | "desc";

export default function UserManagement() {
  const nav = useNavigate();
  const [users, setUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  // 검색 / 필터 / 정렬 상태
  const [q, setQ] = useState("");
  const [roleFilter, setRoleFilter] = useState("");
  const [teamFilter, setTeamFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("name");
  const [sortDir, setSortDir] = useState<SortDir>("asc");

  function load() {
    setLoading(true);
    setError("");
    api.get("/users")
      .then((r) => setUsers(Array.isArray(r.data) ? r.data : []))
      .catch((e) => setError(e?.response?.data?.detail || "사용자 목록을 불러오지 못했습니다."))
      .finally(() => setLoading(false));
  }

  useEffect(() => { load(); }, []);

  // 팀 목록 (데이터에서 동적 추출)
  const teamList = useMemo(() => {
    const s = new Set<string>();
    users.forEach((u) => { if (u.team) s.add(u.team); });
    return Array.from(s).sort();
  }, [users]);

  // 검색 + 필터 + 정렬 적용
  const visible = useMemo(() => {
    const kw = q.trim().toLowerCase();
    let rows = users.filter((u) => {
      if (kw) {
        const hay = `${u.name} ${u.user_id} ${u.email || ""}`.toLowerCase();
        if (!hay.includes(kw)) return false;
      }
      if (roleFilter && u.role !== roleFilter) return false;
      if (teamFilter && (u.team || "") !== teamFilter) return false;
      if (statusFilter === "active" && !u.is_active) return false;
      if (statusFilter === "inactive" && u.is_active) return false;
      return true;
    });

    const dir = sortDir === "asc" ? 1 : -1;
    rows = [...rows].sort((a, b) => {
      let av: string | number = "";
      let bv: string | number = "";
      if (sortKey === "last_login_at") {
        av = a.last_login_at ? new Date(a.last_login_at).getTime() : 0;
        bv = b.last_login_at ? new Date(b.last_login_at).getTime() : 0;
      } else {
        av = (a[sortKey] || "") as string;
        bv = (b[sortKey] || "") as string;
      }
      if (av < bv) return -1 * dir;
      if (av > bv) return 1 * dir;
      return 0;
    });
    return rows;
  }, [users, q, roleFilter, teamFilter, statusFilter, sortKey, sortDir]);

  function toggleSort(key: SortKey) {
    if (sortKey === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir("asc");
    }
  }

  function SortIcon({ col }: { col: SortKey }) {
    if (sortKey !== col) return <ArrowUpDown size={11} className="text-muted/40" />;
    return sortDir === "asc"
      ? <ArrowUp size={11} className="text-brand" />
      : <ArrowDown size={11} className="text-brand" />;
  }

  function Th({ col, label }: { col: SortKey; label: string }) {
    return (
      <th
        onClick={() => toggleSort(col)}
        className="px-3 py-2.5 text-left text-xs font-semibold text-muted uppercase tracking-wider cursor-pointer select-none hover:text-text"
      >
        <span className="inline-flex items-center gap-1">{label}<SortIcon col={col} /></span>
      </th>
    );
  }

  return (
    <div className="space-y-4">
      {/* 헤더 */}
      <div className="flex items-end justify-between">
        <div>
          <p className="text-xs text-muted uppercase tracking-widest mb-1">시스템 관리</p>
          <h1 className="font-display font-bold text-2xl">사용자 조회</h1>
          <p className="text-muted text-sm mt-1">
            로그인 계정 조회 · 정렬 · 검색. 등록과 역할 변경은 사용자·부서 관리에서.
          </p>
        </div>
        <div className="flex gap-2">
          <button onClick={load} className="btn-ghost" disabled={loading}>
            <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
            새로고침
          </button>
          {/* v3.26.0_hotfix_020 - 추가는 사용자·부서 관리 화면으로 이동 */}
          <button onClick={() => nav("/security/admin")} className="btn-primary">
            <Plus size={14} />
            사용자 추가
          </button>
        </div>
      </div>

      {/* 검색 + 필터 바 */}
      <div className="card p-3 flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[200px]">
          <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="이름 · 아이디 · 이메일 검색"
            className="input w-full pl-8"
          />
        </div>
        <select className="input w-auto" value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)}>
          <option value="">역할 전체</option>
          {ROLE_OPTIONS.map((r) => (
            <option key={r} value={r}>{ROLE_LABEL[r]} ({r})</option>
          ))}
        </select>
        <select className="input w-auto" value={teamFilter} onChange={(e) => setTeamFilter(e.target.value)}>
          <option value="">팀 전체</option>
          {teamList.map((t) => (
            <option key={t} value={t}>{t}</option>
          ))}
        </select>
        <select className="input w-auto" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
          <option value="">상태 전체</option>
          <option value="active">활성</option>
          <option value="inactive">비활성</option>
        </select>
        {(q || roleFilter || teamFilter || statusFilter) && (
          <button
            onClick={() => { setQ(""); setRoleFilter(""); setTeamFilter(""); setStatusFilter(""); }}
            className="btn-ghost text-xs"
          >
            초기화
          </button>
        )}
      </div>

      {/* 건수 */}
      <div className="text-xs text-muted px-1">
        총 {users.length}명
        {visible.length !== users.length && <span> · 조회 {visible.length}명</span>}
      </div>

      {error && (
        <div className="text-sm text-danger bg-danger/10 px-3 py-2 rounded-md">{error}</div>
      )}

      {/* 테이블 */}
      <div className="card overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-surface2 border-b border-border">
            <tr>
              <Th col="user_id" label="아이디" />
              <Th col="name" label="이름" />
              <th className="px-3 py-2.5 text-left text-xs font-semibold text-muted uppercase tracking-wider">이메일</th>
              <Th col="role" label="역할" />
              <Th col="team" label="팀" />
              <th className="px-3 py-2.5 text-left text-xs font-semibold text-muted uppercase tracking-wider">상태</th>
              <Th col="last_login_at" label="마지막 로그인" />
            </tr>
          </thead>
          <tbody>
            {visible.map((u) => (
              <tr key={u.id} className="table-row">
                <td className="px-3 py-2 font-mono text-xs">{u.user_id}</td>
                <td className="px-3 py-2 font-medium">{u.name}</td>
                <td className="px-3 py-2 text-muted">{u.email || "-"}</td>
                <td className="px-3 py-2">
                  <span className={`badge ${u.role === "ADMIN" ? "badge-red" : "badge-gray"}`}>
                    {ROLE_LABEL[u.role] || u.role}
                  </span>
                </td>
                <td className="px-3 py-2">{u.team || "-"}</td>
                <td className="px-3 py-2">
                  {u.is_active
                    ? <span className="badge badge-green">활성</span>
                    : <span className="badge badge-gray">비활성</span>}
                </td>
                <td className="px-3 py-2 text-xs text-muted">
                  {u.last_login_at ? new Date(u.last_login_at).toLocaleString("ko-KR") : "-"}
                </td>
              </tr>
            ))}
            {!loading && visible.length === 0 && (
              <tr>
                <td colSpan={7} className="px-3 py-8 text-center text-muted text-sm">
                  {users.length === 0 ? "사용자가 없습니다." : "조건에 맞는 사용자가 없습니다."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
