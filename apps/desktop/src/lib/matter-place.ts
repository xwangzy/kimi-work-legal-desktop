/**
 * 发送时就地归属事项（第 72 批，D-301）：律师写好任务、按发送，还没选事项时在事项芯片处问“放进哪个事项？”，
 * 新建事项时按任务描述预填名称与我方立场——只用规则抽取，不调用模型（描述还没归属事项，不能出站）。
 *
 * 例：“审查这份股权转让协议，我方为受让方” → 名称“股权转让协议审查（受让方）”、立场“受让方”；
 * “写一份答辩状，对方起诉要货款三十二万” → 名称“买卖合同纠纷”。
 */

const ACTIONS = ["审查", "审核", "起草", "修改", "修订", "分析", "整理", "梳理", "核查", "研究", "准备", "撰写", "回复", "答复", "评估"];
const OBJECT_END = /(协议|合同|起诉状|答辩状|上诉状|申请书|仲裁申请|章程|律师函|催告函|函件|意见书|法律意见|备忘录|案卷|证据|材料|条款|方案|报告|规章制度|制度)$/;

/** 只是文书的名字、没说是什么事：拿来当事项名，事项列表里就会有一排“答辩状”（V56 产品评审）。 */
const DOC_ONLY = /^(?:一份|一封)?(?:民事|商事|行政|劳动|仲裁|劳动仲裁|财产保全|强制执行|执行)?(?:起诉状|答辩状|答辩书|答辩意见|上诉状|反诉状|申请书|仲裁申请书|仲裁申请|代理词|代理意见|质证意见|律师函|催告函|回函|函件|函|通知书|意见书|法律意见书|法律意见|备忘录|报告|证据|材料|案卷)$/;
/** 诉求里的词 → 案由。先具体后笼统，命中第一条即止。 */
const CAUSES: readonly (readonly [RegExp, string])[] = [
  [/工伤/, "工伤待遇纠纷"],
  [/加班|工资|辞退|解除劳动|劳动合同|劳动仲裁|经济补偿|年休假|用人单位|劳动者/, "劳动争议"],
  [/工程款|施工|建设工程|竣工/, "建设工程合同纠纷"],
  [/租金|房租|租赁|承租|出租/, "租赁合同纠纷"],
  [/借款|借条|欠条|出借|民间借贷/, "借款合同纠纷"],
  [/货款|尾款|设备款|价款|买卖合同|购销|交货|退货|(?:发|送|收)了?货|货(?:也|都|已经|已)?(?:发|送|收|到)/, "买卖合同纠纷"],
  [/股权转让/, "股权转让纠纷"],
  [/股东|分红|公司决议/, "公司纠纷"],
  [/离婚|抚养|夫妻共同/, "离婚纠纷"],
  [/遗产|继承|遗嘱/, "继承纠纷"],
  [/交通事故|车祸/, "交通事故责任纠纷"],
  [/商标|专利|著作权|侵犯商业秘密/, "知识产权纠纷"],
  [/服务费|服务合同/, "服务合同纠纷"],
  [/违约金|违约/, "合同纠纷"],
];
/** 按诉求猜一个案由；猜不出返回空（让律师自己写）。 */
export function guessCause(goal: string): string {
  return CAUSES.find(([re]) => re.test(goal))?.[1] ?? "";
}

