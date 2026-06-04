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


/**
 * SQL 포맷터 — 결정적(deterministic) 토큰 파서.
 *
 * v3.26.0_hotfix_019 (2026-05-14) 본부장님 본질:
 *   AI 프롬프트로 포맷시키면 탭 들여쓰기 + 들여쓰기 불일치 ->
 *   소스분석기 통과 못 함. AI 는 비결정적이라 포맷 일관성 보장 불가.
 *   -> 포맷은 frontend 결정적 포맷터가 책임진다.
 *
 * 규칙:
 *   - 들여쓰기는 반드시 스페이스 2칸 (탭 절대 사용 안 함).
 *   - 괄호 종류 구분: '(' 다음이 SELECT 면 서브쿼리, 아니면 함수.
 *     . 서브쿼리 -> 안쪽 절을 한 단계 더(2 레벨) 들여쓰기.
 *     . 함수(MIN/TO_DATE/SUBSTR 등) -> 인자를 한 줄에 유지.
 *   - 절 구분 쉼표(SELECT 컬럼, FROM 인라인뷰)는 줄바꿈(leading comma).
 *   - 함수 인자 쉼표는 줄바꿈하지 않음.
 *   - SELECT/FROM/WHERE/GROUP BY/ORDER BY/AND/OR 등은 새 줄에서 시작.
 *   - 문자열 리터럴과 주석은 통째로 보존.
 */
export function formatSql(sql: string): string {
  if (!sql) return "";

  const UNIT = "  "; // 스페이스 2칸 — 탭 금지

  const tokenRe = /\/\*[\s\S]*?\*\/|--[^\n]*|'(?:[^']|'')*'|"(?:[^"]|"")*"|[(),]|[^\s(),]+/g;
  const cleaned = sql.replace(/\s+/g, " ").trim();
  const toks: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(cleaned)) !== null) toks.push(m[0]);

  const MAJOR_BLOCK = new Set(["SELECT", "FROM"]);
  const MAJOR_INLINE = new Set(["WHERE", "HAVING", "UNION", "MINUS", "INTERSECT"]);
  const CLImarkers = new Set(["GROUP", "ORDER", "START", "CONNECT"]);

  type Line = { indent: number; text: string };
  const lines: Line[] = [];
  let base = 0;             // 현재 절들의 기본 들여쓰기 레벨 (서브쿼리마다 +2)
  let cur = "";
  let curIndent = 0;
  const pstack: ("sub" | "fn")[] = [];
  const baseStack: number[] = [];
  let justKeyword = false;
  let leadComma = false;

  const flush = () => {
    if (cur.trim().length) lines.push({ indent: curIndent, text: cur.trim() });
    cur = "";
  };
  const newLine = (indent: number, init = "") => {
    flush();
    curIndent = indent;
    cur = init;
  };
  const add = (t: string) => {
    if (cur.length && !cur.endsWith(" ") && !cur.endsWith("(")) cur += " ";
    cur += t;
  };
  const peekNextWord = (idx: number): string =>
    idx + 1 < toks.length ? toks[idx + 1].toUpperCase() : "";

  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    const up = t.toUpperCase();
    const isComment = t.startsWith("/*") || t.startsWith("--");
    const isString = t.startsWith("'") || t.startsWith('"');

    if (justKeyword) {
      justKeyword = false;
      if (isComment) { add(t); flush(); continue; }
      flush();
    }

    if (isComment || isString) {
      if (leadComma) { cur = "," + t; leadComma = false; }
      else if (cur.length === 0) newLine(base + 1, t);
      else add(t);
      continue;
    }

    if (t === "(") {
      if (peekNextWord(i) === "SELECT") {
        // 서브쿼리: "(" 를 부모 절 내용 레벨에, 안쪽은 base+2
        if (leadComma) { cur = ","; leadComma = false; }
        cur += "(";              // ",(" 또는 "(" — glue
        curIndent = base + 1;
        flush();
        baseStack.push(base);
        base += 2;
        pstack.push("sub");
      } else {
        // 함수: 한 줄 유지
        if (leadComma) { cur = ","; leadComma = false; }
        if (cur.length && !cur.endsWith("(")) {
          cur = cur.replace(/ $/, "") + "(";
        } else {
          cur += "(";
        }
        pstack.push("fn");
      }
      continue;
    }
    if (t === ")") {
      const top = pstack.pop();
      if (top === "sub") {
        base = baseStack.pop() ?? 0;
        newLine(base + 1, ")");
      } else {
        cur = cur.replace(/ $/, "") + ")";
      }
      continue;
    }
    if (t === ",") {
      const top = pstack[pstack.length - 1];
      if (top === "fn") {
        cur = cur.replace(/ $/, "") + ", ";
      } else {
        newLine(base + 1);
        leadComma = true;
      }
      continue;
    }

    if (MAJOR_BLOCK.has(up)) {
      newLine(base, up);
      justKeyword = true;
      leadComma = false;
      continue;
    }
    if (MAJOR_INLINE.has(up) || CLImarkers.has(up)) {
      newLine(base, up);
      leadComma = false;
      continue;
    }
    if (up === "AND" || up === "OR") {
      newLine(base + 1, up);
      leadComma = false;
      continue;
    }

    if (leadComma) {
      cur = "," + t;
      leadComma = false;
    } else if (cur.length === 0) {
      newLine(base + 1, t);
    } else {
      add(t);
    }
  }
  flush();

  return lines
    .filter((l) => l.text.length)
    .map((l) => UNIT.repeat(Math.max(0, l.indent)) + l.text)
    .join("\n");
}
