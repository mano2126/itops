# L-ONE ITOps Platform 실행 가이드

## 📋 설치 사전 준비

### 필수 프로그램
| 프로그램 | 다운로드 | 설치 시 주의 |
|---|---|---|
| Python 3.10+ | https://www.python.org/downloads/ | ⚠️ "Add Python to PATH" 반드시 체크 |
| Node.js 18+ (LTS) | https://nodejs.org/ | 기본 옵션으로 설치 |

### 설치 확인 (CMD/PowerShell)
```
python --version    → Python 3.10.x 이상
node --version      → v18.x.x 이상
npm --version       → 9.x.x 이상
```

---

## 🚀 실행 방법

### 1) 압축 해제

`itops-v0.2.tar.gz`를 적당한 폴더에 풀기.

**추천 위치:**
- `C:\itops\`
- `D:\work\itops\`

**피해야 할 위치:**
- 한글이 들어간 경로 (`C:\사용자\바탕화면\`)
- 공백이 있는 경로 (`C:\Program Files\`)
- 클라우드 동기화 폴더 (OneDrive, Dropbox)

### 2) 첫 실행

`itops/start.bat` 더블클릭

처음 실행 시 자동으로 진행되는 작업:
1. Python 가상환경 생성 (~30초)
2. Python 의존성 설치 (~3분)
3. Node.js 의존성 설치 (~5분)
4. 백엔드(8000) + 프론트엔드(3000) 동시 기동

총 5~10분 소요. **두 번째부터는 즉시 기동됩니다.**

기동되면:
- 두 개의 검은 콘솔창이 뜸 (Backend / Frontend)
- 5초 후 브라우저가 자동으로 `http://localhost:3000` 열림

### 3) 로그인

- ID: `admin`
- PW: `Admin@2026!`

⚠️ 로그인 즉시 비밀번호 변경 권장:
좌측 메뉴 → 시스템 관리 → 사용자 관리

### 4) 데이터 적재

좌측 메뉴 → IT시스템기획 → 엑셀 import

| 탭 | 업로드 파일 |
|---|---|
| 자산목록 | `L-ONE_전산장비자산목록_v_2_1.xlsm` |
| 회선정보 | `L-ONE_회선정보_v_1_2.xlsx` |

### 5) 정보보호 모듈 활성화 (W5-1, 선택)

#### 방법 A: Swagger UI (간편)
1. `http://localhost:8000/docs` 접속
2. 우상단 [Authorize] 클릭 → admin / Admin@2026! → Authorize → Close
3. `POST /api/security/init` → Try it out → Execute
4. `POST /api/security/sync` → Try it out → Execute
5. `GET /api/security/dashboard` → 결과 확인

#### 방법 B: PowerShell (자동화)
```powershell
$r = Invoke-RestMethod -Uri "http://localhost:8000/api/auth/login" -Method POST `
  -Body @{username="admin"; password="Admin@2026!"} `
  -ContentType "application/x-www-form-urlencoded"
$h = @{Authorization="Bearer $($r.access_token)"}

Invoke-RestMethod -Uri "http://localhost:8000/api/security/init" -Method POST -Headers $h
Invoke-RestMethod -Uri "http://localhost:8000/api/security/sync" -Method POST -Headers $h
Invoke-RestMethod -Uri "http://localhost:8000/api/security/dashboard" -Headers $h
```

---

## 🛑 종료 방법

### 방법 1: stop.bat
`itops/stop.bat` 더블클릭 → 자동으로 8000/3000 포트 정리

### 방법 2: 콘솔창 직접 종료
두 개의 검은 창에서 각각 `Ctrl+C` 또는 창 닫기

---

## 🔧 트러블슈팅

### `'python'은 내부 또는 외부 명령어가 아닙니다`
Python 설치 시 PATH 체크 안 함. 재설치하면서 "Add Python to PATH" 반드시 체크.

### 포트 8000 또는 3000이 이미 사용 중
이전 프로세스가 안 죽음. 해결:
```
stop.bat 실행
```
또는 작업관리자에서 `python.exe` / `node.exe` 강제 종료.

### `npm install` 매우 느리거나 실패
사내망 프록시 환경일 수 있음:
```
npm config set proxy http://프록시주소:포트
npm config set https-proxy http://프록시주소:포트
```

### 한글이 □□□ 으로 깨짐 (CMD 창)
```
chcp 65001
```
실행 후 다시 시도. 또는 Windows Terminal 사용 권장.

### bcrypt 관련 에러
```
cd backend
venv\Scripts\activate
pip install --upgrade bcrypt
```

### 백엔드만 띄우고 싶을 때
```
cd backend
venv\Scripts\activate
uvicorn main:app --host 0.0.0.0 --port 8000 --reload
```

### 프론트엔드만 띄우고 싶을 때
```
cd frontend
npm run dev
```

### 백엔드 API 직접 테스트
`http://localhost:8000/docs` (Swagger UI)

---

## 📂 데이터베이스 위치

| DB | 경로 | 용도 |
|---|---|---|
| L-ONE 메인 | `data/lone_itops.db` | 자산 / 회선 / 사용자 / 감사로그 |
| SSK 보안점검 | `data/ssk.db` | 스캔이력 / 취약점 / CVE |

DB 파일은 SQLite이므로 [DB Browser for SQLite](https://sqlitebrowser.org/) 같은 도구로 직접 열어볼 수 있습니다.

---

## 🔄 백업 권장

운영 단계 가기 전에는 다음 파일들만 백업하면 됩니다:
- `data/lone_itops.db`
- `data/ssk.db`
- `config.json` (민감정보 포함하므로 별도 보관)

---

## 📞 문의

- 본부장님이 만드신 SecurityScanKit 원본: https://github.com/mano2126/SecurityScanKit
- L-ONE ITOps는 그 위에 통합 운영 기능을 얹은 것입니다.

---

**다음 단계 (W5-2 예정):**
- 자산 → 스캔 비동기 큐 (백그라운드 실행)
- L-ONE 자산카드에 "보안" 탭 추가 (해당 자산의 스캔이력/CVE)
- 가상화서버 raw_json IP 추출 → SSK 동기화 확장
- 프론트엔드 정보보호 화면 본격 구현
