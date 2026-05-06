@echo off
REM ============================================================
REM itops SSK 통합 상태 진단 (본부장님 PC용)
REM ============================================================
REM 사용법: D:\project\itops 폴더에서 진단을 실행
REM   D:\project\itops> diagnose.bat
REM ============================================================
setlocal enabledelayedexpansion
chcp 65001 > nul

echo.
echo ╔════════════════════════════════════════════════════╗
echo ║  itops + SSK 통합 상태 진단                        ║
echo ╚════════════════════════════════════════════════════╝
echo.

set OK_COUNT=0
set FAIL_COUNT=0

echo [1] 백엔드 폴더 구조
echo ───────────────────────────────────────────
if exist "backend\main.py" (
    echo   ✅ backend\main.py
    set /a OK_COUNT+=1
) else (
    echo   ❌ backend\main.py - itops 백엔드가 없습니다
    set /a FAIL_COUNT+=1
)

if exist "backend\ssk_backend\main.py" (
    echo   ✅ backend\ssk_backend\main.py    [SSK 백엔드 통합 완료]
    set /a OK_COUNT+=1
) else (
    echo   ❌ backend\ssk_backend\main.py - SSK 백엔드가 통합 안 됐습니다
    echo      → v0.22 또는 v0.30 통합본 패키지를 받아 다시 적용 필요
    set /a FAIL_COUNT+=1
)

if exist "backend\ssk_backend\__init__.py" (
    echo   ✅ backend\ssk_backend\__init__.py [패키지화 OK]
    set /a OK_COUNT+=1
) else (
    echo   ❌ backend\ssk_backend\__init__.py 없음
    set /a FAIL_COUNT+=1
)

if exist "ssk_root\config.json" (
    echo   ✅ ssk_root\config.json           [SSK config OK]
    set /a OK_COUNT+=1
) else (
    echo   ❌ ssk_root\config.json - SSK config 없습니다
    set /a FAIL_COUNT+=1
)

echo.
echo [2] 프론트엔드 페이지
echo ───────────────────────────────────────────
for %%f in (
    "frontend\src\App.tsx"
    "frontend\src\layouts\MainLayout.tsx"
    "frontend\src\pages\security\SecurityGate.tsx"
    "frontend\src\pages\security\SecurityDashboard.tsx"
    "frontend\src\pages\security\SecurityScan.tsx"
    "frontend\src\pages\security\SecurityFindings.tsx"
    "frontend\src\pages\security\SecurityAlerts.tsx"
    "frontend\src\pages\security\SecurityHistory.tsx"
    "frontend\src\pages\security\SecurityComing.tsx"
    "frontend\src\pages\security\scan-guide.ts"
) do (
    if exist %%f (
        echo   ✅ %%f
        set /a OK_COUNT+=1
    ) else (
        echo   ❌ %%f
        set /a FAIL_COUNT+=1
    )
)

echo.
echo [3] 백엔드 살아있나 확인 (8000번)
echo ───────────────────────────────────────────
echo   /api/health 호출 시도...
curl -s -o nul -w "  HTTP: %%{http_code}" http://localhost:8000/api/health 2>nul
echo.

curl -s http://localhost:8000/api/health > %TEMP%\api_health.txt 2>nul
if exist %TEMP%\api_health.txt (
    findstr /C:"status" %TEMP%\api_health.txt > nul
    if !errorlevel! equ 0 (
        echo   ✅ /api/health 응답 정상 - SSK 라우트 흡수 OK
        set /a OK_COUNT+=1
        type %TEMP%\api_health.txt
        echo.
    ) else (
        echo   ⚠ 응답 형식 이상 - 백엔드는 떠있으나 SSK 통합 불완전?
    )
)

echo.
echo [4] 종합
echo ───────────────────────────────────────────
echo   정상: !OK_COUNT! / 실패: !FAIL_COUNT!
echo.
if !FAIL_COUNT! gtr 0 (
    echo   ⚠ 일부 항목이 빠져있습니다.
    echo   itops-v0.30-FULL.tar.gz 통합본을 다시 풀어 주세요.
) else (
    echo   ✅ 모든 항목 정상
)
echo.
pause
