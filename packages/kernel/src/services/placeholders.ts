/**
 * 交付件里的待补占位（第 28 批，偏离 D-154 的回归项）：文书方法改为“信息不全照样出草稿”，缺项写【待填】、未经律师确认的事实标【待确认】、
 * 金额写【金额待测算确认】……这些占位不能随签发版发出——复核页列出个数，签发须律师勾选“已知悉，发出前补齐”（与材料缺口同一做法）。
 * 认【】里带“待”字的短占位（≤ 24 字）、“【待”开头的不论多长（长的多半写着要核什么、看哪份内部文件，更不能发出去）、写着“待核、待确认、待补、待填、待查”的不论多长和“（原文待核）”一类括注，不认正文里的普通方括号。补齐以前导出不了对外版。
 * 空着的【】不算：合同范本里留给双方签约时填的就是它；要交给对方、裁判机构的文书里有的，导出页提一句。纯函数。
 */
const PLACEHOLDER = /【\s*待[^】\n]*】|【[^】\n]*(?:待核|待确认|待补|待填|待查)[^】\n]*】|【\s*核[：:][^】\n]*】|【[^】\n]{0,24}待[^】\n]{0,24}】/g;
/** 括注里写给自己人看的话：“（原文待核）”“（法规库未收录）”。交出去的文书里不能有。 */
const NOTE = /[（(]\s*(?:待核|待确认|待补|待填|待查)[^（）()\n]*[）)]|[（(][^（）()\n]{0,16}(?:待核|待确认|待补|待填|待查|未核对|库未收录)[^（）()\n]{0,16}[）)]/g;

/** 按先后列出；括注里套着的【待填】只算外面那一处（“（受移送法院全称：【待填】）”是一个空，不是两个）。 */
function marksIn(text: string): RegExpExecArray[] {
  const notes = [...text.matchAll(NOTE)];
  const inner = [...text.matchAll(PLACEHOLDER)].filter((m) => !notes.some((n) => m.index > n.index && m.index < n.index + n[0].length));
  return [...notes, ...inner].sort((x, y) => x.index - y.index);
}

