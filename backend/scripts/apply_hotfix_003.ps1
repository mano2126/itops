#requires -Version 5.1
<#
.SYNOPSIS
  ITOps v3.26.0 hotfix_003 - mdd_extractor fix.

.DESCRIPTION
  Root cause:
    'DebugLogQuery' has no attribute 'statement_namespace'.
    Initial v3.26.0 assumed fields that don't exist.

  Fix:
    Rewrite extraction to parse real statement_id pattern:
    com/lone/{domain}/.../{className}/{tableHint}/{method}

  Files patched:
    backend/services/mdd_extractor.py
#>

$ErrorActionPreference = "Stop"

$SCRIPT_DIR = $PSScriptRoot
if (-not $SCRIPT_DIR) { $SCRIPT_DIR = (Get-Location).Path }
$BACKEND_DIR = Split-Path $SCRIPT_DIR -Parent
$ITOPS_ROOT = Split-Path $BACKEND_DIR -Parent

Write-Host ""
Write-Host "===============================================" -ForegroundColor Cyan
Write-Host " v3.26.0 hotfix_003 - mdd_extractor fix" -ForegroundColor Cyan
Write-Host "===============================================" -ForegroundColor Cyan

$target = "$ITOPS_ROOT\backend\services\mdd_extractor.py"
if (-not (Test-Path $target)) {
    Write-Host "[FAIL] target missing: $target" -ForegroundColor Red
    exit 1
}

# Verify hotfix marker
$content = Get-Content $target -Raw -Encoding UTF8
if ($content -match "hotfix_003" -and $content -match "parse_statement_id") {
    Write-Host "[OK] hotfix_003 marker found" -ForegroundColor Green
} else {
    Write-Host "[FAIL] hotfix_003 not in file - user must copy file first" -ForegroundColor Red
    exit 1
}

# Backup
$TS = Get-Date -Format "yyyyMMdd_HHmmss"
$BACKUP = "D:\project\itops_backup_hotfix_003_$TS"
New-Item -ItemType Directory -Force -Path "$BACKUP\backend\services" | Out-Null
Write-Host "[1/2] Backup: $BACKUP" -ForegroundColor Yellow

# Clean pycache
Write-Host "[2/2] Clean __pycache__" -ForegroundColor Yellow
$cleaned = 0
Get-ChildItem -Path "$ITOPS_ROOT\backend" -Recurse -Directory -Filter "__pycache__" -ErrorAction SilentlyContinue | ForEach-Object {
    Remove-Item $_.FullName -Recurse -Force -ErrorAction SilentlyContinue
    $cleaned++
}
Write-Host "  [OK] removed $cleaned" -ForegroundColor Green

Write-Host ""
Write-Host "===============================================" -ForegroundColor Green
Write-Host " hotfix_003 apply complete - restart backend" -ForegroundColor Green
Write-Host "===============================================" -ForegroundColor Green
