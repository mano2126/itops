#Requires -Version 5.1
# itops v3.25.7 patch script - ASCII only
# Multi-track:
#   1) data_integrity rule: severity warning -> info (developer feedback)
#   2) data_integrity rule: skip_one_side_empty option (IN/OUT one-side empty = normal)
#   3) Frontend: groups closed-by-default on first load (less cluttered UI)
#   4) Auto-migration of old findings (file-by-file)
$ErrorActionPreference = "Stop"
$ProgressPreference    = "SilentlyContinue"

$projectRoot = "D:\project\itops"
$backupDir   = Join-Path $projectRoot "backend\data\backups\code"
$timestamp   = Get-Date -Format "yyyyMMdd_HHmmss"
$src_root    = Join-Path $PSScriptRoot "..\.."

Write-Host "================================================" -ForegroundColor Cyan
Write-Host " itops v3.25.7 - Multi-track patch"              -ForegroundColor Cyan
Write-Host "  - data_integrity: warning -> info"             -ForegroundColor Cyan
Write-Host "  - skip_one_side_empty option"                  -ForegroundColor Cyan
Write-Host "  - Groups closed-by-default in AI Analyze"      -ForegroundColor Cyan
Write-Host "================================================" -ForegroundColor Cyan
Write-Host ""

$targets = @(
    @{ rel = "backend\services\advisor_engine.py";  src = "backend\services\advisor_engine.py" }
    @{ rel = "backend\api\advisor_router.py";       src = "backend\api\advisor_router.py" }
    @{ rel = "frontend\src\pages\dev\AdvisorWorkspace.tsx"; src = "frontend\src\pages\dev\AdvisorWorkspace.tsx" }
)

$ruleTarget = "backend\data\advisor_rules\004_data_integrity.json"

# Validate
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
$ruleSrc = Join-Path $src_root $ruleTarget
if (-not (Test-Path $ruleSrc)) {
    Write-Host "[X] Rule JSON missing: $ruleSrc" -ForegroundColor Red
    exit 1
}
Write-Host "[OK] All target/patch files exist" -ForegroundColor Green

# Backup
New-Item -ItemType Directory -Force -Path $backupDir | Out-Null
foreach ($t in $targets) {
    $name = Split-Path $t.rel -Leaf
    $b = Join-Path $backupDir "${name}_pre_v3_25_7_$timestamp"
    Copy-Item (Join-Path $projectRoot $t.rel) $b
}
$ruleTgt = Join-Path $projectRoot $ruleTarget
if (Test-Path $ruleTgt) {
    $b = Join-Path $backupDir "004_data_integrity.json_pre_v3_25_7_$timestamp"
    Copy-Item $ruleTgt $b
}
Write-Host "[OK] Backups created" -ForegroundColor Green

# Replace
$utf8 = [System.Text.UTF8Encoding]::new($false)
foreach ($t in $targets) {
    $tgt = Join-Path $projectRoot $t.rel
    $src = Join-Path $src_root $t.src
    $content = [System.IO.File]::ReadAllText($src, $utf8)
    [System.IO.File]::WriteAllText($tgt, $content, $utf8)
    Write-Host ("  [OK] {0}" -f $t.rel) -ForegroundColor Green
}
# Rule JSON
$ruleContent = [System.IO.File]::ReadAllText($ruleSrc, $utf8)
[System.IO.File]::WriteAllText($ruleTgt, $ruleContent, $utf8)
Write-Host ("  [OK] {0}" -f $ruleTarget) -ForegroundColor Green

# Python syntax check
Write-Host ""
Write-Host "Backend syntax check..." -ForegroundColor Yellow
foreach ($pyf in @("backend\services\advisor_engine.py", "backend\api\advisor_router.py")) {
    $full = Join-Path $projectRoot $pyf
    $check = & python -c "import ast; ast.parse(open(r'$full', encoding='utf-8').read()); print('OK')" 2>&1
    if ($LASTEXITCODE -ne 0) {
        Write-Host "  [X] $pyf - $check" -ForegroundColor Red
        exit 1
    } else {
        Write-Host "  [OK] $pyf" -ForegroundColor Green
    }
}

# JSON syntax check
$jsonFull = Join-Path $projectRoot $ruleTarget
$jsonCheck = & python -c "import json; json.load(open(r'$jsonFull', encoding='utf-8')); print('OK')" 2>&1
if ($LASTEXITCODE -ne 0) {
    Write-Host "  [X] $ruleTarget - $jsonCheck" -ForegroundColor Red
    exit 1
}
Write-Host ("  [OK] {0}" -f $ruleTarget) -ForegroundColor Green

Write-Host ""
Write-Host "================================================" -ForegroundColor Cyan
Write-Host " v3.25.7 patch DONE" -ForegroundColor Cyan
Write-Host "================================================" -ForegroundColor Cyan
Write-Host ""
Write-Host "Next steps:" -ForegroundColor Yellow
Write-Host "  1. taskkill /f /im python.exe" -ForegroundColor White
Write-Host "  2. cd D:\project\itops\backend" -ForegroundColor White
Write-Host "  3. python -m uvicorn main:app --host 0.0.0.0 --port 8000 --workers 1" -ForegroundColor White
Write-Host "  4. Browser: Ctrl+Shift+R" -ForegroundColor White
Write-Host ""
Write-Host "Verify:" -ForegroundColor Yellow
Write-Host "  A. Open AI Analyze on a previously analyzed file" -ForegroundColor White
Write-Host "     - backend log: '[advisor:v3.25.7] file=N one-side-empty data_integrity X items cleaned'" -ForegroundColor White
Write-Host "     - 'IN: 201804 / OUT: (empty)' style findings disappear" -ForegroundColor White
Write-Host ""
Write-Host "  B. UI groups closed-by-default" -ForegroundColor White
Write-Host "     - First open: all category groups CLOSED" -ForegroundColor White
Write-Host "     - Click group header to expand/collapse" -ForegroundColor White
Write-Host "     - data_integrity findings now in [Data] group with INFO severity" -ForegroundColor White
Write-Host ""
Write-Host "Restore:" -ForegroundColor Yellow
Write-Host "  Get-ChildItem $backupDir -Filter '*pre_v3_25_7*'" -ForegroundColor DarkGray
