#requires -Version 5.1
<#
.SYNOPSIS
  ITOps v3.26.0 hotfix_018 - AI tuning result: drop original column,
  format SQL via AI prompt.

.DESCRIPTION
  v3.26.0_hotfix_018 (2026-05-14) Choi's request:
    1. "AI 권고 SQL" showed the original SQL again on the left -
       redundant (already in the query body on screen left).
       -> remove the original column.
    2. Tuned SQL came back as one long line - hard to read.
       Regex post-formatting broke IN-lists / function args
       (split on every comma).
       -> Choi's insight: have the AI format it during tuning.

  Files (2 modified):
    backend/services/ai_provider.py
      - SYSTEM_PROMPT_SQL_TUNING: added formatting rules
        (newline before major clauses, indent SELECT columns,
         keep IN-lists / function args on one line,
         indent subqueries by paren depth, reference original).
      - _build_prompt(): final instruction reinforces formatting.
      -> AI returns tuned_sql already formatted. No extra LLM call.
    frontend/src/pages/dev/QueryTuningPanel.tsx
      - DiffView (2-column original|tuned) replaced by
        TunedSqlView (single column, tuned only).
      - displays AI-formatted SQL as-is (no regex reformatting).

  originalSql prop kept on the component interface for backward
  compatibility with callers - simply no longer rendered.

  backend change -> must clear __pycache__ + restart backend.
  frontend change -> Vite HMR.
#>

$ErrorActionPreference = "Stop"

$SCRIPT_DIR = $PSScriptRoot
if (-not $SCRIPT_DIR) { $SCRIPT_DIR = (Get-Location).Path }
$BACKEND_DIR = Split-Path $SCRIPT_DIR -Parent
$ITOPS_ROOT = Split-Path $BACKEND_DIR -Parent

Write-Host ""
Write-Host "===============================================" -ForegroundColor Cyan
Write-Host " v3.26.0 hotfix_018 - Tuning Result + AI Format" -ForegroundColor Cyan
Write-Host "===============================================" -ForegroundColor Cyan

$ap = "$ITOPS_ROOT\backend\services\ai_provider.py"
$qp = "$ITOPS_ROOT\frontend\src\pages\dev\QueryTuningPanel.tsx"

if (-not (Test-Path $ap)) {
    Write-Host "[FAIL] ai_provider.py not found" -ForegroundColor Red
    exit 1
}
$ac = Get-Content $ap -Raw -Encoding UTF8
if ($ac -match "hotfix_018" -and $ac -match "tuned_sql 포맷 규칙") {
    Write-Host "[OK] ai_provider.py patched (prompt formatting rules)" -ForegroundColor Green
} else {
    Write-Host "[FAIL] ai_provider.py not patched - robocopy did not overwrite" -ForegroundColor Red
    exit 1
}

if (-not (Test-Path $qp)) {
    Write-Host "[FAIL] QueryTuningPanel.tsx not found" -ForegroundColor Red
    exit 1
}
$qc = Get-Content $qp -Raw -Encoding UTF8
if ($qc -match "hotfix_018" -and $qc -match "TunedSqlView" -and $qc -notmatch "DiffView") {
    Write-Host "[OK] QueryTuningPanel.tsx patched (single TunedSqlView)" -ForegroundColor Green
} else {
    Write-Host "[FAIL] QueryTuningPanel.tsx not patched" -ForegroundColor Red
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
Write-Host " hotfix_018 apply complete" -ForegroundColor Green
Write-Host "===============================================" -ForegroundColor Green
Write-Host ""
Write-Host "[!] BACKEND RESTART REQUIRED (ai_provider.py changed)" -ForegroundColor Yellow
Write-Host "    cd D:\project\itops\backend" -ForegroundColor White
Write-Host "    .\venv\Scripts\python.exe -m uvicorn main:app --host 0.0.0.0 --port 8000" -ForegroundColor White
Write-Host ""
Write-Host "Frontend: Vite HMR auto-reloads." -ForegroundColor Yellow
Write-Host ""
Write-Host "Verify - run a NEW AI query tuning (delete old cache first):" -ForegroundColor Yellow
Write-Host "  - 'AI 권고 SQL' shows only the tuned SQL (no original)" -ForegroundColor White
Write-Host "  - tuned SQL is line-broken by clause, indented" -ForegroundColor White
Write-Host "  - IN-lists and function args stay on one line" -ForegroundColor White
Write-Host ""
Write-Host "Note: cached tunings keep old formatting." -ForegroundColor Gray
Write-Host "      Use 재요청 (DELETE + re-tune) to get AI-formatted SQL." -ForegroundColor Gray
Write-Host ""
