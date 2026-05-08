#Requires -Version 5.1
# itops v3.25.0 patch script - ASCII only
# AI Advisor + System Settings (Ollama integration)

$ErrorActionPreference = "Stop"
$ProgressPreference    = "SilentlyContinue"

$projectRoot = "D:\project\itops"
$backupDir   = Join-Path $projectRoot "backend\data\backups\code"
$timestamp   = Get-Date -Format "yyyyMMdd_HHmmss"

$utf8 = [System.Text.UTF8Encoding]::new($false)

Write-Host "================================================" -ForegroundColor Cyan
Write-Host " itops v3.25.0 - AI Advisor + System Settings"   -ForegroundColor Cyan
Write-Host "================================================" -ForegroundColor Cyan
Write-Host ""

# ======================================================
# Backup
# ======================================================
New-Item -ItemType Directory -Force -Path $backupDir | Out-Null

$backups = @{
    "main.py"                     = "backend\main.py"
    "models__init__.py"           = "backend\models\__init__.py"
    "App.tsx"                     = "frontend\src\App.tsx"
    "MainLayout.tsx"              = "frontend\src\layouts\MainLayout.tsx"
    "DebugWorkspace.tsx"          = "frontend\src\pages\dev\DebugWorkspace.tsx"
}
foreach ($k in $backups.Keys) {
    $src = Join-Path $projectRoot $backups[$k]
    if (Test-Path $src) {
        $dst = Join-Path $backupDir "${k}_pre_v3_25_0_$timestamp"
        Copy-Item $src $dst
    }
}
Write-Host "[OK] Backups created in $backupDir" -ForegroundColor Green

# ======================================================
# Copy NEW files
# ======================================================
$src_root = Join-Path $PSScriptRoot "..\.."

Write-Host ""
Write-Host "Copying NEW backend files..." -ForegroundColor Yellow
$newFiles = @(
    @{src="backend\models\system_setting.py";        dst="backend\models\system_setting.py"}
    @{src="backend\models\advisor.py";               dst="backend\models\advisor.py"}
    @{src="backend\core\ollama_client.py";           dst="backend\core\ollama_client.py"}
    @{src="backend\services\advisor_engine.py";      dst="backend\services\advisor_engine.py"}
    @{src="backend\api\system_settings_router.py";   dst="backend\api\system_settings_router.py"}
    @{src="backend\api\advisor_router.py";           dst="backend\api\advisor_router.py"}
)
foreach ($f in $newFiles) {
    $src = Join-Path $src_root $f.src
    $dst = Join-Path $projectRoot $f.dst
    $dstDir = Split-Path $dst -Parent
    New-Item -ItemType Directory -Force -Path $dstDir | Out-Null
    if (Test-Path $src) {
        Copy-Item $src $dst -Force
        Write-Host "  [OK] $($f.dst)" -ForegroundColor Green
    } else {
        Write-Host "  [X] missing src: $src" -ForegroundColor Red
        exit 1
    }
}

# Rules JSON
Write-Host ""
Write-Host "Copying advisor rules..." -ForegroundColor Yellow
$rulesSrc = Join-Path $src_root "backend\data\advisor_rules"
$rulesDst = Join-Path $projectRoot "backend\data\advisor_rules"
New-Item -ItemType Directory -Force -Path $rulesDst | Out-Null
Copy-Item "$rulesSrc\*.json" $rulesDst -Force
$ruleCount = (Get-ChildItem $rulesDst -Filter "*.json").Count
Write-Host "  [OK] $ruleCount rule files" -ForegroundColor Green

# Frontend new files
Write-Host ""
Write-Host "Copying NEW frontend files..." -ForegroundColor Yellow
$feNew = @(
    @{src="frontend\src\pages\admin\SystemSettings.tsx";  dst="frontend\src\pages\admin\SystemSettings.tsx"}
    @{src="frontend\src\pages\dev\AdvisorWorkspace.tsx";  dst="frontend\src\pages\dev\AdvisorWorkspace.tsx"}
)
foreach ($f in $feNew) {
    $src = Join-Path $src_root $f.src
    $dst = Join-Path $projectRoot $f.dst
    if (Test-Path $src) {
        Copy-Item $src $dst -Force
        Write-Host "  [OK] $($f.dst)" -ForegroundColor Green
    }
}

