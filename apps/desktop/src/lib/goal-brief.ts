/**
 * 任务说明的排版（第 55 批）：场景卡拼出来的任务说明是一长段（“请起草民事起诉状。诉讼请求：1. …；2. …。拟受理法院：…。”），
 * 原先收在“任务说明”折叠里、点开是一只灰色气泡，折叠时什么都看不到。这里把它拆成行：
 *  - 第一句是“做什么”（作折叠时的预览）；
 *  - “标签：内容”形态的句子拆成两列（标签至多 14 字，避免把正文里带冒号的长句误拆）；
 *  - 其余原样成行。
 * 只做排版，不改一个字；纯函数。
 */
export interface GoalRow {
  /** 有标签的行（“拟受理法院：某某法院”）；没有标签的是整行文字。 */
  label?: string;
  text: string;
  /** 逐项内容（“1. …；2. …”拆开）；有它时 text 为空。 */
  items?: string[];
}

// 标签：2～14 个不含标点的字，后面可以带一个括注（“诉讼请求（按我列的顺序与取舍写）”——括注是写给助手的话，显示时去掉）
const LABELED = /^([^：:。；，,（(\s][^：:。；，,（(]{1,13}(?:（[^）]{1,24}）)?)[：:]\s*(.+)$/s;

/** “1. 甲；2. 乙；3. 丙”拆成三项；不是这种写法返回 null。 */
function splitNumbered(text: string): string[] | null {
  const parts = text.split(/(?:^|；)\s*(?=\d{1,2}\.\s)/).map((x) => x.trim()).filter(Boolean);
  if (parts.length < 2 || !parts.every((p) => /^\d{1,2}\.\s/.test(p))) return null;
  return parts.map((p) => p.replace(/^\d{1,2}\.\s*/, "").replace(/[。；]+$/, ""));
}

/**
 * 气泡里只留他说的、他填的：系统替他补的交代（读者口径、案情说明在哪份材料里）不显示成他的话（V57 第四轮界面评审必改 4）。
 * 案情已经照原文显示在上面的（said），卡片自己那句“请起草……”也不再重复。发给 AI 的全文在“数据去向”里看得到。
 */
export function ownWords(goal: string, said = false): string {
  return goal
    .split(/\n+/)
    .filter((l) => !l.startsWith("读者是本公司的业务部门与管理层") && !(said && /见材料《案情说明（律师口述）/.test(l)))
    .map((l) => (said ? l.replace(/^请起草[^。；]{0,40}。?$/, "") : l))
    .filter((l) => l.trim())
    .join("\n");
}

/** 事项里的抽屉：说的那件事，用他自己的话写；卡片拼出来的话只取填的内容。 */
export const saidText = (goal: string, card?: string): string => goalRows(ownWords(goal), card).map((r) => (r.items ? `${r.label}：${r.items.join("；")}` : r.label ? `${r.label}：${r.text}` : r.text)).join("\n");

/**
 * 卡片的引子，不是他说的：接在他的话前面读成“请答复以下问题 请写一份……”（V57 第五轮界面评审小项）。
 * 凡是卡片说明以“……：”开头、后面整段就是他打的字的，都在这里；漏一种，v57-ux7 用例会报出来。
 */
const LEAD = /^(?:请(?:答复|回答)(?:以下|下列)问题|请为劳动者梳理应主张的全部仲裁请求、时效与证据|请就以下问题出具正式的法律意见书（Word），签署栏留空|请就以下履约问题梳理履约事实与依据，并起草函件|请做类案比对|研究问题)：/;

/** card 是卡片的说明模板（“请答复以下问题：{question}。业务背景：{background}。”）：照它分得清哪一段是他打的字、哪几段是后面几格填的。 */
export function goalRows(goal0: string, card = ""): GoalRow[] {
  const rows: GoalRow[] = [];
  let goal = goal0;
  if (LEAD.test(goal)) {
    // 他打的那段整段照放，不按句号、冒号拆
    goal = goal.replace(LEAD, "");
    const next = /^[^{}]*\{\w+\}。?([^{}]+：)\{/.exec(card)?.[1];
    const at = next ? goal.lastIndexOf(next) : -1;
    const own = (at >= 0 ? goal.slice(0, at) : goal).trim();
    for (const l of own.split(/\n+/)) rows.push({ text: l.slice(0, -1).includes("。") ? l : l.replace(/。$/, "") });
    goal = at >= 0 ? goal.slice(at) : "";
  }
  for (const line of goal.split(/\n+/)) {
    // 逐项请求里的“；”不能当句界：先按句号拆
    for (const seg of line.split(/(?<=。)/)) {
      const s = seg.trim();
      if (!s) continue;
      const m = LABELED.exec(s);
      if (m) {
        const body = m[2]!.trim();
        const items = splitNumbered(body);
        // 标签里的括注（“诉讼请求（按我列的顺序与取舍写）”）是写给助手的话，显示时只留标签本身
        const label = m[1]!.replace(/（[^）]*）$/, "").trim();
        rows.push(items ? { label, text: "", items } : { label, text: body.replace(/。$/, "") });
      } else rows.push({ text: s });
    }
  }
  return rows;
}