/** 我方立场：“我方为受让方”“我们是原告”“代理被告”……只认 stances 里有的写法。 */
export function suggestStance(goal: string, stances: readonly string[]): string | null {
  // “出租方、承租方”与“出租人、承租人”是同一种说法：名单里有哪个就按哪个
  const text = goal.replace(/\s+/g, "").replace(/(出租|承租|出借|借款|保证|发包|承包)(?:方|人)/g, (m0, k: string) => (stances.includes(`${k}人`) ? `${k}人` : stances.includes(`${k}方`) ? `${k}方` : m0));
  // “客户”在句首多半只是在说这件事（“客户供应商欠货款，我方是买方”）：每处都看，明说“是、为”的先认
  const US_IS = "(?:我方|我们|我司|咱们|本方|我客户|委托人|客户)";
  const cands = [new RegExp(`${US_IS}(?:这边)?(?:为|是|系|作为|代表|站在)(?:本案|案涉合同)?(?:的)?([^，,。；;：:、）)（(]{1,8})`, "g"), new RegExp(`${US_IS}([^，,。；;：:、）)（(]{1,6})`, "g"), /代理([^，,。；;：:、）)（(]{1,6})/g].flatMap((re) => [...text.matchAll(re)].map((x) => x[1]!));
  // 最长匹配：“被上诉人”不被认成“上诉人”
  const longest = [...stances].sort((a, b) => b.length - a.length);
  const hit = cands.map((c) => longest.find((s) => c.startsWith(s)) ?? sameSide(c, stances)).find((x) => x);
  if (hit) return hit;
  const helped = [...stances].sort((a, b) => b.length - a.length).find((s) => new RegExp(`(?:帮|替|给|为|代表)${s}(?:写|起草|拟|准备|做|出|审|看|分析|整理|申请|提)`).test(text));
  if (helped) return helped;
  const told = toldStance(text) ?? partyStance(text) ?? writtenStance(text);
  return told && stances.includes(told) ? told : null;
}

/** 只说了“我们是乙方”：按合同是哪一种换成名单里的叫法；看不出是哪种合同的不猜。 */
const PARTY_OF: readonly (readonly [RegExp, string, string])[] = [
  [/租赁|租约|承租|出租/, "出租人", "承租人"],
  [/采购|买卖|购销|供货/, "买方", "卖方"],
  [/施工|工程|装修|装饰/, "发包人", "承包人"],
  [/服务|咨询|委托|外包|开发|运维|印制|加工|推广/, "委托方", "服务方"],
];
function partyStance(t: string): string | null {
  const side = /(?:我方|我们|我司|咱们|本方|我客户|委托人|客户)(?:这边)?(?:为|是|系|作为|代表)?(?:本合同的?)?([甲乙])方/.exec(t)?.[1];
  const kind = side ? PARTY_OF.find(([re]) => re.test(t)) : undefined;
  return kind ? (side === "甲" ? kind[1] : kind[2]) : null;
}
/**
 * 没说我方是谁、但说了要写哪种文书（V56 第七轮界面评审）：写起诉状的是原告，写答辩状的是被告；员工要赔偿、要帮单位答辩的是用人单位。
 * 只在前面都认不出时用；收到的、审的、对方的文书不算。
 */
function writtenStance(t: string): string | null {
  const labor = /员工|职工|劳动|工资|加班|辞退|工伤|社保/.test(t);
  if (labor && /(?:帮|替|给|为|代表)(?:公司|单位|用人单位|企业)/.test(t)) return "用人单位";
  if (labor && helpsWorker(t)) return "劳动者";
  const doc = /(?:写|起草|撰写|拟|准备|出|做)(?:一?[份个])?[^，。；]{0,8}?(起诉状|答辩状|答辩书|上诉状|仲裁申请书|仲裁答辩|答辩)/.exec(t)?.[1] ?? "";
  if (!doc || /(?:对方|收到|审|看)[^，。；]{0,8}(?:起诉状|答辩状|上诉状|申请书)[^，。；]{0,4}$/.test(t.slice(0, t.indexOf(doc) + doc.length))) return null;
  const arb = /仲裁/.test(t);
  if (doc === "上诉状") return "上诉人";
  if (doc === "起诉状") return "原告";
  if (doc === "仲裁申请书") return labor ? null : "申请人";
  return labor && arb ? "用人单位" : arb ? "被申请人" : /二审|上诉/.test(t) ? "被上诉人" : "被告";
}

