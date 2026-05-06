@echo off
REM ============================================================
REM SSK Dependencies Installer (ASCII only - safe encoding)
REM Usage: at D:\project\itops folder, run install_deps.bat
REM ============================================================

echo.
echo ============================================================
echo   SSK Dependencies Installer
echo ============================================================
echo.

if not exist "backend\venv\Scripts\activate.bat" (
    echo [ERROR] venv folder not found: backend\venv\
    echo.
    echo Create venv first:
    echo   cd D:\project\itops\backend
    echo   python -m venv venv
    echo   venv\Scripts\activate
    echo   pip install -r requirements.txt
    pause
    exit /b 1
)

echo [1] Activating venv
call backend\venv\Scripts\activate.bat
echo   OK: %VIRTUAL_ENV%
echo.

echo [2] Installing itops backend deps
echo ------------------------------------------------------------
if exist "backend\requirements.txt" (
    pip install -r backend\requirements.txt
)
echo.

echo [3] Installing SSK backend deps
echo ------------------------------------------------------------
if exist "backend\ssk_backend\requirements.txt" (
    pip install -r backend\ssk_backend\requirements.txt
) else (
    echo   ssk_backend\requirements.txt not found
    echo   Installing common SSK dependencies directly:
    pip install fastapi
    pip install uvicorn[standard]
    pip install aiohttp
    pip install pydantic
    pip install python-multipart
    pip install sqlalchemy
    pip install openpyxl
    pip install reportlab
    pip install urllib3
)
echo.

echo [4] Extra commonly missing modules
echo ------------------------------------------------------------
pip install urllib3 aiohttp requests
echo.

echo ============================================================
echo Done!
echo.
echo Next steps:
echo   1) Stop existing backend (Ctrl+C in backend cmd)
echo   2) cd backend
echo   3) uvicorn main:app --host 0.0.0.0 --port 8000
echo   4) Check console for: SSK 77 routes absorbed
echo ============================================================
echo.
pause
