#requires -Version 5.1
<#
.SYNOPSIS
  ITOps v3.26.0 hotfix_031 - Dev-mode all-ADMIN via store.

.DESCRIPTION
  v3.26.0_hotfix_031 (2026-05-14) Choi's request:
  Even after hotfix_025 (frontend menus) and hotfix_030 (backend),
  the 공통 설정 page still showed "관리자 권한이 필요합니다".

  Root cause: SystemSettings.tsx has its OWN in-component guard
  `const isAdmin = user?.role === "ADMIN"`, reading user from the
  store. The store's user.role is whatever the login response gave
  (USER, etc), so the guard blocked the page.

  Fix (no per-screen edits, no DB change): in store.ts, force the
  stored user.role to "ADMIN" in ONE place (setUser + the initial
  cached user). Every screen that checks user.role - SystemSettings
  and any others - then passes at once.

  - SystemSettings.tsx is NOT touched.
  - The DB users.role values are NOT touched.
  - To restore for production: in store.ts set
    DEV_FORCE_ADMIN = false.

  File (1 modified, frontend only):
    frontend/src/store.ts

  Frontend only. Vite HMR. After it reloads, the existing cached
  user is also upgraded to ADMIN (applyDevAdmin runs on the cached
  user too), so no re-login is strictly required - but a refresh
  is needed.
#>

$ErrorActionPreference = "Stop"

$SCRIPT_DIR = $PSScriptRoot
if (-not $SCRIPT_DIR) { $SCRIPT_DIR = (Get-Location).Path }
$BACKEND_DIR = Split-Path $SCRIPT_DIR -Parent
$ITOPS_ROOT = Split-Path $BACKEND_DIR -Parent

Write-Host ""
Write-Host "===============================================" -ForegroundColor Cyan
Write-Host " v3.26.0 hotfix_031 - Dev all-ADMIN (store)" -ForegroundColor Cyan
Write-Host "===============================================" -ForegroundColor Cyan

$st = "$ITOPS_ROOT\frontend\src\store.ts"

if (-not (Test-Path $st)) {
    Write-Host "[FAIL] store.ts not found" -ForegroundColor Red
    exit 1
}
$sc = Get-Content $st -Raw -Encoding UTF8
if ($sc -match "hotfix_031" -and $sc -match "DEV_FORCE_ADMIN" -and $sc -match "applyDevAdmin") {
    Write-Host "[OK] store.ts patched (dev all-ADMIN)" -ForegroundColor Green
} else {
    Write-Host "[FAIL] store.ts not patched - robocopy did not overwrite" -ForegroundColor Red
    exit 1
}

Write-Host ""
Write-Host "===============================================" -ForegroundColor Green
Write-Host " hotfix_031 apply complete" -ForegroundColor Green
Write-Host "===============================================" -ForegroundColor Green
Write-Host ""
Write-Host "Vite HMR auto-reloads. Refresh the browser." -ForegroundColor Yellow
Write-Host ""
Write-Host "Verify:" -ForegroundColor Yellow
Write-Host "  - 공통 설정 opens (no '관리자 권한이 필요합니다')" -ForegroundColor White
Write-Host "  - every admin screen is accessible" -ForegroundColor White
Write-Host ""
Write-Host "If it still shows the guard: log out and back in once" -ForegroundColor Gray
Write-Host "(refreshes the stored user through setUser)." -ForegroundColor Gray
Write-Host ""
Write-Host "[!] Production: in store.ts set DEV_FORCE_ADMIN = false." -ForegroundColor Gray
Write-Host ""
