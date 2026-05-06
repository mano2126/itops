# ============================================================
# SSK Dependencies Installer (PowerShell)
# Usage: at D:\project\itops folder
#   .\install_deps.ps1
# ============================================================
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8

Write-Host ""
Write-Host "============================================================" -ForegroundColor Cyan
Write-Host "  SSK 의존성 자동 설치" -ForegroundColor Cyan
Write-Host "============================================================" -ForegroundColor Cyan
Write-Host ""

# venv 확인
$venvActivate = "backend\venv\Scripts\Activate.ps1"
if (-not (Test-Path $venvActivate)) {
    Write-Host "[ERROR] venv 폴더 없음: backend\venv\" -ForegroundColor Red
    Write-Host ""
    Write-Host "venv를 먼저 만들어주세요:" -ForegroundColor Yellow
    Write-Host "  cd D:\project\itops\backend"
    Write-Host "  python -m venv venv"
    Write-Host "  .\venv\Scripts\Activate.ps1"
    Write-Host "  pip install -r requirements.txt"
    Read-Host "계속하려면 Enter"
    exit 1
}

Write-Host "[1] venv 활성화" -ForegroundColor Green
& $venvActivate
Write-Host "  OK: $env:VIRTUAL_ENV" -ForegroundColor Gray
Write-Host ""

Write-Host "[2] itops 백엔드 의존성 설치" -ForegroundColor Green
Write-Host "------------------------------------------------------------"
if (Test-Path "backend\requirements.txt") {
    pip install -r backend\requirements.txt
}
Write-Host ""

Write-Host "[3] SSK 백엔드 의존성 설치" -ForegroundColor Green
Write-Host "------------------------------------------------------------"
if (Test-Path "backend\ssk_backend\requirements.txt") {
    pip install -r backend\ssk_backend\requirements.txt
} else {
    Write-Host "  ssk_backend\requirements.txt 없음 - 직접 설치" -ForegroundColor Yellow
    pip install fastapi
    pip install "uvicorn[standard]"
    pip install aiohttp
    pip install pydantic
    pip install python-multipart
    pip install sqlalchemy
    pip install openpyxl
    pip install reportlab
    pip install urllib3
}
Write-Host ""

Write-Host "[4] 추가 자주 누락되는 모듈" -ForegroundColor Green
Write-Host "------------------------------------------------------------"
pip install urllib3 aiohttp requests
Write-Host ""

Write-Host "============================================================" -ForegroundColor Cyan
Write-Host "✅ 설치 완료" -ForegroundColor Green
Write-Host ""
Write-Host "다음 단계:" -ForegroundColor Yellow
Write-Host "  1) 기존 백엔드 종료:"
Write-Host "       Get-Process python | Stop-Process -Force"
Write-Host ""
Write-Host "  2) 백엔드 시작:"
Write-Host "       cd D:\project\itops\backend"
Write-Host "       .\venv\Scripts\Activate.ps1"
Write-Host "       uvicorn main:app --host 0.0.0.0 --port 8000"
Write-Host ""
Write-Host "  3) 콘솔에서 다음 메시지 확인:"
Write-Host "       [SSK] ✅✅✅ 77개 라우트 흡수 완료 ✅✅✅"
Write-Host "============================================================" -ForegroundColor Cyan
Write-Host ""
Read-Host "계속하려면 Enter"
