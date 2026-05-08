#Requires -Version 5.1
# itops v3.24.5a patch script - ASCII only
# /operations response slimming + lazy detail route

$ErrorActionPreference = "Stop"
$ProgressPreference    = "SilentlyContinue"

$projectRoot = "D:\project\itops"
$targetFile  = Join-Path $projectRoot "backend\api\debug_log_router.py"
$patchFile   = Join-Path $PSScriptRoot "..\api\debug_log_router_patch.py"
$backupDir   = Join-Path $projectRoot "backend\data\backups\code"
$timestamp   = Get-Date -Format "yyyyMMdd_HHmmss"

Write-Host "================================================" -ForegroundColor Cyan
Write-Host " itops v3.24.5a patch apply"                      -ForegroundColor Cyan
Write-Host " /operations slim + lazy detail route"            -ForegroundColor Cyan
Write-Host "================================================" -ForegroundColor Cyan
Write-Host ""

# 1. Check target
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
$backupFile = Join-Path $backupDir "debug_log_router_pre_v3_24_5a_$timestamp.py"
Copy-Item $targetFile $backupFile
Write-Host ("[OK] Backup: {0}" -f $backupFile) -ForegroundColor Green

# 3. Read files (UTF-8 no BOM)
$utf8 = [System.Text.UTF8Encoding]::new($false)
$originalContent = [System.IO.File]::ReadAllText($targetFile, $utf8)
$patchContent    = [System.IO.File]::ReadAllText($patchFile,  $utf8)

# ======================================================
# STEP A: update _CACHE_VERSION
# ======================================================
Write-Host ""
Write-Host "Step A: update _CACHE_VERSION" -ForegroundColor Yellow

$verPatternA = '_CACHE_VERSION = "3.18"'
$verPatternB = '_CACHE_VERSION = "3.24.4"'  # in case earlier patch changed it
$verNew = '_CACHE_VERSION = "3.24.5"'

$verUpdated = $false
if ($originalContent.Contains($verPatternA)) {
    $originalContent = $originalContent.Replace($verPatternA, $verNew)
    Write-Host ("  [OK] {0} -> {1}" -f $verPatternA, $verNew) -ForegroundColor Green
    $verUpdated = $true
} elseif ($originalContent.Contains($verPatternB)) {
    $originalContent = $originalContent.Replace($verPatternB, $verNew)
    Write-Host ("  [OK] {0} -> {1}" -f $verPatternB, $verNew) -ForegroundColor Green
    $verUpdated = $true
} elseif ($originalContent.Contains('_CACHE_VERSION = "3.24.5"')) {
    Write-Host "  [!] Already on 3.24.5 - skip" -ForegroundColor Yellow
    $verUpdated = $true
}

if (-not $verUpdated) {
    Write-Host "  [X] _CACHE_VERSION line not found - aborting" -ForegroundColor Red
    Write-Host "      Expected one of: 3.18 / 3.24.4 / 3.24.5" -ForegroundColor Red
    exit 1
}

# ======================================================
# STEP B: replace get_operations + add detail route
# ======================================================
Write-Host ""
Write-Host "Step B: replace get_operations + add detail route" -ForegroundColor Yellow

# extract new function from patch
$markerPatch = '@router.get("/{file_id}/operations")'
$patchFuncStart = $patchContent.IndexOf($markerPatch)
if ($patchFuncStart -lt 0) {
    Write-Host "  [X] Cannot find patch start marker" -ForegroundColor Red
    exit 1
}
$newFuncBlock = $patchContent.Substring($patchFuncStart).TrimEnd()
$newFuncLines = ($newFuncBlock -split "`n").Count
Write-Host ("  [OK] Patch block extracted: lines={0}" -f $newFuncLines) -ForegroundColor Green

# locate original get_operations
$marker = '@router.get("/{file_id}/operations")'
$oldFuncStart = $originalContent.IndexOf($marker)
if ($oldFuncStart -lt 0) {
    Write-Host "  [X] Cannot find original get_operations" -ForegroundColor Red
    exit 1
}

