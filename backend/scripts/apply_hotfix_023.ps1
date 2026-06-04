#requires -Version 5.1
<#
.SYNOPSIS
  ITOps v3.26.0 hotfix_023 - Query Tuner screen (developer SQL tool).

.DESCRIPTION
  v3.26.0_hotfix_023 (2026-05-14) Choi's "회심의 작품" - part 2 (screen).
  Builds on hotfix_022 backend (tune-direct / ai-profiles / test-connection).

  New screen: IT개발 > Query 튜너 (/dev/query-tuner)
    - AI engine bar: registered-AI dropdown + custom URL/model input,
      connection test
    - SQL input: paste directly or load a .sql file
    - optional statistics block with a collection-method guide
    - tune -> result panel: formatted SQL (formatSql), copy, download,
      explanation, detected issues, meta
    - LAYOUT: input | result split, draggable resizer in the middle,
      left/right <-> top/bottom toggle, auto top/bottom on narrow
      screens; layout + split ratio persisted in localStorage

  Files (3 modified, frontend only):
    frontend/src/pages/dev/QueryTuner.tsx   (new)
    frontend/src/layouts/MainLayout.tsx     (menu: Query 튜너)
    frontend/src/App.tsx                    (route: /dev/query-tuner)

  Reuses formatSql/tokenizeSql from utils/sqlUtils.ts (hotfix_019) -
  not re-shipped here; hotfix_019 must already be applied.

  Frontend only. No backend change. Vite HMR.
  Requires hotfix_022 (backend) already applied for the APIs.
#>

$ErrorActionPreference = "Stop"

$SCRIPT_DIR = $PSScriptRoot
if (-not $SCRIPT_DIR) { $SCRIPT_DIR = (Get-Location).Path }
$BACKEND_DIR = Split-Path $SCRIPT_DIR -Parent
$ITOPS_ROOT = Split-Path $BACKEND_DIR -Parent

Write-Host ""
Write-Host "===============================================" -ForegroundColor Cyan
Write-Host " v3.26.0 hotfix_023 - Query Tuner screen" -ForegroundColor Cyan
Write-Host "===============================================" -ForegroundColor Cyan

$qt = "$ITOPS_ROOT\frontend\src\pages\dev\QueryTuner.tsx"
$ml = "$ITOPS_ROOT\frontend\src\layouts\MainLayout.tsx"
$ap = "$ITOPS_ROOT\frontend\src\App.tsx"
$su = "$ITOPS_ROOT\frontend\src\utils\sqlUtils.ts"

if (-not (Test-Path $qt)) {
    Write-Host "[FAIL] QueryTuner.tsx not found - robocopy did not copy it" -ForegroundColor Red
    exit 1
}
Write-Host "[OK] QueryTuner.tsx present" -ForegroundColor Green

$mc = Get-Content $ml -Raw -Encoding UTF8
if ($mc -match "hotfix_023" -and $mc -match "query-tuner") {
    Write-Host "[OK] MainLayout.tsx patched (Query 튜너 menu)" -ForegroundColor Green
} else {
    Write-Host "[FAIL] MainLayout.tsx not patched" -ForegroundColor Red
    exit 1
}

$ac = Get-Content $ap -Raw -Encoding UTF8
if ($ac -match "hotfix_023" -and $ac -match "QueryTuner") {
    Write-Host "[OK] App.tsx patched (route /dev/query-tuner)" -ForegroundColor Green
} else {
    Write-Host "[FAIL] App.tsx not patched" -ForegroundColor Red
    exit 1
}

# sqlUtils.ts (hotfix_019) dependency check
if (Test-Path $su) {
    $sc = Get-Content $su -Raw -Encoding UTF8
    if ($sc -match "function formatSql") {
        Write-Host "[OK] sqlUtils.ts has formatSql (hotfix_019 applied)" -ForegroundColor Green
    } else {
        Write-Host "[WARN] sqlUtils.ts found but formatSql missing - apply hotfix_019 first" -ForegroundColor Yellow
    }
} else {
    Write-Host "[WARN] sqlUtils.ts not found - apply hotfix_019 first" -ForegroundColor Yellow
}

Write-Host ""
Write-Host "===============================================" -ForegroundColor Green
Write-Host " hotfix_023 apply complete" -ForegroundColor Green
Write-Host "===============================================" -ForegroundColor Green
Write-Host ""
Write-Host "Vite HMR auto-reloads. Refresh browser." -ForegroundColor Yellow
Write-Host ""
Write-Host "Verify - IT개발 > Query 튜너:" -ForegroundColor Yellow
Write-Host "  - AI engine bar: dropdown + custom input + 연결 테스트" -ForegroundColor White
Write-Host "  - paste SQL or load .sql file" -ForegroundColor White
Write-Host "  - 통계정보 추가 expands with a collection guide" -ForegroundColor White
Write-Host "  - drag the middle bar to resize panels" -ForegroundColor White
Write-Host "  - toggle left/right <-> top/bottom (top-right buttons)" -ForegroundColor White
Write-Host "  - tune -> result with copy / download" -ForegroundColor White
Write-Host ""
Write-Host "Prereqs: hotfix_022 (backend APIs) + hotfix_019 (sqlUtils)." -ForegroundColor Gray
Write-Host ""
