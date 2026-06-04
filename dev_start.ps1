#requires -Version 5.1
<#
.SYNOPSIS
  ITOps 개발 모드 시작.

.DESCRIPTION
  - 운영 Service 자동 정지 (포트 충돌 방지)
  - Backend (uvicorn --reload) 새 PowerShell 창
  - Frontend (vite dev HMR) 새 PowerShell 창
  - 본부장님 DataBridge run_supervisor.sh start 패턴 정합

.USAGE
  D:\project\itops\dev_start.ps1
#>

$ErrorActionPreference = "Continue"  # 일부 실패해도 계속

$ITOPS_ROOT = "D:\project\itops"
$BACKEND_DIR = "$ITOPS_ROOT\backend"
$FRONTEND_DIR = "$ITOPS_ROOT\frontend"

Write-Host ""
Write-Host "================================================" -ForegroundColor Cyan
Write-Host " ITOps 개발 모드 시작" -ForegroundColor Cyan
Write-Host "================================================" -ForegroundColor Cyan
Write-Host ""

# ============================================================
# 1. 운영 Service 정지 (있으면) - 포트 충돌 방지
# ============================================================
$svc = Get-Service -Name "ITOpsBackend" -ErrorAction SilentlyContinue
if ($svc -and $svc.Status -eq "Running") {
    Write-Host "[INFO] 운영 ITOpsBackend Service 정지 중..." -ForegroundColor Yellow
    try {
        Stop-Service -Name "ITOpsBackend" -Force -ErrorAction Stop
        Write-Host "[OK] 운영 Service 정지" -ForegroundColor Green
    } catch {
        Write-Host "[WARN] Service 정지 실패 (관리자 권한 필요할 수 있음): $_" -ForegroundColor Yellow
    }
} else {
    Write-Host "[OK] 운영 Service 동작 안 함 (정상)" -ForegroundColor Green
}

# IIS 는 정지하지 않음 (8000/5173 포트와 무관, 운영 HTTPS 는 그대로 둠)

# ============================================================
# 2. 사전 검증
# ============================================================
$venvPython = "$BACKEND_DIR\venv\Scripts\python.exe"
if (-not (Test-Path $venvPython)) {
    Write-Host "[FAIL] venv Python 없음: $venvPython" -ForegroundColor Red
    Write-Host "  STEP 3 (setup_03_build.ps1) 실행 필요" -ForegroundColor Yellow
    exit 1
}
if (-not (Test-Path "$FRONTEND_DIR\node_modules")) {
    Write-Host "[FAIL] frontend node_modules 없음" -ForegroundColor Red
    Write-Host "  cd $FRONTEND_DIR; npm install" -ForegroundColor Yellow
    exit 1
}
Write-Host "[OK] backend venv + frontend node_modules 확인" -ForegroundColor Green

# ============================================================
# 3. 포트 충돌 검증
# ============================================================
function Test-Port($port) {
    $conn = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue
    return $null -ne $conn
}

if (Test-Port 8000) {
    Write-Host "[WARN] 8000 포트 이미 사용 중 - 다른 프로세스 확인 필요" -ForegroundColor Yellow
    Get-NetTCPConnection -LocalPort 8000 -State Listen | ForEach-Object {
        $proc = Get-Process -Id $_.OwningProcess -ErrorAction SilentlyContinue
        Write-Host "  PID $($_.OwningProcess) : $($proc.ProcessName)" -ForegroundColor Yellow
    }
    Write-Host "  계속 진행하시려면 Enter, 중단은 Ctrl+C" -ForegroundColor Yellow
    Read-Host
}
if (Test-Port 5173) {
    Write-Host "[WARN] 5173 포트 이미 사용 중" -ForegroundColor Yellow
    Read-Host "  계속 진행하시려면 Enter"
}

