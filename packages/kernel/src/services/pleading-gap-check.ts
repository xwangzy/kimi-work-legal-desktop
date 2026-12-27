/**
 * 新案（没跑过的题）评分查出、复核两遍都没拦住的几处（V56，D-547）。
 *
 * - 我方代理人当庭说过的主张，代理词里悄悄没了（笔录写着“属于重大过失”，全文没有这四个字，也没告诉律师）；
 * - 合同约定可以少付的钱（停业减租），只在给律师的清单里当“反诉备选”，正文反而认了欠款；
 * - 交给法庭的文书写着“（原文待核）”；
 * - 结论里的请求写成一个区间，法院没法照着判；
 * - 律师写给助手的话（“原告的立场是：……由法庭定”）原样贴进正文；
 * - 笔录首部写明了我方律师和律所，正文仍留【待填】；
 * - “9时26日”这类不可能的日期时刻；
 * - 引了材料里合同没有的条号；给业务看的答复逐处标“原文待核”；
 * - 加引号的原话改了字、漏了词还留着引号；上诉状引判决时在对我方不利的那一句前面停住，全文没有回应；
 * - 案卷整理件的名称、行号写进对外文书；意见书的结论一段上千字。
 *
 * 纯函数。能由文字直接判定的列为必改，要看上下文的交复核人判断。
 */
import { textsOf, type AmountDoc } from "./amount-check.ts";
import type { CrossIssue } from "./cross-deliverable-check.ts";
import { cnNumber } from "./deadline-check.ts";
import { CHECKLIST, typedName } from "./doc-type.ts";
import { heldIn } from "./rewrite-check.ts";

const PLEADING = /答辩(?:状|书|意见)|代理(?:词|意见)|起诉状|上诉状|仲裁申请书|反诉状/;
const LETTER = /律师函|催告函|催款函|催收函/;
const NOT_BODY = /清单|对照表|复核意见|备忘|草稿-|目录|明细|汇总/;
/** 当庭会说、书面不该漏的法律主张。用法律上的固定说法，不收日常词。 */
const TERMS = ["重大过失", "根本违约", "预期违约", "恶意串通", "欺诈", "胁迫", "重大误解", "显失公平", "情势变更", "不可抗力", "格式条款", "表见代理", "不安抗辩", "同时履行抗辩", "先履行抗辩", "诉讼时效", "过失相抵", "人格混同", "善意取得", "举证责任倒置", "可预见", "减损义务", "惩罚性赔偿", "调查取证", "调查令", "申请鉴定", "重新鉴定", "证人出庭"] as const;
const MONEY = /(\d[\d,]*(?:\.\d+)?)\s*元/g;

const isBody = (d: AmountDoc): boolean => d.kind === "docx" && !NOT_BODY.test(typedName(d));
const bodyText = (d: AmountDoc): string => (d.paragraphs ?? []).map((p) => p.text).join("\n");

/** 代理词、答辩状是替谁写的：“接受原告××的委托”；答辩状只有答辩人一方。认不出返回空串。 */
export function sideOf(d: AmountDoc): string {
  const m = /接受\s*(?:本案)?\s*(被上诉人|上诉人|被申请人|申请人|原告|被告)/.exec(bodyText(d).slice(0, 1500));
  return m?.[1] ?? "";
}

const CN = "零一二三四五六七八九十";
/** 合同里有没有第 n 条：认“第3条”“第三条”，也认按“3.1”“3、”“三、”编号的。 */
function hasClause(text: string, n: number): boolean {
  const cn = n <= 10 ? CN[n]! : n < 20 ? `十${CN[n - 10]}` : `${CN[Math.floor(n / 10)]}十${n % 10 ? CN[n % 10] : ""}`;
  return new RegExp(`第\\s*(?:${n}|${cn})(?:\\.\\d+)?\\s*条|(?:^|[\\n\\s；。（(])(?:${n}\\s*[.．、]|${cn}\\s*、)`).test(text);
}

/** 笔录里某一方代理人说的每一句。 */
function spokenBy(side: string, record: string): string[] {
  // 笔录常写简称：原告代理人记“原代：”，被告代理人记“被代：”
  const short = side.startsWith("被") ? "被代" : side === "上诉人" ? "上诉代" : `${side[0]}代`;
  const head = new RegExp(`^\\s*(?:${side}(?:的)?(?:委托)?(?:诉讼)?(?:代理人|代)?[^：:\\n]{0,10}|${short})\\s*[：:]\\s*(.+)$`);
  return record.split(/\n+/).flatMap((l) => {
    const m = head.exec(l);
    return m?.[1] ? [m[1].trim()] : [];
  });
}

