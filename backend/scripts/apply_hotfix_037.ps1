#requires -Version 5.1
<#
.SYNOPSIS
  ITOps v3.26.0 hotfix_037 - PHASE-III transaction INPUT/OUTPUT.
  (corrected build - debug_log_router.py lives in backend/api/)

.DESCRIPTION
  Adds a "transaction" field (INPUT/OUTPUT) to the /operations
  response and renders <txn>_INPUT / <txn>_OUTPUT root nodes in the
  PHASE-III tree.

  PATH CORRECTION:
    The real file is  backend/api/debug_log_router.py
    Earlier builds wrongly targeted backend/api/routes/ and
    backend/parsers/ - this script also removes a stray copy at
    backend/api/routes/debug_log_router.py if a previous build
    created one there.

  Files (2 modified):
    backend/api/debug_log_router.py
    frontend/src/components/HierarchyBusinessPopup.tsx

  IMPORTANT - backend changed: restart the ITOps backend after apply.
#>

$ErrorActionPreference = "Stop"

$SCRIPT_DIR = $PSScriptRoot
if (-not $SCRIPT_DIR) { $SCRIPT_DIR = (Get-Location).Path }
$BACKEND_DIR = Split-Path $SCRIPT_DIR -Parent
$ITOPS_ROOT = Split-Path $BACKEND_DIR -Parent

Write-Host ""
Write-Host "===============================================" -ForegroundColor Cyan
Write-Host " v3.26.0 hotfix_037 - PHASE-III IN/OUT (api/)" -ForegroundColor Cyan
Write-Host "===============================================" -ForegroundColor Cyan

# 0) remove stray copy from earlier wrong-path build
$stray = "$ITOPS_ROOT\backend\api\routes\debug_log_router.py"
if (Test-Path $stray) {
    Remove-Item $stray -Force
    Write-Host "[CLEAN] removed stray file: backend\api\routes\debug_log_router.py" -ForegroundColor Yellow
    # remove the routes folder too if now empty
    $routesDir = "$ITOPS_ROOT\backend\api\routes"
    if ((Test-Path $routesDir) -and -not (Get-ChildItem $routesDir -Force)) {
        Remove-Item $routesDir -Force
        Write-Host "[CLEAN] removed empty folder: backend\api\routes" -ForegroundColor Yellow
    }
}
$strayP = "$ITOPS_ROOT\backend\parsers\debug_log_router.py"
if (Test-Path $strayP) {
    Remove-Item $strayP -Force
    Write-Host "[CLEAN] removed stray file: backend\parsers\debug_log_router.py" -ForegroundColor Yellow
}

# backend - real path
$router = "$ITOPS_ROOT\backend\api\debug_log_router.py"
if (-not (Test-Path $router)) {
    Write-Host "[FAIL] backend\api\debug_log_router.py not found" -ForegroundColor Red
    exit 1
}
$rc = Get-Content $router -Raw -Encoding UTF8
if ($rc -match "hotfix_037" -and $rc -match "txn_input_params" -and $rc -match '_CACHE_VERSION = "3.26.0"') {
    Write-Host "[OK] backend\api\debug_log_router.py patched" -ForegroundColor Green
} else {
    Write-Host "[FAIL] debug_log_router.py not patched - robocopy did not overwrite" -ForegroundColor Red
    exit 1
}

# frontend
$popup = "$ITOPS_ROOT\frontend\src\components\HierarchyBusinessPopup.tsx"
if (-not (Test-Path $popup)) {
    Write-Host "[FAIL] HierarchyBusinessPopup.tsx not found" -ForegroundColor Red
    exit 1
}
$pc = Get-Content $popup -Raw -Encoding UTF8
if ($pc -match "hotfix_037" -and $pc -match "TransactionPanel" -and $pc -match "TXN_INPUT_SEQ") {
    Write-Host "[OK] HierarchyBusinessPopup.tsx patched" -ForegroundColor Green
} else {
    Write-Host "[FAIL] HierarchyBusinessPopup.tsx not patched" -ForegroundColor Red
    exit 1
}

# __pycache__ clean
Write-Host ""
Write-Host "[INFO] clearing backend __pycache__ ..." -ForegroundColor Gray
Get-ChildItem -Path "$ITOPS_ROOT\backend" -Filter "__pycache__" -Recurse -Directory -ErrorAction SilentlyContinue |
    ForEach-Object { Remove-Item $_.FullName -Recurse -Force -ErrorAction SilentlyContinue }
Write-Host "[OK] __pycache__ cleared" -ForegroundColor Green

Write-Host ""
Write-Host "===============================================" -ForegroundColor Green
Write-Host " hotfix_037 apply complete" -ForegroundColor Green
Write-Host "===============================================" -ForegroundColor Green
Write-Host ""
Write-Host "NEXT - restart the ITOps backend:" -ForegroundColor Yellow
Write-Host "  cd D:\project\itops\backend" -ForegroundColor White
Write-Host "  .\venv\Scripts\python.exe -m uvicorn main:app --host 0.0.0.0 --port 8000" -ForegroundColor White
Write-Host ""
Write-Host "then Ctrl+F5 in the browser and reopen PHASE-III." -ForegroundColor Yellow
Write-Host "Check: F12 Network -> operations response has 'transaction'." -ForegroundColor White
Write-Host ""
