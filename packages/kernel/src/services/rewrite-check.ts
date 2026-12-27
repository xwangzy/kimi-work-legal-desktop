/**
 * 改稿时丢了多少原来的话（V55，D-472）。
 *
 * 独立出题的第四张卡：复核只点了几处，修改轮一开始会话上下文被自动压缩，助手手上没有正文，就把整份答辩书重写了一遍——
 * 丢了“不代表答辩人认可应付赔偿金”等几句，回看只核被点名的几条，判“已落实”，最终答复也没说。
 * 所以：修改轮整份重出时与现稿逐句比，丢得多的退回；改完以后复核没点名、却不见了的句子列给律师。
 */
import type { BlobStore } from "../blobs.ts";
import type { KernelDb } from "../db.ts";
import { DomainError } from "@zr-legal/domain";
import { sectionsOfDocx } from "../tools/tools/edit-draft.ts";
import { inReviewFix } from "./draft-parts.ts";

const flat = (t: string): string => t.replace(/[\s，。；：、“”"'（）()《》〔〕\[\]]/g, "");
const grams = (t: string): Set<string> => {
  const s = flat(t);
  const out = new Set<string>();
  for (let i = 0; i + 1 < s.length; i++) out.add(s.slice(i, i + 2));
  return out;
};
/** 断句：句号后面的右引号、右括号、“（证据四）”跟着上一句走——切到下一句开头，复核会以为是改稿时写坏的（V56 真实任务）。 */
const CUT = /(?<=[。；！？\n][”’」』）)]*(?:[（(](?:证据|见|详见|附件)[^（）()]{0,24}[）)])*)(?![”’」』）)]|[（(](?:证据|见|详见|附件))/;
const openOf = (t: string): number => (t.match(/[（(]/g) ?? []).length - (t.match(/[）)]/g) ?? []).length;
/**
 * 括号里的“；”“。”不断句（V56 第九轮走查）：“1 月 14 日前（不当然因异议顺延；以法院书面通知为准，需延期的在该日前正式申请）”切成两截，
 * 修改轮的核对把两截各判一条“读不通”，白改一轮，还列成两条没落实的“必须改”。括号到段末都没有合上的，照原来的切。
 */
export function cutSentences(p: string): string[] {
  const out: string[] = [];
  const parts = p.split(CUT);
  for (let i = 0; i < parts.length; i++) {
    let t = parts[i]!;
    let j = i;
    while (openOf(t) > 0 && j + 1 < parts.length) t += parts[++j]!;
    if (j > i && openOf(t) <= 0) i = j;
    else t = parts[i]!;
    out.push(t);
  }
  return out;
}
const sentencesOf = (paras: readonly string[]): string[] => paras.flatMap(cutSentences).map((s) => s.trim()).filter((s) => flat(s).length >= 14);

/** 片段 a 有多少出现在 b 里（按相邻两字算，0～1）。 */
export function heldIn(a: string, b: string): number {
  const ga = grams(a);
  if (ga.size === 0) return 1;
  const gb = grams(b);
  let n = 0;
  for (const g of ga) if (gb.has(g)) n++;
  return n / ga.size;
}

/** before 里有、after 里哪一段都找不到大半的句子。 */
export function lostSentences(before: readonly string[], after: readonly string[], keep = 0.6): { lost: string[]; total: number } {
  const all = sentencesOf(before);
  const segs = after.filter((p) => flat(p).length >= 6).map(grams);
  const lost = all.filter((s) => {
    const g = grams(s);
    return !segs.some((b) => [...g].filter((x) => b.has(x)).length >= g.size * keep);
  });
  return { lost, total: all.length };
}

/**
 * 整份重出丢得太多：四句起就退回。原先还要求超过两成，V56 真实答辩状 126 句丢了 24 句（19%）正好放过，
 * 丢的是违约金调减、免租期租金、重复受偿的整段论证。要删的话用 docx.edit_draft 逐处删，不受这里限制。
 */
export const tooMuchLost = (r: { lost: readonly string[]; total: number }): boolean => r.lost.length >= 4;

const CN_DIGIT: Record<string, number> = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
/** 中文数字读成数（“一百二十万”→1200000）；读不出返回 null。 */
export function readCnNumber(t: string): number | null {
  let total = 0;
  let part = 0;
  let digit = 0;
  for (const c of t) {
    if (c in CN_DIGIT) digit = CN_DIGIT[c]!;
    else if (c === "十" || c === "百" || c === "千") {
      part += (digit || 1) * (c === "十" ? 10 : c === "百" ? 100 : 1000);
      digit = 0;
    } else if (c === "万" || c === "亿") {
      // “一亿二千万”：万只乘它前面那一截，亿乘前面全部
      total = c === "万" ? total + (part + digit) * 10_000 : (total + part + digit) * 100_000_000;
      part = digit = 0;
    } else return null;
  }
  return total + part + digit;
}
/** 金额统一成阿拉伯数字的“元”：“一百二十万元”“120 万元”“1,200,000 元”是同一个数。 */
const plainNumbers = (t: string): string =>
  t
    .replace(/(\d)[,，](?=\d{3})/g, "$1")
    .replace(/[零〇一二两三四五六七八九十百千万亿]{2,}(?=元)/g, (m) => String(readCnNumber(m) ?? m))
    .replace(/(\d+(?:\.\d+)?)\s*(万|亿)\s*元/g, (_, n: string, u: string) => `${Math.round(Number(n) * (u === "万" ? 10_000 : 100_000_000) * 100) / 100}元`);

/** 一句话里的日期、金额、个月数、证据编号以外的关键数。 */
const figuresOf = (t: string): string[] => [...new Set([...t.replace(/(\d)[,，](?=\d{3})/g, "$1").matchAll(/(?:\d{4}年)?\d{1,2}月\d{1,2}日|(?<![\d.])\d+(?:\.\d+)?\s*(?:元|个月|天|日|%|％)/g)].map((m) => m[0].replace(/\s/g, "").replace(/(\.\d*?)0+(?=\D)/, "$1").replace(/\.(?=\D)/, "")))];

export interface ChangedFigure {
  was: string;
  now: string;
  from: string[];
  to: string[];
}

/** 改稿前后是同一句话（大半相同）、里面的日期或金额却变了的：逐处列出改前改后（D-480）。 */
export function changedFigures(before: readonly string[], after: readonly string[]): ChangedFigure[] {
  // 每句只拆一次、没写数的新句不比：两万多字的稿子比一次原来要四百多毫秒，争点页、修改轮、复核都在用
  const olds = sentencesOf(before).map((o) => ({ o, g: grams(o) }));
  const kept = new Set(olds.map((x) => flat(x.o)));
  const out: ChangedFigure[] = [];
  for (const now of sentencesOf(after)) {
    const b = figuresOf(now);
    if (b.length === 0 || kept.has(flat(now))) continue;
    const g = grams(now);
    let best: { o: string; n: number } | null = null;
    for (const x of olds) {
      // 长短差得多的不会是同一句：两边都要有六成在对方里
      if (Math.min(x.g.size, g.size) < 0.6 * Math.max(x.g.size, g.size)) continue;
      let n = 0;
      for (const w of g) if (x.g.has(w)) n++;
      const share = n / Math.max(x.g.size, g.size);
      if (share > (best?.n ?? 0)) best = { o: x.o, n: share };
    }
    if (!best || best.n < 0.6) continue;
    const a = figuresOf(best.o);
    // “2026年7月6日”写成“7月6日”是同一天，不算换了日子（V56 第七轮界面评审）
    const same = (x: string, y: string): boolean => x === y || (/日$/.test(x) && /日$/.test(y) && (x.endsWith(`年${y}`) || y.endsWith(`年${x}`)));
    const from = a.filter((x) => !b.some((y) => same(x, y)));
    const to = b.filter((x) => !a.some((y) => same(x, y)));
    if (from.length > 0 && to.length > 0) out.push({ was: best.o, now, from, to });
  }
  return out;
}

const AMOUNT_ONLY = /^(\d+(?:\.\d+)?)元$/;
/** 这一行是在交代“原来是多少、改成多少”，留着旧数是对的。 */
const TELLS_CHANGE = /原(?:来|为|按|写|数|主张|诉请|稿)|改(?:前|为|成)|修改前|此前|旧(?:数|稿|版)|调整(?:前|为)|对方(?:主张|诉请)|相差|(?<![费资金款息])差额/;
/** 一笔钱叫什么：紧挨着数字前面的名目。 */
const MONEY_NAME = /货款|价款|餐费|加工费|工程款|服务费|本金|借款|租金|违约金|滞纳金|利息|损失|定金|押金|保证金|订金|工资|加班费|补偿金|赔偿金|补助|奖金|律师费|保全费|鉴定费|评估费|诉讼费|受理费|仲裁费|出资|股权转让款|合计|总计|共计|小计|总额/g;
const nameBefore = (t: string, n: string): string | null => {
  const at = t.search(new RegExp(`(?<![\\d.])${n.replace(".", "\\.")}(?![\\d.]*\\d)`));
  if (at < 0) return null;
  // 只看同一截：“货款 800000 元、违约金 41482.9 元”里，41482.9 前面是违约金
  const head = t.slice(0, at).split(/[，。；;、\t|\n]|元/).at(-1) ?? "";
  return [...head.matchAll(MONEY_NAME)].at(-1)?.[0] ?? null;
};
const TOTAL = /合计|总计|共计|小计|总额/;
/** 证据、合同原文、付款记录里的数：写的是当时的事实，不跟着诉讼请求改。 */
const RECORDS = /回单|凭证|收据|发票|流水|转账|汇款|对账单|送货单|签收|《[^》]{1,30}》|第[一二三四五六七八九十百\d]{1,5}条|约定|载明|上限|不超过/;

/**
 * 主文书里换掉的金额，别的文件还按旧数写着的（V56 新案 M，m3 起诉状：正文改成 838,433.10 元，核对清单的依据栏仍写 841,482.90 元）。
 * 只看主文书最新版里已经没有的旧数。纯函数。
 *
 * now 是同一笔钱的新数；一句里改了几个数、前后个数对不上的，说不准哪个对哪个，为 null（V56 第十轮安全评审：合计会被说成违约金的数）。
 * sure：说得准是同一笔钱、又不是在引证据或合同原文的，才叫助手改；其余只提示律师。
 */
export function staleAmounts(changed: readonly { filename: string; changed: readonly ChangedFigure[] }[], docs: readonly { filename: string; text: string }[]): { filename: string; line: string; old: string; now: string | null; sure: boolean }[] {
  const plain = (t: string): string => plainNumbers(t).replace(/(\d)\s+(?=元)/g, "$1").replace(/(\d+\.\d)0(?=元)/g, "$1").replace(/(\d+)\.0+(?=元)/g, "$1");
  const has = (t: string, n: string): boolean => new RegExp(`(?<![\\d.])${n.replace(".", "\\.")}(?![\\d.]*\\d)`).test(t);
  const out: { filename: string; line: string; old: string; now: string | null; sure: boolean }[] = [];
  for (const c of changed) {
    const main = plain(docs.find((d) => d.filename === c.filename)?.text ?? "");
    if (!main) continue;
    for (const f of c.changed) {
      const olds = f.from.map(plain).filter((x) => AMOUNT_ONLY.test(x)), news = f.to.map(plain).filter((x) => AMOUNT_ONLY.test(x));
      for (const old of f.from) {
        const n = AMOUNT_ONLY.exec(plain(old))?.[1];
        if (!n || news.length === 0 || Number(n) < 100 || has(main, n)) continue;
        const now = olds.length === news.length ? news[olds.indexOf(plain(old))]! : null;
        const was = nameBefore(plain(f.was), n);
        for (const d of docs) {
          if (d.filename === c.filename || changed.some((x) => x.filename === d.filename && x.changed.some((y) => y.to.some((z) => plain(z) === `${n}元`)))) continue;
          for (const l of d.text.split("\n")) {
            if (!has(plain(l), n) || TELLS_CHANGE.test(l)) continue;
            const name = nameBefore(plain(l), n);
            // 名目对不上的是另一笔钱（“支付定金 50000 元”不是要改的违约金）
            if (was && name && was !== name && !(TOTAL.test(was) && TOTAL.test(name))) continue;
            if (out.some((x) => x.filename === d.filename && x.old === old)) break;
            out.push({ filename: d.filename, line: l.trim().slice(0, 120), old, now, sure: now !== null && !RECORDS.test(l) && (!was || !name || was === name || TOTAL.test(name)) });
            break;
          }
        }
      }
    }
  }
  return out;
}

/** 接在《独立复核意见》后面的一节：改稿时换掉的日期和金额。 */
export function changedSection(list: readonly { filename: string; changed: readonly ChangedFigure[] }[]): string {
  const rows = list.flatMap((x) => x.changed.map((c) => ({ f: x.filename, ...c })));
  if (rows.length === 0) return "";
  const cell = (t: string): string => t.replace(/[|\n]/g, " ").slice(0, 160);
  return ["", "", "## 改稿时换掉的日期和金额", "", "下面是按复核意见改稿时换掉的日期、金额和月数。复核也会改错，请逐处看一眼。", "", "| 文件 | 原来 | 现在 | 改后的这一句 |", "|---|---|---|---|", ...rows.slice(0, 20).map((r) => `| ${cell(r.f)} | ${cell(r.from.join("、"))} | ${cell(r.to.join("、"))} | ${cell(r.now)} |`), ...(rows.length > 20 ? ["", `另有 ${rows.length - 20} 处，请与修改前的版本对比。`] : []), ""].join("\n");
}

/**
 * 律师确认过的事实，改稿前正文写着、改稿后哪一段都没有了（V56 新案 h3：“走廊监控显示两次搭肩、对方避开、推开”是律师逐条确认的，
 * 修改轮因为证据目录列不出监控原件，把事实一起删了，解除理由只剩笔录一句；只在复核意见末尾提了一句“不见了”）。纯函数。
 */
export function lostFacts(facts: readonly string[], before: readonly string[], after: readonly string[]): string[] {
  // “支付货款一百二十万元”改写成“付清货款1200000元”不算丢：同一段里日期、金额都还在，又说着同一样东西（V56，第五轮评审）
  const kept = (f: string): boolean => {
    const want = figuresOf(plainNumbers(f)).map((x) => x.replace(/\s/g, ""));
    return want.length >= 2 && after.some((p) => {
      const has = new Set(figuresOf(plainNumbers(p)).map((x) => x.replace(/\s/g, "")));
      return want.every((x) => has.has(x)) && heldIn(f, p) >= 0.25;
    });
  };
  const best = (f: string, paras: readonly string[]): number => paras.reduce((m, p) => Math.max(m, heldIn(f, p)), 0);
  // 一条事实里往往有几件事（聚餐、监控、笔录），逐句看：整条比时丢掉中间一件仍有一半对得上
  return [...new Set(facts.flatMap((f) => f.split(/[；。]/)).map((x) => x.trim()))].filter((c) => flat(c).length >= 14 && best(c, before) >= 0.7 && best(c, after) < 0.5 && !kept(c));
}

/** 复核叫这一份压短篇幅：少掉的话是照办，不逐句报（真实借款案：叫一页说明压到一页，改完又报“少了 21 句话”）。 */
export const toldShorter = (filename: string, findingTexts: readonly string[]): boolean =>
  findingTexts.some((t0) => {
    // “第 2 页……删减重复的一句”“违约金压到 12%”说的不是篇幅；文件名要整个对上（《起草说明》不是《说明》）
    const name = filename.replace(/\.[a-z]+$/i, "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    // “第二部分太长，这一段压缩成三句”叫压的是一段，不是整份
    if (/(?:这|该|本|第[\d一二三四五六七八九十]+)(?:一)?(?:段|节|部分)[^。；\n]{0,20}(?:太长|过长|冗长|压|缩|精简|删减)/.test(t0) && !/篇幅|[\d一二两三四五六七八九十]+\s*页(?:以内|内|纸)/.test(t0)) return false;
    const t = t0.replace(/第\s*[\d一二三四五六七八九十]+\s*页/g, "");
    return new RegExp(`(?:^|[^\\u4e00-\\u9fff\\w])${name}`).test(t0) && (/(?:压(?:缩|到|成|短)|缩(?:短|减|到|成)|精简|删减)[^。；，\n]{0,12}(?:页|篇幅)|(?:页|篇幅|太长|过长|冗长)[^。；\n]{0,30}(?:压(?:缩|到|成|短)|缩(?:短|减|到|成)|精简|删减)/.test(t));
  });
/** 压短时去掉的话里，哪些带着别处都找不到的日期、金额：这些还是要给律师看。 */
/** 提醒不能怎么做的话（“以上清单不得补写或倒签”“庭上须出示原件”）：没有数，丢了一样要紧。 */
const WARNS = /不得|不能|切勿|务必|应当先|须(?!知)/;
export const figuresGone = (lost: readonly string[], kept: string): string[] => {
  const has = new Set(figuresOf(plainNumbers(kept)).map((x) => x.replace(/\s/g, "")));
  const flatKept = kept.replace(/[\s，。；：、“”（）()]/g, "");
  const kept8 = (s: string): boolean => (s.replace(/[\s，。；：、“”（）()]/g, "").match(/.{1,6}/g) ?? []).filter((x) => x.length === 6 && flatKept.includes(x)).length >= 2;
  return lost.filter((s) => figuresOf(plainNumbers(s)).some((x) => !has.has(x.replace(/\s/g, ""))) || (WARNS.test(s) && !kept8(s)));
};

/** 接在《独立复核意见》后面的一节：复核没点名、改稿时却不见了的句子。 */
export function lostSection(list: readonly { filename: string; lost: readonly string[] }[]): string {
  const rows = list.flatMap((x) => x.lost.map((s) => ({ f: x.filename, s })));
  if (rows.length === 0) return "";
  return ["", "", "## 改稿时不见了、复核意见没有点名的句子", "", "下面这些话修改前有、最新版里找不到。有的可能是换了写法，请看一眼要不要留。", "", ...rows.slice(0, 30).map((r) => `- 《${r.f}》：${r.s.slice(0, 160)}`), ...(rows.length > 30 ? [`- 另有 ${rows.length - 30} 句，请与修改前的版本对比`] : []), ""].join("\n");
}

/** 文书逐段文字（标题、正文、表格每行一段）。 */
export const sectionParagraphs = (sections: readonly { heading?: string; paragraphs?: readonly string[]; table?: { rows?: readonly (readonly unknown[])[] } | null }[]): string[] =>
  sections.flatMap((s) => [s.heading ?? "", ...(s.paragraphs ?? []), ...(s.table?.rows ?? []).map((r) => r.map((c) => String(c ?? "")).join("；"))]).filter(Boolean);
export const docxParagraphs = (docx: Buffer): string[] => sectionParagraphs(sectionsOfDocx(docx).sections as Parameters<typeof sectionParagraphs>[0]);

/**
 * 最近一次复核或回看里，要压短的是哪几份：看必须改的、“在哪里”点到这一份的那几条
 * （架构第十五轮 S6：顺带提到、写着“不必压缩”、留给律师定的，原来都放行；压短以后还一直放行）。
 */
const toldShorterNow = (db: KernelDb, runId: string, filename: string): boolean => {
  const last = db.get<{ type: string; payload: string }>(`SELECT type, payload FROM run_events WHERE run_id = ? AND type IN ('review.completed', 'review.followup') ORDER BY event_id DESC LIMIT 1`, [runId]);
  if (!last) return false;
  const p = JSON.parse(last.payload) as Record<string, unknown>;
  const items = (last.type === "review.completed" ? p.items : p.open_items) as { level?: string; where?: string; problem?: string; fix?: string }[] | undefined;
  const stem = filename.replace(/\.[a-z]+$/i, "");
  return (Array.isArray(items) ? items : []).some((i) => i.level === "must" && (i.where ?? "").includes(stem) && !/(?:不必|不用|无需|不要)(?:再)?(?:压|缩|精简|删减)/.test(`${i.problem}${i.fix}`) && toldShorter(filename, [[i.where, i.problem, i.fix].join("\n")]));
};

/**
 * 独立复核后的修改轮里整份重出同名文书：丢的句子太多就不收，退回去逐处改。
 * 不限次数：要重排结构也可以，只要把现稿里的话带上。出错放行（不因核对本身的缺陷拦住交付）。
 */
export function assertNotRewritten(deps: { db: KernelDb; blobs: BlobStore }, runId: string, title: string, sections: Parameters<typeof sectionParagraphs>[0]): void {
  if (!inReviewFix(deps.db, runId)) return;
  let r: { lost: string[]; total: number };
  let shorter = false;
  try {
    // 复核叫把这一份整份压短的，就是要重写：原先照样退回，“压到 4 页”改了两轮还是 7 页（V57 主播解约案）
    shorter = toldShorterNow(deps.db, runId, `${title}.docx`);
    const was = deps.db.get<{ storage_uri: string }>(`SELECT storage_uri FROM artifact_versions WHERE run_id = ? AND kind = 'agent_report' AND filename = ? ORDER BY version DESC LIMIT 1`, [runId, `${title}.docx`]);
    if (!was) return;
    const [had, now] = [docxParagraphs(deps.blobs.read(was.storage_uri)), sectionParagraphs(sections)];
    // 叫压短不是删光：只剩两三成的不收
    if (shorter && now.join("").length >= had.join("").length * 0.3) return;
    r = lostSentences(had, now);
  } catch {
    return;
  }
  if (tooMuchLost(r))
    throw new DomainError(
      "validation",
      `这是按复核意见修改，不是重写：新交的《${title}》比现稿少了 ${r.lost.length} 句（现稿共 ${r.total} 句），例如“${r.lost.slice(0, 5).map((x) => x.slice(0, 40)).join("”“")}”。没有生成。请用 docx.edit_draft 在现稿上只改意见点到的几处（现稿全文附在修改要求后面）；确实要调整结构的，把这些话原样带上再交。`,
      422,
      { reason: "rewritten", lost: r.lost.slice(0, 20).map((x) => x.slice(0, 120)) },
    );
}
