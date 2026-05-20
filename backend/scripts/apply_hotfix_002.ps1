#requires -Version 5.1
<#
.SYNOPSIS
  ITOps v3.26.0 hotfix_002 - Tooltip with LG CNS MDD definitions.

.DESCRIPTION
  v3.26.0_hotfix_002 (2026-05-14):
    Add LG CNS MDD official definitions + Choi's capital company explanations
    as tooltip text. Updates existing mdd_namespace_colors.description.

  Files patched:
    backend/models/mdd_namespace_color.py
    frontend/src/pages/dev/useNamespaceColors.ts (new)
    frontend/src/pages/dev/FlowTreePanel.tsx
    frontend/src/pages/dev/MddSequenceDiagram.tsx

  Execution:
    cd D:\project\itops\backend\scripts
    .\apply_hotfix_002.ps1
#>

$ErrorActionPreference = "Stop"

$SCRIPT_DIR = $PSScriptRoot
if (-not $SCRIPT_DIR) { $SCRIPT_DIR = (Get-Location).Path }

$BACKEND_DIR = Split-Path $SCRIPT_DIR -Parent
$ITOPS_ROOT = Split-Path $BACKEND_DIR -Parent

Write-Host ""
Write-Host "===============================================" -ForegroundColor Cyan
Write-Host " ITOps v3.26.0 hotfix_002 - LG CNS MDD tooltip" -ForegroundColor Cyan
Write-Host "===============================================" -ForegroundColor Cyan
Write-Host ""

# 1. Verify files
$expected = @(
    "backend\models\mdd_namespace_color.py",
    "frontend\src\pages\dev\useNamespaceColors.ts",
    "frontend\src\pages\dev\FlowTreePanel.tsx",
    "frontend\src\pages\dev\MddSequenceDiagram.tsx"
)
foreach ($f in $expected) {
    $p = Join-Path $ITOPS_ROOT $f
    if (-not (Test-Path $p)) {
        Write-Host "[FAIL] missing: $f" -ForegroundColor Red
        exit 1
    }
}
Write-Host "[OK] 4 files present" -ForegroundColor Green

# 2. Backup
$TS = Get-Date -Format "yyyyMMdd_HHmmss"
$BACKUP = "D:\project\itops_backup_v3.26.0_hotfix_002_$TS"
New-Item -ItemType Directory -Force -Path "$BACKUP\backend\models" | Out-Null
Copy-Item "$ITOPS_ROOT\backend\models\mdd_namespace_color.py" "$BACKUP\backend\models\" -Force
Write-Host "[1/3] Backup: $BACKUP" -ForegroundColor Yellow

