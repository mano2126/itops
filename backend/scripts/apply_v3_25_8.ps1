#requires -Version 5.1
<#
.SYNOPSIS
  ITOps v3.25.8 적용 스크립트 - AI 쿼리 튜닝.

.DESCRIPTION
  본부장님 표준 (2026-05-13):
    1. 본부장님이 zip 압축 해제 후 backend/, frontend/ 를 D:\project\itops 위에 덮어쓰기.
    2. 이 스크립트는 D:\project\itops\backend\scripts\ 에 위치 (zip 안에 포함).
    3. 본부장님이 이 위치에서 .\apply_v3_25_8.ps1 실행.

  이 스크립트가 처리하는 것 (파일 복사는 본부장님이 이미 끝):
    [1] main.py 라우터 등록 (텍스트 패치)
    [2] models/__init__.py - QueryTuning import 추가
    [3] models/__init__.py - DEFAULT_SETTINGS 5개 키 추가
    [4] __pycache__ 정리
    [5] 검증 - 신규 파일 존재 확인

.NOTES
  자기 위치 기준으로 itops_root 자동 계산 ($PSScriptRoot/../../):
    D:\project\itops\backend\scripts\apply_v3_25_8.ps1
        └ backend\scripts (PSScriptRoot)
            └ backend  (Split-Path .. -Parent)
                └ itops  (Split-Path .. -Parent)  ← ITOPS_ROOT
#>

$ErrorActionPreference = "Stop"

# ============================================================
# 0. 환경 확인 - 자기 위치 기준 자동 계산
# ============================================================
$SCRIPT_DIR = $PSScriptRoot
if (-not $SCRIPT_DIR) { $SCRIPT_DIR = (Get-Location).Path }

$BACKEND_DIR = Split-Path $SCRIPT_DIR -Parent
$ITOPS_ROOT = Split-Path $BACKEND_DIR -Parent
$PATCH_VER = "v3.25.8"

Write-Host ""
Write-Host "===============================================" -ForegroundColor Cyan
Write-Host " ITOps $PATCH_VER - AI 쿼리 튜닝 적용 스크립트" -ForegroundColor Cyan
Write-Host "===============================================" -ForegroundColor Cyan
Write-Host ""
Write-Host "스크립트 위치: $SCRIPT_DIR"
Write-Host "ITOps 루트  : $ITOPS_ROOT"
Write-Host ""

# 정상 위치인지 검증
if (-not (Test-Path "$ITOPS_ROOT\backend\main.py")) {
    Write-Host "❌ $ITOPS_ROOT\backend\main.py 가 없습니다." -ForegroundColor Red
    Write-Host "   이 스크립트는 D:\project\itops\backend\scripts\apply_v3_25_8.ps1 위치에서 실행해야 합니다." -ForegroundColor Yellow
    exit 1
}

# 본부장님이 신규 파일들 덮어쓰기를 했는지 확인
$expectedNew = @(
    "backend\models\query_tuning.py",
    "backend\services\ai_provider.py",
    "backend\services\query_rule_engine.py",
    "backend\api\query_tuning_router.py",
    "frontend\src\utils\sqlUtils.ts",
    "frontend\src\pages\dev\QueryTuningPanel.tsx",
    "frontend\src\pages\dev\BadQueryPanel.tsx"
)
$missing = @()
foreach ($rel in $expectedNew) {
    if (-not (Test-Path (Join-Path $ITOPS_ROOT $rel))) {
        $missing += $rel
    }
}
if ($missing.Count -gt 0) {
    Write-Host "❌ 다음 신규 파일이 아직 ITOps 안에 복사되지 않았습니다:" -ForegroundColor Red
    foreach ($m in $missing) { Write-Host "   - $m" -ForegroundColor Yellow }
    Write-Host ""
    Write-Host "   먼저 압축 해제한 폴더의 backend/ 와 frontend/ 를 $ITOPS_ROOT 위에 덮어써 주세요." -ForegroundColor Yellow
    Write-Host "   (탐색기에서 두 폴더 끌어다 놓기 → 덮어쓰기 확인)" -ForegroundColor Yellow
    exit 1
}
Write-Host "✓ 신규 파일 7개 모두 확인됨" -ForegroundColor Green

