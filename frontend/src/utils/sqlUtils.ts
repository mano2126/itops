/**
 * SQL 유틸 — 본부장님 utils 그룹화 원칙.
 *
 * v3.25.8 - 쿼리 튜닝 화면 (DebugWorkspace, AdvisorWorkspace) 공통 사용.
 *
 * 기능:
 *   - normalizeSql: 공백 정규화, 대문자 키워드
 *   - simpleDiffLines: 원본/튜닝 SQL 라인 단위 비교 (간단)
 *   - extractKeywords: SQL 키워드 추출 (highlight용)
 */

const SQL_KEYWORDS = new Set([
  "SELECT", "FROM", "WHERE", "AND", "OR", "NOT", "IN", "EXISTS", "LIKE",
  "GROUP", "BY", "HAVING", "ORDER", "ASC", "DESC", "LIMIT", "OFFSET",
  "INSERT", "INTO", "VALUES", "UPDATE", "SET", "DELETE",
  "JOIN", "INNER", "LEFT", "RIGHT", "OUTER", "FULL", "ON", "USING",
  "CASE", "WHEN", "THEN", "ELSE", "END",
  "UNION", "ALL", "DISTINCT",
  "CREATE", "ALTER", "DROP", "TABLE", "INDEX", "VIEW",
  "AS", "WITH", "OVER", "PARTITION", "ROW_NUMBER", "RANK",
  "NULL", "IS", "BETWEEN",
]);

/**
 * SQL 정규화 - 공백 압축 + 라인별 분할.
 * 단순 diff 비교용. 의미론적 정규화는 아님.
 */
export function normalizeSql(sql: string): string {
  if (!sql) return "";
  return sql
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n/g, "\n")
    .trim();
}

/**
 * 간단 라인 diff - 원본 vs 튜닝 SQL.
 * 본격 LCS 알고리즘 없이, 정규화 후 라인별 비교.
 * 더 정밀한 diff는 향후 jsdiff 라이브러리 도입 시 교체.
 */
export interface DiffLine {
  type: "same" | "removed" | "added";
  text: string;
  lineNo: number;
}

export function simpleDiffLines(
  original: string,
  tuned: string,
): { left: DiffLine[]; right: DiffLine[] } {
  const a = normalizeSql(original).split("\n");
  const b = normalizeSql(tuned).split("\n");

  // 간단한 LCS 비슷한 그리디 (라인 수 적을 때 충분)
  const left: DiffLine[] = [];
  const right: DiffLine[] = [];
  let i = 0,
    j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i].trim() === b[j].trim()) {
      left.push({ type: "same", text: a[i], lineNo: i + 1 });
      right.push({ type: "same", text: b[j], lineNo: j + 1 });
      i++;
      j++;
    } else {
      // 다음 5라인 안에서 매칭 시도
      let foundInB = -1;
      if (i < a.length) {
        for (let k = j; k < Math.min(b.length, j + 5); k++) {
          if (a[i].trim() === b[k].trim()) {
            foundInB = k;
            break;
          }
        }
      }
      let foundInA = -1;
      if (j < b.length) {
        for (let k = i; k < Math.min(a.length, i + 5); k++) {
          if (b[j].trim() === a[k].trim()) {
            foundInA = k;
            break;
          }
        }
      }

      if (foundInB >= 0 && (foundInA < 0 || foundInB - j <= foundInA - i)) {
        // b 쪽에 추가된 라인들 (j ~ foundInB-1)
        while (j < foundInB) {
          right.push({ type: "added", text: b[j], lineNo: j + 1 });
          left.push({ type: "same", text: "", lineNo: 0 });
          j++;
        }
      } else if (foundInA >= 0) {
        while (i < foundInA) {
          left.push({ type: "removed", text: a[i], lineNo: i + 1 });
          right.push({ type: "same", text: "", lineNo: 0 });
          i++;
        }
      } else {
        // 매칭 못 찾음 - 양쪽 한 줄씩 다른 것으로
        if (i < a.length) {
          left.push({ type: "removed", text: a[i], lineNo: i + 1 });
          i++;
        } else {
          left.push({ type: "same", text: "", lineNo: 0 });
        }
        if (j < b.length) {
          right.push({ type: "added", text: b[j], lineNo: j + 1 });
          j++;
        } else {
          right.push({ type: "same", text: "", lineNo: 0 });
        }
      }
    }
  }
  return { left, right };
}

/**
 * SQL 키워드 highlight - 라인 텍스트를 키워드 / 일반 단어로 분리.
 * pre 안에서 <span> 으로 감싸기 위함.
 */
export interface Token {
  text: string;
  isKeyword: boolean;
}

export function tokenizeSql(line: string): Token[] {
  if (!line) return [];
  const tokens: Token[] = [];
  // 공백/구두점으로 분리하되 분리자도 보존
  const parts = line.split(/(\s+|[(),;])/);
  for (const p of parts) {
    if (!p) continue;
    const upper = p.toUpperCase();
    if (SQL_KEYWORDS.has(upper)) {
      tokens.push({ text: p, isKeyword: true });
    } else {
      tokens.push({ text: p, isKeyword: false });
    }
  }
  return tokens;
}

/**
 * 이슈 ID → 한국어 라벨/색상.
 */
export const ISSUE_LABELS: Record<string, { label: string; color: string; short: string }> = {
  SLOW_QUERY:              { label: "느린 쿼리",            short: "느림",   color: "rgb(220 38 38)" },
  FULL_SCAN:               { label: "WHERE 누락 SELECT",    short: "FullScan", color: "rgb(217 119 6)" },
  NO_WHERE_DML:            { label: "WHERE 누락 DML",       short: "NoWhereDML", color: "rgb(220 38 38)" },
  IMPLICIT_CONVERT:        { label: "비-sargable 함수",      short: "Func",   color: "rgb(217 119 6)" },
  LIKE_LEADING_WILDCARD:   { label: "선행 와일드카드",       short: "%LIKE",  color: "rgb(217 119 6)" },
  SELECT_STAR:             { label: "SELECT *",              short: "SEL*",   color: "rgb(37 99 235)" },
  MULTI_OR_5PLUS:          { label: "OR 5개+",               short: "OR5+",   color: "rgb(217 119 6)" },
  IN_LARGE_LIST_100PLUS:   { label: "IN 100개+",             short: "IN100+", color: "rgb(217 119 6)" },
  SUBQUERY_IN_SELECT:      { label: "SELECT 서브쿼리",       short: "SubSel", color: "rgb(37 99 235)" },
  MULTI_TABLE_JOIN_4PLUS:  { label: "JOIN 4개+",             short: "J4+",    color: "rgb(37 99 235)" },
};

export function severityColor(sev: string | null | undefined): string {
  if (sev === "critical") return "rgb(220 38 38)";
  if (sev === "warning") return "rgb(217 119 6)";
  if (sev === "info") return "rgb(37 99 235)";
  return "rgb(100 116 139)";
}

export function severityLabel(sev: string | null | undefined): string {
  if (sev === "critical") return "심각";
  if (sev === "warning") return "경고";
  if (sev === "info") return "참고";
  return "-";
}
