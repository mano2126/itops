#requires -Version 5.1
<#
.SYNOPSIS
  ITOps v3.26.0 hotfix_027 - Recent-upload list + download (frontend).

.DESCRIPTION
  v3.26.0_hotfix_027 (2026-05-14) Choi's request - frontend part of
  the upload-history feature (backend was hotfix_026):

  Each upload screen now shows a "recent uploads" list; clicking a
  row downloads the ORIGINAL file so the user can edit it and
  re-upload.

  New shared component:
    frontend/src/components/UploadHistoryPanel.tsx
      - lists recent uploads for a given kind
      - per-row original-file download
      - reused by both upload screens (asset reuse)

  Modified:
    frontend/src/pages/dev/DataModelImport.tsx
      - adds <UploadHistoryPanel> after the upload card
      - kind switches with the mode: new -> data_model,
        legacy -> data_model_legacy
    frontend/src/pages/dev/DebugDictionary.tsx
      - adds <UploadHistoryPanel kind="debug_dict"> inside ImportPanel

  Files (3: 1 new + 2 modified, frontend only):
    frontend/src/components/UploadHistoryPanel.tsx   (new)
    frontend/src/pages/dev/DataModelImport.tsx
    frontend/src/pages/dev/DebugDictionary.tsx

  Frontend only. Vite HMR.
  Prereq: hotfix_026 (backend upload-history APIs) must be applied
  and the backend restarted.
#>

$ErrorActionPreference = "Stop"

$SCRIPT_DIR = $PSScriptRoot
if (-not $SCRIPT_DIR) { $SCRIPT_DIR = (Get-Location).Path }
$BACKEND_DIR = Split-Path $SCRIPT_DIR -Parent
$ITOPS_ROOT = Split-Path $BACKEND_DIR -Parent

Write-Host ""
Write-Host "===============================================" -ForegroundColor Cyan
Write-Host " v3.26.0 hotfix_027 - Recent uploads (frontend)" -ForegroundColor Cyan
Write-Host "===============================================" -ForegroundColor Cyan

$cp = "$ITOPS_ROOT\frontend\src\components\UploadHistoryPanel.tsx"
$di = "$ITOPS_ROOT\frontend\src\pages\dev\DataModelImport.tsx"
$dd = "$ITOPS_ROOT\frontend\src\pages\dev\DebugDictionary.tsx"

$ok = $true

if (Test-Path $cp) {
    Write-Host "[OK] components/UploadHistoryPanel.tsx present" -ForegroundColor Green
} else {
    Write-Host "[FAIL] UploadHistoryPanel.tsx missing" -ForegroundColor Red
    $ok = $false
}

$dic = Get-Content $di -Raw -Encoding UTF8
if ($dic -match "hotfix_027" -and $dic -match "UploadHistoryPanel") {
    Write-Host "[OK] DataModelImport.tsx patched" -ForegroundColor Green
} else {
    Write-Host "[FAIL] DataModelImport.tsx not patched" -ForegroundColor Red
    $ok = $false
}

$ddc = Get-Content $dd -Raw -Encoding UTF8
if ($ddc -match "hotfix_027" -and $ddc -match "UploadHistoryPanel") {
    Write-Host "[OK] DebugDictionary.tsx patched" -ForegroundColor Green
} else {
    Write-Host "[FAIL] DebugDictionary.tsx not patched" -ForegroundColor Red
    $ok = $false
}

if (-not $ok) { exit 1 }

Write-Host ""
Write-Host "===============================================" -ForegroundColor Green
Write-Host " hotfix_027 apply complete" -ForegroundColor Green
Write-Host "===============================================" -ForegroundColor Green
Write-Host ""
Write-Host "Vite HMR auto-reloads. Refresh browser." -ForegroundColor Yellow
Write-Host ""
Write-Host "Verify:" -ForegroundColor Yellow
Write-Host "  - 테이블 카탈로그 > 엑셀 업로드: '최근 업로드 파일' panel" -ForegroundColor White
Write-Host "  - 디버그 사전 import panel: '최근 업로드 파일' list" -ForegroundColor White
Write-Host "  - upload a file -> it appears in the list" -ForegroundColor White
Write-Host "  - click download -> original file is downloaded" -ForegroundColor White
Write-Host ""
Write-Host "Prereq: hotfix_026 backend must be applied + restarted." -ForegroundColor Gray
Write-Host "Pre-026 uploads have no original (download -> notice)." -ForegroundColor Gray
Write-Host ""
