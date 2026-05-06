@echo off
chcp 65001 > nul
echo ============================================================
echo   L-ONE ITOps Platform - 종료
echo ============================================================
echo.

echo [1/3] 백엔드 (Python/uvicorn) 종료 중...
for /f "tokens=5" %%a in ('netstat -aon ^| findstr ":8000.*LISTENING"') do (
    echo   PID %%a 종료
    taskkill /F /PID %%a > nul 2>&1
)

echo [2/3] 프론트엔드 (Node.js/Vite) 종료 중...
for /f "tokens=5" %%a in ('netstat -aon ^| findstr ":3000.*LISTENING"') do (
    echo   PID %%a 종료
    taskkill /F /PID %%a > nul 2>&1
)

echo [3/3] 잔존 프로세스 정리...
taskkill /F /FI "WINDOWTITLE eq L-ONE Backend*" > nul 2>&1
taskkill /F /FI "WINDOWTITLE eq L-ONE Frontend*" > nul 2>&1

echo.
echo ✅ 종료 완료
echo.
pause
