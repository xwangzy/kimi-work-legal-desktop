/**
 * 律师要求正文写的话，逐条对到正文哪一句（V55，D-472）。
 *
 * 律师在争点页逐项写了怎么答：“对方只引了第一款，第二款规定……；再讲采购岗位对诚信的要求高、持续时间长”。
 * 独立出题的第四张卡里漏了六处，其中“处罚过重”一项单独就能推翻解除；当时的做法是请 AI 自己报“缺哪句”，它一处也没报。
 * 所以改成先列清单、逐条填“正文哪一句写到了”：填不出来的、填了而正文里找不到那句的，都算没写到。
 * 清单在复核时定下来，修改之后拿同一张清单再对一遍——修改时丢掉的也看得出来。补不上的告诉律师。
 *
 * 写没写到由 AI 判断，原句在不在正文由程序核。纯函数。
 */
import type { CrossIssue } from "./cross-deliverable-check.ts";
import { heldIn } from "./rewrite-check.ts";
import { MAIN_OUTBOUND } from "./outbound.ts";

export interface LawyerOrder {
  at: string | null;
  text: string;
}

export interface OrderItem {
  /** 属于第几项交代（从 1 起）。 */
  order: number;
  /** 律师原话里要求写的那一层。 */
  asked: string;
}

export interface OrderVerdict extends OrderItem {
  /** 律师说的是“可以讲”：没写不算漏，但要告诉律师。 */
  optional?: boolean;
  met: boolean;
  /** 差什么、补在哪里。 */
  gap: string;
}

