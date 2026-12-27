/**
 * 事项记录摘要（V55 §5.1、§4.2）：争点与决定、本案指示、采用的依据——由 work_records 折叠出当前值，
 * 给起草任务、修改任务、签发检查共用一份，不各自再拼一遍。
 */
import { outOfScope } from "./run-materials.ts";
import { bansBlock } from "./lawyer-ban-check.ts";
import { inForce, onlyRunOf, readBans } from "./lawyer-orders.ts";
import type { KernelDb } from "../db.ts";
import type { FlowDeps } from "./review-flow.ts";
import { listRecords, latestBySubject, type IssueType } from "./work-records.ts";

export interface IssueView {
  issue_id: string;
  type: IssueType;
  /** 该类里的第几项（从 1 起，律师可以调顺序） */
  order: number;
  text: string;
  proc_key: string | null;
  quote: string | null;
  document_version_id: string | null;
  last_point: string | null;
  /** 列出它的理由（AI 给的一句话） */
  reason: string | null;
  /** AI 列的（律师还没改过）；AI 对“否认”“不知情”的建议，其余一律不给 */
  ai: boolean;
  advice: "deny" | "unknown" | null;
  evidence: { document_version_id: string | null; quote: string | null; note: string | null }[];
  /** 程序：litigation / arbitration */
  track: string | null;
  /** 线下带回来的决定：谁决定的 */
  told_by: string | null;
  author: string;
  at: string;
  choice: string;
  scope: string | null;
  decision_reason: string | null;
  decided_by: string | null;
  decided_at: string | null;
}

/**
 * “我方可以打的点”里不该有的（第 56 批产品评审 P1-5）：
 * - concede：是在认对方的主张（“同意补足…”“认可…”），该在对方那一项里定，不是对我方有利的点；
 * - conflict：写的数额是对方某一项主张的数额，而律师对那一项定的是否认、不知情，或部分承认的范围里没有这个数；
 * - stale：认对方主张的那一条，律师已经在对方那一项里定了怎么答——这一条过时了。
 * 根因是助手在律师决定之前把“打算怎么认”写成了我方的点；律师定了以后没有人再对照。新列的在写入时就拦下（issues.submit），旧的在这里算。
 */
