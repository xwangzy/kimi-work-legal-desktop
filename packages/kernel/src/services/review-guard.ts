/**
 * 复核意见交回去改之前的把关（V57 第十二轮律师评审：三件真实任务里，复核把对的删了、把没凭据的加了）。
 *
 * - 律师追问“对方要是说她早就知道，诉状里哪句话接得住”，助手补了一句“知悉不等于同意”，复核又以“替对方说话”叫删：
 *   这一轮照律师的话新写的句子，复核不能自动删，留给律师定；
 * - 同一轮里一条叫补“三年没开会、没分红”，另一条叫删同一句：不来回改，两种说法并到一处，留给律师定；
 * - 前几轮已经交过的文件，被说成“没有交”：不交回去改。
 *
 * 留给律师定的带 yours：改稿的提示里写明文件不动，只在答复里说一句。纯函数。
 */
import type { ReviewFinding } from "./independent-review.ts";
import { HARD, quotesOf, sameSpot, wayOf } from "./review-reversal.ts";
import { heldIn } from "./rewrite-check.ts";

/** 留给律师定：不自动改。why 写给律师看，放在问题最前面。 */
export const leaveToLawyer = (f: ReviewFinding, why: string): ReviewFinding => ({ ...f, must: false, level: "should", yours: true, problem: `（${why}）${f.problem}` });

/** 泄了内部的话、律师写明不写的、材料里没有的事，照删：不因为是这一轮新写的就留着。 */
const STILL_GOES = /^(?:ban-|insider-(?:said|fact|clash|enclosed)|internal|catalog-|added-|statute-|law-|own-admit|stance-echo|wording|dup-word|half-sentence)/;
/** 理由是材料里没有、超出证据、写给自己看的话漏进了正文：不因为是新写的就留着。 */
const NO_SOURCE = /(?:材料|案卷|卷内)[^。；]{0,16}(?:没有|未见|未载|未记载|仅记载|并?无|找不到)|(?:没有|无|未见)[^。；]{0,8}(?:材料|证据|记载)|超出[^。；]{0,10}(?:记载|证据)|写成了?[^。；]{0,6}事实/;
const OURS = /内部(?:备忘|核对|说明|判断|起草)|起草(?:标记|提示)/;
/** 只是嫌写多了、写得不好看：这几种理由才留给律师定。别的理由（和录音对不上、来源说不清……）说法无穷，一律照改（架构第十六轮 M3）。 */
const WORDY = /不看这|(?:没|没有|没什么)(?:用处|帮助|意义)|重复|多余|啰嗦|冗(?:长|余|赘)|累赘|赘述|(?:太|过|偏)(?:长|多|细|满)|过于(?:详细|冗长|口语|情绪)|篇幅|无关|关系不大|偏离|离题|可有可无|(?:没|无|不)(?:有)?(?:必要|需要)(?:写|展开|在这里|放|说|提)|用不着|不宜(?:展开|写进|放在)|情绪|语气|口气|口语|精简|简洁|替对方说话|提醒(?:了)?对方|主动(?:替|帮|向)?(?:对方|提出|交代|暴露|示弱)|削弱(?:我方|本方)|对我方不利/;
/** 理由从头到尾都是嫌写多了、不好看。夹着别的（“和录音对不上，语气也重”“没必要写：写了等于承认”）的是有硬伤，照改（架构第十七轮 S6）。 */
const onlyWordy = (problem: string): boolean => problem.replace(/“[^”]*”/g, "").split(/[，。；：！？,;:!?\n]/).map((x) => x.replace(/^[与和跟、\s]+|\s+$/g, "")).filter((x) => x.length > 3 || WORDY.test(x)).every((x) => WORDY.test(x));
/** 整句都删，不是换掉其中几个字。 */
const WHOLE_GONE = /(?:删(?:除|去|掉)|去掉|拿掉|撤回)[^，。；“]{0,4}(?:整句|全句|这一?句|该句|本句|整段|这一?段|该段)|(?:整句|全句|这一?句|该句|本句|整段|这一?段|该段)[^，。；“]{0,4}(?:删|去掉|拿掉)/;
/** 换到对方那一头通读报上来的“替对方说话”：改法常写成换一句，不写“删”。 */
const FOR_THEM = /^这句话(?:等于替对方说话|要先承认一件事才成立)/;