# ============================================================
# 1. 백업 (main.py, __init__.py)
# ============================================================
$TS = Get-Date -Format "yyyyMMdd_HHmmss"
$BACKUP = "D:\project\itops_backup_$PATCH_VER`_$TS"

Write-Host ""
Write-Host "[1/5] 백업: $BACKUP" -ForegroundColor Yellow
New-Item -ItemType Directory -Force -Path $BACKUP | Out-Null
foreach ($rel in @("backend\main.py", "backend\models\__init__.py")) {
    $src = Join-Path $ITOPS_ROOT $rel
    if (Test-Path $src) {
        $dst = Join-Path $BACKUP $rel
        New-Item -ItemType Directory -Force -Path (Split-Path $dst -Parent) | Out-Null
        Copy-Item $src $dst -Force
        Write-Host "  ✓ $rel" -ForegroundColor DarkGray
    }
}

# ============================================================
# 2. backend/main.py - 라우터 등록 추가
# ============================================================
Write-Host ""
Write-Host "[2/5] backend/main.py 라우터 등록" -ForegroundColor Yellow
$mainPy = Join-Path $ITOPS_ROOT "backend\main.py"
$mainContent = Get-Content $mainPy -Raw -Encoding UTF8

if ($mainContent -notmatch "query_tuning_router") {
    $patched = $false

    # 패턴 1: advisor_router 옆에 추가 (v3.25.0 주석 포함)
    if ($mainContent -match "(system_settings_router, advisor_router,\s*#[^\n]*v3\.25\.0)") {
        $mainContent = $mainContent -replace `
            "(system_settings_router, advisor_router,\s*#[^\n]*v3\.25\.0)", `
            "`$1`r`n    query_tuning_router,  # v3.25.8 - AI 쿼리 튜닝"
        $patched = $true
    }
    # 패턴 2: advisor_router 만 있는 경우 (주석 없을 수도)
    elseif ($mainContent -match "(\s+advisor_router,)") {
        $mainContent = $mainContent -replace `
            "(\s+advisor_router,)", `
            "`$1`r`n    query_tuning_router,  # v3.25.8"
        $patched = $true
    }

    if ($patched) {
        # include_router 추가
        if ($mainContent -match "(app\.include_router\(advisor_router\.router\))") {
            $mainContent = $mainContent -replace `
                "(app\.include_router\(advisor_router\.router\))", `
                "`$1`r`napp.include_router(query_tuning_router.router)  # v3.25.8"
            Set-Content $mainPy $mainContent -Encoding UTF8 -NoNewline
            Write-Host "  ✓ import + include_router 추가됨" -ForegroundColor Green
        } else {
            Write-Host "  ⚠ import 추가됐지만 include_router 추가 실패. 수동 추가 필요:" -ForegroundColor Yellow
            Write-Host "    app.include_router(query_tuning_router.router)" -ForegroundColor White
        }
    } else {
        Write-Host "  ⚠ advisor_router import 라인을 못 찾았습니다. 수동 추가 필요:" -ForegroundColor Yellow
        Write-Host "    1. main.py 에서 from api import ... 영역에 추가:" -ForegroundColor White
        Write-Host "       query_tuning_router," -ForegroundColor White
        Write-Host "    2. include_router 영역에 추가:" -ForegroundColor White
        Write-Host "       app.include_router(query_tuning_router.router)" -ForegroundColor White
    }
} else {
    Write-Host "  → 이미 적용됨 (skip)" -ForegroundColor DarkGray
}

