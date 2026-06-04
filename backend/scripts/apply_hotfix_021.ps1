#requires -Version 5.1
<#
.SYNOPSIS
  ITOps v3.26.0 hotfix_021 - Robust AI tuning response parsing.

.DESCRIPTION
  v3.26.0_hotfix_021 (2026-05-14) Choi's request - root-cause fix:
    "AI 응답을 JSON으로 파싱하지 못했습니다" kept happening.
    Root cause: a 7B model cannot reliably serialize a long SQL
    (full of quotes/newlines) into a JSON string. Forcing JSON
    is fundamentally too hard for the model.

  Fix (no workaround - addresses each layer):
    1. Response format JSON -> delimiter (===TUNED_SQL=== etc).
       The model writes SQL verbatim, no escaping -> reliable.
    2. Parser with 3-tier fallback (deterministic):
       marker -> JSON (with repair) -> raw heuristic.
       Never returns empty-handed unless truly no SQL exists.
    3. Result verification: empty SQL / unchanged-from-original.

  File (1 modified, backend only):
    backend/services/ai_provider.py
      - SYSTEM_PROMPT_SQL_TUNING: JSON -> delimiter format
      - _parse_json_response -> _parse_tuning_response (3-tier)
        + helpers: _parse_by_markers / _parse_by_json /
          _parse_fallback / _escape_json_string_bodies /
          _strip_code_fence / _normalize_sql_oneline
      - OllamaProvider.tune_query + ClaudeProvider.tune_query:
        new parser + empty/unchanged verification

  query_tuning_router.py unchanged - it surfaces result["error"]
  as-is, so the improved messages appear automatically.

  Backend change -> clear __pycache__ + restart backend.
#>

$ErrorActionPreference = "Stop"

$SCRIPT_DIR = $PSScriptRoot
if (-not $SCRIPT_DIR) { $SCRIPT_DIR = (Get-Location).Path }
$BACKEND_DIR = Split-Path $SCRIPT_DIR -Parent
$ITOPS_ROOT = Split-Path $BACKEND_DIR -Parent

Write-Host ""
Write-Host "===============================================" -ForegroundColor Cyan
Write-Host " v3.26.0 hotfix_021 - Robust AI Parsing" -ForegroundColor Cyan
Write-Host "===============================================" -ForegroundColor Cyan

$ap = "$ITOPS_ROOT\backend\services\ai_provider.py"

if (-not (Test-Path $ap)) {
    Write-Host "[FAIL] ai_provider.py not found" -ForegroundColor Red
    exit 1
}
$ac = Get-Content $ap -Raw -Encoding UTF8
if ($ac -match "hotfix_021" -and $ac -match "_parse_tuning_response" -and $ac -match "TUNED_SQL") {
    Write-Host "[OK] ai_provider.py patched (delimiter + 3-tier parser)" -ForegroundColor Green
} else {
    Write-Host "[FAIL] ai_provider.py not patched - robocopy did not overwrite" -ForegroundColor Red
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
Write-Host " hotfix_021 apply complete" -ForegroundColor Green
Write-Host "===============================================" -ForegroundColor Green
Write-Host ""
Write-Host "[!] BACKEND RESTART REQUIRED (ai_provider.py changed)" -ForegroundColor Yellow
Write-Host "    cd D:\project\itops\backend" -ForegroundColor White
Write-Host "    .\venv\Scripts\python.exe -m uvicorn main:app --host 0.0.0.0 --port 8000" -ForegroundColor White
Write-Host ""
Write-Host "Verify - re-tune the CRZT_DT_M query (재요청):" -ForegroundColor Yellow
Write-Host "  - parsing no longer fails" -ForegroundColor White
Write-Host "  - tuned SQL + explanation appear" -ForegroundColor White
Write-Host "  - hotfix_019 formatSql cleans the indentation" -ForegroundColor White
Write-Host ""
Write-Host "Note: cached failures - use 재요청 (DELETE + re-tune)." -ForegroundColor Gray
Write-Host ""
