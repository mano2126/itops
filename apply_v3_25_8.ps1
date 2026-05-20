#requires -Version 5.1
<#
.SYNOPSIS
  ITOps v3.25.8 패치 적용 - AI 쿼리 튜닝 (Ollama+qwen 기본)

.DESCRIPTION
  본부장님 요청:
    1. DebugWorkspace의 쿼리 펼침 영역 → 2분할 (좌: 원본 / 우: AI 튜닝)
    2. AdvisorWorkspace (PhaseIII 옆 AI권고) → BadQuery 탭 추가
    3. AI Provider 어댑터 (Ollama/Claude/Mock 교체 가능)

  적용 대상: D:\project\itops
  실행 위치: 압축 해제한 디렉토리 (이 스크립트 옆에 backend/, frontend/ 있어야 함)

  자동 처리:
    - 백업 (D:\project\itops_backup_v3_25_7_<timestamp>)
    - 신규 파일 4 (backend) + 3 (frontend) 복사
    - 수정 파일 2 (DebugWorkspace.tsx, AdvisorWorkspace.tsx) 복사
    - backend/main.py 에 라우터 등록 1줄 추가
    - backend/models/__init__.py 에 QueryTuning + DEFAULT_SETTINGS 자동 패치

.NOTES
  본부장님 철학 준수:
    - 기존 파일 무조건 백업 (Zero side effects)
    - main.py / __init__.py 는 텍스트 패치 (이미 있으면 skip)
    - frontend는 전체 교체 (구버전과 호환되지 않음)
#>

$ErrorActionPreference = "Stop"

# ============================================================
# 0. 환경 확인
# ============================================================
$ITOPS_ROOT = "D:\project\itops"
$PATCH_VER = "v3_25_8"

if (-not (Test-Path $ITOPS_ROOT)) {
    Write-Host "❌ $ITOPS_ROOT 경로가 없습니다." -ForegroundColor Red
    Write-Host "   ITOps 프로젝트 경로가 다르면 이 스크립트의 \$ITOPS_ROOT 변수를 수정하세요." -ForegroundColor Yellow
    exit 1
}

# 이 스크립트 위치 기준 (압축 해제한 폴더)
$PATCH_DIR = $PSScriptRoot
if (-not $PATCH_DIR) { $PATCH_DIR = (Get-Location).Path }

Write-Host ""
Write-Host "===============================================" -ForegroundColor Cyan
Write-Host " ITOps v3.25.8 - AI 쿼리 튜닝 패치 적용" -ForegroundColor Cyan
Write-Host "===============================================" -ForegroundColor Cyan
Write-Host ""
Write-Host "패치 소스: $PATCH_DIR"
Write-Host "대상 경로: $ITOPS_ROOT"
Write-Host ""

# 압축 안에 backend/, frontend/ 있는지
if (-not (Test-Path "$PATCH_DIR\backend")) {
    Write-Host "❌ 압축 해제가 잘못되었습니다. 이 스크립트 옆에 backend/ 폴더가 없습니다." -ForegroundColor Red
    exit 1
}

# ============================================================
# 1. 백업
# ============================================================
$TS = Get-Date -Format "yyyyMMdd_HHmmss"
$BACKUP = "D:\project\itops_backup_v3_25_7_$TS"

Write-Host "[1/7] 백업 생성 중: $BACKUP" -ForegroundColor Yellow
$filesToBackup = @(
    "backend\main.py",
    "backend\models\__init__.py",
    "frontend\src\pages\dev\DebugWorkspace.tsx",
    "frontend\src\pages\dev\AdvisorWorkspace.tsx"
)
New-Item -ItemType Directory -Force -Path $BACKUP | Out-Null
foreach ($rel in $filesToBackup) {
    $src = Join-Path $ITOPS_ROOT $rel
    if (Test-Path $src) {
        $dst = Join-Path $BACKUP $rel
        New-Item -ItemType Directory -Force -Path (Split-Path $dst -Parent) | Out-Null
        Copy-Item $src $dst -Force
        Write-Host "  ✓ $rel" -ForegroundColor DarkGray
    }
}
Write-Host "  → 백업 완료" -ForegroundColor Green

# ============================================================
# 2. 신규 백엔드 파일 복사 (4개)
# ============================================================
Write-Host ""
Write-Host "[2/7] 백엔드 신규 파일 복사" -ForegroundColor Yellow
$newBackendFiles = @(
    @{src="backend\models\query_tuning.py";       dst="backend\models\query_tuning.py"},
    @{src="backend\services\ai_provider.py";      dst="backend\services\ai_provider.py"},
    @{src="backend\services\query_rule_engine.py"; dst="backend\services\query_rule_engine.py"},
    @{src="backend\api\query_tuning_router.py";   dst="backend\api\query_tuning_router.py"}
)
foreach ($f in $newBackendFiles) {
    $src = Join-Path $PATCH_DIR $f.src
    $dst = Join-Path $ITOPS_ROOT $f.dst
    New-Item -ItemType Directory -Force -Path (Split-Path $dst -Parent) | Out-Null
    Copy-Item $src $dst -Force
    Write-Host "  + $($f.dst)" -ForegroundColor Green
}

