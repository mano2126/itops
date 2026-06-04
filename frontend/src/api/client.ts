import axios from "axios";

const api = axios.create({
  baseURL: "/api",
  timeout: 30000,
});

// 요청 인터셉터: JWT 자동 첨부 + 모든 GET에 cache 차단 헤더
api.interceptors.request.use((config) => {
  const token = localStorage.getItem("token");
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  // v0.95 - 다른 파일 업로드 후 같은 데이터 보이는 문제 방지
  // 모든 GET 요청에 no-cache 헤더 강제
  if ((config.method || "get").toLowerCase() === "get") {
    config.headers["Cache-Control"] = "no-cache, no-store, must-revalidate";
    config.headers["Pragma"] = "no-cache";
    config.headers["Expires"] = "0";
  }
  // v3.12 - 디버그 로그 API는 큰 파일 처리로 시간이 오래 걸릴 수 있음
  // /debug-logs/* 경로는 자동으로 5분 timeout (개별 호출에서 안 적어도 안전)
  // v3.22.2 - /data-models/* 의 import도 14만 row 처리에 시간 소요 → 5분
  // v3.24.3 - /debug-logs POST (업로드)는 230MB+ 파일 처리에 시간 더 걸림 → 15분
  // v3.26.0_hotfix_024 - /query-tuning/* 은 AI(LLM) 튜닝 호출.
  //   7B 모델이 인라인뷰 多 무거운 쿼리를 튜닝하면 1~3분 소요.
  //   30초 기본 timeout 으로는 "튜닝 요청 실패" → 5분으로 연장.
  if (!config.timeout || config.timeout === 30000) {
    const url = config.url || "";
    const method = (config.method || "get").toLowerCase();
    const isDebugLog = url.startsWith("/debug-logs") || url.includes("/debug-logs");
    const isDataModel = url.startsWith("/data-models") || url.includes("/data-models");
    const isQueryTuning = url.startsWith("/query-tuning") || url.includes("/query-tuning");

    if (isDebugLog && method === "post") {
      // 업로드 + 파싱 + DB 저장 = 5분 이상 가능 (230MB+ 압축)
      config.timeout = 15 * 60 * 1000;  // 15분
    } else if (isDebugLog) {
      config.timeout = 300000;  // 5분
    } else if (isDataModel) {
      config.timeout = 300000;  // 5분
    } else if (isQueryTuning) {
      // AI 튜닝 - 7B 가 긴 SQL 출력에 분 단위 소요
      config.timeout = 300000;  // 5분
    }
  }
  return config;
});

// 응답 인터셉터: 401이면 자동 로그아웃
api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response?.status === 401) {
      const path = window.location.pathname;
      if (!path.startsWith("/login")) {
        localStorage.removeItem("token");
        localStorage.removeItem("user");
        window.location.href = "/login";
      }
    }
    return Promise.reject(error);
  }
);

export default api;