/**
 * edited：这一轮在原有文件里新写或改过的句子（代号形态）。只有追问才有；整份新起草的不算“照追问加的那一句”。
 * 留给律师的只有两种：替对方说话的、单纯嫌写多了的。通读报上来的漏内部话、说反、读不通，编出来的事，照改
 * （架构第十五轮 K1：追问任务里“【第 4 项：AI 建议否认，待你确定】”被当成律师要写的留在了起诉状里）。
 */
export function keepAnswered(findings: readonly ReviewFinding[], edited: readonly string[]): ReviewFinding[] {
  const news = edited.filter((x) => x.length >= 10);
  if (news.length === 0) return [...findings];
  return findings.map((f) => {
    const key = f.machine_key ?? f.hint_key ?? "";
    const wordy = !key.startsWith("counter|") && !HARD.test(f.problem) && !NO_SOURCE.test(f.problem) && !OURS.test(f.problem) && WORDY.test(f.problem.replace(/“[^”]*”/g, "")) && onlyWordy(f.problem) && wayOf(f.fix) === "less";
    if (!f.must || STILL_GOES.test(key) || !(wordy || FOR_THEM.test(f.problem))) return f;
    const hit = quotesOf({ problem: f.problem, fix: "" }).some((q) => news.some((n) => heldIn(q, n) >= 0.75));
    return hit ? leaveToLawyer(f, "这句是这一轮照你的话新写的，没有替你改掉，留不留由你定") : f;
  });
}

/** 同一轮里一条叫写上、一条叫删掉同一句：都不自动改。能判定对错的（编的、和材料对不上的）照它办，另一条撤下。 */
export function settleSameRound(findings: readonly ReviewFinding[]): ReviewFinding[] {
  const asks = findings.map((f) => ({ f, way: f.must ? wayOf(f.fix) : null, said: quotesOf(f) }));
  const out = [...findings];
  asks.forEach((a, i) => {
    if (a.way !== "more") return;
    asks.forEach((b, j) => {
      if (b.way !== "less" || i === j || !sameSpot(a.said, b.said)) return;
      // 一条叫删掉重复的那一遍、或把几个字换掉，另一条叫往同一句里补编号、补起算日：两件事都能做，不是正好相反
      // 但有硬伤、整句都要换掉的，补上去的编号也跟着错，先照有硬伤的办（架构第十七轮 S4）
      const firm = STILL_GOES.test(b.f.machine_key ?? b.f.hint_key ?? "") || HARD.test(b.f.problem);
      if (/重复|[两二三]遍|多次出现/.test(b.f.problem) || (/(?:写|改[为成写]|换成)\s*“/.test(b.f.fix) && !(firm && WHOLE_GONE.test(b.f.fix)))) return;
      out[i] = leaveToLawyer(a.f, firm ? `第 ${b.f.no} 条查出这句有硬伤，先照那条办` : `与第 ${b.f.no} 条正好相反，由你定`);
      if (!firm) out[j] = leaveToLawyer(b.f, `与第 ${a.f.no} 条正好相反，由你定`);
    });
  });
  return out;
}

/**
 * 说的是“没交”，而且紧挨着文件名。“本金未按《金额计算表》扣除”“起算日没有与《债权申报书》对齐”说的是内容写错了，要交回去改
 * （架构第十五轮 K2：这类意见原来整条撤掉）。
 */
