#requires -Version 5.1
<#
.SYNOPSIS
  ITOps v3.26.0 hotfix_028 - Fix 422 on upload-history + React crash.

.DESCRIPTION
  v3.26.0_hotfix_028 (2026-05-14) - two root-cause fixes for the
  upload-history feature (hotfix_026/027):

  (1) 422 on GET /api/data-models/upload-history
      Root cause: route ORDER. data_model_router defined
      @router.get("/{id}") BEFORE @router.get("/upload-history").
      FastAPI matches in definition order, so /upload-history was
      caught by /{id} with id="upload-history", which fails int
      validation -> 422.
      Fix: move /{id} to AFTER the /upload-history routes.
      (debug_log_router has no GET /{id}, so it was fine.)

  (2) React crash "Objects are not valid as a React child"
      Root cause: UploadHistoryPanel did
        setError(e.response.data.detail)
      but a FastAPI 422 detail is an ARRAY of objects, not a
      string. Rendering that object crashed React.
      Fix: toErrorMessage() always converts any detail
      (string / array / object) into a plain string.

  Files (2 modified):
    backend/api/data_model_router.py        (route order)
    frontend/src/components/UploadHistoryPanel.tsx  (error coercion)

  Backend change -> clear __pycache__ + restart backend.
  Frontend -> Vite HMR.
#>

$ErrorActionPreference = "Stop"

$SCRIPT_DIR = $PSScriptRoot
if (-not $SCRIPT_DIR) { $SCRIPT_DIR = (Get-Location).Path }
$BACKEND_DIR = Split-Path $SCRIPT_DIR -Parent
$ITOPS_ROOT = Split-Path $BACKEND_DIR -Parent

Write-Host ""
Write-Host "===============================================" -ForegroundColor Cyan
Write-Host " v3.26.0 hotfix_028 - upload-history 422 fix" -ForegroundColor Cyan
Write-Host "===============================================" -ForegroundColor Cyan

$dm = "$ITOPS_ROOT\backend\api\data_model_router.py"
$cp = "$ITOPS_ROOT\frontend\src\components\UploadHistoryPanel.tsx"

$ok = $true

if (-not (Test-Path $dm)) {
    Write-Host "[FAIL] data_model_router.py not found" -ForegroundColor Red
    exit 1
}
$dc = Get-Content $dm -Raw -Encoding UTF8
if ($dc -match "hotfix_028" -and $dc -match "구체 경로") {
    Write-Host "[OK] data_model_router.py patched (route order)" -ForegroundColor Green
} else {
    Write-Host "[FAIL] data_model_router.py not patched" -ForegroundColor Red
    $ok = $false
}

# verify /upload-history comes BEFORE /{id}
$idxUpload = $dc.IndexOf('"/upload-history"')
$idxId = $dc.IndexOf('"/{id}"')
if ($idxUpload -gt 0 -and $idxId -gt 0 -and $idxUpload -lt $idxId) {
    Write-Host "[OK] /upload-history is defined before /{id}" -ForegroundColor Green
} else {
    Write-Host "[FAIL] route order still wrong" -ForegroundColor Red
    $ok = $false
}

if (-not (Test-Path $cp)) {
    Write-Host "[FAIL] UploadHistoryPanel.tsx not found" -ForegroundColor Red
    exit 1
}
$cc = Get-Content $cp -Raw -Encoding UTF8
if ($cc -match "hotfix_028" -and $cc -match "toErrorMessage") {
    Write-Host "[OK] UploadHistoryPanel.tsx patched (error coercion)" -ForegroundColor Green
} else {
    Write-Host "[FAIL] UploadHistoryPanel.tsx not patched" -ForegroundColor Red
    $ok = $false
}

if (-not $ok) { exit 1 }

# clear backend __pycache__
$pycache = Get-ChildItem -Path "$ITOPS_ROOT\backend" -Filter "__pycache__" -Recurse -Directory -ErrorAction SilentlyContinue
foreach ($pc in $pycache) {
    Remove-Item $pc.FullName -Recurse -Force -ErrorAction SilentlyContinue
}
Write-Host "[OK] backend __pycache__ cleared" -ForegroundColor Green

Write-Host ""
Write-Host "===============================================" -ForegroundColor Green
Write-Host " hotfix_028 apply complete" -ForegroundColor Green
Write-Host "===============================================" -ForegroundColor Green
Write-Host ""
Write-Host "[!] BACKEND RESTART REQUIRED" -ForegroundColor Yellow
Write-Host "    cd D:\project\itops\backend" -ForegroundColor White
Write-Host "    .\venv\Scripts\python.exe -m uvicorn main:app --host 0.0.0.0 --port 8000" -ForegroundColor White
Write-Host ""
Write-Host "Verify:" -ForegroundColor Yellow
Write-Host "  - 테이블 카탈로그 > 엑셀 업로드: no more 422, no crash" -ForegroundColor White
Write-Host "  - '최근 업로드 파일' panel loads (empty list is fine)" -ForegroundColor White
Write-Host "  - GET /api/data-models/{id} still works (route order ok)" -ForegroundColor White
Write-Host ""
