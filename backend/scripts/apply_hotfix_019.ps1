#requires -Version 5.1
<#
.SYNOPSIS
  ITOps v3.26.0 hotfix_019 - Deterministic SQL formatter + copy button.

.DESCRIPTION
  v3.26.0_hotfix_019 (2026-05-14) Choi's request:
    hotfix_018 made the AI format the tuned SQL via prompt, but:
      - AI used TAB indentation -> source analyzer rejects it
      - subquery indentation was inconsistent
      - AI is non-deterministic -> no formatting consistency
    Root cause: formatting must be deterministic. The AI tunes
    (improves SQL meaning); the frontend formats.

  Files (2 modified, frontend only):
    frontend/src/utils/sqlUtils.ts
      - formatSql() rewritten as a deterministic token parser:
        * SPACE indentation only (never tab)
        * paren-kind aware: subquery '(' indents inner clauses
          by one more level; function '(' keeps args on one line
        * clause-separating commas (SELECT cols, FROM inline views)
          break to a new line (leading comma); function-argument
          commas do not
        * SELECT/FROM/WHERE/GROUP BY/ORDER BY/AND/OR start new lines
        * string literals and comments preserved verbatim
    frontend/src/pages/dev/QueryTuningPanel.tsx
      - DiffView (2-column) replaced by TunedSqlView (single column)
      - tuned SQL is run through formatSql before display
      - COPY button added (clipboard, with execCommand fallback)

  Frontend only. No backend change, no restart. Vite HMR.

  Note: the AI prompt formatting hints from hotfix_018 remain in
  ai_provider.py but are now harmless - the frontend formatter has
  the final say on layout.
#>

$ErrorActionPreference = "Stop"

$SCRIPT_DIR = $PSScriptRoot
if (-not $SCRIPT_DIR) { $SCRIPT_DIR = (Get-Location).Path }
$BACKEND_DIR = Split-Path $SCRIPT_DIR -Parent
$ITOPS_ROOT = Split-Path $BACKEND_DIR -Parent

Write-Host ""
Write-Host "===============================================" -ForegroundColor Cyan
Write-Host " v3.26.0 hotfix_019 - SQL Formatter + Copy" -ForegroundColor Cyan
Write-Host "===============================================" -ForegroundColor Cyan

$su = "$ITOPS_ROOT\frontend\src\utils\sqlUtils.ts"
$qp = "$ITOPS_ROOT\frontend\src\pages\dev\QueryTuningPanel.tsx"

if (-not (Test-Path $su)) {
    Write-Host "[FAIL] sqlUtils.ts not found" -ForegroundColor Red
    exit 1
}
$sc = Get-Content $su -Raw -Encoding UTF8
if ($sc -match "hotfix_019" -and $sc -match "결정적") {
    Write-Host "[OK] sqlUtils.ts patched (deterministic formatSql)" -ForegroundColor Green
} else {
    Write-Host "[FAIL] sqlUtils.ts not patched - robocopy did not overwrite" -ForegroundColor Red
    exit 1
}

if (-not (Test-Path $qp)) {
    Write-Host "[FAIL] QueryTuningPanel.tsx not found" -ForegroundColor Red
    exit 1
}
$qc = Get-Content $qp -Raw -Encoding UTF8
if ($qc -match "hotfix_019" -and $qc -match "TunedSqlView" -and $qc -match "handleCopy") {
    Write-Host "[OK] QueryTuningPanel.tsx patched (TunedSqlView + copy)" -ForegroundColor Green
} else {
    Write-Host "[FAIL] QueryTuningPanel.tsx not patched" -ForegroundColor Red
    exit 1
}

Write-Host ""
Write-Host "===============================================" -ForegroundColor Green
Write-Host " hotfix_019 apply complete" -ForegroundColor Green
Write-Host "===============================================" -ForegroundColor Green
Write-Host ""
Write-Host "Vite HMR auto-reloads. Refresh browser." -ForegroundColor Yellow
Write-Host ""
Write-Host "Verify - open an AI tuning result:" -ForegroundColor Yellow
Write-Host "  - tuned SQL indented with SPACES (no tabs)" -ForegroundColor White
Write-Host "  - subqueries / inline views indented by depth" -ForegroundColor White
Write-Host "  - IN-lists and function args stay on one line" -ForegroundColor White
Write-Host "  - copy button works (paste to confirm)" -ForegroundColor White
Write-Host ""
Write-Host "Note: cached tunings re-format on display now -" -ForegroundColor Gray
Write-Host "      no need to re-tune. formatSql runs at render time." -ForegroundColor Gray
Write-Host ""
