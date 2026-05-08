#Requires -Version 5.1
# itops v3.24.5c patch script - ASCII only
# search_markers function replacement (raw file grep instead of DB LIKE)

$ErrorActionPreference = "Stop"
$ProgressPreference    = "SilentlyContinue"

$projectRoot = "D:\project\itops"
$targetFile  = Join-Path $projectRoot "backend\api\debug_log_router.py"
$patchFile   = Join-Path $PSScriptRoot "..\api\marker_search_patch.py"
$backupDir   = Join-Path $projectRoot "backend\data\backups\code"
$timestamp   = Get-Date -Format "yyyyMMdd_HHmmss"

Write-Host "================================================" -ForegroundColor Cyan
Write-Host " itops v3.24.5c patch apply"                      -ForegroundColor Cyan
Write-Host " marker-search: DB LIKE -> raw file grep"         -ForegroundColor Cyan
Write-Host "================================================" -ForegroundColor Cyan
Write-Host ""

# 1. Check files
if (-not (Test-Path $targetFile)) {
    Write-Host "[X] Target file not found: $targetFile" -ForegroundColor Red
    exit 1
}
$origLines = (Get-Content $targetFile).Count
Write-Host ("[OK] Target: lines={0}" -f $origLines) -ForegroundColor Green

if (-not (Test-Path $patchFile)) {
    Write-Host "[X] Patch file not found: $patchFile" -ForegroundColor Red
    exit 1
}
Write-Host "[OK] Patch file found" -ForegroundColor Green

# 2. Backup
New-Item -ItemType Directory -Force -Path $backupDir | Out-Null
$backupFile = Join-Path $backupDir "debug_log_router_pre_v3_24_5c_$timestamp.py"
Copy-Item $targetFile $backupFile
Write-Host ("[OK] Backup: {0}" -f $backupFile) -ForegroundColor Green

# 3. Read files (UTF-8 no BOM)
$utf8 = [System.Text.UTF8Encoding]::new($false)
$originalContent = [System.IO.File]::ReadAllText($targetFile, $utf8)
$patchContent    = [System.IO.File]::ReadAllText($patchFile,  $utf8)

# ======================================================
# Step A: extract new function from patch file
# ======================================================
Write-Host ""
Write-Host "Step A: extract new search_markers function" -ForegroundColor Yellow

$markerStart = '@router.get("/{file_id}/marker-search")'
$patchStart = $patchContent.IndexOf($markerStart)
if ($patchStart -lt 0) {
    Write-Host "  [X] Cannot find patch start marker" -ForegroundColor Red
    exit 1
}
$newFuncBlock = $patchContent.Substring($patchStart).TrimEnd()
$newFuncLines = ($newFuncBlock -split "`n").Count
Write-Host ("  [OK] New function extracted: {0} lines" -f $newFuncLines) -ForegroundColor Green

# ======================================================
# Step B: locate original search_markers in target
# ======================================================
Write-Host ""
Write-Host "Step B: locate original search_markers" -ForegroundColor Yellow

$marker = '@router.get("/{file_id}/marker-search")'
$oldFuncStart = $originalContent.IndexOf($marker)
if ($oldFuncStart -lt 0) {
    Write-Host "  [X] Cannot find original marker-search route" -ForegroundColor Red
    exit 1
}

# Find next route as end marker
$nextRouteIdx = $originalContent.IndexOf("`n@router.", $oldFuncStart + 100)
if ($nextRouteIdx -lt 0) {
    Write-Host "  [X] Cannot find next route after marker-search" -ForegroundColor Red
    exit 1
}
# Move to start of that line
$oldFuncEnd = $nextRouteIdx + 1
$oldFunc = $originalContent.Substring($oldFuncStart, $oldFuncEnd - $oldFuncStart)
$oldFuncLines = ($oldFunc -split "`n").Count
Write-Host ("  [OK] Original function: {0} lines" -f $oldFuncLines) -ForegroundColor Green

# Look back for comment block
$prefixText = $originalContent.Substring(0, $oldFuncStart)
$prefixLines = $prefixText -split "`n"

