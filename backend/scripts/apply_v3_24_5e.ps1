#Requires -Version 5.1
# itops v3.24.5e patch script - ASCII only
# Frontend two-files replace: DraggableWindow + HierarchyBusinessPopup
# Two search inputs separated; marker results in independent floating window

$ErrorActionPreference = "Stop"
$ProgressPreference    = "SilentlyContinue"

$projectRoot = "D:\project\itops"
$dwTarget = Join-Path $projectRoot "frontend\src\components\DraggableWindow.tsx"
$dwPatch  = Join-Path $PSScriptRoot "..\..\frontend\src\components\DraggableWindow.tsx"
$hbTarget = Join-Path $projectRoot "frontend\src\components\HierarchyBusinessPopup.tsx"
$hbPatch  = Join-Path $PSScriptRoot "..\..\frontend\src\components\HierarchyBusinessPopup.tsx"
$backupDir = Join-Path $projectRoot "backend\data\backups\code"
$timestamp = Get-Date -Format "yyyyMMdd_HHmmss"

Write-Host "================================================" -ForegroundColor Cyan
Write-Host " itops v3.24.5e patch apply"                      -ForegroundColor Cyan
Write-Host " Two search inputs + floating marker window"      -ForegroundColor Cyan
Write-Host "================================================" -ForegroundColor Cyan
Write-Host ""

# Validation
foreach ($f in @($dwTarget, $dwPatch, $hbTarget, $hbPatch)) {
    if (-not (Test-Path $f)) {
        Write-Host "[X] File not found: $f" -ForegroundColor Red
        exit 1
    }
}
Write-Host "[OK] All files exist" -ForegroundColor Green

# Backup
New-Item -ItemType Directory -Force -Path $backupDir | Out-Null
$dwBackup = Join-Path $backupDir "DraggableWindow_pre_v3_24_5e_$timestamp.tsx"
$hbBackup = Join-Path $backupDir "HierarchyBusinessPopup_pre_v3_24_5e_$timestamp.tsx"
Copy-Item $dwTarget $dwBackup
Copy-Item $hbTarget $hbBackup
Write-Host "[OK] Backups created" -ForegroundColor Green

# Replace (UTF-8 no BOM)
$utf8 = [System.Text.UTF8Encoding]::new($false)

$dwOldLines = (Get-Content $dwTarget).Count
$dwContent = [System.IO.File]::ReadAllText($dwPatch, $utf8)
[System.IO.File]::WriteAllText($dwTarget, $dwContent, $utf8)
$dwNewLines = (Get-Content $dwTarget).Count
Write-Host ("[OK] DraggableWindow.tsx: {0} -> {1} lines" -f $dwOldLines, $dwNewLines) -ForegroundColor Green

$hbOldLines = (Get-Content $hbTarget).Count
$hbContent = [System.IO.File]::ReadAllText($hbPatch, $utf8)
[System.IO.File]::WriteAllText($hbTarget, $hbContent, $utf8)
$hbNewLines = (Get-Content $hbTarget).Count
Write-Host ("[OK] HierarchyBusinessPopup.tsx: {0} -> {1} lines" -f $hbOldLines, $hbNewLines) -ForegroundColor Green

# Final
Write-Host ""
Write-Host "================================================" -ForegroundColor Cyan
Write-Host " v3.24.5e DONE" -ForegroundColor Cyan
Write-Host "================================================" -ForegroundColor Cyan
Write-Host ""
Write-Host "Backend: NO restart needed (no backend changes)" -ForegroundColor Yellow
Write-Host "Frontend: vite hot reloads (or browser Ctrl+Shift+R)" -ForegroundColor Yellow
Write-Host ""
Write-Host "What changed:" -ForegroundColor Yellow
Write-Host "  Phase-III header now has TWO search inputs:" -ForegroundColor White
Write-Host "    [Tree search 70%]    [Marker search 30% - amber]" -ForegroundColor DarkGray
Write-Host "  Marker search opens an INDEPENDENT FLOATING WINDOW:" -ForegroundColor White
Write-Host "    - Draggable + resizable" -ForegroundColor DarkGray
Write-Host "    - No backdrop, no auto-close on outside click" -ForegroundColor DarkGray
Write-Host "    - Close only with X button" -ForegroundColor DarkGray
Write-Host "    - Click result -> tree expands + right detail (window stays)" -ForegroundColor DarkGray
Write-Host ""
Write-Host "Test:" -ForegroundColor Yellow
Write-Host "  1. Phase-III opens for file_id=4" -ForegroundColor White
Write-Host "  2. Type in TREE search: e.g. 'ACSD' -> filters tree only" -ForegroundColor White
Write-Host "  3. Type in MARKER search: '####' -> first time 5-10sec then floating window" -ForegroundColor White
Write-Host "  4. Marker window: drag header, resize bottom-right corner" -ForegroundColor White
Write-Host "  5. Click any background area -> marker window stays" -ForegroundColor White
Write-Host "  6. Click marker result -> tree expands + right detail shows" -ForegroundColor White
Write-Host "  7. Continue clicking different results without closing" -ForegroundColor White
Write-Host ""
Write-Host "Restore:" -ForegroundColor Yellow
Write-Host ("  Copy-Item '{0}' '{1}' -Force" -f $dwBackup, $dwTarget) -ForegroundColor DarkGray
Write-Host ("  Copy-Item '{0}' '{1}' -Force" -f $hbBackup, $hbTarget) -ForegroundColor DarkGray
