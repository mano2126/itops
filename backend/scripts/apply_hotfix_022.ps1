#requires -Version 5.1
<#
.SYNOPSIS
  ITOps v3.26.0 hotfix_022 - Query Tuner backend (direct tuning API).

.DESCRIPTION
  v3.26.0_hotfix_022 (2026-05-14) Choi's "회심의 작품" - part 1 (backend):
    A developer-facing standalone SQL tuning tool. This hotfix builds
    the backend; hotfix_023 builds the screen.

  New endpoints (api/query_tuning_router.py):
    POST /api/query-tuning/tune-direct
       - tunes a SQL passed directly in the body (no DebugLogQuery)
       - accepts optional `statistics` text -> richer tuning
       - accepts optional `ai_override` -> use a different AI
         location/model than the registered one
    GET  /api/query-tuning/ai-profiles
       - registered AI profiles for the tuner's dropdown
    POST /api/query-tuning/test-connection
       - connection test for the chosen AI

  services/ai_provider.py:
    - _build_prompt: includes a 통계정보 section when statistics given
    - build_provider_from_override(): creates a provider from
      user-specified url/model (Query Tuner AI selection)
    - list_ai_profiles(): registered Ollama/Claude profiles
    (This file also carries the hotfix_021 robust parser - applying
     022 alone gives you 021 + 022.)

  Files (2 modified, backend only):
    backend/services/ai_provider.py
    backend/api/query_tuning_router.py

  Backend change -> clear __pycache__ + restart backend.
#>

$ErrorActionPreference = "Stop"

$SCRIPT_DIR = $PSScriptRoot
if (-not $SCRIPT_DIR) { $SCRIPT_DIR = (Get-Location).Path }
$BACKEND_DIR = Split-Path $SCRIPT_DIR -Parent
$ITOPS_ROOT = Split-Path $BACKEND_DIR -Parent

Write-Host ""
Write-Host "===============================================" -ForegroundColor Cyan
Write-Host " v3.26.0 hotfix_022 - Query Tuner backend" -ForegroundColor Cyan
Write-Host "===============================================" -ForegroundColor Cyan

$ap = "$ITOPS_ROOT\backend\services\ai_provider.py"
$qr = "$ITOPS_ROOT\backend\api\query_tuning_router.py"

if (-not (Test-Path $ap)) {
    Write-Host "[FAIL] ai_provider.py not found" -ForegroundColor Red
    exit 1
}
$ac = Get-Content $ap -Raw -Encoding UTF8
if ($ac -match "hotfix_022" -and $ac -match "build_provider_from_override" -and $ac -match "list_ai_profiles") {
    Write-Host "[OK] ai_provider.py patched (override + profiles + statistics)" -ForegroundColor Green
} else {
    Write-Host "[FAIL] ai_provider.py not patched - robocopy did not overwrite" -ForegroundColor Red
    exit 1
}

if (-not (Test-Path $qr)) {
    Write-Host "[FAIL] query_tuning_router.py not found" -ForegroundColor Red
    exit 1
}
$qc = Get-Content $qr -Raw -Encoding UTF8
if ($qc -match "hotfix_022" -and $qc -match "tune-direct" -and $qc -match "ai-profiles") {
    Write-Host "[OK] query_tuning_router.py patched (tune-direct + ai-profiles)" -ForegroundColor Green
} else {
    Write-Host "[FAIL] query_tuning_router.py not patched" -ForegroundColor Red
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
Write-Host " hotfix_022 apply complete" -ForegroundColor Green
Write-Host "===============================================" -ForegroundColor Green
Write-Host ""
Write-Host "[!] BACKEND RESTART REQUIRED" -ForegroundColor Yellow
Write-Host "    cd D:\project\itops\backend" -ForegroundColor White
Write-Host "    .\venv\Scripts\python.exe -m uvicorn main:app --host 0.0.0.0 --port 8000" -ForegroundColor White
Write-Host ""
Write-Host "Verify - new endpoints respond (Swagger /docs):" -ForegroundColor Yellow
Write-Host "  POST /api/query-tuning/tune-direct" -ForegroundColor White
Write-Host "  GET  /api/query-tuning/ai-profiles" -ForegroundColor White
Write-Host "  POST /api/query-tuning/test-connection" -ForegroundColor White
Write-Host ""
Write-Host "Next: hotfix_023 builds the Query Tuner screen" -ForegroundColor Gray
Write-Host "      (left/right split, draggable resizer, layout toggle)." -ForegroundColor Gray
Write-Host ""
