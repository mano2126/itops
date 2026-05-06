/**
 * scan-guide.ts - 5종 점검의 단계별 가이드 데이터
 *
 * SSK 원본 PageScan.jsx의 SCAN_GUIDE 객체를 그대로 보존.
 * 본부장님이 정성껏 작성하신 텍스트 한 글자도 안 건드림.
 */

export interface ScanStep {
  label: string;
  desc: string;
  done?: boolean;
}

export interface ScanGuide {
  icon: string;
  label: string;
  color: string;
  summary: string;
  why: string;
  steps: ScanStep[];
  tip: string;
}

export const SCAN_GUIDE: Record<string, ScanGuide> = {
  port: {
    icon: "🔌",
    label: "포트 스캔",
    color: "#60A5FA",
    summary: "서버에 열려있는 포트를 탐색해 불필요하거나 위험한 포트를 찾아냅니다.",
    why: "열린 포트는 공격자의 진입 통로입니다. 업무에 불필요한 포트가 열려있으면 해킹 시도의 표적이 됩니다.",
    steps: [
      { label: "포트 스캔 시작",   desc: "1~65535번 중 위험 포트 목록을 우선 검사합니다." },
      { label: "서비스 식별",      desc: "포트에서 실행 중인 서비스(SSH/RDP/HTTP 등)의 종류와 버전을 확인합니다." },
      { label: "위험 포트 판정",   desc: "금융보안원 기준 위험 포트(23/Telnet, 3389/RDP, 1433/MSSQL 등)를 판정합니다." },
      { label: "결과 저장",        desc: "발견된 취약점을 DB에 저장하고 심각도를 산정합니다." },
      { label: "점검 종료",        desc: "포트 스캔이 완료됐습니다. 결과 확인 탭에서 발견된 취약점을 확인하고 조치 계획을 수립하세요.", done: true },
    ],
    tip: "22(SSH), 3389(RDP), 445(SMB)는 외부 노출 시 즉시 조치가 필요합니다.",
  },
  web: {
    icon: "🌐",
    label: "웹 취약점 점검",
    color: "#34D399",
    summary: "웹 서버의 보안 설정을 검사해 해킹에 악용될 수 있는 취약점을 찾습니다.",
    why: "웹 서버 설정 미흡은 개인정보 유출, 홈페이지 변조의 주요 원인입니다. 금감원 IT 검사 필수 항목입니다.",
    steps: [
      { label: "HTTP 응답 헤더 검사",  desc: "보안 헤더(X-Frame-Options, CSP 등) 누락 여부를 확인합니다." },
      { label: "민감 경로 노출 검사",  desc: "관리자 페이지, 백업 파일, 설정 파일의 외부 노출 여부를 확인합니다." },
      { label: "HTTP→HTTPS 전환 검사", desc: "암호화 없이 평문 전송되는 경로가 있는지 확인합니다." },
      { label: "결과 저장",            desc: "발견된 항목을 OWASP 기준으로 분류해 저장합니다." },
      { label: "점검 종료",            desc: "웹 취약점 점검이 완료됐습니다. 보안 헤더 미설정 및 경로 노출 항목을 우선 조치하세요.", done: true },
    ],
    tip: "관리자 페이지(/admin, /wp-admin)가 외부에 노출됐다면 즉시 차단하세요.",
  },
  ssl: {
    icon: "🔒",
    label: "SSL/TLS 점검",
    color: "#A78BFA",
    summary: "암호화 통신 설정의 안전성을 검사합니다. 인증서 유효성과 프로토콜 버전을 확인합니다.",
    why: "취약한 SSL 설정은 통신 도청(중간자 공격)을 가능하게 합니다. 금융서비스는 TLS 1.2 이상이 의무입니다.",
    steps: [
      { label: "SSL 연결 시도",       desc: "HTTPS 포트(443)에 연결해 인증서 정보를 가져옵니다." },
      { label: "인증서 유효성 확인",  desc: "만료일, 발급기관(공인CA 여부), 자체서명 여부를 검사합니다." },
      { label: "프로토콜 버전 검사",  desc: "TLSv1.0/1.1 등 취약한 버전 사용 여부를 확인합니다." },
      { label: "암호화 알고리즘 검사", desc: "RC4, DES 등 취약한 암호화 알고리즘 사용 여부를 확인합니다." },
      { label: "점검 종료",           desc: "SSL/TLS 점검이 완료됐습니다. 인증서 만료 임박 및 취약 프로토콜 항목을 즉시 조치하세요.", done: true },
    ],
    tip: "인증서 만료 30일 전부터 갱신을 준비하세요. 자체서명 인증서는 공인 CA로 교체해야 합니다.",
  },
  db: {
    icon: "🗄",
    label: "DB 보안 점검",
    color: "#FB923C",
    summary: "데이터베이스 포트 노출 여부와 기본 설정의 위험성을 검사합니다.",
    why: "DB 직접 노출은 개인정보·금융정보 대규모 유출로 이어집니다. 내부망에서만 접근 가능해야 합니다.",
    steps: [
      { label: "DB 포트 스캔",     desc: "MSSQL(1433), MySQL(3306), Oracle(1521) 등 포트 개방 여부를 확인합니다." },
      { label: "외부 접근 가능성", desc: "DB 포트가 인터넷에 직접 노출됐는지 판정합니다." },
      { label: "기본 계정 확인",   desc: "SA, root 등 기본 관리자 계정이 활성화됐는지 확인합니다." },
      { label: "결과 저장",        desc: "발견된 취약점을 저장합니다." },
      { label: "점검 종료",        desc: "DB 보안 점검이 완료됐습니다. 외부 노출된 DB 포트는 즉시 방화벽 차단이 필요합니다.", done: true },
    ],
    tip: "DB는 반드시 내부망에서만 접근 가능하도록 방화벽 설정이 필요합니다.",
  },
  network: {
    icon: "📡",
    label: "네트워크 점검",
    color: "#FBBF24",
    summary: "SNMP, Telnet 등 구형 네트워크 프로토콜의 위험 노출 여부를 검사합니다.",
    why: "Telnet은 비암호화 통신, SNMP v1/v2는 community string 노출로 네트워크 장비 정보가 탈취될 수 있습니다.",
    steps: [
      { label: "Telnet 포트 검사",    desc: "23번 포트 개방 여부를 확인합니다. Telnet은 SSH로 대체되어야 합니다." },
      { label: "SNMP 검사",           desc: "161번 포트 SNMP 응답과 기본 community string 사용 여부를 확인합니다." },
      { label: "기본 자격증명 시도",  desc: "네트워크 장비의 기본 계정(admin/admin 등) 사용 여부를 확인합니다." },
      { label: "결과 저장",           desc: "발견된 취약점을 저장합니다." },
      { label: "점검 종료",           desc: "네트워크 점검이 완료됐습니다. Telnet 비활성화 및 SNMP v3 전환을 우선 조치하세요.", done: true },
    ],
    tip: "Telnet을 즉시 비활성화하고 SSH로 전환하세요. SNMP는 v3로 업그레이드가 필요합니다.",
  },
};

