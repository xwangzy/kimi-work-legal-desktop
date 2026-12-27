/**
 * 计划确认卡的折叠（V18 A6）：模型写的计划按节切开，卡片默认只露律师拍板要看的几节，其余“展开全文”。
 * 工作准则第 10 条要求提交审批的计划按四段写：怎么审、步骤、会交出什么、需要你决定的事。
 * 默认露：第一节（要做什么、怎么审）+ 标题里写“会交 / 交出 / 交付 / 成果”或“决定 / 需要你 / 先知道”的节；
 * 折起来的通常是“步骤”。认不出这类标题时退回“露前两节”。节的开头认：Markdown 标题（# …）、整行加粗（**…**）、中文序号（一、…）。
 * 不超过两节、或没有可折的节时不折叠。露出的节保持原文顺序。
 */

const HEADING = /^\s*(#{1,6}\s+\S|\*\*[^*\n]+\*\*\s*[:：]?\s*$|[一二三四五六七八九十]+、)/;
const KEEP_TITLE = /会交|交出|交付|成果|决定|需要你|先知道/;

export interface PlanSplit {
  /** 默认显示的部分（露出的各节，Markdown 原样，按原文顺序）。 */
  head: string;
  /** 折起来的各节标题（去掉 #、** 与冒号），用于“展开全文（还有 1 节：步骤）”；没有折叠时为空。 */
  restTitles: string[];
  /** 折起来的“步骤”一节里每一步的头一句：不展开也看得到分几步、做什么。 */
  steps: string[];
}
/** 这么短的计划一眼看得完，卡片上不折 */
export const SHORT_PLAN = 900;
const STEP = /^\s{0,3}\d{1,2}[.、)）]\s*(.+)$/;
const BULLET = /^\s{0,1}[-*•]\s+(.+)$/;
/** 太长的在最近一个逗号、顿号处收住，不断在半句上；前面没有能收的，再长一点也整句留着（V56 第九轮界面评审 T7）。 */
function shorten(t: string, max = 40): string {
  if (t.length <= max) return t;
  const cut = t.slice(0, max + 1);
  const at = Math.max(cut.lastIndexOf("，"), cut.lastIndexOf("、"));
  return at >= 8 ? `${t.slice(0, at)}…` : t.length <= max * 2 ? t : `${t.slice(0, max)}…`;
}
/** 一节里顶格的编号项，各取第一句（到冒号、句号、括号为止，约 40 字）。 */
export function stepLeads(body: string): string[] {
  const lines = body.split("\n");
  // 没编号、写成“- ”列表的步骤也认（V56 第六轮界面评审 P2）
  const re = lines.some((l) => STEP.test(l)) ? STEP : BULLET;
  return lines.flatMap((l) => {
    const m = re.exec(l);
    if (!m) return [];
    const t = m[1]!.replace(/\*\*|`/g, "").split(/[：:。；（(]/)[0]!.trim();
    return t ? [shorten(t)] : [];
  });
}

/**
 * 小标题前后各空一行、加粗：模型常把“二、步骤”紧贴着上一节的列表写，排版时并进了上一条，展开后看着像没有这一节（V56 第十轮界面评审）。
 */
export function airHeadings(text: string): string {
  let inFence = false;
  return text.replace(/\r\n?/g, "\n").split("\n").map((l) => {
    if (/^\s*```/.test(l)) inFence = !inFence;
    const t = l.trim();
    if (inFence || !/^(?:\*\*)?[一二三四五六七八九十]+、/.test(t) || t.length > 40 || /[。；;]$/.test(t)) return l;
    return `\n${/^\*\*.*\*\*$/.test(t) ? t : `**${t.replace(/\*\*/g, "")}**`}\n`;
  }).join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

export function splitPlan(text: string, keep = 2): PlanSplit {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  // 每节的起始行号；开头若有不在任何标题下的文字，算作第一节
  const starts: number[] = [];
  let inFence = false;
  lines.forEach((l, i) => {
    if (/^\s*```/.test(l)) inFence = !inFence;
    if (!inFence && HEADING.test(l)) starts.push(i);
  });
  if (starts.length === 0) return { head: text, restTitles: [], steps: [] };
  if (lines.slice(0, starts[0]).some((l) => l.trim())) starts.unshift(0);
  // 开头只有一行大标题的，并进后面那一节：不然露出来的“第一节”只有一个标题，最要紧的“怎么审”反而收着
  if (starts.length > 1 && HEADING.test(lines[starts[0]!]!) && lines.slice(starts[0]! + 1, starts[1]).every((l) => !l.trim())) starts.splice(1, 1);
  if (starts.length <= keep) return { head: text, restTitles: [], steps: [] };
  const sections = starts.map((s, k) => ({ title: titleOf(lines[s]!), body: lines.slice(s, starts[k + 1] ?? lines.length).join("\n").trimEnd() }));
  let shown = sections.map((s, k) => k === 0 || KEEP_TITLE.test(s.title));
  if (shown.filter(Boolean).length === 1) shown = sections.map((_, k) => k < keep);
  if (shown.every(Boolean)) return { head: text, restTitles: [], steps: [] };
  return {
    // 中间有收起来的节：露出的几节去掉“一、三、四、”这类编号，免得看着像缺了一节
    head: sections.filter((_, k) => shown[k]).map((s) => s.body.replace(/^(\s*(?:#{1,6}\s+)?(?:\*\*)?)[一二三四五六七八九十]+、\s*/, "$1")).join("\n\n"),
    restTitles: sections.filter((_, k) => !shown[k]).map((s) => s.title),
    steps: stepLeads(sections.find((s, k) => !shown[k] && /步骤|分几步|怎么做/.test(s.title))?.body ?? ""),
  };
}

function titleOf(line: string): string {
  return line
    .trim()
    .replace(/^#{1,6}\s+/, "")
    .replace(/\*\*/g, "")
    .replace(/[:：]\s*$/, "")
    .trim();
}