# 3. Update DB - refresh description from new seed data
Write-Host ""
Write-Host "[2/3] DB - refresh description fields" -ForegroundColor Yellow
$dbPath = "$ITOPS_ROOT\backend\data\lone_itops.db"
if (Test-Path $dbPath) {
    $tmpPy = "$env:TEMP\mdd_desc_refresh.py"
    @'
import sqlite3, sys
db_path = sys.argv[1]
c = sqlite3.connect(db_path)
cur = c.execute("SELECT name FROM sqlite_master WHERE type='table' AND name='mdd_namespace_colors'")
if not cur.fetchone():
    print("  [INFO] table not yet created - skip")
    sys.exit(0)

# hotfix_002 - new descriptions
updates = [
    ("Pbi", "호출단위 클래스 (PBI)", "PBI (Process Business Interface) — 호출단위 클래스\n\n[캐피탈사 설명]\n서비스를 가장 먼저 처리하는 가장 바깥쪽 프로그램 (Java)\n\n[LG CNS MDD 공식 정의]\n사용자에게 결과를 제공하기 위한 완전한 비즈니스 처리 흐름을 가지는 컴포넌트.\nUI(화면)에 의해 호출됨. 다른 컴포넌트들의 조합으로 설계.\n\n[예시] 당행이체Pbi, 품의등록Pbi, 고객관리Pbi\n[호출 흐름] UI → Pbi → CPbi → Ebi → DAO → DB"),
    ("Cibi", "작업단위 클래스 (CPBI/CiBi)", "CPBI / CiBi (Common Process Business Interface) — 작업단위 클래스\n\n[캐피탈사 설명]\nPBI 에 존재하는 소스 중에서 공통으로 사용할 수 있는 것들을\n모아서 모듈화 (Java)\n\n[LG CNS MDD 공식 정의]\n업무 내에서 공통적으로 사용하는 비즈니스 처리 흐름.\n동일한 비즈니스 처리 흐름이 반복적으로 사용될 때 공통화.\n(영업일자 계산, 숫자 포맷 같은 단순 기능은 컴포넌트가 아닌 Util 클래스로 별도)\n\n[예시] 이체한도검증CPbi, 한도검증CiBi"),
    ("Ebi", "쿼리단위 클래스 (EBI)", "EBI (Entity Business Interface) — 쿼리단위 클래스\n\n[캐피탈사 설명]\n쿼리를 호출하기 위한 프로그램 (Java)\n\n[LG CNS MDD 공식 정의]\n엔터티 비즈니스 컴포넌트. 비즈니스 정보를 DB에 저장/수정/삭제/조회하는\n작업을 처리. DAO의 오퍼레이션들과 상호작용을 통해 데이터 처리.\n일반적으로 엔터티 컴포넌트의 관리군에 포함되는 테이블마다 하나의 DAO 식별.\n\n[예시] 이체서비스Ebi, 고객Ebi, 계좌Ebi\n[명명규칙] (의미있는 명) + Ebi"),
    ("Jebi", "외부쿼리단위 클래스 (JEBI/IBI)", "JEBI (외부쿼리단위) ≈ IBI (Integration Business Interface) — 외부쿼리단위 클래스\n\n[캐피탈사 설명]\n외부 시스템의 쿼리를 호출하기 위한 프로그램 (Java)\n\n[LG CNS MDD 공식 정의 - IBI 기준]\n연동 비즈니스 컴포넌트. 자신의 업무 기능을 타 업무에게 제공하기 위한 컴포넌트.\n타 업무 구분의 컴포넌트 상호작용 결과는 해당 업무의 연동 컴포넌트를 통해 제공.\n업무 구분마다 최소 하나의 연동 컴포넌트 식별.\n\n[예시] 자동이체신청Jebi, 신용평가연계Jebi"),
    ("Ei", "정의 필요", "Ei — 정의 필요\n\n본부장님 캐피탈사 환경에서 추가 정의 예정.\n현재는 회색 처리로 표시되며, 본부장님이 정의 입력 시\nDB의 mdd_namespace_colors 테이블에서 자유롭게 변경 가능.\n\n[참고] LG CNS DevOn MDD 의 4가지 컴포넌트 분류:\n  PBI/PBC  - 프로세스 비즈니스 컴포넌트\n  CPBI/CPBC - 공통 프로세스 컴포넌트\n  EBI/EBC  - 엔터티 비즈니스 컴포넌트\n  IBI/IBC  - 연동 비즈니스 컴포넌트"),
    ("client", "외부 호출자 (UI/Channel)", "client — 거래 진입 클라이언트 (외부 호출자)\n\n사용자 인터페이스(화면) 또는 외부 채널이 거래를 시작하는 진입점.\nSequence Diagram의 가장 왼쪽 Lifeline 으로 표현됨.\n\n[LG CNS MDD] PBI 컴포넌트는 화면에 해당하는 UI(=client)에 의해 호출됨.\n\n[예시] 모바일뱅킹앱, 인터넷뱅킹 웹, ATM, 영업점 단말"),
    ("code", "코드/유틸 (Util)", "code — 공통 코드/검증/유틸리티\n\n비즈니스 로직과 상관없는 단순 기능 처리.\n\n[LG CNS MDD] 단순한 공통 기능(영업일자 계산, 숫자 포맷 등)은\n컴포넌트가 아닌 Util 클래스를 통해 제공.\n\n[예시] 입력 검증, 영업일 계산, 통화 포맷, 마스킹 처리"),
]
updated = 0
for suf, label, desc in updates:
    cur = c.execute("UPDATE mdd_namespace_colors SET label=?, description=? WHERE suffix=?", (label, desc, suf))
    if cur.rowcount > 0:
        updated += 1
c.commit()
print(f"  [OK] updated {updated} rows")
c.close()
'@ | Out-File -FilePath $tmpPy -Encoding utf8
    python $tmpPy $dbPath
    Remove-Item $tmpPy -Force
} else {
    Write-Host "  [WARN] DB not found - first start will use Python seed" -ForegroundColor Yellow
}

# 4. Clean pycache
Write-Host ""
Write-Host "[3/3] Clean __pycache__" -ForegroundColor Yellow
$cleaned = 0
Get-ChildItem -Path "$ITOPS_ROOT\backend" -Recurse -Directory -Filter "__pycache__" -ErrorAction SilentlyContinue | ForEach-Object {
    Remove-Item $_.FullName -Recurse -Force -ErrorAction SilentlyContinue
    $cleaned++
}
Write-Host "  [OK] removed $cleaned" -ForegroundColor Green

Write-Host ""
Write-Host "===============================================" -ForegroundColor Green
Write-Host " hotfix_002 apply complete" -ForegroundColor Green
Write-Host "===============================================" -ForegroundColor Green
Write-Host ""
Write-Host "Restart backend to reflect:" -ForegroundColor Cyan
Write-Host "  Stop python processes -> start.bat" -ForegroundColor White
Write-Host ""
Write-Host "Verify in browser:" -ForegroundColor Cyan
Write-Host "  [Flow tree] tab - hover over Pbi/Cibi/Ebi badges -> tooltip" -ForegroundColor White
Write-Host "  [MDD] tab - hover over Lifeline boxes -> tooltip" -ForegroundColor White
Write-Host ""
