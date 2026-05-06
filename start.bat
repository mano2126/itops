@echo off
chcp 65001 > nul
setlocal

cd /d "%~dp0"

echo ============================================================
echo   L-ONE ITOps Platform - 시작
echo ============================================================
echo.

REM --- Python 확인 ---
where python >nul 2>&1
if %ERRORLEVEL% NEQ 0 (
    echo [ERROR] Python 이 설치되어 있지 않습니다.
    echo Python 3.10 이상을 설치해주세요: https://www.python.org/downloads/
    pause
    exit /b 1
)

REM --- Node.js 확인 ---
where node >nul 2>&1
if %ERRORLEVEL% NEQ 0 (
    echo [ERROR] Node.js 가 설치되어 있지 않습니다.
    echo Node.js 18 이상을 설치해주세요: https://nodejs.org/
    pause
    exit /b 1
)

REM --- 백엔드 가상환경 ---
if not exist "backend\venv" (
    echo [SETUP] Python 가상환경 생성 중...
    cd backend
    python -m venv venv
    cd ..
)

echo [SETUP] Python 의존성 설치 확인...
call backend\venv\Scripts\activate.bat
pip install -q -r backend\requirements.txt
call deactivate

REM --- 프론트엔드 의존성 ---
if not exist "frontend\node_modules" (
    echo [SETUP] Node.js 의존성 설치 중... (수 분 소요)
    cd frontend
    call npm install
    cd ..
)

echo.
echo ============================================================
echo   서비스 기동
echo ============================================================
echo.
echo   백엔드 API : http://localhost:8000/docs
echo   프론트엔드 : http://localhost:3000
echo.
echo   최초 관리자 : admin / Admin@2026!
echo   ※ 로그인 후 즉시 비밀번호 변경
echo.
echo   서버 종료 : 각 창에서 Ctrl+C
echo ============================================================
echo.

REM --- 백엔드 시작 (새 창) ---
start "L-ONE Backend" cmd /k "cd /d %~dp0backend && venv\Scripts\activate && uvicorn main:app --host 0.0.0.0 --port 8000 --reload"

REM --- 잠시 대기 (백엔드 부팅) ---
timeout /t 3 /nobreak > nul

REM --- 프론트엔드 시작 (새 창) ---
start "L-ONE Frontend" cmd /k "cd /d %~dp0frontend && npm run dev"

REM --- 잠시 대기 후 브라우저 열기 ---
timeout /t 5 /nobreak > nul
start http://localhost:3000

echo.
echo 모든 서비스가 시작되었습니다.
echo 이 창은 닫아도 됩니다 (서비스는 계속 실행됨).
echo.
pause