export const ALL_SCAN_TYPES = [
  { id: "port",    icon: "🔌", label: "포트 스캔",    desc: "위험 포트 / 개방 여부" },
  { id: "web",     icon: "🌐", label: "웹 취약점",    desc: "헤더 / 민감 경로" },
  { id: "ssl",     icon: "🔒", label: "SSL/TLS",      desc: "인증서 / 프로토콜" },
  { id: "db",      icon: "🗄",  label: "DB 보안",     desc: "포트 / 인증 설정" },
  { id: "network", icon: "📡", label: "네트워크",      desc: "SNMP / Telnet" },
];

// 환경별 색상 (자산 환경 표시용)
export const ENV_COLORS: Record<string, string> = {
  Production:  "#F87171",
  Staging:     "#FB923C",
  DR:          "#C084FC",
  Development: "#60A5FA",
};

// 로그 레벨별 색상
export const LOG_COLORS: Record<string, string> = {
  CRITICAL: "#F87171",
  HIGH:     "#FB923C",
  WARN:     "#E3B341",
  INFO:     "var(--c-text)" as any,
  DONE:     "#4ADE80",
  REPEAT:   "#C084FC",
  ERROR:    "#F87171",
  START:    "#818CF8",
  RUN:      "#60A5FA",
  WS:       "#34D399",
};
