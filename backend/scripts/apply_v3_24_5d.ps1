#Requires -Version 5.1
# itops v3.24.5d patch script - ASCII only
# Backend: marker-search disk cache (RAM safe for 8GB env)
# Frontend: marker search popup modal

$ErrorActionPreference = "Stop"
$ProgressPreference    = "SilentlyContinue"

$projectRoot   = "D:\project\itops"
$backendTarget = Join-Path $projectRoot "backend\api\debug_log_router.py"
$backendPatch  = Join-Path $PSScriptRoot "..\api\marker_search_d_patch.py"
$frontendTarget = Join-Path $projectRoot "frontend\src\components\HierarchyBusinessPopup.tsx"
$frontendPatch  = Join-Path $PSScriptRoot "..\..\frontend\src\components\HierarchyBusinessPopup.tsx"
$backupDir     = Join-Path $projectRoot "backend\data\backups\code"
$timestamp     = Get-Date -Format "yyyyMMdd_HHmmss"

Write-Host "================================================" -ForegroundColor Cyan
Write-Host " itops v3.24.5d patch apply"                      -ForegroundColor Cyan
Write-Host " Backend: marker-search disk cache"               -ForegroundColor Cyan
Write-Host " Frontend: marker search popup modal"             -ForegroundColor Cyan
Write-Host "================================================" -ForegroundColor Cyan
Write-Host ""

# ======================================================
# Validation
# ======================================================
foreach ($f in @($backendTarget, $backendPatch, $frontendTarget, $frontendPatch)) {
    if (-not (Test-Path $f)) {
        Write-Host "[X] File not found: $f" -ForegroundColor Red
        exit 1
    }
}
Write-Host "[OK] All target/patch files exist" -ForegroundColor Green

# ======================================================
# Backup
# ======================================================
New-Item -ItemType Directory -Force -Path $backupDir | Out-Null
$backendBackup = Join-Path $backupDir "debug_log_router_pre_v3_24_5d_$timestamp.py"
$frontendBackup = Join-Path $backupDir "HierarchyBusinessPopup_pre_v3_24_5d_$timestamp.tsx"
Copy-Item $backendTarget $backendBackup
Copy-Item $frontendTarget $frontendBackup
Write-Host ("[OK] Backups: backend + frontend") -ForegroundColor Green

$utf8 = [System.Text.UTF8Encoding]::new($false)

# ======================================================
# Backend: replace search_markers function
# ======================================================
Write-Host ""
Write-Host "Backend: replace search_markers function" -ForegroundColor Yellow

$originalContent = [System.IO.File]::ReadAllText($backendTarget, $utf8)
$patchContent    = [System.IO.File]::ReadAllText($backendPatch,  $utf8)

# Extract new function from patch
$markerStart = '@router.get("/{file_id}/marker-search")'
$patchStart = $patchContent.IndexOf($markerStart)
if ($patchStart -lt 0) {
    Write-Host "  [X] Cannot find patch start marker" -ForegroundColor Red
    exit 1
}
$newFuncBlock = $patchContent.Substring($patchStart).TrimEnd()

# Locate original
$oldFuncStart = $originalContent.IndexOf($markerStart)
if ($oldFuncStart -lt 0) {
    Write-Host "  [X] Cannot find original marker-search route" -ForegroundColor Red
    exit 1
}

# Find next route as end marker
$nextRouteIdx = $originalContent.IndexOf("`n@router.", $oldFuncStart + 100)
if ($nextRouteIdx -lt 0) {
    Write-Host "  [X] Cannot find next route" -ForegroundColor Red
    exit 1
}
$oldFuncEnd = $nextRouteIdx + 1

# Look back for comment block
$prefixText = $originalContent.Substring(0, $oldFuncStart)
$prefixLines = $prefixText -split "`n"
$replaceStart = $oldFuncStart
for ($i = $prefixLines.Count - 1; $i -ge 0; $i--) {
    $line = $prefixLines[$i].TrimEnd()
    if ($line -match '^# =+$') {
        $offset = 0
        for ($j = 0; $j -lt $i; $j++) { $offset += $prefixLines[$j].Length + 1 }
        $replaceStart = $offset
        break
    }
    elseif ($line -ne "" -and $line -notmatch '^#') {
        break
    }
}

$newHeader = "# ============================================================`n"
$newHeader += "# marker-search - disk cache for raw file grep (v3.24.5d)`n"
$newHeader += "# 8GB RAM safe: cache extracted text to disk, stream-grep instead of memory`n"
$newHeader += "# ============================================================`n"

