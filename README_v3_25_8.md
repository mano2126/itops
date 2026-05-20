# ITOps v3.25.8 - AI 쿼리 튜닝 패치 (2026-05-13)

## 🚀 적용 워크플로우 (본부장님 새 표준)

### Step 1. ZIP 압축 해제
다운로드된 ZIP을 `C:\Users\LotteCap\Downloads\` 에서 압축 해제 → 아래 구조:
```
itops_v3_25_8_002\
├── backend\
├── frontend\
└── README_v3_25_8.md
```

### Step 2. D:\project\itops 위에 덮어쓰기

탐색기에서 `backend\` 와 `frontend\` 두 폴더를 **`D:\project\itops\` 위에 드래그** → "덮어쓰기" 확인.

또는 robocopy:
```powershell
robocopy "C:\Users\LotteCap\Downloads\itops_v3_25_8_002\backend"  "D:\project\itops\backend"  /E
robocopy "C:\Users\LotteCap\Downloads\itops_v3_25_8_002\frontend" "D:\project\itops\frontend" /E
```

### Step 3. 적용 스크립트 실행

```powershell
cd D:\project\itops\backend\scripts
.\apply_v3_25_8.ps1
```

스크립트가 자동 처리:
1. 백업 (main.py, __init__.py)
2. main.py 라우터 등록
3. models/__init__.py QueryTuning import + DEFAULT_SETTINGS 5개 키 추가
4. __pycache__ 정리

### Step 4. Ollama + qwen 준비 (병행 가능)

```powershell
# 1. https://ollama.com/download/windows 에서 OllamaSetup.exe 받아 더블클릭 설치
# 2. 새 PowerShell 창 열기 (PATH 갱신용)
ollama --version
ollama pull qwen2.5-coder:7b
```

### Step 5. 재시작

```powershell
D:\project\itops\stop.bat
D:\project\itops\start.bat
```

## ✅ 확인

1. ☐ 디버그 로그 → 쿼리 펼침 → 2분할 표시
2. ☐ AI 분석 → [BadQuery 튜닝] 탭 추가
3. ☐ [AI 튜닝 요청] 버튼 → Ollama 호출 응답

## 📚 변경된 파일

### 신규 (10개)
- backend/models/query_tuning.py
- backend/services/ai_provider.py
- backend/services/query_rule_engine.py
- backend/api/query_tuning_router.py
- backend/scripts/apply_v3_25_8.ps1
- frontend/src/utils/sqlUtils.ts
- frontend/src/pages/dev/QueryTuningPanel.tsx
- frontend/src/pages/dev/BadQueryPanel.tsx

### 수정 (전체 교체, 덮어쓰기 안전)
- frontend/src/pages/dev/DebugWorkspace.tsx — QueriesView 펼침 2분할
- frontend/src/pages/dev/AdvisorWorkspace.tsx — 상단 탭 추가

### 텍스트 패치 (apply_v3_25_8.ps1 자동 처리)
- backend/main.py — query_tuning_router import + include_router
- backend/models/__init__.py — QueryTuning import + DEFAULT_SETTINGS 5개 키
