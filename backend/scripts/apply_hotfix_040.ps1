#requires -Version 5.1
<#
.SYNOPSIS
  ITOps v3.26.3 hotfix_040 - 전산실 실장도 (Data Center Rack Map).

.DESCRIPTION
  IT시스템기획 > 자산관리 > 전산실 실장도.
  엑셀 실장도를 벗어나 rack / rack_device 테이블로 관리하고,
  Cisco DCNM 스타일 2D 페이스플레이트로 시각화한다.

  Files:
    backend/models/rack.py            (NEW) Rack / RackDevice 모델
    backend/models/__init__.py        (MOD) export 추가
    backend/api/rack_router.py        (NEW) 실장도 CRUD API
    backend/scripts/seed_rackmap.py   (NEW) 엑셀 372개 시드 적재
    frontend/src/pages/ops/RackMapView.tsx  (NEW) 실장도 화면
    frontend/src/layouts/MainLayout.tsx     (MOD) 메뉴 추가

  MANUAL STEPS (2 - 직접 해주셔야 합니다):
    [A] main.py 에 라우터 등록 (2줄):
        from api import (...) 블록에:  rack_router,
        app.include_router 구역에:     app.include_router(rack_router.router)

    [B] App.tsx 에 라우트 등록 (1줄, /ops/assets 라우트 옆):
        import RackMapView from "./pages/ops/RackMapView";
        <Route path="/ops/assets/rackmap" element={<RackMapView/>} />

  THEN:
    1) backend 재시작 (테이블 자동 생성)
    2) 시드 적재:
       cd D:\project\itops\backend
       .\venv\Scripts\python.exe scripts\seed_rackmap.py
    3) Ctrl+F5 → 자산관리 > 전산실 실장도
#>

$ErrorActionPreference = "Stop"
$SCRIPT_DIR = $PSScriptRoot
if (-not $SCRIPT_DIR) { $SCRIPT_DIR = (Get-Location).Path }
$ITOPS_ROOT = Split-Path (Split-Path $SCRIPT_DIR -Parent) -Parent

Write-Host ""
Write-Host "===============================================" -ForegroundColor Cyan
Write-Host " v3.26.3 hotfix_040 - 전산실 실장도" -ForegroundColor Cyan
Write-Host "===============================================" -ForegroundColor Cyan

$checks = @(
  @{ p = "$ITOPS_ROOT\backend\models\rack.py";              k = "class Rack" },
  @{ p = "$ITOPS_ROOT\backend\models\__init__.py";          k = "RackDevice" },
  @{ p = "$ITOPS_ROOT\backend\api\rack_router.py";          k = "rackmap" },
  @{ p = "$ITOPS_ROOT\backend\scripts\seed_rackmap.py";     k = "seed" },
  @{ p = "$ITOPS_ROOT\frontend\src\pages\ops\RackMapView.tsx"; k = "hotfix_040" },
  @{ p = "$ITOPS_ROOT\frontend\src\layouts\MainLayout.tsx";    k = "rackmap" }
)
$ok = $true
foreach ($c in $checks) {
  if (-not (Test-Path $c.p)) { Write-Host "[FAIL] 없음: $($c.p)" -ForegroundColor Red; $ok = $false; continue }
  $txt = Get-Content $c.p -Raw -Encoding UTF8
  if ($txt -match $c.k) { Write-Host "[OK] $(Split-Path $c.p -Leaf)" -ForegroundColor Green }
  else { Write-Host "[FAIL] 패치 안됨: $(Split-Path $c.p -Leaf)" -ForegroundColor Red; $ok = $false }
}

if (-not $ok) {
  Write-Host "`n robocopy 가 일부 파일을 덮지 못했습니다. /E /IS /IT /IM 으로 재시도하세요." -ForegroundColor Yellow
  exit 1
}

Write-Host "`n[INFO] backend __pycache__ 정리..." -ForegroundColor Gray
Get-ChildItem -Path "$ITOPS_ROOT\backend" -Filter "__pycache__" -Recurse -Directory -ErrorAction SilentlyContinue |
  ForEach-Object { Remove-Item $_.FullName -Recurse -Force -ErrorAction SilentlyContinue }

Write-Host "`n===============================================" -ForegroundColor Green
Write-Host " 파일 배치 완료" -ForegroundColor Green
Write-Host "===============================================" -ForegroundColor Green
Write-Host ""
Write-Host "★ 직접 해주셔야 할 2가지:" -ForegroundColor Yellow
Write-Host ""
Write-Host " [A] main.py 라우터 등록 (2줄):" -ForegroundColor White
Write-Host "     from api import ( ... rack_router, )" -ForegroundColor Gray
Write-Host "     app.include_router(rack_router.router)" -ForegroundColor Gray
Write-Host ""
Write-Host " [B] App.tsx 라우트 등록:" -ForegroundColor White
Write-Host '     import RackMapView from "./pages/ops/RackMapView";' -ForegroundColor Gray
Write-Host '     <Route path="/ops/assets/rackmap" element={<RackMapView/>} />' -ForegroundColor Gray
Write-Host ""
Write-Host " 그 다음:" -ForegroundColor Yellow
Write-Host "   cd D:\project\itops\backend" -ForegroundColor White
Write-Host "   .\venv\Scripts\python.exe -m uvicorn main:app --host 0.0.0.0 --port 8000" -ForegroundColor White
Write-Host "   (다른 창에서) .\venv\Scripts\python.exe scripts\seed_rackmap.py" -ForegroundColor White
Write-Host "   → Ctrl+F5 → 자산관리 > 전산실 실장도" -ForegroundColor White
Write-Host ""
