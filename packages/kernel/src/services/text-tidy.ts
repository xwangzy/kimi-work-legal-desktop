/**
 * 写进成果之前对文字的两处机械整理（V56，真实任务评分）：
 * - 汉字与数字、字母之间的空格：中文公文不空这一格，留着在两端对齐时会被拉得很宽（V57 界面评审）。
 * - 代号两侧的空格：助手写“〔自然人·…〕 反对”，还原后成了“苗岚 反对”“找 祝砚舟 个人”。只在成句的文字里去，表头、签名栏这类短格不动。
 * - 起草用的段首标记〖回应 N〗：只在 Word 段首起登记作用，写进表格就是漏出来的内部记号。
 * - 工具的字段名和参数写法（scope、start=、calc.labor）：助手从工具结果里抄进清单，律师看不懂；有固定的中文说法，直接换掉，不为它再跑一轮。
 */
const TOKEN = "〔[^〔〕]{1,12}·[^〔〕]{1,16}〕";
const CJK = "[一-龥，。；：、！？）】”》]";
const AFTER = new RegExp(`(${TOKEN})[ \\u00a0](?=${CJK})`, "g");
const BEFORE = new RegExp(`([一-龥，。；：、！？（【“《])[ \\u00a0](?=${TOKEN})`, "g");
const MARK = /\s*〖回应[^〗]{0,40}〗\s*/g;

/**
 * 汉字与数字、字母之间的空格去掉。留着的三种：段首条款号后面的（“3.1 因本协议”）；日期、时刻后面的（“2026-04-16 收到”去掉就连成一串）；
 * 【】里的占位字样（系统按原字认它）。
 */
export function closeGaps(text: string): string {
  if (!/[ \u00a0]/.test(text)) return text;
  return text
    .split(/(【[^【】]*】)/)
    .map((x, i) =>
      i % 2 === 1
        ? x
        : x
            .replace(/(?<=[一-龥])[ \u00a0]+(?=[A-Za-z\d])/g, "")
            .replace(i === 0 ? /(?<=[A-Za-z\d%])(?<!\d[-/:：]\d{1,2})(?<!^\s*\d+(?:[.．]\d+)*)[ \u00a0]+(?=[一-龥])/gm : /(?<=[A-Za-z\d%])(?<!\d[-/:：]\d{1,2})[ \u00a0]+(?=[一-龥])/g, ""),
    )
    .join("");
}
/** 一段原话在这些文字里的实际写法：汉字与数字、字母之间有没有空格都算同一处；找不到、或有两种写法，返回 null。 */
export function asWritten(words: string, texts: readonly string[]): string | null {
  const bare = words.replace(/(?<=[一-龥])[ \u00a0]+(?=[A-Za-z\d])|(?<=[A-Za-z\d%])[ \u00a0]+(?=[一-龥])/g, "");
  if (!bare.trim() || !/[一-龥][A-Za-z\d]|[A-Za-z\d%][一-龥]/.test(bare)) return null;
  const re = new RegExp(bare.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/(?<=[一-龥])(?=[A-Za-z\d])|(?<=[A-Za-z\d%])(?=[一-龥])/g, "[ \\u00a0]*"), "g");
  const found = new Set(texts.flatMap((t) => t.match(re) ?? []));
  return found.size === 1 ? [...found][0]! : null;
}

/** 只在成句的文字里去；表头、签名栏这类短格不动。 */
export function tidyTokenSpaces(text: string): string {
  if (!/[，。；]/.test(text)) return text;
  return closeGaps(text.replace(AFTER, "$1").replace(BEFORE, "$1"));
}

const PLAIN: readonly (readonly [RegExp, string])[] = [
  [/(?<=[一-龥\d，。；：、）)”])\s*\bscope\b(?!\s*[A-Za-z])\s*(?:范围)?/g, "范围说明"],
  [/\bstart\s*[=＝]\s*(?=\d{4}[-年])/g, "起算日"],
  [/\b(?:end|due)\s*[=＝]\s*(?=\d{4}[-年])/g, "截止日"],
  [/[（(]\s*calc[._][a-z_]+\s*[)）]/g, ""],
  [/calc[._][a-z_]+\s*(?:工具)?(?:的)?(?:返回|输出|计算|核算)(?:的|值|结果)?/g, "计算结果"],
  [/(?:本)?工具(?:测算|复算|计算)(?=该|显示|结果|得|，|：|为)/g, "测算"],
  [/[（(]\s*已核原文\s*[)）]/g, ""],
  [/calc[._](?!exe\b|xlsx?\b)[a-z_]+/g, "计算表"],
  [/(?:按|依|以)工具返回(?:的|值|结果|为准)*/g, "按计算结果"],
  [/退位(?=测算|净额|口径|金额|方案)/g, "退一步"],
  [/供复核回链/g, "供核对"],
];
/** 工具字段名、参数写法换成律师看得懂的说法。 */
export function plainWords(text: string): string {
  if (!/scope|start|end|due|calc|工具返回|退位|回链/i.test(text)) return text;
  // 引号里是引用的原文（英文合同的 scope、邮件里的 start=），不动（V56，D-578）
  return text.split(/(“[^”]*”)/).map((x, i) => (i % 2 === 1 ? x : PLAIN.reduce((t, [re, to]) => t.replace(re, to), x))).join("");
}

/** 表格的一格：去掉段首标记，换掉工具字段名，再整理代号两侧的空格。 */
export const tidyCell = (text: string): string => tidyTokenSpaces(plainWords(text.includes("〖回应") ? text.replace(MARK, "") : text));
/** docx.render_report 整份生成时的各节：标题、段落与表格各格。没有改动的节原样返回。 */
export function tidySections<T extends { heading?: string; paragraphs?: string[]; table?: { columns?: unknown[]; rows?: unknown[][] } | null }>(sections: readonly T[]): T[] {
  const cell = (c: unknown): unknown => (typeof c === "string" ? tidyCell(c) : c);
  return sections.map((s) =>
    !s || typeof s !== "object"
      ? s
      : {
          ...s,
          ...(Array.isArray(s.paragraphs) ? { paragraphs: s.paragraphs.map((p) => (typeof p === "string" ? tidyParagraph(p) : p)) } : {}),
          ...(s.table && Array.isArray(s.table.rows) ? { table: { ...s.table, rows: s.table.rows.map((r) => (Array.isArray(r) ? r.map(cell) : r)) } } : {}),
        },
  );
}

/** Word 里的一段。 */
export const tidyParagraph = (text: string): string => tidyTokenSpaces(plainWords(text));
