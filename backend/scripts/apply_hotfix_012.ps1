#requires -Version 5.1
<#
.SYNOPSIS
  ITOps v3.26.0 hotfix_012 - AI tuning state persistence + timeout fix.

.DESCRIPTION
  v3.26.0_hotfix_012 (2026-05-14) Choi's issue:
    Problem 1 - AI tuning in progress, navigate away -> state resets
    Problem 2 - frontend timeout 120s < backend 164.5s -> timeout error

  Root cause:
    - QueryTuningPanel kept progress in component-local useState
      -> unmount (navigate away) destroys it
    - timeout: 120000 was shorter than actual 7B response (164.5s)

  Fix (frontend only):
    NEW  frontend/src/utils/tuningStore.ts
         - module-level store: survives component unmount
         - per-queryId state {status, tuning, error, startedAt}
         - axios runs in module -> completes even after unmount
         - timeout 300000 (5min, backend 180s + margin)
    MOD  frontend/src/pages/dev/QueryTuningPanel.tsx
         - useSyncExternalStore subscribes to tuningStore
         - progress + result preserved across navigation
         - shows elapsed time while running
         - banner: "navigate away is OK, analysis continues"

  Frontend only - no backend change. Vite HMR picks it up,
  or rebuild dist for production.
#>

$ErrorActionPreference = "Stop"

$SCRIPT_DIR = $PSScriptRoot
if (-not $SCRIPT_DIR) { $SCRIPT_DIR = (Get-Location).Path }
$BACKEND_DIR = Split-Path $SCRIPT_DIR -Parent
$ITOPS_ROOT = Split-Path $BACKEND_DIR -Parent

Write-Host ""
Write-Host "===============================================" -ForegroundColor Cyan
Write-Host " v3.26.0 hotfix_012 - AI Tuning Persistence" -ForegroundColor Cyan
Write-Host "===============================================" -ForegroundColor Cyan

$store = "$ITOPS_ROOT\frontend\src\utils\tuningStore.ts"
$panel = "$ITOPS_ROOT\frontend\src\pages\dev\QueryTuningPanel.tsx"

# Verify tuningStore.ts
if (-not (Test-Path $store)) {
    Write-Host "[FAIL] tuningStore.ts not found - robocopy did not copy" -ForegroundColor Red
    Write-Host "  Expected: $store" -ForegroundColor Yellow
    exit 1
}
$sc = Get-Content $store -Raw -Encoding UTF8
if ($sc -match "hotfix_012" -and $sc -match "subscribeTuning" -and $sc -match "300000") {
    Write-Host "[OK] tuningStore.ts present (module-level store, timeout 300s)" -ForegroundColor Green
} else {
    Write-Host "[FAIL] tuningStore.ts content mismatch" -ForegroundColor Red
    exit 1
}

# Verify QueryTuningPanel.tsx
if (-not (Test-Path $panel)) {
    Write-Host "[FAIL] QueryTuningPanel.tsx not found" -ForegroundColor Red
    exit 1
}
$pc = Get-Content $panel -Raw -Encoding UTF8
if ($pc -match "hotfix_012" -and $pc -match "useSyncExternalStore" -and $pc -match "tuningStore") {
    Write-Host "[OK] QueryTuningPanel.tsx patched (store subscription)" -ForegroundColor Green
} else {
    Write-Host "[FAIL] QueryTuningPanel.tsx not patched" -ForegroundColor Red
    Write-Host "  Try: robocopy ZIP\frontend D:\project\itops\frontend /E /IS" -ForegroundColor Yellow
    exit 1
}

Write-Host ""
Write-Host "===============================================" -ForegroundColor Green
Write-Host " hotfix_012 apply complete" -ForegroundColor Green
Write-Host "===============================================" -ForegroundColor Green
Write-Host ""
Write-Host "Next - choose by your run mode:" -ForegroundColor Yellow
Write-Host ""
Write-Host " [DEV mode] Vite HMR picks up changes automatically." -ForegroundColor White
Write-Host "   If frontend dev server is running, just refresh browser." -ForegroundColor Gray
Write-Host "   If not: cd D:\project\itops ; .\dev_start.ps1" -ForegroundColor Cyan
Write-Host ""
Write-Host " [PROD mode] Rebuild dist:" -ForegroundColor White
Write-Host "   cd D:\project\itops\frontend" -ForegroundColor Cyan
Write-Host "   npx vite build" -ForegroundColor Cyan
Write-Host ""
Write-Host "Verify in browser:" -ForegroundColor Yellow
Write-Host "  1. Query tab -> AI tuning request" -ForegroundColor White
Write-Host "  2. Navigate to another screen while running" -ForegroundColor White
Write-Host "  3. Come back -> progress/result still there" -ForegroundColor White
Write-Host "  4. No more 120s timeout (now 300s)" -ForegroundColor White
Write-Host ""
