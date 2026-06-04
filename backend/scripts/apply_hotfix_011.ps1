#requires -Version 5.1
<#
.SYNOPSIS
  ITOps v3.26.0 hotfix_011 - Dual model (7B/14B) support.

.DESCRIPTION
  v3.26.0_hotfix_011 (2026-05-14) Choi's decision: dual model operation
    - Default qwen2.5-coder:7b (fast, employee daily use)
    - Advanced qwen2.5-coder:14b (precise, complex questions)

  Files (1 modified):
    backend/core/ollama_client.py
      - chat() gets model_override parameter (runtime 7B/14B switch)
      - from_settings() reads ollama.model_advanced
      - default model changed gemma2:9b -> qwen2.5-coder:7b
      - default timeout 30 -> 180 (14B CPU inference is slow)

  Also included:
    backend/scripts/ai_05_connect_v2.ps1
      - STEP 5 v2: register both models in system_settings

  Verify after restart:
    - GET /api/v1/ai/health shows both models
    - AI tune still works (uses default 7B)
#>

$ErrorActionPreference = "Stop"

$SCRIPT_DIR = $PSScriptRoot
if (-not $SCRIPT_DIR) { $SCRIPT_DIR = (Get-Location).Path }
$BACKEND_DIR = Split-Path $SCRIPT_DIR -Parent
$ITOPS_ROOT = Split-Path $BACKEND_DIR -Parent

Write-Host ""
Write-Host "===============================================" -ForegroundColor Cyan
Write-Host " v3.26.0 hotfix_011 - Dual Model (7B/14B)" -ForegroundColor Cyan
Write-Host "===============================================" -ForegroundColor Cyan

$oc = "$ITOPS_ROOT\backend\core\ollama_client.py"
if (-not (Test-Path $oc)) {
    Write-Host "[FAIL] ollama_client.py not found at $oc" -ForegroundColor Red
    exit 1
}

$content = Get-Content $oc -Raw -Encoding UTF8
if ($content -match "hotfix_011" -and $content -match "model_override" -and `
    $content -match "advanced_model" -and $content -match "model_advanced") {
    Write-Host "[OK] ollama_client.py patched (dual model support)" -ForegroundColor Green
} else {
    Write-Host "[FAIL] ollama_client.py not patched - robocopy did not overwrite" -ForegroundColor Red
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
Write-Host " hotfix_011 apply complete" -ForegroundColor Green
Write-Host "===============================================" -ForegroundColor Green
Write-Host ""
Write-Host "Next steps:" -ForegroundColor Yellow
Write-Host "  1. Run STEP 5 v2 to register both models:" -ForegroundColor White
Write-Host "     .\ai_05_connect_v2.ps1 -InstallPath '$ITOPS_ROOT'" -ForegroundColor Cyan
Write-Host "  2. Restart backend" -ForegroundColor White
Write-Host "     Restart-Service ITOpsBackend  (or dev_start.ps1)" -ForegroundColor Cyan
Write-Host ""
Write-Host "Model behavior:" -ForegroundColor Yellow
Write-Host "  Default: qwen2.5-coder:7b  (fast ~20-40s)" -ForegroundColor White
Write-Host "  chat(model_override='qwen2.5-coder:14b') for precise mode" -ForegroundColor White
Write-Host ""
