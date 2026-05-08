#Requires -Version 5.1
# itops v3.25.3 patch script - ASCII only
# New rule: exception_raised (DebugLogError table activated)

$ErrorActionPreference = "Stop"
$ProgressPreference    = "SilentlyContinue"

$projectRoot = "D:\project\itops"
$backupDir   = Join-Path $projectRoot "backend\data\backups\code"
$timestamp   = Get-Date -Format "yyyyMMdd_HHmmss"
$src_root    = Join-Path $PSScriptRoot "..\.."

Write-Host "================================================" -ForegroundColor Cyan
Write-Host " itops v3.25.3 - Exception detection rule"       -ForegroundColor Cyan
Write-Host "================================================" -ForegroundColor Cyan
Write-Host ""

$targets = @(
    @{ rel = "backend\services\advisor_engine.py";              src = "backend\services\advisor_engine.py" }
    @{ rel = "backend\api\advisor_router.py";                   src = "backend\api\advisor_router.py" }
)

# Validate targets
foreach ($t in $targets) {
    $tgt = Join-Path $projectRoot $t.rel
    $src = Join-Path $src_root $t.src
    if (-not (Test-Path $tgt)) {
        Write-Host "[X] Target missing: $tgt - apply v3.25.0 first" -ForegroundColor Red
        exit 1
    }
    if (-not (Test-Path $src)) {
        Write-Host "[X] Patch source missing: $src" -ForegroundColor Red
        exit 1
    }
}

# Backup
New-Item -ItemType Directory -Force -Path $backupDir | Out-Null
foreach ($t in $targets) {
    $name = Split-Path $t.rel -Leaf
    $b = Join-Path $backupDir "${name}_pre_v3_25_3_$timestamp"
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

# New rule JSON
$rulesDst = Join-Path $projectRoot "backend\data\advisor_rules"
New-Item -ItemType Directory -Force -Path $rulesDst | Out-Null
$ruleSrc = Join-Path $src_root "backend\data\advisor_rules\007_exception_raised.json"
Copy-Item $ruleSrc $rulesDst -Force
Write-Host "  [OK] backend\data\advisor_rules\007_exception_raised.json" -ForegroundColor Green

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

Write-Host ""
Write-Host "================================================" -ForegroundColor Cyan
Write-Host " v3.25.3 patch DONE" -ForegroundColor Cyan
Write-Host "================================================" -ForegroundColor Cyan
Write-Host ""
Write-Host "Next steps:" -ForegroundColor Yellow
Write-Host "  1. taskkill /f /im python.exe" -ForegroundColor White
Write-Host "  2. cd D:\project\itops\backend" -ForegroundColor White
Write-Host "  3. python -m uvicorn main:app --host 0.0.0.0 --port 8000 --workers 1" -ForegroundColor White
Write-Host "  4. Browser: Ctrl+Shift+R" -ForegroundColor White
Write-Host ""
Write-Host "Verify:" -ForegroundColor Yellow
Write-Host "  1. Open the toss interest rate calc fail file in AI Analyze" -ForegroundColor White
Write-Host "     -> backend log: '[advisor:incremental] file=N missing rules: [exception_raised]'" -ForegroundColor White
Write-Host "  2. Right side new finding:" -ForegroundColor White
Write-Host "     [CRITICAL] Exception 4 cases (2 types)" -ForegroundColor White
Write-Host "       - JAVA_EXCEPTION[BCUS000018]: 1 case" -ForegroundColor White
Write-Host "       - JAVA_EXCEPTION[BCSL000681]: 3 cases (repeated -> auto critical)" -ForegroundColor White
Write-Host "       Affected: ACSD_xxx_loan_rate_calc, ..." -ForegroundColor White
Write-Host "  3. 'Exception Skip handling' 3 messages excluded (intended business handling)" -ForegroundColor White
Write-Host ""
Write-Host "Restore:" -ForegroundColor Yellow
Write-Host "  Get-ChildItem $backupDir -Filter '*pre_v3_25_3*'" -ForegroundColor DarkGray
