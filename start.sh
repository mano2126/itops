#!/bin/bash
set -e
cd "$(dirname "$0")"

echo "============================================================"
echo "  L-ONE ITOps Platform - 시작"
echo "============================================================"

# Python venv
if [ ! -d "backend/venv" ]; then
    echo "[SETUP] Python 가상환경 생성 중..."
    python3 -m venv backend/venv
fi

echo "[SETUP] Python 의존성 확인..."
source backend/venv/bin/activate
pip install -q -r backend/requirements.txt
deactivate

# Frontend
if [ ! -d "frontend/node_modules" ]; then
    echo "[SETUP] Node.js 의존성 설치 중..."
    cd frontend && npm install && cd ..
fi

echo ""
echo "============================================================"
echo "  서비스 기동"
echo "  백엔드 : http://localhost:8000/docs"
echo "  프론트 : http://localhost:3000"
echo "  계정   : admin / Admin@2026!"
echo "============================================================"
echo ""

# Background processes
trap "kill 0" EXIT
(cd backend && source venv/bin/activate && uvicorn main:app --host 0.0.0.0 --port 8000 --reload) &
sleep 2
(cd frontend && npm run dev) &
wait
