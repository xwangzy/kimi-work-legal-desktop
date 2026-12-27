/**
 * 我方建议的数“律师还没定”，修订稿就把对方那条最苛刻的原文留着（V57 第八组投资协议案，D-940）。
 *
 * 意见书写着首选年化 6% 单利、补偿抵扣回购价、删掉固定 1,000 万元违约金，却又写“上述数字尚未确定，本次修订未写入”：
 * 修订稿发出去，12% 复利、不抵扣、1,000 万元一个字没动，对方会当成我方已经接受。修订稿是我方报给对方的价，首选就是报价，本来就不用等谈定。
 * 只看律师读的那几份里自己说“没写进去、保留原文”的句子；为什么没写、该不该写由回看判断。纯函数。
 */
import type { CrossIssue } from "./cross-deliverable-check.ts";

const REDLINE = /修订稿|修改对照表|修订后全文/;
const OPEN = /未(?:最终)?(?:定|确定|拍板|谈定|确认)|没(?:有)?定|(?:尚)?待(?:客户|律师|公司|委托人|当事人|贵|您|你)?[^，。；\n]{0,4}(?:决定|确认|定)|客户决定/;
const KEPT = /(?:修订稿?|本次|这一稿|本稿)[^，。；\n]{0,12}(?:未写入|没有?写入|不写入|未改|(?:暂|仍|暂时)?(?:保留|沿用))|(?:暂|仍|暂时)(?:保留|沿用)(?!意见|权利|追)|(?:保留|沿用)原(?:条|文|约定|来)|原(?:条款|文)暂/;
/** 说的是改了什么、保住了什么，不是没写进去。 */
const FINE = /(?:通知|送达|联系|收件|注册)地址|联系人|账户信息|签署页|保留(?:追究|权利|意见|证据|记录|原件|回执|凭证|签收|一份|缓冲)|可以让|不影响我方/;

export function keptOriginal(docs: readonly { filename: string; text: string }[], reply: string): CrossIssue[] {
  const redline = docs.find((d) => /修订后全文|修订稿/.test(d.filename)) ?? docs.find((d) => REDLINE.test(d.filename));
  if (!redline) return [];
  const read = [{ text: reply }, ...docs.filter((d) => !REDLINE.test(d.filename) && !/复核意见|计算/.test(d.filename))];
  const hits: string[] = [];
  for (const d of read)
    for (const s of d.text.split(/(?<=[。；\n])/).map((x) => x.replace(/\*\*/g, "").trim()))
      {
        // 一句里既说违约金上限、又说通知地址没写入：只去掉说地址的那半句
        const rest = s.split(/(?<=[，；])/).filter((x) => !FINE.test(x)).join("");
        if (KEPT.test(rest) && OPEN.test(rest) && !hits.includes(s)) hits.push(s);
      }
  if (hits.length === 0) return [];
  return [
    {
      key: "redline-kept",
      filename: redline.filename,
      where: "全文",
      text: "",
      problem: `我方建议的写法还没有写进修订稿，留着的是对方原来的条文（${hits.slice(0, 3).map((x) => `“${x.replace(/[。；]$/, "").slice(0, 70)}”`).join("、")}）：发出去等于默认接受`,
      fix: "意见里已经有首选写法的，直接写进修订稿：修订稿是我方报给对方的价，对方可以还价，不必等谈定；批注只写中性理由。答复里写明哪几个数是按首选写的、请客户确认、最低可以让到哪里；意见书、问题清单里“未写入”“保留原文”的说法一并改掉。律师明说先不动的、确实写不出替换文字的，才留着原文，并写明为什么。",
      must: true,
      judge: true,
    },
  ];
}
