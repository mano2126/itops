#requires -Version 5.1
<#
.SYNOPSIS
  ITOps v3.26.0 apply - Killer features for developers.

.DESCRIPTION
  v3.26.0 (2026-05-14):
    Tab 1: MDD Sequence Diagram (auto-extracted from debug data)
    Tab 2: Flow Tree (transaction call hierarchy)
    Tab 3: Index Advisor (BadQuery patterns -> index recommendations)

  Patched:
    backend/main.py                  + mdd_router registration
    backend/models/__init__.py       + MddNamespaceColor import
    DB seed                          + 7 default namespace colors

  Execution:
    cd D:\project\itops\backend\scripts
    .\apply_v3_26_0.ps1
#>

$ErrorActionPreference = "Stop"

$SCRIPT_DIR = $PSScriptRoot
if (-not $SCRIPT_DIR) { $SCRIPT_DIR = (Get-Location).Path }

$BACKEND_DIR = Split-Path $SCRIPT_DIR -Parent
$ITOPS_ROOT = Split-Path $BACKEND_DIR -Parent

Write-Host ""
Write-Host "===============================================" -ForegroundColor Cyan
Write-Host " ITOps v3.26.0 - Killer features apply" -ForegroundColor Cyan
Write-Host "===============================================" -ForegroundColor Cyan
Write-Host ""
Write-Host "Script dir: $SCRIPT_DIR"
Write-Host "ITOps root: $ITOPS_ROOT"
Write-Host ""

# 1. Verify location
if (-not (Test-Path "$ITOPS_ROOT\backend\main.py")) {
    Write-Host "[FAIL] $ITOPS_ROOT\backend\main.py not found." -ForegroundColor Red
    exit 1
}

# 2. Verify new files (backend)
$expected = @(
    "backend\models\mdd_namespace_color.py",
    "backend\services\mdd_extractor.py",
    "backend\services\index_advisor.py",
    "backend\api\mdd_router.py",
    "frontend\src\utils\mddUtils.ts",
    "frontend\src\pages\dev\MddSequenceDiagram.tsx",
    "frontend\src\pages\dev\FlowTreePanel.tsx",
    "frontend\src\pages\dev\IndexAdvisorPanel.tsx"
)
$missing = @()
foreach ($f in $expected) {
    if (-not (Test-Path (Join-Path $ITOPS_ROOT $f))) {
        $missing += $f
    }
}
if ($missing.Count -gt 0) {
    Write-Host "[FAIL] Missing new files:" -ForegroundColor Red
    foreach ($m in $missing) { Write-Host "  - $m" -ForegroundColor Yellow }
    Write-Host "  Extract ZIP and copy backend/, frontend/ first." -ForegroundColor Yellow
    exit 1
}
Write-Host "[OK] 8 new files present" -ForegroundColor Green

# 3. Backup
$TS = Get-Date -Format "yyyyMMdd_HHmmss"
$BACKUP = "D:\project\itops_backup_v3.26.0_$TS"
Write-Host ""
Write-Host "[1/5] Backup: $BACKUP" -ForegroundColor Yellow
New-Item -ItemType Directory -Force -Path "$BACKUP\backend\models" | Out-Null
Copy-Item "$ITOPS_ROOT\backend\main.py" "$BACKUP\backend\main.py" -Force
Copy-Item "$ITOPS_ROOT\backend\models\__init__.py" "$BACKUP\backend\models\__init__.py" -Force
Write-Host "  [OK]" -ForegroundColor Green

# 4. Patch main.py - register mdd_router + ns_router
Write-Host ""
Write-Host "[2/5] Patch main.py - register mdd_router" -ForegroundColor Yellow
$mainPy = Join-Path $ITOPS_ROOT "backend\main.py"
$mainContent = Get-Content $mainPy -Raw -Encoding UTF8

if ($mainContent -notmatch "mdd_router") {
    $patched = $false
    # Add to API import
    if ($mainContent -match "(query_tuning_router,\s*#[^\n]*v3\.25\.8)") {
        $mainContent = $mainContent -replace `
            "(query_tuning_router,\s*#[^\n]*v3\.25\.8)", `
            "`$1`r`n    mdd_router,  # v3.26.0 - MDD/Flow/Index advisor"
        $patched = $true
    } elseif ($mainContent -match "(\s+query_tuning_router,)") {
        $mainContent = $mainContent -replace `
            "(\s+query_tuning_router,)", `
            "`$1`r`n    mdd_router,  # v3.26.0"
        $patched = $true
    }

    if ($patched) {
        # include_router
        if ($mainContent -match "(app\.include_router\(query_tuning_router\.router\)[^\n]*)") {
            $mainContent = $mainContent -replace `
                "(app\.include_router\(query_tuning_router\.router\)[^\n]*)", `
                "`$1`r`napp.include_router(mdd_router.router)  # v3.26.0`r`napp.include_router(mdd_router.ns_router)  # v3.26.0"
            Set-Content $mainPy $mainContent -Encoding UTF8 -NoNewline
            Write-Host "  [OK] mdd_router registered" -ForegroundColor Green
        } else {
            Write-Host "  [WARN] include_router pattern not found, manual add required:" -ForegroundColor Yellow
            Write-Host "    app.include_router(mdd_router.router)" -ForegroundColor White
            Write-Host "    app.include_router(mdd_router.ns_router)" -ForegroundColor White
        }
    } else {
        Write-Host "  [WARN] import pattern not found, manual add required:" -ForegroundColor Yellow
        Write-Host "    from api import mdd_router" -ForegroundColor White
    }
} else {
    Write-Host "  [SKIP] already registered" -ForegroundColor DarkGray
}

