#requires -Version 5.1
<#
.SYNOPSIS
  ITOps v3.26.0 hotfix_036 - Security guide: SMB cmd fix (verify run).

.DESCRIPTION
  v3.26.0_hotfix_036 (2026-05-14) Choi's request - SMB first, then
  roll out to all guides once verified.

  Root cause (confirmed from Choi's PowerShell error):
    The 정보보호 조치 가이드 commands lost their backslashes.
    "HKLM:\SYSTEM\CurrentControlSet\..." was rendered as
    "HKLM:SYSTEMCurrentControlSet..." -> "path not found".
    Three defects combined:
      (1) cmd strings used JS escapes (\S \C \L \P) so the
          backslashes were eaten by the JS string literal.
      (2) the copy button used navigator.clipboard, which is
          undefined on http + IP (172.17.230.120) - silent no-op.
      (3) popup HTML did not escape < > & in commands.

  This hotfix fixes the SMB guide (PORT-00445) only, as a
  verification step:
    - SMB cmd values converted from "\n strings" to string ARRAYS
      (one line per element) - no \n parsing, backslashes safe.
    - cmdToLines / cmdToText / fallbackCopy / escapeHtml helpers
      added; processing accepts BOTH arrays and old strings, so
      the other 80+ guides keep working unchanged.
    - copy paths (inline panel + popup) now fall back to
      execCommand on http+IP.
    - popup commands HTML-escaped.

  File (1 modified, frontend only):
    frontend/src/security/pages/OtherPages.jsx

  Built on hotfix_035. Frontend only. Vite HMR.

  After Choi confirms the SMB guide copies + runs correctly, the
  same array conversion will be rolled out to all guides.
#>

$ErrorActionPreference = "Stop"

$SCRIPT_DIR = $PSScriptRoot
if (-not $SCRIPT_DIR) { $SCRIPT_DIR = (Get-Location).Path }
$BACKEND_DIR = Split-Path $SCRIPT_DIR -Parent
$ITOPS_ROOT = Split-Path $BACKEND_DIR -Parent

Write-Host ""
Write-Host "===============================================" -ForegroundColor Cyan
Write-Host " v3.26.0 hotfix_036 - SMB guide cmd fix" -ForegroundColor Cyan
Write-Host "===============================================" -ForegroundColor Cyan

$op = "$ITOPS_ROOT\frontend\src\security\pages\OtherPages.jsx"

if (-not (Test-Path $op)) {
    Write-Host "[FAIL] OtherPages.jsx not found" -ForegroundColor Red
    exit 1
}
$oc = Get-Content $op -Raw -Encoding UTF8
if ($oc -match "hotfix_036" -and $oc -match "cmdToLines" -and $oc -match "fallbackCopy") {
    Write-Host "[OK] OtherPages.jsx patched (SMB cmd array + copy fallback)" -ForegroundColor Green
} else {
    Write-Host "[FAIL] OtherPages.jsx not patched - robocopy did not overwrite" -ForegroundColor Red
    exit 1
}

Write-Host ""
Write-Host "===============================================" -ForegroundColor Green
Write-Host " hotfix_036 apply complete" -ForegroundColor Green
Write-Host "===============================================" -ForegroundColor Green
Write-Host ""
Write-Host "Vite HMR auto-reloads. Refresh the browser." -ForegroundColor Yellow
Write-Host ""
Write-Host "Verify (정보보호 > PORT-00445 SMB > 가이드):" -ForegroundColor Yellow
Write-Host "  - open the SMB guide popup" -ForegroundColor White
Write-Host "  - STEP 2 command must show:" -ForegroundColor White
Write-Host "      HKLM:\SYSTEM\CurrentControlSet\Services\..." -ForegroundColor Gray
Write-Host "    (backslashes present)" -ForegroundColor White
Write-Host "  - click the copy button -> '복사됨'" -ForegroundColor White
Write-Host "  - paste into PowerShell -> path is correct, runs OK" -ForegroundColor White
Write-Host ""
Write-Host "If SMB is correct, the same fix rolls out to all guides." -ForegroundColor Cyan
Write-Host ""