/** 当事人栏里的一行：栏目名在冒号前 */
const LABEL = /^\s*([^：:。]{2,40})[：:]\s*(.*)$/s;
/** 说的是谁的住所、证件号……自己不是一个人：往上越过它们去找这是谁的 */
const FIELD = /^(?:(?:通讯|通信|经常|户籍|注册|送达|联系|办公|实际)?(?:住所|住址|地址|居住地|营业地)|(?:统一社会)?信用代码|(?:居民)?身份证|公民身份|证件|法定代表人|负责人|授权代|联系|电话|手机|电子邮|邮箱|邮编|邮政|传真|开户|账[号户]|户名|收款|性别|民族|出生|国籍|职[务业]|工作单位|微信|受送达|(?:签署|签订|签字)?(?:日期|地点))/;
const WHO = /(?:人|方|告|单位|配偶|律师|股东|公司)[一二三四五六七八九十\d]*$/;
const noBrackets = (t: string): string => t.replace(/[（(][^（）()]*[）)]/g, "").replace(/\s+/g, "");
export interface Blank {
  block: string | null;
  block_no: number | null;
  mark: string;
  /** 前面半句，好认出在哪 */
  near: string;
  /** 当事人栏里单独一行的：是哪一方的（“乙方一 荀伯衡”）；认不出的不写 */
  whose?: string;
  /** 认不出是哪一方的：上一行原文 */
  above?: string;
  /** 在表格里的：哪一行、哪一列（“第 3 行‘银行回单’的‘页数’”）；只写“第 84 段”看不出是哪份证据的 */
  cell?: string;
}
/** 表格里的一格：那一行开头的字和这一列的表头。 */
export function cellNames(blocks: readonly { text: string; cell?: { table: number; row: number; col: number } | null }[]): (string | null)[] {
  const at = new Map<string, string>();
  for (const b of blocks) if (b.cell) at.set(`${b.cell.table}/${b.cell.row}/${b.cell.col}`, `${at.get(`${b.cell.table}/${b.cell.row}/${b.cell.col}`) ?? ""}${b.text}`.replace(/\s+/g, " ").trim());
  const clip = (t: string, n: number): string => ([...t].length > n ? `${[...t].slice(0, n).join("")}…` : t);
  return blocks.map((b) => {
    if (!b.cell) return null;
    const { table, row, col } = b.cell;
    const cells = [1, 2, 3].filter((c) => c !== col).map((c) => at.get(`${table}/${row}/${c}`) ?? "").filter((t) => t && !/^【[^】]*】$/.test(t));
    const no = /^\d{1,3}$/.test(cells[0] ?? "") ? cells.shift()! : null;
    // 列名只是“内容”“填写”的，说了等于没说
    const head = row > 1 ? (at.get(`${table}/1/${col}`) ?? "").replace(/^(?:内容|具体内容|填写内容|填写|信息|详情|说明)$/, "") : "";
    const who = `${no ? `第 ${no} 项` : ""}${cells[0] ? `“${clip(cells[0], 16)}”` : ""}`;
    return who || head ? `${who}${who && head ? "的" : ""}${head ? `“${clip(head, 12)}”` : ""}` : null;
  });
}
/** 逐处列出还没补完的空，跟着段落走。“第几项回应方式待定”另有一项检查，这里不重复。 */
export function blanksIn(blocks: readonly { key: string | null; no: number | null; text: string }[], cells: readonly (string | null)[] = []): Blank[] {
  /**
   * 当事人栏里单独一行的“住所：”：往上越过别的栏目，第一个不是栏目的就是这一方（第十一轮界面评审小毛病 7）。
   * “乙方一（保证人）”“乙方配偶（……）”“出具人”都算换了一个人：律师照这张清单去要材料，写错了就要错人（V57 第六轮界面评审必改 4）。
   * 认不出是谁的不猜，只给上一行原文；中间隔了别的话的，不是当事人栏里的。
   */
  const whose = (i: number): Pick<Blank, "whose" | "above"> => {
    const field = LABEL.exec(blocks[i]!.text)?.[1]?.trim() ?? "";
    if (!FIELD.test(field) || /^(?:日期|地点)$/.test(field)) return {};
    for (let k = i - 1; k >= Math.max(0, i - 8); k--) {
      const m = LABEL.exec(blocks[k]!.text);
      if (!m) return {};
      if (FIELD.test(m[1]!.trim())) continue;
      const [who, name] = [noBrackets(m[1]!), m[2]!.split(/[，。；,;]|[（(]/)[0]!.trim()];
      // 一行里并排写着两方的签章栏，分不出下一行是谁的
      const known = WHO.test(who) && !/[：:]/.test(m[2]!.replace(/【[^】]*】/g, "").split(/[，。；,;]/)[0]!);
      return known ? { whose: `${who}${name && !/^【|^[_\s]*$/.test(name) ? ` ${name.slice(0, 24)}` : ""}` } : { above: blocks[k]!.text.replace(/\s+/g, " ").trim().slice(0, 30) };
    }
    return {};
  };
  return blocks.flatMap((b, i) =>
    marksIn(b.text)
      .filter((m) => !/^【第\s*\d+\s*项/.test(m[0]))
      .map((m) => ({ block: b.key, block_no: b.no, mark: m[0], near: b.text.slice(Math.max(0, m.index - 60), m.index).replace(/\s+/g, " ").trim(), ...whose(i), ...(cells[i] ? { cell: cells[i]! } : {}) })),
  );
}

/** 空着的【】有几处。 */
export const emptySlots = (text: string): number => (text.match(/【\s*】/g) ?? []).length;

export function placeholdersOf(text: string): { total: number; kinds: { text: string; n: number }[] } {
  const counts = new Map<string, number>();
  for (const m of marksIn(text)) counts.set(m[0], (counts.get(m[0]) ?? 0) + 1);
  const kinds = [...counts].map(([t, n]) => ({ text: t, n })).sort((a, b) => b.n - a.n).slice(0, 8);
  return { total: [...counts.values()].reduce((a, b) => a + b, 0), kinds };
}
