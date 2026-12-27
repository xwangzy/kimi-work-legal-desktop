/**
 * 客户问“最坏会怎么样”，给他的说明里“最坏”那句有没有一个数（V57 第十五轮律师评审）。
 *
 * 错汇款案：总经理说“最坏会怎么样，你直接告诉我”，首稿写着“最坏是 86 万元收不回，还需另付……”，改稿压到一页时删了，
 * 剩下“可能收不回，违约金仍在”，助手说别处已经表达过。改稿之后再数一遍，由程序数，不问模型。
 * 只看写给客户本人的说明；最坏说的不是钱的（孩子归谁、判几年、吊销执照、拖到哪年）、写明没有上限或算不出来的，不提——
 * 这几样也叫写数，是催着助手编一个数（架构第二十三轮）。纯函数。
 */
import { type AmountDoc, textsOf } from "./amount-check.ts";
import type { CrossIssue } from "./cross-deliverable-check.ts";
import { isForClient } from "./outbound.ts";

const MONEY = /\d[\d,，.]*\s*(?:万|亿|千)?\s*元|\d[\d.]*\s*(?:万|亿)|[一二两三四五六七八九十百千万亿零〇]{2,}\s*元/;
const WORST = /最坏|最差(?:的?(?:情况|情形|结果|打算)|也|会|就)|最不利的(?:情况|结果)/;
/**
 * 最坏说的是钱：收不回、要赔要付。“拿不到、要不回、退回、承担、付”后面或前面写着钱的才算——“拿不到孩子的抚养权”“承担主要责任”“退回补充侦查”“交付房屋”不是（架构第二十四轮）。
 */
const CASH = "(?:钱|款|元|费|价金|本金|利息|工资|薪|账|货值|补偿)";
const COSTS = new RegExp(`[收追讨]不[回到]|赔|违约金|损失|罚款|搭进去|倒贴|水漂|血本|支付|(?:[要拿]不[回到]|退[还回]?|(?<!交)付(?!清)|承担|亏)[^，。；]{0,10}${CASH}|${CASH}[^。；]{0,12}(?:[要拿]不[回到]|退不|(?<!交)付(?!清)|承担|亏)`);
/** 最坏说的是坐几年、孩子归谁：旁边提到赔钱也不催他写数。 */
const NOT_CASH = /实刑|缓刑|判刑|刑期|坐牢|羁押|逮捕|抚养权|吊销/;
/** 没写数，但说到了头：一分也收不回、全部收不回、收回三成（说胜算的“三成”不是）。 */
const ALL_OF_IT = /一分(?:钱)?[^，。；]{0,4}(?:也|都)?(?:[收要拿追]不|没有)|全部[^，。；]{0,6}[收要拿追]不|血本无归|百分之|\d\s*[%％]|(?:[收要拿追讨]|赔|执行|剩)[^，。；]{0,8}[一二三四五六七八九]成|[一二三四五六七八九]成[^，。；]{0,6}(?:[收追讨]|要回|拿回|赔|执行)/;
const NO_CAP = /没有(?:有限)?(?:的)?(?:最大值|上限)|无上限|上不封顶|(?:无法|不能|没法|暂时?不能|难以)(?:量化|估算|确定|计算|算)|算不出|没有数/;
/** 只是标题、只是把客户的问题抄一遍，答案在后面。 */
const ASKS = /[？?]["”’]?$|(?:怎么样|怎样|如何|多少|会怎|什么)["”’]?$|情况(?:和限制)?$/;
/** 客户、律师问过最坏：委托里点了名，或者材料里客户自己问的。 */
const ASKED = /最(?:坏|差)[^。；\n]{0,16}(?:怎么样|怎样|如何|多少|什么|告诉|会怎)|最坏(?:的)?(?:情况|结果|打算)/;

/** 接着叫人去办的事，不是在答最坏（“今天先核实 61 万元尚未发放”）。 */
const TODO = /^(?:今天|明天|现在|目前|先|请|同时|马上|立即|建议)/;
/** “最坏”那句连同它后面一句；是标题或问句的，看后面三句。 */
function answers(texts: readonly string[]): string[] {
  const parts = texts.flatMap((t) => t.split(/(?<=[。！？?!])|\n/).map((s) => s.trim()).filter(Boolean));
  return parts.flatMap((s, i) => {
    if (!WORST.test(s)) return [];
    const bare = s.replace(/[。；;：:]$/, "");
    const more = ASKS.test(bare) || bare.length <= 14;
    return [[...(ASKS.test(bare) ? [] : [s]), ...parts.slice(i + 1, i + (more ? 4 : 2)).filter((x) => !TODO.test(x))].join("")];
  });
}

export function worstIssues(docs: readonly AmountDoc[], asked: readonly string[]): CrossIssue[] {
  const must = asked.some((t) => ASKED.test(t));
  return docs.flatMap((d): CrossIssue[] => {
    if (d.kind !== "docx" || !(isForClient(d.filename) || /一页纸|一页说明/.test(d.filename)) || /审查意见|意见书/.test(d.filename)) return [];
    const texts = textsOf(d).map((p) => p.text);
    const said = answers(texts);
    if (said.length === 0 || said.some((s) => MONEY.test(s) || NO_CAP.test(s) || ALL_OF_IT.test(s)) || ![...said, ...texts.filter((t) => WORST.test(t))].some((s) => COSTS.test(s) && !NOT_CASH.test(s)) || !texts.some((t) => MONEY.test(t))) return [];
    const spot = textsOf(d).find((p) => WORST.test(p.text))!;
    return [{
      key: `worst-total|${d.filename}`,
      filename: d.filename,
      where: spot.where,
      text: spot.text.slice(0, 160),
      problem: `${must ? "客户问了最坏会怎么样，" : ""}这份说明写到“最坏”的地方没有给一个数`,
      fix: "“最坏”那句直接写数：收不回多少、另外还要付多少、加起来一共多少；诉讼费、保全费单列一句。几种情形各有各的数的，写最大的那个并说明是哪一种。放不下就删别处重复的话，这一句不能省",
      must,
    }];
  });
}