export type OursProblem = { kind: "concede" | "conflict" | "stale"; text: string; with: number | null };
const OUR_SUBJECT = "(?:答辩人|被答辩人|我方|本方|公司|本公司|单位|用人单位|被申请人|被告|上诉人|被上诉人)?";
const CONCEDE_RE = new RegExp(`(?:^|[，。；：])\\s*(?:(?:对|就|关于)[^，。；：]{0,20}?(?:请求|主张|部分|一项)[，]?)?${OUR_SUBJECT}\\s*(?:愿意|同意|认可|承认|自认)(?!.{0,6}(?:对方|申请人|原告).{0,4}(?:说法|主张)不)`);
const MONEY_RE = /\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+\.\d{2}|\d{4,}/g;
/** 答应给钱（不是“已支付”“不应支付”这类事实或抗辩） */
const PAY_RE = /(?<![已不])(?:支付|付清|应付(?=\d)|补足|补发|给付|返还|赔偿(?!金|责任))/;
/** 答应给的那个数：“同意补足 51,861.42 元”。 */
const PAID_RE = /(?:支付|付清|应付|补足|补发|给付|返还|赔偿)[^，。；\d]{0,14}(\d[\d,]*(?:\.\d+)?)\s*元/g;
/** 退一步讲的计算方法异议，不是在答应 */
const BACKUP_RE = /^\s*(?:即使|即便|退一步|假使|假设|如果|若)/;
const NO_PAY_RE = /不(?:应|予|需|须|再)?(?:支付|补足|补发|给付|返还|赔偿)|无需|无须|无义务/;
/** 这一句说的是对方要什么（“原告请求支付……”“对方主张的……”），不是我方答应什么。 */
const THEIR_ASK_RE = /^(?:对于?|关于|就|针对|至于|因此|故|所以|而|且|但)?[^，。；：]{0,4}?(?:原告|申请人|反诉原告|上诉人|对方|起诉状|仲裁申请书|被告|被申请人|反诉被告)[^，。；：]{0,8}?(?:请求|诉请|诉求|要求|主张|认为|诉称|辩称|所称|索要|索赔|起诉)/;
const OUR_YES_RE = /^[^，。；：]{0,8}?(?:同意|愿意|自愿|认可|承认)/;
/** 这一句在反驳：要人给钱的话后面跟着“缺乏依据”“不能成立”。 */
const REBUT_RE = /(?:缺乏|没有|无|欠缺|并无)[^，。；：]{0,6}(?:依据|根据|证据)|不(?:能|应|予|得)?(?:成立|支持|采信)|驳回|(?:尚)?未(?:全部)?(?:成就|届满|到期|届至)|过高|有误|错误/;
/** 我方明确答应：说了同意、认可，或者说自己应当付、还欠着。 */
const AGREE_RE = /同意|愿意|自愿|认可|承认|自认|认下|愿在|予以确认|(?:没有|无)异议/;
const OWE_RE = /(?:^|[，；：\s])(?:至多|最多|仅|只|尚|仍|确)?(?:答辩人|我方|本方|公司|本公司|单位|用人单位|被申请人|被告|上诉人|被上诉人)?(?:至多|最多|仅|只|尚|仍|确|现|自愿|依约|依法)*(?:应(?:当)?|需|须|欠付?|将|可以?)(?:向[^，。；]{1,8})?(?:支付|补足|补发|给付|返还|赔偿)?/;
/** 说得很死的“应当支付”“应支付”：是不是抗辩只看这一小句（“尾款被告应当支付，利息不认可”是认了尾款，D-592） */
const MUST_PAY_RE = /(?<!不)应(?:当)?(?:支付|付清|付(?=\d)|补足|补发|给付|返还|赔偿)/;
/** 该付钱的是对方（“原告应当返还”），不是在认账 */
const THEY_PAY_RE = /(?:原告|(?<!被)申请人|对方|反诉被告)[^，。；]{0,6}应/;
/** 同一句里有这些的是在抗辩：条件没到、先抵先扣、过了时效、有权拒付、不构成……。 */
const DEFENSE_RE = /不(?!利|动产|当得利)|未|无权|无需|无须|拒绝|有权|抗辩|时效|扣(?:除|减)|抵(?:销|扣)|先(?!行支付)|暂|驳回|过高|有误|错误|缺乏|没有|待[^，。；]{0,10}(?:后|再)/;
/** 我方自己答应的那几句：不靠一条条排除抗辩的说法，反过来只认明确答应的（V56 第六轮界面评审 Q2：“付款条件尚未成就，有权拒绝支付”被当成答应给钱，最强的论点还因此不交给 AI）。 */
const ownWords = (t: string): string =>
  t
    .split(/(?<=[，。；])/)
    .filter((c) => (OUR_YES_RE.test(c) || !THEIR_ASK_RE.test(c)) && !REBUT_RE.test(c))
    .filter((c, _i, all) => (AGREE_RE.test(c) && !/不(?:予|能|应|得|会)?(?:同意|认可|承认)|未(?:曾)?(?:同意|认可|承认)/.test(c)) || ((OWE_RE.test(c) || (MUST_PAY_RE.test(c) && !THEY_PAY_RE.test(c))) && PAY_RE.test(c) && !(MUST_PAY_RE.test(c) ? DEFENSE_RE.test(c) : DEFENSE_RE.test(all.join("")))))
    .join("");
/** 对方那几项主张是谁说的（“棠岩包装主张从……扣除”“被告认为……”）：我方的点里以他开头的那一句，说的是他该付。 */
const foesOf = (opp: readonly IssueView[]): string[] => [...new Set(opp.flatMap((x) => /^(?:对方|对方当事人)?([^，。；：、\s]{2,24}?)(?:主张|认为|辩称|诉称|声称|提出|要求|请求|抗辩|称)/.exec(x.text)?.[1] ?? []))].filter((n) => !/^(?:我方|本方|答辩人|本公司)/.test(n));
/** 去掉以对方开头的整句（中间换成我方说话的不去）：错汇款案“棠岩包装无法律根据取得……，应返还”被当成我方答应给钱，主打都定不了。 */
const withoutTheirs = (t: string, foes: readonly string[]): string =>
  t
    .split(/(?<=[。；])/)
    .filter((x) => !(foes.some((n) => x.trim().startsWith(n)) && !/我方|本方|本公司|答辩人/.test(x)))
    .join("");
