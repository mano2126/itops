#requires -Version 5.1
<#
.SYNOPSIS
  ITOps v3.26.0 hotfix_007 - Flow Animation (4th killer feature).

.DESCRIPTION
  v3.26.0_hotfix_007 (2026-05-14):
    Per Choi's vision - "Person walks through objects step by step":
      - Backend: services/flow_animation.py
          * Combines mdd_extractor + DebugLogParameter (REQ_BIZ/RES_BIZ) + ko_mapper
          * Returns steps[] with from/to/inputs/outputs/laptime per step
      - Backend: api/mdd_router.py
          * GET /debug-logs/{id}/flow-animation?guid=xxx
      - Frontend: pages/dev/FlowAnimationPopup.tsx
          * Play/pause/reset/prev/next controls + speed slider 0.5-3x
          * Animated person moving between lifelines
          * Numbered trail accumulates (curved line, tier color)
          * Inputs panel on first step, outputs on last
      - Frontend: pages/dev/DebugWorkspace.tsx
          * 4th highlighted tab "거래 재생" (purple accent)

  Files (1 new backend + 1 modified backend + 1 new frontend + 1 modified frontend):
    backend/services/flow_animation.py        (NEW)
    backend/api/mdd_router.py                 (modified - /flow-animation endpoint)
    frontend/src/pages/dev/FlowAnimationPopup.tsx  (NEW)
    frontend/src/pages/dev/DebugWorkspace.tsx (modified - 4th tab + popup render)
#>

$ErrorActionPreference = "Stop"

$SCRIPT_DIR = $PSScriptRoot
if (-not $SCRIPT_DIR) { $SCRIPT_DIR = (Get-Location).Path }
$BACKEND_DIR = Split-Path $SCRIPT_DIR -Parent
$ITOPS_ROOT = Split-Path $BACKEND_DIR -Parent

Write-Host ""
Write-Host "===============================================" -ForegroundColor Cyan
Write-Host " v3.26.0 hotfix_007 - Flow Animation" -ForegroundColor Cyan
Write-Host "===============================================" -ForegroundColor Cyan

# Verify files
$expected = @(
    "backend\services\flow_animation.py",
    "backend\api\mdd_router.py",
    "frontend\src\pages\dev\FlowAnimationPopup.tsx",
    "frontend\src\pages\dev\DebugWorkspace.tsx"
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
Write-Host "[OK] 4 files present" -ForegroundColor Green

# Verify flow_animation reuses existing assets
$fa = Get-Content "$ITOPS_ROOT\backend\services\flow_animation.py" -Raw -Encoding UTF8
if ($fa -match "from services.mdd_extractor" -and $fa -match "from services.ko_mapper" -and $fa -match "DebugLogParameter") {
    Write-Host "[OK] flow_animation reuses mdd_extractor + ko_mapper + DebugLogParameter" -ForegroundColor Green
} else {
    Write-Host "[FAIL] flow_animation does not reuse existing assets" -ForegroundColor Red
    exit 1
}

# Verify mdd_router has flow-animation endpoint
$mr = Get-Content "$ITOPS_ROOT\backend\api\mdd_router.py" -Raw -Encoding UTF8
if ($mr -match "/flow-animation" -and $mr -match "build_animation_steps") {
    Write-Host "[OK] mdd_router has /flow-animation endpoint" -ForegroundColor Green
} else {
    Write-Host "[FAIL] mdd_router missing flow-animation endpoint" -ForegroundColor Red
    exit 1
}

# Verify DebugWorkspace has 4th tab
$dw = Get-Content "$ITOPS_ROOT\frontend\src\pages\dev\DebugWorkspace.tsx" -Raw -Encoding UTF8
if ($dw -match "FlowAnimationPopup" -and $dw -match "flowPlayPopupOpen" -and $dw -match "label=`"거래 재생`"") {
    Write-Host "[OK] DebugWorkspace has 4th 거래 재생 tab + popup render" -ForegroundColor Green
} else {
    Write-Host "[FAIL] DebugWorkspace not patched" -ForegroundColor Red
    exit 1
}

# Clean pycache
$cleaned = 0
Get-ChildItem -Path "$ITOPS_ROOT\backend" -Recurse -Directory -Filter "__pycache__" -ErrorAction SilentlyContinue | ForEach-Object {
    Remove-Item $_.FullName -Recurse -Force -ErrorAction SilentlyContinue
    $cleaned++
}
Write-Host "[OK] cleaned $cleaned __pycache__" -ForegroundColor Green

Write-Host ""
Write-Host "===============================================" -ForegroundColor Green
Write-Host " hotfix_007 apply complete" -ForegroundColor Green
Write-Host "===============================================" -ForegroundColor Green
Write-Host ""
Write-Host "Restart backend (flow_animation imports needed)" -ForegroundColor Cyan
Write-Host "Browser Ctrl+Shift+R for HMR" -ForegroundColor Cyan
Write-Host ""
Write-Host "Verify:" -ForegroundColor Yellow
Write-Host "  - Debug log -> tab area has 4 new tabs now" -ForegroundColor White
Write-Host "  - Click [거래 재생] -> popup opens" -ForegroundColor White
Write-Host "  - Select a GUID from left sidebar" -ForegroundColor White
Write-Host "  - Click [재생] -> person moves through objects" -ForegroundColor White
Write-Host "  - Trail accumulates (numbered curved lines)" -ForegroundColor White
Write-Host "  - First step: inputs panel (REQ_BIZ from DebugLogParameter)" -ForegroundColor White
Write-Host "  - Last step: outputs panel (RES_BIZ from DebugLogParameter)" -ForegroundColor White
Write-Host "  - Speed slider 0.5x-3x, prev/next, reset all work" -ForegroundColor White
Write-Host ""