# ============================================================
# 3. backend/models/__init__.py - QueryTuning import
# ============================================================
Write-Host ""
Write-Host "[3/5] backend/models/__init__.py - QueryTuning import" -ForegroundColor Yellow
$initPy = Join-Path $ITOPS_ROOT "backend\models\__init__.py"
$initContent = Get-Content $initPy -Raw -Encoding UTF8

if ($initContent -notmatch "from \.query_tuning import QueryTuning") {
    if ($initContent -match "(from \.advisor import [^\n]+)") {
        $initContent = $initContent -replace `
            "(from \.advisor import [^\n]+)", `
            "`$1`r`nfrom .query_tuning import QueryTuning  # v3.25.8"
        Write-Host "  ✓ QueryTuning import 추가됨 (advisor import 다음)" -ForegroundColor Green
    } else {
        $initContent += "`r`n# v3.25.8 - AI 쿼리 튜닝`r`nfrom .query_tuning import QueryTuning`r`n"
        Write-Host "  ✓ QueryTuning import 파일 끝에 추가됨" -ForegroundColor Green
    }
    Set-Content $initPy $initContent -Encoding UTF8 -NoNewline
} else {
    Write-Host "  → 이미 import됨 (skip)" -ForegroundColor DarkGray
}

# ============================================================
# 4. DEFAULT_SETTINGS - 5개 키 추가 (ai.provider, ollama.model 등)
# ============================================================
Write-Host ""
Write-Host "[4/5] DEFAULT_SETTINGS - 신규 키 5개 추가" -ForegroundColor Yellow

# DEFAULT_SETTINGS 가 어느 파일에 있는지 검색
$settingFiles = @(
    "backend\models\__init__.py",
    "backend\models\system_setting.py",
    "backend\core\settings.py",
    "backend\models\settings.py"
)
$settingsFile = $null
foreach ($rel in $settingFiles) {
    $p = Join-Path $ITOPS_ROOT $rel
    if (Test-Path $p) {
        $c = Get-Content $p -Raw -Encoding UTF8
        if ($c -match "DEFAULT_SETTINGS\s*=\s*\[") {
            $settingsFile = $p
            Write-Host "  → 발견: $rel" -ForegroundColor DarkGray
            break
        }
    }
}

if (-not $settingsFile) {
    Write-Host "  ⚠ DEFAULT_SETTINGS 가 정의된 파일을 못 찾았습니다." -ForegroundColor Yellow
    Write-Host "    grep -r 'DEFAULT_SETTINGS' $ITOPS_ROOT\backend\ 로 본부장님이 직접 확인 후" -ml -ForegroundColor White
    Write-Host "    아래 5줄 추가:" -ForegroundColor White
    Write-Host '    {"key": "ai.provider",         "value": "ollama"},' -ForegroundColor DarkGray
    Write-Host '    {"key": "ollama.model",        "value": "qwen2.5-coder:7b"},' -ForegroundColor DarkGray
    Write-Host '    {"key": "claude.api_key",      "value": ""},' -ForegroundColor DarkGray
    Write-Host '    {"key": "claude.model",        "value": "claude-sonnet-4-20250514"},' -ForegroundColor DarkGray
    Write-Host '    {"key": "claude.timeout_sec",  "value": "60"},' -ForegroundColor DarkGray
} else {
    $sContent = Get-Content $settingsFile -Raw -Encoding UTF8
    if ($sContent -notmatch "ai\.provider") {
        $newKeys = @'

    # v3.25.8 - AI 쿼리 튜닝
    {"key": "ai.provider",         "value": "ollama",                       "description": "AI 엔진 선택 (ollama/claude/mock)"},
    {"key": "ollama.model",        "value": "qwen2.5-coder:7b",             "description": "Ollama 모델명 (디폴트)"},
    {"key": "claude.api_key",      "value": "",                             "description": "Claude API 키"},
    {"key": "claude.model",        "value": "claude-sonnet-4-20250514",     "description": "Claude 모델명"},
    {"key": "claude.timeout_sec",  "value": "60",                           "description": "Claude HTTP 타임아웃 (초)"},
'@
        # DEFAULT_SETTINGS = [ ... ] 의 닫는 ] 직전에 삽입
        $idx = $sContent.IndexOf("DEFAULT_SETTINGS")
        # 가장 가까운 \n] 또는 \r\n] 찾기
        $closeIdx = -1
        $searchStart = $idx
        while ($true) {
            $found = $sContent.IndexOf("]", $searchStart)
            if ($found -lt 0) { break }
            # 직전 비공백이 콤마 또는 }
            $prevChar = ""
            $k = $found - 1
            while ($k -ge 0 -and ($sContent[$k] -eq ' ' -or $sContent[$k] -eq "`n" -or $sContent[$k] -eq "`r" -or $sContent[$k] -eq "`t")) { $k-- }
            if ($k -ge 0) { $prevChar = $sContent[$k] }
            if ($prevChar -eq ',' -or $prevChar -eq '}') {
                $closeIdx = $found
                break
            }
            $searchStart = $found + 1
        }

        if ($closeIdx -gt 0) {
            $sContent = $sContent.Substring(0, $closeIdx) + $newKeys + $sContent.Substring($closeIdx)
            Set-Content $settingsFile $sContent -Encoding UTF8 -NoNewline
            Write-Host "  ✓ 5개 키 추가됨" -ForegroundColor Green
        } else {
            Write-Host "  ⚠ DEFAULT_SETTINGS 닫는 ] 를 못 찾았습니다. 수동 추가 필요." -ForegroundColor Yellow
            Write-Host $newKeys -ForegroundColor DarkGray
        }
    } else {
        Write-Host "  → ai.provider 이미 등록됨 (skip)" -ForegroundColor DarkGray
    }
}