const TOKEN = /〔[^〔〕·]{1,8}·[0-9A-Z]{4,16}〕/g;
const flat = (s: string): string => s.replace(/[\s　"'“”‘’「」『』《》〈〉（）()【】[\]〔〕，,。．.、；;：:！!？?—\-…·]/g, "");
const sentences = (t: string): string[] => t.split(/(?<=[。；！？\n])/).map((x) => x.trim()).filter(Boolean);

/**
 * 加引号的原话和材料对不上：去掉标点逐字找不到，却和材料里某一句八九成相同——是改了字、漏了词，不是概括（概括相差更多，也不该加引号，由别的规则管）。
 * 代号处切开分段比；材料里带人名、正文把人名去掉的也算改字。
 */
export function alteredQuotes(text: string, materials: readonly { filename: string; content: string; norm: string }[]): { quote: string; filename: string; source: string }[] {
  const out: { quote: string; filename: string; source: string }[] = [];
  for (const m of text.matchAll(/“([^“”]{12,240})”/g))
    for (const piece of m[1]!.split(TOKEN).flatMap((x) => x.split(/……|\.{3,}|…/))) {
      const f = flat(piece);
      if (f.length < 12 || materials.some((x) => x.norm.includes(f))) continue;
      let best: { r: number; filename: string; source: string } | null = null;
      for (const x of materials)
        for (const line of x.content.split(/\n+/)) {
          if (flat(line).length < 8) continue;
          // 引的那几个字几乎都在这一行里，长短也相当
          const r = heldIn(piece, line);
          if (r >= 0.85 && (!best || r > best.r)) best = { r, filename: x.filename, source: line.trim().slice(0, 120) };
        }
      if (best) out.push({ quote: piece.trim().slice(0, 80), filename: best.filename, source: best.source });
    }
  return out;
}

/** 判决“本院认为”里点名我方认可、没举证、陈述矛盾的句子：二审对方一定会引。 */
export function judgmentReasons(content: string): string[] {
  const at = content.search(/本院认为|仲裁庭认为|本委认为/);
  if (at < 0) return [];
  const end = content.slice(at).search(/判决如下|裁决如下|裁定如下/);
  return sentences(content.slice(at, end < 0 ? undefined : at + end)).filter((s) => s.length >= 12 && s.length <= 220 && /(?:认可|承认|自认|自述|陈述|同意|未(?:能)?(?:提交|提供|举证|证明|申请)|没有(?:提交|提供|证据)|不(?:足以|能)证明)/.test(s));
}

export function checkPleadingGaps(docs: readonly AmountDoc[], materials: readonly { filename: string; content: string }[]): CrossIssue[] {
  const out: CrossIssue[] = [];
  const push = (key: string, d: AmountDoc, at: { where: string; text: string }, problem: string, fix: string, judge: boolean, mark?: string): void => {
    out.push({ key: `${key}|${d.filename}`, filename: d.filename, where: at.where, text: at.text.slice(0, 160), problem, fix, must: true, ...(judge ? { judge: true } : {}), ...(mark ? { mark } : {}) });
  };
  const bodies = docs.filter((d) => isBody(d) && PLEADING.test(typedName(d)));
  const lists = docs.filter((d) => CHECKLIST.test(typedName(d)) || /对照表/.test(typedName(d)));
  const listText = lists.flatMap(textsOf).map((c) => c.text).join("\n");
  const normed = materials.map((m) => ({ ...m, norm: flat(m.content) }));
  // 整理件的文件名（去掉编号与扩展名）：名称里带“及、与、汇总、摘录、说明、信息”的不会是证据本来的名称
  const stems = materials.map((m) => m.filename.replace(/\.[a-z0-9]+$/i, "").replace(/^\s*\d{1,3}\s*[-—_.、]\s*/, "").trim()).filter((s) => s.length >= 6 && /汇总|摘录|整理|情况说明|(?:、|及|与).{0,20}(?:信息|记录|资料|材料|流水)$/.test(s));
  const records = materials.filter((m) => /笔录/.test(m.filename) || /^\s*(?:庭审|开庭|法庭)[^\n]{0,8}笔录/.test(m.content.slice(0, 60)));

  for (const d of bodies) {
    const body = bodyText(d);
    const side = sideOf(d);
    // 我方当庭说过的主张不见了：正文、清单都没有，等于不声不响放弃
    if (/代理(?:词|意见)/.test(typedName(d)) && side)
      for (const r of records) {
        const said = spokenBy(side, r.content);
        const gone = TERMS.flatMap((t) => {
          const s = said.find((x) => x.includes(t));
          return s && !body.includes(t) && !listText.includes(t) ? [{ t, s }] : [];
        });
        if (gone[0])
          push(
            "court-claim-gone", d, { where: "全文", text: gone[0].s },
            `《${r.filename}》里我方代理人当庭说过的主张，正文没有写，清单也没有提：${gone.slice(0, 4).map((g) => `“${g.t}”（原话：“${g.s.slice(0, 60)}”）`).join("；")}。代理词少写一条，法庭会当成不再坚持。`,
            "回到笔录看这句话针对哪个争点，在那一段补一小段：主张本身、支撑它的事实与出处、对应的法条（取原文核验）。认为不该再说的，不要自己丢掉：写进核对清单请律师定，并写明理由。", true,
          );
      }
    // 上诉状：判决点名说过的理由，正文与清单都没有碰
    if (/上诉状/.test(typedName(d)))
      for (const j of materials.filter((m) => /判决|裁决/.test(m.filename))) {
        // 对照表按要求把判决原文都抄了一遍，抄了不等于回应：只看正文和核对清单
        const all = [...sentences(body), ...sentences(docs.filter((x) => CHECKLIST.test(typedName(x))).flatMap(textsOf).map((c) => c.text).join("\n"))];
        const left = judgmentReasons(j.content).filter((s) => !all.some((x) => heldIn(s, x) >= 0.45));
        if (left[0])
          push("judgment-reason", d, { where: "上诉理由", text: left[0] }, `判决说过的这几句理由，上诉状没有回应，清单也没有提：${left.slice(0, 4).map((s) => `“${s.slice(0, 80)}”`).join("；")}。二审里对方一定会引。`, "逐句决定：不认可的，在对应的上诉理由里正面回应（事实不是这样、或就算这样为什么也不影响结论）；确实不好回应的，写进核对清单请律师定。引判决原文时不要停在对我方不利的那句前面。", true);
      }
    // 笔录首部已写明我方律师与律所，正文仍留空
    const blank = (d.paragraphs ?? []).find((p) => /【待填[^】]*】[^。；]{0,8}(?:律师事务所|律师)|(?:代理人|律师)[：:]?\s*【待填/.test(p.text));
    if (blank) {
      const known = records.find((r) => new RegExp(`${side || "(?:原告|被告|申请人|被申请人|上诉人|被上诉人)"}(?:的)?委托(?:诉讼)?代理人[：:][^\\n]{2,30}律师事务所`).test(r.content));
      if (side && known) push("agent-known", d, blank, `《${known.filename}》首部已经写明我方代理律师的姓名和律师事务所，正文这里仍留着【待填】。`, "照笔录首部填上姓名与律所，核对清单写一句“代理人信息取自笔录首部，请核对”；笔录没有写的（执业证号、电话）才留【待填】。", false, /【待填[^】]*】/.exec(blank.text)![0]);
    }
    // 请求写成区间（“－”在这些文书里多是减号，不当“至”认）
    const range = (d.paragraphs ?? []).find((p) => /请求|判令/.test(p.text) && /\d[\d,.]*\s*元?\s*(?:至|到|~|～)\s*\d[\d,.]*\s*元/.test(p.text.replace(/每[^。；]{0,8}元/g, "")) && /(?:请求|判令|备位)[^。；]{0,80}\d[\d,.]*\s*元?\s*(?:至|到|~|～)\s*\d[\d,.]*\s*元/.test(p.text));
    if (range) push("claim-range", d, range, "请求的金额写成了一个区间。法院只能按一个确定的数判，写区间等于先告诉对方我方能退到哪里。", "请求里只写一个确定的数；退一步的数、区间只留在计算明细和给律师的清单里。", true);
    // 我方先提的请求，正文自己写出一个更低的数：替法官找好了台阶（律师第九轮 H2）。答辩、上诉、代理意见里退一步的算法照常
    const lower = /起诉状|仲裁申请书/.test(typedName(d)) && !/答辩|反诉答辩/.test(typedName(d)) ? (d.paragraphs ?? []).flatMap((p) => p.text.split(/(?<=[。；])/).map((t) => ({ where: p.where, text: t.trim() }))).find((p) => /退一步|退而言之|即使|即便|纵使/.test(p.text) && /(?:仍|亦|也)(?:应|须|需|不(?:低|少)于)[^。；]{0,60}\d[\d,]*(?:\.\d+)?\s*(?:万)?元/.test(p.text)) : undefined;
    if (lower) push("claim-fallback", d, lower, "起诉状（申请书）自己写出了一个更低的数：等于先告诉法官和对方我方能退到哪里。", "只留道理，把数删掉（“退一步说，即使……，也只是……，不免除被告的责任”）；这个数和算式写进给律师的清单，要不要写进正文请律师定。律师明说两种算法都写进正文的，照写。", true);
    // 写给助手的话贴进了正文
    const told = (d.paragraphs ?? []).find((p) => /(?:原告|被告|我方|答辩人|申请人|被申请人|上诉人|被上诉人)的立场(?:是|为)\s*[：:]/.test(p.text));
    if (told) push("told-as-text", d, told, "这一句是律师在争点页写给起草人的说明，原样贴进了交给法庭的文书。", "按这句说明的意思改写成对法庭说的话：直接写请求和理由，不写“我方的立场是”，不写“由法庭定”。", false);
    // 清单里写着我方可以少付的钱，正文却认了欠款
    if (/答辩/.test(typedName(d))) {
      const spare = lists.flatMap(textsOf).find((c) => /反诉/.test(c.text) && /减租|减免|减价|扣减|扣除|抵扣|抵销|赔偿/.test(c.text) && /合同(?:第|约定)|第[^。；]{1,8}条/.test(c.text) && [...c.text.matchAll(MONEY)].some((m) => Number(m[1]!.replace(/,/g, "")) >= 1000));
      const owes = (d.paragraphs ?? []).find((p) => /(?:尚|仍|还)(?:应|需|须)?(?:支付|欠付?|欠)[^。；]{0,20}\d[\d,.]*\s*元|认可[^。；]{0,12}欠付[^。；]{0,30}\d[\d,.]*\s*元/.test(p.text));
      if (spare && owes) {
        // 有算式的只看等号后面的结果（月租、日租这些基数正文里本来就有）
        const results = [...spare.text.matchAll(/[＝=]\s*(\d[\d,]*(?:\.\d+)?)\s*元/g)].map((m) => m[1]!);
        const sums = (results.length > 0 ? results : [...spare.text.matchAll(MONEY)].map((m) => m[1]!)).filter((n) => Number(n.replace(/,/g, "")) >= 1000);
        if (!sums.some((n) => body.includes(n)))
          push(
            "own-offset", d, owes,
            `清单里写着我方可以少付的一笔（“${spare.text.replace(/\s+/g, "").slice(0, 90)}……”），只当反诉备选；正文没有提它，却写明还欠多少。合同约定可以减、可以扣的钱，在答辩里直接主张减免或抵销就行，不必反诉。`,
            "律师没有明确说不主张这笔的：在对应那一项里写明按哪一条减、几天、怎么算出来，重算认可的欠款，答辩请求、结尾和计算明细一并改。律师说过不主张的，不改，在清单写明少主张多少。", true,
          );
      }
    }
  }

  for (const d of docs) {
    const outward = isBody(d) && (PLEADING.test(typedName(d)) || LETTER.test(typedName(d)));
    if (outward) {
      const un = textsOf(d).find((c) => /[（(](?:原文|条文|效力|出处)?(?:待核实?|未核对|待核验)[）)]/.test(c.text));
      if (un) {
        const s = un.text.split(/(?<=[。；])/).find((x) => /[（(](?:原文|条文|效力|出处)?(?:待核实?|未核对|待核验)[）)]/.test(x)) ?? un.text;
        const theirs = /(?:原告|被告|对方|申请人|被申请人|上诉人|被上诉人)[^。；]{0,10}(?:主张|援引|引用|称|认为|依据)/.test(s);
        push(
          "unverified-outward", d, { where: un.where, text: s }, "交给法庭或对方的文书里写着“原文待核”，等于告诉对方我方没有查过。",
          theirs ? "这是对方援引的规则：改成“对方没有说明该规则的具体条文与现行效力”，把“待核”两个字和该怎么查写进核对清单。" : "这一处依据没有核过原文：能取到原文的核验后去掉括注；取不到的，正文不引它，换成核验过的依据，待核的写进核对清单。", false, /[（(](?:原文|条文|效力|出处)?(?:待核实?|未核对|待核验)[）)]/.exec(s)?.[0],
        );
      }
    }
    if (outward) {
      // 原话改了字还留着引号
      const alts = (d.paragraphs ?? []).flatMap((p) => alteredQuotes(p.text, normed).map((a) => ({ p, a })));
      const alt = alts[0];
      // 只报第一处，改完一处又冒出下一处：一次列全
      if (alt) push("quote-altered", d, alt.p, `引号里的话和材料不一样：${alts.slice(0, 5).map(({ a }) => `写的是“${a.quote}”，《${a.filename}》里是“${a.source}”`).join("；")}。`, "照材料逐字改回来，要省略的用省略号；想概括的去掉引号。同一份文书里其他引号也对一遍。", false, alt.a.quote.slice(0, 20));
      // 案卷整理件的名称、行号
      const srcs = (d.paragraphs ?? []).map((p) => ({ p, m: /第[^。；，]{1,8}部分第\s*\d+\s*(?:[—\-－至]\s*\d+\s*)?行/.exec(p.text)?.[0] ?? stems.find((s) => p.text.includes(`《${s}》`)) })).filter((x) => x.m);
      const src = srcs[0];
      if (src?.m) push("source-name", d, src.p, `“${[...new Set(srcs.map((x) => x.m))].slice(0, 5).join("”“")}”是律所整理案卷时用的名称或位置，法庭和对方手里没有这份东西。`, "改成证据名称加证据编号（“一审证据3，银行流水”）；需要指明位置的写日期、金额，不写整理件的部分与行号。", false, src.m);
    }
    // 意见书、答复：结论写成一大段，读的人找不到答案
    if (isBody(d) && /意见书|答复/.test(typedName(d)) && !/审查意见/.test(typedName(d))) {
      const longs = (d.paragraphs ?? []).filter((p) => /结论/.test(p.where) && p.text.length > 320);
      const long = longs[0];
      if (long) push("long-conclusion", d, long, `${longs.length > 1 ? `这 ${longs.length} 段结论都太长` : "这段结论太长"}，几件事挤在一起，读的人找不到自己要的那一句：${longs.map((p) => `“${p.text.replace(/[“”]/g, "").slice(0, 18)}……”（${p.text.length} 字）`).join("、")}。`, "一问一段，每段先写答案（能不能、多少钱、哪天前），再写一个条件，不超过 150 字；理由留在后面的分析里。", false);
    }
    const many = (textsOf(d).map((c) => c.text).join("\n").match(/[（(]原文待核[）)]/g) ?? []).length;
    if (!outward && isBody(d) && /意见书|答复/.test(typedName(d)) && many >= 6)
      push("unverified-many", d, { where: "全文", text: `（原文待核）×${many}` }, `正文里“（原文待核）”出现了 ${many} 处，读的人看不出哪几处要紧。`, "正文去掉逐处括注，只在结论取决于它的地方写一句“以原文核对为准”；文末列一张“待核对原文的依据”表：名称、用在哪一段、核对后结论会不会变。", false);
    // 引了材料里合同没有的条号
    for (const c of textsOf(d)) {
      if (/复核意见|草稿-/.test(d.filename)) break;
      const m = /《([^《》]{2,24}(?:合同|协议))》\s*第\s*(\d{1,2}|[一二三四五六七八九十]{1,3})\s*条/.exec(c.text);
      const n = m ? (cnNumber(m[2]!) ?? 0) : 0;
      if (!m || !n) continue;
      const src = materials.filter((x) => x.filename.includes(m[1]!) || x.content.slice(0, 200).includes(m[1]!));
      if (src.length === 0 || src.some((x) => hasClause(x.content, n))) continue;
      push("clause-missing", d, c, `这里引《${m[1]}》第 ${n} 条，材料《${src[0]!.filename}》里没有这一条${/摘录|节选/.test(src[0]!.filename + src[0]!.content.slice(0, 200)) ? "（材料是摘录）" : ""}。`, "回到那份材料找到真正写这件事的条号改过来；摘录里确实没有的，写“摘录未附该条”，不写条号。", true, m[0]);
      break;
    }
    // 不可能的日期时刻：材料里原本就这么写的（照抄原文）不算
    const odd = /(?<!\d)\d{1,2}\s*时\s*\d{1,2}\s*[日月](?!\d)|(?<!\d)(?:1[3-9]|[2-9]\d)\s*月\s*\d{1,2}\s*日|(?<!\d)\d{1,2}\s*月\s*(?:3[2-9]|[4-9]\d)\s*日|(?<!\d)\d{1,2}\s*时\s*[6-9]\d\s*分/;
    const bad = textsOf(d).map((c) => ({ c, m: odd.exec(c.text) })).find((x) => x.m && !materials.some((m) => m.content.includes(x.m![0])));
    if (bad?.m) push("odd-time", d, bad.c, `“${bad.m[0]}”不是一个可能的日期或时刻，写错了字。`, "回材料核对原来的日期与时刻，改正这一处；同一天的其他写法也看一遍。", false, bad.m[0]);
  }
  return out;
}
