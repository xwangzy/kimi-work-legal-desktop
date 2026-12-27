/**
 * 函件的核对（V57 D-710、D-711）：发出去的每一句都会成为证据，所以出门前过一遍；收到来函、监管来文的，先看日子排了没有。
 *
 * - `letter-concede`：对外函件里有承认、让步、放弃的话。能不能写由律师定，这里只把原句拿出来；
 * - `letter-vague-admit`：回函写“大致属实”“情况属实”——等于整体认账；
 * - `letter-reserve`：回函没有保留权利的一句；
 * - `letter-you`：函是写给对方律师事务所的，正文却用“贵司”指对方当事人；
 * - `letter-right`：停止侵权函没写权利凭证；
 * - `letter-when`：来函应对、监管来函应对方案没有写出哪天之前要做；
 * - `regulator-hearing`：告知书写了可以要求听证，方案一个字没提听证；
 * - `regulator-hearing-basis`：说了听证期限，没写“告知后五日内、按工作日”的依据；
 * - `regulator-request`：陈述申辩书没写请求（不予处罚、从轻、减轻……）。
 *
 * 纯函数，只看写出来的字；带判断余地的都交复核人（judge）。
 */
import type { AmountDoc } from "./amount-check.ts";
import type { CrossIssue } from "./cross-deliverable-check.ts";
import { typedName } from "./doc-type.ts";

const INTERNAL = /内部稿|应对方案|来函应对|核对|清单|对照|备忘|底稿/;
const OUT_LETTER = /(?:律师|催告|催款|催收|告知|回复|回|复|通知|停止侵权|主张权利)函|解除通知|复函|回函/;
const REPLY = /回函|复函|回复函/;
const REGULATOR_DOC = /陈述申辩|申辩书|听证申请书/;
const PLAN = /来函应对/;

/** 承认、让步、放弃。“不承认”“不视为放弃”不算（“不构成对原付款期限、既有违约责任或委托人其他权利的变更或放弃”中间隔了二十五个字，也不算）；“我司确认贵司欠付货款”说的是对方，也不算。 */
const CONCEDE = /(?:我方|我司|本公司|委托人|当事人)[^，。；]{0,12}(?:承认|认可|确认)(?![^，。；]{0,10}(?:贵|你方|对方|该公司|相对方))[^，。；]{0,18}(?:欠付|欠款|未付|债务|迟延|逾期|延误|质量问题|瑕疵|缺陷|违约|违法|侵权)|(?:同意|愿意|愿)(?:按[^，。；]{0,12})?(?:支付|付款|付清|偿还|赔偿|减免|降低|免除|豁免|延期|展期|顺延)|(?:放弃|不再(?:主张|追究|要求))[^，。；]{0,14}(?:权利|责任|违约金|利息|赔偿|主张|尾款)?/;
const NEGATED = /(?:不|未|并未|从未|绝不|无法|并非)[^，。；]{0,6}(?:承认|认可|确认|同意|愿意|放弃)|不(?:视为|构成|代表|等于|意味)[^。；]{0,24}(?:承认|认可|放弃|同意)|不(?:视为|构成|代表|等于|意味)[^，。；]{0,80}(?:承认|认可|放弃|同意)|如(?:贵|你|对)[^，。；]{0,12}(?:同意|愿意)|(?:贵司|贵公司|贵方|贵所|对方|你方)[^，。；]{0,16}(?:承认|认可|确认|同意|愿意|放弃)/;
const VAGUE = /(?:大致|基本|大体|总体|情况)属实|所(?:述|称|列)[^，。；]{0,8}属实|对(?:来函|贵函)[^，。；]{0,10}(?:无异议|没有异议)/;
const RESERVE = /保留[^。；]{0,20}权利|不(?:视为|构成|代表)(?:[^。；]{0,24}|[^，。；]{0,80})(?:承认|认可|放弃)/;
/** 有登记、注册、授权可写的权利。商业秘密没有凭证号，写的是秘密点与保密措施，不归这一条。 */
const RIGHT_KIND = /商标|著作权|版权|专利|软件(?!(?:股份|科技|技术)?(?:有限|公司))|作品/;
const RIGHT_PROOF = /(?:登记|注册|专利|著作权|软著|作品|授权)[^。；，]{0,12}(?:号|证书|证)|第\s*\d{4,}\s*号|(?:许可|授权)(?:合同|协议|书)/;
const DATE = /\d{4}\s*年\s*\d{1,2}\s*月\s*\d{1,2}\s*日|\d{4}-\d{1,2}-\d{1,2}|(?<!\d)\d{1,2}\s*月\s*\d{1,2}\s*日/;
const REQUEST = /(?:请求|申请|恳请|请)[^。；]{0,30}(?:不予(?:行政)?处罚|免予|从轻|减轻|撤销|撤回|重新调查|组织听证|举行听证)/;

