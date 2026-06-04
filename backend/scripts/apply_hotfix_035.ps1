#requires -Version 5.1
<#
.SYNOPSIS
  ITOps v3.26.0 hotfix_035 - Asset register: guide arrow placement.

.DESCRIPTION
  v3.26.0_hotfix_035 (2026-05-14) Choi's request:

  On 정보보호 > 자산 등록 (개별 자산 등록) the step-4 guide
  "등록 버튼을 클릭하세요" had its down-arrow AFTER the text. With
  the guide box left-aligned (left:0), the arrow ended up to the
  RIGHT of the text - pointing toward the [초기화] button instead
  of [✚ 자산 등록]. Users kept clicking 초기화.

  Fix: swap the order so the arrow comes BEFORE the text. The
  left:0 arrow now sits directly above the [✚ 자산 등록] button
  (also the first, left-most button), so the guide points at the
  correct button.

  File (1 modified, frontend only):
    frontend/src/security/pages/OtherPages.jsx
      (PageUpload - 개별 자산 등록 form)

  Note: this file is the SecurityScanKit area integrated into the
  ITOps frontend (.jsx). Only the two <span> elements inside the
  guideStep===4 block were reordered - no logic change.

  Frontend only. Vite HMR.
#>

$ErrorActionPreference = "Stop"

$SCRIPT_DIR = $PSScriptRoot
if (-not $SCRIPT_DIR) { $SCRIPT_DIR = (Get-Location).Path }
$BACKEND_DIR = Split-Path $SCRIPT_DIR -Parent
$ITOPS_ROOT = Split-Path $BACKEND_DIR -Parent

Write-Host ""
Write-Host "===============================================" -ForegroundColor Cyan
Write-Host " v3.26.0 hotfix_035 - Guide arrow placement" -ForegroundColor Cyan
Write-Host "===============================================" -ForegroundColor Cyan

$op = "$ITOPS_ROOT\frontend\src\security\pages\OtherPages.jsx"

if (-not (Test-Path $op)) {
    Write-Host "[FAIL] OtherPages.jsx not found" -ForegroundColor Red
    Write-Host "       expected: $op" -ForegroundColor Gray
    exit 1
}
$oc = Get-Content $op -Raw -Encoding UTF8
if ($oc -match "hotfix_035") {
    Write-Host "[OK] OtherPages.jsx patched (arrow before text)" -ForegroundColor Green
} else {
    Write-Host "[FAIL] OtherPages.jsx not patched - robocopy did not overwrite" -ForegroundColor Red
    exit 1
}

Write-Host ""
Write-Host "===============================================" -ForegroundColor Green
Write-Host " hotfix_035 apply complete" -ForegroundColor Green
Write-Host "===============================================" -ForegroundColor Green
Write-Host ""
Write-Host "Vite HMR auto-reloads. Refresh the browser." -ForegroundColor Yellow
Write-Host ""
Write-Host "Verify (정보보호 > 자산 등록 > 개별 자산 등록):" -ForegroundColor Yellow
Write-Host "  - fill the form to the last step" -ForegroundColor White
Write-Host "  - the '등록 버튼을 클릭하세요' guide arrow is now on the" -ForegroundColor White
Write-Host "    LEFT of the text, above the [자산 등록] button" -ForegroundColor White
Write-Host ""
