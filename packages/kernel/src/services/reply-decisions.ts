/**
 * 最终答复里请律师定的事，只列了题目（V57 第七轮律师评审，D-903；第一、二轮也说过）。
 *
 * “需公司决定的 8 项：2. 上线迟延违约金及解除门槛。3. 续期方式及续期价格。……”——意见书里首选、可退让、底线都写好了，答复里一个数都没有，律师没法拍板。
 * 只看标题写着“要你定 / 需决定”的那一节，一半以上的条目只有题目才算。纯函数。
 */
import type { CrossIssue } from "./cross-deliverable-check.ts";

/** 写明由谁定的才算：“请律师定”“需公司决定”“要你拍板”，或就写“待定事项”。“须由股东会决定的事项”“请选择以下原件带到庭上”不是问律师。 */
const NOT_HEAD = /步骤|寄出|送出|按下面|事实/;
const HEAD = /(?:需|要|请|待)(?:你|您|律师|客户|公司|委托人|当事人|贵|领导)[^，。；\n]{0,8}(?:决定|确定|定夺|拍板|定的|来定|定$|选择)|^[一二三四五六七八九十\d、.．（）()]*(?:待|需|要)?(?:决定|待定|定)(?:的)?(?:事项|事)(?:[（(].*)?$/;
const NOT_ASKED = /股东会|董事会|股东大会|法院|仲裁|已(?:经)?(?:全部|处理|定|决定)/;
const ITEM = /^\s*(?:\d{1,2}[.、）)]|[-•]|\*(?!\*)|[（(]?[一二三四五六七八九十]{1,3}[）)、])\s*/;
/** 有数、有倾向、有后果的，都算给了建议。 */
const ADVISED = /建议|推荐|倾向|首选|可以?(?:退)?让|让到|底线|最低|最高|至少|不少于|不超过|否则|会(?:导致|让|使)|不宜|\d[\d,.]*\s*(?:元|%|％|日|天|个月|倍|年)|——|→|：.{12,}/;

export function bareDecisions(reply: string): { head: string; items: string[] } | null {
  const lines = reply.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const head = lines[i]!.replace(/[#*：:\s]/g, "");
    if (head.length > 30 || ITEM.test(lines[i]!) || !HEAD.test(head) || NOT_ASKED.test(head) || NOT_HEAD.test(head)) continue;
    const items: string[] = [];
    for (let j = i + 1; j < lines.length; j++) {
      if (lines[j]!.trim() === "") continue;
      if (!ITEM.test(lines[j]!)) break;
      items.push(lines[j]!.replace(ITEM, "").replace(/\*\*/g, "").trim());
    }
    // 问句本身就是要律师答的，不算“只写了题目”
    const bare = items.filter((x) => x.length <= 60 && !ADVISED.test(x) && !/[？?]$/.test(x));
    if (bare.length >= 2 && bare.length * 2 > items.length) return { head, items: bare };
  }
  return null;
}

/**
 * 和上一版比的话：律师第一次看到这份答复（V57 第八轮律师评审）。只认说“这份稿子怎么改的”那几种：
 * “税务局最新口径”“受偿顺序不变”“注册资本已补齐”“本轮新增注册资本”讲的是案子，不算（架构第七轮 D1）。拿不准的由回看判断，不由程序说了算。
 */
const VERSUS = /(?:和|与|跟|较|比)上一(?:版|稿)(?![^。\n]{0,40}(?:对方|贵方|甲方|乙方|合同|协议))|(?:^|[，。；：\n])\s*这一(?:版|稿)(?:将|已|把)?(?:补|改|删|加|新增)|(?<!法院|法庭|税务|税局|税务局|监管|部门|官方|裁判|仲裁委)最新(?:的)?(?:资金|金额|计算|测算)口径|(?:行动|办理|先后|处理)顺序不变|(?:^|[，。；：\n])\s*本轮(?:将|已|把)?(?:修改|改|补写|补充|删|更正|新增)(?![^，。；\n]{0,16}(?:注册资本|投资|融资|资本|股东|出资)|协议)/;
/** “设应补税款为 T：须补税 T、另处 0.5T 至 5T 罚款”：说是写了最坏多少钱，没有一个数。 */
const LETTER = /(?:^|[，。；：、（(“\s])(?:假)?设(?![备计立定置施])[^。；\n]{0,16}为\s*([A-Z])(?![A-Za-z0-9\s]*(?:级|类|型|版|银行|\d|[A-Za-z]))/m;
const sentence = (t: string, at: number): string => {
  const from = Math.max(t.lastIndexOf("。", at - 1), t.lastIndexOf("\n", at - 1)) + 1;
  const to = t.slice(at).search(/[。\n]/);
  return t.slice(from, to < 0 ? undefined : at + to).replace(/\*\*/g, "").trim().slice(0, 160);
};
function wording(reply: string): CrossIssue[] {
  // “独立复核”那一行和逐条处理的说明本来就是讲改稿的
  const body = reply.split(/\n(?=\s*(?:#+\s*)?(?:\*\*)?独立复核)/)[0]!;
  const v = VERSUS.exec(body);
  const l = LETTER.exec(body);
  const base = { filename: "最终答复", where: "最终答复", must: true, judge: true };
  return [
    ...(v ? [{ ...base, key: "reply-versus", text: sentence(body, v.index + 1), problem: `答复里有和上一版比的话（“${v[0].replace(/^[，。；：\s]+/, "")}”），律师没有看过上一版，看不懂`, fix: "直接写现在的结论、数字和步骤：现金还剩多少、分几步、每步哪天做；做了哪些修改留给《修改对照表》和《独立复核意见》。" }] : []),
    ...(l ? [{ ...base, key: "reply-letter", text: sentence(body, l.index + 1), problem: `说要付多少钱，写成了字母 ${l[1]}，没有数`, fix: "按材料里的数算出来写：每一项多少元、合计多少元、每多拖一天加多少；税率、比例拿不准的，写明按哪个比例粗算、请谁核。确实算不出的写明缺哪个数。" }] : []),
  ];
}

export function decisionIssues(reply: string): CrossIssue[] {
  const b = bareDecisions(reply);
  if (!b) return wording(reply);
  return [
    ...wording(reply),
    {
      key: "decision-bare",
      filename: "最终答复",
      where: "最终答复",
      text: b.items[0]!.slice(0, 120),
      problem: `请律师定的事有 ${b.items.length} 项只写了题目（如“${b.items[0]!.slice(0, 40)}”），没有写建议，律师没法拍板。`,
      fix: "每一项写成一句：建议怎么定；最低可以让到哪里；让了会怎样。首选、可退让、底线在意见书里已经写好的，摘一句过来，数字照抄；五项以上的，先写最要紧的三项，其余写“见意见书第×部分”。",
      must: true,
      judge: true,
    },
  ];
}