# 5. Patch models/__init__.py - import MddNamespaceColor
Write-Host ""
Write-Host "[3/5] Patch models/__init__.py - MddNamespaceColor import" -ForegroundColor Yellow
$initPy = Join-Path $ITOPS_ROOT "backend\models\__init__.py"
$initContent = Get-Content $initPy -Raw -Encoding UTF8

if ($initContent -notmatch "MddNamespaceColor") {
    if ($initContent -match "(from \.query_tuning import QueryTuning[^\n]*)") {
        $initContent = $initContent -replace `
            "(from \.query_tuning import QueryTuning[^\n]*)", `
            "`$1`r`nfrom .mdd_namespace_color import MddNamespaceColor  # v3.26.0"
        Set-Content $initPy $initContent -Encoding UTF8 -NoNewline
        Write-Host "  [OK] MddNamespaceColor imported" -ForegroundColor Green
    } else {
        $initContent += "`r`n# v3.26.0`r`nfrom .mdd_namespace_color import MddNamespaceColor`r`n"
        Set-Content $initPy $initContent -Encoding UTF8 -NoNewline
        Write-Host "  [OK] MddNamespaceColor imported (appended)" -ForegroundColor Green
    }
} else {
    Write-Host "  [SKIP] already imported" -ForegroundColor DarkGray
}

# 6. Seed DB - 7 default namespace colors
Write-Host ""
Write-Host "[4/5] DB seed - 7 default namespace colors" -ForegroundColor Yellow
$dbPath = "$ITOPS_ROOT\backend\data\lone_itops.db"
if (-not (Test-Path $dbPath)) {
    Write-Host "  [WARN] DB not found: $dbPath - first start will create it" -ForegroundColor Yellow
} else {
    $tmpPy = "$env:TEMP\mdd_seed.py"
    @'
import sqlite3, sys
db_path = sys.argv[1]
c = sqlite3.connect(db_path)
# Check if table exists (will be created by Base.metadata.create_all on first run)
cur = c.execute("SELECT name FROM sqlite_master WHERE type='table' AND name='mdd_namespace_colors'")
if not cur.fetchone():
    print("  [INFO] mdd_namespace_colors table not yet created - will be created on backend start")
    c.close()
    sys.exit(0)

seeds = [
    ("Pbi",    "호출단위 클래스",     1, "c-purple", "#7F77DD", "진입점/오케스트레이터"),
    ("Cibi",   "작업단위 클래스",     2, "c-teal",   "#1D9E75", "비즈니스 트랜잭션 단위"),
    ("Ebi",    "쿼리단위 클래스",     3, "c-blue",   "#378ADD", "내부 DB 접근"),
    ("Jebi",   "외부쿼리단위 클래스", 4, "c-coral",  "#D85A30", "외부 시스템 DB 접근"),
    ("Ei",     "정의필요",            5, "c-gray",   "#888780", "정의 미완료"),
    ("client", "외부 호출자",         0, "c-blue",   "#185FA5", "거래 진입 클라이언트"),
    ("code",   "코드/유틸",           6, "c-gray",   "#5F5E5A", "공통 코드/검증"),
]
added = 0
skipped = 0
for suf, label, tier, ramp, hex_, desc in seeds:
    cur = c.execute("SELECT id FROM mdd_namespace_colors WHERE suffix=?", (suf,))
    if cur.fetchone():
        skipped += 1
        continue
    c.execute(
        "INSERT INTO mdd_namespace_colors (suffix, label, tier, color_ramp, color_hex, description, is_active) VALUES (?,?,?,?,?,?,1)",
        (suf, label, tier, ramp, hex_, desc)
    )
    added += 1
c.commit()
print(f"  added: {added}, skipped (already): {skipped}")
c.close()
'@ | Out-File -FilePath $tmpPy -Encoding utf8
    python $tmpPy $dbPath
    Remove-Item $tmpPy -Force
    Write-Host "  [OK]" -ForegroundColor Green
}

# 7. Clean pycache
Write-Host ""
Write-Host "[5/5] Clean __pycache__" -ForegroundColor Yellow
$cleaned = 0
Get-ChildItem -Path "$ITOPS_ROOT\backend" -Recurse -Directory -Filter "__pycache__" -ErrorAction SilentlyContinue | ForEach-Object {
    Remove-Item $_.FullName -Recurse -Force -ErrorAction SilentlyContinue
    $cleaned++
}
Write-Host "  [OK] removed $cleaned" -ForegroundColor Green

Write-Host ""
Write-Host "===============================================" -ForegroundColor Green
Write-Host " v3.26.0 apply complete" -ForegroundColor Green
Write-Host "===============================================" -ForegroundColor Green
Write-Host ""
Write-Host "Next:" -ForegroundColor Cyan
Write-Host "  1. Restart ITOps backend" -ForegroundColor White
Write-Host "  2. Browser - Debug log -> select file -> [MDD] tab" -ForegroundColor White
Write-Host ""
Write-Host "Backup: $BACKUP" -ForegroundColor DarkGray
Write-Host ""
