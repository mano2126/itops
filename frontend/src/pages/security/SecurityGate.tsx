/**
 * SecurityGate - 보안 점검 진입 게이트 (이름 입력)
 *
 * SSK 원본 PageGate.jsx 로직 보존 + itops 스타일.
 * MainLayout 안에서 본문으로 직접 렌더되며, 이름 입력 후 /security/dashboard로 이동.
 *
 * 이미 ssk_current_user 가 저장돼있으면 자동으로 dashboard로 리다이렉트.
 */
import { useState, useEffect, useRef, useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { ShieldCheck, ChevronRight, ChevronLeft, Check, AlertCircle, User, Building2 } from "lucide-react";
import { useApp } from "../../store";

const API_BASE = (() => {
  const h = window.location.hostname;
  return (h === "localhost" || h === "127.0.0.1") ? "http://localhost:8000" : `http://${h}:8000`;
})();

interface UserRec {
  id?: number | string;
  name: string;
  division?: string;
  dept?: string;
  role?: string;
}

function loadLocalUsers(): UserRec[] {
  try { return JSON.parse(localStorage.getItem("ssk_users") || "[]"); } catch { return []; }
}

export default function SecurityGate() {
  const navigate = useNavigate();
  const { user: itopsUser } = useApp();

  // 이미 SSK 사용자 등록돼있으면 바로 대시보드로
  useEffect(() => {
    try {
      const sskUser = JSON.parse(localStorage.getItem("ssk_current_user") || "null");
      if (sskUser?.name) {
        navigate("/security/dashboard", { replace: true });
      }
    } catch {}
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const defaultName = itopsUser?.name || "";
  const [step, setStep] = useState<"name" | "info">("name");
  const [name, setName] = useState(defaultName);
  const [division, setDivision] = useState("");
  const [dept, setDept] = useState("");
  const [divDirect, setDivDirect] = useState(false);
  const [deptDirect, setDeptDirect] = useState(false);
  const [foundUser, setFoundUser] = useState<UserRec | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);

  // 사용자 목록: 백엔드 + localStorage 병합
  const [users, setUsers] = useState<UserRec[]>(loadLocalUsers);

  useEffect(() => { nameRef.current?.focus(); }, []);

  useEffect(() => {
    fetch(`${API_BASE}/api/system-users`)
      .then(r => r.json())
      .then((dbUsers: UserRec[]) => {
        if (!Array.isArray(dbUsers)) return;
        const local = loadLocalUsers();
        const merged: UserRec[] = [...dbUsers];
        for (const lu of local) {
          if (!merged.find(u => u.name?.trim() === lu.name?.trim())) {
            merged.push(lu);
          }
        }
        setUsers(merged);
      })
      .catch(() => {/* 백엔드 못 붙어도 local만 사용 */});
  }, []);

  const uniqDivs = useMemo(() =>
    Array.from(new Set(users.map(u => (u.division || "").trim()).filter(Boolean))).sort(),
    [users]);
  const uniqDepts = useMemo(() =>
    Array.from(new Set(users.map(u => (u.dept || "").trim()).filter(Boolean))).sort(),
    [users]);

  // ─ Step 1: 이름 입력 → Step 2로
  function handleNameSubmit() {
    if (!name.trim()) { setError("이름을 입력하세요"); return; }
    setError("");

    const found = users.find(u => u.name?.trim() === name.trim());
    setFoundUser(found || null);

    if (found) {
      const divVal = (found.division || "").trim();
      const deptVal = (found.dept || "").trim();
      setDivision(divVal);
      setDept(deptVal);
      setDivDirect(!!divVal && !uniqDivs.includes(divVal));
      setDeptDirect(!!deptVal && !uniqDepts.includes(deptVal));
    } else {
      setDivision(""); setDept("");
      setDivDirect(false); setDeptDirect(false);
    }
    setStep("info");
  }

  // ─ Step 2: 부서 입력 → 백엔드 저장 + onEnter
  function handleInfoSubmit() {
    if (!dept.trim() && !division.trim()) { setError("본부 또는 부서를 입력하세요"); return; }
    setError("");
    setSaving(true);

    const finalDiv = division.trim();
    const finalDept = dept.trim();

    // localStorage 저장
    const latest = loadLocalUsers();
    let updated: UserRec[];
    if (foundUser) {
      updated = latest.map(u =>
        u.name?.trim() === name.trim() ? { ...u, division: finalDiv, dept: finalDept } : u
      );
      if (!updated.find(u => u.name?.trim() === name.trim())) {
        updated.push({ id: Date.now(), name: name.trim(), division: finalDiv, dept: finalDept });
      }
    } else {
      updated = [...latest, {
        id: Date.now(), name: name.trim(),
        division: finalDiv, dept: finalDept, role: "user",
      }];
    }
    localStorage.setItem("ssk_users", JSON.stringify(updated));

    // 백엔드 DB에도 저장 (비동기, 실패해도 진행)
    fetch(`${API_BASE}/api/system-users`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: name.trim(), division: finalDiv, dept: finalDept }),
    }).catch(() => {/* ignore */});

    // ssk_current_user 저장 + 대시보드로 이동
    const me = {
      name: name.trim(),
      division: finalDiv,
      dept: finalDept,
      loginAt: new Date().toISOString(),
    };
    localStorage.setItem("ssk_current_user", JSON.stringify(me));

    setTimeout(() => {
      navigate("/security/dashboard");
    }, 200);
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === "Enter") {
      e.preventDefault();
      if (step === "name" && name.trim()) handleNameSubmit();
      else if (step === "info") handleInfoSubmit();
    }
  }

  return (
    <div className="min-h-[calc(100vh-100px)] flex items-center justify-center">
      <div className="w-full max-w-md">
        {/* 헤더 */}
        <div className="text-center mb-6">
          <div className="inline-flex w-14 h-14 rounded-full bg-brand/10 items-center justify-center mb-3">
            <ShieldCheck size={28} className="text-brand" />
          </div>
          <h1 className="font-display font-bold text-xl">보안 점검 시스템</h1>
          <p className="text-xs text-muted mt-1">SecurityScanKit · 자산 점검 도구</p>
        </div>

        {/* 진행 인디케이터 */}
        <div className="flex items-center justify-center gap-1 mb-5">
          <StepDot n={1} label="이름" active={step === "name"} done={step === "info"} />
          <div className={`h-px w-8 ${step === "info" ? "bg-brand" : "bg-border"}`} />
          <StepDot n={2} label="소속" active={step === "info"} done={false} />
          <div className="h-px w-8 bg-border" />
          <StepDot n={3} label="시작" active={false} done={false} />
        </div>

        {/* 카드 */}
        <div className="bg-surface border border-border rounded-lg p-5 shadow-sm">
          {step === "name" && (
            <>
              <div className="flex items-center gap-2 mb-3">
                <User size={14} className="text-brand" />
                <span className="text-sm font-semibold">이름을 입력해주세요</span>
              </div>
              <input
                ref={nameRef}
                type="text"
                value={name}
                onChange={e => setName(e.target.value)}
                onKeyDown={onKeyDown}
                placeholder="홍길동"
                className="input"
                autoComplete="name"
              />
              {defaultName && name === defaultName && (
                <p className="text-[10px] text-muted mt-1.5">
                  💡 itops 로그인 사용자명을 자동 입력했습니다
                </p>
              )}
              {error && (
                <p className="text-xs text-danger mt-2 flex items-center gap-1">
                  <AlertCircle size={11} /> {error}
                </p>
              )}
              <button
                onClick={handleNameSubmit}
                disabled={!name.trim()}
                className="btn-primary w-full mt-4"
              >
                다음 <ChevronRight size={12} />
              </button>
            </>
          )}

          {step === "info" && (
            <>
              <div className="flex items-center gap-2 mb-3">
                <Building2 size={14} className="text-brand" />
                <span className="text-sm font-semibold">소속을 입력해주세요</span>
              </div>

              {/* 본부 */}
              <label className="text-[11px] font-medium text-muted">본부</label>
              {uniqDivs.length > 0 && !divDirect ? (
                <div className="flex items-center gap-1.5 mt-1">
                  <select
                    value={division}
                    onChange={e => setDivision(e.target.value)}
                    className="input flex-1"
                  >
                    <option value="">선택...</option>
                    {uniqDivs.map(d => <option key={d} value={d}>{d}</option>)}
                  </select>
                  <button
                    onClick={() => { setDivDirect(true); setDivision(""); }}
                    className="btn-ghost text-[10px]"
                  >
                    직접입력
                  </button>
                </div>
              ) : (
                <div className="flex items-center gap-1.5 mt-1">
                  <input
                    type="text"
                    value={division}
                    onChange={e => setDivision(e.target.value)}
                    onKeyDown={onKeyDown}
                    placeholder="예: IT본부"
                    className="input flex-1"
                  />
                  {uniqDivs.length > 0 && (
                    <button
                      onClick={() => setDivDirect(false)}
                      className="btn-ghost text-[10px]"
                    >
                      목록선택
                    </button>
                  )}
                </div>
              )}

              {/* 부서 */}
              <label className="text-[11px] font-medium text-muted mt-3 block">부서</label>
              {uniqDepts.length > 0 && !deptDirect ? (
                <div className="flex items-center gap-1.5 mt-1">
                  <select
                    value={dept}
                    onChange={e => setDept(e.target.value)}
                    className="input flex-1"
                  >
                    <option value="">선택...</option>
                    {uniqDepts.map(d => <option key={d} value={d}>{d}</option>)}
                  </select>
                  <button
                    onClick={() => { setDeptDirect(true); setDept(""); }}
                    className="btn-ghost text-[10px]"
                  >
                    직접입력
                  </button>
                </div>
              ) : (
                <div className="flex items-center gap-1.5 mt-1">
                  <input
                    type="text"
                    value={dept}
                    onChange={e => setDept(e.target.value)}
                    onKeyDown={onKeyDown}
                    placeholder="예: 정보보호팀"
                    className="input flex-1"
                  />
                  {uniqDepts.length > 0 && (
                    <button
                      onClick={() => setDeptDirect(false)}
                      className="btn-ghost text-[10px]"
                    >
                      목록선택
                    </button>
                  )}
                </div>
              )}

              {error && (
                <p className="text-xs text-danger mt-2 flex items-center gap-1">
                  <AlertCircle size={11} /> {error}
                </p>
              )}

              <div className="flex items-center gap-2 mt-4">
                <button onClick={() => { setStep("name"); setError(""); }} className="btn-ghost">
                  <ChevronLeft size={12} /> 뒤로
                </button>
                <button
                  onClick={handleInfoSubmit}
                  disabled={saving}
                  className="btn-primary flex-1"
                >
                  {saving ? <>저장 중...</> : <>시작 <Check size={12} /></>}
                </button>
              </div>
            </>
          )}
        </div>

        {/* 안내 */}
        <p className="text-[10px] text-muted text-center mt-4">
          입력하신 정보는 점검 이력 추적에만 사용됩니다.
        </p>
      </div>
    </div>
  );
}

function StepDot({ n, label, active, done }: { n: number; label: string; active: boolean; done: boolean }) {
  return (
    <div className="flex flex-col items-center gap-1">
      <div
        className="w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold transition-all"
        style={{
          background: active ? "rgb(var(--c-brand))" : done ? "rgb(var(--c-success))" : "rgb(var(--c-surface2))",
          color: active || done ? "white" : "rgb(var(--c-muted))",
        }}
      >
        {done ? <Check size={11} /> : n}
      </div>
      <span className={`text-[9px] ${active ? "text-brand font-medium" : "text-muted"}`}>{label}</span>
    </div>
  );
}
