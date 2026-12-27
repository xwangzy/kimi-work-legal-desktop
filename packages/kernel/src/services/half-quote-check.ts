/**
 * 几处“自己写的话会被对方拿来用”（V57 第十二、十八轮律师评审）。都只认字面，判断交给复核；纯函数。
 *
 * - 引对方的话只引半句：诉状引“账是公司机密，章程写了要我同意，不给。”，原话后面还有“你自己在外面干什么你清楚。”——
 *   对方当庭把后半句补出来，正好引到我方最不想谈的事上；
 * - 引的话从半中间引起，丢了前面的主语：聊天里是“砚秋欠你的先还五万”，诉状写成“欠你的先还五万”，替丈夫还变成了自己认欠，
 *   对方拿聊天一对，就能说我们改证据（引号里改了字的另见 pleading-gap-check 的 quote-altered）；
 * - 批注里说对方的千分之五“明显过高”，自己新写的条款又向对方要千分之五：对方照着这句话还回来；
 * - 申请冻结 590 万元，同一份申请书写着债权只有 218 万元：保全、执行限于请求的范围。
 */
import type { CrossIssue } from "./cross-deliverable-check.ts";
import { MAIN_OUTBOUND } from "./outbound.ts";

interface Doc {
  filename: string;
  text: string;
}
const flat = (t: string): string => t.replace(/[\s“”"'‘’「」，,。；;：:！!？?、…]/g, "");
const clip = (t: string, n: number): string => (t.length > n ? `${t.slice(0, n)}……` : t);

/** 材料里带引号的一段原话：前面有冒号的才算有人说的，合同里的名词引号不算。 */
const SPOKEN = /[：:]\s*[“"「]([^”"」]{12,400})[”"」]/g;

export function halfQuotes(docs: readonly Doc[], materials: readonly Doc[]): CrossIssue[] {
  const spoken = materials.flatMap((m) => [...m.text.matchAll(SPOKEN)].map((x) => ({ from: m.filename, said: x[1]!.trim() })));
  if (spoken.length === 0) return [];
  const out: CrossIssue[] = [];
  for (const d of docs.filter((x) => /\.docx$/i.test(x.filename) && MAIN_OUTBOUND(x.filename)))
    for (const q of d.text.matchAll(/[“"「]([^”"」]{8,300})[”"」]/g)) {
      const mine = flat(q[1]!);
      const src = mine.length >= 8 ? spoken.find((s) => flat(s.said).startsWith(mine) && flat(s.said).length - mine.length >= 6) : undefined;
      if (!src || /……|\.\.\.|…/.test(q[1]!) || out.some((x) => x.text === q[1])) continue;
      // 后半句从原话里照抄：按标点切开，去掉已经引过的
      let seen = 0;
      const rest = src.said.split(/(?<=[，。；！？])/).filter((part) => (seen += flat(part).length) > mine.length).join("");
      // 后半句在同一份文书里别处交代过的不提
      if (flat(rest).length < 6 || flat(d.text).includes(flat(rest))) continue;
      out.push({
        key: `half-quote|${d.filename}|${mine.slice(0, 40)}`,
        filename: d.filename,
        where: "正文",
        text: q[1]!.slice(0, 160),
        problem: `引对方的话只引了前半句，《${src.from}》里后面还有“${clip(rest, 60)}”：对方会当场补出来`,
        fix: "在给律师的清单或答复里写一行：后半句是什么、对方会怎么用、怎么答。后半句说的是律师不让写的事，正文不用改；不涉及的，把整句引全",
        must: false,
        judge: true,
      });
      if (out.length >= 3) return out;
    }
  return out;
}

/** 有人说的话：聊天与通话里“某某：……”那一行；整句引着的见 SPOKEN。 */
const TURN = /^(?:[\d年月日号时分/.:：\s-]{0,24}|第?[一二三四五六七八九十\d]+[、.]\s*)?(?:〔[^〕]*〕|[\p{Script=Han}A-Za-z]{1,8})(?:（[^）]{0,20}）)?\s*[：:]\s*(?=\S)/u;
/** 合同、表格里的“甲方：……”“名称：……”不是有人在说话 */
const LABEL = /^(?:[甲乙丙丁]方|名称|地址|住所|电话|联系人|收件人|发件人|主题|标题|日期|时间|地点|备注|附件|附言|金额|数量|单价|合计|证据|说明|注|事由|抄送|开户行|账号|户名|编号|案由|出席|参加人|记录人)/;
const speeches = (m: Doc): string[] =>
  m.text.split("\n").flatMap((line) => {
    const quoted = [...line.matchAll(SPOKEN)].map((x) => x[1]!);
    const head = quoted.length > 0 || LABEL.test(line.replace(/^[\d年月日号时分/.:：\s-]+/, "")) ? null : TURN.exec(line);
    return head ? [line.slice(head[0].length)] : quoted;
  });
/** 引号、括号也是断处：原话里面又引着的一段，从那里引起是整段引 */
const pieces = (t: string): string[] => t.split(/[，,。；;！!？?、：:…\n“”"「」『』（）()《》]+/).map(flat).filter(Boolean);
/** 引的话从一小句的中间引起时，前面少了哪几个字；从小句开头引起的是空串，没引这句话的是 null。 */
function headLost(mine: string, said: string): string | null {
  const parts = pieces(said);
  const whole = parts.join("");
  let from = 0;
  let head: string | null = null;
  for (const p of parts) {
    for (let i = whole.indexOf(mine, from); i >= from && i < from + p.length; i = whole.indexOf(mine, i + 1)) {
      if (i === from) return "";
      head ??= p.slice(0, i - from);
    }
    from += p.length;
  }
  return head;
}
/** 丢的只是语气、连词，意思没变 */
const FILLER = /^(?:那|那么|但|但是|可|可是|所以|因为|反正|其实|就|也|又|再|先|都|还|不过|然后|而且|并且|如果|要是|好的?|行|嗯|哦|是)+$/;

/** 说这是谁说的话：“被告称”“你在微信里说过”。工程名、合同名放在引号里不是引话 */
const SAYS = /称|说|表示|承认|自认|认可|承诺|保证|答应|回复|答复|回答|陈述|告知|声称|主张|写道|发来|发送|确认|明确|提到|提出|转述|讲|原话|微信|聊天|短信|录音|通话/;
/** “聊天记录载明”“录音认定”说的是聊天、录音，不是合同和判决（架构第三十轮） */
const TALK = /微信|聊天|短信|录音|通话/;
/** 引的是合同、法条、判决里的话：聊天里有人转述过同样几个字，不等于引的是聊天 */
const RULED = /(?:约定|规定|认定|载明|判决|裁定|第[^，。；“”]{1,8}条)[为是]?\s*[：:，,]?\s*$/;

/** 引的话丢了前面的主语。纯函数。 */
export function headDropped(docs: readonly Doc[], materials: readonly Doc[]): CrossIssue[] {
  const said = materials.flatMap((m) => speeches(m).map((s) => ({ from: m.filename, s: s.trim() })));
  if (said.length === 0) return [];
  // 不是谁说的话、材料里原样就有的（合同条款、判决原文），引的是它
  const written = materials.map((m) => flat(m.text.split("\n").filter((line) => speeches({ filename: m.filename, text: line }).length === 0).join("\n")));
  const out: CrossIssue[] = [];
  for (const d of docs.filter((x) => /\.docx$/i.test(x.filename) && MAIN_OUTBOUND(x.filename)))
    for (const q of d.text.matchAll(/[“"「]([^”"」\n]{6,300})[”"」]/g)) {
      const mine = flat(q[1]!);
      if (mine.length < 6 || out.some((x) => x.text === q[1]!.slice(0, 160))) continue;
      const before = d.text.slice(0, q.index).split(/[。；;\n]/).at(-1)!;
      // 写了省略号，就是说了没引全；引着的时候没说是谁说的，不是引话
      if (/^\s*(?:…|\.{3})/.test(q[1]!) || /(?:…|\.{3})\s*$/.test(before) || !SAYS.test(before) || (RULED.test(before) && !TALK.test(before)) || written.some((t) => t.includes(mine))) continue;
      const hits = said.map((x) => ({ ...x, head: headLost(mine, x.s) })).filter((x) => x.head !== null);
      const src = hits[0];
      if (!src || hits.some((x) => x.head === "") || FILLER.test(src.head!) || [...src.head!.replace(/〔[^〕]*〕/g, "名")].length > 8) continue;
      // 少了的那个人，正文同一句里已经写着
      const whose = src.head!.replace(/(?:说|讲|称|写了?)$/, "");
      if ([...whose].length >= 2 && flat(before).includes(whose)) continue;
      out.push({
        key: `head-dropped|${d.filename}|${mine.slice(0, 40)}`,
        filename: d.filename,
        where: "正文",
        text: q[1]!.slice(0, 160),
        problem: `引号里的话少了开头的“${src.head}”：《${src.from}》里的原话是“${clip(src.s, 80)}”。放在引号里就是说一字不差，对方拿原件一对，会说我们改了证据`,
        fix: `从头引全，或者去掉引号、用自己的话说这件事；少了的“${src.head}”是说谁的，正文里要写明`,
        must: true,
        judge: true,
      });
    }
  return out.slice(0, 6);
}

const RATE = /(?:每)?日?(?:万分之|千分之|百分之)[零〇一二三四五六七八九十百\d.]+|\d+(?:\.\d+)?\s*[%‰％]/g;
const rateOf = (t: string): string => t.replace(/^(?:每)?日/, "").replace(/\s/g, "").replace("％", "%");
const TOO_HIGH = /(?:明显|显著|畸)?(?:过高|偏高|畸高)|高于(?:法定|通常|一般)/;
/** 说的是“调整为、改为”之后的那个数，不是被批的那个。 */
const AFTER = /(?:调整|改|降|下调|减)(?:为|至|到|成)[^，。；]*$/;

/** 被批“过高”的比例，自己新写的条款里又拿来要对方付。 */
export function rateBothWays(docs: readonly Doc[]): CrossIssue[] {
  const redline = docs.filter((d) => /修改对照表|修订稿|修订后全文/.test(d.filename));
  if (redline.length === 0) return [];
  const blamed = new Map<string, string>();
  for (const d of docs)
    for (const s of d.text.split(/(?<=[。；\n])/)) {
      if (!TOO_HIGH.test(s)) continue;
      for (const m of s.matchAll(RATE)) {
        const [before, after] = [s.slice(0, m.index), s.slice(m.index)];
        // “千分之五……明显过高”：比例在前、说高在后，且中间没有另一个比例；年化多少是换算，不算
        const high = TOO_HIGH.exec(after);
        if (!high || AFTER.test(before) || /年化|折合|合计?约?$/.test(before.slice(-8))) continue;
        blamed.set(rateOf(m[0]), s.trim());
      }
    }
  const out: CrossIssue[] = [];
  const full = redline.find((d) => /修订后全文|修订稿/.test(d.filename)) ?? redline[0]!;
  for (const [rate, said] of blamed) {
    const own = full.text.split(/(?<=[。；\n])/).find((s) => s.trim() !== said && !TOO_HIGH.test(s) && /违约金|赔偿|滞纳金/.test(s) && [...s.matchAll(RATE)].some((m) => rateOf(m[0]) === rate));
    if (!own) continue;
    out.push({
      key: `rate-both-ways|${rate}`,
      filename: full.filename,
      where: "正文",
      text: own.trim().slice(0, 160),
      problem: `批注里说${rate}过高（“${clip(said, 50)}”），修订稿自己又用了${rate}（“${clip(own.trim(), 60)}”）：对方会拿批注里这句话来还价，将来请求调低也用它`,
      fix: "两处说法错开：我方要的那一条换一种算法（按日租金或合同价的固定倍数、写明对应哪项损失），或者两边用同一个比例；批注只写“调整为与通常资金占用损失相当的水平”，不写“过高”",
      must: true,
      judge: true,
    });
  }
  return out;
}

const YUAN = /(\d{1,3}(?:[,，]\d{3})+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)\s*(万)?\s*元/g;
const yuan = (t: string): number[] => [...t.matchAll(YUAN)].map((m) => Number(m[1]!.replace(/[,，]/g, "")) * (m[2] ? 10_000 : 1)).filter((n) => n >= 10_000);
const FREEZE = /(?:查封|扣押|冻结|保全|划拨)/;
const WITHIN = /(?:在|以|限额)[^。；]{0,30}元[^。；]{0,6}(?:范围|限额|额度|以内|价值|为限)|(?:价值|限额)[^。；]{0,16}元/;
const TOTAL = /(?:债权|请求|本息|欠款|执行标的|未清偿|尚欠|应付)[^。；]{0,16}(?:合计|共计|总计|总额|暂计|计为|金额为)/;

/** 违约金、利息、损失、费用这些另外算的 */
const EXTRA = /(?:违约金|利息|损失|赔偿金?|补偿|费用?|滞纳金|罚息|定金|押金|保证金)[^。；]{0,20}?(?:合计|共计|暂计|暂算|计|为|支付|赔偿)?[^。；]{0,12}元/;
/** 申请冻结、保全的数远大于同一份文书写明的债权总额。 */
export function freezeOverClaim(docs: readonly Doc[]): CrossIssue[] {
  const out: CrossIssue[] = [];
  for (const d of docs.filter((x) => /\.docx$/i.test(x.filename) && /申请书|起诉状/.test(x.filename))) {
    const lines = d.text.split(/(?<=[。；\n])/);
    const claims = lines.filter((s) => TOTAL.test(s) && !(FREEZE.test(s) && WITHIN.test(s))).flatMap(yuan);
    if (claims.length === 0) continue;
    const top = Math.max(...claims);
    const hit = lines.find((s) => FREEZE.test(s) && WITHIN.test(s) && !/(?:不|未)(?:得)?超(?:过|出)/.test(s) && Math.min(...yuan(s), Infinity) > top * 1.3 && yuan(s).length > 0);
    if (!hit) continue;
    // 几笔请求加起来够得着的不算超（架构第十五轮 S5：货款 50 万、违约金 20 万，冻结 70 万，被说成超了 20 万）
    const parts = [...new Set(lines.filter((s) => s !== hit && !(FREEZE.test(s) && WITHIN.test(s))).flatMap((s) => s.split(/[，、]/)).filter((s) => EXTRA.test(s)).flatMap(yuan))].filter((n) => n < top);
    if (top + parts.reduce((a, b) => a + b, 0) >= Math.min(...yuan(hit)) * 0.98) continue;
    // 写明由哪几项请求组成的（离婚案：房屋、装修、股权、打赏逐项相加），就是请求的范围
    if (/组成|构成|[＋+]/.test(hit)) continue;
    out.push({
      key: `freeze-over|${d.filename}`,
      filename: d.filename,
      where: "请求事项",
      text: hit.trim().slice(0, 160),
      problem: `申请查封、冻结的数是 ${Math.min(...yuan(hit)).toLocaleString("en-US")} 元，同一份文书写明的债权最多 ${top.toLocaleString("en-US")} 元：超出的部分法院不会准，还可能因申请错误赔偿`,
      fix: `保全限于请求的范围（民事诉讼法第一百零五条）：查封、冻结的数按债权总额写；对方个人应担责任的上限另写一句，不拿它当冻结的数`,
      must: true,
      judge: true,
    });
  }
  return out;
}

/** 四项一起跑。docs 是最新版文书，materials 是这次发给模型的材料快照（都是代号形态）：结果会进运行记录，不能带材料里的真名。 */
export const saidAgainstUs = (docs: readonly Doc[], materials: readonly Doc[]): CrossIssue[] => [...freezeOverClaim(docs), ...rateBothWays(docs), ...halfQuotes(docs, materials), ...headDropped(docs, materials)];
