#requires -Version 5.1
<#
.SYNOPSIS
  ITOps v3.26.0 hotfix_016 - Menu restructure: 사용자·부서 관리 to 시스템 관리.

.DESCRIPTION
  v3.26.0_hotfix_016 (2026-05-14) Choi's request:
    Move "사용자/본부/부서 관리" from 정보보호 menu to 시스템 관리 menu.
    Remove its duplicate "시스템 설정" tab.
    Rename 시스템 관리's "시스템 설정" to "공통 설정".

  Files (2 modified):
    frontend/src/layouts/MainLayout.tsx
      - 정보보호 > 시스템 branch: remove /security/admin leaf
      - 시스템 관리 branch: add "사용자·부서 관리" -> /security/admin
      - 시스템 관리: "시스템 설정" -> "공통 설정"
      - autoOpen adjusted so 시스템 관리 opens on /security/admin
    frontend/src/security/pages/OtherPages.jsx
      - PageAdmin: remove "시스템 설정" tab (4 tabs -> 3)
      - remove inline SystemSettings component (duplicate of
        정보보호 시스템 설정)
      - header subtitle simplified to "사용자 · 부서 관리"

  Route is unchanged (/security/admin stays) - only menu position
  moves. No App.tsx change.

  Frontend only. Vite HMR picks it up.

  NOTE: hotfix_017 (next) will move 자산 시스템명/데이터베이스/
  접속자 현황/시스템 정보 from 정보보호 시스템 설정 into 공통 설정.
#>

$ErrorActionPreference = "Stop"

$SCRIPT_DIR = $PSScriptRoot
if (-not $SCRIPT_DIR) { $SCRIPT_DIR = (Get-Location).Path }
$BACKEND_DIR = Split-Path $SCRIPT_DIR -Parent
$ITOPS_ROOT = Split-Path $BACKEND_DIR -Parent

Write-Host ""
Write-Host "===============================================" -ForegroundColor Cyan
Write-Host " v3.26.0 hotfix_016 - Menu Restructure" -ForegroundColor Cyan
Write-Host "===============================================" -ForegroundColor Cyan

$ml = "$ITOPS_ROOT\frontend\src\layouts\MainLayout.tsx"
$op = "$ITOPS_ROOT\frontend\src\security\pages\OtherPages.jsx"

if (-not (Test-Path $ml)) {
    Write-Host "[FAIL] MainLayout.tsx not found" -ForegroundColor Red
    exit 1
}
$mc = Get-Content $ml -Raw -Encoding UTF8
if ($mc -match "hotfix_016" -and $mc -match "공통 설정") {
    Write-Host "[OK] MainLayout.tsx patched (menu moved, 공통 설정)" -ForegroundColor Green
} else {
    Write-Host "[FAIL] MainLayout.tsx not patched - robocopy did not overwrite" -ForegroundColor Red
    exit 1
}

if (-not (Test-Path $op)) {
    Write-Host "[FAIL] OtherPages.jsx not found" -ForegroundColor Red
    exit 1
}
$oc = Get-Content $op -Raw -Encoding UTF8
if ($oc -match "hotfix_016" -and $oc -notmatch 'id:"system"') {
    Write-Host "[OK] OtherPages.jsx patched (시스템 설정 tab removed)" -ForegroundColor Green
} else {
    Write-Host "[FAIL] OtherPages.jsx not patched" -ForegroundColor Red
    exit 1
}

Write-Host ""
Write-Host "===============================================" -ForegroundColor Green
Write-Host " hotfix_016 apply complete" -ForegroundColor Green
Write-Host "===============================================" -ForegroundColor Green
Write-Host ""
Write-Host "Vite HMR auto-reloads. Refresh browser." -ForegroundColor Yellow
Write-Host ""
Write-Host "Verify:" -ForegroundColor Yellow
Write-Host "  - 정보보호 > 시스템: '사용자/본부/부서 관리' gone" -ForegroundColor White
Write-Host "  - 시스템 관리: '사용자·부서 관리' appears" -ForegroundColor White
Write-Host "  - 시스템 관리: '시스템 설정' renamed to '공통 설정'" -ForegroundColor White
Write-Host "  - 사용자·부서 관리 screen: 3 tabs (사용자/부서/일괄등록)" -ForegroundColor White
Write-Host ""
Write-Host "Next: hotfix_017 will move 자산 시스템명/데이터베이스/" -ForegroundColor Gray
Write-Host "      접속자 현황/시스템 정보 into 공통 설정." -ForegroundColor Gray
Write-Host ""
