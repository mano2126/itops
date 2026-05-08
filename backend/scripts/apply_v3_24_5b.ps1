#Requires -Version 5.1
# itops v3.24.5b patch script - frontend HierarchyBusinessPopup.tsx replace
# Tree click performance + lazy detail fetch

$ErrorActionPreference = "Stop"
$ProgressPreference    = "SilentlyContinue"

$projectRoot = "D:\project\itops"
$targetFile  = Join-Path $projectRoot "frontend\src\components\HierarchyBusinessPopup.tsx"
$patchFile   = Join-Path $PSScriptRoot "..\..\frontend\src\components\HierarchyBusinessPopup.tsx"
$backupDir   = Join-Path $projectRoot "backend\data\backups\code"
$timestamp   = Get-Date -Format "yyyyMMdd_HHmmss"

Write-Host "================================================" -ForegroundColor Cyan
Write-Host " itops v3.24.5b patch apply"                      -ForegroundColor Cyan
Write-Host " Tree click perf + lazy detail (frontend)"        -ForegroundColor Cyan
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
$patchLines = (Get-Content $patchFile).Count
Write-Host ("[OK] Patch file: lines={0}" -f $patchLines) -ForegroundColor Green

# 2. Backup
New-Item -ItemType Directory -Force -Path $backupDir | Out-Null
$backupFile = Join-Path $backupDir "HierarchyBusinessPopup_pre_v3_24_5b_$timestamp.tsx"
Copy-Item $targetFile $backupFile
Write-Host ("[OK] Backup: {0}" -f $backupFile) -ForegroundColor Green

# 3. Replace (UTF-8 no BOM)
$utf8 = [System.Text.UTF8Encoding]::new($false)
$patchContent = [System.IO.File]::ReadAllText($patchFile, $utf8)
[System.IO.File]::WriteAllText($targetFile, $patchContent, $utf8)
$newLines = (Get-Content $targetFile).Count
Write-Host ("[OK] Replaced: {0} -> {1} lines" -f $origLines, $newLines) -ForegroundColor Green

# 4. TypeScript check (optional - vite dev server will catch errors anyway)
Write-Host ""
Write-Host "Optional: TypeScript check..." -ForegroundColor Yellow
$frontendDir = Join-Path $projectRoot "frontend"
if (Test-Path (Join-Path $frontendDir "node_modules\typescript")) {
    Push-Location $frontendDir
    try {
        $tscOutput = & npx tsc --noEmit 2>&1 | Out-String
        if ($LASTEXITCODE -ne 0) {
            $errors = $tscOutput -split "`n" | Where-Object { $_ -match "HierarchyBusinessPopup" }
            if ($errors) {
                Write-Host "  [!] TypeScript errors in HierarchyBusinessPopup.tsx:" -ForegroundColor Yellow
                $errors | ForEach-Object { Write-Host "    $_" -ForegroundColor DarkYellow }
                Write-Host "  Note: dev server (vite) will show these too. Continue anyway." -ForegroundColor DarkGray
            } else {
                Write-Host "  [OK] No TypeScript errors specific to this file" -ForegroundColor Green
            }
        } else {
            Write-Host "  [OK] TypeScript check PASS" -ForegroundColor Green
        }
    } finally {
        Pop-Location
    }
} else {
    Write-Host "  [ ] TypeScript not in node_modules - skip" -ForegroundColor DarkGray
}

# 5. Final
Write-Host ""
Write-Host "================================================" -ForegroundColor Cyan
Write-Host " v3.24.5b frontend patch DONE" -ForegroundColor Cyan
Write-Host "================================================" -ForegroundColor Cyan
Write-Host ""
Write-Host "Frontend changes (no rebuild needed - vite hot reload):" -ForegroundColor Yellow
Write-Host "  - opBySeq Map / childrenBySeq Map: O(N) -> O(1) lookup" -ForegroundColor White
Write-Host "  - TreeNodeView memo: only affected nodes re-render" -ForegroundColor White
Write-Host "  - Lazy detail fetch on node select + 30-op prefetch" -ForegroundColor White
Write-Host ""
Write-Host "Next steps:" -ForegroundColor Yellow
Write-Host "  1. Save vite dev server log" -ForegroundColor White
Write-Host "  2. Browser: Ctrl+Shift+R (hard refresh)" -ForegroundColor White
Write-Host "  3. Open Phase-III for file_id=4" -ForegroundColor White
Write-Host "  4. Click any tree node -> watch:" -ForegroundColor White
Write-Host "     F12 console: [op-detail] seq=N api=...ms in=X out=Y json=Z md=W" -ForegroundColor DarkGray
Write-Host "     Backend console: [/operations/N/detail] file=4 ..." -ForegroundColor DarkGray
Write-Host ""
Write-Host "Pass criteria:" -ForegroundColor Yellow
Write-Host "  - Tree node click responds < 100ms" -ForegroundColor Green
Write-Host "  - Right panel LData/JSON/MULTIDATA shows after detail load (200~500ms)" -ForegroundColor Green
Write-Host "  - Subsequent clicks on same op: instant (memory cache)" -ForegroundColor Green
Write-Host ""
Write-Host "Restore (on failure):" -ForegroundColor Yellow
Write-Host ("  Copy-Item '{0}' '{1}' -Force" -f $backupFile, $targetFile) -ForegroundColor DarkGray
