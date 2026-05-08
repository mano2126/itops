#Requires -Version 5.1
# itops v3.25.5 patch script - ASCII only
# Parser enhancement: (E) line LBizException + Skip + Caused by detection

$ErrorActionPreference = "Stop"
$ProgressPreference    = "SilentlyContinue"

$projectRoot = "D:\project\itops"
$target      = Join-Path $projectRoot "backend\parsers\debug_log_parser.py"
$src         = Join-Path $PSScriptRoot "..\..\backend\parsers\debug_log_parser.py"
$backupDir   = Join-Path $projectRoot "backend\data\backups\code"
$timestamp   = Get-Date -Format "yyyyMMdd_HHmmss"

Write-Host "================================================" -ForegroundColor Cyan
Write-Host " itops v3.25.5 - Parser Exception detection"     -ForegroundColor Cyan
Write-Host "================================================" -ForegroundColor Cyan
Write-Host ""

if (-not (Test-Path $target)) {
    Write-Host "[X] Target not found: $target" -ForegroundColor Red
    exit 1
}
if (-not (Test-Path $src)) {
    Write-Host "[X] Patch source not found: $src" -ForegroundColor Red
    exit 1
}

# Backup
New-Item -ItemType Directory -Force -Path $backupDir | Out-Null
$backup = Join-Path $backupDir "debug_log_parser_pre_v3_25_5_$timestamp.py"
Copy-Item $target $backup
Write-Host "[OK] Backup: $backup" -ForegroundColor Green

# Replace
$utf8 = [System.Text.UTF8Encoding]::new($false)
$content = [System.IO.File]::ReadAllText($src, $utf8)
[System.IO.File]::WriteAllText($target, $content, $utf8)
$old = (Get-Content $backup).Count
$new = (Get-Content $target).Count
Write-Host ("[OK] Replaced: {0} -> {1} lines" -f $old, $new) -ForegroundColor Green

# Syntax check
Write-Host ""
Write-Host "Syntax check..." -ForegroundColor Yellow
$check = & python -c "import ast; ast.parse(open(r'$target', encoding='utf-8').read()); print('OK')" 2>&1
if ($LASTEXITCODE -ne 0) {
    Write-Host "[X] Syntax error: $check" -ForegroundColor Red
    exit 1
}
Write-Host "[OK] Python syntax valid" -ForegroundColor Green

Write-Host ""
Write-Host "================================================" -ForegroundColor Cyan
Write-Host " v3.25.5 patch DONE" -ForegroundColor Cyan
Write-Host "================================================" -ForegroundColor Cyan
Write-Host ""
Write-Host "IMPORTANT - this changes parser logic." -ForegroundColor Yellow
Write-Host "Existing files were parsed with old logic and have errors=0." -ForegroundColor Yellow
Write-Host "To get new errors, RE-PARSE the file." -ForegroundColor Yellow
Write-Host ""
Write-Host "Next steps:" -ForegroundColor Yellow
Write-Host "  1. taskkill /f /im python.exe" -ForegroundColor White
Write-Host "  2. cd D:\project\itops\backend" -ForegroundColor White
Write-Host "  3. python -m uvicorn main:app --host 0.0.0.0 --port 8000 --workers 1" -ForegroundColor White
Write-Host "  4. Browser: Ctrl+Shift+R" -ForegroundColor White
Write-Host ""
Write-Host "  5. Re-upload toss interest rate fail file (or any (E) line file)" -ForegroundColor White
Write-Host "     OR delete the existing record and re-upload" -ForegroundColor White
Write-Host ""
Write-Host "Verify with the toss file:" -ForegroundColor Yellow
Write-Host "  - Right panel [Errors N] tab: was 0 -> should now be 6 or so" -ForegroundColor White
Write-Host "    (3 Skip INFO + 3 BizException ERROR)" -ForegroundColor White
Write-Host "  - Click [AI Analyze] -> rule 7 'exception_raised' finds critical Exception" -ForegroundColor White
Write-Host "    (BCUS000018 + BCSL000681 detected by code)" -ForegroundColor White
Write-Host ""
Write-Host "Restore:" -ForegroundColor Yellow
Write-Host ("  Copy-Item '{0}' '{1}' -Force" -f $backup, $target) -ForegroundColor DarkGray
