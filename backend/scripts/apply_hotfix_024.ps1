#requires -Version 5.1
<#
.SYNOPSIS
  ITOps v3.26.0 hotfix_024 - Query tuning request timeout fix.

.DESCRIPTION
  v3.26.0_hotfix_024 (2026-05-14) - root cause of "튜닝 요청 실패":

  api/client.ts has a global axios timeout of 30s. A request
  interceptor extends it for slow endpoints (/debug-logs -> 5/15min,
  /data-models -> 5min) but /query-tuning was not listed, so AI
  tuning calls kept the 30s default.

  A 7B model tuning a heavy query (6 inline views) takes 1-3 min,
  so axios aborted at 30s -> "튜닝 요청 실패" (request-level error,
  not a parse error).

  Fix: add /query-tuning/* to the interceptor -> 5 min timeout,
  same pattern as the existing slow-endpoint rules.

  File (1 modified, frontend only):
    frontend/src/api/client.ts

  Frontend only. No backend change. Vite HMR.
#>

$ErrorActionPreference = "Stop"

$SCRIPT_DIR = $PSScriptRoot
if (-not $SCRIPT_DIR) { $SCRIPT_DIR = (Get-Location).Path }
$BACKEND_DIR = Split-Path $SCRIPT_DIR -Parent
$ITOPS_ROOT = Split-Path $BACKEND_DIR -Parent

Write-Host ""
Write-Host "===============================================" -ForegroundColor Cyan
Write-Host " v3.26.0 hotfix_024 - Query tuning timeout fix" -ForegroundColor Cyan
Write-Host "===============================================" -ForegroundColor Cyan

$cl = "$ITOPS_ROOT\frontend\src\api\client.ts"

if (-not (Test-Path $cl)) {
    Write-Host "[FAIL] client.ts not found" -ForegroundColor Red
    exit 1
}
$cc = Get-Content $cl -Raw -Encoding UTF8
if ($cc -match "hotfix_024" -and $cc -match "isQueryTuning") {
    Write-Host "[OK] client.ts patched (query-tuning -> 5 min timeout)" -ForegroundColor Green
} else {
    Write-Host "[FAIL] client.ts not patched - robocopy did not overwrite" -ForegroundColor Red
    exit 1
}

Write-Host ""
Write-Host "===============================================" -ForegroundColor Green
Write-Host " hotfix_024 apply complete" -ForegroundColor Green
Write-Host "===============================================" -ForegroundColor Green
Write-Host ""
Write-Host "Vite HMR auto-reloads. Refresh browser." -ForegroundColor Yellow
Write-Host ""
Write-Host "Verify - re-run the CRZT_DT_M tuning:" -ForegroundColor Yellow
Write-Host "  - no more '튜닝 요청 실패' at the 30s mark" -ForegroundColor White
Write-Host "  - 7B may still take 1-3 min on this heavy query - wait" -ForegroundColor White
Write-Host "  - result appears with tuned SQL + explanation" -ForegroundColor White
Write-Host ""
