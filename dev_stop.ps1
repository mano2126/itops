#requires -Version 5.1
<#
.SYNOPSIS
  ITOps 개발 모드 정지.

.DESCRIPTION
  - 8000 포트 점유 프로세스 (uvicorn) 종료
  - 5173 포트 점유 프로세스 (vite) 종료
  - 두 개발 창 자동 닫기
  - 본부장님 DataBridge run_supervisor.sh stop 패턴 정합

.USAGE
  D:\project\itops\dev_stop.ps1
#>

$ErrorActionPreference = "Continue"

Write-Host ""
Write-Host "================================================" -ForegroundColor Cyan
Write-Host " ITOps 개발 모드 정지" -ForegroundColor Cyan
Write-Host "================================================" -ForegroundColor Cyan
Write-Host ""

function Stop-PortProcess($port, $label) {
    $conns = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue
    if (-not $conns) {
        Write-Host "[OK] $label ($port) 이미 정지됨" -ForegroundColor Green
        return
    }
    foreach ($conn in $conns) {
        $pid = $conn.OwningProcess
        $proc = Get-Process -Id $pid -ErrorAction SilentlyContinue
        if ($proc) {
            Write-Host "[STOP] $label ($port) - PID $pid ($($proc.ProcessName))" -ForegroundColor Yellow
            try {
                Stop-Process -Id $pid -Force -ErrorAction Stop
                Write-Host "[OK] $label 정지" -ForegroundColor Green
            } catch {
                Write-Host "[FAIL] PID $pid 정지 실패: $_" -ForegroundColor Red
            }
        }
    }
}

# Backend (8000) 정지
Stop-PortProcess 8000 "Backend (uvicorn)"

# Frontend (5173) 정지
Stop-PortProcess 5173 "Frontend (vite)"

# 개발 PowerShell 창 자동 닫기 (제목으로 식별)
Write-Host ""
Write-Host "[INFO] 개발 PowerShell 창 정리..." -ForegroundColor Cyan
$titles = @("ITOps Backend (Dev)", "ITOps Frontend (Dev)")
foreach ($title in $titles) {
    $procs = Get-Process | Where-Object {
        $_.MainWindowTitle -eq $title
    }
    foreach ($p in $procs) {
        try {
            Stop-Process -Id $p.Id -Force -ErrorAction Stop
            Write-Host "[OK] 창 닫기: $title (PID $($p.Id))" -ForegroundColor Green
        } catch {
            Write-Host "[WARN] 창 닫기 실패: $title" -ForegroundColor Yellow
        }
    }
}

# Vite 가 가끔 esbuild 자식 프로세스 남김 - 정리
Get-Process | Where-Object {
    $_.ProcessName -eq "esbuild" -or
    $_.ProcessName -eq "node" -and $_.CommandLine -like "*vite*"
} | ForEach-Object {
    Write-Host "[STOP] 잔여 프로세스: $($_.ProcessName) (PID $($_.Id))" -ForegroundColor Yellow
    Stop-Process -Id $_.Id -Force -ErrorAction SilentlyContinue
}

Write-Host ""
Write-Host "================================================" -ForegroundColor Green
Write-Host " 개발 모드 정지 완료" -ForegroundColor Green
Write-Host "================================================" -ForegroundColor Green
Write-Host ""
Write-Host " 상태 확인: .\dev_status.ps1" -ForegroundColor Yellow
Write-Host " 다시 시작: .\dev_start.ps1" -ForegroundColor Yellow
Write-Host ""