$prefix = $originalContent.Substring(0, $replaceStart)
$suffix = $originalContent.Substring($oldFuncEnd)
$newBackendContent = $prefix + $newHeader + $newFuncBlock + "`n`n`n" + $suffix
[System.IO.File]::WriteAllText($backendTarget, $newBackendContent, $utf8)

$newLines = (Get-Content $backendTarget).Count
Write-Host ("  [OK] Backend patched: lines={0}" -f $newLines) -ForegroundColor Green

# Backend syntax check
Write-Host "  Python syntax check..." -ForegroundColor Yellow
$pyArg = "import ast; ast.parse(open(r'$backendTarget', encoding='utf-8').read()); print('OK')"
$pyCheck = & python -c $pyArg 2>&1
if ($LASTEXITCODE -ne 0) {
    Write-Host "  [X] Backend syntax FAILED!" -ForegroundColor Red
    Write-Host $pyCheck -ForegroundColor Red
    Copy-Item $backendBackup $backendTarget -Force
    Write-Host "  [!] Backend restored from backup" -ForegroundColor Yellow
    exit 1
}
Write-Host "  [OK] Backend syntax PASS" -ForegroundColor Green

# ======================================================
# Frontend: replace whole file
# ======================================================
Write-Host ""
Write-Host "Frontend: replace HierarchyBusinessPopup.tsx" -ForegroundColor Yellow

$frontendContent = [System.IO.File]::ReadAllText($frontendPatch, $utf8)
[System.IO.File]::WriteAllText($frontendTarget, $frontendContent, $utf8)
$feLines = (Get-Content $frontendTarget).Count
Write-Host ("  [OK] Frontend replaced: lines={0}" -f $feLines) -ForegroundColor Green

# ======================================================
# Cache directory ensure
# ======================================================
$markerCacheDir = Join-Path $projectRoot "backend\data\marker_cache"
New-Item -ItemType Directory -Force -Path $markerCacheDir | Out-Null
Write-Host ("[OK] Cache dir ready: {0}" -f $markerCacheDir) -ForegroundColor Green

# ======================================================
# Final
# ======================================================
Write-Host ""
Write-Host "================================================" -ForegroundColor Cyan
Write-Host " v3.24.5d patch DONE" -ForegroundColor Cyan
Write-Host "================================================" -ForegroundColor Cyan
Write-Host ""
Write-Host "Next steps:" -ForegroundColor Yellow
Write-Host "  1. taskkill /f /im python.exe" -ForegroundColor White
Write-Host "  2. cd D:\project\itops\backend" -ForegroundColor White
Write-Host "  3. python -m uvicorn main:app --host 0.0.0.0 --port 8000 --workers 1" -ForegroundColor White
Write-Host "  4. Frontend: vite dev server hot-reloads automatically" -ForegroundColor White
Write-Host "     Or browser: Ctrl+Shift+R" -ForegroundColor White
Write-Host ""
Write-Host "Verification (Phase-III, file_id=4):" -ForegroundColor Yellow
Write-Host "  First search '####':" -ForegroundColor White
Write-Host "    - Loading modal: 'First search 5-10 sec...'" -ForegroundColor DarkGray
Write-Host "    - Backend: cache_built=NNNms" -ForegroundColor DarkGray
Write-Host "    - Cache file: D:\project\itops\backend\data\marker_cache\4.txt" -ForegroundColor DarkGray
Write-Host "  Second search same file '@@@@':" -ForegroundColor White
Write-Host "    - Fast (< 1 sec)" -ForegroundColor DarkGray
Write-Host "    - Backend: cache=hit" -ForegroundColor DarkGray
Write-Host "  Click result -> popup closes -> tree expands -> right detail shows" -ForegroundColor White
Write-Host ""
Write-Host "Pass criteria:" -ForegroundColor Yellow
Write-Host "  - Marker search shows POPUP MODAL (centered, with backdrop)" -ForegroundColor Green
Write-Host "  - Tree on left stays visible behind backdrop" -ForegroundColor Green
Write-Host "  - Click result -> modal closes, tree expands to that node" -ForegroundColor Green
Write-Host "  - ESC closes modal" -ForegroundColor Green
Write-Host "  - Second search on same file: < 1 sec" -ForegroundColor Green
Write-Host ""
Write-Host "Restore:" -ForegroundColor Yellow
Write-Host ("  Copy-Item '{0}' '{1}' -Force" -f $backendBackup, $backendTarget) -ForegroundColor DarkGray
Write-Host ("  Copy-Item '{0}' '{1}' -Force" -f $frontendBackup, $frontendTarget) -ForegroundColor DarkGray
