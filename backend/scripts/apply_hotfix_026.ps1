#requires -Version 5.1
<#
.SYNOPSIS
  ITOps v3.26.0 hotfix_026 - Upload history + original-file retention.

.DESCRIPTION
  v3.26.0_hotfix_026 (2026-05-14) Choi's request:
  Data-model (Excel) and debug-dictionary (.dat) upload screens need
  a "recent uploads" list with a download of the ORIGINAL file, so a
  user can download -> edit -> re-upload.

  Root-cause finding: both import endpoints received the file into a
  tempfile / memory, parsed it, and discarded the original. Nothing
  was retained, so a download was impossible.

  Fix (this hotfix = backend part 1):
    - new model UploadHistory (models/upload_history.py): one row per
      upload, with original filename, stored path, size, uploader,
      row count, status.
    - data_model_router.py: import / import-legacy now save the
      original file under backend/data/uploads/data_model[_legacy]/
      and record an UploadHistory row. New endpoints:
        GET /api/data-models/upload-history
        GET /api/data-models/upload-history/{id}/download
    - debug_log_router.py: dict import saves the original under
      backend/data/uploads/debug_dict/ and records history. New:
        GET /api/debug-dict/upload-history
        GET /api/debug-dict/upload-history/{id}/download

  IMPORTANT: only uploads made AFTER this hotfix have a retained
  original. Pre-hotfix uploads cannot be downloaded (no original).

  Files (4: 1 new + 3 modified, backend only):
    backend/models/upload_history.py        (new)
    backend/models/__init__.py              (register UploadHistory)
    backend/api/data_model_router.py
    backend/api/debug_log_router.py

  New table `upload_history` is created by SQLAlchemy create_all on
  backend startup. Backend change -> clear __pycache__ + restart.

  Next: hotfix_027 = the two frontend upload screens (recent-file
  list + download button).
#>

$ErrorActionPreference = "Stop"

$SCRIPT_DIR = $PSScriptRoot
if (-not $SCRIPT_DIR) { $SCRIPT_DIR = (Get-Location).Path }
$BACKEND_DIR = Split-Path $SCRIPT_DIR -Parent
$ITOPS_ROOT = Split-Path $BACKEND_DIR -Parent

Write-Host ""
Write-Host "===============================================" -ForegroundColor Cyan
Write-Host " v3.26.0 hotfix_026 - Upload history (backend)" -ForegroundColor Cyan
Write-Host "===============================================" -ForegroundColor Cyan

$uh = "$ITOPS_ROOT\backend\models\upload_history.py"
$mi = "$ITOPS_ROOT\backend\models\__init__.py"
$dm = "$ITOPS_ROOT\backend\api\data_model_router.py"
$dl = "$ITOPS_ROOT\backend\api\debug_log_router.py"

$ok = $true

if (Test-Path $uh) {
    Write-Host "[OK] models/upload_history.py present" -ForegroundColor Green
} else {
    Write-Host "[FAIL] upload_history.py missing" -ForegroundColor Red
    $ok = $false
}

$mc = Get-Content $mi -Raw -Encoding UTF8
if ($mc -match "UploadHistory") {
    Write-Host "[OK] models/__init__.py registers UploadHistory" -ForegroundColor Green
} else {
    Write-Host "[FAIL] __init__.py not patched" -ForegroundColor Red
    $ok = $false
}

$dc = Get-Content $dm -Raw -Encoding UTF8
if ($dc -match "hotfix_026" -and $dc -match "upload-history") {
    Write-Host "[OK] data_model_router.py patched" -ForegroundColor Green
} else {
    Write-Host "[FAIL] data_model_router.py not patched" -ForegroundColor Red
    $ok = $false
}

$lc = Get-Content $dl -Raw -Encoding UTF8
if ($lc -match "hotfix_026" -and $lc -match "upload-history") {
    Write-Host "[OK] debug_log_router.py patched" -ForegroundColor Green
} else {
    Write-Host "[FAIL] debug_log_router.py not patched" -ForegroundColor Red
    $ok = $false
}

if (-not $ok) { exit 1 }

# clear backend __pycache__
$pycache = Get-ChildItem -Path "$ITOPS_ROOT\backend" -Filter "__pycache__" -Recurse -Directory -ErrorAction SilentlyContinue
foreach ($pc in $pycache) {
    Remove-Item $pc.FullName -Recurse -Force -ErrorAction SilentlyContinue
}
Write-Host "[OK] backend __pycache__ cleared" -ForegroundColor Green

# ensure upload dirs exist
$uproot = "$ITOPS_ROOT\backend\data\uploads"
foreach ($k in @("data_model", "data_model_legacy", "debug_dict")) {
    $d = Join-Path $uproot $k
    if (-not (Test-Path $d)) { New-Item -ItemType Directory -Path $d -Force | Out-Null }
}
Write-Host "[OK] backend\data\uploads\* directories ready" -ForegroundColor Green

Write-Host ""
Write-Host "===============================================" -ForegroundColor Green
Write-Host " hotfix_026 apply complete" -ForegroundColor Green
Write-Host "===============================================" -ForegroundColor Green
Write-Host ""
Write-Host "[!] BACKEND RESTART REQUIRED" -ForegroundColor Yellow
Write-Host "    cd D:\project\itops\backend" -ForegroundColor White
Write-Host "    .\venv\Scripts\python.exe -m uvicorn main:app --host 0.0.0.0 --port 8000" -ForegroundColor White
Write-Host ""
Write-Host "  On startup SQLAlchemy create_all makes the new" -ForegroundColor Gray
Write-Host "  'upload_history' table automatically." -ForegroundColor Gray
Write-Host ""
Write-Host "Verify (Swagger /docs):" -ForegroundColor Yellow
Write-Host "  GET /api/data-models/upload-history" -ForegroundColor White
Write-Host "  GET /api/debug-dict/upload-history" -ForegroundColor White
Write-Host ""
Write-Host "Then upload a file - it should appear in upload-history." -ForegroundColor White
Write-Host "Pre-hotfix uploads have no retained original (expected)." -ForegroundColor Gray
Write-Host ""
