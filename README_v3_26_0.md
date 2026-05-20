# ITOps v3.26.0 - 개발자 필살기 3종

## 신규 탭 3개 (디버그 로그 페이지)

| 탭 | 설명 |
| --- | --- |
| MDD 분석도 | StarUML Sequence Diagram 자동 추출. SVG/PNG 내보내기. AI 요약 옵션 |
| 흐름 트리 | 거래 호출 계층 (Pbi -> Cibi -> Ebi/Jebi) 트리 표시 |
| 인덱스 권고 | BadQuery 패턴 묶음 -> 인덱스/SP 권고 + DDL 자동 생성 |

## 적용

```powershell
Expand-Archive "C:\Users\LotteCap\Downloads\itops_v3_26_0_001.zip" "C:\Users\LotteCap\Downloads\itops_v3_26_0_001" -Force
robocopy "C:\Users\LotteCap\Downloads\itops_v3_26_0_001\backend" "D:\project\itops\backend" /E | Out-Null
robocopy "C:\Users\LotteCap\Downloads\itops_v3_26_0_001\frontend" "D:\project\itops\frontend" /E | Out-Null
cd D:\project\itops\backend\scripts
.\apply_v3_26_0.ps1
```

## 재시작

```powershell
Get-CimInstance Win32_Process -Filter "Name='python.exe'" | Where-Object { $_.CommandLine -like "*itops*" -or $_.CommandLine -like "*uvicorn*" } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
Start-Sleep 3
D:\project\itops\start.bat
```
