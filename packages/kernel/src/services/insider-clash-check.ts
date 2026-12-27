/**
 * 对外文书里有没有哪句话和我方内部材料里的事实相反（V56 第十轮界面评审 U1）。
 *
 * 真实任务：客户说明写着“880-062 号机 8 月下旬坏过，我们派人去换了主轴”，起诉状却写“被告直至 11 月 6 日才首次提出质量说法”——
 * 这句还是独立复核列为“必须改”加进去的。对方拿出 8 月的报修记录，我方整段质量抗辩的可信度都没了。
 * insider-facts-check 管的是“别漏出去”，这里管的是“别说反了”：只问这一件事，单独问一次；两边的原句都由程序核对过才算。
 * 同一次还看两件同样会自己打脸的事（第八轮律师评审，D-919）：随函附送、引用的文件，内部有人说过它有错；内部稿自己写着“材料没有”“没有核实”的事，对外写成了事实。
 * 改法是把话收到站得住的范围，内部材料里的事本身不写进对外文书。没有内部材料、没有对外文书，或文书里没有断言的，不发请求。
 */
import type { AmountDoc } from "./amount-check.ts";
import type { CrossIssue } from "./cross-deliverable-check.ts";
import { isInsider, type InsiderIssue, pairs } from "./insider-facts-check.ts";
import { INSIDER_NAME, SHARED } from "./insider-names.ts";
import { withoutUse } from "./material-use.ts";
import { isOutbound } from "./lawyer-ban-check.ts";

type Doc = { filename: string; text: string };
type Material = { filename: string; text: string; role?: string | null };
/** 把话说满的说法：时间上的“首次”“直至”，次数上的“从未”“始终”，履行上的“依约”“全部”“按期”。没有这类话的文书不会和内部说明撞上。 */
export const ASSERTS = /首次|第一次|首度|直至|直到|才(?:首次|提出|告知|反映)|从未|从来|未曾|不曾|始终|一直|自始|始自|没有(?:任何|提出|收到|告知|通知|异议)|未(?:提出|收到|告知|通知|反映|曾)|依约|按约|如约|按时|按期|如期|及时|全部|完全|均(?:已|未|由)|如实|唯一|仅(?:有|此)|不存在/;

