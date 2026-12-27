/**
 * 证据目录逐项对材料（V55，D-477）。
 *
 * 独立出题的第七张卡：复核要求把“学历核查材料”写具体，修改轮就写出一份“2026年8月31日投标预审学信网查询记录”——十份材料里没有这份东西，
 * 是从核查报告的一句叙述推出来的；接着另一条意见不许目录写“待补”，修改轮只删了这三个字。两条都判“已落实”，递出去仲裁庭要副本就拿不出来。
 * 同一张卡还把能证明对方工龄的社保记录当我方证据列了进去，正文同一句又要对方自己拿社保来证明，没有请律师定交不交。
 *
 * 有没有、帮谁由 AI 判断；目录里有这几个字、材料里有这句原话，由程序核。纯函数。
 */
import type { CrossIssue } from "./cross-deliverable-check.ts";
import { MAIN_OUTBOUND } from "./outbound.ts";
import { heldIn } from "./rewrite-check.ts";

type Doc = { filename: string; text: string };
const flat = (t: string): string => t.replace(/[\s“”"'‘’《》｜|]/g, "");
/**
 * 我方自己手里必然有的：付过的款、签过的合同、开过的票。案卷只装了汇总或说明，不等于没有这份证据
 * （V56 新案：起诉状的银行回单、收据被当成“找不到”整行撤下，付款六十五万元成了没有证据的话）。
 */
const OURS = /回单|流水|收据|发票|付款凭证|转账|合同|协议|欠条|借条|送货单|签收/;
/** 当事人自己多半留着的：案卷里只提到，先列进“提交前向客户取”，不当成没有这份东西撤下（V57：展会行程单被撤，它恰恰证明本人真的去了）。 */
const PERSONAL = /截图|照片|录音|录像|聊天|微信|短信|行程单|车票|机票|工牌|工资条|打卡|朋友圈/;
const HOLDS = /已(?:付|支付|转账|汇|取得|开具|签订|核对|到账|收到)|取得(?:了)?发票|均有|扫描件|复印件|汇总|台账|摘录|流水至|签订|在客户处|客户(?:保管|留存|手里)|我(?:司|方|公司)(?:持有|保管|留存|留有)/;
/**
 * 材料里写着有这份东西（架构第十二轮 S1：材料写“公安机关当天出具家庭暴力告诫书”，AI 答“没有”“看不出”，照样叫撤）。
 * 名字要整个出现，看它所在的那个小分句前后怎么说：写着没有、没开、没签、丢了、不肯给，或者合同里约定将来要给的，都不算有
 * （架构第十三轮 I1：“双方验收合格的，签署验收单”被当成有验收单）。名字里的括注不比，日期要对得上：编出来的“2026年8月31日查询记录”材料里没有，照旧叫撤。
 */
const namedIn = (name: string, materials: readonly Doc[]): boolean => {
  const n = flat(name.replace(/[（(][^（）()]*[）)]/g, ""));
  if (n.length < 3 && !/^(?:[借欠收]条|收据|发票)$/.test(n)) return false;
  return materials.some((m) => m.text.split(/[。；;\n]+/).map(flat).some((s) => {
    const at = s.indexOf(n);
    if (at < 0) return false;
    const from = Math.max(s.lastIndexOf("，", at), s.lastIndexOf(",", at)) + 1;
    const next = s.slice(at + n.length).search(/[，,]/);
    const end = next < 0 ? s.length : at + n.length + next;
    // 前半句是条件（“验收合格的，签署验收单”）、后半句说没拿到（“在对方手里，不肯给”）的，要连着看
    const before = s.slice(from, at);
    const after = s.slice(at + n.length, end);
    const lead = s.slice(Math.max(0, from - 14), from);
    const tail = s.slice(end, end + 12);
    // 只看跟着这份东西的那个动词：没开、没签、没找到、不肯给、丢了；“对方没回复、没付款”说的是另一件事
    // （架构第十四轮 J1：“催告函寄出后对方一直没有回复”“采购合同上没有写交货地点”被判成没有催告函、没有合同，叫撤）
    const NO = "(?:没(?:有|能|来得及)?|未(?:能|曾)?|不(?:肯|愿|给|同意|想)?|拒(?:绝|不)?|无法|从来?没|找不[到着])";
    const DO = "(?:见|收到|取得|拿到|提供|找到|签订|签署|签|出具|开具|开|发|寄|送达|做|留|形成|订立|交付|交|给|打|写)";
    // “没跟我签”“未与其签订”“未依法出具”“没给我写”：中间隔着对谁、怎么做（架构第十五轮 S1，劳动案子天天见）
    const VIA = "(?:过|再|正式|依法|及时|按时)?(?:(?:跟|与|和|向|给|对|同|为|让)[^，,]{1,5}?)?(?:过|再|正式|依法|及时|按时)?";
    // “没有开会就作出了决议”“没有理由就发了通知”：没有的是前面那件事
    const own = before.replace(/^.*(?:但|却|就|才|又|而)/, "");
    // 紧挨着的动作已经做完了（“开了发票”“寄来了通知书”），前面说的“应对方要求”“急需用钱”“想办法”都不是没有
    const done = /(?<![没未不无][^，,]{0,6})(?:签|开|出具|作出|写|寄|发|拿到|取得|收到|填|打|交|找到)(?:订|具|署|来|出)?了$/.test(own);
    const noBefore = !done && new RegExp(`(?:没有|缺少?|尚缺|找不[到着]|拿不出|不存在|${NO}${VIA}${DO}[过出到成了]*(?:书面)?|打算|准备|想|口头)[^，,]{0,6}$`).test(own);
    const has = /有[^，,]{0,3}[一二两三四五六七八九十\d]+(?:张|份|页|封)$/.test(before);
    const noAfter = new RegExp(`^(?:也|都|却|还|一直|至今|始终|已经?|早就?|后来|被|不小心|搬家时|对方|公司|他们?|她)*(?:没(?:有)?(?:来得及)?(?:签(?!日期${has ? "|字|名" : ""})|开|出|发|寄|给(?!出)|拿|找(?!担保)|做|到手|送|见)|没了|未(?:签(?!日期)|开|出|发|寄|给|送|见|提供)|不(?:见|在了|肯|给|存在|提供)|一直拖着不|找不[到着]|弄?丢|遗失|覆盖|删|销毁|在?对方手里|在被告手里)`).test(after);
    const promised = !done && (/(?:(?<![供对相反响效答适])应当?(?!收|付|急|诉|聘|届|的|[^，,]{0,4}(?:要求|请求))|须|(?<![急所])需(?!要的)|凭(?!证))[^，,]{0,12}$/.test(before) || /为准|时，?$/.test(after) || /[一二三四五六七八九十\d]+(?:个工作)?日(?:之?内|之?前)(?:向|由)?[^，,]{0,4}(?:提交|提供|出具|签署|开具|交付)/.test(before) || (/(?:合格|完成|到货)的，$/.test(lead)));
    return !noBefore && !noAfter && !promised && !/^[，,](?:但|却|后来)?(?:没(?:签|开|出|发|寄|给|拿到|找到)|不肯给|不给|丢|找不)/.test(tail);
  }));
};
/**
 * 写明了原件在谁手里、怎么取得（“原件由被告持有，申请法院责令提交”“向学校调取”）。只写“待补”两个字、不写向谁要的不算：
 * 那是把编出来的名字留在目录里（V55，D-477）。律师第十六轮：保单在保险公司手里、在读证明要去学校开，本来就该列上写明，叫撤反而少了证据，还把整件记成“部分完成”。
 */
const NOT_HELD = /(?:尚未|还没有?|还未|暂未|未|没有?|待)(?:取得|拿到|取到|取回|收到|调取|补取|索取|开具|补开)|待(?:补|取|提供)|(?:申请|请求|提请)[^，。；|｜]{0,8}(?:责令|调取|调查收集|调查令)|原件[^，。；|｜]{0,4}(?:由|在)[^，。；|｜]{1,14}?(?:持有|保管|留存|手里|手中|处)|(?:由|在)[^，。；|｜]{1,12}?(?:持有|保管|控制|手里|手中)|(?:向|到|去)[^，。；|｜]{1,16}?(?:调取|索取|领取|取得|开具|补开|调档|复制)/;
const FROM_WHOM = /(?:向|到|去|由|在|请求|申请|责令)[^，。；|｜]{0,14}(?:法院|仲裁|公司|单位|学校|银行|机关|中心|医院|平台|被告|被申请人|对方|保险|局|所|处|站|客户|当事人|原告|申请人|本人|家属|丈夫|妻子|证人|物业|村|社区|街道)/;
/** 写着去要过、没要到，或者说的就是有没有这份东西、叫撤下的：不算交代了怎么取得。 */
const NOT_GOT = /未果|(?:已经?|早已|被)(?:覆盖|销毁|灭失|丢失|遗失|删除)|是否(?:存在|有)|有没有|没有(?:这份|此)|不存在|(?:取|拿|调)不到|无法(?:取得|调取|提供)|撤下|删去|不再列/;
/** 程序读出来的表，每行开头写着“［第 3 行］”“［表格行］”；手写的目录写着“2.”“证据二 ”“（二）”“2-1”。 */
const TABLE_ROW = /^\s*［(?:第\s*\d+\s*行|表格行?|表头|工作表)[^］]*］/;
const NEW_ENTRY = /^\s*(?:证据\s*[\d一二三四五六七八九十]{1,3}(?![\d一二三四五六七八九十])|[（(]\s*[\d一二三四五六七八九十]{1,3}\s*[)）]|\d{1,3}\s*[-－]\s*\d{1,3}(?!\d)|[\d一二三四五六七八九十]{1,3}\s*(?:[.、．|｜\t]|$))/;
const cellsOf = (l: string): string[] => l.replace(TABLE_ROW, "").split(/[|｜\t]/).map((x) => x.trim());
/** 说这份东西在哪里、怎么来的那几列。要证明的事、证明目的那一列讲的是案情（“货物一直由被告保管”“申请法院责令其履行”），不看。 */
const WHERE_COL = /备注|来源|出处|原件|形式|取得|调取|保管|持有|存放|说明|状态|去向|谁手里|哪里/;
const NAME_COL = /名称|证据$|^证据材料|材料/;
/** 这份东西自己那一行写明了没到手、向谁要。别的几份写了不算（架构第二十五轮 M1：真表每行开头是“［第 3 行］”，原来分不开行，下面六行里有一行写了，这一份就不叫撤）。 */
export const saysHowToGet = (name: string, docs: readonly Doc[]): boolean => docs.some((d) => {
  const lines = d.text.split(/\n+/);
  const head = (i: number): string[] | null => {
    for (let k = i - 1; k >= 0; k--) {
      if (/^\s*［工作表/.test(lines[k]!)) return null;
      const c = cellsOf(lines[k]!);
      if (c.length >= 2 && c.some((x) => x.length <= 12 && NAME_COL.test(x)) && c.every((x) => x.length <= 16 && !/[。；]/.test(x))) return c;
    }
    return null;
  };
  const strip = (t: string): string => t.replace(new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g"), "");
  return lines.some((l, i) => {
    if (!flat(l).includes(flat(name))) return false;
    const cells = cellsOf(l);
    let said: string[];
    if (cells.length >= 2) {
      const h = head(i);
      // 行尾的空格子读出来时会省掉
      const cols = h && h.length >= cells.length ? h : null;
      // 没有表头的，去掉写着“证明……”的那一格
      said = cells.filter((x, k) => (cols ? WHERE_COL.test(cols[k]!) || flat(x).includes(flat(name)) : !/^(?:拟|用以|用于|主要|共同)?证明|证明目的/.test(x)));
      // 一格里并着写了两份，备注只说了另一份的
      const own = cells.find((x) => flat(x).includes(flat(name))) ?? "";
      const others = own.split(/[、，；;,]|\s+\/\s+|及|和/).map(flat).filter((x) => x.length >= 3 && !x.includes(flat(name)) && !flat(name).includes(x));
      const parts = (t: string): string[] => Array.from({ length: Math.max(0, t.length - 1) }, (_, k) => t.slice(k, k + 2));
      const note = flat(said.filter((x) => x !== own).join(""));
      if (note && others.some((o) => parts(o).some((g) => note.includes(g) && !flat(name).includes(g))) && !parts(flat(name)).some((g) => note.includes(g))) return false;
    } else {
      // 一段一段写的：有编号的看到下一个编号为止，没有编号的只看自己这一段
      const numbered = NEW_ENTRY.test(l) || (i > 0 && /^\s*(?:证据)?\s*[\d一二三四五六七八九十]{1,3}\s*$/.test(lines[i - 1]!));
      const rest = numbered ? lines.slice(i + 1, i + 7) : [];
      const next = rest.findIndex((x) => NEW_ENTRY.test(x) || TABLE_ROW.test(x) || cellsOf(x).length >= 2);
      said = [l, ...(next < 0 ? rest : rest.slice(0, next))].filter((x) => !/^\s*(?:拟|用以|用于|主要|共同)?证明|证明目的/.test(x));
    }
    const row = strip(said.join("\n"));
    return NOT_HELD.test(row) && FROM_WHOM.test(row) && !NOT_GOT.test(row);
  });
});
const isCatalog = (f: string): boolean => /证据(?:目录|清单)/.test(f) && !/复核意见|草稿-/.test(f);
const isList = (f: string): boolean => /(?<!证据)清单/.test(f) && !isCatalog(f) && !/复核意见|草稿-/.test(f);
export const EXHIBIT_ABSENT = "exhibit-absent|all";
export const EXHIBIT_AMOUNT = "exhibit-amount|all";

export function exhibitCheckMessages(p: { docs: readonly Doc[]; materials: readonly Doc[] }): { role: "system" | "user"; content: string }[] | null {
  const catalogs = p.docs.filter((d) => isCatalog(d.filename));
  if (catalogs.length === 0 || p.materials.length === 0) return null;
  const main = p.docs.filter((d) => MAIN_OUTBOUND(d.filename));
  const lists = p.docs.filter((d) => isList(d.filename));
  return [
    {
      role: "system",
      content: [
        "你是本所的复核律师，只做一件事：证据目录要交给对方和裁判机构，逐项到案卷材料里核。别的问题一概不提。",
        "第一步，每一份证据都要在案卷里找到它本身。目录一行写了几份的，拆开一份一份核。案卷里有它的原文、复印件、摘录、表格、导出内容的，算“有”；案卷里没有装进来，但有文件写明我方已经拿到、存在哪里的（录像已导出存在某处、实物在某处、系统里的原始记录），算“另存”；案卷里装的是它的汇总、台账、扫描件文字，或者写明我方已经付款、签了合同、取得了发票或回单的，东西在客户手里，也算“另存”，最后一栏写“在客户处”。案卷里没有装进来、只是别的文件说到的，算“只被提到”，并看清这份东西在谁手里：我方签过、收到过、发出去过的（交接单、对方寄来的通知书、我方寄的催告函），或者当事人自己会留着的，写“我方”；登记机关、法院、官网查得到的（竣工验收备案、工商登记、判决），写“能查”；对方自己留着、没有给过我方的，写“对方”；材料只说有过这么一件事、没说有这样一份东西的（“核查过学历”推不出有一份查询记录），写“看不出”。材料写着出具过、开过、有这样一份东西的（“公安机关当天出具家庭暴力告诫书”“有平台流水”），或者那件事办成就必然留下这份文件的（登记结婚就有结婚证，贷款买房就有贷款合同和还款明细，付过款就有流水），东西当事人自己拿得到，一律写“我方”；能向登记机关、银行、中介调取或询价得来的（房屋现值的成交价、询价材料），写“能查”。哪儿都没有、材料一个字也没提到的，才算“没有”。名称、日期与案卷里那一份对不上的，也算“只被提到”。",
        "第二步，把每一份从头到尾读完，看里面有没有一条会反过来伤我方，只列三种：一是有一条能打掉我方另一项请求或者正文说要保留的权利（提成办法里写着离职后回款不再发放，我方还要保留那笔提成），而它要证明的那一点，别的证据、对方签过字的文件已经证明了，这份不交也行；二是正文写着某件事该由对方拿材料来证明，目录里正好有这种材料；三是里面有一句与正文说法相反。对我方明显有利、只是顺带写着对方的说法的（对方邮件一边否认补偿、一边承认欠薪），记着我方请求所依据的天数、出勤的，不列。核对清单里已经写明“这一份交不交请律师定”的，不列；清单只写了有这个风险、没说到交不交的，照列。劳动合同、解除通知书、对方的申请书这类对方手里也有、非交不可的，不列；只对我方略有不利的，不列。",
        "第三步，目录里的函件自己写着“附某某报告”，那份附件没有列进目录、内容对我方不利的，列出来：对方会要那份附件。核对清单里已经提醒过的，不列。",
        "第四步，正文请求里带金额的每一项（货款、损失、返还、违约金的本金），看目录里哪一份证明这个数是怎么来的：单价、数量、付款、残值、修理费、第三方报价。只证明谁的责任、有没有这件事的，不算证明金额。法院能自己算的利息、诉讼费不列；由法院酌定的数（精神损害抚慰金、离婚损害赔偿、家务补偿）、几项请求加减得出的合计与净额，也不列。我方自己做的计算表是请求的附页，不算证明金额的证据。目录里没有的，到案卷里找哪份材料写着这个数的依据，哪怕只是摘录、汇总或一句提到。",
        "第五步，看目录的“证明目的”一栏：写了只对对方有利、该由对方去证明的事（赔偿限额、免责条款、索赔期限、我方迟延），把那几个字抄出来；对方已经在自己的文书里主张过的不算。",
        "输出，每条一行，用竖线隔开：",
        "第一步，每一份都要答：有｜目录里的名称（一字不差抄）｜材料文件名　或　另存｜目录里的名称｜哪份文件写明存在哪里　或　只被提到｜目录里的名称｜在哪份材料里被怎么提到｜我方、能查、对方、看不出（四选一）　或　没有｜目录里的名称｜无",
        "第二步：两头｜目录里的名称｜材料里替对方证明的原句（一字不差抄 8～80 字）｜伤到我方哪一项；它原来要证明的那一点，另有哪份证据已经够了（没有就写：没有别的）",
        "第三步：附件｜目录里的名称｜函件里写着随附的原句（一字不差抄）｜附件里哪句话对我方不利",
        "第四步，每一项带金额的请求都要答：金额｜正文里请求这个数的原句（一字不差抄 8～60 字）｜目录里证明这个数的那一份的名称（一字不差抄；没有就写：没有）｜没有的，写案卷里哪份材料的哪句话是这个数的依据（也没有就写：无）",
        "第五步：目的｜目录里的名称｜证明目的里的那几个字（一字不差抄 4～40 字）｜为什么只对对方有利",
        "只输出这些行。",
      ].join("\n"),
    },
    {
      role: "user",
      content: [
        "=== 证据目录（最新版） ===",
        ...catalogs.map((d) => `--- 《${d.filename}》 ---\n${d.text.slice(0, 20_000)}`),
        "",
        "=== 正文（最新版） ===",
        ...main.map((d) => `--- 《${d.filename}》 ---\n${d.text.slice(0, 30_000)}`),
        "",
        "=== 给律师的核对清单（对方看不到） ===",
        ...lists.map((d) => `--- 《${d.filename}》 ---\n${d.text.slice(0, 24_000)}`),
        "",
        "=== 案卷材料 ===",
        ...p.materials.map((m) => `--- 《${m.filename}》 ---\n${m.text.slice(0, 16_000)}`),
      ].join("\n"),
    },
  ];
}

/** seen：改稿前那一版目录里就有、上一轮没说找不到的，这一轮不再叫撤（V57 第十一轮离婚案：同一份告诫书先叫照列，补改时又算成没有，连同贷款合同、打赏流水一起撤光）。 */
export function parseExhibitCheck(text: string, docs: readonly Doc[], materials: readonly Doc[], seen: { before: string; told: string } | null = null): CrossIssue[] {
  const settled = (name: string): boolean => seen !== null && flat(seen.before).includes(flat(name)) && !flat(seen.told).includes(flat(name));
  const catalogs = docs.filter((d) => isCatalog(d.filename));
  if (!catalogs[0]) return [];
  const list = docs.find((d) => isList(d.filename));
  // 内部说明不交出去，里面的话不能当成“这份证据里写着”
  const given = materials.filter((m) => !/内部说明|内部情况|致法务|供法务/.test(m.filename));
  const inMaterials = (q: string): boolean => flat(q).length >= 6 && given.some((m) => flat(m.text).includes(flat(q)) || m.text.split(/\n+/).some((x) => heldIn(q, x) >= 0.9));
  const absent: { name: string; why: string; file: string }[] = [];
  const fetch: { name: string; why: string; file: string }[] = [];
  const theirs: string[] = [];
  const edge: { name: string; said: string; why: string }[] = [];
  const annex: { name: string; said: string; why: string }[] = [];
  const bareSum: { said: string; source: string; file: string }[] = [];
  const purpose: { name: string; said: string; why: string; file: string }[] = [];
  const main = docs.filter((d) => MAIN_OUTBOUND(d.filename));
  let answered = 0;
  for (const line of text.split(/\n+/)) {
    const c = line.split(/[｜|]/).map((x) => x.trim()).filter((x, i, l) => !(x === "" && (i === 0 || i === l.length - 1)));
    if (c[0] === "金额" && c.length >= 3) {
      const said = c[1]!.replace(/^[“"]|[”"]$/g, "");
      const from = main.find((d) => flat(said).length >= 6 && flat(d.text).includes(flat(said)));
      if (from && /\d/.test(said) && /^(?:没有|无)/.test(c[2]!) && !bareSum.some((x) => x.said === said)) bareSum.push({ said: said.slice(0, 70), source: /^(?:没有|无)/.test(c[3] ?? "无") || docs.some((d) => c[3]!.includes(d.filename.replace(/\.[a-z]+$/i, ""))) ? "" : (c[3]!.length > 90 ? `${c[3]!.slice(0, 90)}…` : c[3]!), file: from.filename });
      continue;
    }
    const name = (c[1] ?? "").replace(/^[“"]|[”"]$/g, "").slice(0, 80);
    const at = catalogs.find((d) => flat(name).length >= 2 && flat(d.text).includes(flat(name)));
    if (!at) continue;
    if (c[0] === "目的" && c.length >= 4 && flat(c[2]!).length >= 4 && flat(at.text).includes(flat(c[2]!))) purpose.push({ name, said: c[2]!.slice(0, 50), why: c[3]!.slice(0, 80), file: at.filename });
    if (c[0] === "另存" && /在客户处/.test(line) && !fetch.some((x) => x.name === name)) fetch.push({ name, why: (c[2] ?? "").slice(0, 80), file: at.filename });
    if (c[0] === "有" || c[0] === "另存") answered++;
    else if (c[0] === "只被提到" || c[0] === "没有") {
      answered++;
      // 材料文件名就叫这个的，不算没有
      if (!materials.some((m) => flat(m.filename).includes(flat(name)) || heldIn(name, m.filename) >= 0.85) && !absent.some((x) => x.name === name)) {
        const hand = /^(我方|能查|对方|看不出)/.exec(c[3] ?? "")?.[1];
        if (hand === "对方") theirs.push(name);
        // 目录这一行自己写明了向谁要的，照列；改过一轮以后，只在给律师的清单里写明的也算交代过了，提醒律师，不再叫撤
        const told = saysHowToGet(name, catalogs) || (seen !== null && saysHowToGet(name, docs.filter((d) => isList(d.filename))));
        const keep = told || settled(name) || (hand !== "对方" && namedIn(name, materials)) || c[0] === "只被提到" && (hand ? hand === "我方" || hand === "能查" : (OURS.test(name) && HOLDS.test(c[2] ?? "")) || PERSONAL.test(name));
        (keep ? fetch : absent).push({ name, why: `${c[0] === "没有" ? "案卷里没有" : (c[2] ?? "只被别的文件提到").slice(0, 100)}${hand === "能查" ? "，到登记机关查" : hand === "对方" ? "，在对方手里" : ""}`, file: at.filename });
      }
    } else if ((c[0] === "两头" || c[0] === "附件") && c.length >= 4 && inMaterials(c[2]!)) (c[0] === "两头" ? edge : annex).push({ name, said: c[2]!.slice(0, 80), why: c[3]!.slice(0, 160) });
  }
  if (answered === 0) throw new Error("没有逐项回答");
  const out: CrossIssue[] = [];
  if (absent.length > 0)
    out.push({
      key: EXHIBIT_ABSENT,
      filename: absent[0]!.file,
      where: "证据目录",
      text: absent[0]!.name,
      problem: `证据目录列了案卷里找不到的证据：${absent.slice(0, 12).map((x) => `“${x.name}”（${x.why}）`).join("；")}。递出去以后要副本，拿不出来。`,
      fix: `逐份二选一。①这份东西确实有、只是还没到我方手里的（在对方、保险公司、银行、医院手里，或者去学校、单位、登记机关开得出来的）：留着，在这一行的备注栏写明原件在谁手里、怎么取得（“原件由被告持有，申请法院责令提交”“向就读学校开具”），没有备注栏的写在名称后面的括号里，不写“待补”。②案卷里没有任何一处说过有这份东西，或者取不到的：从证据目录里撤下，不是改个名字、也不是只删“待补”几个字；同一行里还有别的证据在案卷里的，只删这一份的名字，那一行留着；正文里引它的编号一并去掉，后面的编号跟着改；**只撤这里点到名的，别的一份都不撤**，撤完看一遍正文里的每一句还有没有证据跟着；那件事案卷里还有别的证据写到的（比如调查报告写了看过录像），事实照写，只换成引那一份，不要连这句事实一起删。核对清单写明：案卷里没有见过这一份，是从哪份文件的哪句话知道的，找谁取，拿到看过内容再请律师定交不交。${theirs.length > 0 ? `“${theirs.slice(0, 3).join("”“")}”在对方手里：清单里写上可以申请法院（仲裁庭）责令对方提交。` : ""}`,
      must: true,
      regress: true,
    });
  if (bareSum.length > 0)
    out.push({
      key: EXHIBIT_AMOUNT,
      filename: catalogs[0].filename,
      where: "证据目录",
      text: bareSum[0]!.said,
      problem: `请求的金额在证据目录里没有一份能证明它怎么来的：${bareSum.slice(0, 4).map((x) => `“${x.said}”${x.source ? `（案卷里的依据：${x.source}）` : "（案卷里也没有找到依据）"}`).join("；")}。责任证明了、数额证明不了，这一项照样会被驳回。`,
      fix: "把证明这个数的那几份补进目录：案卷里有摘录、汇总或者写明客户已签、已付、已收的（采购合同、发票、付款与收款凭证、处理费单据），照列，标“原件由当事人提供”，正文写到这个数的地方注上编号；此前因为案卷里没有原件、正文没引、只是备用算法而撤下的，加回来。案卷里确实没有依据的，正文写清算法，在清单里写明缺哪一份、向谁取、没有它法院会怎么判，并给出手里证据能撑住的那个数。自己做的清算明细、计算表是起诉状、申请书的附页，不列成证据。",
      must: true,
      // 照“写明缺哪一份”办的也算处理了，由回看判断；改稿撤掉以后才出现的照样当场报
      judge: true,
      regress: true,
    });
  if (purpose.length > 0)
    out.push({
      key: "exhibit-purpose|all",
      filename: purpose[0]!.file,
      where: "证明目的",
      text: purpose[0]!.said,
      problem: `证明目的里写了该由对方去证明的事：${purpose.slice(0, 4).map((x) => `“${x.name}”写着“${x.said}”（${x.why}）`).join("；")}。`,
      fix: "证明目的只写这份证据替我方证明什么，把这几个字删掉；对方怎么用它、我方怎么答，写进给律师的清单。",
      must: true,
      judge: true,
    });
  if (fetch.length > 0)
    out.push({
      key: EXHIBIT_FETCH,
      filename: (list ?? catalogs[0]).filename,
      where: "提交前要取的证据",
      text: fetch[0]!.name,
      problem: `目录里这几份，案卷里只有汇总、摘录或者一句提到，提交前要取到：${fetch.slice(0, 16).map((x) => `“${x.name}”${x.why ? `（${x.why}）` : ""}`).join("；")}。`,
      fix: "目录照列：不撤、不改编号，正文照引；备注栏写明原件在谁手里、怎么取得（“原件由当事人提供”“向××调取”），不写“待补”。清单里逐份写明找谁取（向客户取，还是律师自己去登记机关查）、最晚哪天取到，取到后核对日期、金额、户名与正文是否一致。",
      must: false,
    });
  if (edge.length > 0)
    out.push({
      key: "exhibit-edge|all",
      filename: (list ?? catalogs[0]).filename,
      where: "需要律师决定的事",
      text: edge[0]!.name,
      problem: `列进证据目录的材料里有对我方不利的一条，清单没有请律师定交不交：${edge.slice(0, 3).map((x) => `“${x.name}”里写着“${x.said}”，${x.why}`).join("；")}${edge.length > 3 ? `；还有${edge.slice(3, 8).map((x) => `“${x.name}”（“${x.said.slice(0, 30)}”）`).join("、")}` : ""}`,
      fix: "在清单“需要决定的事”里逐份写（点到的每一份都写）：交了证明我方哪一点、伤到哪一项、不交会怎样，给出建议（要证明的那一点别的证据已经够的，建议不交），请律师定。目录先不动。正文里说这件事该由对方举证、同一句却引着这份证据编号的，把那处编号去掉。不得因此说没有这份材料。",
      must: true,
      judge: true,
    });
  if (annex.length > 0)
    out.push({
      key: "exhibit-annex|all",
      filename: (list ?? catalogs[0]).filename,
      where: "证据目录",
      text: annex[0]!.name,
      problem: `列进目录的函件写着随附别的文件，对方会要那份附件，清单没有提醒：${annex.slice(0, 3).map((x) => `“${x.name}”写着“${x.said}”，${x.why}`).join("；")}`,
      fix: "清单里写明：交这份函件，对方多半会要附件；附件里哪句话与正文、与我方别的材料对不上；被要求出示时怎么如实回答。只写清单。",
      must: true,
      judge: true,
    });
  return out;
}

/** 意见里说到证据目录的一条（复核人写的，或者系统核出来的）。 */
export interface CatalogSay {
  machine_key?: string;
  /** 要 AI 回看的系统意见，编号记在这里（独立复核的 ReviewFinding 同名字段） */
  hint_key?: string;
  where: string;
  problem: string;
  fix: string;
}
export const EXHIBIT_OVERDROP = "exhibit-overdrop|all";
const EXHIBIT_FETCH = "exhibit-fetch|all";
const ABOUT_CATALOG = /证据清单|目录/;
const keyOf = (f: CatalogSay): string => f.machine_key ?? f.hint_key ?? "";
const saysCatalog = (f: CatalogSay): boolean => keyOf(f) !== EXHIBIT_OVERDROP && ABOUT_CATALOG.test(`${f.where}${f.problem}${f.fix}`);
/**
 * 叫撤的意见。系统自己的只按编号认，三种叫撤，别的都不叫（架构第十二轮 H1：“此前撤下的，加回来”“目录先不动”因为带个“撤”字、“不”字，被当成叫撤）；
 * 复核人写的没有编号，才看改法里有没有撤、删、不列、只留。
 */
const takesOut = (f: CatalogSay): boolean => (keyOf(f) ? /^(?:exhibit-absent|evidence-unused|catalog-internal)\|/.test(keyOf(f)) : /撤|删|拿掉|去掉|移出|移除|剔除|只(?:保)?留|只列|改放|留在我方|不作为|不(?:要|再|应|宜|得)?(?:列|交|提交|放|出现)/.test(`${f.fix}${f.problem}`.replace(/(?:不|没有|无需|不必)(?:得|要|应|宜|必|用)?(?:删除|删去|删|撤下|撤|拿掉|去掉)/g, "")));
/** 上一轮点名说不该在目录里的话：“多撤了”那条自己写着证据名，不算点名；叫照列的也不算。 */
export const toldOut = (findings: readonly CatalogSay[]): string => findings.filter((f) => saysCatalog(f) && (keyOf(f) ? takesOut(f) : true)).map((f) => `${f.problem}\n${f.fix}`).join("\n");
/** 目录里写的名字和材料文件名说的是同一份：前面多个来由、后面多个“扫描件”算同一份；“采购合同”与“采购合同补充协议”、“劳动合同”与“劳动合同解除通知书”不算。 */
const sameDoc = (a: string, b: string): boolean => {
  const [long, short] = a.length >= b.length ? [a, b] : [b, a];
  const at = long.lastIndexOf(short);
  // 中括号后面不能再写加号：外面已经有星号，文件名带一长串数字时会一位翻一倍地试，内核卡住一分多钟（架构第十三轮 I2）
  return at >= 0 && at <= 14 && /^(?:扫描件|复印件|原件|照片|截图|电子版|盖章版|节选|摘录|[\d.\-_年月日])*$/.test(long.slice(at + short.length)) && !/要不要|是否|关于|解除|来信|情况/.test(long.slice(0, at));
};
/** 只有一边带括注的，去掉括注再比（“采购合同（2026年3月1日）”对“01-采购合同.docx”）；两边都带的，括注也要对得上。 */
const unbracket = (t: string): string => t.replace(/[（(\[【][^（）()\[\]【】]*[）)\]】]/g, "");
const sameThing = (a: string, b: string): boolean => sameDoc(a, b) || ((unbracket(a) === a) !== (unbracket(b) === b) && unbracket(a).length >= 3 && unbracket(b).length >= 3 && sameDoc(unbracket(a), unbracket(b)));
/** 话里说到的第几项：“第 3 项”“证据三”“第 3、5 项”“第 2 至 4 项”。 */
const CN = "一二三四五六七八九十";
const numOf = (t: string): number => (/^\d+$/.test(t) ? Number(t) : t.length === 1 ? CN.indexOf(t) + 1 : t[0] === "十" ? 10 + CN.indexOf(t[1]!) + 1 : t.length === 2 ? (CN.indexOf(t[0]!) + 1) * 10 : (CN.indexOf(t[0]!) + 1) * 10 + CN.indexOf(t[2]!) + 1);
/** 叫目录少列几份：精简、压缩的是目录或份数，不是证明目的、金额。 */
const FEWER = /(?:目录|证据|份数|项数)(?!目的)[^，。；\n“”]{0,12}(?:精简|收窄|压缩|删减|减少|控制在)|(?:精简|收窄|压缩|删减|减少)(?!到)[^，。；\n“”]{0,8}(?:目录|证据(?!目的)|份数|项数)|控制在[^，。；\n]{0,6}(?:份|项)/;
export function itemNos(text: string): number[] {
  const n = `(?:\\d{1,2}|[${CN}]{1,3})`;
  const out: number[] = [];
  for (const m of text.replace(/\s/g, "").matchAll(new RegExp(`(?:第|证据|序号)(${n}(?:(?:、|，|和|及|至|到|-|—|~)(?:第)?${n})*)(?:项|份|号|组|(?![\\d${CN}年月日条款章节页点行次人方审轮期笔届]))`, "g"))) {
    const seg = m[1]!.split(/、|，|和|及/);
    for (const s of seg) {
      const [a, b] = s.replace(/第/g, "").split(/至|到|-|—|~/).map(numOf);
      for (let i = a!; i <= (b ?? a!) && i - a! < 40; i++) out.push(i);
    }
  }
  return out;
}
const partsOf = (name: string): string[] => name.split(/[、，,；;]|及|以及/).map((n) => flat(n).replace(/^(?:19|20)\d{2}年\d{1,2}月\d{1,2}日起?/, "")).filter((n) => n.length >= 3);

/**
 * 改稿时多撤了的几份，叫加回来。gone 是改稿前后两版目录比出来的（doc-reconcile.ts 的 exhibitsDropped）。
 * 只在两样都有的时候才叫：这一份该在目录里（上一轮叫照列的，或者案卷里就有这份材料、又不是内部材料），
 * 而且没有哪条意见叫撤目录里的东西——复核人常只写“第 3 项”或者简称，对不上名字就不能说“意见没有叫撤”
 * （架构第十一轮 G2：系统叫拿掉的内部会议纪要，又被系统叫加了回去）。拿不准的只提醒律师看一眼。
 */
export function overDropped(gone: readonly string[], findings: readonly CatalogSay[], materials: readonly { filename: string; internal: boolean }[], was: readonly string[] = []): string[] {
  const about = findings.filter(saysCatalog);
  const out = about.filter(takesOut);
  // 只有系统逐份点名的“案卷里找不到”那条，名字是照目录抄的，写明了别的不撤
  if (out.some((f) => keyOf(f) !== EXHIBIT_ABSENT)) return [];
  // 复核人点到过名字的，不管怎么说的都不自动加回（H2：“留在我方手里，由对方举证，不作为我方证据”）；拿掉了什么，另有一节列给律师看
  const said = findings.filter((f) => !keyOf(f));
  // 只写“第 3 项”“证据三”的，用改稿前那版目录查出名字，和点名同样对待；只说精简、收窄、没写第几项的，不知道指哪几份，一律不自动加回（架构第十三轮 T1）
  // “把证明目的收窄到……”“违约金可能被减少”说的不是目录列几份（架构第十四轮 S1）
  if (about.some((f) => !keyOf(f) && FEWER.test(`${f.problem}\n${f.fix}`))) return [];
  const spoken = flat([...said.map((f) => `${f.where}\n${f.problem}\n${f.fix}`), ...about.filter((f) => !keyOf(f)).flatMap((f) => itemNos(`${f.where}\n${f.problem}\n${f.fix}`).map((n) => was[n - 1] ?? ""))].join("\n"));
  const named = flat(out.map((f) => `${f.problem}\n${f.fix}`).join("\n"));
  const keep = flat(about.filter((f) => keyOf(f) === EXHIBIT_FETCH).map((f) => f.problem).join("\n"));
  const file = (n: string) => materials.filter((m) => { const t = flat(m.filename.replace(/\.[a-z]+$/i, "")).replace(/^[\d.\-_—、]+/, ""); return t.length >= 3 && sameThing(n, t); });
  return gone.filter((x) => partsOf(x).some((n) => !named.includes(n) && !spoken.includes(n) && !file(n).some((m) => m.internal) && (keep.includes(n) || file(n).length > 0)));
}
export const overDropIssue = (filename: string, names: readonly string[]): CrossIssue => ({
  key: EXHIBIT_OVERDROP,
  filename,
  where: "证据目录",
  text: names[0]!,
  problem: `改稿时从证据目录里多撤了 ${names.length} 份，没有意见叫撤：${names.slice(0, 12).map((x) => `“${x}”`).join("、")}。正文靠它们证明的话没有了着落。`,
  fix: "照改稿前那一版加回来，编号、正文里的引用一并改回；手里还没有原件的，写进清单找谁取，目录里不写“待补”。确实该撤的，在处理说明里逐份写为什么。",
  must: true,
  judge: true,
  regress: true,
});