const ABSENT = /(?:(?:没有|未见?|仍无|漏)(?:独立的?|单独的?|另行|另外)?(?:交付?|出具?|提供|附上?|起草|制作|生成|提交|见到)[^。；，“”与按照把对]{0,4}|(?:没有|未见|缺少?|仍无)(?:独立的?|单独的?)?(?:一份)?)$/;
/** 名称到这里就说完了：“没有附《解除通知书》送达回证”缺的是回证，不是通知书（架构第十六轮 M4）。 */
const NAMED_ALONE = /^》?(?:\.[a-z]{3,4})?》?\s*(?:这?一?份|文件|文本|正文|全文|成稿|草稿)?\s*(?:$|[，。；、：:！？（()）”"“]|(?:和|与|及|以及|或)《)/;
/** 名称后面并列的其余几样：“和《还款承诺书》”“、快递单”。每一样都交过，才是读漏了（架构第十七轮 S7）。 */
const alsoNamed = (after: string): string[] => (/^》?((?:\s*(?:和|与|及|以及|或|、)\s*(?:《[^》]{2,40}》|[^，。；：！？《》和与及、（(]{2,20}))+)/.exec(after)?.[1] ?? "").split(/以及|和|与|及|或|、/).map((x) => x.replace(/[《》\s]/g, "")).filter(Boolean);
const DOC_NOUN = /申请书|起诉状|答辩状|上诉状|申报书|计算表|证据目录|通知书|请求函|催告函|律师函|意见书|清单|对照表|说明/;
/**
 * 说“没有某份文件”，而那份文件前几轮已经交过、仍然有效：读漏了，不交回去改。
 * names 是仍然有效的文件名；认的是文件名里的文书名称（“债权申报书”“金额计算表”），只写了泛称的不管。
 */
export function dropAbsent(findings: readonly ReviewFinding[], names: readonly string[]): { kept: ReviewFinding[]; misread: string[] } {
  const known = names.map((n) => ({ n, word: (n.replace(/\.[A-Za-z0-9]{2,5}$/, "").split(/[-—_（(]/)[0] ?? "").trim() })).filter((x) => x.word.length >= 4 && DOC_NOUN.test(x.word));
  const misread: string[] = [];
  const kept = findings.filter((f) => {
    const said = f.problem;
    const hit = known.find(({ word }) => {
      const at = said.indexOf(word);
      const rest = said.slice(at + word.length);
      return at > 0 && ABSENT.test(said.slice(0, at).replace(/《$/, "")) && NAMED_ALONE.test(rest) && alsoNamed(rest).every((x) => known.some((k) => x.includes(k.word) || k.word.includes(x)));
    });
    if (hit) misread.push(`${f.where}：${f.problem.slice(0, 160)}（前几轮已经交过《${hit.n}》，仍然有效）`);
    return !hit;
  });
  return { kept, misread };
}

/**
 * 改稿之后新报上来的一条，叫删的正是前面意见叫写上的那句：再改就是来回改，写清楚留给律师定。
 * text 是新报的那句原话，fix 是它的改法；asked 是前面各条意见。返回叫写上的那一条。
 * 照意见补的那句里证据编号错、用了旧金额，是要改对，不是叫删，照改。
 */
export function askedToWrite(key: string, text: string, asked: readonly ReviewFinding[], fix: string): ReviewFinding | null {
  if (STILL_GOES.test(key) || wayOf(fix) !== "less" || text.replace(/\s/g, "").length < 8) return null;
  return asked.find((f) => f.must && wayOf(f.fix) === "more" && quotesOf({ problem: "", fix: f.fix }).some((q) => heldIn(text, q) >= 0.7)) ?? null;
}

const QUOTED = /[“"「]([^”"」]{2,})[”"」]/g;
/** 改法里除了引的两句，剩下的只是“把……改成……”。 */
const ONLY_SWAP = /^(?:怎么改|建议|应当?|请|仅|只|把|将|由|从|改[为成写]?|换[为成]?|写[为成作]|更正为|统一为|为|成|即|到|此处|该处|这里|[\s：:，,。；;、…])*$/;
/**
 * 改前、改后一个字不差的意见：遮盖过的两个代号背后是同一串字，复核人看成两样（V57 第十一轮界面评审必改 1：
 * “要求改成‘澄湖路22号’，实际却改成‘澄湖路22号’”，任务落成部分完成，助手被催着又改一遍）。
 *
 * 三样都要有才不列：意见里引了两句，代号不同、还原以后是同一串字；改法叫写的就是这串字；稿子里已经这样写着。
 * 原来只看“改法那句在问题里引过”，复核人把应当怎么写和现在怎么写一起引出来的，真的必须改也丢了（架构第二十一轮 M3：
 * 真实账本 910 条里丢了 2 条，两条都不该丢）。docs 是现稿，real 还原成真名，都只在本机比字。
 */
export function sameAsNow(f: Pick<ReviewFinding, "where" | "problem" | "fix">, real: (t: string) => string, docs: readonly string[]): boolean {
  const bare = (t: string): string => t.replace(/[\s“”"「」《》]/g, "").replace(/[，。；;]+$/, "");
  const inFix = [...f.fix.matchAll(QUOTED)].map((m) => m[1]!);
  if (inFix.length > 0 && !ONLY_SWAP.test(f.fix.replace(QUOTED, ""))) return false;
  const now = inFix.length > 0 ? inFix : [f.fix.replace(/^\s*怎么改[：:]\s*/, "")];
  const said = [...`${f.where} ${f.problem}`.matchAll(QUOTED)].map((m) => m[1]!).concat(now);
  const twin = (n: string): boolean => said.some((w) => bare(w) !== bare(n) && bare(real(w)) === bare(real(n)));
  return now.every((n) => bare(real(n)).length >= 4 && twin(n) && docs.some((d) => bare(real(d)).includes(bare(real(n)))));
}
