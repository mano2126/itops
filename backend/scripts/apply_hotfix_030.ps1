#requires -Version 5.1
<#
.SYNOPSIS
  ITOps v3.26.0 hotfix_030 - Dev-mode all-ADMIN (backend).

.DESCRIPTION
  v3.26.0_hotfix_030 (2026-05-14) Choi's request:
  During development every logged-in user should have admin rights.

  hotfix_025 already made the frontend show all menus
  (isAdmin = true). But ADMIN-only APIs (/api/users, /api/audit,
  ...) still check current_user.role on the backend, so non-ADMIN
  staff got 403.

  Fix: in core/auth.py get_current_user(), after loading the user,
  override role to ADMIN. require_roles / require_teams /
  can_modify_asset all read current_user.role, so every permission
  check passes at once.

  DB safety: the User row is db.expunge()'d (detached from the ORM
  session) BEFORE role is overridden. A detached object is not
  flushed, so even if some later router calls db.commit(), the
  users.role column in the DB is NOT changed. The real role values
  are preserved.

  To restore for production: in core/auth.py, remove the
  DEV_ALL_ADMIN block (or set DEV_ALL_ADMIN = False).

  File (1 modified, backend only):
    backend/core/auth.py

  Backend change -> clear __pycache__ + restart backend.
#>

$ErrorActionPreference = "Stop"

$SCRIPT_DIR = $PSScriptRoot
if (-not $SCRIPT_DIR) { $SCRIPT_DIR = (Get-Location).Path }
$BACKEND_DIR = Split-Path $SCRIPT_DIR -Parent
$ITOPS_ROOT = Split-Path $BACKEND_DIR -Parent

Write-Host ""
Write-Host "===============================================" -ForegroundColor Cyan
Write-Host " v3.26.0 hotfix_030 - Dev-mode all-ADMIN" -ForegroundColor Cyan
Write-Host "===============================================" -ForegroundColor Cyan

$au = "$ITOPS_ROOT\backend\core\auth.py"

if (-not (Test-Path $au)) {
    Write-Host "[FAIL] core/auth.py not found" -ForegroundColor Red
    exit 1
}
$ac = Get-Content $au -Raw -Encoding UTF8
if ($ac -match "hotfix_030" -and $ac -match "DEV_ALL_ADMIN" -and $ac -match "expunge") {
    Write-Host "[OK] core/auth.py patched (dev all-ADMIN, DB-safe)" -ForegroundColor Green
} else {
    Write-Host "[FAIL] core/auth.py not patched - robocopy did not overwrite" -ForegroundColor Red
    exit 1
}

# clear backend __pycache__
$pycache = Get-ChildItem -Path "$ITOPS_ROOT\backend" -Filter "__pycache__" -Recurse -Directory -ErrorAction SilentlyContinue
foreach ($pc in $pycache) {
    Remove-Item $pc.FullName -Recurse -Force -ErrorAction SilentlyContinue
}
Write-Host "[OK] backend __pycache__ cleared" -ForegroundColor Green

Write-Host ""
Write-Host "===============================================" -ForegroundColor Green
Write-Host " hotfix_030 apply complete" -ForegroundColor Green
Write-Host "===============================================" -ForegroundColor Green
Write-Host ""
Write-Host "[!] BACKEND RESTART REQUIRED" -ForegroundColor Yellow
Write-Host "    cd D:\project\itops\backend" -ForegroundColor White
Write-Host "    .\venv\Scripts\python.exe -m uvicorn main:app --host 0.0.0.0 --port 8000" -ForegroundColor White
Write-Host ""
Write-Host "Verify - log in as a normal staff account:" -ForegroundColor Yellow
Write-Host "  - 사용자 조회 / 감사 로그 load (no 403)" -ForegroundColor White
Write-Host "  - all admin pages work" -ForegroundColor White
Write-Host ""
Write-Host "[!] Production: in core/auth.py remove the DEV_ALL_ADMIN" -ForegroundColor Gray
Write-Host "    block (or set DEV_ALL_ADMIN = False)." -ForegroundColor Gray
Write-Host "    DB role values were never changed - just restore code." -ForegroundColor Gray
Write-Host ""
