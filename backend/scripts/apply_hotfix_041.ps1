#requires -Version 5.1
<#
.SYNOPSIS
  ITOps v3.26.4 hotfix_041 - 실장도: 온/오프라인 + 삭제 + 등록 + 3D 평면도.

.DESCRIPTION
  v3.26.4_hotfix_041 (2026-05-14) 본부장님 요청:
   1) 장비 상세에 온/오프라인 토글 + 삭제 버튼
   2) 장비 신규 등록 (장착 콘솔 입력폼)
   3) 전체화면 3D 평면도 (31 Rack, three.js)

  Files:
    backend/models/rack.py          (MOD) status 컬럼 추가
    backend/api/rack_router.py      (MOD) status 처리 + PATCH 토글
    backend/scripts/migrate_rack_status.py (NEW) status 컬럼 마이그레이션
    frontend/src/pages/ops/RackMapView.tsx (MOD) 토글/삭제/등록/3D

  오프라인 = LED 꺼짐 + 회색. 3D = 전체 31 Rack.
  three.js 는 CDN 동적 로드 (사내망 차단 시 npm install three 필요).

  적용:
    1) robocopy backend / frontend
    2) backend 재시작 (모델 반영)
    3) status 컬럼 마이그레이션:
       .\venv\Scripts\python.exe scripts\migrate_rack_status.py
    4) Ctrl+F5
#>

$ErrorActionPreference = "Stop"
$SCRIPT_DIR = $PSScriptRoot
if (-not $SCRIPT_DIR) { $SCRIPT_DIR = (Get-Location).Path }
$ITOPS_ROOT = Split-Path (Split-Path $SCRIPT_DIR -Parent) -Parent

Write-Host ""
Write-Host "===============================================" -ForegroundColor Cyan
Write-Host " v3.26.4 hotfix_041 - 실장도 토글/등록/3D" -ForegroundColor Cyan
Write-Host "===============================================" -ForegroundColor Cyan

$checks = @(
  @{ p = "$ITOPS_ROOT\backend\models\rack.py";            k = "hotfix_041" },
  @{ p = "$ITOPS_ROOT\backend\api\rack_router.py";        k = "set_status" },
  @{ p = "$ITOPS_ROOT\backend\scripts\migrate_rack_status.py"; k = "ALTER TABLE" },
  @{ p = "$ITOPS_ROOT\frontend\src\pages\ops\RackMapView.tsx"; k = "Rack3DFloor" }
)
$ok = $true
foreach ($c in $checks) {
  if (-not (Test-Path $c.p)) { Write-Host "[FAIL] 없음: $(Split-Path $c.p -Leaf)" -ForegroundColor Red; $ok = $false; continue }
  if ((Get-Content $c.p -Raw -Encoding UTF8) -match $c.k) {
    Write-Host "[OK] $(Split-Path $c.p -Leaf)" -ForegroundColor Green
  } else { Write-Host "[FAIL] 패치 안됨: $(Split-Path $c.p -Leaf)" -ForegroundColor Red; $ok = $false }
}
if (-not $ok) { Write-Host "`n /E /IS /IT /IM 으로 robocopy 재시도하세요." -ForegroundColor Yellow; exit 1 }

Write-Host "`n[INFO] __pycache__ 정리..." -ForegroundColor Gray
Get-ChildItem -Path "$ITOPS_ROOT\backend" -Filter "__pycache__" -Recurse -Directory -ErrorAction SilentlyContinue |
  ForEach-Object { Remove-Item $_.FullName -Recurse -Force -ErrorAction SilentlyContinue }

Write-Host "`n===============================================" -ForegroundColor Green
Write-Host " 파일 배치 완료" -ForegroundColor Green
Write-Host "===============================================" -ForegroundColor Green
Write-Host ""
Write-Host " 다음:" -ForegroundColor Yellow
Write-Host "   1) backend 재시작:" -ForegroundColor White
Write-Host "      cd D:\project\itops\backend" -ForegroundColor Gray
Write-Host "      .\venv\Scripts\python.exe -m uvicorn main:app --host 0.0.0.0 --port 8000" -ForegroundColor Gray
Write-Host "   2) status 컬럼 마이그레이션 (다른 창):" -ForegroundColor White
Write-Host "      cd D:\project\itops\backend" -ForegroundColor Gray
Write-Host "      .\venv\Scripts\python.exe scripts\migrate_rack_status.py" -ForegroundColor Gray
Write-Host "   3) Ctrl+F5 -> 전산실 실장도" -ForegroundColor White
Write-Host ""
Write-Host " 검증:" -ForegroundColor Yellow
Write-Host "   - 장비 클릭 -> 우측 온/오프라인 토글 + 제거 버튼" -ForegroundColor White
Write-Host "   - 오프라인 -> LED 꺼지고 회색" -ForegroundColor White
Write-Host "   - 장착 콘솔 -> [+신규 장비 등록]" -ForegroundColor White
Write-Host "   - 우상단 [전체화면 3D] -> 31 Rack 입체 (드래그 회전/휠 줌)" -ForegroundColor White
Write-Host ""
