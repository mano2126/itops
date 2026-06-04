#requires -Version 5.1
<#
.SYNOPSIS
  ITOps AI STEP 5 (v2): Connect ITOps to Ollama with TWO models.

.DESCRIPTION
  v2 (2026-05-14) - Choi's decision: dual model operation
    - ollama.model          = qwen2.5-coder:7b   (default, fast)
    - ollama.model_advanced = qwen2.5-coder:14b  (advanced, precise)
    - ollama.timeout_sec    = 180 (14B CPU inference is slow)

  Run as normal user.
#>

param(
    [string]$InstallPath = "D:\project\itops"
)

$ErrorActionPreference = "Stop"

Write-Host ""
Write-Host "================================================" -ForegroundColor Cyan
Write-Host " ITOps AI STEP 5 (v2): Connect - Dual Model" -ForegroundColor Cyan
Write-Host "================================================" -ForegroundColor Cyan
Write-Host ""

$dbPath = Join-Path $InstallPath "backend\data\itops.db"
$venvPython = Join-Path $InstallPath "backend\venv\Scripts\python.exe"

if (-not (Test-Path $dbPath)) {
    Write-Host "[FAIL] ITOps DB not found: $dbPath" -ForegroundColor Red
    exit 1
}
if (-not (Test-Path $venvPython)) {
    Write-Host "[FAIL] venv Python not found" -ForegroundColor Red
    exit 1
}
Write-Host "[OK] DB + Python found" -ForegroundColor Green

# Verify Ollama + both models
Write-Host "[CHECK] Ollama models..." -ForegroundColor Cyan
try {
    $resp = Invoke-WebRequest -Uri "http://localhost:11434/api/tags" -UseBasicParsing -TimeoutSec 5
    $tags = $resp.Content | ConvertFrom-Json
    $names = $tags.models | ForEach-Object { $_.name }
    $has7b = $names -contains "qwen2.5-coder:7b"
    $has14b = $names -contains "qwen2.5-coder:14b"
    Write-Host "  qwen2.5-coder:7b  : $(if($has7b){'OK'}else{'MISSING'})" -ForegroundColor $(if($has7b){'Green'}else{'Yellow'})
    Write-Host "  qwen2.5-coder:14b : $(if($has14b){'OK'}else{'MISSING'})" -ForegroundColor $(if($has14b){'Green'}else{'Yellow'})
} catch {
    Write-Host "[FAIL] Ollama API not responding" -ForegroundColor Red
    exit 1
}

# Update system_settings - dual model
Write-Host ""
Write-Host "[UPDATE] system_settings (dual model)..." -ForegroundColor Cyan

$pyScript = @"
import sqlite3, sys
from datetime import datetime

db_path = r'$dbPath'

settings = [
    ('ai.provider', 'ollama'),
    ('ollama.enabled', 'true'),
    ('ollama.url', 'http://localhost:11434'),
    ('ollama.model', 'qwen2.5-coder:7b'),
    ('ollama.model_advanced', 'qwen2.5-coder:14b'),
    ('ollama.timeout_sec', '180'),
]

try:
    conn = sqlite3.connect(db_path)
    cur = conn.cursor()
    cur.execute("SELECT name FROM sqlite_master WHERE type='table' AND name='system_settings'")
    if not cur.fetchone():
        print('[FAIL] system_settings table not found')
        sys.exit(1)
    cur.execute('PRAGMA table_info(system_settings)')
    cols = [r[1] for r in cur.fetchall()]
    now = datetime.utcnow().isoformat()
    for key, value in settings:
        cur.execute('SELECT key FROM system_settings WHERE key = ?', (key,))
        if cur.fetchone():
            if 'updated_at' in cols:
                cur.execute('UPDATE system_settings SET value=?, updated_at=? WHERE key=?', (value, now, key))
            else:
                cur.execute('UPDATE system_settings SET value=? WHERE key=?', (value, key))
            print(f'  UPDATE {key} = {value}')
        else:
            if 'updated_at' in cols and 'created_at' in cols:
                cur.execute('INSERT INTO system_settings (key,value,created_at,updated_at) VALUES (?,?,?,?)', (key,value,now,now))
            else:
                cur.execute('INSERT INTO system_settings (key,value) VALUES (?,?)', (key,value))
            print(f'  INSERT {key} = {value}')
    conn.commit()
    conn.close()
    print('[OK] dual model settings applied')
    sys.exit(0)
except Exception as e:
    print(f'[FAIL] {type(e).__name__}: {e}')
    sys.exit(1)
"@

$tmpPy = Join-Path $env:TEMP "itops_ai_connect_v2_$(Get-Random).py"
$pyScript | Out-File -FilePath $tmpPy -Encoding UTF8
try {
    & $venvPython $tmpPy
    $exitCode = $LASTEXITCODE
} finally {
    Remove-Item $tmpPy -ErrorAction SilentlyContinue
}

if ($exitCode -ne 0) {
    Write-Host "[FAIL] DB update failed" -ForegroundColor Red
    exit 1
}

Write-Host ""
Write-Host "[OK] ITOps configured for dual model" -ForegroundColor Green

# Restart backend
Write-Host ""
$svc = Get-Service -Name "ITOpsBackend" -ErrorAction SilentlyContinue
if ($svc -and $svc.Status -eq "Running") {
    $choice = Read-Host "Restart ITOpsBackend now? (Y/N)"
    if ($choice -eq "Y" -or $choice -eq "y") {
        Restart-Service -Name "ITOpsBackend"
        Start-Sleep 5
        Write-Host "[OK] ITOpsBackend restarted" -ForegroundColor Green
    }
} else {
    Write-Host "[INFO] Dev mode: restart .\dev_start.ps1" -ForegroundColor Yellow
}

Write-Host ""
Write-Host "================================================" -ForegroundColor Green
Write-Host " STEP 5 (v2) complete - dual model ready" -ForegroundColor Green
Write-Host "================================================" -ForegroundColor Green
Write-Host ""
Write-Host "Settings applied:" -ForegroundColor Cyan
Write-Host "  Default model:  qwen2.5-coder:7b  (fast, ~20-40 sec)" -ForegroundColor White
Write-Host "  Advanced model: qwen2.5-coder:14b (precise, ~70-120 sec)" -ForegroundColor White
Write-Host ""
Write-Host "Apply hotfix_011 next for model selection UI in ITOps." -ForegroundColor Yellow
Write-Host ""
