/**
 * 材料里写着、成果里一次都没有出现的金额（V57 第八轮律师评审，D-920）。
 *
 * 货损起诉那件：保险单写着“免赔额 10,000 元”，保险公司按说该赔 140,000 元、只赔了 100,000 元，差的 40,000 元
 * 全部文件一个字没有。加盟审查那件：招商方“注册资本 100 万元、实缴 0 元”也没有人提。二十几件历次成果里各只有零到三处，
 * 点得准、不吵，所以由程序数出来交给独立复核逐个想，不另外问一次 AI，也不直接算成问题。纯函数。
 */
const AMOUNT = /(\d[\d,]*(?:\.\d+)?)\s*(万|亿)?元/g;
const SHOWN_MAX = 8;
/** 一份材料最多列几处：几十笔的流水不能把保险单上的免赔额挤掉（架构第七轮小项）。 */
const PER_FILE = 3;
const WEIGHTY = /免赔|限额|上限|注册资本|实缴|已付|未付|保证金|定金|押金|质保|扣/;
/** 再小的多半是邮费、工本费。 */
const FLOOR = 100;

const plain = (n: number): string => String(Math.round(n * 100) / 100);
const present = (all: string, v: number): boolean => {
  const forms = [plain(v), ...(v >= 10_000 ? [`${plain(v / 10_000)}万`] : []), ...(v >= 100_000_000 ? [`${plain(v / 100_000_000)}亿`] : [])];
  return forms.some((f) => new RegExp(`(?<![\\d.])${f.replace(".", "\\.")}(?:\\.0+)?(?![\\d.]*\\d)`).test(all));
};

export function unusedAmounts(materials: readonly { filename: string; text: string }[], outputs: readonly string[]): { file: string; quote: string; value: number }[] {
  const all = outputs.join("\n").replace(/[,，](?=\d{3}(?!\d))/g, "").replace(/\s+(?=万|亿)/g, "");
  const out: { file: string; quote: string; value: number }[] = [];
  for (const m of materials) {
    for (const x of m.text.matchAll(AMOUNT)) {
      const v = Number(x[1]!.replace(/,/g, "")) * (x[2] === "万" ? 10_000 : x[2] === "亿" ? 100_000_000 : 1);
      if (!Number.isFinite(v) || v < FLOOR || out.some((o) => o.value === v) || present(all, v)) continue;
      const from = Math.max(m.text.lastIndexOf("。", x.index), m.text.lastIndexOf("\n", x.index)) + 1;
      const end = m.text.slice(x.index).search(/[。\n]/);
      out.push({ file: m.filename, value: v, quote: m.text.slice(Math.max(from, x.index - 40), end < 0 ? undefined : Math.min(x.index + end, x.index + 50)).trim() });
    }
  }
  return out;
}

/** 给独立复核的一节。太多说明这份成果本来就只写一部分（一页说明、一张图），给前几处就够。 */
export function unusedAmountLines(materials: readonly { filename: string; text: string }[], outputs: readonly string[]): string[] {
  const rows = unusedAmounts(materials, outputs);
  const ranked = [...rows.filter((r) => WEIGHTY.test(r.quote)), ...rows.filter((r) => !WEIGHTY.test(r.quote))];
  const shown = ranked.filter((r, i) => ranked.slice(0, i).filter((x) => x.file === r.file).length < PER_FILE).slice(0, SHOWN_MAX);
  if (rows.length === 0 || outputs.every((t) => !t.trim())) return [];
  return [
    "",
    `=== 材料里写着、交付件和最终答复里一次都没有出现的金额（系统数出来的${rows.length > shown.length ? `，共 ${rows.length} 处，列 ${shown.length} 处` : ""}） ===`,
    "逐个想：它会不会改变委托人能拿多少、要付多少、还能向谁要（免赔额、没赔到的部分、对方已付的钱、注册资本实缴多少）。会的，按严重程度列成一条意见，写明该在哪里怎么用；用不上的不提，也不用解释。",
    ...shown.map((r) => `- 《${r.file}》：${r.quote}`),
  ];
}
