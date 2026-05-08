#Requires -Version 5.1
# itops v3.25.2 patch script - ASCII only
# 1) DebugWorkspace left pane drag-resize + Parameters 3-column
# 2) data_integrity rule fix (semantic equality, accurate section match)
# 3) Auto re-analyze old data_integrity findings (one-time per file)

$ErrorActionPreference = "Stop"
$ProgressPreference    = "SilentlyContinue"

$projectRoot = "D:\project\itops"
$backupDir   = Join-Path $projectRoot "backend\data\backups\code"
$timestamp   = Get-Date -Format "yyyyMMdd_HHmmss"
$src_root    = Join-Path $PSScriptRoot "..\.."

Write-Host "================================================" -ForegroundColor Cyan
Write-Host " itops v3.25.2 - Multi-track UX + Rule fix"      -ForegroundColor Cyan
Write-Host "================================================" -ForegroundColor Cyan
Write-Host ""

# Targets
$targets = @(
    @{ rel = "frontend\src\pages\dev\DebugWorkspace.tsx";   src = "frontend\src\pages\dev\DebugWorkspace.tsx" }
    @{ rel = "backend\services\advisor_engine.py";          src = "backend\services\advisor_engine.py" }
    @{ rel = "backend\api\advisor_router.py";               src = "backend\api\advisor_router.py" }
)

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
Write-Host "[OK] All target/patch files exist" -ForegroundColor Green

# Backup
New-Item -ItemType Directory -Force -Path $backupDir | Out-Null
foreach ($t in $targets) {
    $tgt = Join-Path $projectRoot $t.rel
    $name = Split-Path $t.rel -Leaf
    $backup = Join-Path $backupDir "${name}_pre_v3_25_2_$timestamp"
    Copy-Item $tgt $backup
}
Write-Host "[OK] Backups created" -ForegroundColor Green

# Replace
$utf8 = [System.Text.UTF8Encoding]::new($false)
foreach ($t in $targets) {
    $tgt = Join-Path $projectRoot $t.rel
    $src = Join-Path $src_root $t.src
    $content = [System.IO.File]::ReadAllText($src, $utf8)
    [System.IO.File]::WriteAllText($tgt, $content, $utf8)
    $lines = (Get-Content $tgt).Count
    Write-Host ("  [OK] {0} ({1} lines)" -f $t.rel, $lines) -ForegroundColor Green
}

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
Write-Host " v3.25.2 patch DONE" -ForegroundColor Cyan
Write-Host "================================================" -ForegroundColor Cyan
Write-Host ""
Write-Host "Next steps:" -ForegroundColor Yellow
Write-Host "  1. taskkill /f /im python.exe" -ForegroundColor White
Write-Host "  2. cd D:\project\itops\backend" -ForegroundColor White
Write-Host "  3. python -m uvicorn main:app --host 0.0.0.0 --port 8000 --workers 1" -ForegroundColor White
Write-Host "  4. Browser: Ctrl+Shift+R" -ForegroundColor White
Write-Host ""
Write-Host "Test:" -ForegroundColor Yellow
Write-Host "  A. Debug Workspace -> left pane is now wider (default 420px)" -ForegroundColor White
Write-Host "     Drag the divider between left and right (4px wide handle)" -ForegroundColor White
Write-Host "     Width is saved per browser (localStorage)" -ForegroundColor White
Write-Host ""
Write-Host "  B. Pick a file -> right detail -> Parameters tab" -ForegroundColor White
Write-Host "     Now 3 columns: Variable / Korean Name / Value (was 2 with 2-line cell)" -ForegroundColor White
Write-Host ""
Write-Host "  C. AI Analyze -> 'data_integrity' findings auto recalculated" -ForegroundColor White
Write-Host "     (Once per file. Old false-positives gone)" -ForegroundColor White
Write-Host "     Backend log: '[advisor:v3.25.2] file=N old data_integrity X items deleted'" -ForegroundColor White
Write-Host ""
Write-Host "Restore:" -ForegroundColor Yellow
Write-Host "  Get-ChildItem $backupDir -Filter '*pre_v3_25_2*'" -ForegroundColor DarkGray