# ============================================================
# 5. __pycache__ 정리
# ============================================================
Write-Host ""
Write-Host "[5/5] __pycache__ 정리" -ForegroundColor Yellow
$cleaned = 0
Get-ChildItem -Path "$ITOPS_ROOT\backend" -Recurse -Directory -Filter "__pycache__" -ErrorAction SilentlyContinue | ForEach-Object {
    Remove-Item $_.FullName -Recurse -Force -ErrorAction SilentlyContinue
    $cleaned++
}
Write-Host "  → $cleaned 개 __pycache__ 디렉토리 제거" -ForegroundColor Green

# ============================================================
# 완료
# ============================================================
Write-Host ""
Write-Host "===============================================" -ForegroundColor Green
Write-Host " ✅ v3.25.8 적용 완료" -ForegroundColor Green
Write-Host "===============================================" -ForegroundColor Green
Write-Host ""
Write-Host "다음 단계:" -ForegroundColor Cyan
Write-Host "  1. Ollama 서버 확인 (아직 설치 안 했으면 https://ollama.com/download/windows 에서 EXE 받아 설치):" -ForegroundColor White
Write-Host "       curl http://localhost:11434" -ForegroundColor Yellow
Write-Host ""
Write-Host "  2. qwen 모델 받기 (~4.7GB, 새 PowerShell 창에서):" -ForegroundColor White
Write-Host "       ollama pull qwen2.5-coder:7b" -ForegroundColor Yellow
Write-Host ""
Write-Host "  3. ITOps 재시작:" -ForegroundColor White
Write-Host "       $ITOPS_ROOT\stop.bat" -ForegroundColor Yellow
Write-Host "       $ITOPS_ROOT\start.bat" -ForegroundColor Yellow
Write-Host ""
Write-Host "  4. 확인:" -ForegroundColor White
Write-Host "       - 디버그 로그 → 쿼리 펼침 → 우측 AI 튜닝 패널" -ForegroundColor DarkGray
Write-Host "       - AI 분석 → 상단 [BadQuery 튜닝] 탭" -ForegroundColor DarkGray
Write-Host ""
Write-Host "백업: $BACKUP" -ForegroundColor DarkGray
Write-Host ""