/** 只有我方知道的事：内部说明，外加律师口述的案情（标成“我方材料”的也算——口述里的事是真的，文书说反了一样站不住）。 */
const ours = (m: Material): boolean => isInsider({ ...m, content: m.text }) || (INSIDER_NAME.test(m.filename) && !SHARED.test(m.filename.replace(INSIDER_NAME, "")));
const KEEP_QUIET = /(?:不要?|别|勿|先不)(?:主动)?(?:提(?!供|交|出|前|起|高)|说(?!明|清)|告诉|讲)/;
const flat = (t: string): string => t.replace(/[\s“”"'‘’｜|《》]/g, "");
const stem = (t: string): string => flat(t).replace(/\.(?:docx|xlsx)$/i, "");
const ENCLOSED = /随(?:本)?(?:函|信|文)|附(?:送|上|件|后)|一并(?:送交|提供|交付|送达)/;
/** 内部稿里承认没有依据的说法。 */
const UNPROVEN = /(?:材料|证据|记录|文件)[^。；\n]{0,14}(?:未|没有|无)[^。；\n]{0,6}(?:包含|载明|记载|提供|见|显示|证明|直接证据)|(?:尚)?未(?:经)?(?:核实|查明|核对)|没有(?:核实|证据|直接证据)|(?:待|还需|仍需|需要)(?:核实|查明)/;
/** 说的是没有原件、记录，经过在我方材料里写着：缺证据，不是没有依据（律师第十轮火灾案：报案经过见于我方材料，起诉状三处被判“整条理由就塌了”）。 */
const ONLY_PAPER = /(?:见于|载于|记载于|记载在|出自|来自)[^。；]{0,10}《[^》]+》|未见[^。；]{0,24}(?:实物|原件|复印件)/;
/**
 * 交件前例行再看一遍的提醒：不是说它错了（V57 第十一轮执行案：“正式提交前须按最新公布报价复核”让申请书的债权总额与计算明细整份撤下）。
 * “尚未核实”“仍待核实”“没有证据”不是例行提醒：那正是这道核对要拦的（架构第十一轮 G4）。
 */
const ROUTINE = /(?:提交|起诉|立案|开庭|盖章|发出|定稿|签字|申请)[^。；]{0,4}前[^。；]{0,16}(?:核对|复核|更新|调取|取得|重算)|(?:仍需|还需|应当?|须|需要?)[^。；]{0,10}(?:核对|复核|更新|调取)|以(?:最新|当日|实际|银行|法院)[^。；]{0,12}为准|暂按|暂计/;
const UNSURE = /未(?:经)?(?:核实|查明|核对|证实)|待(?:核实|查明|证实)|还需核实|没有(?:核实|证据|直接证据|记载)|到底|是否/;
/** 律师、委托人自己说的，或者写明“按没有退、没有告知主张”的：事实有来处，缺的是书证（花材款、逾期交房两件真实任务，律师口述的欠款被判“整条理由就塌了”）。 */
const AS_TOLD = /(?:律师|委托人|客户|当事人)[^，。；]{0,4}(?:口述|自述|陈述|说明)|按(?:未|没有?)[^，。；]{1,12}主张/;
/**
 * 递交之前要先做、做了就是真的事（今天要发的查账函、要寄的催告）：内部稿写“发出后补填日期和回执”，不是说没有这回事。
 * 诉状里那句不能删——发函正是为了补上这个前提（股东查账案：复核叫删，诉状里就没有“已经正式请求过”）。
 */
const TO_DO_FIRST = /(?:发(?:函|出|送)|寄(?:出|送)|送达|妥投|催告|通知|申报|报案|递交|立案)[^。；]{0,10}(?:后|之后|以后|完成后)[^。；]{0,16}(?:补|填|确认|更新|附)/;
const TO_COURT = /起诉状|诉状|申请书|申报书|答辩|代理词/;
const todoIssue = (key: string, filename: string, said: string): CrossIssue => ({
  key,
  filename,
  where: "正文",
  text: said.replace(/[“”"]/g, "").slice(0, 160),
  problem: `正文写着“${said.replace(/[“”"]/g, "").slice(0, 60)}”，这件事递交之前要先做，今天还没有做成`,
  fix: "这句留着，不删。日期、单号写成空格（“　　年　月　日”），做完照回执填；核对清单写一行：没做成之前不能递交，做成了填哪一天、附哪张回执",
  must: false,
  judge: true,
});
/** 委托手续、身份材料还没附上：是交件前要办的事，不是那句话没有依据（V57 第六轮界面评审：“委托手续未提供，待办”对着“本所依法接受委托”，被说成理由站不住）。 */
const PAPERS_TODO = /(?:委托|授权|代理|身份|主体|资格|执照|证件|手续|公函|盖章|签字)[^。；]{0,12}(?:未提供|未附|没附|未取得|待办|待补|待提供|待取|待签)/;
/** 用的数对，只是给律师的清单提醒发出前再核到最新：不用删，也不算没改好。 */
const NEWER_FIGURE = /(?:LPR|报价|利率|汇率|牌价|余额|标准|工资|指数)[^。；]{0,24}(?:核至|更新至|查至|截至|之后|最新)/;
/** 我方的法律主张（“构成抽逃出资”“符合追加条件”）对着“这份证据还不能单独证明”：主张本来就要写明，短处写在给律师的清单里就对了（追加股东案：独立复核叫写明，这里又叫删）。 */
const CLAIM = /构成|符合[^。；]{0,24}(?:情形|条件|规定|要件)|应当?(?:承担|认定|视为)/;
const THIN = /(?:不能|无法|难以|不足以|尚不足以)(?:单独|直接|完全|充分)?(?:证明|认定)|只能(?:直接)?证明|证明力|举证/;
const WRONG = /有误|算错|写错|错误|少记|漏记|漏了|对不上|不一致|不符|没有(?:依据|证据|记载|直接证据)|(?:材料|案卷)[^。；]{0,10}(?:没有|未|无)(?:写|载|见|提|包含|证明|显示)/;
/** 这句话里的金额，案卷材料里有一句写着，说的也是同一件事：不是没有依据。只有年月日对得上的不算（“2026 年”哪份材料里都有）。 */
const digits = (t: string): string[] => (t.replace(/(?<=\d)[,，](?=\d{3})/g, "").match(/\d+(?:\.\d+)?/g) ?? []).map((x) => String(Number(x)));
/** “2022 年以来未召开股东会、未分配利润”，材料写着“2022 年起没有开过股东会，也没有分过”：说没有的事，年份、说的那件事都对得上，也是写着的（股东查账案：诉状里最有力的一句因此被删）。 */
const NEGATION = /没有?|未|无(?!异议)|不曾/;
const denied = (said: string, materials: readonly Material[]): boolean => {
  const years = said.match(/\d{4}(?=\s*年)/g) ?? [];
  if (!NEGATION.test(said) || years.length === 0) return false;
  const grams = (t: string): Set<string> => { const h = t.replace(/[^\u4e00-\u9fff]/g, ""); return new Set([...h].slice(2).map((c, i) => h.slice(i, i + 2) + c)); };
  const about = grams(said.replace(/原告|被告|申请人|被申请人|我方|对方|以来|至今|期间/g, "，").replace(NEGATION, "，"));
  return materials.some((m) => m.text.split(/[。；\n]/).some((s) => NEGATION.test(s) && years.every((y) => s.includes(y)) && [...grams(s)].some((x) => about.has(x))));
};
/** 几点几分：“18时05分”“18:05”“18点05分”是同一刻。 */
const clocks = (t: string): string[] => [...t.matchAll(/(?<!\d)([01]?\d|2[0-3])\s*(?:时|点|[:：])\s*([0-5]\d)(?!\d)/g)].map((m) => `${Number(m[1])}:${Number(m[2])}`);
/** 对方认了什么、机构办了什么：成果里写着、材料那句没有的，时刻对得上也是多说的一截（架构第二十三轮 M3：材料只写“18:05 打电话给开户行”，成果写成“银行当即受理了止付申请”）。 */
const ACTS = [/承认|认错|认可|自认/, /答应|同意|承诺|允诺/, /道歉/, /受理/, /收到|签收|收下|接收/, /知悉|得知|获悉/, /接听|接了电话|接通/, /确认/, /拒绝|拒收/, /答复|回复|回函/, /退回|退还|返还|退款/, /冻结|止付|查封|扣押/, /放弃|撤回|撤销/];
/** 这句话里做成了的：前面写着“没有、无人”的不是，“申请止付”“要求退回”只是提了，没说做成（架构第二十四轮）。 */
const didIt = (t: string, a: RegExp, askedToo: boolean): boolean =>
  [...t.matchAll(new RegExp(a.source, "g"))].some((m) => {
    const left = t.slice(Math.max(0, m.index - 8), m.index).split(/[，,、]/).at(-1)!;
    return !/(?:没有?|未|无人|没人|不)[^，。；]{0,2}$/.test(left) && (askedToo || /^(?:了|完|成功)/.test(t.slice(m.index + m[0].length)) || !/(?:申请|要求|请求|打算|准备|拟|希望|催|能否|可否)[^，。；]{0,6}$/.test(left));
  });
const DONE = /已经?|了|当即|当场|成功/;
/** 做这件事的是哪一边；两边都写明了、又对不上的，说的不是材料那句。 */
const sideOf = (t: string, act: RegExp): "ours" | "theirs" | null => {
  const at = t.search(act);
  const who = at < 0 ? undefined : [...t.slice(0, at).matchAll(/(我[司方们]|本公司|原告|(?<!被)申请人)|(对方|被告|被申请人)/g)].at(-1);
  return who ? (who[1] ? "ours" : "theirs") : null;
};
const DOES = [/发现/, /联系|通知|打电话/, ...ACTS];
const addsAct = (said: string, line: string, acts: readonly RegExp[] = ACTS): boolean =>
  acts.some((a) => didIt(said, a, true) && !didIt(line, a, !(DONE.test(said) && didIt(said, a, false)))) || DOES.some((a) => { const [x, y] = [sideOf(said, a), sideOf(line, a)]; return x !== null && y !== null && x !== y; });
/** 写着同一刻、说的又是同一件事：材料里有，不是没有依据（错汇款案：“18时05分发现误付并联系银行”材料写着，内部清单一句“尚未经律师确认”就被判“没有依据”）。 */
const sameMoment = (said: string, materials: readonly Material[]): boolean => {
  const when = clocks(said);
  if (when.length === 0) return false;
  const pairsIn = (t: string): Set<string> => { const h = t.replace(/[^\u4e00-\u9fff]/g, ""); return new Set([...h].slice(1).map((c, i) => h[i]! + c)); };
  const about = pairsIn(said.replace(/原告|被告|申请人|被申请人|我方|对方|当日|上午|下午/g, "，"));
  return materials.some((m) => m.text.split(/[。；\n]/).some((s) => {
    const its = clocks(s);
    if (!when.every((x) => its.includes(x)) || addsAct(said, s)) return false;
    const has = pairsIn(s);
    return [...about].filter((x) => has.has(x)).length >= 2;
  }));
};
const written = (said: string, materials: readonly Material[]): boolean => {
  if (sameMoment(said, materials)) return true;
  const bare = said.replace(/证据[（(]?[\d、]+[）)]?|(?:\d{4}\s*年)?\s*\d{1,2}\s*月(?:\s*\d{1,2}\s*日)?|\d{4}\s*年|\d{4}-\d{1,2}-\d{1,2}/g, "");
  const want = digits(bare);
  if (!want.some((x) => x.length >= 4)) return denied(said, materials);
  // 除了数，说的还得是同一件事：余额对余额；“承认欠款 12 万元”对不上“合同总价 12 万元”
  const pairsIn = (t: string): Set<string> => { const h = t.replace(/[^\u4e00-\u9fff]/g, ""); return new Set([...h].slice(1).map((c, i) => h[i]! + c)); };
  const about = pairsIn(bare.replace(/原告|被告|申请人|被申请人|我方|对方/g, ""));
  return materials.some((m) => m.text.split(/[。；\n]/).some((s) => {
    const has = new Set(digits(s));
    if (!want.every((x) => has.has(x)) || addsAct(said, s, ACTS.slice(0, 3))) return false;
    const its = pairsIn(s);
    return [...about].filter((x) => its.has(x)).length >= 2;
  }));
};
const isSent = (d: Doc): boolean => isOutbound({ filename: d.filename } as AmountDoc) && !/内部稿|内部意见/.test(d.filename);
/** 我方自己写的内部稿（对方看不到）：意见、核对清单、问题清单。 */
const drafts = (docs: readonly Doc[]): Doc[] => docs.filter((d) => !isSent(d) && !/复核意见|^草稿-|修改对照|计算|明细/.test(d.filename) && UNPROVEN.test(d.text));
const outward = (docs: readonly Doc[]): Doc[] => docs.filter((d) => isSent(d) && (ASSERTS.test(d.text) || ENCLOSED.test(d.text) || drafts(docs).length > 0));

export function insiderClashMessages(p: { docs: readonly Doc[]; materials: readonly Material[] }): { role: "system" | "user"; content: string }[] | null {
  const docs = outward(p.docs);
  const inside = p.materials.filter(ours);
  const own = drafts(p.docs);
  if (docs.length === 0 || inside.length + own.length === 0) return null;
  return [
    {
      role: "system",
      content: [
        "你是本所的复核律师，只做一件事：拿我方内部说明里的事实，逐句对要交给对方、法院或仲裁委的文书，找出和它说反了的话，以及最后写的两种情形。别的问题一概不提。",
        "先把文书里说满的话逐句找出来：写着“首次、直至、才、从未、始终、依约、按约、按期、全部、仅此”的句子，再一句一句拿内部说明里已经发生的事去对。",
        "什么算说反：内部说明里的那件事是真的，文书这句话就不是真的，或者会让人得出相反的印象。常见的：文书写对方“首次提出”“直至某日才提出”质量问题，内部说明里同一批货更早就坏过、修过、有人反映过，哪怕那次说的毛病不完全一样；文书写“从未收到”“没有任何异议”，内部说明说收到过、有过；文书写“依约”“按期”“全部交付”“付清”，内部说明承认晚了、少了、压着没付；文书写“仅此一次”，内部说明说不止。",
        "什么不算：内部说明里的想法、要求、算法（想不想认、想扣多少、按几天算、先不给对方）不是已经发生的事，文书没有照着写不算说反；文书表明的态度（认可、无异议、不同意、请求）不算；内部说明没讲到的事；文书只是没提内部说明里的事（不提不等于说反）；对责任、法律后果的看法不同；转述对方的主张或证据里的话；内部说明自己也说记不清、拿不准的事；把握不大的不列。",
        "输出：每处一行，用竖线隔开四栏——内部说明里的原话（一字不差抄一段，8～60 字）｜文件名｜文书里说反了的原句（一字不差抄一段，8～80 字）｜改成怎么说（只写一句能直接替换的话：把话收到材料站得住的范围，如“被告两次承诺付款时均未提出异议”；内部说明里那件事一个字都不能带出来，换个说法也不行；整句不要也不影响主张的，写“删去这一句”）。一处都没有，只输出：无。",
        "另外两种情形，各单独成行，行首写明是哪一种，后面四栏照上面的写法：",
        "附送｜……：文书说随函附送、同意提供、拿来作依据的某份文件（报告、报表、清单、记录），内部说明里有人说过它有错、少记了、没有核过。我方稿子里“提交前按最新利率、最新余额复核”的例行提醒，不是说它有错，不算。改成怎么说：只写“某文件正在复核，某日前送交”这样真实的一句，不带出错在哪里。",
        "没核｜……：我方自己的内部稿写着材料里没有、没有证据、没有核实的那件事，对外文书却写成了确定的事实，并且拿它作理由。第一栏抄内部稿那句原话。改成怎么说：删去，或者收到材料站得住的范围；不写“待核”，不提内部文件。内部稿只是提醒举证难、说原件或书面记录还没拿到、写明“经过见于某份材料”、页数待填，并没有说这件事没有依据的，不算（缺的是证据，列进清单就够了）；内部稿写“提交前再核对”“以最新余额为准”“暂按某日起算”这类交件前例行再看一遍的提醒，不是说它错了，不算；内部稿写着发函、寄送、申报“之后再补填日期和回执”的，是还没到那一天，照抄这句原话列出来，改成怎么说写“留着，日期空着”；那件事案卷材料里明明写着的，或者律师、委托人口述过的，不算；“构成某某”“符合某条的情形”是我方的法律主张，不是事实，哪怕内部稿说证据还不够，也不算；对外文书写成“我方认为”“据反映”并说明来源的，不算。",
      ].join("\n"),
    },
    {
      role: "user",
      content: [
        "=== 我方内部说明（对方看不到） ===",
        ...inside.map((m) => `--- 《${m.filename}》 ---\n${m.text.slice(0, 8_000)}`),
        ...(own.length > 0 ? ["", "=== 我方自己写的内部稿（对方看不到；只用来看“没核”） ===", ...own.map((d) => `--- 《${d.filename}》 ---\n${d.text.slice(0, 24_000)}`)] : []),
        "",
        "=== 要交出去的文书（最新版） ===",
        ...docs.map((d) => `--- 《${d.filename}》 ---\n${d.text.slice(0, 40_000)}`),
      ].join("\n"),
    },
  ];
}

/** 内部原话、文件、文书原句三样都对得上的才算；同一份文件至多 4 处。改法里抄了内部说明的事的，不给改法，只叫收窄。 */
export function parseInsiderClash(text: string, docs: readonly Doc[], materials: readonly Material[]): CrossIssue[] {
  const inside = materials.filter(ours);
  const list = outward(docs);
  const out: CrossIssue[] = [];
  for (const line of text.split(/\n+/)) {
    const c = line.split(/[｜|]/).map((x) => x.trim()).filter((x, i, a) => x || (i > 0 && i < a.length - 1));
    if (c.length < 4) continue;
    const [told, file, said, better] = [c.at(-4)!, c.at(-3)!, c.at(-2)!, c.at(-1)!];
    const kind = c.length >= 5 ? (/^附送/.test(c.at(-5)!) ? "附送" : /^没核/.test(c.at(-5)!) ? "没核" : "") : "";
    const src = (kind === "没核" ? drafts(docs) : kind ? [...inside, ...drafts(docs)] : inside).find((m) => flat(m.text).includes(flat(told)));
    const doc = list.find((d) => stem(d.filename) === stem(file)) ?? list.find((d) => stem(file).length >= 4 && (stem(d.filename).includes(stem(file)) || stem(file).includes(stem(d.filename))));
    if (!src || !doc || flat(told).length < 6 || flat(said).length < 6 || !flat(doc.text).includes(flat(said))) continue;
    if (kind) {
      if (kind === "没核" && (AS_TOLD.test(told) || PAPERS_TODO.test(told) || (CLAIM.test(said) && THIN.test(told)))) continue;
      if (kind === "没核" && TO_DO_FIRST.test(told)) {
        // 只有交法院、仲裁委、管理人的那几份要等这件事做完；要发的函自己说“同时寄送”，就是在写它自己
        if (!TO_COURT.test(doc.filename)) continue;
        const id = `insider-todo|${doc.filename}|${sentenceOf(doc.text, flat(said)).slice(0, 60)}`;
        if (!out.some((x) => x.key === id) && out.length < 8) out.push(todoIssue(id, doc.filename, said));
        continue;
      }
      if (kind === "没核" && ONLY_PAPER.test(told) && !/没有(?:核实|依据)|未(?:经)?核实|到底/.test(told)) continue;
      if (drafts(docs).some((m) => flat(m.text).includes(flat(told))) && (ROUTINE.test(told) && !WRONG.test(told) && !UNSURE.test(told) || (kind === "没核" && written(said, materials)))) continue;
      // 内部稿同一句话对着文书好几处：是一件事，列一条、写明还有哪几处
      const twin = out.find((x) => x.filename === doc.filename && x.key.startsWith(kind === "附送" ? "insider-enclosed|" : "insider-unproven|") && x.problem.includes(`“${told.replace(/[“”"]/g, "").slice(0, 70)}”`));
      if (twin) {
        if (!twin.problem.includes(said.slice(0, 20))) twin.problem += `。同样写成事实的还有“${said.replace(/[“”"]/g, "").slice(0, 40)}”`;
        continue;
      }
      const spot = sentenceOf(doc.text, flat(said)).slice(0, 60);
      const id = `${kind === "附送" ? "insider-enclosed" : "insider-unproven"}|${doc.filename}|${spot}`;
      if (!out.some((x) => x.key === id) && out.length < 8) out.push(besides(kind, id, doc.filename, said, { src: src.filename.replace(/\.[A-Za-z0-9]{2,5}$/, ""), text: told }));
      continue;
    }
    // 文书这句话原样就在内部说明里的，是照着写，不是说反
    if (inside.some((m) => flat(m.text).includes(flat(said)))) continue;
    // 内部只是叫别提、文书也确实没提：不是说反。写了“从未”“均已付清”这类说满的话的照报（债权申报真实任务：“欠他们的 18 万不提”对着“请支付全部未付货款”）
    if (KEEP_QUIET.test(told) && !ASSERTS.test(said.replace(/全部(?=未付|应付|剩余|尚欠|欠付|货款|价款|款项|工程款|本金)/g, ""))) continue;
    // 按它所在的整句编号：下次抄长一点、短一点，还是同一处（第十四轮技术评审建议 4）
    const at = sentenceOf(doc.text, flat(said));
    const key = `insider-clash|${doc.filename}|${at.slice(0, 60)}`;
    if (out.some((x) => x.key === key) || out.filter((x) => x.filename === doc.filename).length >= 4) continue;
    const quote = said.replace(/^[“"]|[”"]$/g, "").slice(0, 160);
    const offer = better.replace(/^[“"]|[”"]$/g, "").trim();
    const drop = /^删(?:去|掉|除)(?:这|整|该|本)?(?:一)?句/.test(offer);
    const safe = !drop && offer.length >= 6 && offer.length <= 160 && flat(offer) !== flat(said) && !leaks(offer, inside.map((m) => m.text).join("\n"), doc.text) && !unfounded(offer, [doc.text, ...materials.filter((m) => !ours(m)).map((m) => m.text)].join("\n"));
    out.push(
      clashIssue(key, doc.filename, quote, { src: withoutUse(src.filename).replace(/\.[A-Za-z0-9]{2,5}$/, ""), text: told }, drop ? "删去这一句，不影响主张" : safe ? `改成站得住的说法，例如“${offer}”` : NARROW),
    );
  }
  return out;
}

/** 附送的文件有错、没有核过的事写成事实。 */
const besides = (kind: "附送" | "没核", key: string, filename: string, said: string, told: { src: string; text: string }): CrossIssue => {
  const quote = said.replace(/[“”"]/g, "");
  const inner = told.text.replace(/[“”"]/g, "").slice(0, 70);
  if (kind === "没核" && NEWER_FIGURE.test(told.text) && !WRONG.test(told.text))
    return {
      key,
      filename,
      where: "正文",
      text: quote.slice(0, 160),
      problem: `正文写着“${quote.slice(0, 60)}”，用的数还没有核到最新（“${inner}”）`,
      fix: "正文不用删。发出前把这个数核到最新：没有变的照用，变了的连同后面的算式和合计一起改；这件事写进给律师的发出前核对",
      must: false,
      judge: true,
    };
  return {
    key,
    filename,
    where: "正文",
    text: quote.slice(0, 160),
    problem: kind === "附送" ? `正文写着“${quote.slice(0, 60)}”，可是内部材料《${told.src}》里说这份文件有错或没有核过（“${inner}”）：明知有错还送出去，以后是我方明知的证据` : `正文写着“${quote.slice(0, 60)}”，可是内部稿《${told.src}》写着没有依据（“${inner}”）：对方追问依据时，这一句站不住`,
    fix: kind === "附送" ? "这一版不附送、不引用这份文件：正文改成“正在复核，将于【待填】年【待填】月【待填】日前送交”，不写错在哪里；给律师的答复和内部稿第一条写明这份文件现在不能给、为什么、先更正什么。律师答提问时没有单独说过要送的，不算律师定了" : "删去这一句，或者收到材料站得住的范围，另找有依据的理由。要核什么、看哪份文件，只写进给律师的清单；正文里不留“待核”，不提内部文件",
    must: true,
    judge: true,
    regress: true,
  };
};
const NARROW = "把话收到材料站得住的范围：只写有记录能证明的那几次，去掉“首次、从未、依约、全部”这类说满的字";
const clashIssue = (key: string, filename: string, quote: string, told: { src: string; text: string }, how: string): CrossIssue => ({
  key,
  filename,
  where: "正文",
  text: quote,
  problem: `正文写着“${quote.replace(/[“”"]/g, "").slice(0, 60)}”，和内部材料《${told.src}》说的相反（“${told.text.replace(/[“”"]/g, "").slice(0, 60)}”）：对方拿得出那件事的记录，我方就在文书里说了不实的话。`,
  fix: `${how}。内部材料里的那件事不写进对外文书，在核对清单里另列一项请律师定：对方提出来时怎么回应。`,
  must: true,
  judge: true,
  regress: true,
});

/**
 * 两道核对合到一起（V56 第十一轮界面评审 V4）：“从未收到询问”是说反，内部那句话并没有写出去，不能叫人去删一句文书里没有的话。
 * 漏话那道报上来的，文书这句和内部那句对不上几个字、文书说没有而内部说有的，归到说反；文书同一句已经报过说反的，不再报一遍。
 */
export function joinInsider(leaks: readonly InsiderIssue[], clashes: readonly CrossIssue[], docs: readonly Doc[]): CrossIssue[] {
  const out: CrossIssue[] = [...clashes];
  const spot = (i: CrossIssue): string => sentenceOf(docs.find((d) => d.filename === i.filename)?.text ?? "", flat(i.text));
  const had = new Set(clashes.map((i) => `${i.filename}|${spot(i)}`));
  for (const { told, ...i } of leaks) {
    if (told && i.where === "正文") {
      const [a, b] = [pairs(i.text), pairs(told.text)];
      const near = [...a].filter((x) => b.has(x)).length / Math.max(1, Math.min(a.size, b.size));
      if (near < 0.3 && DENIES.test(i.text) && !/没|未|无|不曾/.test(told.text)) {
        const at = spot(i);
        if (had.has(`${i.filename}|${at}`)) continue;
        had.add(`${i.filename}|${at}`);
        out.push(clashIssue(`insider-clash|${i.filename}|${at.slice(0, 60)}`, i.filename, i.text, told, NARROW));
        continue;
      }
      if (had.has(`${i.filename}|${spot(i)}`)) continue;
    }
    out.push(i);
  }
  return out;
}
/** 说没有、说满：这样的一句话，本身不会是内部那件事写出去了。 */
const DENIES = /从未|从来|未曾|不曾|没有|并无|并未|不存在|未(?:收到|提出|告知|通知|反映|发生)|首次|始终|一直|依约|按约|按期|如期|及时|全部|完全|如实|均(?:已|未)/;

/** 原句所在的整句（去掉空白标点后）；跨了几句的取第一句。 */
function sentenceOf(doc: string, said: string): string {
  const all = doc.split(/(?<=[。；！？\n])/).map(flat).filter((x) => x.length > 0);
  const head = said.slice(0, 6);
  return all.find((x) => x.includes(said)) ?? all.find((x) => said.includes(x) && x.includes(head)) ?? all.find((x) => x.includes(head)) ?? said;
}

const CN = "零一二三四五六七八九";
/** “九日”“十二天”“六万”写成阿拉伯数字，好和原文比 */
const arabic = (t: string): string =>
  t.replace(/([一二两三四五六七八九]?)十([一二三四五六七八九]?)(?=[个多余]?[日天月年号万千百元台件份人次点%％])/g, (_, a: string, b: string) => String((a ? (a === "两" ? 2 : CN.indexOf(a)) : 1) * 10 + (b ? CN.indexOf(b) : 0))).replace(/[一二两三四五六七八九](?=[个多余]?[日天月年号万千百元台件份人次点%％])/g, (c) => String(c === "两" ? 2 : CN.indexOf(c)));
/** 改法里有文书和公开材料都没写过的数字、日期、人名代号（第十四轮技术评审建议 3：“虽有九日迟延”是把内部说明的“晚交了9天”换个说法带了出去）。 */
function unfounded(offer: string, open: string): boolean {
  const known = arabic(flat(open).replace(/,/g, ""));
  // 带着单位比：文书里有“6日”，不等于有“6万”
  const nums = arabic(flat(offer).replace(/,/g, "")).match(/\d+(?:\.\d+)?[日天月年号万千百元台件份人次%％]?|〔[^〕]{1,12}〕/g) ?? [];
  // 文书和公开材料里都没提过的毛病、耽误，改法里也不该冒出来
  if ((flat(offer).match(/曾(?:经)?(?:反映|提出|投诉|报修|维修)|反映过|故障|损坏|维修|修理|迟延|延迟|逾期|晚交|退换|投诉/g) ?? []).some((w) => !flat(open).includes(w))) return true;
  return nums.some((n) => !(/^〔/.test(n) ? known.includes(n) : new RegExp(`(?<![\\d.])${n.replace(".", "\\.")}${/\d$/.test(n) ? "(?!\\d|\\.\\d)" : ""}`).test(known)));
}

/** 这句话里有没有只在我方内部说明里才有的说法；open 是对方也看得到的那些（文书、合同、往来）。 */
export function tellsInside(offer: string, materials: readonly Material[], open: string): boolean {
  const inside = materials.filter(ours);
  return inside.length > 0 && leaks(offer, inside.map((m) => m.text).join("\n"), [open, ...materials.filter((m) => !ours(m)).map((m) => m.text)].join("\n"));
}

/** 改法里带出了内部说明独有的字（文书别处没有的数字、日期、四字以上连着的话）。 */
function leaks(offer: string, inner: string, doc: string): boolean {
  const [o, t, d] = [flat(offer), flat(inner), flat(doc)];
  for (let i = 0; i + 4 <= o.length; i++) {
    const w = o.slice(i, i + 4);
    if (t.includes(w) && !d.includes(w)) return true;
  }
  return (t.match(/\d+(?:\.\d+)?/g) ?? []).some((n) => o.includes(n) && !d.includes(n));
}