type Msg = { role: "system" | "user"; content: string };
type Doc = { filename: string; text: string };
const ITEMS_MAX = 80;
export const ORDER_UNANSWERED = "这一次没有核对到";
const flat = (t: string): string => t.replace(/[\s“”"'‘’｜|]/g, "");
const bare = (t: string): string => t.trim().replace(/^[“"'‘]+|[”"'’]+$/g, "");

/**
 * 写给起草人、律师自己或客户的交代：要它评估、算给律师看、问要不要，程序上先去办什么，决定不提什么（V56 真实任务：
 * “反申请证据只有一张截图，请评估后告诉我要不要提”被当成“正文没写到”，改法是写进答辩书——真照做就是把我方底牌递给对方；任务也因此记成部分完成）。
 * 这些答在清单与最终答复里，不进对外文书。
 */
const ASKS_ME = /告诉我|要不要|该不该|(?:请|麻烦)(?:你|帮我|先)?(?:评估|估一下|算出|算一下|测算|判断一下|研究|看一下)/;
const DO_FIRST = /(?:立即|马上|尽快|抓紧|先)补(?:正|证|办|开|齐)|(?:本次|这次|暂时?|先)不(?:提|申请)(?:起|出)?(?:反申请|反诉|管辖异议|鉴定|上诉|复议)/;
/** 告诉起草人拿什么标准取舍、怎么分工：“法院以能立上案为准”“站不住的不要写”“客户那边我来解释”（V56 真实任务：前一句被逼进起诉状，成了“原告选择受诉法院以能立上案为准”）。；选哪一种口径（“诉讼请求金额口径：主位口径”）也是，数照着算了就是照办，正文里没有这几个字（V57 真实任务因此记成部分完成） */
const HOW_TO_CHOOSE = /口径|(?:能|好|先)立(?:得)?上?案|立案[^，。；]{0,4}(?:为准|为先|优先)|(?:客户|当事人)(?:那边|那里)?[^，。；]{0,4}(?:我来|由我)(?:解释|说|沟通|处理)|(?:站不住|没把握|拿不准|没有依据)的?[^，。；]{0,14}(?:不要|别|不)(?:写|提|列)|(?:逐项|逐条|帮我|请)[^，。；]{0,4}(?:核|查|把关)一下/;
const FOR_BODY = /正文|答辩书|答辩状|代理词|文书里|写明|写进|写上|写清/;
/** 告诉起草人的案件情况与日程：“我方是原告的代理人”“12月18日已经开完庭”“法庭要求12月28日前交书面代理意见”。不是要写进正文的话。 */
const TOLD_ME = /^(?:我方|我们|我|本所)(?:是|代理|代表)[^，。；]{0,30}$|^[^，。；]{0,14}(?:已经?|刚)(?:开完?庭|开过庭|立案|送达|收到)[^，。；]{0,8}$|(?:法庭|法院|合议庭|仲裁庭|仲裁委|法官|仲裁员|客户)[^，。；]{0,10}(?:要求|让|通知|定于)[^，。；]{0,24}(?:前|内|之前)[^，。；]{0,4}(?:交|提交|补交|递交|回复|寄)/;
const sentenceOf = (asked: string, src: string): string => src.split(/(?<=[。；\n])/).find((s) => flat(s).includes(flat(asked))) ?? asked;
export const isInward = (asked: string, src: string): boolean => {
  const s = sentenceOf(asked, src);
  return ((ASKS_ME.test(s) || DO_FIRST.test(s)) && !FOR_BODY.test(s)) || ((TOLD_ME.test(asked.trim().replace(/[。；，]+$/, "")) || HOW_TO_CHOOSE.test(asked)) && !FOR_BODY.test(asked));
};

/**
 * 整句说的是不写（V56 新案 O：“财产保全我们另外单独申请，起诉状里不用写”被列进“律师要求写的”，正文没写反而成了必须改）。
 * “那一行也删掉”是同一回事（第十轮界面评审 U3：删干净了反被说成“正文没写到”，照着处理会把刚删的写回去）。
 * 去掉“不写”的小句后，剩下的也没有叫正文写什么，就不是要核“写到没有”的话——它归“律师写明不写的”那一道核对。
 */
const SAYS_NO = /(?:不用|不必|不需要?|无需|不要|不再|先不|这次不|不)(?:再|用|要|主动)?(?:写|提|列|讲|说|主张|展开|出现)|(?:删|去|拿|划|撤)(?:掉|除|去|了)|删去|不(?:留|保留)|别(?:再)?(?:写|提|列|讲|说)/;
const SAYS_YES = /写|讲|说明|指出|列明|主张|保留|反驳|回应|抗辩|认|扣|按|请求|引用/;
export const onlySaysNo = (asked: string): boolean => {
  const parts = asked.split(/[，,；;。]/).map((x) => x.trim()).filter(Boolean);
  const rest = parts.filter((x) => !SAYS_NO.test(x));
  return rest.length < parts.length && !rest.some((x) => SAYS_YES.test(x));
};

/** “……写进核对清单”“……只放清单里”这一小句是写给清单的，由清单那一道核对管。 */
const TO_LIST = /(?:写|列|放|记|标)(?:进|入|在|到)?[^，。；]{0,8}(?<!证据)清单|(?<!证据)清单里?(?:写|列|注|标|提示|说明)/;
/**
 * 一条交代里要写进正文的部分（V56 真实任务 K2：“2,000元仍按当庭意见请求扣除，转账写明‘不用还’的风险写进核对清单”——
 * 后半句被当成“正文没写到”要求补进代理词，另一道核对又要求从代理词里删掉；清单早就写了，任务仍记成部分完成）。整条都是写给清单的返回空。
 */
export function bodyPart(asked: string): string {
  if (!TO_LIST.test(asked)) return asked;
  return asked.split(/(?<=[，。；])/).filter((c) => !TO_LIST.test(c)).join("").replace(/[，。；]+$/, "");
}

const JUDGE = [
  "怎么判：意思到了就算写到，措辞不必相同；但具体内容不能少——律师点了条款号、日期、数额、人员、渠道，或者把理由分了几层的，少了会让裁判的人少听到一个理由、一个事实或一处保留，就是“没写全”；理由、事实都在，只差一个重复说明的数字、一句套话（“由仲裁庭核定”“不是对方说的几天”）或措辞更重一点，算“写到了”。只是沾边、只有结论没有律师要的那个理由的，是“没写全”。正文是对方主张的转述、不是我方说的，不算写到。",
  "先看这句话说的是哪一笔钱、哪一项请求，再去讲那件事的段落里找：律师可能把讲赔偿金的话写在了加班工资那一项下面。补进去会与同一段别的话相抵的（一句说按平均工资、一句说按合同约定），不列“没写”，按“冲突”另起一行。",
  "正文原句：从文书里一字不差抄一段，10～80 字；写不出原句的，就是没写到。证据目录、核对清单里写了而正文没写的，不算写到。",
];

/** 复核时：列清单并逐条对照。没有交代或没有对外正文时返回 null。 */
export function orderCheckMessages(p: { orders: readonly LawyerOrder[]; docs: readonly Doc[] }): Msg[] | null {
  const docs = p.docs.filter((d) => MAIN_OUTBOUND(d.filename));
  if (p.orders.length === 0 || docs.length === 0) return null;
  return [
    {
      role: "system",
      content: [
        "你是本所的复核律师，只做一件事：律师已经逐项交代了正文怎么答，你把这些交代拆成一条一条，逐条到正文里找写到没有。别的问题一概不提。",
        "第一步，拆：每一项交代里，律师要正文说出来的每一层各列一条——反驳对方的哪句话、用哪一条款、哪个日期或数额、哪几层理由、保留什么意见、附带说明（“不代表认可应付”）。“讲清……”“写明……”“指出……”“再讲……”后面的每一层单独一条，一项交代常常有三五条，不要合并，不要跳过，也不要只挑你认为重要的。交代给起草人的格式要求（列算式、写税前、先不写付款日期）同样算。",
        "不列的：律师说不写、只供内部、放到清单里的；写给你或律师自己的——让你评估、算给他看、问要不要提、什么时候提、我方哪些抗辩或请求提不了并说明原因，程序上先去补什么、决定不提什么，告诉你怎么取舍、怎么分工的（法院以能立上案为准、站不住的不写、客户那边他来解释），以及只是告诉你的案件情况与日程（我方是谁的代理人、哪天开过庭、法庭要求哪天前交）：这些答在清单和答复里，写进正文等于把我方的盘算告诉对方、替对方确认我方没有这项抗辩；律师说“不必展开”“不用多写”的；律师选的是走哪条路、用哪种口径的，只看请求与理由有没有按它写；背后那件对方还不知道的事（下一家单位的邀约、正在接触的买方、客户的打算）没有写进正文是对的，算“不进正文”；单纯的表态“认可”“不认可”，正文对这一项已经表了态的。",
        "第二步，对：每一条填正文哪一句写到了。",
        ...JUDGE,
        "输出：每条一行，用竖线隔开五栏——第几项交代｜律师要求写的话（从交代里一字不差抄，6～80 字）｜写到了 或 没写全 或 没写 或 不进正文（拿不准该不该写进正文的）｜正文原句（没有的填“无”）｜差什么、补在哪一段、怎么写（写到了填“无”；要补的内容只用律师交代里有的，不添新事实）。只输出这些行。",
        "律师两处交代互相对不上的（一处让写、另一处不让写），另起一行：冲突｜第一处原话｜第二处原话｜正文现在是怎么处理的。",
      ].join("\n"),
    },
    {
      role: "user",
      content: [
        "=== 律师的交代 ===",
        ...p.orders.map((o, i) => `${i + 1}. ${o.at ? `对方主张“${o.at.slice(0, 120)}”→ ` : "本案指示："}${o.text.slice(0, 900)}`),
        "",
        "=== 对外文书正文（最新版） ===",
        ...docs.map((d) => `--- 《${d.filename}》 ---\n${d.text.slice(0, 60_000)}`),
      ].join("\n"),
    },
  ];
}

/** 修改之后：拿定下来的清单逐条再对一遍。 */
export function orderRecheckMessages(p: { items: readonly OrderItem[]; orders: readonly LawyerOrder[]; docs: readonly Doc[] }): Msg[] | null {
  const docs = p.docs.filter((d) => MAIN_OUTBOUND(d.filename));
  if (p.items.length === 0 || docs.length === 0) return null;
  return [
    {
      role: "system",
      content: [
        "你是本所的复核律师，只做一件事：下面是律师要求正文写到的清单，文书刚改过一版，逐条到最新版正文里找写到没有。清单里每一条都要答，不要跳过，不要新增。",
        ...JUDGE,
        "输出：每条一行，用竖线隔开四栏——清单序号｜写到了 或 没写全 或 没写｜正文原句（没有的填“无”）｜差什么（写到了填“无”）。只输出这些行。",
      ].join("\n"),
    },
    {
      role: "user",
      content: [
        "=== 清单 ===",
        ...p.items.map((it, i) => `${i + 1}. ${p.orders[it.order - 1]?.at ? `（回应“${p.orders[it.order - 1]!.at!.slice(0, 60)}”）` : ""}${it.asked}`),
        "",
        "=== 对外文书正文（最新版） ===",
        ...docs.map((d) => `--- 《${d.filename}》 ---\n${d.text.slice(0, 60_000)}`),
      ].join("\n"),
    },
  ];
}

/** 说写到了：原句要真在正文里（抄漏一两个字的放过，按段比相邻两字）；律师要的那几个字正文里一字不差就有的，不管原句抄得准不准都算。 */
function quoted(said: string, asked: string, docs: readonly Doc[]): boolean {
  const a = flat(asked);
  if (a.length >= 4 && docs.some((d) => MAIN_OUTBOUND(d.filename) && flat(d.text).includes(a))) return true;
  const q = flat(bare(said));
  if (q.length < 6) return false;
  return docs.some((d) => MAIN_OUTBOUND(d.filename) && (flat(d.text).includes(q) || d.text.split(/\n+/).some((p) => heldIn(q, p) >= 0.85)));
}

/** 律师点名要写的依据（录像、笔录、病历……），整份正文一个字没提：标了“写到了”也不算（第 39 轮新案：通篇没提录像，第一遍却判成写到了）。 */
const PROOF: readonly [RegExp, RegExp][] = [
  [/录像|监控|视频/, /录像|监控|视频/],
  [/笔录|谈话记录/, /笔录|谈话记录/],
  [/病历|诊断/, /病历|诊断/],
  [/证人/, /证人|证言/],
  [/票据|发票|收据/, /票据|发票|收据/],
  [/邮件/, /邮件/],
];
function unnamed(asked: string, docs: readonly Doc[]): string {
  const all = docs.filter((d) => MAIN_OUTBOUND(d.filename)).map((d) => d.text).join("\n");
  return PROOF.filter(([a, b]) => a.test(asked) && !b.test(all)).map(([a]) => a.exec(asked)![0]).join("、");
}

/** “可以作为补充理由讲”：写不写由起草的人定，没写要说一声。 */
const OPTIONAL = /可以(?:作为|一并|另外|顺带)?[^，。；]{0,8}(?:写|讲|提|引)/;
const isOptional = (asked: string, src: string): boolean => OPTIONAL.test(asked) || src.split(/(?<=[。；\n])/).some((s) => OPTIONAL.test(s) && flat(s).includes(flat(asked)));

/** 只管体例与语气的交代（“按请求逐项回应”“语气平实”）：正文里没有一句话能对应，逐句核只会误报（第八张新案）。 */
const FORM = /^法条只[引写]|^(?:法条)?[^，。；]{0,6}拿不准的[^，。；]{0,6}(?:不|别)[^，。；]{0,4}(?:写|引)|^(?:答辩书|文书|正文)?[^，。；]{0,8}(?:逐项|逐条|分项)(?:回应|答辩|写)$|^(?:语气|文风|措辞|篇幅|行文)[^，。；]{0,10}$|^(?:都|就|一律|先)?(?:按|照|依)(?:照)?[^，。；]{0,16}(?:写|答|办|来|定的|处理|填)(?:就行|即可)?$|(?:不留|不要留|别留|不用留|去掉)[^，。；]{0,8}(?:占位|空白|待填|空格)|^(?:其他|其余|别的)[^，。；]{0,6}(?:不动|不改|不变|照旧|照原样)$/;

/** “提不了的说明原因”：原因是说给律师听的（V56 新案 o4：正文六处替对方写了“不能提出时效抗辩”）。 */
const WHY_NOT = /(?<!(?:对方|原告|被告|申请人|被申请人)[^。；，\n]{0,8})(?:提不了|没法提|用不了|办不到|做不到)的?[^。；\n]{0,8}(?:说明|讲清|讲明|告诉|写清|写明|列明)[^。；\n]{0,6}(?:原因|理由|为什么|为何)/;

const DONE = /^(?:已)?写到了?$/;
const NOT_BODY = /^不(?:进|写进)正文$/;
const STATE = /^(?:(?:已)?写到了?|没写全|没写|未写全|未写|不(?:进|写进)正文)$/;
const gapOf = (state: string, gap: string): string => (DONE.test(state) ? "标了“写到了”，但正文里找不到它引的那一句" : /^无?$/.test(bare(gap)) ? "正文没有写" : gap.slice(0, 220));

/** 解析清单：要求写的话在律师原话里找得到才收。 */
export function parseOrderCheck(text: string, orders: readonly LawyerOrder[], docs: readonly Doc[]): { items: OrderVerdict[]; clashes: { a: string; b: string; now: string }[] } {
  const items: OrderVerdict[] = [];
  const clashes: { a: string; b: string; now: string }[] = [];
  const all = flat(orders.map((o) => o.text).join(""));
  for (const line of text.split(/\n+/)) {
    const c = line.split(/[｜|]/).map((x) => x.trim()).filter((x, i, l) => !(x === "" && (i === 0 || i === l.length - 1)));
    if (c[0] === "冲突" && c.length >= 4) {
      const [a, b] = [bare(c[1]!), bare(c[2]!)];
      if (flat(a).length >= 4 && flat(b).length >= 4 && flat(a) !== flat(b) && all.includes(flat(a)) && all.includes(flat(b)) && clashes.length < 4) clashes.push({ a, b, now: c[3]!.slice(0, 120) });
      continue;
    }
    const at = c.findIndex((x) => STATE.test(x));
    if (at < 2 || c.length < at + 2) continue;
    const order = Number(/\d+/.exec(c[at - 2]!)?.[0] ?? 0);
    const asked = bodyPart(bare(c[at - 1]!)).slice(0, 120);
    const src = orders[order - 1];
    if (!src || flat(asked).length < 4 || items.length >= ITEMS_MAX) continue;
    if (!flat(src.text).includes(flat(asked)) && heldIn(asked, src.text) < 0.85) continue;
    if (FORM.test(asked.replace(/[。；，]+$/, "")) || WHY_NOT.test(asked) || items.some((x) => flat(x.asked) === flat(asked))) continue;
    // 争点页逐项写的回应范围就是写给正文的，AI 说“不进正文”不算数；本案指示里的才听它的
    if (onlySaysNo(asked) || isInward(asked, src.text) || (NOT_BODY.test(c[at]!) && !src.at)) continue;
    const no = unnamed(asked, docs);
    const met = !no && DONE.test(c[at]!) && quoted(c[at + 1]!, asked, docs);
    items.push({ order, asked, met, ...(isOptional(asked, src.text) ? { optional: true } : {}), gap: met ? "" : no ? `正文没有提到${no}` : gapOf(c[at]!, c[at + 2] ?? "") });
  }
  return { items, clashes };
}

/** 解析再对一遍的结论。没答到的条目沿用“没答”，不当成写到了。 */
export function parseOrderRecheck(text: string, items: readonly OrderItem[], docs: readonly Doc[]): { items: OrderVerdict[]; unanswered: number } {
  const got = new Map<number, OrderVerdict>();
  for (const line of text.split(/\n+/)) {
    const c = line.split(/[｜|]/).map((x) => x.trim()).filter((x, i, l) => !(x === "" && (i === 0 || i === l.length - 1)));
    const at = c.findIndex((x) => STATE.test(x));
    if (at < 1) continue;
    const no = Number(/\d+/.exec(c[0]!)?.[0] ?? 0);
    const it = items[no - 1];
    if (!it || got.has(no)) continue;
    const miss = unnamed(it.asked, docs);
    const met = !miss && DONE.test(c[at]!) && quoted(c[at + 1] ?? "", it.asked, docs);
    got.set(no, { ...it, met, gap: met ? "" : miss ? `正文没有提到${miss}` : gapOf(c[at]!, c[at + 2] ?? "") });
  }
  return { items: items.map((it, i) => got.get(i + 1) ?? { ...it, met: false, gap: ORDER_UNANSWERED }), unanswered: items.length - got.size };
}

/** 没写到的写成意见：同一项交代的几条合成一条。 */
export function orderIssues(verdicts: readonly OrderVerdict[], orders: readonly LawyerOrder[], docs: readonly Doc[]): CrossIssue[] {
  const doc = docs.find((d) => MAIN_OUTBOUND(d.filename));
  if (!doc) return [];
  const by = new Map<number, OrderVerdict[]>();
  for (const v of verdicts) if (!v.met && !v.optional) by.set(v.order, [...(by.get(v.order) ?? []), v]);
  return [...by].map(([no, list]) => {
    const key = `order-missing|${no}`;
    const at = orders[no - 1]?.at;
    return {
      key,
      filename: doc.filename,
      where: at ? `正文回应“${at.slice(0, 40)}”的部分` : "正文",
      text: list[0]!.asked.slice(0, 100),
      problem: `律师交代正文要写、最新版里没有写到或没写全的 ${list.length} 处：${list.slice(0, 6).map((v) => `“${v.asked.slice(0, 80)}”`).join("；")}`,
      fix: list.slice(0, 6).map((v) => v.gap).filter(Boolean).join("；").slice(0, 500) || "把这几句补进正文",
      how: "先看这句话说的是哪一笔钱、哪件事，补进讲那件事的段落，补完读上下两句有没有相抵，相抵的不补、在答复里请律师定；逐处补上，用 docx.edit_draft，不整份重出；只写律师交代里有的内容。律师点名要的数（每项认多少、合计、暂计）照给，写明基数、算法和暂计到哪天，不以“怕算自认”“以法院核定为准”代替数字；觉得写出来有风险，正文照写，风险列进核对清单请他定。与律师写明不写的相抵的，不补，在答复里写明请律师定",
      must: true,
      regress: true,
    };
  });
}

/** 律师两处交代对不上：不替律师选，列出来请律师定。 */
/** 律师点名要在清单里提示、写清楚的事，和让助手评估、算给他看的事：按句取出来，连同那一项的完整交代。 */
const LIST_ORDER = /(?<!证据)清单|提醒(?:我|客户)|提示(?:我|客户)/;
export function listOrders(orders: readonly LawyerOrder[]): { asked: string; at: string | null; whole: string }[] {
  const out: { asked: string; at: string | null; whole: string }[] = [];
  for (const o of orders)
    for (const s of o.text.split(/(?<=[。；\n])/).map((x) => x.trim().replace(/[。；]$/, "")).filter(Boolean))
      if ((LIST_ORDER.test(s) || (ASKS_ME.test(s) && !FOR_BODY.test(s))) && !out.some((x) => x.asked === s)) out.push({ asked: s.slice(0, 200), at: o.at, whole: o.text.slice(0, 500) });
  return out.slice(0, 12);
}
const CHECKLIST = /(?<!证据)清单|待办|提示/;
const isList = (f: string): boolean => CHECKLIST.test(f) && !/证据|复核意见|草稿-/.test(f);
/** 给律师的最终答复：让助手评估、算给他看的，答在这里也算答了。 */
export const REPLY_DOC = "最终答复";
const answersIt = (f: string): boolean => f === REPLY_DOC || isList(f);

/** 一句交代管着好几件事的：“站不住的请求和不该列的被告，不要写进起诉状，在清单里说明理由”。 */
const MANY = /站不住|不该|不能写|不合适|哪些|哪几|各项|逐项|每一?项|都要?|分别|凡是/;
/** 客户想要什么，多半写在这几类内部材料里。 */
const CLIENT_NOTE = /内部|情况说明|客户|意见|邮件|访谈|微信/;
export function listCheckMessages(p: { asks: ReturnType<typeof listOrders>; docs: readonly Doc[]; goal?: string; materials?: readonly Doc[] }): Msg[] | null {
  const docs = p.docs.filter((d) => answersIt(d.filename));
  if (p.asks.length === 0 || docs.length === 0) return null;
  // V56（D-627）：只核“有没有写”，写了一两件就算写到了——客户要的六十万预期利润为什么没写进起诉状、扣八天为什么站不住，清单里都没有
  const many = p.asks.some((a) => MANY.test(a.asked)) && !!p.goal;
  const notes = many ? (p.materials ?? []).filter((m) => CLIENT_NOTE.test(m.filename)).slice(0, 3) : [];
  return [
    {
      role: "system",
      content: [
        "你是本所的复核律师，只做一件事：律师点名要写进清单、或者让你评估和算给他看的几件事，逐条到清单和最终答复里找写清楚没有。律师问要不要、什么时候的，要有明确的意见和理由；让算日期的，要有日期和怎么算的。点名要写进清单的，只在最终答复里说了的算没写全。",
        "怎么判：律师问“有没有问题”的，清单要给出结论、依据和后果，只列成“待核实”算没写全；法律对比例、期限、程序有规定的（例如从工资里扣款的比例上限、办理手续的期限），要写出来并按本案的数算一遍。律师让“写清楚怎么处理”的，要写明现在能做什么、不能做什么、庭上被问到怎么如实回答。",
        ...(many ? ["一句交代管着好几件事的（“站不住的都说明理由”“不能写的写清原因”）：先从【委托原话】和客户那边的材料里，把客户想要而正文没有照写、改了数、或者没列的，一件一件数出来（每一项请求、每一笔想扣的钱、每一个想列的人、每一句想写的话），再逐件到清单里找为什么。只要缺一件的理由就算没写全，第四栏逐件写缺的是哪几件、各自的理由是什么。"] : []),
        "输出：每条一行，用竖线隔开四栏——序号｜写到了 或 没写全 或 没写｜清单或最终答复里的原句（一字不差抄 10～80 字，没有的填“无”）｜差什么、补哪几句（写到了填“无”）。只输出这些行。",
      ].join("\n"),
    },
    {
      role: "user",
      content: ["=== 律师点名要写进清单、要你答的 ===", ...p.asks.map((a, i) => `${i + 1}. ${a.asked}${a.whole.length > a.asked.length + 4 ? `（这一项的完整交代：${a.at ? `${a.at.slice(0, 80)} → ` : ""}${a.whole}）` : ""}`), ...(many ? ["", "=== 委托原话 ===", p.goal!.slice(0, 8_000), ...notes.map((m) => `--- 材料《${m.filename}》 ---\n${m.text.slice(0, 8_000)}`)] : []), "", "=== 清单与最终答复（最新版） ===", ...docs.map((d) => `--- 《${d.filename}》 ---\n${d.text.slice(0, 40_000)}`)].join("\n"),
    },
  ];
}

export const LIST_MISSING = "list-missing|all";
/**
 * 引的原句在清单里有没有：逐字（去掉空白与竖线）有，或某一行、相邻两三行合起来占得到八成五。
 * 表格清单一行一条、一格一段，模型引的一句常跨两格或两行——只按单行比会把写到了的判成“找不到”（P2-11）。
 */
export function quotedIn(q: string, text: string): boolean {
  if (flat(text).includes(q)) return true;
  const rows = text.split(/\n+/);
  for (let i = 0; i < rows.length; i++) for (let n = 1; n <= 3 && i + n <= rows.length; n++) if (heldIn(q, flat(rows.slice(i, i + n).join(""))) >= 0.85) return true;
  return false;
}
export function parseListCheck(text: string, asks: ReturnType<typeof listOrders>, docs: readonly Doc[]): CrossIssue[] {
  const lists = docs.filter((d) => answersIt(d.filename));
  if (!lists[0]) return [];
  const sheet = lists.find((d) => d.filename !== REPLY_DOC);
  const open: { asked: string; gap: string }[] = [];
  const seen = new Set<number>();
  for (const line of text.split(/\n+/)) {
    const c = line.split(/[｜|]/).map((x) => x.trim()).filter((x, i, l) => !(x === "" && (i === 0 || i === l.length - 1)));
    const at = c.findIndex((x) => STATE.test(x));
    const no = Number(/\d+/.exec(c[0] ?? "")?.[0] ?? 0);
    const ask = asks[no - 1];
    if (at < 1 || !ask || seen.has(no)) continue;
    seen.add(no);
    const q = flat(bare(c[at + 1] ?? ""));
    const gap = bare(c[at + 2] ?? "");
    // 标了“没写全”却说不出差什么（差什么一栏是“无”或空着）、引的原句清单里确实有：按写到了算（P2-11：任务记“部分完成”的误报）
    const done = DONE.test(c[at]!) || (/^(?:无|没有|—|-)?$/.test(gap) && q.length >= 6);
    if (done && q.length >= 6 && lists.some((d) => quotedIn(q, d.text))) continue;
    open.push({ asked: ask.asked, gap: done ? "标了“写到了”，但清单里找不到它引的那一句" : gap.slice(0, 300) || "写出结论、依据和后果" });
  }
  if (seen.size === 0) throw new Error("没有逐条回答");
  if (open.length === 0) return [];
  // 几件事合成一条：都是改同一份清单
  return [
    {
      key: LIST_MISSING,
      filename: sheet?.filename ?? "",
      where: sheet ? "" : REPLY_DOC,
      text: open[0]!.asked.slice(0, 100),
      problem: `少写了你要的 ${open.length} 项：${open.slice(0, 5).map((x) => `“${x.asked.slice(0, 70)}”`).join("；")}`,
      fix: `${open.slice(0, 5).map((x) => x.gap).join("；").slice(0, 900)}（写进${sheet ? "给律师的清单" : REPLY_DOC}，不写进对外文书）`,
      must: true,
      regress: true,
    },
  ];
}

export const orderClashIssues = (clashes: readonly { a: string; b: string; now: string }[]): CrossIssue[] =>
  clashes.map((c, i) => ({
    key: `order-clash|${i + 1}`,
    filename: "",
    where: "律师的两处交代",
    text: c.a.slice(0, 100),
    problem: `律师的两处交代对不上：“${c.a.slice(0, 80)}”与“${c.b.slice(0, 80)}”。正文现在的处理：${c.now}`,
    fix: "请律师定按哪一句；定之前正文保持现在的写法。",
    must: false,
  }));

/** 接在《独立复核意见》后面的一节：律师的交代逐条落实了没有。 */
export function orderSection(verdicts: readonly OrderVerdict[], unchecked: number, notes = 0): string {
  if (verdicts.length === 0) return unchecked > 0 ? `\n\n## 你在争点页和本案指示里的交代，正文写到了没有\n\n修改之后这一次没有核对成（共 ${unchecked} 条）。请自己对照一遍。\n` : "";
  const open = verdicts.filter((v) => !v.met && !v.optional);
  const left = verdicts.filter((v) => !v.met && v.optional);
  const cell = (t: string): string => t.replace(/[|\n]/g, " ");
  return [
    "",
    "",
    "## 你在争点页和本案指示里的交代，正文写到了没有",
    "",
    `${notes > 0 ? `系统里存着你写的说明 ${notes} 处（争点页逐项的说明与本案指示合计）；你记得写过更多的，请到争点页补上。` : ""}把你的交代拆成 ${verdicts.length} 条，在最新版正文里找到对应原句的 ${verdicts.length - open.length - left.length} 条。写没写到由 AI 判断，引的原句由程序核对过。`,
    ...(open.length > 0 ? ["", "没有找到的：", "", "| 第几项 | 你要求写的 | 差什么 |", "|---|---|---|", ...open.map((v) => `| ${v.order} | ${cell(v.asked)} | ${cell(v.gap)} |`)] : []),
    ...(left.length > 0 ? ["", `你写了“可以讲”、正文没有讲的：${left.map((v) => `第 ${v.order} 项“${cell(v.asked)}”`).join("；")}。要不要讲请你定。`] : []),
    "",
  ].join("\n");
}
