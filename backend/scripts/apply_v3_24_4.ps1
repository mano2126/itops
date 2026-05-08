#Requires -Version 5.1
# itops v3.24.4 patch script - ASCII only
# Fix /operations MemoryError - replace get_operations function

$ErrorActionPreference = "Stop"
$ProgressPreference    = "SilentlyContinue"

$projectRoot = "D:\project\itops"
$targetFile  = Join-Path $projectRoot "backend\api\debug_log_router.py"
$patchFile   = Join-Path $PSScriptRoot "..\api\debug_log_router_patch.py"
$backupDir   = Join-Path $projectRoot "backend\data\backups\code"
$timestamp   = Get-Date -Format "yyyyMMdd_HHmmss"

Write-Host "================================================" -ForegroundColor Cyan
Write-Host " itops v3.24.4 patch apply"                       -ForegroundColor Cyan
Write-Host " /operations MemoryError fix"                     -ForegroundColor Cyan
Write-Host "================================================" -ForegroundColor Cyan
Write-Host ""

# 1. Check target file
if (-not (Test-Path $targetFile)) {
    Write-Host "[X] Target file not found: $targetFile" -ForegroundColor Red
    exit 1
}
$origLines = (Get-Content $targetFile).Count
Write-Host ("[OK] Target file: {0} lines={1}" -f $targetFile, $origLines) -ForegroundColor Green

# 2. Check patch file
if (-not (Test-Path $patchFile)) {
    Write-Host "[X] Patch file not found: $patchFile" -ForegroundColor Red
    exit 1
}
Write-Host ("[OK] Patch file: {0}" -f $patchFile) -ForegroundColor Green

# 3. Backup
New-Item -ItemType Directory -Force -Path $backupDir | Out-Null
$backupFile = Join-Path $backupDir "debug_log_router_pre_v3_24_4_$timestamp.py"
Copy-Item $targetFile $backupFile
Write-Host ("[OK] Backup: {0}" -f $backupFile) -ForegroundColor Green

# 4. Read files (UTF-8 no BOM)
$utf8 = [System.Text.UTF8Encoding]::new($false)
$originalContent = [System.IO.File]::ReadAllText($targetFile, $utf8)
$patchContent    = [System.IO.File]::ReadAllText($patchFile,  $utf8)

# 5. Extract patch function
$marker = '@router.get("/{file_id}/operations")'
$patchFuncStart = $patchContent.IndexOf($marker)
if ($patchFuncStart -lt 0) {
    Write-Host "[X] Cannot find patch function start" -ForegroundColor Red
    exit 1
}
$newFunc = $patchContent.Substring($patchFuncStart).TrimEnd()
$newFuncLines = ($newFunc -split "`n").Count
Write-Host ("[OK] Patch function extracted: lines={0}" -f $newFuncLines) -ForegroundColor Green

# 6. Find original function
$oldFuncStart = $originalContent.IndexOf($marker)
if ($oldFuncStart -lt 0) {
    Write-Host "[X] Cannot find original function start (already patched?)" -ForegroundColor Red
    exit 1
}

$nextMarker = '@router.get("/{file_id}/mindmap")'
$oldFuncEnd = $originalContent.IndexOf($nextMarker, $oldFuncStart + 1)
if ($oldFuncEnd -lt 0) {
    Write-Host "[X] Cannot find next route (mindmap)" -ForegroundColor Red
    exit 1
}

$oldFunc = $originalContent.Substring($oldFuncStart, $oldFuncEnd - $oldFuncStart)
$oldFuncLines = ($oldFunc -split "`n").Count
Write-Host ("[OK] Original function found: lines={0}" -f $oldFuncLines) -ForegroundColor Green

# 7. Find preceding comment block (# ===== line)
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
    Write-Host "[!] Comment block not found - replace function only" -ForegroundColor Yellow
    $commentBlockStart = $oldFuncStart
}

# 8. Compose new content
# NOTE: Avoid Korean in script. Comments in patch are kept (UTF-8 file).
$newBlock = "# ============================================================`n"
$newBlock += "# Phase-III - business operations (v3.24.4 MemoryError fix)`n"
$newBlock += "# ============================================================`n"
$newBlock += $newFunc + "`n`n"

$prefix = $originalContent.Substring(0, $commentBlockStart)
$suffix = $originalContent.Substring($oldFuncEnd)
$newContent = $prefix + $newBlock + $suffix

# 9. Save (UTF-8 no BOM)
[System.IO.File]::WriteAllText($targetFile, $newContent, $utf8)
$newLines = (Get-Content $targetFile).Count
Write-Host ("[OK] Patched: {0} -> {1} lines" -f $origLines, $newLines) -ForegroundColor Green

# 10. Python syntax check
Write-Host ""
Write-Host "Syntax check..." -ForegroundColor Yellow
$pyArg = "import ast; ast.parse(open(r'$targetFile', encoding='utf-8').read()); print('OK')"
$pyCheck = & python -c $pyArg 2>&1
if ($LASTEXITCODE -ne 0) {
    Write-Host "[X] Syntax check FAILED!" -ForegroundColor Red
    Write-Host $pyCheck -ForegroundColor Red
    Write-Host ""
    Write-Host ("Restore: Copy-Item '{0}' '{1}' -Force" -f $backupFile, $targetFile) -ForegroundColor Yellow
    exit 1
}
Write-Host "[OK] Syntax check PASS" -ForegroundColor Green

# 11. psutil check
Write-Host ""
$psutilCheck = & python -c "import psutil; print(psutil.__version__)" 2>&1
if ($LASTEXITCODE -ne 0) {
    Write-Host "[ ] psutil not installed (memory log disabled, patch still works)" -ForegroundColor Yellow
    Write-Host "    To enable: pip install psutil --break-system-packages" -ForegroundColor DarkGray
} else {
    Write-Host ("[OK] psutil v{0}" -f $psutilCheck) -ForegroundColor Green
}

# 12. Final notes
Write-Host ""
Write-Host "================================================" -ForegroundColor Cyan
Write-Host " DONE" -ForegroundColor Cyan
Write-Host "================================================" -ForegroundColor Cyan
Write-Host ""
Write-Host "Next steps (required):" -ForegroundColor Yellow
Write-Host "  1. taskkill /f /im python.exe" -ForegroundColor White
Write-Host "  2. cd D:\project\itops\backend" -ForegroundColor White
Write-Host "  3. python -m uvicorn main:app --host 0.0.0.0 --port 8000 --workers 1" -ForegroundColor White
Write-Host "  4. Open same file in frontend, click Phase-III" -ForegroundColor White
Write-Host ""
Write-Host "Watch console for:" -ForegroundColor Yellow
Write-Host '  [/operations] file=N ops=X queries=Y params=Z | total=...ms | mem=...MB' -ForegroundColor DarkGray
Write-Host ""
Write-Host "Pass criteria: total < 60000ms, no MemoryError" -ForegroundColor Green
Write-Host ""
Write-Host "Restore (on failure):" -ForegroundColor Yellow
Write-Host ("  Copy-Item '{0}' '{1}' -Force" -f $backupFile, $targetFile) -ForegroundColor DarkGray
