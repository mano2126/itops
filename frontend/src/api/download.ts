import api from "./client";

/**
 * 엑셀 다운로드 공통 함수.
 *
 * 백엔드가 RFC 5987 형식으로 한글 파일명을 보내주면 그대로 사용.
 * 그 외엔 fallback 파일명 사용.
 */
export async function downloadExcel(
  url: string,
  params?: Record<string, any>,
  fallbackName: string = "download.xlsx"
): Promise<void> {
  const response = await api.get(url, {
    params,
    responseType: "blob",
  });

  // 파일명 추출
  const cd = response.headers["content-disposition"] || "";
  let filename = fallbackName;

  // RFC 5987: filename*=UTF-8''<percent-encoded>
  const m1 = cd.match(/filename\*=UTF-8''([^;]+)/i);
  if (m1) {
    try {
      filename = decodeURIComponent(m1[1].trim());
    } catch {
      filename = m1[1].trim();
    }
  } else {
    // 일반 filename="..."
    const m2 = cd.match(/filename="?([^";]+)"?/i);
    if (m2) filename = m2[1].trim();
  }

  // 다운로드 트리거
  const blob = new Blob([response.data], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  // 약간 지연 후 URL 해제
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