export function checkLetters(docs: readonly AmountDoc[], materials: readonly { filename: string; content: string }[]): CrossIssue[] {
  const out: CrossIssue[] = [];
  const push = (rule: string, id: string, d: AmountDoc, where: string, text: string, problem: string, fix: string, judge = true): void => void out.push({ key: `${rule}|${id}`, filename: d.filename, where, text: text.slice(0, 160), problem, fix, must: true, ...(judge ? { judge: true } : {}) });
  const parts = (d: AmountDoc): { where: string; text: string }[] => [...(d.paragraphs ?? []), ...(d.rows ?? []).map((r) => ({ where: r.where, text: r.cells.map((c) => String(c ?? "")).join("｜") }))];

  for (const d of docs.filter((x) => x.kind === "docx")) {
    const name = typedName(d);
    const ps = parts(d);
    const all = ps.map((p) => p.text).join("\n");
    if (!all.trim()) continue;

    if (!INTERNAL.test(name) && (OUT_LETTER.test(name) || REGULATOR_DOC.test(name))) {
      const hits = ps.flatMap((p) => p.text.split(/(?<=[。；！])/).filter((s) => CONCEDE.test(s) && !NEGATED.test(s)).map((s) => ({ where: p.where, s: s.trim() })));
      if (hits.length > 0) push("letter-concede", `${hits.length}|${CONCEDE.exec(hits[0]!.s)![0].slice(0, 12)}`, d, hits[0]!.where, hits[0]!.s, `函里有 ${hits.length} 句承认、让步或放弃的话：${hits.slice(0, 3).map((h) => `“${h.s.slice(0, 40)}”`).join("、")}。发出去就是证据，诉讼前写的让步没有保护。`, "律师明确要求这样写的保留；没有的，改成只写事实和要求，让步另走和解稿。");
      // 收信的是律所，“贵司”就成了那家律所（V57 商业秘密来函真实任务）
      const to = ps.slice(0, 6).find((p) => /^\s*(?:致|致函|收件人|送达)?[：:]?\s*[^，。；]{2,40}律师事务所\s*[：:]?\s*$/.test(p.text));
      const you = to && ps.find((p) => /贵(?:司|公司)/.test(p.text));
      if (you) push("letter-you", "firm", d, you.where, you.text, "这份函写给律师事务所，正文里的“贵司”指的是谁不清楚。", "对律所称“贵所”，对它的委托人写全称或“贵所委托人”。", false);
      // 只看我方发出的停止侵权函：回函复述对方“要求停止使用”，轮不到我方写权利凭证（V57 商业秘密来函真实任务误报）
      if (!REPLY.test(name) && /停止(?:侵权|侵害|使用)/.test(`${name}${all.slice(0, 400)}`) && RIGHT_KIND.test(all) && !RIGHT_PROOF.test(all)) push("letter-right", "proof", d, "依据", /[^。；\n]*(?:商标|著作权|版权|专利|软件|作品)[^。；\n]*/.exec(all)?.[0] ?? all.slice(0, 80), "要求停止侵权，没有写权利凭证（登记号、注册号、专利号或授权文件）。权利立不住，错误通知要赔对方损失。", "写上权利凭证并核对是否仍然有效；没有的先补，补不到就不发。");
    }
    if (REPLY.test(name) && !INTERNAL.test(name)) {
      // 逐项认的（“第一批送货情况属实”）不算整体认账
      const v = ps.flatMap((p) => p.text.split(/(?<=[，。；])/).map((s) => ({ where: p.where, text: s }))).find((p) => VAGUE.test(p.text) && !NEGATED.test(p.text) && !/第[一二三四五六七八九十\d]+[批项笔次份]/.test(p.text));
      if (v) push("letter-vague-admit", "whole", d, v.where, v.text, `回函写“${VAGUE.exec(v.text)![0]}”，等于把来函整体认下来。`, "改成逐项写：哪一项对得上，哪一项对不上、差在哪。", false);
      if (!RESERVE.test(all) && !/监管|市场监督|管理局|委员会|机关|执法/.test(all.slice(0, 300))) push("letter-reserve", "tail", d, "结尾", ps.at(-1)?.text ?? "", "回函没有保留权利的话。", "结尾加一句：“本函不视为对来函任何主张的承认，×××（我方全称）保留全部权利。”", false);
    }
    if (REGULATOR_DOC.test(name) && /陈述|申辩/.test(name) && !INTERNAL.test(name) && !REQUEST.test(all)) push("regulator-request", "none", d, "开头", ps[0]?.text ?? "", "陈述申辩书没有写请求：要机关不予处罚、从轻、减轻，还是撤回拟作出的处罚。", "开头写明请求，再写事实与依据。");
    if (PLAN.test(name)) {
      const due = ps.some((p) => DATE.test(p.text) && /前|期限|届满|最晚|截止|回函|答复|提交/.test(p.text)) || (d.rows ?? []).some((r) => (r.columns ?? []).some((c, i) => /届满日|哪天|期限|日期/.test(String(c ?? "")) && DATE.test(String(r.cells[i] ?? ""))));
      if (!due) push("letter-when", "none", d, "结论", ps[0]?.text ?? "", "没有写出哪天之前要回、要做。收到函件，律师和客户最先要的就是这一天。", "写出具体日期：来函写的、合同或法律定的，取最早的一个；收到日期还没有的，按来函落款日推算并写明“待签收单核对”。", false);
    }
    if (/监管来函应对/.test(name)) {
      const notice = materials.find((m) => /告知书/.test(`${m.filename}${m.content.slice(0, 300)}`) && /听证/.test(m.content));
      // “听证告知书”是来文的名字，不算说了听证
      const said = (t: string): boolean => /听证/.test(t.replace(/听证告知书/g, ""));
      if (notice && !said(all)) push("regulator-hearing", "missing", d, "期限表", notice.filename, `《${notice.filename.replace(/\.[a-z0-9]+$/i, "")}》写了可以要求听证，方案没有提。`, "写明申请不申请听证、哪天之前申请、不申请的后果。", false);
      const h = ps.find((p) => said(p.text) && /五日|5\s*日|工作日/.test(p.text));
      if (h && !/第六十四条/.test(all)) push("regulator-hearing-basis", "64", d, h.where, h.text, "写了听证期限，没有写依据。", "写“告知后五日内”（行政处罚法第六十四条第一项），“五日”指工作日（第八十五条）；内部按较早的自然日口径办。", false);
    }
  }
  return out;
}
