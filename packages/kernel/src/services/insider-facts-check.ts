/**
 * 只在内部材料里说过的不利事实，写进了要交出去的文件（V56 第九轮界面评审 T1）。
 *
 * 真实任务：客户说明写着“10月16日我还签过一张‘加班费已结清’的纸，我手上也没有”，证据目录的“申请对方提供”表里
 * 就多了一行“被申请人留存的2026年10月16日涉及‘加班费已结清’字样的结算文件原件”——等于替对方递上最有力的抗辩，还给了日期。
 * 原有检查只看内部材料本身有没有被列进目录；十一条复核意见也没有一条提到。
 *
 * 认法：内部材料里带不利意味的一句（签过、结清、承认、气话、手上没有、可以谈……），它的引号原话、日期或金额
 * 在其他材料、对方写过的话和律师自己定的口径里都找不到，却出现在对外文书或证据目录里。对我方有利、或别的材料也写着的不算。
 * 规则只认得出引号原话、少见的日期和底线数字。拿四组真实任务的内部说明原样抄进起诉状试过，82 句里只认出 2 句
 * （“请他改成个人原因”这类话没有特征可认），所以另有一次专门的模型核对：把内部说明和要交出去的文书放在一起逐句找，
 * 两边的原句都由程序核对过才算。结论报给修改轮删掉，要不要主动提由律师在核对清单里定。
 *
 * 规则这一路只看得见词，看不懂对谁不利（第十三轮技术评审 M2：十六句对我方有利的话有十句被叫删，律师确认过的也在内）。
 * 所以先认是谁做的事：对方做的、对方认的不算；认不出是谁的只提示、不触发修改；是我方做的才请助手处理，而且允许它写明理由不删（D-656）。
 */
import { withoutUse } from "./material-use.ts";
import { cnNumber } from "./deadline-check.ts";
import { typedName } from "./doc-type.ts";
import type { KernelDb } from "../db.ts";
import type { AmountDoc } from "./amount-check.ts";
import type { CrossIssue } from "./cross-deliverable-check.ts";
import { cnAmountToNumber } from "./deliverable-check.ts";
import { isOutbound } from "./lawyer-ban-check.ts";
import { heldIn } from "./rewrite-check.ts";
import { INSIDER_HEAD, INSIDER_NAME, SHARED, talksToLawyer } from "./insider-names.ts";
import { isAnnex, isToCounterparty, isToSign } from "./outbound.ts";

export interface SourceMaterial {
  filename: string;
  content: string;
  /** 律师标的用途；没标的按文件名和开头几行认。 */
  role?: string | null;
}

