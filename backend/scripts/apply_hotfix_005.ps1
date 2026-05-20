#requires -Version 5.1
<#
.SYNOPSIS
  ITOps v3.26.0 hotfix_005 - Korean mapping + UX (popup pan/zoom/resize/sidebar).

.DESCRIPTION
  v3.26.0_hotfix_005 (2026-05-14):
    Per Choi's request - 7 UX items + Korean mapping using existing assets:
      1. Block backdrop click close
      2. Resize handle (bottom-right corner)
      3. Pan (mouse drag) like PDF viewer
      4. Rich GUID list with ko_meaning
      5. Sidebar collapse/expand
      6. Mouse wheel zoom (Ctrl+wheel, cursor-based)
      7. Korean labels using existing _dict_cache + _build_meta_map assets

  Files (1 new + 4 modified):
    backend/services/ko_mapper.py            (NEW)
    backend/services/mdd_extractor.py        (modified)
    backend/api/mdd_router.py                (modified - /guids ko_meaning)
    frontend/src/components/PopupShell.tsx   (modified)
    frontend/src/pages/dev/MddSequenceDiagramPopup.tsx  (modified)
#>

$ErrorActionPreference = "Stop"

$SCRIPT_DIR = $PSScriptRoot
if (-not $SCRIPT_DIR) { $SCRIPT_DIR = (Get-Location).Path }
$BACKEND_DIR = Split-Path $SCRIPT_DIR -Parent
$ITOPS_ROOT = Split-Path $BACKEND_DIR -Parent

Write-Host ""
Write-Host "===============================================" -ForegroundColor Cyan
Write-Host " v3.26.0 hotfix_005 - Korean + UX" -ForegroundColor Cyan
Write-Host "===============================================" -ForegroundColor Cyan

# Verify files
$expected = @(
    "backend\services\ko_mapper.py",
    "backend\services\mdd_extractor.py",
    "backend\api\mdd_router.py",
    "frontend\src\components\PopupShell.tsx",
    "frontend\src\pages\dev\MddSequenceDiagramPopup.tsx"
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
Write-Host "[OK] 5 files present" -ForegroundColor Green

# Verify ko_mapper hooks into existing assets
$ko = Get-Content "$ITOPS_ROOT\backend\services\ko_mapper.py" -Raw -Encoding UTF8
if ($ko -match "_dict_cache" -and $ko -match "_build_meta_map") {
    Write-Host "[OK] ko_mapper reuses _dict_cache + _build_meta_map" -ForegroundColor Green
} else {
    Write-Host "[FAIL] ko_mapper does not reuse existing assets" -ForegroundColor Red
    exit 1
}

# Verify mdd_extractor has hotfix_005 marker
$ex = Get-Content "$ITOPS_ROOT\backend\services\mdd_extractor.py" -Raw -Encoding UTF8
if ($ex -match "hotfix_005" -and $ex -match "ko_action" -and $ex -match "ko_table") {
    Write-Host "[OK] mdd_extractor patched (ko_action / ko_table)" -ForegroundColor Green
} else {
    Write-Host "[FAIL] mdd_extractor not patched" -ForegroundColor Red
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
Write-Host " hotfix_005 apply complete" -ForegroundColor Green
Write-Host "===============================================" -ForegroundColor Green
Write-Host ""
Write-Host "Restart backend (ko_mapper imports debug_log_router._dict_cache)" -ForegroundColor Cyan
Write-Host "Browser Ctrl+Shift+R" -ForegroundColor Cyan
Write-Host ""
Write-Host "Verify in browser:" -ForegroundColor Yellow
Write-Host "  - Debug log -> [MDD bunsekdo] tab -> popup opens" -ForegroundColor White
Write-Host "  - Background click does NOT close (Esc or X button)" -ForegroundColor White
Write-Host "  - Bottom-right corner: resize handle drag" -ForegroundColor White
Write-Host "  - Canvas: drag to pan, Ctrl+wheel to zoom" -ForegroundColor White
Write-Host "  - Left sidebar: collapse/expand button" -ForegroundColor White
Write-Host "  - Lifelines: Korean name below English" -ForegroundColor White
Write-Host "  - Messages: Korean action [Korean table] below" -ForegroundColor White
Write-Host "  - GUID list: ko_meaning displayed prominently" -ForegroundColor White
Write-Host ""
