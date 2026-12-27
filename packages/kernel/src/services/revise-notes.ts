/**
 * 修订稿写进合同之后，拼起来读一遍能发现的几种毛病（V57 第七轮律师评审，D-900）。
 *
 * 采购合同的真实任务：新条款三处引用附件，一个附件都没有起草；对方给我方做的过渡协助写成“不超过三十日”，替对方封了顶；
 * 新加的一段“乙方应按当月服务费的 5%支付违约金”没有写在什么情形下付，读起来每个月都要付。
 * 三种都看得出来，写入的当时就说，不等复核。只提醒，不拦。纯函数。
 */
const ANNEX = /附件(?:[一二三四五六七八九十]{1,3}|\d{1,2})/g;
/** 新文字里提到、原件里没有正文的附件。whole 是原件全文；drafted 是本任务已经出的文件名与标题。 */
export function missingAnnexes(proposed: readonly string[], paras: readonly string[], drafted: readonly string[]): string[] {
  const named = new Set(proposed.flatMap((t) => t.match(ANNEX) ?? []));
  return [...named].filter((a) => {
    // “附件1”与“附件一”是同一份；标题前面可以有“合同”“本合同”
    const no = numberOf(a);
    const has = (t: string, head: RegExp): boolean => [...t.matchAll(head)].some((m) => numberOf(m[0]) === no);
    return !paras.some((p) => p.trim().length <= 60 && has(p, HEADED)) && !drafted.some((n) => has(n, ANNEX));
  });
}
const HEADED = /^\s*《?(?:本?合同)?附件(?:[一二三四五六七八九十]{1,3}|\d{1,2})/g;
const numberOf = (a: string): number => {
  const t = /附件(.+)$/.exec(a)?.[1] ?? "";
  if (/^\d+$/.test(t)) return Number(t);
  const d = (c: string | undefined): number => "一二三四五六七八九".indexOf(c ?? "") + 1;
  const i = t.indexOf("十");
  return i < 0 ? d(t[0]) : (i === 0 ? 10 : d(t[0]) * 10) + d(t[i + 1]);
};

/** 对方做、对我方有好处的期间，写成了上限。返回那几句。 */
const CAP = /[^。；\n]{0,40}(?:提供|给予|保留|承担|继续|完成)[^。；\n]{0,12}(?:不超过|不多于|至多|最长)[^。；，\n]{0,8}(?:日|天|个月|年)[^。；\n]{0,6}(?:过渡|协助|支持|质保|保修|免费|培训|维护|宽限)[^。；\n]*/g;
const CAP_AFTER = /[^。；\n]{0,40}(?:过渡|协助|技术支持|质保|保修|免费维护|培训|宽限)(?:期|期间|期限|服务)?[^。；，\n]{0,6}(?:不超过|不多于|至多|最长)[^。；\n]{0,10}(?:日|天|个月|年)[^。；\n]*/g;
export const cappedHelp = (t: string): string[] => [...new Set([...(t.match(CAP) ?? []), ...(t.match(CAP_AFTER) ?? [])].map((x) => x.trim()))];

/** 单独成段、写着谁要付违约金，却没写在什么情形下付。 */
const PENALTY = /^[^。；]{0,30}(?:应当?|须|需)[^。；]{0,40}(?:支付|承担)[^。；]{0,30}违约金/;
const WHEN = /时|发生|出现|依据|根据|按照本?第|未|逾期|迟延|延迟|拖延|违反|违约(?!金)|低于|超过|不足|不能|不履行|拒绝|情形|的，|的,|如|若|每(?:逾|迟|延)|擅自/;
export function barePenalty(t: string): string[] {
  return t
    .split(/\n+/)
    .map((p) => p.trim().replace(/^(?:第[^条款]{1,6}[条款]|\d+(?:\.\d+)*|[（(][^）)]{1,3}[）)])[\s、.　]*/, ""))
    .flatMap((p) => {
      const first = p.split(/[。；]/)[0] ?? "";
      return PENALTY.test(first) && !WHEN.test(first) ? [first.slice(0, 80)] : [];
    });
}
