#requires -Version 5.1
<#
.SYNOPSIS
  ITOps v3.26.1 hotfix_038 - PHASE-III transaction IN/OUT split view.

.DESCRIPTION
  v3.26.1_hotfix_038 (2026-05-14) Choi's request:
  show INPUT and OUTPUT side by side on one page (50/50), with
  Korean field names, and render multi-row OUTPUT as a clean list.

  Changes (built on hotfix_037):
    [backend] api/debug_log_router.py
      - module-level make_kr_mappers(): reuses the Korean-name
        mapping logic so transaction params get name_kr / value_kr.
      - transaction.input/output params now include name_kr/value_kr.
      - transaction.output also carries multidata (multi-row tables).
      - _CACHE_VERSION 3.26.0 -> 3.26.1.
    [frontend] components/HierarchyBusinessPopup.tsx
      - tree now has ONE virtual node "<txn>_IN/OUT" (was two).
      - TransactionPanel rebuilt as a 50/50 split: INPUT left,
        OUTPUT right, each independently scrollable.
      - field rows show Korean name (large) + English name (small).
      - multi-row OUTPUT renders as a list/table with header + rows.

  Files (2 modified):
    backend/api/debug_log_router.py
    frontend/src/components/HierarchyBusinessPopup.tsx

  IMPORTANT - backend changed: restart the ITOps backend after apply.
  Cache version bumped -> PHASE-III recomputes once per file.
#>

$ErrorActionPreference = "Stop"

$SCRIPT_DIR = $PSScriptRoot
if (-not $SCRIPT_DIR) { $SCRIPT_DIR = (Get-Location).Path }
$BACKEND_DIR = Split-Path $SCRIPT_DIR -Parent
$ITOPS_ROOT = Split-Path $BACKEND_DIR -Parent

Write-Host ""
Write-Host "===============================================" -ForegroundColor Cyan
Write-Host " v3.26.1 hotfix_038 - IN/OUT split view" -ForegroundColor Cyan
Write-Host "===============================================" -ForegroundColor Cyan

$router = "$ITOPS_ROOT\backend\api\debug_log_router.py"
if (-not (Test-Path $router)) {
    Write-Host "[FAIL] backend\api\debug_log_router.py not found" -ForegroundColor Red
    exit 1
}
$rc = Get-Content $router -Raw -Encoding UTF8
if ($rc -match "hotfix_038" -and $rc -match "make_kr_mappers" -and $rc -match '_CACHE_VERSION = "3.26.1"') {
    Write-Host "[OK] debug_log_router.py patched (kr mapping + multidata)" -ForegroundColor Green
} else {
    Write-Host "[FAIL] debug_log_router.py not patched - robocopy did not overwrite" -ForegroundColor Red
    exit 1
}

$popup = "$ITOPS_ROOT\frontend\src\components\HierarchyBusinessPopup.tsx"
if (-not (Test-Path $popup)) {
    Write-Host "[FAIL] HierarchyBusinessPopup.tsx not found" -ForegroundColor Red
    exit 1
}
$pc = Get-Content $popup -Raw -Encoding UTF8
if ($pc -match "hotfix_038" -and $pc -match "TXN_IO_SEQ" -and $pc -match "MultiTable") {
    Write-Host "[OK] HierarchyBusinessPopup.tsx patched (split view)" -ForegroundColor Green
} else {
    Write-Host "[FAIL] HierarchyBusinessPopup.tsx not patched" -ForegroundColor Red
    exit 1
}

Write-Host ""
Write-Host "[INFO] clearing backend __pycache__ ..." -ForegroundColor Gray
Get-ChildItem -Path "$ITOPS_ROOT\backend" -Filter "__pycache__" -Recurse -Directory -ErrorAction SilentlyContinue |
    ForEach-Object { Remove-Item $_.FullName -Recurse -Force -ErrorAction SilentlyContinue }
Write-Host "[OK] __pycache__ cleared" -ForegroundColor Green

Write-Host ""
Write-Host "===============================================" -ForegroundColor Green
Write-Host " hotfix_038 apply complete" -ForegroundColor Green
Write-Host "===============================================" -ForegroundColor Green
Write-Host ""
Write-Host "NEXT - restart the ITOps backend:" -ForegroundColor Yellow
Write-Host "  cd D:\project\itops\backend" -ForegroundColor White
Write-Host "  .\venv\Scripts\python.exe -m uvicorn main:app --host 0.0.0.0 --port 8000" -ForegroundColor White
Write-Host ""
Write-Host "Verify (PHASE-III):" -ForegroundColor Yellow
Write-Host "  - tree has ONE node '<txn>_IN/OUT' (IN + OUT badges)" -ForegroundColor White
Write-Host "  - click it -> right page split 50/50: INPUT | OUTPUT" -ForegroundColor White
Write-Host "  - field rows show Korean name + English name" -ForegroundColor White
Write-Host "  - multi-row OUTPUT shows as a list table" -ForegroundColor White
Write-Host ""