# ============================================================
# 3. backend/main.py - 라우터 등록 추가
# ============================================================
Write-Host ""
Write-Host "[3/7] backend/main.py 라우터 등록 패치" -ForegroundColor Yellow
$mainPy = Join-Path $ITOPS_ROOT "backend\main.py"
$mainContent = Get-Content $mainPy -Raw -Encoding UTF8

# import 추가
if ($mainContent -notmatch "query_tuning_router") {
    # advisor_router 옆에 query_tuning_router 추가
    $mainContent = $mainContent -replace `
        "(system_settings_router, advisor_router,\s*#[^\n]*v3\.25\.0)", `
        "`$1`r`n    query_tuning_router,  # v3.25.8 - AI 쿼리 튜닝"

    # include_router 추가
    $mainContent = $mainContent -replace `
        "(app\.include_router\(advisor_router\.router\))", `
        "`$1`r`napp.include_router(query_tuning_router.router)  # v3.25.8"

    Set-Content $mainPy $mainContent -Encoding UTF8 -NoNewline
    Write-Host "  ✓ import + include_router 추가됨" -ForegroundColor Green
} else {
    Write-Host "  → 이미 적용되어 있음 (skip)" -ForegroundColor DarkGray
}

# ============================================================
# 4. backend/models/__init__.py - QueryTuning + DEFAULT_SETTINGS 추가
# ============================================================
Write-Host ""
Write-Host "[4/7] backend/models/__init__.py 패치" -ForegroundColor Yellow
$initPy = Join-Path $ITOPS_ROOT "backend\models\__init__.py"
$initContent = Get-Content $initPy -Raw -Encoding UTF8

# QueryTuning import 추가
if ($initContent -notmatch "from \.query_tuning import QueryTuning") {
    # 마지막 from . import 다음 줄에 추가
    if ($initContent -match "(from \.advisor import [^\n]+)") {
        $initContent = $initContent -replace `
            "(from \.advisor import [^\n]+)", `
            "`$1`r`nfrom .query_tuning import QueryTuning  # v3.25.8"
        Write-Host "  ✓ QueryTuning import 추가됨" -ForegroundColor Green
    } else {
        # fallback - 파일 끝에 추가
        $initContent += "`r`n# v3.25.8 - AI 쿼리 튜닝`r`nfrom .query_tuning import QueryTuning`r`n"
        Write-Host "  ✓ QueryTuning import 끝에 추가됨 (fallback)" -ForegroundColor Green
    }
    Set-Content $initPy $initContent -Encoding UTF8 -NoNewline
} else {
    Write-Host "  → QueryTuning 이미 import됨 (skip)" -ForegroundColor DarkGray
}

# DEFAULT_SETTINGS 패치 - 신규 키 4개 추가
$initContent = Get-Content $initPy -Raw -Encoding UTF8
if ($initContent -notmatch "ai\.provider") {
    # DEFAULT_SETTINGS 리스트 안에 추가 - 닫는 ] 직전
    $newSettings = @'
    # v3.25.8 - AI 쿼리 튜닝
    {"key": "ai.provider",         "value": "ollama",                       "description": "AI 엔진 선택 (ollama/claude/mock)"},
    {"key": "ollama.model",        "value": "qwen2.5-coder:7b",             "description": "Ollama 모델명 (디폴트: qwen2.5-coder:7b)"},
    {"key": "claude.api_key",      "value": "",                             "description": "Claude API 키 (provider=claude일 때)"},
    {"key": "claude.model",        "value": "claude-sonnet-4-20250514",     "description": "Claude 모델명"},
    {"key": "claude.timeout_sec",  "value": "60",                           "description": "Claude HTTP 타임아웃 (초)"},
'@

    # DEFAULT_SETTINGS = [ ... ] 의 마지막 ] 직전에 삽입
    if ($initContent -match "DEFAULT_SETTINGS\s*=\s*\[") {
        # 가장 가까운 ] 찾기 (단순 휴리스틱)
        $idx = $initContent.IndexOf("DEFAULT_SETTINGS")
        $closeIdx = $initContent.IndexOf("`r`n]", $idx)
        if ($closeIdx -lt 0) { $closeIdx = $initContent.IndexOf("`n]", $idx) }
        if ($closeIdx -gt 0) {
            $initContent = $initContent.Substring(0, $closeIdx) + "`r`n" + $newSettings + $initContent.Substring($closeIdx)
            Set-Content $initPy $initContent -Encoding UTF8 -NoNewline
            Write-Host "  ✓ DEFAULT_SETTINGS에 ai.provider 등 5개 키 추가됨" -ForegroundColor Green
        } else {
            Write-Host "  ⚠ DEFAULT_SETTINGS 닫는 ] 를 못 찾았습니다. 수동 추가 필요:" -ForegroundColor Yellow
            Write-Host $newSettings -ForegroundColor DarkGray
        }
    } else {
        Write-Host "  ⚠ DEFAULT_SETTINGS 변수가 없습니다. 수동 추가 필요." -ForegroundColor Yellow
        Write-Host "  파일: backend\models\system_setting.py 또는 backend\models\__init__.py 확인" -ForegroundColor Yellow
    }
} else {
    Write-Host "  → ai.provider 등 이미 등록됨 (skip)" -ForegroundColor DarkGray
}

