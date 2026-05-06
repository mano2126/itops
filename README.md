# L-ONE ITOps Platform v0.2

## 개요
캐피탈 IT본부 통합운영 플랫폼.
**정보보호 / IT개발 / IT시스템기획** 3개 업무 영역을 하나의 플랫폼에서 통합 관리.

## 진척도

### ✅ W1-W3 (v0.1)
- 공통계층: 사용자/권한/감사로그/알림 (4단계 RBAC × 3팀)
- IT시스템기획: 자산관리(7종) / 회선관리(5종) / EOS 모니터링 / 엑셀 import
- 변경이력 자동 추적

### ✅ W5-1 (v0.2 - 이 버전)
- 정보보호: SecurityScanKit 통째 이식 (4,345줄)
  - 5종 스캐너 (port/web/ssl/db/network)
  - L-ONE 자산 → SSK Asset 자동 동기화
  - 보안 대시보드 어댑터 API
  - L-ONE 관리번호로 SSK 취약점 조회

### 🔜 다음 작업
- W5-2: 스캔 비동기 큐 + 자산카드 보안 탭
- W4: 직접 편집 + export + 이메일 알림
- W6: 안정화 + 사내서버 배포 + Docker

## 빠른 시작

### Windows
```
1. start.bat 더블클릭
2. http://localhost:3000
3. 로그인: admin / Admin@2026!
```

### Linux/Mac
```
chmod +x start.sh && ./start.sh
```

## 기술 스택
- Backend  : FastAPI + SQLAlchemy + Python 3.10+
- Frontend : React 18 + Vite + TypeScript + Tailwind
- Database : SQLite(개발) / PostgreSQL(운영)
- 배포     : 로컬 → 사내서버(uvicorn) → Docker

## 디렉토리 구조
```
L-ONE-ITOps/
├── start.bat / start.sh
├── config.json
├── README.md
│
├── backend/
│   ├── main.py
│   ├── core/                  공통계층
│   ├── models/                ORM
│   ├── api/                   REST API (auth/user/asset/circuit/import/audit/security)
│   ├── importers/             엑셀 파싱
│   └── security_scan/         ★ SecurityScanKit 100% 이식
│       ├── scanner/           5종 스캐너
│       ├── db/                SSK DB schema/crud
│       ├── reporter/          PDF/Excel
│       ├── ai_analyzer.py
│       ├── notifier.py
│       ├── remediation_guide.py
│       ├── _ssk_main.py       SSK 단독 실행용
│       └── ssk_requirements.txt
│
├── frontend/                   React SPA + 4테마
│   └── src/pages/
│       ├── security/           정보보호
│       ├── dev/                IT개발
│       └── ops/                IT시스템기획
│
└── data/
    ├── lone_itops.db          L-ONE 자산/사용자
    └── ssk.db                 SSK 스캔결과
```

## 권한 체계
| 역할 | 자산조회 | 자산수정 | 정보보호 | 사용자관리 |
|---|---|---|---|---|
| 본부장 | ✅ | ✅ | ✅ | ✅ |
| 팀장 | ✅ | 자기팀 | 정보보호팀 | ❌ |
| 팀원 | ✅ | 자기팀 | 정보보호팀 | ❌ |
| 조회 | ✅ | ❌ | ❌ | ❌ |

## EOS 색상
- 🔴 즉시조치: EOS 경과 / 30일 이내
- 🟠 예산준비: 6개월 이내
- 🟡 계획수립: 1년 이내
- 🟢 정상: 1년 초과

## UI 테마 (즉시 전환)
- Capital Red (기본) / Paran / Dark / Clean

## SecurityScanKit 통합 (W5-1)
- L-ONE 백엔드가 기동되면 `backend/security_scan/` 자동 로드
- `POST /api/security/init` → SSK DB 초기화 (1회)
- `POST /api/security/sync` → L-ONE 자산 → SSK 동기화 (IP 있는 자산만)
- L-ONE 관리번호(예: 서18-007)로 SSK의 스캔이력 조회 가능
- 두 DB(`lone_itops.db`, `ssk.db`)는 L-ONE 관리번호로 연결

### SSK 단독 실행 (선택)
```
cd backend/security_scan
uvicorn _ssk_main:app --port 8001
```

## API 엔드포인트
- 통합 API 문서: http://localhost:8000/docs
- /api/auth/*    /api/users/*    /api/assets/*    /api/circuits/*
- /api/import/*  /api/audit/*    /api/security/*

## 출처
SecurityScanKit 원본: https://github.com/mano2126/SecurityScanKit (본부장님 작품)
L-ONE ITOps 통합으로 자산-스캔이 자동 연결됩니다.

## 라이선스
사내 전용. 외부 배포 금지.