/** 名单里没有原词、但说的是同一边：收购方 → 受让方 / 买方，供应商 → 卖方。名单里有哪个用哪个。 */
const SAME_SIDE: readonly (readonly [RegExp, readonly string[]])[] = [
  [/^(?:收购方|收购人|并购方|受让人|投资方|投资人|买家|采购方|购买方|需方|买受人)/, ["受让方", "买方", "投资方", "收购方", "甲方"]],
  [/^(?:目标公司股东|转让人|出让方|出让人|卖家|供应商|供货方|供方|销售方|出卖人)/, ["转让方", "卖方", "供应商", "乙方"]],
  [/^(?:公司|单位|用工单位|雇主)(?:一方|这边)?$/, ["用人单位"]],
  [/^(?:员工|职工|雇员)/, ["劳动者"]],
  [/^(?:房东|业主)/, ["出租人", "出租方"]],
  [/^(?:租客|租户)/, ["承租人", "承租方"]],
  [/^(?:发包单位|建设单位)/, ["发包人", "发包方", "甲方"]],
  [/^(?:施工方|施工单位|总包|总包方)/, ["承包人", "承包方", "乙方"]],
];
function sameSide(word: string, stances: readonly string[]): string | null {
  const to = SAME_SIDE.find(([re]) => re.test(word))?.[1] ?? [];
  return to.find((s) => stances.includes(s)) ?? null;
}

const US = "(?:我方|我们|我司|咱们|公司|本公司|我客户|客户|委托人|当事人|我)";
/** 话里点到了这个事项（事项名、客户、对方，简称也算）：岑溪机械 ↔ 岑溪机械设备有限公司。 */
export function mentions(goal: string, m: { title: string; client_name?: string | null; counterparty?: string | null }): boolean {
  const text = goal.replace(/\s+/g, "");
  const short = (n: string): string => n.replace(/[（(].*?[）)]/g, "").replace(/^(?:.{2,3}?(?:省|市|区|县))+/, "").replace(/(?:股份|集团|控股)?(?:有限责任|有限|股份)?公司$/, "");
  return [m.title, ...[m.client_name, m.counterparty].flatMap((n) => (n ?? "").split(/[、，,；;]/))].some((n) => {
    const full = n.trim();
    const s = short(full);
    return full.length >= 2 && (text.includes(full) || (s.length >= 3 && text.includes(s)) || (s.length > 4 && text.includes(s.slice(0, 4))));
  });
}

const WORKER = "(?:我们的?|咱们的?|这位|这个|这名|一位|一个|一名|几位|几个|几名|该|被辞退的?|离职的?)?(?:员工|职工|劳动者|雇员|离职人员|前员工|工人)";
/** 是不是替劳动者办事。“公司给员工写解除通知”“给员工补发工资”是单位在对员工做事，不算。 */
function helpsWorker(t: string): boolean {
  if (new RegExp(`(?:帮|替|代表|代理)${WORKER}`).test(t)) return !/(?:帮|替|代表|代理)(?:公司|单位|企业|用人单位)/.test(t);
  return new RegExp(`(?:给|为)${WORKER}(?:写|起草|拟|准备|做|申请|提|打|算|维权|要|讨|争取)`).test(t) && !/(?:公司|单位|企业|我司|我方|我们)[^，。；]{0,10}(?:给|为)/.test(t);
}

