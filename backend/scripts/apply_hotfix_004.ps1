#requires -Version 5.1
<#
.SYNOPSIS
  ITOps v3.26.0 hotfix_004 - Popup conversion + Korean labels.

.DESCRIPTION
  v3.26.0_hotfix_004 (2026-05-14):
    Per Choi's request:
      - Tab click -> popup modal (was: render inside tab)
      - Large screen utilization (StarUML-like)
      - Korean labels throughout

  New files:
    frontend/src/components/PopupShell.tsx
    frontend/src/pages/dev/MddSequenceDiagramPopup.tsx
    frontend/src/pages/dev/FlowTreePopup.tsx
    frontend/src/pages/dev/IndexAdvisorPopup.tsx

  Modified:
    frontend/src/pages/dev/DebugWorkspace.tsx
#>

$ErrorActionPreference = "Stop"

$SCRIPT_DIR = $PSScriptRoot
if (-not $SCRIPT_DIR) { $SCRIPT_DIR = (Get-Location).Path }
$BACKEND_DIR = Split-Path $SCRIPT_DIR -Parent
$ITOPS_ROOT = Split-Path $BACKEND_DIR -Parent

Write-Host ""
Write-Host "===============================================" -ForegroundColor Cyan
Write-Host " v3.26.0 hotfix_004 - Popup + Korean labels" -ForegroundColor Cyan
Write-Host "===============================================" -ForegroundColor Cyan

# Verify new files
$expected = @(
    "frontend\src\components\PopupShell.tsx",
    "frontend\src\pages\dev\MddSequenceDiagramPopup.tsx",
    "frontend\src\pages\dev\FlowTreePopup.tsx",
    "frontend\src\pages\dev\IndexAdvisorPopup.tsx"
)
$missing = @()
foreach ($f in $expected) {
    if (-not (Test-Path (Join-Path $ITOPS_ROOT $f))) {
        $missing += $f
    }
}
if ($missing.Count -gt 0) {
    Write-Host "[FAIL] missing files:" -ForegroundColor Red
    foreach ($m in $missing) { Write-Host "  - $m" -ForegroundColor Yellow }
    exit 1
}
Write-Host "[OK] 4 new files present" -ForegroundColor Green

# Verify DebugWorkspace.tsx has popup code
$dw = "$ITOPS_ROOT\frontend\src\pages\dev\DebugWorkspace.tsx"
$dwContent = Get-Content $dw -Raw -Encoding UTF8
if ($dwContent -match "MddSequenceDiagramPopup" -and $dwContent -match "mddPopupOpen") {
    Write-Host "[OK] DebugWorkspace.tsx popup code present" -ForegroundColor Green
} else {
    Write-Host "[FAIL] DebugWorkspace.tsx not patched - robocopy did not overwrite" -ForegroundColor Red
    Write-Host "       Copy manually:" -ForegroundColor Yellow
    Write-Host "       Copy-Item ZIP_PATH\frontend\src\pages\dev\DebugWorkspace.tsx -> $dw" -ForegroundColor White
    exit 1
}

Write-Host ""
Write-Host "===============================================" -ForegroundColor Green
Write-Host " hotfix_004 apply complete" -ForegroundColor Green
Write-Host "===============================================" -ForegroundColor Green
Write-Host ""
Write-Host "Vite HMR will auto-reload. Browser refresh enough." -ForegroundColor Cyan
Write-Host "Backend restart NOT required (frontend only change)." -ForegroundColor DarkGray
Write-Host ""
