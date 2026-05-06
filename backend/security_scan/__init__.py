"""
SecurityScanKit 통합 모듈.

본부장님이 만드신 SecurityScanKit의 백엔드 코드를 그대로 가져온 것으로,
L-ONE ITOps 안에서 정보보호 점검 기능을 담당합니다.

원본 출처: https://github.com/mano2126/SecurityScanKit

원본 코드는 한 글자도 변경하지 않았으며, BASE_DIR 한 줄만 L-ONE 폴더 구조에
맞춰 보정했습니다 (db/schema.py).

L-ONE 인증/권한과 자산DB 연동은 ../api/security_router.py 어댑터를 통해
이루어집니다.

구성:
- scanner/        : port/web/ssl/db/network 5종 스캐너
- db/             : SSK 자체 DB (ssk.db, L-ONE의 lone_itops.db와는 별개)
- reporter/       : PDF/Excel 리포트 생성
- ai_analyzer.py  : AI 기반 결과 분석
- notifier.py     : 알림 발송
- remediation_guide.py : 조치 가이드
- config_loader.py: 환경설정 로더
"""

__version__ = "2.0.0-lone-integrated"