/** 没有直说、但说了谁告谁：“对方起诉我方要我方付货款”是被告，“员工申请仲裁要加班费”是用人单位，“我们要起诉”是原告。说不准的返回 null。 */
export function toldStance(goal: string): string | null {
  const t = goal.replace(/\s+/g, "");
  const labor = /员工|职工|劳动|工资|加班|辞退|工伤|社保/.test(t);
  if (new RegExp(`(?:${US}[^，。；]{0,4}被[^，。；]{0,8}(?:辞退|开除|解雇|裁员|违法解除))|公司[^，。；]{0,6}(?:拖欠|克扣|没发|不发|辞退|开除)(?:了)?(?:我|客户|当事人)`).test(t)) return "劳动者";
  // “帮员工申请仲裁”说的是替谁办，先于“员工申请仲裁”（公司被告）看（V56 第八轮界面评审 S3：立场填反了，看着还像已经填好）
  if (labor && helpsWorker(t)) return "劳动者";
  if (/(?:员工|职工|劳动者|离职人员)[^，。；]{0,10}(?:申请|提起|提了|要)[^，。；]{0,6}仲裁/.test(t)) return "用人单位";
  // 一审输了要上诉 → 上诉人；对方上诉 → 被上诉人
  if (/(?:对方|原告|被告)[^，。；]{0,6}(?:提起|提出了?)?上诉(?!人|状|期)/.test(t) && !/(?:我方|我们|我司|客户)[^，。；]{0,8}(?:要|想|准备|打算|拟|提起)上诉/.test(t)) return "被上诉人";
  if (/(?:判|裁)(?:决)?(?:我方|我们|我司|咱们|客户)(?:败诉|输|承担|支付|赔)|(?:我方|我们|我司|咱们|客户)[^，。；]{0,8}(?:败诉|输了|不服)|不服[^，。；]{0,8}一审/.test(t) && /上诉/.test(t)) return "上诉人";
  if (/(?:我方|我们|我司|咱们|客户|委托人)[^，。；]{0,8}(?:要|想|准备|打算|拟|决定)(?:提起)?上诉/.test(t)) return "上诉人";
  // “被告收到起诉状后没有答辩”说的是对方
  const got = /(?:^|[^告方人请])(?:已经|已|刚刚|刚|今天|昨天|前天|上周)*(?:收到|接到)[^，。；]{0,12}?(起诉状|传票|应诉通知|仲裁申请书|仲裁通知|开庭通知)/.exec(t)?.[1];
  if (got && /仲裁/.test(got)) return labor ? "用人单位" : "被申请人";
  if (new RegExp(`(?:对方|原告|供应商|客户|买方|卖方|房东|银行|公司)[^，。；]{0,8}(?:起诉|告)(?:了)?(?:我方|我们|我司|咱们|本公司)`).test(t) || new RegExp(`${US}[^，。；]{0,4}被[^，。；]{0,10}(?:起诉|告上法庭|告到法院|告了)`).test(t)) return "被告";
  // 点了名字的：“某某机械起诉我们客户某某食品”是被告，“我们客户某某食品要告某某机械”是原告
  const OURS = "(?:我方|我们|我司|咱们|我客户|客户|委托人)";
  if (new RegExp(`^(?!${OURS})[^，。；]{2,30}(?:起诉|告|诉)(?:了)?${OURS}`).test(t)) return "被告";
  if (new RegExp(`${OURS}[^，。；]{0,24}(?:起诉|要告|状告|诉)(?!状|求|讼)(?!了?${OURS})[^，。；]{2,}`).test(t) && !new RegExp(`${OURS}[^，。；]{0,24}被`).test(t)) return "原告";
  // “柏澜把我们客户岚桥酒店告了”
  if (new RegExp(`把${OURS}[^，。；]{0,20}(?:起诉|告)(?:了|到|上)`).test(t)) return "被告";
  if (new RegExp(`(?:我方|我们|我司|咱们)(?:想|要|准备|打算)?把[^，。；]{1,20}(?:起诉|告)(?:了|到|上)`).test(t)) return "原告";
  if (got && /起诉状|应诉/.test(got)) return "被告";
  if (new RegExp(`(?:我方|我们|我司|咱们|我客户|委托人)[^，。；]{0,6}(?:要|想|准备|打算|拟|决定)(?:去)?(?:起诉|诉至|提起诉讼)`).test(t)) return "原告";
  // 欠我们钱、要发函的：我方是要钱的一边
  if (/(?:供应商|对方|客户|买方|采购方|承租人|租户)[^，。；]{0,10}(?:欠|拖欠|没付|不付|未付)(?:了)?(?:我方|我们|我司|咱们)?[^，。；]{0,8}(?:货款|尾款|价款|设备款)/.test(t) && !/(?:我方|我们|我司|咱们)(?:欠|拖欠|没付|未付)/.test(t)) return "卖方";
  return null;
}

/**
 * 事项名称：动作 + 对象 → “对象动作”，再带上立场；抽不出时取描述第一句（不超过 18 字）。
 * 对象只是一种文书（“写一份答辩状”）时按诉求猜案由（“买卖合同纠纷”），猜不出就留空让律师写。
 */
