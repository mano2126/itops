#requires -Version 5.1
<#
.SYNOPSIS
  ITOps v3.26.0 hotfix_033 - Query Tuner: dynamic statistics guide.

.DESCRIPTION
  v3.26.0_hotfix_033 (2026-05-14) Choi's request:

  The "통계정보 추가" section showed a FIXED statistics-collection
  SQL block hardcoded to table_name = 'CRZT_DT_M'. It should adapt
  to whatever query the user pastes, so they can copy it as-is, run
  it on the DB, and paste the result straight back.

  Fix (QueryTuner.tsx):
    - extractTableNames(sql): pulls table names after FROM / JOIN
      (schema.table -> table), in input order.
    - buildStatGuide(tables, sql): builds the statistics SQL using
      the first extracted table for the table_name filters, and the
      actual pasted query for EXPLAIN PLAN FOR.
    - the guide is recomputed live as the SQL input changes.
    - a "SQL 복사" button copies the whole generated guide to the
      clipboard.
    - shows which table(s) were detected; if none, a hint to paste
      a query first.

  Result: paste query -> guide auto-fills the right table + query
  -> copy -> run on DB -> paste result into the statistics box.

  File (1 modified, frontend only):
    frontend/src/pages/dev/QueryTuner.tsx

  Frontend only. Vite HMR.
  Built on top of hotfix_032 (tuning history) - apply 032 first.
#>

$ErrorActionPreference = "Stop"

$SCRIPT_DIR = $PSScriptRoot
if (-not $SCRIPT_DIR) { $SCRIPT_DIR = (Get-Location).Path }
$BACKEND_DIR = Split-Path $SCRIPT_DIR -Parent
$ITOPS_ROOT = Split-Path $BACKEND_DIR -Parent

Write-Host ""
Write-Host "===============================================" -ForegroundColor Cyan
Write-Host " v3.26.0 hotfix_033 - Dynamic stats guide" -ForegroundColor Cyan
Write-Host "===============================================" -ForegroundColor Cyan

$qt = "$ITOPS_ROOT\frontend\src\pages\dev\QueryTuner.tsx"

if (-not (Test-Path $qt)) {
    Write-Host "[FAIL] QueryTuner.tsx not found" -ForegroundColor Red
    exit 1
}
$qc = Get-Content $qt -Raw -Encoding UTF8
if ($qc -match "hotfix_033" -and $qc -match "extractTableNames" -and $qc -match "buildStatGuide") {
    Write-Host "[OK] QueryTuner.tsx patched (dynamic statistics guide)" -ForegroundColor Green
} else {
    Write-Host "[FAIL] QueryTuner.tsx not patched - robocopy did not overwrite" -ForegroundColor Red
    exit 1
}
if ($qc -match "hotfix_032") {
    Write-Host "[OK] hotfix_032 (tuning history) present in same file" -ForegroundColor Green
} else {
    Write-Host "[WARN] hotfix_032 markers not found - apply 032 first" -ForegroundColor Yellow
}

Write-Host ""
Write-Host "===============================================" -ForegroundColor Green
Write-Host " hotfix_033 apply complete" -ForegroundColor Green
Write-Host "===============================================" -ForegroundColor Green
Write-Host ""
Write-Host "Vite HMR auto-reloads. Refresh the browser." -ForegroundColor Yellow
Write-Host ""
Write-Host "Verify (IT개발 > Query 튜너 > 통계정보 추가):" -ForegroundColor Yellow
Write-Host "  - paste a query in the SQL box" -ForegroundColor White
Write-Host "  - the stats guide table_name now matches that query" -ForegroundColor White
Write-Host "  - EXPLAIN PLAN FOR shows the actual pasted query" -ForegroundColor White
Write-Host "  - 'SQL 복사' button copies the whole guide" -ForegroundColor White
Write-Host "  - run it on the DB, paste result into the box below" -ForegroundColor White
Write-Host ""
