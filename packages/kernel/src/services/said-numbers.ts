/**
 * 答复和给客户的说明里自己报的数，拿文件对一遍（V57 第十三轮律师评审）。
 *
 * 真实任务：说好两页的说明排出来四页，答复写“两页内，检查通过”；十六条的合同改了十四条，说明却跟客户讲“只动了该动的几处，其余没大动”。
 * 律师信了这句转给客户，对方打开满篇红字。页数、改了几条都是数得出来的，不交给 AI 判断。纯函数。
 */
import type { CrossIssue } from "./cross-deliverable-check.ts";

const DIGIT: Record<string, number> = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
const num = (s: string): number => (/^\d+$/.test(s) ? Number(s) : (DIGIT[s] ?? 0));
const N = "(\\d{1,2}|[一二两三四五六七八九十])";
/** 说的是材料、证据的页码，或者律师的要求本身，不是这份成品有几页。 */
const NOT_OURS = /第\s*$|要求|要的是|律师要|材料|证据\s*\d|原件|扫描|笔录|合同原/;

/**
 * 不是在报这份成品现在有几页（架构第十八轮 S6）：附在后面的东西（“后面附了借条 1 页”）、改之前的页数（“从两页改成三页”“原来四页”）、
 * 否定的（“没有压到两页，还是三页”）、少了几页（“比上一版少了两页”）。
 */
const notItsPages = (before: string, after: string): boolean =>
  /(?:附|随附|另附|夹带?|粘贴?)(?:了|有|上|着)?[^，、。；]{0,14}$/.test(before) ||
  /(?:从|由|原(?:来|先|本|稿|为|是)?|之前|改前|上一版|旧版)(?:(?!改成|改为|改到|压到|压成|减到|缩到|变成|[成到至])[^，。；]){0,6}$/.test(before) ||
  /(?:没有?|没能|未能|未|不能|无法|压不|排不)[^，。；]{0,8}$/.test(before) ||
  /(?:少|减|删|增|加|多)(?:了|掉|去)?[^，。；\d]{0,3}$/.test(before) ||
  /^\s*(?:改|变|压|减|缩|增|加)(?:成|到|为|至)/.test(after);
/** 答复里自己报的页数。file 是说的哪一份；认不出是哪一份的不收。 */
export function pagesSaid(reply: string, files: readonly string[], client: readonly string[]): { file: string; pages: number; about: boolean; text: string }[] {
  const word = files.filter((f) => /\.docx$/i.test(f));
  const out: { file: string; pages: number; about: boolean; text: string }[] = [];
  for (const line of reply.split("\n")) {
    if (/^\s*>/.test(line)) continue;
    for (const s of line.replace(/\*\*/g, "").split(/[。；]/)) {
      for (const m of s.matchAll(new RegExp(`(约|大约)?\\s*${N}\\s*页(?!码|面)(纸)?\\s*(以内|之内|内|左右)?`, "g"))) {
        const before = s.slice(Math.max(0, m.index - 40), m.index);
        const after = s.slice(m.index + m[0].length);
        if (NOT_OURS.test(before.slice(-12)) || notItsPages(before, after)) continue;
        // “一页《顾问答复》”说的是后面那份；“《和解协议》、一页……”和前面那份没有关系
        const next = /^\s*(?:的)?《([^》]{2,60})》/.exec(after)?.[1];
        const last = before.lastIndexOf("》");
        const named = (next ?? (last >= 0 && before.length - last <= 14 && !before.slice(last).includes("、") ? [...before.matchAll(/《([^》]{2,60})》/g)].at(-1)?.[1] : undefined))?.replace(/\.docx$/i, "");
        const near = named ? word.find((f) => f.replace(/\.docx$/i, "") === named || f.includes(named)) : undefined;
        const squeezed = /(?:压|缩|控制|精简|排|打印)[^，,、]{0,8}$/.test(before) ? (client.length === 1 ? client[0] : word.length === 1 ? word[0] : undefined) : undefined;
        const file = near ?? squeezed;
        if (file && num(m[2]!) > 0) out.push({ file, pages: num(m[2]!), about: !!m[1] || m[4] === "左右", text: s.trim().slice(0, 120) });
      }
    }
  }
  return out;
}
export function pagesSaidIssue(x: { file: string; pages: number; about: boolean; text: string }, real: number): CrossIssue | null {
  if (real <= x.pages + (x.about ? 1 : 0)) return null;
  return {
    key: `pages-said|${x.file}`,
    filename: "最终答复",
    where: "最终答复",
    text: x.text,
    problem: `答复里说《${x.file.replace(/\.docx$/i, "")}》${x.about ? "约 " : ""}${x.pages} 页，排出来是 ${real} 页：“${x.text}”`,
    fix: `先把文件压到说的页数；压不到的，答复照实写 ${real} 页。没有数过的，不写“检查通过”`,
    must: true,
  };
}

