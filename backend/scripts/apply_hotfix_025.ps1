#requires -Version 5.1
<#
.SYNOPSIS
  ITOps v3.26.0 hotfix_025 - Menu move + temporary all-ADMIN.

.DESCRIPTION
  v3.26.0_hotfix_025 (2026-05-14) Choi's request:

  (1) Move 디버그 사전 and 데이터 모델 out of IT개발 into 시스템 관리.
      - IT개발 now: 대시보드 / 로그분석하기 / Query 튜너
        (the "Debug 진행" sub-branch is dissolved - only 로그분석하기
         was left, so it becomes a top-level leaf)
      - 시스템 관리 now also has: 디버그 사전, 데이터 모델
      - routes (/dev/debug-dict, /dev/data-models/*) unchanged;
        inDev / 시스템 관리 autoOpen adjusted so the right branch
        opens for those paths.

  (2) Temporary all-ADMIN: during the dev/test phase every logged-in
      user sees every menu.
      - MainLayout.tsx: `const isAdmin = user?.role === "ADMIN"`
        -> `const isAdmin = true` (frontend menu visibility only;
        DB role values are NOT touched).
      - To restore for production: put the original line back.

  File (1 modified, frontend only):
    frontend/src/layouts/MainLayout.tsx

  Frontend only. No backend change. No restart. Vite HMR.
#>

$ErrorActionPreference = "Stop"

$SCRIPT_DIR = $PSScriptRoot
if (-not $SCRIPT_DIR) { $SCRIPT_DIR = (Get-Location).Path }
$BACKEND_DIR = Split-Path $SCRIPT_DIR -Parent
$ITOPS_ROOT = Split-Path $BACKEND_DIR -Parent

Write-Host ""
Write-Host "===============================================" -ForegroundColor Cyan
Write-Host " v3.26.0 hotfix_025 - Menu move + all-ADMIN" -ForegroundColor Cyan
Write-Host "===============================================" -ForegroundColor Cyan

$ml = "$ITOPS_ROOT\frontend\src\layouts\MainLayout.tsx"

if (-not (Test-Path $ml)) {
    Write-Host "[FAIL] MainLayout.tsx not found" -ForegroundColor Red
    exit 1
}
$mc = Get-Content $ml -Raw -Encoding UTF8

$ok = $true
if ($mc -notmatch "hotfix_025") {
    Write-Host "[FAIL] MainLayout.tsx not patched - robocopy did not overwrite" -ForegroundColor Red
    $ok = $false
}
if ($mc -match "const isAdmin = true") {
    Write-Host "[OK] all-ADMIN enabled (temporary)" -ForegroundColor Green
} else {
    Write-Host "[FAIL] isAdmin override missing" -ForegroundColor Red
    $ok = $false
}
if ($mc -match "IT개발에서 이동: 디버그 사전" -and $mc -match "IT개발에서 이동: 데이터 모델") {
    Write-Host "[OK] 디버그 사전 + 데이터 모델 moved to 시스템 관리" -ForegroundColor Green
} else {
    Write-Host "[FAIL] menu move not applied" -ForegroundColor Red
    $ok = $false
}
if (-not $ok) { exit 1 }

Write-Host ""
Write-Host "===============================================" -ForegroundColor Green
Write-Host " hotfix_025 apply complete" -ForegroundColor Green
Write-Host "===============================================" -ForegroundColor Green
Write-Host ""
Write-Host "Vite HMR auto-reloads. Refresh browser." -ForegroundColor Yellow
Write-Host ""
Write-Host "Verify:" -ForegroundColor Yellow
Write-Host "  - IT개발: 대시보드 / 로그분석하기 / Query 튜너" -ForegroundColor White
Write-Host "  - 시스템 관리: ... + 디버그 사전 + 데이터 모델" -ForegroundColor White
Write-Host "  - any logged-in user sees all menus (temporary)" -ForegroundColor White
Write-Host ""
Write-Host "[!] Production: restore in MainLayout.tsx ->" -ForegroundColor Gray
Write-Host "    const isAdmin = user?.role === ""ADMIN"";" -ForegroundColor Gray
Write-Host ""
