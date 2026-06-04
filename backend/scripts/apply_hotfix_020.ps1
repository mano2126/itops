#requires -Version 5.1
<#
.SYNOPSIS
  ITOps v3.26.0 hotfix_020 - "사용자 관리" -> "사용자 조회" (read-only).

.DESCRIPTION
  v3.26.0_hotfix_020 (2026-05-14) Choi's request:
    Turn 시스템 관리 > 사용자 관리 into a read-only "사용자 조회":
      - rename menu/page to "사용자 조회"
      - add search (name/id/email), column sorting, filters
        (role / team / status)
      - "사용자 추가" button now navigates to 사용자·부서 관리
        (/security/admin) - registration & role changes live there
      - CreateModal removed (this screen is read-only)
    Role scheme kept at 4 levels: ADMIN/TEAM_LEAD/TEAM_MEMBER/VIEWER.

  Files (2 modified, frontend only):
    frontend/src/layouts/MainLayout.tsx
      - menu label "사용자 관리" -> "사용자 조회"
    frontend/src/pages/admin/UserManagement.tsx
      - rewritten as a query/sort/filter screen, read-only
      - "사용자 추가" -> navigate("/security/admin")

  Route /admin/users unchanged. Frontend only, no backend, no
  restart. Vite HMR.
#>

$ErrorActionPreference = "Stop"

$SCRIPT_DIR = $PSScriptRoot
if (-not $SCRIPT_DIR) { $SCRIPT_DIR = (Get-Location).Path }
$BACKEND_DIR = Split-Path $SCRIPT_DIR -Parent
$ITOPS_ROOT = Split-Path $BACKEND_DIR -Parent

Write-Host ""
Write-Host "===============================================" -ForegroundColor Cyan
Write-Host " v3.26.0 hotfix_020 - User View (read-only)" -ForegroundColor Cyan
Write-Host "===============================================" -ForegroundColor Cyan

$ml = "$ITOPS_ROOT\frontend\src\layouts\MainLayout.tsx"
$um = "$ITOPS_ROOT\frontend\src\pages\admin\UserManagement.tsx"

if (-not (Test-Path $ml)) {
    Write-Host "[FAIL] MainLayout.tsx not found" -ForegroundColor Red
    exit 1
}
$mc = Get-Content $ml -Raw -Encoding UTF8
if ($mc -match "hotfix_020" -and $mc -match "사용자 조회") {
    Write-Host "[OK] MainLayout.tsx patched (menu: 사용자 조회)" -ForegroundColor Green
} else {
    Write-Host "[FAIL] MainLayout.tsx not patched - robocopy did not overwrite" -ForegroundColor Red
    exit 1
}

if (-not (Test-Path $um)) {
    Write-Host "[FAIL] UserManagement.tsx not found" -ForegroundColor Red
    exit 1
}
$uc = Get-Content $um -Raw -Encoding UTF8
if ($uc -match "hotfix_020" -and $uc -match "사용자 조회" -and $uc -notmatch "CreateModal") {
    Write-Host "[OK] UserManagement.tsx patched (search/sort/filter)" -ForegroundColor Green
} else {
    Write-Host "[FAIL] UserManagement.tsx not patched" -ForegroundColor Red
    exit 1
}

Write-Host ""
Write-Host "===============================================" -ForegroundColor Green
Write-Host " hotfix_020 apply complete" -ForegroundColor Green
Write-Host "===============================================" -ForegroundColor Green
Write-Host ""
Write-Host "Vite HMR auto-reloads. Refresh browser." -ForegroundColor Yellow
Write-Host ""
Write-Host "Verify (login as admin):" -ForegroundColor Yellow
Write-Host "  - 시스템 관리 menu: '사용자 조회'" -ForegroundColor White
Write-Host "  - search box / role,team,status filters work" -ForegroundColor White
Write-Host "  - clicking column headers sorts" -ForegroundColor White
Write-Host "  - '사용자 추가' button jumps to 사용자·부서 관리" -ForegroundColor White
Write-Host ""