# ============================================================
# 4. Backend 새 창 (uvicorn --reload)
# ============================================================
Write-Host ""
Write-Host "[START] Backend 새 창 (uvicorn --reload) ..." -ForegroundColor Cyan
$backendCmd = @"
`$Host.UI.RawUI.WindowTitle = 'ITOps Backend (Dev)'
Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass -Force
cd '$BACKEND_DIR'
Write-Host ''
Write-Host '================================================' -ForegroundColor Green
Write-Host ' ITOps Backend (Dev Mode)' -ForegroundColor Green
Write-Host '================================================' -ForegroundColor Green
Write-Host ' Backend: http://localhost:8000' -ForegroundColor Cyan
Write-Host ' Swagger: http://localhost:8000/docs' -ForegroundColor Cyan
Write-Host ' Ctrl+C : 백엔드 정지' -ForegroundColor Yellow
Write-Host '================================================' -ForegroundColor Green
Write-Host ''
& '$venvPython' -m uvicorn main:app --host 0.0.0.0 --port 8000 --reload
Write-Host ''
Write-Host '[INFO] Backend 정지됨' -ForegroundColor Yellow
Read-Host '창을 닫으려면 Enter'
"@

Start-Process powershell.exe -ArgumentList "-NoExit", "-Command", $backendCmd
Start-Sleep 3
Write-Host "[OK] Backend 창 시작" -ForegroundColor Green

# ============================================================
# 5. Frontend 새 창 (vite dev)
# ============================================================
Write-Host ""
Write-Host "[START] Frontend 새 창 (vite dev HMR) ..." -ForegroundColor Cyan
$frontendCmd = @"
`$Host.UI.RawUI.WindowTitle = 'ITOps Frontend (Dev)'
Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass -Force
cd '$FRONTEND_DIR'
Write-Host ''
Write-Host '================================================' -ForegroundColor Green
Write-Host ' ITOps Frontend (Dev Mode - Vite HMR)' -ForegroundColor Green
Write-Host '================================================' -ForegroundColor Green
Write-Host ' Frontend: http://localhost:5173' -ForegroundColor Cyan
Write-Host ' Ctrl+C  : 프론트 정지' -ForegroundColor Yellow
Write-Host '================================================' -ForegroundColor Green
Write-Host ''
npm run dev
Write-Host ''
Write-Host '[INFO] Frontend 정지됨' -ForegroundColor Yellow
Read-Host '창을 닫으려면 Enter'
"@

Start-Process powershell.exe -ArgumentList "-NoExit", "-Command", $frontendCmd
Start-Sleep 2
Write-Host "[OK] Frontend 창 시작" -ForegroundColor Green

# ============================================================
# 6. 안내
# ============================================================
Write-Host ""
Write-Host "================================================" -ForegroundColor Green
Write-Host " 개발 모드 시작 완료" -ForegroundColor Green
Write-Host "================================================" -ForegroundColor Green
Write-Host ""
Write-Host " 접속 URL:" -ForegroundColor Cyan
Write-Host "   Frontend: http://localhost:5173" -ForegroundColor White
Write-Host "   Backend:  http://localhost:8000" -ForegroundColor White
Write-Host "   Swagger:  http://localhost:8000/docs" -ForegroundColor White
Write-Host ""
Write-Host " 코드 수정 시 자동 반영:" -ForegroundColor Cyan
Write-Host "   .py  수정 -> uvicorn 자동 재시작" -ForegroundColor White
Write-Host "   .tsx 수정 -> vite HMR 자동 새로고침" -ForegroundColor White
Write-Host ""
Write-Host " 정지: .\dev_stop.ps1" -ForegroundColor Yellow
Write-Host " 상태: .\dev_status.ps1" -ForegroundColor Yellow
Write-Host ""

# 브라우저 자동 오픈 (5초 대기 - vite 가 완전히 뜰 때까지)
Write-Host "[INFO] 5초 후 브라우저 자동 오픈..." -ForegroundColor DarkGray
Start-Sleep 5
Start-Process "http://localhost:5173"
