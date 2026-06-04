#requires -Version 5.1
<#
.SYNOPSIS
  ITOps v3.26.0 hotfix_032 - Query Tuner: tuning history + before/after.

.DESCRIPTION
  v3.26.0_hotfix_032 (2026-05-14) Choi's request for the Query Tuner:

  Running 튜닝 실행 repeatedly should accumulate results into a
  collapsible list ABOVE the result area, so different AI models can
  be compared. Selecting a list item shows that run's tuned SQL and
  a before/after improvement view below.

  The result panel is now 3 sections:
    [top]    튜닝 이력 - collapsible list. Each run = model name /
             relative time / duration / #seq. Selected row is
             highlighted; clicking a row switches the view to it.
             History is stored in localStorage (key
             itops_query_tuning_history, max 30), so it survives a
             page refresh. A trash button clears it.
    [middle] 튜닝 후 SQL - tuned SQL of the selected run, with
             copy / download.
    [bottom] 전 · 후 개선점 - original | tuned side by side, with
             changed lines highlighted (red - on the left, green +
             on the right), then the AI explanation and meta.

  The before/after diff reuses sqlUtils.simpleDiffLines (existing
  asset). The original (input) SQL is stored in each history item
  so before/after is always available.

  File (1 modified, frontend only):
    frontend/src/pages/dev/QueryTuner.tsx

  Frontend only. Vite HMR.
  Prereq: sqlUtils.ts must already export simpleDiffLines
  (hotfix_019). It does in the current tree.
#>

$ErrorActionPreference = "Stop"

$SCRIPT_DIR = $PSScriptRoot
if (-not $SCRIPT_DIR) { $SCRIPT_DIR = (Get-Location).Path }
$BACKEND_DIR = Split-Path $SCRIPT_DIR -Parent
$ITOPS_ROOT = Split-Path $BACKEND_DIR -Parent

Write-Host ""
Write-Host "===============================================" -ForegroundColor Cyan
Write-Host " v3.26.0 hotfix_032 - Query Tuner history" -ForegroundColor Cyan
Write-Host "===============================================" -ForegroundColor Cyan

$qt = "$ITOPS_ROOT\frontend\src\pages\dev\QueryTuner.tsx"

if (-not (Test-Path $qt)) {
    Write-Host "[FAIL] QueryTuner.tsx not found" -ForegroundColor Red
    exit 1
}
$qc = Get-Content $qt -Raw -Encoding UTF8
if ($qc -match "hotfix_032" -and $qc -match "TuneHistoryItem" -and $qc -match "DiffPane") {
    Write-Host "[OK] QueryTuner.tsx patched (history + before/after)" -ForegroundColor Green
} else {
    Write-Host "[FAIL] QueryTuner.tsx not patched - robocopy did not overwrite" -ForegroundColor Red
    exit 1
}

# sanity: sqlUtils must export simpleDiffLines
$su = "$ITOPS_ROOT\frontend\src\utils\sqlUtils.ts"
if (Test-Path $su) {
    $suc = Get-Content $su -Raw -Encoding UTF8
    if ($suc -match "simpleDiffLines") {
        Write-Host "[OK] sqlUtils.ts exports simpleDiffLines" -ForegroundColor Green
    } else {
        Write-Host "[WARN] sqlUtils.ts has no simpleDiffLines - apply hotfix_019 first" -ForegroundColor Yellow
    }
}

Write-Host ""
Write-Host "===============================================" -ForegroundColor Green
Write-Host " hotfix_032 apply complete" -ForegroundColor Green
Write-Host "===============================================" -ForegroundColor Green
Write-Host ""
Write-Host "Vite HMR auto-reloads. Refresh the browser." -ForegroundColor Yellow
Write-Host ""
Write-Host "Verify (IT개발 > Query 튜너):" -ForegroundColor Yellow
Write-Host "  - run 튜닝 실행 a few times, switching AI model" -ForegroundColor White
Write-Host "  - result panel top: '튜닝 이력' collapsible list" -ForegroundColor White
Write-Host "  - click a list item -> tuned SQL + before/after below" -ForegroundColor White
Write-Host "  - before/after highlights changed lines (red/green)" -ForegroundColor White
Write-Host "  - refresh the page -> history persists (localStorage)" -ForegroundColor White
Write-Host ""
