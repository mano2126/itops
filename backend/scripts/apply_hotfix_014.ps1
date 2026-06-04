#requires -Version 5.1
<#
.SYNOPSIS
  ITOps v3.26.0 hotfix_014 - Login screen guidance for name/1 auth.

.DESCRIPTION
  v3.26.0_hotfix_014 (2026-05-14) Choi's request:
    All 434 users login with [name] / password "1" (dev phase).
    Login screen still showed old "admin / Admin@2026!" guidance.

  Fix (frontend only - 1 file):
    frontend/src/pages/Login.tsx
      - default userId "admin" -> "" (empty)
      - id field placeholder: "본인 이름 (예: 홍길동)"
      - pw field placeholder: "1"
      - guidance box inside login card: dev/test phase, name + pw 1
      - bottom note replaced (was admin/Admin@2026!)

  Frontend only - Vite HMR picks it up, or rebuild dist.
#>

$ErrorActionPreference = "Stop"

$SCRIPT_DIR = $PSScriptRoot
if (-not $SCRIPT_DIR) { $SCRIPT_DIR = (Get-Location).Path }
$BACKEND_DIR = Split-Path $SCRIPT_DIR -Parent
$ITOPS_ROOT = Split-Path $BACKEND_DIR -Parent

Write-Host ""
Write-Host "===============================================" -ForegroundColor Cyan
Write-Host " v3.26.0 hotfix_014 - Login Guidance (name/1)" -ForegroundColor Cyan
Write-Host "===============================================" -ForegroundColor Cyan

$login = "$ITOPS_ROOT\frontend\src\pages\Login.tsx"
if (-not (Test-Path $login)) {
    Write-Host "[FAIL] Login.tsx not found at $login" -ForegroundColor Red
    exit 1
}

$content = Get-Content $login -Raw -Encoding UTF8
if ($content -match "hotfix_014" -and $content -match "개발 · 테스트 단계") {
    Write-Host "[OK] Login.tsx patched (dev-phase guidance)" -ForegroundColor Green
} else {
    Write-Host "[FAIL] Login.tsx not patched - robocopy did not overwrite" -ForegroundColor Red
    Write-Host "  Try: robocopy ZIP\frontend D:\project\itops\frontend /E /IS" -ForegroundColor Yellow
    exit 1
}

Write-Host ""
Write-Host "===============================================" -ForegroundColor Green
Write-Host " hotfix_014 apply complete" -ForegroundColor Green
Write-Host "===============================================" -ForegroundColor Green
Write-Host ""
Write-Host "Apply changes:" -ForegroundColor Yellow
Write-Host "  [DEV]  Vite HMR auto-reloads. Just refresh browser." -ForegroundColor White
Write-Host "  [PROD] cd D:\project\itops\frontend ; npx vite build" -ForegroundColor White
Write-Host ""
Write-Host "Verify - open login screen:" -ForegroundColor Yellow
Write-Host "  - guidance box: name + password 1" -ForegroundColor White
Write-Host "  - id field empty (placeholder shows)" -ForegroundColor White
Write-Host "  - login test: [a user name] / 1" -ForegroundColor White
Write-Host ""
