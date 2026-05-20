#requires -Version 5.1
<#
.SYNOPSIS
  ITOps v3.26.0 hotfix_010 - Flow Tree root cause fix.

.DESCRIPTION
  v3.26.0_hotfix_010 (2026-05-14):
    Choi's report: "Flow Tree popup opens, shows only 'client' node, nothing else"

    Root cause (per Choi's #1 principle):
      Old extract_flow_tree built tree by tier:
        next_tier = current_tier + 1
        node.children = lifelines with that tier
      Problem: if a class suffix is NOT registered in mdd_namespace_colors table,
      it gets tier=99 (fallback). Tree builder skips tier 2 / 3 / ... and tree
      breaks. Result: only 'client' (tier 0) shows with empty children.

      Also: tier-based linking is wrong by design - it groups ALL same-tier
      lifelines as children of every higher-tier parent, losing actual call
      relationships.

    Fix (本質에 충실):
      - Build tree from messages from→to relationships directly (tier-agnostic)
      - Same parent-child pair accumulates call_count
      - Orphan lifelines (no incoming message) shown as separate roots with flag
      - Cycle protection (visited set)
      - Diagnostic _debug field in meta for future incident triage

  Files (1 modified):
    backend/services/mdd_extractor.py

  Verify after restart:
    - Open [흐름 트리] -> tree shows full hierarchy
    - Each node shows call_count + total_laptime_ms
    - Orphan nodes (not connected to any caller) flagged
    - GET /api/debug-logs/{id}/flow response.meta._debug shows diagnostics
#>

$ErrorActionPreference = "Stop"

$SCRIPT_DIR = $PSScriptRoot
if (-not $SCRIPT_DIR) { $SCRIPT_DIR = (Get-Location).Path }
$BACKEND_DIR = Split-Path $SCRIPT_DIR -Parent
$ITOPS_ROOT = Split-Path $BACKEND_DIR -Parent

Write-Host ""
Write-Host "===============================================" -ForegroundColor Cyan
Write-Host " v3.26.0 hotfix_010 - Flow Tree fix" -ForegroundColor Cyan
Write-Host "===============================================" -ForegroundColor Cyan

$mx = "$ITOPS_ROOT\backend\services\mdd_extractor.py"
if (-not (Test-Path $mx)) {
    Write-Host "[FAIL] mdd_extractor.py not found" -ForegroundColor Red
    exit 1
}

$content = Get-Content $mx -Raw -Encoding UTF8
if ($content -match "hotfix_010" -and $content -match "edge_map" -and `
    $content -match "is_orphan" -and $content -match "_debug") {
    Write-Host "[OK] mdd_extractor patched (messages-based tree + diagnostics)" -ForegroundColor Green
} else {
    Write-Host "[FAIL] mdd_extractor not patched - robocopy did not overwrite" -ForegroundColor Red
    Write-Host "  Try: robocopy ZIP\backend D:\project\itops\backend /E /IS" -ForegroundColor Yellow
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
Write-Host " hotfix_010 apply complete" -ForegroundColor Green
Write-Host "===============================================" -ForegroundColor Green
Write-Host ""
Write-Host "Restart backend (logic changed in extract_flow_tree)" -ForegroundColor Cyan
Write-Host "Browser Ctrl+Shift+R" -ForegroundColor Cyan
Write-Host ""
Write-Host "Verify:" -ForegroundColor Yellow
Write-Host "  - Open [흐름 트리] tab -> tree now shows full hierarchy" -ForegroundColor White
Write-Host "  - Expand client -> see Pbi/Cibi/Ebi/Jebi children" -ForegroundColor White
Write-Host "  - Each node: 호출 N회 + 응답시간 Nms" -ForegroundColor White
Write-Host ""
Write-Host "If still empty - check API response for diagnostics:" -ForegroundColor Yellow
Write-Host "  F12 -> Network -> /flow -> Response -> meta._debug" -ForegroundColor White
Write-Host "  - lifeline_count: should be > 1" -ForegroundColor White
Write-Host "  - message_count: should be > 0" -ForegroundColor White
Write-Host "  - unknown_tier_count: how many suffixes are NOT in mdd_namespace_colors" -ForegroundColor White
Write-Host ""
