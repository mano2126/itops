#requires -Version 5.1
<#
.SYNOPSIS
  ITOps v3.25.8 hotfix_001 - UNIQUE constraint failed fix.

.DESCRIPTION
  v3.25.8_hotfix_001 (2026-05-14):
    Root cause:
      list_bad_queries called twice (quick re-click / parallel call)
      -> INSERT same query_id twice -> UNIQUE constraint failed -> 500.

    Fix:
      _get_or_create_tuning() helper - SELECT first, INSERT with
      IntegrityError catch -> rollback + re-SELECT (race-safe pattern).

  Files patched:
    backend/api/query_tuning_router.py

  Execution:
    cd D:\project\itops\backend\scripts
    .\apply_hotfix_001.ps1
#>

$ErrorActionPreference = "Stop"

$SCRIPT_DIR = $PSScriptRoot
if (-not $SCRIPT_DIR) { $SCRIPT_DIR = (Get-Location).Path }

$BACKEND_DIR = Split-Path $SCRIPT_DIR -Parent
$ITOPS_ROOT = Split-Path $BACKEND_DIR -Parent

Write-Host ""
Write-Host "===============================================" -ForegroundColor Cyan
Write-Host " ITOps v3.25.8 hotfix_001 apply" -ForegroundColor Cyan
Write-Host " UNIQUE constraint failed fix" -ForegroundColor Cyan
Write-Host "===============================================" -ForegroundColor Cyan
Write-Host ""
Write-Host "Script dir: $SCRIPT_DIR"
Write-Host "ITOps root: $ITOPS_ROOT"
Write-Host ""

# 1. Verify location
if (-not (Test-Path "$ITOPS_ROOT\backend\main.py")) {
    Write-Host "[FAIL] $ITOPS_ROOT\backend\main.py not found." -ForegroundColor Red
    Write-Host "       Run this script from D:\project\itops\backend\scripts" -ForegroundColor Yellow
    exit 1
}

# 2. Verify target file
$targetFile = "$ITOPS_ROOT\backend\api\query_tuning_router.py"
if (-not (Test-Path $targetFile)) {
    Write-Host "[FAIL] Target file missing: $targetFile" -ForegroundColor Red
    Write-Host "       v3.25.8 base must be applied first" -ForegroundColor Yellow
    exit 1
}

# 3. Backup
$TS = Get-Date -Format "yyyyMMdd_HHmmss"
$BACKUP = "D:\project\itops_backup_v3.25.8_hotfix_001_$TS"
Write-Host "[1/4] Backup: $BACKUP" -ForegroundColor Yellow
New-Item -ItemType Directory -Force -Path "$BACKUP\backend\api" | Out-Null
Copy-Item $targetFile "$BACKUP\backend\api\query_tuning_router.py" -Force
Write-Host "  [OK] Backup created" -ForegroundColor Green

# 4. Apply patch (overwrite file from hotfix folder)
Write-Host ""
Write-Host "[2/4] Apply patch: backend\api\query_tuning_router.py" -ForegroundColor Yellow

# Source: $PSScriptRoot is D:\project\itops\backend\scripts
# Hotfix file lives at ../api/query_tuning_router.py (already overwritten by user)
# So this script's role is: VERIFY the file contains hotfix marker, then clean cache.

$content = Get-Content $targetFile -Raw -Encoding UTF8
if ($content -match "hotfix_001" -and $content -match "_get_or_create_tuning") {
    Write-Host "  [OK] hotfix_001 marker found in file" -ForegroundColor Green
} else {
    Write-Host "  [FAIL] hotfix_001 not in file - user must overwrite first" -ForegroundColor Red
    Write-Host "         Extract ZIP and copy backend/api/query_tuning_router.py to:" -ForegroundColor Yellow
    Write-Host "         $targetFile" -ForegroundColor White
    exit 1
}

# 5. Clean pycache
Write-Host ""
Write-Host "[3/4] Clean __pycache__" -ForegroundColor Yellow
$cleaned = 0
Get-ChildItem -Path "$ITOPS_ROOT\backend" -Recurse -Directory -Filter "__pycache__" -ErrorAction SilentlyContinue | ForEach-Object {
    Remove-Item $_.FullName -Recurse -Force -ErrorAction SilentlyContinue
    $cleaned++
}
Write-Host "  [OK] Removed $cleaned __pycache__ directories" -ForegroundColor Green

# 6. Done
Write-Host ""
Write-Host "[4/4] Done" -ForegroundColor Yellow
Write-Host ""
Write-Host "===============================================" -ForegroundColor Green
Write-Host " hotfix_001 apply complete" -ForegroundColor Green
Write-Host "===============================================" -ForegroundColor Green
Write-Host ""
Write-Host "Next steps:" -ForegroundColor Cyan
Write-Host "  1. Restart ITOps backend (Python processes)" -ForegroundColor White
Write-Host "  2. Refresh browser, retry BadQuery tab" -ForegroundColor White
Write-Host ""
Write-Host "Backup: $BACKUP" -ForegroundColor DarkGray
Write-Host ""
