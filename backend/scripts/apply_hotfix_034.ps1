#requires -Version 5.1
<#
.SYNOPSIS
  ITOps v3.26.0 hotfix_034 - System Settings: model dropdown + layout.

.DESCRIPTION
  v3.26.0_hotfix_034 (2026-05-14) Choi's request for 공통 설정:

  (1) Model field was a free-text input - hard to pick an actually
      installed model. Now a <select> dropdown:
      - on page load it calls /ollama/test once and fills the
        dropdown from the returned models[] (no backend change -
        reuses the existing endpoint).
      - "목록 새로고침" re-loads the list (useful after a GPU swap
        or pulling a new model).
      - "직접 입력" toggle falls back to a text input when Ollama
        is down or the model is not installed yet.
      - the current saved model is always shown as an option even
        if not in the list.
      - timeout max raised 300 -> 900 (14B on CPU can need 300-600s).

  (2) The page was centered (p-4 max-w-5xl mx-auto). Now left-
      aligned like the other screens (max-w / mx-auto removed).

  (3) Header unified to match the 시스템 로그 (SystemLogs) screen:
      space-y-3 + flex items-baseline + small h1 with a "/ subtitle"
      in muted text. (Previously a one-off centered header.)

  File (1 modified, frontend only):
    frontend/src/pages/dev/SystemSettings.tsx

  Frontend only. Vite HMR. Backend unchanged (reuses /ollama/test).
#>

$ErrorActionPreference = "Stop"

$SCRIPT_DIR = $PSScriptRoot
if (-not $SCRIPT_DIR) { $SCRIPT_DIR = (Get-Location).Path }
$BACKEND_DIR = Split-Path $SCRIPT_DIR -Parent
$ITOPS_ROOT = Split-Path $BACKEND_DIR -Parent

Write-Host ""
Write-Host "===============================================" -ForegroundColor Cyan
Write-Host " v3.26.0 hotfix_034 - System Settings UI" -ForegroundColor Cyan
Write-Host "===============================================" -ForegroundColor Cyan

# SystemSettings.tsx could live in pages/dev or pages/admin - search
$candidates = @(
    "$ITOPS_ROOT\frontend\src\pages\dev\SystemSettings.tsx",
    "$ITOPS_ROOT\frontend\src\pages\admin\SystemSettings.tsx",
    "$ITOPS_ROOT\frontend\src\pages\SystemSettings.tsx"
)
$target = $null
foreach ($c in $candidates) {
    if (Test-Path $c) { $target = $c; break }
}
if (-not $target) {
    $found = Get-ChildItem -Path "$ITOPS_ROOT\frontend\src" -Filter "SystemSettings.tsx" -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($found) { $target = $found.FullName }
}
if (-not $target) {
    Write-Host "[FAIL] SystemSettings.tsx not found under frontend\src" -ForegroundColor Red
    exit 1
}
Write-Host "[INFO] target: $target" -ForegroundColor Gray

$sc = Get-Content $target -Raw -Encoding UTF8
if ($sc -match "hotfix_034" -and $sc -match "loadModels" -and $sc -match "modelManual") {
    Write-Host "[OK] SystemSettings.tsx patched (dropdown + layout + header)" -ForegroundColor Green
} else {
    Write-Host "[FAIL] SystemSettings.tsx not patched - robocopy did not overwrite" -ForegroundColor Red
    Write-Host "       (this hotfix expects pages/dev/SystemSettings.tsx)" -ForegroundColor Gray
    exit 1
}

Write-Host ""
Write-Host "===============================================" -ForegroundColor Green
Write-Host " hotfix_034 apply complete" -ForegroundColor Green
Write-Host "===============================================" -ForegroundColor Green
Write-Host ""
Write-Host "Vite HMR auto-reloads. Refresh the browser." -ForegroundColor Yellow
Write-Host ""
Write-Host "Verify (시스템 관리 > 공통 설정):" -ForegroundColor Yellow
Write-Host "  - page is left-aligned (no longer centered)" -ForegroundColor White
Write-Host "  - header matches 시스템 로그 style" -ForegroundColor White
Write-Host "  - model field is a dropdown of installed models" -ForegroundColor White
Write-Host "  - '목록 새로고침' reloads, '직접 입력' toggles text mode" -ForegroundColor White
Write-Host "  - timeout accepts up to 900" -ForegroundColor White
Write-Host ""
Write-Host "Note: if SystemSettings.tsx is NOT under pages\dev, adjust" -ForegroundColor Gray
Write-Host "      the ZIP path to its real folder before robocopy." -ForegroundColor Gray
Write-Host ""
