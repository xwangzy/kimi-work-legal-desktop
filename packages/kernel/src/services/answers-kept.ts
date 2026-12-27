/**
 * 改稿之后，律师问的几件事还答着没有（V57 第十一轮三单真实追问）。
 *
 * 三单追问，复核前的答复都是一问一答（“1. 法院最快几天给说法？受理后 72 小时内……”）。照复核意见改完重写答复，
 * 债权申报、离婚两单的逐条回答整段没了，换成“诉讼请求和金额不变”和一串意见要求补的风险，律师问的五件事要自己去文件里找。
 * 没有一项核对看得到：文件都对，丢的是答复。只比有编号、有小标题的逐条回答；换了次序、换了说法、数更新过的不算丢。纯函数。
 */
import type { CrossIssue } from "./cross-deliverable-check.ts";
import { heldIn } from "./rewrite-check.ts";

export interface Answer {
  head: string;
  body: string;
}
const ITEM = /^\s*(?:#{1,5}\s*)?(?:\*\*)?\s*(?:第?\s*[（(]?(\d{1,2}|[一二三四五六七八九十]{1,2})[)）]?\s*[.．、，,：:)）]|问\s*[:：])\s*(.+)$/;
const plain = (t: string): string => t.replace(/\*\*|__|`/g, "").trim();
/** 逐条回答：编号加小标题（加粗的，或者单独成一行的短句）。处理情况、待办清单不算。 */
export function answersIn(reply: string): Answer[] {
  const out: Answer[] = [];
  let now: Answer | null = null;
  for (const line of reply.replace(/\r/g, "").split("\n")) {
    if (/独立复核处理情况|系统核对[*]*[：:]|^\s*(?:通用辅助|本所方法)/.test(line)) break;
    // 列表里缩进的小点归到它那一条下面
    const m = /^\s{2,}/.test(line) ? null : ITEM.exec(line);
    if (m) {
      const bold = /^(?:\*\*)?(.{2,80}?)\*\*[：:。]?\s*(.*)$/.exec(m[2]!);
      const own = bold ? { head: plain(bold[1]!), body: plain(bold[2]!) } : [...plain(m[2]!)].length <= 60 ? { head: plain(m[2]!), body: "" } : null;
      now = own;
      if (own) out.push(own);
      continue;
    }
    if (/^\s*#{1,5}\s|^\s*\*\*[^*]{2,40}\*\*\s*$/.test(line)) {
      now = null;
      continue;
    }
    if (now) now.body += `\n${plain(line)}`;
  }
  return out.map((a) => ({ head: a.head, body: a.body.trim() })).filter((a) => [...a.body].length >= 20);
}

/**
 * 上一版逐条答过、这一版里大半找不到了的。只有一条的不算逐条回答；丢的不到一半，是压短时的取舍，不管。
 * 阈值按真实任务定：丢了的两单，每条与新答复重合 0.18～0.38；照样答着、只是压短了的一单 0.48～0.67。
 */
export function answersLost(before: string, now: string, keep = 0.4): Answer[] {
  const was = answersIn(before);
  const lost = was.filter((a) => heldIn(`${a.head}\n${a.body}`, now) < keep);
  return was.length >= 2 && lost.length * 2 >= was.length ? lost : [];
}

export function answersLostIssue(lost: readonly Answer[]): CrossIssue | null {
  if (lost.length === 0) return null;
  return {
    key: "answers-lost|1",
    filename: "最终答复",
    where: "最终答复",
    text: lost[0]!.head.slice(0, 80),
    problem: `律师这次问的 ${lost.length} 件事，改稿前的答复里逐条答过，改完重写时没有了：${lost.map((a) => `“${a.head.slice(0, 40)}”`).join("、")}`,
    fix: `把这几条加回最终答复，放在最前面，一问一答；结论、数字已经改过的按最新版文件写。原来的回答：\n${lost.map((a) => `- ${a.head}：${a.body.replace(/\s+/g, " ").slice(0, 700)}`).join("\n")}`,
    must: true,
  };
}