# ============================================================
# 5. 프론트엔드 신규 파일 복사
# ============================================================
Write-Host ""
Write-Host "[5/7] 프론트엔드 신규 파일 복사" -ForegroundColor Yellow
$newFrontendFiles = @(
    @{src="frontend\src\utils\sqlUtils.ts";              dst="frontend\src\utils\sqlUtils.ts"},
    @{src="frontend\src\pages\dev\QueryTuningPanel.tsx"; dst="frontend\src\pages\dev\QueryTuningPanel.tsx"},
    @{src="frontend\src\pages\dev\BadQueryPanel.tsx";    dst="frontend\src\pages\dev\BadQueryPanel.tsx"}
)
foreach ($f in $newFrontendFiles) {
    $src = Join-Path $PATCH_DIR $f.src
    $dst = Join-Path $ITOPS_ROOT $f.dst
    New-Item -ItemType Directory -Force -Path (Split-Path $dst -Parent) | Out-Null
    Copy-Item $src $dst -Force
    Write-Host "  + $($f.dst)" -ForegroundColor Green
}

# ============================================================
# 6. 프론트엔드 수정 파일 복사 (전체 교체)
# ============================================================
Write-Host ""
Write-Host "[6/7] 프론트엔드 수정 파일 교체" -ForegroundColor Yellow
$modifiedFrontendFiles = @(
    @{src="frontend\src\pages\dev\DebugWorkspace.tsx";    dst="frontend\src\pages\dev\DebugWorkspace.tsx"},
    @{src="frontend\src\pages\dev\AdvisorWorkspace.tsx";  dst="frontend\src\pages\dev\AdvisorWorkspace.tsx"}
)
foreach ($f in $modifiedFrontendFiles) {
    $src = Join-Path $PATCH_DIR $f.src
    $dst = Join-Path $ITOPS_ROOT $f.dst
    Copy-Item $src $dst -Force
    Write-Host "  ~ $($f.dst)" -ForegroundColor Green
}

# ============================================================
# 7. backend/__pycache__ 제거 (재시작 후 깨끗하게 로드)
# ============================================================
Write-Host ""
Write-Host "[7/7] backend/__pycache__ 정리" -ForegroundColor Yellow
Get-ChildItem -Path "$ITOPS_ROOT\backend" -Recurse -Directory -Filter "__pycache__" -ErrorAction SilentlyContinue | ForEach-Object {
    Remove-Item $_.FullName -Recurse -Force -ErrorAction SilentlyContinue
    Write-Host "  - $($_.FullName)" -ForegroundColor DarkGray
}
Write-Host "  → 캐시 정리 완료" -ForegroundColor Green

# ============================================================
# 완료
# ============================================================
Write-Host ""
Write-Host "===============================================" -ForegroundColor Green
Write-Host " ✅ v3.25.8 패치 적용 완료" -ForegroundColor Green
Write-Host "===============================================" -ForegroundColor Green
Write-Host ""
Write-Host "다음 단계:" -ForegroundColor Cyan
Write-Host "  1. Ollama 서버 실행 확인:" -ForegroundColor White
Write-Host "       curl http://localhost:11434" -ForegroundColor Yellow
Write-Host ""
Write-Host "  2. qwen 모델 다운로드 (아직 안 했으면):" -ForegroundColor White
Write-Host "       ollama pull qwen2.5-coder:7b" -ForegroundColor Yellow
Write-Host ""
Write-Host "  3. backend 재시작:" -ForegroundColor White
Write-Host "       D:\project\itops\stop.bat" -ForegroundColor Yellow
Write-Host "       D:\project\itops\start.bat" -ForegroundColor Yellow
Write-Host ""
Write-Host "  4. 첫 기동 시 backend 로그에서 v3.25.8 신규 테이블 자동 생성 확인:" -ForegroundColor White
Write-Host "       'v3.25.8 query_tunings 테이블 생성' 또는" -ForegroundColor DarkGray
Write-Host "       'v3.25.0 system_settings 초기값 N건 등록'  메시지" -ForegroundColor DarkGray
Write-Host ""
Write-Host "  5. 브라우저: http://localhost:3000" -ForegroundColor White
Write-Host "       - 디버그 로그 → 쿼리 클릭 → 펼침 → 우측에 AI 튜닝 표시" -ForegroundColor DarkGray
Write-Host "       - 디버그 로그 → AI 분석 → 'BadQuery 튜닝' 탭" -ForegroundColor DarkGray
Write-Host ""
Write-Host "백업 위치: $BACKUP" -ForegroundColor DarkGray
Write-Host ""