export function suggestMatterTitle(goal: string, stances: readonly string[]): string {
  const text = goal.replace(/\s+/g, "").replace(/[/@]$/, "");
  if (!text) return "";
  const stance = suggestStance(text, stances);
  let core = "";
  for (const a of ACTIONS) {
    const i = text.indexOf(a);
    if (i < 0) continue;
    const rest = text.slice(i + a.length).replace(/^(这份|这个|这些|该|本|一份|一下|下)/, "");
    const clause = rest.split(/[，,。；;：:！!？?]/)[0] ?? "";
    // 对象取到“协议 / 合同 / 起诉状……”为止
    let obj = "";
    for (let k = Math.min(clause.length, 16); k >= 2; k--) {
      if (OBJECT_END.test(clause.slice(0, k))) {
        obj = clause.slice(0, k);
        break;
      }
    }
    if (obj) {
      core = DOC_ONLY.test(obj) ? obj : `${obj}${a}`;
      break;
    }
  }
  // “帮原告写一份起诉状，追讨……” → “起诉状”；立场另由括注带上（V56）
  if (!core) core = /(?:写|拟|出具?)(?:一份|一个|份|个)?([一-龥]{0,10}(?:起诉状|答辩状|上诉状|申请书|律师函|催告函|函|意见书|备忘录|代理词|通知书|协议|合同|报告))(?=[，,。；;]|$)/.exec(text)?.[1] ?? "";
  if (core && DOC_ONLY.test(core)) {
    core = guessCause(text);
    if (!core) return "";
  }
  // 口头讲经过的（“一审判我们输了，要上诉”）截半句当名称没法用：认得出案由就用案由
  // “被公司辞退了”“货发了对方不付钱”“我们是买方”同样是话，不是名称（V56 第九轮界面评审）
  const talk = /^(?:我|咱|对方|客户|供应商|一审|二审|公司|员工|原告|被告|老板|有个|这个|被|货|钱|人家)/.test(text) || /^[^，,。；;]{2,20}(?:了|不付|不给|不还|不肯)(?=$|[，,。；;])/.test(text);
  if (!core && talk) core = guessCause(text);
  // 只说了自己是哪一方：立场另有一栏，名称取后面那句；后面也没有就留空
  if (!core && /^(?:我们|我方|我|咱们)(?:是|为|这边是)[^，,。；;]{1,6}(?=$|[，,。；;])/.test(text)) {
    const rest = text.replace(/^[^，,。；;]+[，,。；;]?/, "");
    core = rest ? fallbackTitle(rest) : "";
    if (!core) return "";
  }
  if (!core) core = fallbackTitle(text);
  return stance && !core.includes(stance) ? `${core}（${stance}）` : core;
}

// 第 72 批（端到端验收 Q-2）：抽不出“动作 + 对象”时的兜底——去掉口头起句（“帮我算一下……”），取冒号 / 标点前的第一句，
// 截断时不把数字与单位拆开（原来按 18 字硬截，“借款本金 20 万元”变成“借款本金20”）
const LEAD = /^(?:请你|请|麻烦你|麻烦|你帮我|帮我|帮忙|帮|我想|我要|想请你|需要)+/;
const VERB_LEAD = /^(?:算一下|算算|计算一下|看一下|看看|查一下|问一下|写一下|做一下|整理一下|核一下)/;
const NUM_UNIT = /[\d.万千百亿元%‰年月日天个份人件笔]/;
function fallbackTitle(text: string): string {
  const first = (text.split(/[，,。；;！!？?\n：:]/)[0] ?? "").replace(LEAD, "").replace(VERB_LEAD, "");
  const s = first.length >= 2 ? first : (text.split(/[，,。；;！!？?\n]/)[0] ?? text);
  if (s.length <= 20) return s;
  let end = 18;
  // 截点落在数字或数字后的单位里：往后带完这个数量（至多 26 字）
  if (/\d/.test(s.slice(Math.max(0, end - 2), end + 1))) while (end < s.length && end < 26 && NUM_UNIT.test(s[end]!)) end++;
  return s.slice(0, end);
}
