/**
 * 知识条目与法条检索的取词（V57 D-740）。纯函数。
 * SQLite 自带的三元组分词查不到两个字的词（“违约”“定金”），中文法律用语大多是两个字，所以按相邻两字切开存；
 * 条号单独记成一个词（哪部法 + 第几条），搜“民法典585条”“民诉法 171”直接对上。
 */
import { createHash } from "node:crypto";
import { normalizeLawName } from "@zr-legal/lawdb";
import { LAW_ALIASES } from "../tools/tools/law-names.ts";
import { extractCitations, suffixNo } from "../tools/tools/citations.ts";

/** 取词规则改了就加一：启动后按新规则重建索引。 */
export const KB_TEXT_V = 2;

const CJK = /[\u3400-\u9fff]/;
/** 全角转半角、转小写、去掉 Markdown 记号与链接地址，只留给人看的字。 */
export function plain(s: string): string {
  return s
    .normalize("NFKC")
    .replace(/\]\((?:[^()\s]|\([^()]*\))*\)/g, "]")
    .replace(/\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]+))?\]\]/g, (_m, a: string, b?: string) => b ?? a)
    .replace(/[*_`#>|~]+/g, " ")
    .toLowerCase();
}

/** 相邻两字一个词；英文与数字整串一个词；前后都不是汉字的单个汉字自己算一个词。 */
export function grams(s: string): string[] {
  const out: string[] = [];
  for (const m of plain(s).matchAll(/[\u3400-\u9fff]+|[a-z0-9]+(?:\.[0-9]+)*/g)) {
    const w = m[0];
    if (!CJK.test(w[0]!)) out.push(w.replace(/\./g, "p"));
    else if (w.length === 1) out.push(w);
    else for (let i = 0; i + 1 < w.length; i++) out.push(w.slice(i, i + 2));
  }
  return out;
}

/** 点名的一条：suffix 是“第二百一十九条之一”的 1，没有就是 0。 */
export interface ArticleRef {
  law: string;
  article: number;
  suffix?: number;
}
/** 哪部法的哪一条记成一个词。认得的简称先换成全称，写“民诉法”“民事诉讼法”是同一个词。 */
export const refGram = ({ law, article, suffix = 0 }: ArticleRef): string => {
  const n = normalizeLawName(law).replace(/[〈〉《》]/g, "");
  const full = normalizeLawName(LAW_ALIASES[n] ?? LAW_ALIASES[n.replace(/[（()）]/g, "")] ?? n).replace(/[〈〉《》]/g, "");
  return `r${createHash("sha256").update(full).digest("hex").slice(0, 10)}a${article}${suffix > 0 ? `b${suffix}` : ""}`;
};

const CN = "零〇一二两三四五六七八九十百千";
const NAMES = Object.keys(LAW_ALIASES).sort((a, b) => b.length - a.length);
const LOOSE = new RegExp(`(?:《|中华人民共和国)*(${NAMES.join("|")})》?\\s*第?\\s*(\\d{1,4}|[${CN}]{1,9})\\s*(?:条\\s*(之[一二三四五六七八九十]+)|条?(?![\\d年月日元%]))`, "g");

export interface Ask {
  /** 点名的条文 */
  refs: ArticleRef[];
  /** 去掉“怎么、能不能”之后的词 */
  words: string[];
  grams: string[];
  /** 问句用到的说法各有哪些同义的说法（含问句自己用的那种） */
  same: (readonly string[])[];
  /** 同义说法带来的词：只用来多找几条，排在后面 */
  also: string[];
}

/** 问句里的虚词：留着只会让每条都命中。长的在前。 */
const STOP = ["是不是", "能不能", "可不可以", "要不要", "有没有", "会不会", "算不算", "怎么办", "怎么样", "什么时候", "多长时间", "多少天", "为什么", "怎么", "怎样", "如何", "什么", "哪些", "哪个", "哪里", "哪儿", "多久", "多少", "可以", "应该", "需要", "一下", "这个", "那个", "我们", "他们", "你们", "如果", "但是", "因为", "所以", "的话", "还是", "之内", "吗", "呢", "吧", "啊", "的", "了", "我", "你", "他", "把", "被", "让", "请问"];
export const STOP_RE = new RegExp(STOP.join("|"), "g");

export function askOf(q: string): Ask {
  let s = q.normalize("NFKC").trim().slice(0, 200);
  const refs: Ask["refs"] = [];
  const add = (c: ArticleRef): void => {
    if (c.article > 0 && !refs.some((r) => refGram(r) === refGram(c))) refs.push(c);
  };
  // “民法典585条”“民诉法 171”“劳动合同法 82条”：先补成规范写法再交给引用识别
  s = s.replace(LOOSE, (_m, law: string, no: string, sub?: string) => `《${law}》第${no}条${sub ?? ""} `);
  for (const c of extractCitations(s)) add({ law: c.law, article: c.article, ...(c.suffix ? { suffix: suffixNo(c.suffix) } : {}) });
  const rest = s.replace(/《[^》]*》第[^条]{1,9}条(?:之[一二三四五六七八九十]+)?/g, " ");
  const words = rest
    .replace(STOP_RE, " ")
    .split(/[\s,，。;；:：、?？!！"“”'‘’()（）《》]+/)
    .filter((w) => w.length > 0);
  const base = [...new Set(words.flatMap((w) => grams(w)))];
  // 去掉虚词后一个字也不剩（“怎么办”）：按原话找
  const own = base.length > 0 || refs.length > 0 ? base : [...new Set(grams(rest))];
  const has = new Set(own);
  const also = new Set<string>();
  const flat = plain(rest).replace(/\s+/g, "");
  const same = SAME.filter((group) => group.some((w) => flat.includes(w)));
  for (const group of same) {
    for (const w of group) if (!flat.includes(w)) for (const g of grams(w)) if (!has.has(g)) also.add(g);
  }
  return { refs, words, grams: own, same, also: [...also] };
}

/**
 * 律师和当事人对同一件事的不同说法。只放意思确实相同、查一个就想看另一个的；
 * “定金”和“订金”、“抵押”和“质押”意思不同，不放在一起。
 */
export const SAME: readonly (readonly string[])[] = [
  ["违约金", "滞纳金", "罚金条款"],
  ["过高", "太高", "过分高于"],
  ["调减", "调低", "减少", "酌减", "降低"],
  ["定金", "诚意金", "意向金"],
  ["民间借贷", "借款", "借钱", "欠款", "高利贷"],
  ["利率", "利息"],
  ["预先扣除利息", "预先在本金中扣除", "砍头息"],
  ["保证人", "担保人"],
  ["保证期间", "保证期限", "担保期限"],
  ["法定代表人", "法人代表", "法代"],
  ["越权", "超越权限", "无权代表"],
  ["公章", "假章", "印章", "盖章"],
  ["控股股东", "大股东", "实际控制人"],
  ["出资期限", "认缴期限", "实缴"],
  ["加速到期", "提前缴纳出资"],
  ["优先认缴", "优先认购", "优先认股"],
  ["抽逃出资", "抽逃注册资本", "抽走出资"],
  ["验资", "注册资本"],
  ["人格混同", "刺破公司面纱", "揭开公司面纱", "法人人格否认", "财产混同"],
  ["公司僵局", "司法解散", "申请解散"],
  ["知情权", "查账", "会计账簿", "会计帐簿", "查阅账簿"],
  ["或有负债", "对外担保", "隐性负债"],
  ["尽职调查", "尽调"],
  ["尾款", "分期付款", "付款条件"],
  ["解除劳动合同", "辞退", "开除", "解雇", "裁员", "炒鱿鱼"],
  ["赔偿金", "2n", "双倍赔偿", "违法解除"],
  ["经济补偿", "n+1", "遣散费", "补偿金"],
  ["二倍工资", "双倍工资"],
  ["书面劳动合同", "没签合同", "没签劳动合同", "未签劳动合同"],
  ["竞业限制", "竞业禁止", "同行"],
  ["录用条件", "试用期"],
  ["年休假", "年假", "带薪假"],
  ["医疗期", "病假", "生病", "患病"],
  ["孕期", "怀孕", "哺乳期", "产期"],
  ["工伤", "因工受伤"],
  ["劳务派遣", "外包", "劳务外包"],
  ["考勤", "打卡", "门禁"],
  ["诉讼时效", "时效"],
  ["买卖不破租赁", "发生所有权变动", "不影响租赁合同的效力"],
  ["首违不罚", "初次违法", "不予处罚", "不予行政处罚"],
  ["从轻", "减轻处罚", "从轻处罚"],
  ["行政处罚告知书", "处罚告知", "拟处罚"],
  ["催收", "催款", "催讨"],
  ["协议管辖", "约定管辖", "管辖条款"],
  ["财产保全", "诉讼保全", "查封", "冻结", "扣押"],
  ["担保数额", "保全担保", "担保金额"],
  ["微信聊天记录", "聊天截图", "聊天记录", "电子数据", "电子证据"],
  ["上诉", "二审"],
  ["申请再审", "再审", "申诉"],
  ["执行异议", "案外人异议", "案外人"],
  ["迟延履行", "逾期履行判决", "不履行判决"],
  ["受理费", "诉讼费", "案件受理费", "退费"],
  ["公告送达", "下落不明", "失踪", "失联"],
  ["承租人", "租客", "房客", "租户"],
  ["出租人", "房东"],
  ["租赁合同", "租约", "租房合同"],
  ["转租", "二房东", "分租"],
  ["优先购买", "先买权"],
  ["出卖", "卖房", "出售", "转让"],
  ["建设工程价款", "工程款"],
  ["实际施工人", "包工头"],
  ["发包人", "业主"],
  ["背靠背", "业主付款", "附条件付款", "上级拨款", "上级公司拨款", "集团拨款", "专项款", "拨款后支付"],
  ["质量异议", "质量问题", "质量不符"],
  ["检验期限", "验收期", "检验期"],
  ["取回", "收回"],
  ["不可抗力", "疫情"],
  ["情势变更", "情事变更"],
  ["解除通知", "解约函", "解除函", "解约"],
  ["格式条款", "霸王条款", "格式合同"],
  ["撤销权", "低价转让财产", "转移财产", "逃债"],
  ["单独同意", "专门同意"],
  ["数据出境", "向境外提供", "跨境传输", "跨境提供"],
  ["人脸识别", "刷脸"],
  ["退一赔三", "假一赔三", "三倍赔偿", "惩罚性赔偿"],
  ["交通事故", "车祸"],
  ["行政诉讼", "民告官", "起诉行政机关"],
  ["行政处罚", "罚款"],
  ["在先使用", "先用权"],
  ["商标", "品牌"],
  ["计算机软件", "源代码", "代码", "软件著作权"],
  ["以物抵债", "以房抵债", "抵债"],
  ["开庭", "庭审", "出庭"],
  ["质证", "三性"],
  ["先诉抗辩权", "一般保证"],
];