const moneyOf = (t: string): string[] => [...new Set((t.match(MONEY_RE) ?? []).map((x) => x.replace(/,/g, "")))];
const choiceWord: Readonly<Record<string, string>> = { deny: "否认", unknown: "不知情", partial: "部分承认", admit: "承认" };
export function oursProblems(issues: readonly IssueView[]): Map<string, OursProblem> {
  const out = new Map<string, OursProblem>();
  const opp = issues.filter((i) => i.type === "opponent");
  const foes = foesOf(opp);
  for (const o of issues.filter((i) => i.type === "ours")) {
    // 律师自己加的、律师已经定成主打或备用的，不替律师判断
    if (!o.ai || o.choice === "lead" || o.choice === "backup") continue;
    const nums = moneyOf(o.text);
    // 好几项都写着同一个基数（月工资、月数）的，不能见一个就认：认共有数字最多、数字最少见的那一项
    const rare = (n: string): number => 1 / opp.filter((x) => moneyOf(x.text).includes(n)).length;
    const score = (x: IssueView): number => moneyOf(x.text).filter((n) => nums.includes(n)).reduce((s, n) => s + rare(n) ** 2, 0);
    const hit = opp.map((x) => ({ x, s: score(x) })).filter((y) => y.s > 0).sort((a, b) => b.s - a.s || a.x.order - b.x.order)[0]?.x;
    const concede = CONCEDE_RE.test(withoutTheirs(o.text, foes));
    // 部分承认：看答应给的那个数在不在律师定的范围里。范围里写“不认可按 7,420 元算”，这个数出现了也不等于认了它
    const own = ownWords(withoutTheirs(o.text, foes));
    const paid = [...own.matchAll(PAID_RE)].map((m) => m[1]!.replace(/,/g, ""));
    const asked = paid.length > 0 ? paid : nums;
    if (BACKUP_RE.test(o.text)) continue;
    if (hit && (concede || (PAY_RE.test(own) && !NO_PAY_RE.test(o.text))) && (hit.choice === "deny" || hit.choice === "unknown" || (hit.choice === "partial" && !moneyOf(hit.scope ?? "").some((n) => asked.includes(n)))))
      out.set(o.issue_id, { kind: "conflict", text: `和你对对方第 ${hit.order} 项定的“${choiceWord[hit.choice]}${hit.scope ? `：${hit.scope.slice(0, 40)}` : ""}”对不上`, with: hit.order });
    else if (concede && hit && hit.choice !== "undecided") out.set(o.issue_id, { kind: "stale", text: `你已在对方第 ${hit.order} 项里定了怎么答（${choiceWord[hit.choice] ?? "已定"}），这一条已过时`, with: hit.order });
    else if (concede) out.set(o.issue_id, { kind: "concede", text: `这是在认对方的主张${hit ? `（对方第 ${hit.order} 项）` : ""}，在对方主张那里定怎么答，不是我方可以打的点`, with: hit?.order ?? null });
  }
  return out;
}
/** 给模型的我方主张：去掉上面三种。律师已定成主打、备用的照写。 */
export const oursForModel = (issues: readonly IssueView[]): IssueView[] => {
  const bad = oursProblems(issues);
  return issues.filter((i) => i.type === "ours" && !bad.has(i.issue_id));
};

export function listIssues(deps: FlowDeps, matterId: string): IssueView[] {
  const recs = listRecords(deps, matterId, ["issue.set", "issue.decide", "issue.remove"]);
  const m = new Map<string, IssueView>();
  const first = new Map<string, string>();
  for (const r of recs) {
    const cur = m.get(r.subject_id);
    if (r.kind === "issue.set") {
      const b = r.body;
      if (!first.has(r.subject_id)) first.set(r.subject_id, r.at);
      m.set(r.subject_id, { issue_id: r.subject_id, type: b.type, order: b.order, text: b.text, proc_key: b.proc_key ?? null, quote: b.quote ?? null, document_version_id: b.document_version_id ?? null, last_point: b.last_point ?? null, reason: b.reason ?? null, ai: b.ai === true, advice: b.advice ?? null, evidence: (b.evidence ?? []).map((e: any) => ({ document_version_id: e.document_version_id ?? null, quote: e.quote ?? null, note: e.note ?? null })), track: b.track ?? null, told_by: cur?.told_by ?? null, author: cur?.author ?? r.author, at: cur?.at ?? r.at, choice: cur?.choice ?? "undecided", scope: cur?.scope ?? null, decision_reason: cur?.decision_reason ?? null, decided_by: cur?.decided_by ?? null, decided_at: cur?.decided_at ?? null });
    } else if (r.kind === "issue.remove") m.delete(r.subject_id);
    else if (cur) Object.assign(cur, { choice: r.body.choice, scope: r.body.scope ?? null, decision_reason: r.body.reason ?? null, told_by: r.body.told_by ?? null, decided_by: r.author, decided_at: r.at });
  }
  const at = (i: IssueView): string => `${first.get(i.issue_id)}|${i.issue_id}`;
  const out = [...m.values()].sort((a, b) => a.type.localeCompare(b.type) || a.order - b.order || (at(a) < at(b) ? -1 : 1));
  // 两台电脑没同步上时各加了一项，会撞号：先加的留着原号，后加的往后排——一个项号只能指一项，否则未定的会被另一项的决定盖过去
  for (const type of ["opponent", "ours", "court"] as const) {
    const of = out.filter((i) => i.type === type);
    const used = new Set<number>();
    let last = of.reduce((n, i) => Math.max(n, i.order), 0);
    for (const i of of) {
      if (used.has(i.order)) i.order = ++last;
      used.add(i.order);
    }
  }
  return out.sort((a, b) => a.type.localeCompare(b.type) || a.order - b.order);
}

