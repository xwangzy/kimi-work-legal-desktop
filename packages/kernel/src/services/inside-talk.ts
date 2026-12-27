/**
 * 要给对方看的文件里写着“据客户沟通记录”（V57 产品负责人评审）：审合同时另写的《附件一-工程量清单》随修订稿发给对方，
 * 里面写着“设备采购预算约 700,000 元（据客户沟通记录）……拟以预付款支付”，等于把我方的预算和资金缺口告诉对方。
 * 原来只有修订稿的批注有这道检查；附件的文件名带“清单”，几道对外核对都当成内部文件跳过了。
 * 这里只认“出处是客户私下说的话”和“我方内部的预算、底线”两种写法，写的时候就提醒，复核收尾再查一遍；合同约定谁按客户反馈做什么、保存什么记录的不算（第二十六轮：10 句正常的条文全报了）；预算、资金本身该不该露由模型核对去判断（insider-facts-check）。
 */
import { textsOf, type AmountDoc } from "./amount-check.ts";
import type { CrossIssue } from "./cross-deliverable-check.ts";
import { isForClient, isOutboundName, isToCounterparty } from "./outbound.ts";

const CLIENT = "(?:我方)?(?:客户|委托人|当事人)";
const TALK = "(?:沟通|访谈|会谈|会见|电话|微信|口头|会议|交谈|咨询)";
/** 出处写到这里就完了：后面是标点、括号或者句末。“根据客户反馈在二十四小时内处理”是合同里的义务，不是出处 */
const STOP = "(?=\\s*(?:[，,。；;：:、）)》”\\]】]|$))";
/** 据客户沟通记录；委托人口头说明；《客户沟通记录》；经与客户沟通；客户说最多能付……；甲方内部预算。 */
const SOURCES: readonly RegExp[] = [
  new RegExp(`(?:据|根据|依据|按照?|参照|参见|详见|来源[:：为是]?)\\s*《?${CLIENT}[^，。；;（）()\\n]{0,8}?(?:${TALK}|反馈|告知|陈述|说明|介绍|提示|透露)(?:记录|纪要|笔录|情况|意见|内容)?》?${STOP}`),
  new RegExp(`《?${CLIENT}${TALK}(?:记录|纪要|笔录)》?${STOP}`),
  new RegExp(`《${CLIENT}${TALK}(?:记录|纪要|笔录|情况)》`),
  new RegExp(`${CLIENT}(?:内部|私下|单独)(?:说明|口径|意见|告知)${STOP}`),
  new RegExp(`${CLIENT}[^，。；;（）()\\n]{0,4}口头(?:说明|告知|表示|提出|确认)`),
  new RegExp(`(?:经|已|曾|我们|本所|律师)[^，。；;\\n]{0,2}与${CLIENT}(?:沟通|商量|核实|电话确认|私下确认)${STOP}`),
  new RegExp(`${CLIENT}(?:在?(?:微信|电话|邮件|会上|私下)[里中上]?)?(?:说(?![明服法])|提到(?!的)|透露|告诉我)`),
  // 客户张总表示可以让到五折
  new RegExp(`${CLIENT}[^，。；;（）()\\n]{0,8}?(?:表示|说|称|讲)[^，。；;\\n]{0,6}(?:可以|能|愿意|同意|最多|最低)[^，。；;\\n]{0,6}(?:让|退|降|接受|付到|打[一二三四五六七八九\\d]?折)`),
  /(?:客户|委托人|我方)(?:的|自己的)?(?:谈判|价格|付款|内部)?(?:底线|底价|心理价位|心理预期)|(?:客户|委托人|我方)的?内部(?:预算|测算|估价|评估价)|据(?:甲方|乙方|我方|我司|业务部门?|财务部?)(?:内部)?沟通(?:记录)?/,
  // “甲方的底价由评标委员会保管”“甲方的内部预算批准后生效”是条文；写出了数的才是漏了底
  /[甲乙]方(?:的|自己的)?(?:谈判|价格|付款|内部)?(?:底线|底价|心理价位|心理预期|(?<=内部)(?:预算|测算|估价|评估价))[^，。；;\n]{0,8}?(?:\d|[一二三四五六七八九十百]+[万千成折])/,
];
/** 合同里约定谁去做的事（应当保存客户沟通记录、应按照客户说明，……）：同一小句前面写着“应、须、不得”，或者前面就是保存、提交 */
const DUTY = /应当?|须|需要?|不得|可以|有权|负责|承诺|保证|(?:保存|保管|留存|记录|整理|提交|提供|归档|查阅|调取|建立|制作|形成|回复|处理)[^，。；]{0,4}$/;
/** 当事人陈述是证据的一种，写在代理词、起诉状里是正常的 */
const EVIDENCE = /当事人(?:的)?(?:陈述|说明)/;
/** 一段里的出处；没有的返回 null。 */
export function insideSource(text: string): string | null {
  for (const re of SOURCES)
    for (const m of text.matchAll(new RegExp(re.source, "g"))) {
      const before = text.slice(0, m.index).split(/[，。；;！？\n（(]/).at(-1)!;
      if (!EVIDENCE.test(m[0]) && !DUTY.test(before)) return m[0].trim().slice(0, 40);
    }
  return null;
}

const forThem = (filename: string): boolean => isToCounterparty(filename) || isOutboundName(filename);
const FIX = "对方会看到这份文件：把客户说的话和它的出处整句去掉，这项内容合同里没有约定的，写“【待填】”由双方确认，不写我方的预算、资金安排和打算怎么付；客户说过的数写进给律师的审查意见。";

/** given：材料里原有的文字。合同本来就写着的那一段不是我们写进去的，不查 */
export function checkInsideSource(docs: readonly AmountDoc[], given = ""): CrossIssue[] {
  const had = given.replace(/\s+/g, "");
  const ours = (t: string): boolean => ((x) => !(x.length >= 8 && had.includes(x)))(t.replace(/\s+/g, ""));
  return docs.filter((d) => forThem(d.filename)).flatMap((d): CrossIssue[] => {
    const hits = textsOf(d).flatMap((p) => ((s) => (s && ours(p.text) ? [{ ...p, s }] : []))(insideSource(p.text)));
    const first = hits[0];
    if (!first) return [];
    return [{ key: `inside-talk|${d.filename}`, filename: d.filename, where: first.where, text: first.text.slice(0, 160), problem: `要给对方看的文件里写着“${first.s}”${hits.length > 1 ? `，共 ${hits.length} 处` : ""}：对方由此知道客户私下和律师说了什么。`, fix: FIX, must: true }];
  });
}

/** 给客户的意见书里留着写给律师看的话：“发出前由律师定稿”（V57 产品负责人第二轮：签发前要自己动手删）。“请勿转给对方”是对客户说的，照留。 */
const TO_LAWYER = /[（(，。；;]?\s*[^（(，。；;）)\n]{0,12}(?:待|(?<!已|已经)由|(?<!已)经|请)(?:经办|承办|主办|本所)?律师[^，。；;）)\n]{0,4}(?:定稿|审定|核定|改定|把关)[^，。；;）)\n]{0,4}/;
/** “建议贵司在签约前请律师审定补充协议”：是给客户的建议，不是留给律师的话 */
const TO_CLIENT = /贵司|贵公司|贵方|贵单位|您|你们/;
const toLawyer = (t: string): string | null => ((m) => (m && !TO_CLIENT.test(t.slice(0, m.index + m[0].length).split(/[。；;！？\n]/).at(-1)!) ? m[0] : null))(TO_LAWYER.exec(t));
const forClient = (filename: string): boolean => /致客户|致委托人/.test(filename) || isForClient(filename);
export function checkToLawyer(docs: readonly AmountDoc[]): CrossIssue[] {
  return docs.filter((d) => forClient(d.filename)).flatMap((d): CrossIssue[] => {
    const hits = textsOf(d).filter((p) => toLawyer(p.text) !== null);
    if (hits.length === 0) return [];
    return [{ key: `to-lawyer|${d.filename}`, filename: d.filename, where: hits[0]!.where, text: hits[0]!.text.slice(0, 160), problem: `给客户的文件里留着写给律师看的话：“${toLawyer(hits[0]!.text)!.replace(/^[（(，。；;\s]+/, "").slice(0, 40)}”${hits.length > 1 ? `，共 ${hits.length} 处` : ""}，照这样发出去客户会以为还是草稿。`, fix: "把这句整句删去；要提醒律师的写在最终答复里。", must: false }];
  });
}

/** 写成文书时随结果带回，当场就改。 */
export function insideTalkNote(filename: string, texts: () => readonly string[]): { inside_talk?: { places: string[]; note: string } } {
  if (!forThem(filename)) return {};
  const places = texts().filter((t) => insideSource(t)).map((t) => t.replace(/\s+/g, " ").trim().slice(0, 80)).slice(0, 8);
  return places.length > 0 ? { inside_talk: { places, note: `${FIX}现在就用 docx.edit_draft 改掉，再交稿。` } } : {};
}