/** 修订前后差异里动了几条：按段首的条款号数，没有编号的一段算一处。 */
export function clausesChanged(diff: readonly string[]): number {
  const seen = new Set<string>();
  diff.forEach((d, i) => {
    const line = d.replace(/^［[^］]+］/, "").split("\n")[0]!.trim();
    if (!line && !/［修改后］\s*\S/.test(d)) return;
    const label = /^(第[一二三四五六七八九十百零\d]+条|\d{1,2}(?:\.\d{1,2})+|[一二三四五六七八九十]+、|\d{1,2}[.、])/.exec(line)?.[1];
    seen.add(label ?? `#${i}`);
  });
  return seen.size;
}
/** “只动了几处”“其余没大动”：跟客户、律师说改得不多。 */
const FEW = /只(?:动|改|调整)了?(?:要害|该动的|[^，。；\n]{0,6}(?:几|[一二两三四五]|[1-5])\s*(?:处|条|个地方))|(?:其余|其他|别的|剩下的)(?:条款|地方|部分)?(?:都|基本|大多|均)?(?:没(?:有)?(?:怎么|大)?(?:动|改)|未(?:作)?(?:改动|动|改))|改动(?:不多|不大|很少)|没(?:有)?大(?:动|改)/;
/** 改得多（八条以上）却说只动了几处，同一份文件里又没有写出实际改了几条的。 */
export function fewSaidIssues(diff: readonly string[], docs: readonly { filename: string; text: string }[]): CrossIssue[] {
  const real = clausesChanged(diff);
  if (real < 8) return [];
  const told = (t: string): boolean => [...t.matchAll(/(\d{1,3}|[一二三四五六七八九]?十[一二三四五六七八九]?|[八九])\s*(?:处|条|项)/g)].some((m) => {
    const s = m[1]!;
    const n = /^\d+$/.test(s) ? Number(s) : s.length === 1 ? DIGIT[s]! : s.startsWith("十") ? 10 + (DIGIT[s[1]!] ?? 0) : DIGIT[s[0]!]! * 10 + (DIGIT[s[2] ?? ""] ?? 0);
    return Math.abs(n - real) <= 2 || n > real;
  });
  return docs
    .filter((d) => !/修订(?:稿|后全文)|对照表|复核意见/.test(d.filename))
    .flatMap((d) => {
      const s = d.text.split(/(?<=[。；\n])/).map((x) => x.trim()).find((x) => FEW.test(x));
      if (!s || told(d.text)) return [];
      const quote = s.replace(/[。；]$/, "").slice(0, 80);
      return [{
        key: `few-said|${d.filename}`,
        filename: d.filename,
        where: "正文",
        text: quote,
        problem: `写着“${quote}”，修订稿实际动了 ${real} 处：对方打开满篇都是改动，说这话的人当场下不来台`,
        fix: `照实写动了 ${real} 处，其中哪几条不能让、哪几条留着换；委托里说过只提几条的，先把不要紧的退回原文，改法列进内部的“可以让”清单，再按实际条数写`,
        must: true,
      }];
    });
}
