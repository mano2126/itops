#Requires -Version 5.1
# itops v3.25.1 patch script - ASCII only
# AdvisorWorkspace UX upgrade: 1-line list, filters, group by, sort, search

$ErrorActionPreference = "Stop"
$ProgressPreference    = "SilentlyContinue"

$projectRoot = "D:\project\itops"
$target      = Join-Path $projectRoot "frontend\src\pages\dev\AdvisorWorkspace.tsx"
$src         = Join-Path $PSScriptRoot "..\..\frontend\src\pages\dev\AdvisorWorkspace.tsx"
$backupDir   = Join-Path $projectRoot "backend\data\backups\code"
$timestamp   = Get-Date -Format "yyyyMMdd_HHmmss"

Write-Host "================================================" -ForegroundColor Cyan
Write-Host " itops v3.25.1 - Advisor UX upgrade"             -ForegroundColor Cyan
Write-Host "================================================" -ForegroundColor Cyan
Write-Host ""

if (-not (Test-Path $target)) {
    Write-Host "[X] Target not found: $target" -ForegroundColor Red
    Write-Host "    Apply v3.25.0 first." -ForegroundColor Yellow
    exit 1
}
if (-not (Test-Path $src)) {
    Write-Host "[X] Patch source not found: $src" -ForegroundColor Red
    exit 1
}

New-Item -ItemType Directory -Force -Path $backupDir | Out-Null
$backup = Join-Path $backupDir "AdvisorWorkspace_pre_v3_25_1_$timestamp.tsx"
Copy-Item $target $backup
Write-Host "[OK] Backup: $backup" -ForegroundColor Green

$utf8 = [System.Text.UTF8Encoding]::new($false)
$content = [System.IO.File]::ReadAllText($src, $utf8)
[System.IO.File]::WriteAllText($target, $content, $utf8)

$oldLines = (Get-Content $backup).Count
$newLines = (Get-Content $target).Count
Write-Host ("[OK] Replaced: {0} -> {1} lines" -f $oldLines, $newLines) -ForegroundColor Green

Write-Host ""
Write-Host "================================================" -ForegroundColor Cyan
Write-Host " v3.25.1 DONE" -ForegroundColor Cyan
Write-Host "================================================" -ForegroundColor Cyan
Write-Host ""
Write-Host "Backend: NO restart needed (frontend only)" -ForegroundColor Yellow
Write-Host "Browser: Ctrl+Shift+R (hard reload)" -ForegroundColor Yellow
Write-Host ""
Write-Host "What changed in AI Analyze screen:" -ForegroundColor Yellow
Write-Host "  - Left pane: 1-line list (was 3-line cards)" -ForegroundColor White
Write-Host "  - Column headers with multi-select filters (severity, category)" -ForegroundColor White
Write-Host "  - Group by: category / severity / none" -ForegroundColor White
Write-Host "  - Sort by Title (click column header)" -ForegroundColor White
Write-Host "  - Search box (top-right): title / rule / description" -ForegroundColor White
Write-Host "  - Top stats: click category/severity to filter" -ForegroundColor White
Write-Host "  - ACSD_ prefix removed from display" -ForegroundColor White
Write-Host ""
Write-Host "Test:" -ForegroundColor Yellow
Write-Host "  1. Open AI Analyze page (file with findings)" -ForegroundColor White
Write-Host "  2. Top: see category badges (Perf/Data/Code/Tx) and severity (Crit/Warn/Info)" -ForegroundColor White
Write-Host "  3. Click category badge -> filters list to that category only" -ForegroundColor White
Write-Host "  4. Column header [Severity] -> multi-select dropdown opens" -ForegroundColor White
Write-Host "  5. Group selectbox: switch between category / severity / none" -ForegroundColor White
Write-Host "  6. Click [Title] header -> sorts by title (click again -> reverse)" -ForegroundColor White
Write-Host "  7. Search 'N+1' -> filters" -ForegroundColor White
Write-Host "  8. Each row: severity dot + category icon + clean title + LLM/feedback icons" -ForegroundColor White
Write-Host ""
Write-Host "Restore:" -ForegroundColor Yellow
Write-Host ("  Copy-Item '{0}' '{1}' -Force" -f $backup, $target) -ForegroundColor DarkGray
