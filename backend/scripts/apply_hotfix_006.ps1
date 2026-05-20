#requires -Version 5.1
<#
.SYNOPSIS
  ITOps v3.26.0 hotfix_006 - Highlight killer-feature tabs.

.DESCRIPTION
  v3.26.0_hotfix_006 (2026-05-14):
    Per Choi's request - make MDD/Flow/Index tabs visible:
      - Vertical dashed divider separating existing tabs vs new
      - "NEW" badge floating above new section
      - Each new tab: gradient bg, colored left bar, accent border
      - "Open" badge on inactive tabs (signal it's clickable)
      - First-visit pulse animation (3 cycles, localStorage 1-time)
      - Hover effect (gradient deepens)

  Files (1 modified):
    frontend/src/pages/dev/DebugWorkspace.tsx
#>

$ErrorActionPreference = "Stop"

$SCRIPT_DIR = $PSScriptRoot
if (-not $SCRIPT_DIR) { $SCRIPT_DIR = (Get-Location).Path }
$BACKEND_DIR = Split-Path $SCRIPT_DIR -Parent
$ITOPS_ROOT = Split-Path $BACKEND_DIR -Parent

Write-Host ""
Write-Host "===============================================" -ForegroundColor Cyan
Write-Host " v3.26.0 hotfix_006 - Highlight new tabs" -ForegroundColor Cyan
Write-Host "===============================================" -ForegroundColor Cyan

$dw = "$ITOPS_ROOT\frontend\src\pages\dev\DebugWorkspace.tsx"
if (-not (Test-Path $dw)) {
    Write-Host "[FAIL] DebugWorkspace.tsx not found" -ForegroundColor Red
    exit 1
}

$content = Get-Content $dw -Raw -Encoding UTF8
if ($content -match "TabBtnHighlight" -and $content -match "tabPulse") {
    Write-Host "[OK] hotfix_006 patched (TabBtnHighlight + pulse animation)" -ForegroundColor Green
} else {
    Write-Host "[FAIL] file not patched - robocopy did not overwrite" -ForegroundColor Red
    Write-Host "  Try: robocopy ZIP\frontend D:\project\itops\frontend /E /IS" -ForegroundColor Yellow
    exit 1
}

Write-Host ""
Write-Host "===============================================" -ForegroundColor Green
Write-Host " hotfix_006 apply complete" -ForegroundColor Green
Write-Host "===============================================" -ForegroundColor Green
Write-Host ""
Write-Host "Frontend only - Vite HMR auto-reloads" -ForegroundColor Cyan
Write-Host "Browser Ctrl+Shift+R to see highlighted tabs" -ForegroundColor Cyan
Write-Host ""
Write-Host "First visit: new tabs pulse 3 times (gets your attention)" -ForegroundColor Yellow
Write-Host "After first click: pulse stops (localStorage remembers)" -ForegroundColor DarkGray
Write-Host ""
