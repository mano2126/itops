#Requires -Version 5.1
# itops v3.25.4 patch script - ASCII only
# Includes v3.25.3 (exception_raised rule) + v3.25.4 (N+1 sequence fix)
# This patch can apply on top of v3.25.0/v3.25.1/v3.25.2 environment.

$ErrorActionPreference = "Stop"
$ProgressPreference    = "SilentlyContinue"

$projectRoot = "D:\project\itops"
$backupDir   = Join-Path $projectRoot "backend\data\backups\code"
$timestamp   = Get-Date -Format "yyyyMMdd_HHmmss"
$src_root    = Join-Path $PSScriptRoot "..\.."

Write-Host "================================================" -ForegroundColor Cyan
Write-Host " itops v3.25.4 - N+1 sequence fix"               -ForegroundColor Cyan
Write-Host " (also includes v3.25.3 exception_raised rule)"  -ForegroundColor Cyan
Write-Host "================================================" -ForegroundColor Cyan
Write-Host ""

$targets = @(
    @{ rel = "backend\api\debug_log_router.py";          src = "backend\api\debug_log_router.py" }
    @{ rel = "backend\services\advisor_engine.py";       src = "backend\services\advisor_engine.py" }
    @{ rel = "backend\api\advisor_router.py";            src = "backend\api\advisor_router.py" }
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
    $b = Join-Path $backupDir "${name}_pre_v3_25_4_$timestamp"
    Copy-Item (Join-Path $projectRoot $t.rel) $b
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

# v3.25.3 rule JSON (also include if missing)
$rulesDst = Join-Path $projectRoot "backend\data\advisor_rules"
New-Item -ItemType Directory -Force -Path $rulesDst | Out-Null
$ruleSrc = Join-Path $src_root "backend\data\advisor_rules\007_exception_raised.json"
if (Test-Path $ruleSrc) {
    Copy-Item $ruleSrc $rulesDst -Force
    Write-Host "  [OK] backend\data\advisor_rules\007_exception_raised.json" -ForegroundColor Green
}

# Python syntax check
Write-Host ""
Write-Host "Backend syntax check..." -ForegroundColor Yellow
foreach ($t in $targets) {
    $full = Join-Path $projectRoot $t.rel
    $check = & python -c "import ast; ast.parse(open(r'$full', encoding='utf-8').read()); print('OK')" 2>&1
    if ($LASTEXITCODE -ne 0) {
        Write-Host "  [X] $($t.rel)" -ForegroundColor Red
        Write-Host "       $check" -ForegroundColor Red
        exit 1
    } else {
        Write-Host "  [OK] $($t.rel)" -ForegroundColor Green
    }
}

Write-Host ""
Write-Host "================================================" -ForegroundColor Cyan
Write-Host " v3.25.4 patch DONE" -ForegroundColor Cyan
Write-Host "================================================" -ForegroundColor Cyan
Write-Host ""
Write-Host "IMPORTANT: This patch changes Phase-III analysis logic." -ForegroundColor Yellow
Write-Host ""
Write-Host "Next steps:" -ForegroundColor Yellow
Write-Host "  1. taskkill /f /im python.exe" -ForegroundColor White
Write-Host "  2. cd D:\project\itops\backend" -ForegroundColor White
Write-Host "  3. python -m uvicorn main:app --host 0.0.0.0 --port 8000 --workers 1" -ForegroundColor White
Write-Host "  4. Browser: Ctrl+Shift+R" -ForegroundColor White
Write-Host ""
Write-Host "Verify with toss interest rate fail file:" -ForegroundColor Yellow
Write-Host "  1. Open AI Analyze page on the file" -ForegroundColor White
Write-Host "     -> backend log: '[advisor:v3.25.4] file=N old n_plus_one X items deleted'" -ForegroundColor White
Write-Host "  2. To get NEW n_plus_one results: re-run Phase-III analysis" -ForegroundColor White
Write-Host "     (since phase3_cache uses old logic)" -ForegroundColor White
Write-Host "  3. Click [Phase-III] button on the file -> wait for re-analyze" -ForegroundColor White
Write-Host "  4. Click [AI Analyze] again -> n_plus_one will use new logic" -ForegroundColor White
Write-Host "     -> ioCopLoangAplRgNoChno (sequence calls) no longer falsely flagged" -ForegroundColor White
Write-Host ""
Write-Host "Restore:" -ForegroundColor Yellow
Write-Host "  Get-ChildItem $backupDir -Filter '*pre_v3_25_4*'" -ForegroundColor DarkGray