export const CHOICE_LABEL: Readonly<Record<string, string>> = { lead: "主张", backup: "备位主张", drop: "不主张", admit: "承认", deny: "否认", partial: "部分承认", unknown: "不知道，待核实", raise: "提出", waive: "不提出", later: "稍后决定", undecided: "未定" };

/** 仍有效的本案指示；only_run 是只管哪件任务的（哪些管手上这一次，见 lawyer-orders.ts inForce）。 */
export const activeInstructions = (deps: FlowDeps, matterId: string): { id: string; text: string; author: string; at: string; ai: boolean; only_run: string | null }[] =>
  [...latestBySubject(listRecords(deps, matterId, ["instruction.set"])).values()].filter((r) => r.body.active).map((r) => ({ id: r.subject_id, text: r.body.text, author: r.author, at: r.at, ai: r.body.ai === true, only_run: onlyRunOf(r.body) }));

export const activeAuthorities = (deps: FlowDeps, matterId: string): { id: string; name: string; quote: string | null; source: string | null; author: string; at: string; ai: boolean }[] =>
  [...latestBySubject(listRecords(deps, matterId, ["authority.set"])).values()].filter((r) => r.body.active).map((r) => ({ id: r.subject_id, name: r.body.name, quote: r.body.quote ?? null, source: r.body.source ?? null, author: r.author, at: r.at, ai: r.body.ai === true }));

const row = (db: KernelDb, mid: string) =>
  db.get<{ client_name: string | null; counterparty: string | null; stance: string; jurisdiction: string; key_dates: string | null; stage: string | null; event_date: string | null; region: string | null }>(`SELECT client_name, counterparty, stance, jurisdiction, key_dates, stage, event_date, region FROM matters WHERE matter_id = ?`, [mid]);

/** 一项争点在给模型的文字里怎么写：没定的写“未定”，模型不得替律师决定。 */
export function issueLine(i: IssueView): string {
  const d = `${CHOICE_LABEL[i.choice] ?? i.choice}${i.scope ? `（范围：${i.scope}）` : ""}${i.decision_reason ? `，${i.type === "opponent" ? "律师写明" : "理由"}：${i.decision_reason}` : ""}`;
  return `${i.order}. ${i.text} —— 律师的决定：${d}`;
}

/** 法庭归纳的焦点，连同律师归到它下面的争点（06 §4.2b）：文书按焦点组织时照这个归。 */
function focusLines(deps: FlowDeps, matterId: string, issues: readonly IssueView[]): string[] {
  const at = issueFocus(deps, matterId);
  return issues
    .filter((i) => i.type === "court")
    .map((c) => {
      const under = (t: IssueType): number[] => issues.filter((i) => i.type === t && at.get(i.issue_id)?.includes(c.issue_id)).map((i) => i.order);
      const parts = [["我方主张", under("ours")], ["对方主张", under("opponent")]].filter(([, n]) => (n as number[]).length > 0).map(([l, n]) => `${l}第 ${(n as number[]).join("、")} 项`);
      return `${c.order}. ${c.text}${parts.length > 0 ? `（律师归到这个焦点的：${parts.join("；")}）` : ""}`;
    });
}

