#Requires -Version 5.1
# itops v3.25.6 patch script - ASCII only
# Three-track:
#   1) AI Analyze axios timeout 30s -> 5min (large file fix)
#   2) advisor_engine N+1 query removal (large_payload + data_integrity)
#   3) Multi-select + batch delete in transaction list
$ErrorActionPreference = "Stop"
$ProgressPreference    = "SilentlyContinue"

$projectRoot = "D:\project\itops"
$backupDir   = Join-Path $projectRoot "backend\data\backups\code"
$timestamp   = Get-Date -Format "yyyyMMdd_HHmmss"
$src_root    = Join-Path $PSScriptRoot "..\.."

Write-Host "================================================" -ForegroundColor Cyan
Write-Host " itops v3.25.6 - Multi-track patch"              -ForegroundColor Cyan
Write-Host "  - AI Analyze timeout fix (100MB+ files)"       -ForegroundColor Cyan
Write-Host "  - advisor_engine N+1 query removal"            -ForegroundColor Cyan
Write-Host "  - Batch delete in transaction list"            -ForegroundColor Cyan
Write-Host "================================================" -ForegroundColor Cyan
Write-Host ""

$targets = @(
    @{ rel = "frontend\src\pages\dev\AdvisorWorkspace.tsx";   src = "frontend\src\pages\dev\AdvisorWorkspace.tsx" }
    @{ rel = "frontend\src\pages\dev\DebugWorkspace.tsx";     src = "frontend\src\pages\dev\DebugWorkspace.tsx" }
    @{ rel = "backend\services\advisor_engine.py";            src = "backend\services\advisor_engine.py" }
    @{ rel = "backend\api\debug_log_router.py";               src = "backend\api\debug_log_router.py" }
)

foreach ($t in $targets) {
    $tgt = Join-Path $projectRoot $t.rel
    $src = Join-Path $src_root $t.src
    if (-not (Test-Path $tgt)) {
        Write-Host "[X] Target missing: $tgt" -ForegroundColor Red
        Write-Host "    Apply v3.25.0 first." -ForegroundColor Yellow
        exit 1
    }
    if (-not (Test-Path $src)) {
        Write-Host "[X] Patch source missing: $src" -ForegroundColor Red
        exit 1
    }
}
Write-Host "[OK] All target/patch files exist" -ForegroundColor Green

# Backup
New-Item -ItemType Directory -Force -Path $backupDir | Out-Null
foreach ($t in $targets) {
    $name = Split-Path $t.rel -Leaf
    $b = Join-Path $backupDir "${name}_pre_v3_25_6_$timestamp"
    Copy-Item (Join-Path $projectRoot $t.rel) $b
}
Write-Host "[OK] Backups created" -ForegroundColor Green

$utf8 = [System.Text.UTF8Encoding]::new($false)
foreach ($t in $targets) {
    $tgt = Join-Path $projectRoot $t.rel
    $src = Join-Path $src_root $t.src
    $content = [System.IO.File]::ReadAllText($src, $utf8)
    [System.IO.File]::WriteAllText($tgt, $content, $utf8)
    Write-Host ("  [OK] {0}" -f $t.rel) -ForegroundColor Green
}

# Python syntax check
Write-Host ""
Write-Host "Backend syntax check..." -ForegroundColor Yellow
foreach ($pyf in @("backend\services\advisor_engine.py", "backend\api\debug_log_router.py")) {
    $full = Join-Path $projectRoot $pyf
    $check = & python -c "import ast; ast.parse(open(r'$full', encoding='utf-8').read()); print('OK')" 2>&1
    if ($LASTEXITCODE -ne 0) {
        Write-Host "  [X] $pyf - $check" -ForegroundColor Red
        exit 1
    } else {
        Write-Host "  [OK] $pyf" -ForegroundColor Green
    }
}

Write-Host ""
Write-Host "================================================" -ForegroundColor Cyan
Write-Host " v3.25.6 patch DONE" -ForegroundColor Cyan
Write-Host "================================================" -ForegroundColor Cyan
Write-Host ""
Write-Host "Next steps:" -ForegroundColor Yellow
Write-Host "  1. taskkill /f /im python.exe" -ForegroundColor White
Write-Host "  2. cd D:\project\itops\backend" -ForegroundColor White
Write-Host "  3. python -m uvicorn main:app --host 0.0.0.0 --port 8000 --workers 1" -ForegroundColor White
Write-Host "  4. Browser: Ctrl+Shift+R" -ForegroundColor White
Write-Host ""
Write-Host "Verify:" -ForegroundColor Yellow
Write-Host "  A. AI Analyze on 100MB+ file:" -ForegroundColor White
Write-Host "     - 30s timeout error gone" -ForegroundColor White
Write-Host "     - Loading shows '15s+ -> large file note'" -ForegroundColor White
Write-Host "     - Completes within 1-3 minutes" -ForegroundColor White
Write-Host ""
Write-Host "  B. Multi-select delete:" -ForegroundColor White
Write-Host "     - Checkbox visible on all files (admin sees all)" -ForegroundColor White
Write-Host "     - Header: 'Select All (XX items)' + 'Delete N'" -ForegroundColor White
Write-Host "     - One API call deletes all (not 1-by-1)" -ForegroundColor White
Write-Host ""
Write-Host "Restore:" -ForegroundColor Yellow
Write-Host "  Get-ChildItem $backupDir -Filter '*pre_v3_25_6*'" -ForegroundColor DarkGray