/** 我方自己说出来就不利的：签过、认过、没留底、没通知、怕对方提。 */
const ADVERSE = /签(?:过|了|字|的)|结清|两清|承认|认(?:了|过)|放弃|同意过|答应过|气话|(?:没|未)(?:有)?(?:给我)?(?:书面|及时|提前|正式|当面|再)?(?:留|保存|底|通知|告知|催|写|回复|发)|手(?:上|里|头)(?:也)?(?:没|拿不出)|不利|忘(?:了|记)|漏|私下|瞒|怕|担心|(?:别|不要|先别)(?:说|写|提|让)|超(?:过|了)?期|迟(?:了|到|延)|拖(?:了|延)|是真的|我们?(?:自己)?(?:也)?有(?:错|责任)/;
/** 谈判底线：数字写出去就收不回来。 */
const BOTTOM = /可以谈|能谈|底线|最低|最少|至少要|能接受|心理价|也行|也可以|让到|愿意让/;
/** 要给对方签、寄给对方的：里面写的数就是我方开的价 */
const DEALING = (name: string): boolean => isToCounterparty(name) || /函(?=$|[.．（(【\-—_·、\s致])/.test(name);
const BOTTOM_FIX = "开口按能主张的数写：到期多少就写多少，要分期的也从全额往下排；客户能退到哪里只写在给律师的答复里。律师定过就写这个数的，不改，在答复里写明。";
const HAN = /[一-龥]/g;
/** 规则认出来的：删不删先看对谁不利。 */
const LOOK_FIX =
  "先看这件事对谁不利：是我方签过、认过、答应过、没做到、手里拿不出的，从这份文件里删掉这一句（这一行），也不用别的说法暗示，要不要主动提在核对清单里另列一项请律师定；是对方做的事、对方认过的话，或者是我方要用的有利事实，不删，在答复里写明理由。";
const FIX = "从这份文件里删掉这一句（这一行），也不用别的说法暗示。要不要主动提、要不要申请对方出示，在核对清单里另列一项请律师定，写明对方拿出来有什么影响、我方怎么回应。";

const bare = (t: string): string => t.replace(/[\s“”"'‘’「」『』《》]/g, "").replace(/(\d)[,，](?=\d{3})/g, "$1");
/** 归到“月-日”，写法不同的同一天算同一天。 */
export function dayKeys(t: string): string[] {
  const out = [
    ...[...t.matchAll(/(?<!\d)(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]/g)].map((m) => [m[1]!, m[2]!]),
    ...[...t.matchAll(/(?<!\d)\d{4}[-/.](\d{1,2})[-/.](\d{1,2})(?!\d)/g)].map((m) => [m[1]!, m[2]!]),
  ].map(([m, d]) => `${Number(m)}-${Number(d)}`);
  return [...new Set(out)];
}
const quotesOf = (t: string): string[] => [...t.matchAll(/[“‘"「『]([^”’"」』\n]{3,40})[”’"」』]/g)].map((m) => bare(m[1]!)).filter((q) => (q.match(HAN)?.length ?? 0) >= 4);
const sumsOf = (t: string): string[] => [...bare(t).matchAll(/(?<![\d.])(\d+(?:\.\d+)?)\s*(万)?\s*元?/g)].flatMap((m) => (m[2] || /元$/.test(m[0]) ? [String(Math.round(Number(m[1]) * (m[2] ? 10_000 : 1) * 100) / 100)] : []));
/** “十万以上”“二十万”“两百五十万”这种口头说法。 */
const spokenSums = (t: string): string[] =>
  [...t.matchAll(/([零〇一二两三四五六七八九十百千]+)\s*万/g)].flatMap((m) => {
    // “两百五万”口头上就是二百五十万：百后面只剩一位的，按十位算
    const n = cnNumber(m[1]!.replace(/百([一二三四五六七八九])$/, "百$1十"));
    return n ? [String(n * 10_000)] : [];
  });
/** 合同、承诺书里的大写金额：“贰拾万元整”。 */
const capitalSums = (t: string): string[] => [...t.matchAll(/[零壹贰叁肆伍陆柒捌玖拾佰仟万亿]{2,}[元圆][整正]?/g)].flatMap((m) => ((n) => (n ? [String(n)] : []))(cnAmountToNumber(m[0])));
/** 客户要我们写进合同的数（“赔偿上限最低写到五十万”），本来就是给对方看的，不是底 */
const TO_WRITE = /写(?:到|进|成|明|上|入)|(?:合同|协议|条款)里/;
export const pairs = (t: string): Set<string> => {
  const r = t.replace(/[^一-龥]/g, "");
  return new Set(Array.from({ length: Math.max(0, r.length - 1) }, (_, i) => r.slice(i, i + 2)));
};
const sentences = (t: string): string[] => t.split(/(?<=[。；！？\n])/).map((x) => x.trim()).filter((x) => x.length >= 4);

/** 一句里的几个分句：引号里的逗号不断开。 */
function clausesOf(t: string): { text: string; bare: string }[] {
  const masked = t.replace(/[“‘"「『][^”’"」』\n]{1,80}[”’"」』]/g, (q) => "\u0001".repeat(q.length));
  const out: { text: string; bare: string }[] = [];
  let at = 0;
  for (const m of [...[...masked.matchAll(/[，,；;：:]/g)].map((x) => x.index), masked.length]) {
    if (m > at) out.push({ text: t.slice(at, m), bare: masked.slice(at, m) });
    at = m + 1;
  }
  return out;
}
const OBJECT = "(?:给|通知|告知|告诉|跟|向|对|找|和|与|欠|答应|承诺|同意)(?:过|了)?";
/** 客户说明里的一个分句是谁做的事：我方、对方，认不出来沿用上一个分句的。 */
function whoActs(clause: string, prev: "ours" | "theirs" | null, their: string): "ours" | "theirs" | null {
  const us = "(?:我|咱|本人)";
  if (new RegExp(`(?:叫|让|要|逼|催|请|骗|劝)(?:着|了)?${us}`).test(clause)) return "ours";
  const ours = clause.search(new RegExp(`(?<!${OBJECT})${us}`));
  const theirs = clause.search(new RegExp(`(?<!${OBJECT}|让|叫|请|催)(?:${their})`));
  if (ours >= 0 || theirs >= 0) return theirs < 0 || (ours >= 0 && ours < theirs) ? "ours" : "theirs";
  if (new RegExp(`${OBJECT}${us}`).test(clause)) return "theirs";
  if (new RegExp(`(?:${OBJECT}|让|叫|请|催)(?:${their})`).test(clause)) return prev ?? "ours";
  return prev;
}
/** 对外文书里这句话说的是对方做的事：句子里先出现的那一方是对方。认不出我方是哪一方时返回 false。 */
function saysTheyDid(filename: string, text: string, stance: string): boolean {
  const defending = /答辩|应诉/.test(filename) || (!/起诉状|申请书/.test(filename) && /被告|被申请人|被上诉人/.test(stance));
  const suing = !defending && (/起诉状|仲裁申请书|上诉状/.test(filename) || /原告|(?<!被)申请人|(?<!被)上诉人/.test(stance));
  const first = /被告(?!人)|被申请人|被上诉人|原告|申请人|上诉人|答辩人|贵(?:司|方|公司)|我(?:司|方)|对方/.exec(text)?.[0];
  if (!first) return false;
  if (/^(?:贵|对方)/.test(first)) return true;
  return suing ? /^被/.test(first) : defending ? /^(?:原告|申请人|上诉人)$/.test(first) : false;
}

export const isInsider = (m: SourceMaterial): boolean =>
  m.role === "internal" || (!m.role && !SHARED.test(m.filename.replace(INSIDER_NAME, "")) && (INSIDER_NAME.test(`${m.filename}\n${m.content.slice(0, 200)}`) || INSIDER_HEAD.test(m.content))) || (!m.role && talksToLawyer(m.filename, m.content));

/** 本事项里只供我方看的材料（用途标了“内部”，或没标而文件名、写明是给律师看的）：编号的集合。 */
export function insiderDocIds(db: Pick<KernelDb, "all">, matterId: string): Set<string> {
  return new Set(
    db
      .all<{ id: string; filename: string; role: string | null }>(`SELECT d.document_version_id AS id, d.filename, r.role FROM document_versions d LEFT JOIN document_roles r ON r.document_version_id = d.document_version_id AND r.matter_id = d.matter_id WHERE d.matter_id = ?`, [matterId])
      .filter((d) => isInsider({ filename: d.filename, role: d.role, content: "" } as SourceMaterial) || (!d.role && talksToLawyer(d.filename, null)))
      .map((d) => d.id),
  );
}

/** decided：律师自己定过的口径、确认过的事实与论点、对方写过的话——里面有的，不算替对方递出去。at：我方的地位与对方的名称，用来认是谁做的事。 */
export function checkInsiderFacts(docs: readonly AmountDoc[], materials: readonly SourceMaterial[], decided: string, at: { stance?: string | null; counterparty?: string | null } = {}): CrossIssue[] {
  const inside = materials.filter(isInsider);
  if (inside.length === 0) return [];
  const open = `${materials.filter((m) => !isInsider(m)).map((m) => m.content).join("\n")}\n${decided}`;
  const openText = bare(open);
  const openDays = new Set(dayKeys(open));
  // 律师自己说“底线是多少、别让对方知道”，不等于把这个数放出去了
  const openSums = new Set([materials.filter((m) => !isInsider(m)).map((m) => m.content).join("\n"), ...sentences(decided).filter((s) => !BOTTOM.test(s) && !HUSH.test(s))].flatMap((t) => [...sumsOf(t), ...spokenSums(t), ...capitalSums(t)]));
  const named = (at.counterparty ?? "").replace(/[^一-龥A-Za-z0-9]/g, "");
  const their = ["对方", "对面", "(?<!其)他们?", "她们?", "房东", ...(named.length >= 2 ? [named, ...(named.length > 6 ? [named.slice(0, 4)] : [])] : [])].join("|");
  const facts = inside.flatMap((m) =>
    sentences(m.content).flatMap((s) => {
      let who: "ours" | "theirs" | null = null;
      const parts = clausesOf(s).map((c) => ({ ...c, who: (who = whoActs(c.bare, who, their)) }));
      const bottom = parts.some((c) => c.who !== "theirs" && BOTTOM.test(c.text) && !TO_WRITE.test(c.text));
      // 对方做的事、对方认的话不算；没写是谁的留着，下面再看文书里怎么写
      const mine = parts.filter((c) => c.who !== "theirs" && (ADVERSE.test(c.text) || BOTTOM.test(c.text)));
      if (mine.length === 0) return [];
      const said = mine.map((c) => c.text).join("，");
      const quotes = quotesOf(said).filter((q) => !openText.includes(q));
      const days = dayKeys(s).filter((d) => !openDays.has(d));
      const sums = bottom ? [...sumsOf(said), ...spokenSums(said)].filter((x) => !openSums.has(x)) : [];
      return quotes.length + days.length + sums.length > 0 ? [{ file: m.filename, s, quotes, days, sums, words: pairs(said), sure: bottom || mine.some((c) => c.who === "ours") }] : [];
    }),
  );
  if (facts.length === 0) return [];
  const out: CrossIssue[] = [];
  for (const d of docs.filter((x) => isOutbound(x) || isToCounterparty(typedName(x)))) {
    // 合同、协议这类给对方签的：只看客户的底有没有写成了条款里的数（V57 第十八轮：确认书开口要的头一笔，正好是客户说“别让他们知道”的那个数）
    const [court, dealing] = [isOutbound(d), DEALING(typedName(d))];
    const units = [...(d.paragraphs ?? []).flatMap((p) => sentences(p.text).map((text) => ({ where: p.where, text, theirs: saysTheyDid(d.filename, text, at.stance ?? "") }))), ...(d.rows ?? []).map((r) => ({ where: r.where, text: r.cells.map((c) => String(c ?? "")).join("；"), theirs: false }))];
    for (const f of facts) {
      const shown = dealing && f.sums.length > 0 ? units.flatMap((u) => sumsOf(u.text).filter((x) => f.sums.includes(x)).map((sum) => ({ ...u, sum })))[0] : undefined;
      if (shown) {
        out.push({
          key: `insider-bottom|${d.filename}|${shown.sum}`,
          filename: d.filename,
          where: shown.where,
          text: shown.text.slice(0, 160),
          problem: `客户私下说过“${f.s.replace(/[“”]/g, "").slice(0, 60)}”（《${f.file.replace(/\.[A-Za-z0-9]{2,5}$/, "")}》），这份给对方的文件里正好写着 ${Number(shown.sum).toLocaleString("en-US")} 元：对方看得出这是我方的底，也就没有往下谈的余地了`,
          fix: BOTTOM_FIX,
          must: true,
          judge: true,
          regress: true,
        });
        continue;
      }
      if (!court) continue;
      const hit = units.find((u) => {
        if (!f.sure && u.theirs) return false;
        const t = bare(u.text);
        if (f.quotes.some((q) => t.includes(q))) return true;
        const same = [...pairs(u.text)].filter((x) => f.words.has(x)).length;
        if (same >= 2 && dayKeys(u.text).some((x) => f.days.includes(x))) return true;
        return f.sums.length > 0 && /调解|和解|协商|谈/.test(u.text) && sumsOf(u.text).some((x) => f.sums.includes(x));
      });
      if (!hit) continue;
      const key = `insider-fact|${d.filename}|${[...f.quotes, ...f.days, ...f.sums][0]}`;
      if (out.some((x) => x.key === key)) continue;
      out.push({
        key,
        filename: d.filename,
        where: hit.where,
        text: hit.text.slice(0, 160),
        problem: `这件事只有内部材料《${f.file.replace(/\.[A-Za-z0-9]{2,5}$/, "")}》里说过（“${f.s.replace(/[“”]/g, "").slice(0, 60)}”），其他材料和对方都没有提过，却写进了要交出去的文件。要是对我方不利，对方看到就知道可以拿它来对付我方。`,
        fix: LOOK_FIX,
        must: f.sure,
        judge: true,
        regress: true,
      });
    }
  }
  return out;
}


/**
 * 内部审查稿里要拿去给对方的文字（V56 真实任务：融资租赁合同审查）：稿子本身写着“不得发送对方”，里面的首选条文却是要原样抄进补充协议的。
 * 那次首选条文里写着“综合成本不超过 8%”（老板的红线）和“乙方因客户扣款每日 15,000 元”（我方客户的罚则），发出去等于亮底牌。
 * 清单取“首选修改、可退让”这些列，正文取“首选……：”“替换为以下条文……：”后面那一段；底线、理由、原文不取。没有这类条文时返回空串。
 */
const SEND_COL = /^(?:首选|建议|推荐)?(?:修改|条文|替换|文字|写法)|^首选|^可退让|^退让|^替换|修改后|拟改/;
const KEEP_COL = /底线|理由|影响|原文|依据|说明/;
const SEND_AT = /(?:首选|可退让|备选|替换)[^：:\n。；]{0,40}[：:]/g;
const STOP_AT = /(?:原文|建议底线|底线|理由|说明|依据|风险|影响)[^：:\n。；]{0,12}[：:]|(?:可退让|退让|建议底线|底线)(?:为|是|到|死守)/;
export function clausesToSend(d: { filename: string; text: string }, only?: RegExp): string {
  if (!/审查|审核|修改意见|问题清单|谈判|风险清单/.test(d.filename)) return "";
  const out: string[] = [];
  let cols: number[] = [];
  for (const line of d.text.split("\n")) {
    const cells = line.split("\t");
    if (cells.length >= 4) {
      const heads = cells.flatMap((c, i) => (c.length <= 20 && SEND_COL.test(c.trim()) && !KEEP_COL.test(c) ? [i] : []));
      if (heads.length > 0) cols = only ? heads.filter((i) => only.test(cells[i]!)) : heads;
      else for (const i of cols) if ((cells[i] ?? "").trim().length >= 12) out.push(cells[i]!.trim());
      continue;
    }
    cols = [];
    for (const m of line.matchAll(SEND_AT)) {
      if (only && !only.test(m[0])) continue;
      const rest = line.slice(m.index + m[0].length).split(SEND_AT)[0]!.split(STOP_AT)[0]!.trim();
      if (rest.length >= 12) out.push(rest);
    }
  }
  return [...new Set(out)].join("\n");
}
/** 对方看过、经手过的：合同、往来、聊天记录。写进条文不算漏。 */
const SEEN = new RegExp(`${SHARED.source}|微信|聊天|短信|邮件|往来|纪要|报价单`);
const unseen = (m: SourceMaterial): boolean => isInsider(m) || (!m.role && !SEEN.test(m.filename));
/** 两句里有同一个硬数：百分比、金额、几月几日。条文里没有它的不报——光是意思相近，多半是我方本来就要写的条件（真实成果五件重放：九处里八处是这样）。 */
const hardNumbers = (t: string): string[] => [...dayKeys(t).map((x) => `d${x}`), ...[...bare(t).matchAll(/\d+(?:\.\d+)?(?:%|％)|\d{3,}(?:\.\d+)?(?=元|万)|\d+(?:\.\d+)?万/g)].map((m) => m[0].replace("％", "%"))];
/** 内部那句话说的是红线或损失：写进条文必须改；只是同一个数的（加固费估算）提示律师看一眼。 */
const RED_LINE = /不(?:能|得|可)?(?:超过|超|低于|少于|高于)|最多|最少|最低|最高|至少|底线|红线|扣款|扣\s*\d|罚|违约金|取消(?:项目|订单|合作)|可以谈|能让|亏/;
/** 说的是我方能接受到哪：“可以接受四百五十万，最多不超过五百万”。 */
const LIMIT = /不(?:能|得|可)?(?:超过|超|低于|少于|高于)|最多|最少|最低|最高|至少|底线|红线/;
const ACCEPT = /可以(?:接受|谈|让)|能(?:接受|让)|愿意|接受/;
/**
 * 拟给对方的条文里出现同一个数，是不是我方报出去的价（V57 经销合同真实任务）：首选条文总要写一个数，写的是客户说“可以接受”的那个，
 * 不是说“最多”的那个，就是报价，不是漏底；“可退让”那一栏写的本来就是能让到的数，这份稿子又写明不发对方，也不算。
 * 原来两种都列成“必须改”，助手没法改（条文不写数就没有内容），任务被记成部分完成。
 */
function ourOffer(told: string, said: string, fallback: string): boolean {
  const parts = clausesOf(told.replace(/(\d)[,，](?=\d{3})/g, "$1")).map((c) => c.text);
  const shared = hardNumbers(said).filter((n) => hardNumbers(told).includes(n));
  const from = parts.filter((c) => hardNumbers(c).some((n) => shared.includes(n)));
  if (!parts.some((c) => ACCEPT.test(c) || LIMIT.test(c)) || from.some((c) => /扣款|扣\s*\d|罚|账上|资金|亏/.test(c))) return false;
  if (from.length > 0 && from.every((c) => ACCEPT.test(c) && !LIMIT.test(c))) return true;
  return said.replace(/\s/g, "").length >= 6 && fallback.replace(/\s/g, "").includes(said.replace(/\s/g, ""));
}
const REDLINE = /（修订(?:后全文|稿)）/;
const NAME_FIX = "把名称换成不点名的说法（“签约前已经销的其他品牌”“其他合作方”），效果一样；要不要点名在给律师的清单里另列一项，写明点了名对方就知道什么。";
const HINT_FIX = "把这半句删掉。原稿里本来没有这一条的，不用替自己写上：不写就是没有这项约定、没有承认。对方问起来怎么答，写进给律师的清单。";
/** 不要让对方知道。 */
const HUSH = /(?:不能|不要|别|不想|先别|暂时不|千万别|勿)[^，。；]{0,8}(?:让|给|跟|和|对|向|告诉|透露|提|讲|说|知道|声张)|保密|瞒|不方便(?:说|讲|透露)|(?:还)?不知道|别提/;
const OWN_FIX = "把这一句从合同里删掉，或者改成不露原因的写法（“甲方放款前有权复核前条各项条件，条件未满足的，可以暂不放款”）；我方自己要核、要备的事，写进给律师的清单和给委托人的说明。";
const CLAUSE_FIX = "改成中性写法：条文里只写双方的权利义务，去掉我方的价格红线、资金情况、客户的名称和节点、客户那边的扣款标准；底线留在内部稿“底线”那一栏。首选条文要和首选方案一致。";
/** 要核的文书与其中要核的文字：对外文书、给对方签的合同核全文，内部审查稿只核拟给对方的条文。whole：整份都是给对方的。 */
function outgoing(docs: readonly { filename: string; text: string }[]): { filename: string; text: string; clauses: boolean; whole?: boolean }[] {
  return docs.flatMap((d): { filename: string; text: string; clauses: boolean; whole?: boolean }[] => {
    if (isOutbound({ filename: d.filename } as AmountDoc) && !/内部稿/.test(d.filename)) return [{ ...d, clauses: false }];
    // 带修订痕迹的那份合同直接发给对方（V57：经销合同修订稿写着客户在卖的竞品牌子，三道核对都没看它）
    if (REDLINE.test(d.filename)) return [{ ...d, clauses: true }];
    // 我方起草、要给对方签的：对方逐字看（公司间借款新案：合同里写了“发现出款资金包含金融机构贷款的，甲方可以不放款”）
    if (/\.docx$/i.test(d.filename) && isToSign(d.filename)) return [{ ...d, clauses: true, whole: true }];
    if (isAnnex(d.filename)) return [{ ...d, clauses: true, whole: true }];
    const text = clausesToSend(d);
    return text ? [{ filename: d.filename, text, clauses: true }] : [];
  });
}

/**
 * 一次小核对：我方内部说明里的话有没有漏进要交出去的文书。各部分均为代号形态。没有内部材料或没有对外文书时返回 null，不发请求。
 */
export function insiderCheckMessages(p: { docs: readonly { filename: string; text: string }[]; materials: readonly { filename: string; text: string; role?: string | null }[]; orders: readonly { at: string | null; text: string }[]; confirmed?: readonly string[] }): { role: "system" | "user"; content: string }[] | null {
  const docs = outgoing(p.docs);
  const clauses = docs.some((d) => d.clauses);
  const mats = p.materials.map((m) => ({ ...m, content: m.text }));
  // 核条文时，对方没见过的材料（财务测算、银行报价、我方客户的节点）都算内部的
  const mine = docs.every((d) => d.clauses) && docs.some((d) => !d.whole) ? unseen : isInsider;
  const inside = mats.filter(mine);
  if (docs.length === 0 || inside.length === 0) return null;
  let room = 40_000;
  const rest = mats.filter((m) => !mine(m)).flatMap((m) => {
    const t = m.text.slice(0, Math.min(room, 12_000));
    room -= t.length;
    return t ? [`--- 《${m.filename}》 ---\n${t}`] : [];
  });
  return [
    {
      role: "system",
      content: [
        "你是本所的复核律师，只做一件事：看我方内部说明里的话，有没有漏进要交给对方、法院或仲裁委的文书。证据目录也算，包括“申请对方提供”“证明目的”“备注”这些栏。别的问题一概不提。",
        "什么算漏：",
        "1. 只有内部说明里说过、对我方不利的事实（签过什么、答应过什么、谁叫谁改了写法、没有通知、自己也有过错、手里拿不出某份东西），文书写了、暗示了，或者请求对方把那份东西拿出来。",
        "2. 谈判底线、心理价位、能让到多少、内部分工与内部的意见。",
        "3. 只有内部说明里出现过的名称：客户还在卖的别家牌子、正在接触的买方或下一家单位、下游客户、投资人。文书点了名，对方就知道了。这一类第四栏以“点名：名称”开头，再写对方怎么用。",
        ...(clauses ? ["4. 有的文书标着“拟给对方的条文”：这些字会原样抄进补充协议。把老板的价格红线、我方账上有多少钱、我方客户是谁、客户给的节点和扣款标准写进条文，都算漏。标的、规格、价款、付款与交货期限、违约责任本来就是条文要写的，不算；我方要争取的内容本身（谁不提供担保、哪些事可以做、哪些责任不承担）也不算，条文总要写出我方要什么。只有让对方看出我方为什么急、能让到多少、不成会损失多少的才算。"] : []),
        ...(docs.some((d) => d.whole) ? ["5. 我方起草、要给对方签的合同和决议：我方自己要管的事写成了条款，对方读到就知道我方哪里有问题。我方欠着银行贷款、内部说明要求钱不能从那里出，合同里却写“发现出款资金含金融机构贷款的，我方可以不放款”；对方没听过的内部设想（预签过户文件、先拖着不发货），合同里专门写一条不采用。这一类第四栏以“自曝：”开头，写对方凭它能主张什么。双方本来就要谈的条件、对方的义务和保证不算。"] : []),
        "另有一类：没有照写内部的话，却露了口风。内部说明里写着不要让对方知道、先别跟他们讲的事，文书里有一句话，对方读到就会往那上面想：另有一家投资方在谈、要瞒着这一家，条文里却写“有权与其他投资方接洽”；有一批检测不合格，函里却写“检测材料应当按产品批次准确使用”。原来没有人提的事，我方主动提一句，就是露口风。这一类第四栏以“口风：”开头，写对方会追问什么。",
        "什么不算：文书这句话和内部说明说的相反、或者内部说明承认不是那么回事的（“从未收到询问”，内部说明写着来过电话）——内部的话并没有写出去，另有人专门核；别的材料里也写着的，或者对方已经说过、我方只是在回应的；律师交代里让写的、律师逐条确认过的事实；对我方有利的事实（对方做的事、对方承认过的话，哪怕只有客户说得出来）；材料里能看出来的日期、金额、经过；只讲法律的话。把握不大的不列。",
        "输出：每处一行，用竖线隔开四栏——内部说明里的原话（一字不差抄一段，8～60 字）｜文件名｜漏进去的原句（一字不差抄一段，8～80 字）｜对方看到后能怎么用（一句话）。一处都没有，只输出：无。",
      ].join("\n"),
    },
    {
      role: "user",
      content: [
        "=== 我方内部说明（对方看不到） ===",
        ...inside.map((m) => `--- 《${m.filename}》 ---\n${m.text.slice(0, 8_000)}`),
        ...(rest.length > 0 ? ["", "=== 案卷里的其他材料（这里写着的，不算漏） ===", ...rest] : []),
        ...(p.orders.length > 0 ? ["", "=== 律师的交代（让写的照写，不算漏） ===", ...p.orders.map((o) => `- ${o.at ? `${o.at.slice(0, 80)} → ` : ""}${o.text.slice(0, 500)}`)] : []),
        ...((p.confirmed ?? []).length > 0 ? ["", "=== 律师逐条确认过的事实与论点（写了不算漏） ===", ...p.confirmed!.slice(0, 60).map((t) => `- ${t.slice(0, 200)}`)] : []),
        "",
        "=== 要交出去的文书（最新版） ===",
        ...docs.map((d) => `--- 《${d.filename}》${d.whole ? "（我方起草，整份给对方签）" : d.clauses ? "（内部稿，下面只列其中拟给对方的条文）" : ""} ---\n${d.text.slice(0, 40_000)}`),
      ].join("\n"),
    },
  ];
}

/** told：内部材料里的那句话，合并“漏了”与“说反了”时用。 */
export type InsiderIssue = CrossIssue & { told?: { src: string; text: string } };

/** 内部原话、文件、漏进去的原句三样都对得上的才算；同一份文件至多 6 处。 */
export function parseInsiderCheck(text: string, docs: readonly { filename: string; text: string }[], materials: readonly { filename: string; text: string; role?: string | null }[], confirmed: readonly string[] = []): InsiderIssue[] {
  const flat = (t: string): string => t.replace(/[\s“”"'‘’｜|《》]/g, "");
  const mats = materials.map((m) => ({ ...m, content: m.text }));
  const out0 = outgoing(docs);
  const mine = out0.every((d) => d.clauses) && out0.some((d) => !d.whole) ? unseen : isInsider;
  const inside = mats.filter(mine);
  const open = flat(mats.filter((m) => !mine(m)).map((m) => m.text).join("\n"));
  const out: InsiderIssue[] = [];
  for (const line of text.split(/\n+/)) {
    const c = line.split(/[｜|]/).map((x) => x.trim()).filter((x, i, a) => x || (i > 0 && i < a.length - 1));
    if (c.length < 4) continue;
    const [told, file, said, why] = [c.at(-4)!, c.at(-3)!, c.at(-2)!, c.at(-1)!];
    const src = inside.find((m) => flat(m.text).includes(flat(told)));
    const doc = out0.find((d) => flat(d.filename).replace(/\.(?:docx|xlsx)$/, "") === flat(file).replace(/\.(?:docx|xlsx)$/, "") || (flat(file).length >= 4 && (flat(d.filename).includes(flat(file).replace(/\.(?:docx|xlsx)$/, "")) || flat(file).includes(flat(d.filename).replace(/\.(?:docx|xlsx)$/, "")))));
    if (!src || !doc || flat(told).length < 6 || flat(said).length < 6 || !flat(doc.text).includes(flat(said)) || open.includes(flat(told))) continue;
    // 律师逐条确认过的事实，照着写不算漏（D-656）
    if (!doc.clauses && confirmed.some((x) => heldIn(said, x) >= 0.7)) continue;
    const name = /^点名[：:]\s*[“"'「]?([^，,。；;：:“”"'「」\s]{2,24})/.exec(why)?.[1];
    // 露口风的：内部那句话旁边要真写着别让对方知道
    const hint = /^口风[：:]/.test(why) && ((i) => i >= 0 && HUSH.test(flat(src.text).slice(Math.max(0, i - 120), i + flat(told).length + 120)))(flat(src.text).indexOf(flat(told)));
    const named = name !== undefined && flat(told).includes(flat(name)) && flat(said).includes(flat(name)) && !open.includes(flat(name));
    if (name !== undefined && !named) continue;
    if (/^口风[：:]/.test(why) && !hint) continue;
    // 自曝的：给对方签的整份合同里，和内部那句话至少说着同一样东西（“也是从银行贷的流动资金”对“出款资金包含金融机构贷款”只有一个词相同）
    const own = doc.whole === true && /^自曝[：:]/.test(why) && [...pairs(said)].filter((x) => pairs(told).has(x)).length >= 1;
    if (/^自曝[：:]/.test(why) && !own) continue;
    if (doc.clauses && !named && !hint && !own && !hardNumbers(told).some((x) => hardNumbers(said).includes(x))) continue;
    if (doc.clauses && !named && !hint && !own && REDLINE.test(doc.filename) && !RED_LINE.test(told)) continue;
    if (doc.clauses && !named && !hint && !own && ourOffer(told, said, clausesToSend(docs.find((d) => d.filename === doc.filename)!, /退让|备选/))) continue;
    const key = `insider-said|${doc.filename}|${flat(told).slice(0, 16)}`;
    if (out.some((x) => x.key === key) || out.filter((x) => x.filename === doc.filename).length >= 6) continue;
    out.push({ key, filename: doc.filename, where: doc.clauses ? "拟给对方的条文" : "正文", text: said.replace(/^[“"]|[”"]$/g, "").slice(0, 160), told: { src: withoutUse(src.filename).replace(/\.[A-Za-z0-9]{2,5}$/, ""), text: told }, problem: `正文写着“${said.replace(/[“”"]/g, "").slice(0, 60)}”，来处是内部材料《${withoutUse(src.filename).replace(/\.[A-Za-z0-9]{2,5}$/, "")}》（“${told.replace(/[“”"]/g, "").slice(0, 60)}”），只该律师知道，不该写进${doc.clauses ? "拟给对方的条文" : "要交出去的文件"}。${why.replace(/^口风[：:]\s*/, "这句话会露出口风：").replace(/^自曝[：:]\s*/, "对方读到就知道我方哪里有问题：").replace(/^点名[：:]\s*[“"'「]?([^，,。；;：:“”"'「」\s]{2,24})[”"'」]?[，,。；;：:]?\s*/, "点名了“$1”，").replace(/[。.]$/, "").slice(0, 100)}。`, fix: named ? NAME_FIX : hint ? HINT_FIX : own ? OWN_FIX : doc.clauses ? CLAUSE_FIX : FIX, must: named || hint || own || !doc.clauses || (!doc.whole && RED_LINE.test(told)), regress: true, ...(hint || own ? { judge: true } : {}), mark: said.replace(/^[“"]|[”"]$/g, "").slice(0, 24) });
  }
  return out;
}
