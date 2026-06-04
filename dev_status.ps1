#requires -Version 5.1
<#
.SYNOPSIS
  ITOps 개발 + 운영 상태 한방 확인.

.DESCRIPTION
  - 개발: backend (8000) + frontend (5173) 동작 상태
  - 운영: ITOpsBackend Service + IIS W3SVC + HTTPS (443)
  - 본부장님 DataBridge run_supervisor.sh status 패턴 정합

.USAGE
  D:\project\itops\dev_status.ps1
#>

$ErrorActionPreference = "Continue"

Write-Host ""
Write-Host "================================================" -ForegroundColor Cyan
Write-Host " ITOps 상태 점검" -ForegroundColor Cyan
Write-Host "================================================" -ForegroundColor Cyan

function Get-PortStatus($port, $label) {
    $conn = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $conn) {
        Write-Host "  [STOP] $label ($port) - 동작 안 함" -ForegroundColor Gray
        return $false
    }
    $proc = Get-Process -Id $conn.OwningProcess -ErrorAction SilentlyContinue
    $procName = if ($proc) { $proc.ProcessName } else { "unknown" }
    Write-Host "  [RUN ] $label ($port) - PID $($conn.OwningProcess) ($procName)" -ForegroundColor Green
    return $true
}

function Get-ServiceStatus($name, $label) {
    $svc = Get-Service -Name $name -ErrorAction SilentlyContinue
    if (-not $svc) {
        Write-Host "  [SKIP] $label - Service 미등록" -ForegroundColor Gray
        return
    }
    $color = if ($svc.Status -eq "Running") { "Green" } else { "Gray" }
    $mark = if ($svc.Status -eq "Running") { "RUN " } else { "STOP" }
    Write-Host "  [$mark] $label ($name) - $($svc.Status), Startup: $($svc.StartType)" -ForegroundColor $color
}

# ============================================================
# 개발 모드
# ============================================================
Write-Host ""
Write-Host "── 개발 모드 ─────────────────────────────────" -ForegroundColor Cyan
$devBackend = Get-PortStatus 8000 "Backend (uvicorn)"
$devFrontend = Get-PortStatus 5173 "Frontend (vite)"

if ($devBackend -or $devFrontend) {
    Write-Host ""
    Write-Host "  개발 접속:" -ForegroundColor Cyan
    if ($devFrontend) { Write-Host "    http://localhost:5173" -ForegroundColor White }
    if ($devBackend)  { Write-Host "    http://localhost:8000/docs (Swagger)" -ForegroundColor White }
}

# ============================================================
# 운영 모드
# ============================================================
Write-Host ""
Write-Host "── 운영 모드 ─────────────────────────────────" -ForegroundColor Cyan
Get-ServiceStatus "ITOpsBackend" "ITOps Backend Service"
Get-ServiceStatus "W3SVC" "IIS"
$op443 = Get-PortStatus 443 "HTTPS"
$op80  = Get-PortStatus 80  "HTTP"

if ($op443) {
    $localIp = (Get-NetIPAddress -AddressFamily IPv4 -PrefixOrigin Dhcp,Manual -ErrorAction SilentlyContinue |
        Where-Object { $_.IPAddress -notmatch "^(127\.|169\.254\.)" } |
        Select-Object -First 1 -ExpandProperty IPAddress)
    Write-Host ""
    Write-Host "  운영 접속:" -ForegroundColor Cyan
    Write-Host "    https://localhost (이 PC만)" -ForegroundColor White
    if ($localIp) {
        Write-Host "    https://$localIp (직원용)" -ForegroundColor White
    }
}

# ============================================================
# 프로세스 메모리/CPU 요약
# ============================================================
Write-Host ""
Write-Host "── 프로세스 메모리 ────────────────────────────" -ForegroundColor Cyan

$procs = Get-Process | Where-Object {
    $_.ProcessName -in @("python", "node", "uvicorn", "esbuild", "w3wp")
}
if ($procs) {
    $procs | Sort-Object WorkingSet64 -Descending | Select-Object -First 10 |
        Format-Table -AutoSize @{
            N="Process"; E={$_.ProcessName}
        }, @{
            N="PID"; E={$_.Id}
        }, @{
            N="Memory(MB)"; E={[math]::Round($_.WorkingSet64/1MB, 1)}
        }, @{
            N="CPU(sec)"; E={[math]::Round($_.CPU, 1)}
        }
} else {
    Write-Host "  관련 프로세스 없음" -ForegroundColor Gray
}

# ============================================================
# 디스크 사용
# ============================================================
Write-Host ""
Write-Host "── 디스크 사용 (D:) ──────────────────────────" -ForegroundColor Cyan
$drive = Get-PSDrive D -ErrorAction SilentlyContinue
if ($drive) {
    $usedGB = [math]::Round($drive.Used / 1GB, 1)
    $freeGB = [math]::Round($drive.Free / 1GB, 1)
    $totalGB = $usedGB + $freeGB
    Write-Host "  사용: $usedGB GB / $totalGB GB (여유: $freeGB GB)" -ForegroundColor White
}

# ITOps DB 크기
$dbPath = "D:\project\itops\backend\data\itops.db"
if (Test-Path $dbPath) {
    $dbSize = [math]::Round((Get-Item $dbPath).Length / 1MB, 2)
    Write-Host "  itops.db: $dbSize MB" -ForegroundColor White
}

# 로그 크기
$logDir = "D:\project\itops\backend\logs"
if (Test-Path $logDir) {
    $logSize = (Get-ChildItem $logDir -Recurse -ErrorAction SilentlyContinue |
        Measure-Object -Property Length -Sum).Sum / 1MB
    Write-Host "  logs/: $([math]::Round($logSize, 2)) MB" -ForegroundColor White
}

Write-Host ""
Write-Host "================================================" -ForegroundColor Cyan
Write-Host " 명령:" -ForegroundColor Cyan
Write-Host "   시작:  .\dev_start.ps1" -ForegroundColor Yellow
Write-Host "   정지:  .\dev_stop.ps1" -ForegroundColor Yellow
Write-Host "   상태:  .\dev_status.ps1 (이 명령)" -ForegroundColor Yellow
Write-Host "================================================" -ForegroundColor Cyan
Write-Host ""
