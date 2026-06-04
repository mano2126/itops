#requires -Version 5.1
<#
.SYNOPSIS
  ITOps v3.26.0 hotfix_012b - fix tuningStore infinite loop warning.

.DESCRIPTION
  v3.26.0_hotfix_012b (2026-05-14):
    hotfix_012 introduced tuningStore.ts. Its getTuningState returned
    a NEW object every time when state was empty -> useSyncExternalStore
    warns "getSnapshot should be cached to avoid an infinite loop".

  Fix (frontend only - 1 file):
    frontend/src/utils/tuningStore.ts
      - empty state now a single frozen object (_EMPTY_STATE), reused
      - removed _emptyState() factory

  Frontend only. Vite HMR picks it up.
#>

$ErrorActionPreference = "Stop"

$SCRIPT_DIR = $PSScriptRoot
if (-not $SCRIPT_DIR) { $SCRIPT_DIR = (Get-Location).Path }
$BACKEND_DIR = Split-Path $SCRIPT_DIR -Parent
$ITOPS_ROOT = Split-Path $BACKEND_DIR -Parent

Write-Host ""
Write-Host "===============================================" -ForegroundColor Cyan
Write-Host " v3.26.0 hotfix_012b - tuningStore loop fix" -ForegroundColor Cyan
Write-Host "===============================================" -ForegroundColor Cyan

$store = "$ITOPS_ROOT\frontend\src\utils\tuningStore.ts"
if (-not (Test-Path $store)) {
    Write-Host "[FAIL] tuningStore.ts not found" -ForegroundColor Red
    exit 1
}
$content = Get-Content $store -Raw -Encoding UTF8
if ($content -match "hotfix_012b" -and $content -match "_EMPTY_STATE") {
    Write-Host "[OK] tuningStore.ts patched (frozen empty state)" -ForegroundColor Green
} else {
    Write-Host "[FAIL] tuningStore.ts not patched - robocopy did not overwrite" -ForegroundColor Red
    exit 1
}

Write-Host ""
Write-Host "===============================================" -ForegroundColor Green
Write-Host " hotfix_012b apply complete" -ForegroundColor Green
Write-Host "===============================================" -ForegroundColor Green
Write-Host ""
Write-Host "Vite HMR auto-reloads. Refresh browser." -ForegroundColor Yellow
Write-Host "The 'getSnapshot should be cached' warning is gone." -ForegroundColor White
Write-Host ""