$replaceStart = $oldFuncStart
$found = $false
for ($i = $prefixLines.Count - 1; $i -ge 0; $i--) {
    $line = $prefixLines[$i].TrimEnd()
    if ($line -match '^# =+$') {
        $offset = 0
        for ($j = 0; $j -lt $i; $j++) {
            $offset += $prefixLines[$j].Length + 1
        }
        $replaceStart = $offset
        $found = $true
        break
    }
    elseif ($line -ne "" -and $line -notmatch '^#') {
        break
    }
}

if (-not $found) {
    Write-Host "  [!] Comment block not found - replace function only" -ForegroundColor Yellow
    $replaceStart = $oldFuncStart
}

# ======================================================
# Step C: assemble new content
# ======================================================
Write-Host ""
Write-Host "Step C: write new file" -ForegroundColor Yellow

$newHeader = "# ============================================================`n"
$newHeader += "# marker-search - raw file grep (v3.24.5c)`n"
$newHeader += "# DB LIKE 4-table search FAILED for debug markers (####, @@@@)`n"
$newHeader += "# because parser doesn't store raw lines. Switched to file grep.`n"
$newHeader += "# ============================================================`n"

$prefix = $originalContent.Substring(0, $replaceStart)
$suffix = $originalContent.Substring($oldFuncEnd)
$newContent = $prefix + $newHeader + $newFuncBlock + "`n`n`n" + $suffix

[System.IO.File]::WriteAllText($targetFile, $newContent, $utf8)
$newLines = (Get-Content $targetFile).Count
Write-Host ("  [OK] Patched: {0} -> {1} lines" -f $origLines, $newLines) -ForegroundColor Green

# ======================================================
# Step D: Python syntax check
# ======================================================
Write-Host ""
Write-Host "Step D: Python syntax check..." -ForegroundColor Yellow
$pyArg = "import ast; ast.parse(open(r'$targetFile', encoding='utf-8').read()); print('OK')"
$pyCheck = & python -c $pyArg 2>&1
if ($LASTEXITCODE -ne 0) {
    Write-Host "  [X] Syntax check FAILED!" -ForegroundColor Red
    Write-Host $pyCheck -ForegroundColor Red
    Write-Host ""
    Write-Host ("Restore: Copy-Item '{0}' '{1}' -Force" -f $backupFile, $targetFile) -ForegroundColor Yellow
    exit 1
}
Write-Host "  [OK] Syntax PASS" -ForegroundColor Green

# ======================================================
# Final
# ======================================================
Write-Host ""
Write-Host "================================================" -ForegroundColor Cyan
Write-Host " v3.24.5c patch DONE" -ForegroundColor Cyan
Write-Host "================================================" -ForegroundColor Cyan
Write-Host ""
Write-Host "Next steps:" -ForegroundColor Yellow
Write-Host "  1. taskkill /f /im python.exe" -ForegroundColor White
Write-Host "  2. cd D:\project\itops\backend" -ForegroundColor White
Write-Host "  3. python -m uvicorn main:app --host 0.0.0.0 --port 8000 --workers 1" -ForegroundColor White
Write-Host ""
Write-Host "Verification:" -ForegroundColor Yellow
Write-Host "  Phase-III: search '####' or '@@@@' in search box" -ForegroundColor White
Write-Host "  Backend console should show:" -ForegroundColor White
Write-Host "    [/marker-search] file=4 q='####' lines=NNN matches=MMM groups=K | XXms" -ForegroundColor DarkGray
Write-Host ""
Write-Host "Pass criteria (file_id=4):" -ForegroundColor Yellow
Write-Host "  - q='####' should give matches around 1454" -ForegroundColor Green
Write-Host "  - q='@@@@' should give matches around 20" -ForegroundColor Green
Write-Host "  - groups list shows components containing markers" -ForegroundColor Green
Write-Host ""
Write-Host "Restore (on failure):" -ForegroundColor Yellow
Write-Host ("  Copy-Item '{0}' '{1}' -Force" -f $backupFile, $targetFile) -ForegroundColor DarkGray