/** 给模型的事项背景（原文形态；出站前由调用方换代号）。没有任何内容的小节不写。 */
export function matterBrief(deps: FlowDeps, matterId: string, runId: string | null = null): string {
  const m = row(deps.db, matterId);
  if (!m) return "";
  const issues = withoutUnseen(listIssues(deps, matterId), outOfScope(deps.db, matterId, runId));
  const of = (t: IssueType): string[] => issues.filter((i) => i.type === t).map(issueLine);
  const sec = (title: string, lines: readonly string[]): string[] => (lines.length > 0 ? [`${title}：`, ...lines] : []);
  return [
    ...(m.client_name ? [`我方当事人：${m.client_name}`] : []),
    ...(m.counterparty ? [`对方当事人：${m.counterparty}`] : []),
    ...((b) => (b ? [b] : []))(bansBlock(readBans(deps.db, matterId, runId))),
    `我方立场：${m.stance}；法域：${m.jurisdiction}${m.stage ? `；程序阶段：${m.stage}` : ""}${m.region ? `；管辖地：${m.region}` : ""}`,
    ...sec("我方主张", oursForModel(issues).map(issueLine)),
    ...sec("对方主张与回应方式", of("opponent")),
    ...sec("程序性事项", of("procedural")),
    ...sec("法庭归纳的争议焦点", focusLines(deps, matterId, issues)),
    ...sec("律师对本案的指示", activeInstructions(deps, matterId).filter(inForce(deps.db, runId)).map((x, i) => `${i + 1}. ${x.text}`)),
    ...sec("律师已采用的依据", activeAuthorities(deps, matterId).map((x, i) => `${i + 1}. ${x.name}${x.quote ? `：${x.quote.slice(0, 300)}` : ""}`)),
  ].join("\n");
}

/**
 * AI 据这次没勾选的材料列的、律师还没定过的，不给 AI 看内容（第十四轮技术评审 M1）；律师定过的是律师的决定，照给。
 * 对方主张只隐去文字、保留项号：稿子里的回应标记靠项号对。
 */
export function withoutUnseen(issues: readonly IssueView[], hide: ReadonlySet<string>): IssueView[] {
  const unseen = (i: IssueView): boolean => i.ai && i.choice === "undecided" && [i.document_version_id, ...(i.evidence ?? []).map((e) => e.document_version_id)].some((id) => !!id && hide.has(id));
  return issues.filter((i) => i.type === "opponent" || !unseen(i)).map((i) => (unseen(i) ? { ...i, text: "（来自这次没有勾选的材料，内容不给你）", reason: null, scope: null, decision_reason: null } : i));
}

/**
 * 任务首条消息里的事项记录摘要（V55 §4.2）：诉讼文书链路的方法才带。只有争点与依据——立场、地域在事项口径里，本案指示随学习快照给。
 * 没定的写“未定”：起草照旧按占位处理。没有内容时返回空串。
 */
export function recordBlock(deps: FlowDeps, matterId: string, runId: string | null = null): string {
  const issues = withoutUnseen(listIssues(deps, matterId), outOfScope(deps.db, matterId, runId));
  const of = (t: IssueType): string[] => issues.filter((i) => i.type === t).map(issueLine);
  const sec = (title: string, lines: readonly string[]): string[] => (lines.length > 0 ? [`${title}：`, ...lines] : []);
  const proc = issues.filter((i) => i.type === "procedural" && i.choice !== "undecided").map(issueLine);
  const body = [
    ...sec("我方主张", oursForModel(issues).map(issueLine)),
    ...sec("对方主张与回应方式", of("opponent")),
    ...sec("程序性事项（已定的）", proc),
    ...sec("法庭归纳的争议焦点", focusLines(deps, matterId, issues)),
    ...sec("此前已采用的依据（用之前仍要核验现行效力）", activeAuthorities(deps, matterId).slice(0, 40).map((x, i) => `${i + 1}. ${x.name}`)),
  ];
  const bans = bansBlock(readBans(deps.db, matterId, runId));
  return body.length > 0 ? `${bans ? `${bans}\n` : ""}【事项记录（此前任务与律师在争点页定下的；与材料不一致时以律师的决定为准。“理由”是律师的说明，不是证据记载：写进文书时不括注证据编号或笔录，需要证据支持的到材料里另找）】\n${body.join("\n")}\n` : "";
}

/** 每一项我方、对方争点归到哪几个法庭焦点；焦点被删掉的不再算。 */
export function issueFocus(d: FlowDeps, matterId: string): Map<string, string[]> {
  const issues = listIssues(d, matterId);
  const court = new Set(issues.filter((i) => i.type === "court").map((i) => i.issue_id));
  const mine = new Set(issues.filter((i) => i.type === "ours" || i.type === "opponent").map((i) => i.issue_id));
  const out = new Map<string, string[]>();
  for (const [k, r] of latestBySubject(listRecords(d, matterId, ["issue.focus"]))) {
    const at = (r.body.focus as string[]).filter((x) => court.has(x));
    if (mine.has(k) && at.length > 0) out.set(k, at);
  }
  return out;
}
