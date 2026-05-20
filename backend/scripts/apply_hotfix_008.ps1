#requires -Version 5.1
<#
.SYNOPSIS
  ITOps v3.26.0 hotfix_008 - Eclipse adoption + ITOps differentiation.

.DESCRIPTION
  v3.26.0_hotfix_008 (2026-05-14):
    Eclipse MDD plugin best practices adopted + ITOps-only differentiation:

    Tier-1 (Eclipse adoption):
      1. SQL WHERE predicates auto-extracted to message labels
         Example: "[고객번호] == :cusNo AND [구분코드] == '01'"
      2. Combined Fragment auto-detection
         - alt: Same column with multiple WHERE values (OR groups)
         - loop: Same message 3+ times consecutively
         - critical: BadQuery severity=critical zones

    Tier-2 (ITOps differentiation - assets Eclipse cannot have):
      3. Arrow thickness + color = laptime_ms (log scale)
         < 50ms: 1.0px black, < 100ms: 1.5px black, < 500ms: 2.5px amber,
         >= 500ms: 4.0px red
      4. BadQuery markers from QueryTuning table
         ⚠️ badge above arrows, hover for issues (한글 매핑)
         Right panel: BadQuery summary card with severity counts

  Files (1 new + 2 modified):
    backend/services/sql_label_extractor.py        (NEW)
    backend/services/mdd_extractor.py              (modified)
    frontend/src/pages/dev/MddSequenceDiagramPopup.tsx  (modified)

  No new DB columns - all from existing assets:
    DebugLogQuery.sql_text (SQL labels)
    DebugLogQuery.laptime_ms (thickness/color)
    QueryTuning.severity + issues_detected (BadQuery markers)
    data_model_meta (table 한글 - already in hotfix_005)
    debug_dictionary (column 한글 - already in hotfix_005)
#>

$ErrorActionPreference = "Stop"

$SCRIPT_DIR = $PSScriptRoot
if (-not $SCRIPT_DIR) { $SCRIPT_DIR = (Get-Location).Path }
$BACKEND_DIR = Split-Path $SCRIPT_DIR -Parent
$ITOPS_ROOT = Split-Path $BACKEND_DIR -Parent

Write-Host ""
Write-Host "===============================================" -ForegroundColor Cyan
Write-Host " v3.26.0 hotfix_008 - Eclipse + ITOps" -ForegroundColor Cyan
Write-Host "===============================================" -ForegroundColor Cyan

$expected = @(
    "backend\services\sql_label_extractor.py",
    "backend\services\mdd_extractor.py",
    "frontend\src\pages\dev\MddSequenceDiagramPopup.tsx"
)
$missing = @()
foreach ($f in $expected) {
    if (-not (Test-Path (Join-Path $ITOPS_ROOT $f))) {
        $missing += $f
    }
}
if ($missing.Count -gt 0) {
    Write-Host "[FAIL] missing files:" -ForegroundColor Red
    foreach ($m in $missing) { Write-Host "  - $m" -ForegroundColor Yellow }
    exit 1
}
Write-Host "[OK] 3 files present" -ForegroundColor Green

# Verify sql_label_extractor uses correct patterns
$sl = Get-Content "$ITOPS_ROOT\backend\services\sql_label_extractor.py" -Raw -Encoding UTF8
if ($sl -match "extract_where_predicates" -and $sl -match "detect_combined_fragments" -and $sl -match "laptime_stroke_width") {
    Write-Host "[OK] sql_label_extractor has all 3 functions" -ForegroundColor Green
} else {
    Write-Host "[FAIL] sql_label_extractor missing functions" -ForegroundColor Red
    exit 1
}

# Verify mdd_extractor reuses QueryTuning + sql_label
$mx = Get-Content "$ITOPS_ROOT\backend\services\mdd_extractor.py" -Raw -Encoding UTF8
if ($mx -match "from models.query_tuning import QueryTuning" -and `
    $mx -match "from services.sql_label_extractor import" -and `
    $mx -match "detect_combined_fragments" -and `
    $mx -match "query_tuning_map") {
    Write-Host "[OK] mdd_extractor reuses QueryTuning + sql_label_extractor" -ForegroundColor Green
} else {
    Write-Host "[FAIL] mdd_extractor not patched" -ForegroundColor Red
    exit 1
}

# Verify popup has new features
$pop = Get-Content "$ITOPS_ROOT\frontend\src\pages\dev\MddSequenceDiagramPopup.tsx" -Raw -Encoding UTF8
if ($pop -match "hotfix_008" -and $pop -match "sql_label" -and `
    $pop -match "bad_query" -and $pop -match "BadQuery 자동 감지") {
    Write-Host "[OK] popup has hotfix_008 enhancements" -ForegroundColor Green
} else {
    Write-Host "[FAIL] popup not patched" -ForegroundColor Red
    exit 1
}

# Clean pycache
$cleaned = 0
Get-ChildItem -Path "$ITOPS_ROOT\backend" -Recurse -Directory -Filter "__pycache__" -ErrorAction SilentlyContinue | ForEach-Object {
    Remove-Item $_.FullName -Recurse -Force -ErrorAction SilentlyContinue
    $cleaned++
}
Write-Host "[OK] cleaned $cleaned __pycache__" -ForegroundColor Green

Write-Host ""
Write-Host "===============================================" -ForegroundColor Green
Write-Host " hotfix_008 apply complete" -ForegroundColor Green
Write-Host "===============================================" -ForegroundColor Green
Write-Host ""
Write-Host "Restart backend (mdd_extractor logic changed)" -ForegroundColor Cyan
Write-Host "Browser Ctrl+Shift+R" -ForegroundColor Cyan
Write-Host ""
Write-Host "Verify in browser:" -ForegroundColor Yellow
Write-Host "  Tier-1 (Eclipse adoption):" -ForegroundColor White
Write-Host "    - Open [MDD 분석도] -> messages now show SQL WHERE labels" -ForegroundColor White
Write-Host "      Format: '[한글컬럼] == value AND [한글컬럼] == value'" -ForegroundColor White
Write-Host "    - Hover ⓘ label -> raw SQL predicate tooltip" -ForegroundColor White
Write-Host "    - alt/loop/critical boxes auto-detected from SQL patterns" -ForegroundColor White
Write-Host "      Each fragment shows conditions in numbered list" -ForegroundColor White
Write-Host ""
Write-Host "  Tier-2 (ITOps differentiation):" -ForegroundColor White
Write-Host "    - Arrow thickness varies (thin <50ms, thick >500ms)" -ForegroundColor White
Write-Host "    - Arrow color = laptime_ms severity (black/amber/red)" -ForegroundColor White
Write-Host "    - ⚠️ markers above slow/bad queries" -ForegroundColor White
Write-Host "    - Right panel: BadQuery summary card" -ForegroundColor White
Write-Host "    - Right panel: Auto-detected fragments card" -ForegroundColor White
Write-Host ""