# ======================================================
# Modified files
# ======================================================
Write-Host ""
Write-Host "Copying MODIFIED files..." -ForegroundColor Yellow
$mod = @(
    @{src="backend\main.py";                        dst="backend\main.py"}
    @{src="backend\models\__init__.py";             dst="backend\models\__init__.py"}
    @{src="frontend\src\App.tsx";                   dst="frontend\src\App.tsx"}
    @{src="frontend\src\layouts\MainLayout.tsx";    dst="frontend\src\layouts\MainLayout.tsx"}
    @{src="frontend\src\pages\dev\DebugWorkspace.tsx"; dst="frontend\src\pages\dev\DebugWorkspace.tsx"}
)
foreach ($f in $mod) {
    $src = Join-Path $src_root $f.src
    $dst = Join-Path $projectRoot $f.dst
    if (Test-Path $src) {
        Copy-Item $src $dst -Force
        Write-Host "  [OK] $($f.dst)" -ForegroundColor Green
    }
}

# ======================================================
# Cache dir for marker_cache (already exists from v3.24.5d)
# ======================================================
$markerCacheDir = Join-Path $projectRoot "backend\data\marker_cache"
New-Item -ItemType Directory -Force -Path $markerCacheDir | Out-Null

# ======================================================
# Python syntax check
# ======================================================
Write-Host ""
Write-Host "Backend syntax check..." -ForegroundColor Yellow
$pyFiles = @(
    "backend\main.py", "backend\models\__init__.py",
    "backend\models\system_setting.py", "backend\models\advisor.py",
    "backend\core\ollama_client.py", "backend\services\advisor_engine.py",
    "backend\api\system_settings_router.py", "backend\api\advisor_router.py"
)
$failed = $false
foreach ($f in $pyFiles) {
    $full = Join-Path $projectRoot $f
    $check = & python -c "import ast; ast.parse(open(r'$full', encoding='utf-8').read()); print('OK')" 2>&1
    if ($LASTEXITCODE -ne 0) {
        Write-Host "  [X] $f" -ForegroundColor Red
        Write-Host "       $check" -ForegroundColor Red
        $failed = $true
    } else {
        Write-Host "  [OK] $f" -ForegroundColor Green
    }
}

if ($failed) {
    Write-Host ""
    Write-Host "[X] Syntax errors detected. Restore from backup if needed." -ForegroundColor Red
    exit 1
}

# ======================================================
# Final
# ======================================================
Write-Host ""
Write-Host "================================================" -ForegroundColor Cyan
Write-Host " v3.25.0 patch DONE" -ForegroundColor Cyan
Write-Host "================================================" -ForegroundColor Cyan
Write-Host ""
Write-Host "Next steps:" -ForegroundColor Yellow
Write-Host "  1. taskkill /f /im python.exe" -ForegroundColor White
Write-Host "  2. cd D:\project\itops\backend" -ForegroundColor White
Write-Host "  3. python -m uvicorn main:app --host 0.0.0.0 --port 8000 --workers 1" -ForegroundColor White
Write-Host ""
Write-Host "On startup, check console for:" -ForegroundColor Yellow
Write-Host "  v3.25.0 system_settings: 5 default values registered" -ForegroundColor DarkGray
Write-Host "  (or 'tables exist' if already exists)" -ForegroundColor DarkGray
Write-Host ""
Write-Host "Frontend: vite hot reloads (or browser Ctrl+Shift+R)" -ForegroundColor Yellow
Write-Host ""
Write-Host "Verification:" -ForegroundColor Yellow
Write-Host "  1. Login as ADMIN -> sidebar: System Mgmt > System Settings (NEW menu)" -ForegroundColor White
Write-Host "  2. Open System Settings page -> AI Management section (indigo header)" -ForegroundColor White
Write-Host "  3. Set Ollama URL/model, click [Connection Test]" -ForegroundColor White
Write-Host "  4. Click [Save]" -ForegroundColor White
Write-Host "  5. Go to IT Dev > Debug > Log Analysis" -ForegroundColor White
Write-Host "  6. Pick a file (must have Phase-III analyzed first)" -ForegroundColor White
Write-Host "  7. Click [AI Analyze] indigo button next to Phase-III" -ForegroundColor White
Write-Host "  8. Findings list shows -> click one" -ForegroundColor White
Write-Host "  9. Click [Ask AI] button -> Ollama responds" -ForegroundColor White
Write-Host "  10. Submit feedback (confirm/ignore/wrong)" -ForegroundColor White
Write-Host ""
Write-Host "Restore (backup files in $backupDir):" -ForegroundColor Yellow
Write-Host "  Get-ChildItem $backupDir | where Name -like '*pre_v3_25_0*'" -ForegroundColor DarkGray