# find next route (mindmap) as end marker
$nextMarker = '@router.get("/{file_id}/mindmap")'
$oldFuncEnd = $originalContent.IndexOf($nextMarker, $oldFuncStart + 1)
if ($oldFuncEnd -lt 0) {
    Write-Host "  [X] Cannot find next route (mindmap)" -ForegroundColor Red
    exit 1
}

$oldFunc = $originalContent.Substring($oldFuncStart, $oldFuncEnd - $oldFuncStart)
$oldFuncLines = ($oldFunc -split "`n").Count
Write-Host ("  [OK] Original function found: lines={0}" -f $oldFuncLines) -ForegroundColor Green

# find preceding comment block
$prefixText = $originalContent.Substring(0, $oldFuncStart)
$prefixLines = $prefixText -split "`n"

$commentBlockStart = $oldFuncStart
$found = $false
for ($i = $prefixLines.Count - 1; $i -ge 0; $i--) {
    $line = $prefixLines[$i].TrimEnd()
    if ($line -match '^# =+$') {
        $offset = 0
        for ($j = 0; $j -lt $i; $j++) {
            $offset += $prefixLines[$j].Length + 1
        }
        $commentBlockStart = $offset
        $found = $true
        break
    }
    elseif ($line -ne "" -and $line -notmatch '^#') {
        break
    }
}

if (-not $found) {
    Write-Host "  [!] Comment block not found - replace function only" -ForegroundColor Yellow
    $commentBlockStart = $oldFuncStart
}

# compose new block
$newHeader = "# ============================================================`n"
$newHeader += "# Phase-III - business operations (slim) + lazy detail (v3.24.5)`n"
$newHeader += "# ============================================================`n"

$prefix = $originalContent.Substring(0, $commentBlockStart)
$suffix = $originalContent.Substring($oldFuncEnd)
$newContent = $prefix + $newHeader + $newFuncBlock + "`n`n`n" + $suffix

# save
[System.IO.File]::WriteAllText($targetFile, $newContent, $utf8)
$newLines = (Get-Content $targetFile).Count
Write-Host ("  [OK] Patched: {0} -> {1} lines" -f $origLines, $newLines) -ForegroundColor Green

# ======================================================
# STEP C: Python syntax check
# ======================================================
Write-Host ""
Write-Host "Step C: Python syntax check..." -ForegroundColor Yellow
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
# finalize
# ======================================================
Write-Host ""
Write-Host "================================================" -ForegroundColor Cyan
Write-Host " v3.24.5a backend patch DONE" -ForegroundColor Cyan
Write-Host "================================================" -ForegroundColor Cyan
Write-Host ""
Write-Host "Cache invalidation:" -ForegroundColor Yellow
Write-Host "  _CACHE_VERSION 3.18 -> 3.24.5" -ForegroundColor White
Write-Host "  All existing phase3_cache will rebuild on first /operations call" -ForegroundColor White
Write-Host ""
Write-Host "Next steps:" -ForegroundColor Yellow
Write-Host "  1. taskkill /f /im python.exe" -ForegroundColor White
Write-Host "  2. cd D:\project\itops\backend" -ForegroundColor White
Write-Host "  3. python -m uvicorn main:app --host 0.0.0.0 --port 8000 --workers 1" -ForegroundColor White
Write-Host ""
Write-Host "Backend verification (NO frontend change yet!):" -ForegroundColor Yellow
Write-Host "  Open Phase-III for file_id=4 -> watch console for:" -ForegroundColor White
Write-Host "    [/operations] file=4 ... | resp=XX.XXMB (slim v3.24.5)" -ForegroundColor DarkGray
Write-Host "  Pass: resp < 6 MB (was 56 MB)" -ForegroundColor Green
Write-Host ""
Write-Host "WARNING: Frontend will show empty params/json/multidata until v3.24.5b" -ForegroundColor Yellow
Write-Host "         Tree itself + counts will be visible." -ForegroundColor Yellow
Write-Host "         If you need full UI, apply v3.24.5b next."  -ForegroundColor Yellow
Write-Host ""
Write-Host "Restore (on failure):" -ForegroundColor Yellow
Write-Host ("  Copy-Item '{0}' '{1}' -Force" -f $backupFile, $targetFile) -ForegroundColor DarkGray
