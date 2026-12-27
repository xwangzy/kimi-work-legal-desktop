/**
 * 计划里“需要你决定的事”一节，在计划卡上逐条定（V56 第八轮界面评审 S9，D-624）。
 *
 * 律师不写的，按计划里的建议办；写了的，同意计划时一并带回去。认不出这一节、或里面没有逐条列的，计划照旧整段显示。纯函数。
 */
export interface PlanDecision {
  /** 要他定的那一条，去掉编号、加粗和末尾的建议 */
  ask: string;
  /** 助手的建议；没写为空 */
  advice: string;
}

const HEAD = /^\s*(?:#{1,6}\s+|\*\*|[一二三四五六七八九十]+、)/;
const TITLE = /需要(?:你|您|律师)(?:来)?(?:决定|拍板|确定|定)/;
const ITEM = /^\s{0,3}(?:\d{1,2}[.、)）]|[-*•])\s*(.+)$/;

export function planDecisions(plan: string): { items: PlanDecision[]; rest: string } {
  const lines = plan.replace(/\r\n?/g, "\n").split("\n");
  const at = lines.findIndex((l) => HEAD.test(l) && TITLE.test(l) && l.trim().length <= 24);
  if (at < 0) return { items: [], rest: plan };
  let end = lines.findIndex((l, i) => i > at && HEAD.test(l) && !ITEM.test(l) && l.trim().length <= 24);
  if (end < 0) end = lines.length;
  const raw: string[] = [];
  let loose = false;
  for (const l of lines.slice(at + 1, end)) {
    const m = ITEM.exec(l);
    if (m) raw.push(m[1]!);
    else if (l.trim()) {
      if (raw.length === 0) loose = true;
      else raw[raw.length - 1] += ` ${l.trim()}`;
    }
  }
  // 一条都没逐条写，或开头另有一段话的：不拆，照原样给他看
  if (raw.length === 0 || loose || raw.length > 12) return { items: [], rest: plan };
  const items = raw.map((r): PlanDecision => {
    const t = r.replace(/\*\*/g, "").replace(/\s+/g, " ").trim();
    const m = /[（(]?(?:我的?)?建议(?:是)?\s*[:：]?\s*([^]*)$/.exec(t);
    const advice = m ? m[1]!.replace(/[）)]\s*$/, "").replace(/[。；;]\s*$/, "").trim() : "";
    return advice ? { ask: t.slice(0, m!.index).replace(/[，,；;：:\s]+$/, "").trim() || t, advice } : { ask: t, advice: "" };
  });
  return { items, rest: [...lines.slice(0, at), ...lines.slice(end)].join("\n").trimEnd() };
}

/** 同意计划时带回去的话：只带他另外写了的；都没写就是空，按建议办。 */
export function decidedWords(items: readonly PlanDecision[], words: Readonly<Record<number, string>>): string {
  return items
    .flatMap((it, i) => {
      const w = (words[i] ?? "").trim();
      return w ? [`- ${it.ask.length > 160 ? `${it.ask.slice(0, 159)}…` : it.ask}\n  律师定：${w}`] : [];
    })
    .join("\n");
}
