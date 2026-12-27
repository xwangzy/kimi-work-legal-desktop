/**
 * 表格里不该交出去的两种东西（V57 第六轮律师评审，D-893）。
 *
 * - 改稿时写给自己看的话：测算表“说明”一栏整列写着“补齐算式，金额不变”“依据更正，金额不变”，律师看不懂，也不知道改过什么；
 * - 排期：整理证据、定稿排在周六周日，递交排在法定最后一天。评审第三轮提过一次，靠提示词没有改掉。
 *
 * 只认写法固定、日期明确的，宁可漏报；真要在休息日做的，事项里写明就不报。纯函数。
 */
import { latestAmountDocs } from "../executor/amount-reconcile.ts";
import { addDays } from "../tools/tools/calc.ts";
import { dayStatus, isRestDay, weekdayOf } from "../tools/tools/cn-holidays.ts";
import { type AmountDoc, type AmountRow, cellOf, textsOf } from "./amount-check.ts";
import type { CrossIssue } from "./cross-deliverable-check.ts";
import { localToday } from "./local-date.ts";
import { MAIN_OUTBOUND } from "./outbound.ts";
import { lawyerJargon, weakLetter } from "./reader-check.ts";
import { goalOfRun } from "./run-materials.ts";

/** 一格里整格都是这种话才算：条款里的“合同金额不变”、修改对照表里的改法不碰。 */
const NOTE_PIECE = /^(?:(?:已|本次|本轮|按复核意见|根据复核意见|依复核意见)?(?:补齐|补全|补上|补充|更正|修正|调整|保留|统一|删去|改正|重写)(?:了|原)?(?:算式|公式|依据|出处|表述|口径|措辞|引用|说明)|(?:原)?(?:算式|公式|依据|出处|表述|口径|措辞|引用|说明)(?:已)?(?:补齐|补全|更正|修正|调整|保留|不变|改正|统一)|(?:金额|数额|结果|结论|口径)(?:保持)?(?:不变|未变|无变化)|(?:已)?(?:按|根据|依)(?:独立)?复核(?:意见)?(?:修改|调整|补充|更正|改正))$/;
const isNote = (c: unknown): c is string => {
  const parts = String(c ?? "").trim().split(/[，,；;。、\s]+/).filter(Boolean);
  return parts.length > 0 && parts.every((x) => NOTE_PIECE.test(x));
};
/** 记录改了什么的文件，写这些话是对的。 */
const LOG_DOC = /修订|修改对照|改动|复核意见/;

export function tableLeftovers(docs: readonly AmountDoc[]): CrossIssue[] {
  return docs.filter((d) => !LOG_DOC.test(d.filename)).flatMap((d): CrossIssue[] => {
    const hits = (d.rows ?? []).flatMap((r) => r.cells.filter(isNote).map((c) => ({ where: r.where, text: c.trim() })));
    if (hits.length === 0) return [];
    const said = [...new Set(hits.map((h) => h.text))];
    return [{
      key: `sheet-note|${d.filename}`,
      filename: d.filename,
      where: hits[0]!.where,
      text: hits[0]!.text,
      problem: `表里有 ${hits.length} 格写的是改稿时给自己看的话（${said.slice(0, 3).map((x) => `“${x}”`).join("、")}），律师看不懂`,
      fix: `这几格改成对律师有用的一句（这一项凭什么、有没有争议），没有可写的就留空：${hits.slice(0, 8).map((h) => h.where).join("、")}${hits.length > 8 ? " 等" : ""}`,
      must: true,
    }];
  });
}

const DATE_HEAD = /^(?:日期|时间|何时|哪天|完成日期?|截止(?:日期?|时间)|计划日期?|内部截止日?|最晚|办理日期?)/;
const TASK_HEAD = /事项|事情|做什么|工作|安排|动作|任务|步骤|办什么/;
const PLAN_SHEET = /安排|日程|排期|时间表|计划|步骤|今天做|待办|清单/;
/** 事情本身就在那一天的，不是排期。 */
const FIXED = /开庭|庭审|庭前会议|听证|届满|到期|生效|施行|截止日|期满|宣判|放假|休庭/;
const SAID_REST = /周六|周日|周末|星期六|星期日|星期天|加班|休息日|节假日/;
const HAND_IN = /(?:提交|递交|寄出|寄送|送交|邮寄|交到|投递)(?!方式|人|材料清单|后|前|之前|给律师)/;
const LAST = /最迟|最后一天|最晚|届满日?当[日天]|末日/;
const iso = (t: string): string | null => {
  const all = [...t.matchAll(/(20\d{2})\s*[-年./]\s*(\d{1,2})\s*[-月./]\s*(\d{1,2})/g)].map((m) => `${m[1]}-${m[2]!.padStart(2, "0")}-${m[3]!.padStart(2, "0")}`);
  return new Set(all).size === 1 && !Number.isNaN(Date.parse(all[0]!)) ? all[0]! : null;
};
const sheetOf = (r: AmountRow): string => r.where.replace(/\s*第\s*\d+\s*行$/, "");
const dayName = (d: string): string => {
  const s = dayStatus(d);
  return s.kind === "holiday" ? `${s.name}假期` : `周${"日一二三四五六"[weekdayOf(d)]}`;
};
export const workdayBefore = (d: string): string => {
  let x = addDays(d, -1);
  for (let i = 0; i < 15 && isRestDay(x); i++) x = addDays(x, -1);
  return x;
};

export function scheduleIssues(docs: readonly AmountDoc[], today: string = localToday()): CrossIssue[] {
  const out: CrossIssue[] = [];
  for (const d of docs) {
    const plan = (d.rows ?? []).flatMap((r) => {
      const heads = (r.columns ?? []).map((c) => String(c ?? "").replace(/\s/g, ""));
      if (!heads.some((h) => DATE_HEAD.test(h)) || !heads.some((h) => TASK_HEAD.test(h)) || !PLAN_SHEET.test(`${sheetOf(r)}${heads.join("")}${d.filename}`)) return [];
      const day = iso(cellOf(r, DATE_HEAD));
      const task = cellOf(r, TASK_HEAD);
      return day && task && day >= today ? [{ day, task, where: r.where, sheet: sheetOf(r) }] : [];
    });
    const rest = plan.filter((x) => isRestDay(x.day) && !FIXED.test(x.task) && !SAID_REST.test(x.task));
    if (rest.length > 0)
      out.push({
        key: `schedule-rest|${d.filename}`,
        filename: d.filename,
        where: rest[0]!.where,
        text: rest[0]!.task.slice(0, 80),
        problem: `排期落在休息日：${rest.slice(0, 5).map((x) => `${x.day}（${dayName(x.day)}）“${x.task.slice(0, 24)}”`).join("；")}`,
        fix: "挪到前面最近的工作日，后面几步跟着顺一遍；确实要在休息日做的，事项里写明“（周六，谁来做）”。",
        must: true,
      });
    for (const x of plan.filter((p) => HAND_IN.test(p.task) && LAST.test(p.task))) {
      if (plan.some((p) => p.sheet === x.sheet && p.day < x.day && HAND_IN.test(p.task))) continue;
      const before = workdayBefore(x.day);
      if (before < today) continue;
      out.push({
        key: `schedule-last|${d.filename}`,
        filename: d.filename,
        where: x.where,
        text: x.task.slice(0, 80),
        problem: `递交排在了最后一天：${x.day}“${x.task.slice(0, 40)}”，当天出一点岔子就过期`,
        fix: `计划改成最晚 ${before}（${dayName(before)}）交出去或寄出并留交邮凭证，${x.day} 只写作备用日；前面定稿、盖章几步一起往前挪。`,
        must: true,
      });
      break;
    }
  }
  return out;
}

const ASKED_TABLE = /[一-龥]{0,6}(?:计算表|计算明细表?|明细表)/;
const NOT_ASKED = /不要|不用|不需要|先别|不必|更新|核对|检查|审查|根据|依据|按照|对方|来函/;
/** calc.ledger 出的内部底稿：几个口径并排，带“参数与假设”。 */
const isWorking = (d: AmountDoc): boolean => d.kind === "xlsx" && (d.rows ?? []).some((r) => /^参数与假设/.test(r.where));

/**
 * 律师点名要一份计算表，又有要递交的文书，成果里的表却只有几个口径并排的内部底稿（V57 第八轮律师评审）：
 * 债权申报要的就是申报书和债权计算表两份，第二份写着“撤销返还后补充申报”，不能交，律师得自己重做一份。
 */
export function askedTableIssue(goal: string, docs: readonly AmountDoc[]): CrossIssue[] {
  const near = ASKED_TABLE.exec(goal)?.[0] ?? "";
  const name = !NOT_ASKED.test(near) && near.replace(/^.*(?:书|和|及|与|的|份|张|写|做|出|要|附)(?=[一-龥]{2,}(?:计算|明细))/, "").replace(/^(?:书|和|及|与|的|份|张)+/, "");
  const working = docs.find(isWorking);
  if (!name || !working || !docs.some((d) => d.kind === "docx" && MAIN_OUTBOUND(d.filename))) return [];
  if (docs.some((d) => d !== working && !isWorking(d) && /计算|明细|测算/.test(d.filename) && !/复核意见/.test(d.filename))) return [];
  return [{
    key: `asked-table|${working.filename}`,
    filename: working.filename,
    where: "整份",
    text: working.filename,
    problem: `律师要的${name}要随文书交出去，现在这一份几个口径并排、写着假设和风险，只能内部看，没有能交的那一份`,
    fix: `留着这份作内部底稿，另用 docx.render_report 出一份《${name}》：只写正文采用的那一个口径，一笔一行（款项、基数、起止日、天数、费率、金额），末行合计，与正文的数逐个一致；不写“口径”“待确认”“律师选定”，也不写对自己不利的假设。最终答复里写明哪份交、哪份自己留`,
    must: true,
  }];
}

/** 问题清单里“可退让”与“首选”一字不差：拿着清单去谈，手里没有第二档（律师第九轮 V5，改稿时把退让改成了首选）。只给首选、退让栏空着的照常。 */
export function sameFallback(docs: readonly AmountDoc[]): CrossIssue[] {
  const flat = (t: unknown): string => String(t ?? "").replace(/[\s，。；：、“”"]/g, "");
  return docs.flatMap((d): CrossIssue[] => {
    const same = (d.rows ?? []).filter((r) => {
      const at = (re: RegExp): number => (r.columns ?? []).findIndex((c) => re.test(String(c ?? "")));
      const [first, back] = [at(/^首选/), at(/^可退让/)];
      const a = first >= 0 && back >= 0 ? flat(r.cells[first]) : "";
      return a.length >= 12 && a === flat(r.cells[back]);
    });
    if (same.length === 0) return [];
    return [{
      key: `fallback-same|${d.filename}`,
      filename: d.filename,
      where: same[0]!.where,
      text: "",
      problem: `${same.map((r) => r.where).slice(0, 6).join("、")}：“可退让”和“首选修改”写的是同一段话，谈判时没有第二档可以让`,
      fix: "退让写出真正让一步的写法（数额、比例、天数、条件至少有一样不同），不能超过律师定下的上限；没有退让余地的，退让栏留空，在底线栏写明不让。",
      must: true,
    }];
  });
}

const CLAIM_DOC = /起诉状|反诉状|仲裁申请书/;
const TOTAL_ROW = /^(?:未清偿合计|已届满部分合计|合计)（元）$/;
const amount = (t: unknown): number => Number(String(t ?? "").replace(/[,，\s]/g, ""));

/**
 * 诉状写的请求合计，在《计算明细》的合计一行里没有一栏对得上：律师拿计算表对诉状，第一眼就对不上
 * （律师第九轮：诉状按增加后的违约金算，合计 126,860.74 元；计算表第一栏是 112,718.32 元，定下来的那一套只在末页的说明里）。
 */
export function claimTotalOff(docs: readonly AmountDoc[]): CrossIssue[] {
  const claim = docs.find((d) => d.kind === "docx" && CLAIM_DOC.test(d.filename));
  if (!claim) return [];
  const paras = textsOf(claim);
  // 一份诉状里常有几处合计（货款合计、请求共计、本诉原告的请求）：有一处对得上就不报；说对方请求的不取；括号里顺带写的数不是合计（“合计（违约金按增加后 43,400.00 元计）”）
  const all = paras.flatMap((p) => [...p.text.matchAll(/([^。；\n]{0,16})((?:请求|以上|上述|标的)[^。；]{0,24}(?:合计|共计))[^。；（(\d]{0,8}(\d[\d,]*(?:\.\d+)?)\s*元/g)].filter((m) => !/本诉|对方|(?:被告|被申请人)的?(?:诉讼|仲裁|反诉)?(?:请求|主张)/.test(`${m[1]}${m[2]}`)).map((m) => ({ text: m[2]!, n: amount(m[3]) })));
  const said = all.find((x) => /请求|标的/.test(x.text)) ?? all[0];
  if (!said) return [];
  return docs.filter((d) => d.kind === "xlsx" && /计算明细/.test(d.filename)).flatMap((d): CrossIssue[] => {
    const line = (re: RegExp): number[] => (d.rows ?? []).filter((r) => re.test(String(r.cells[0] ?? "").trim())).flatMap((r) => r.cells.slice(1).map(amount)).filter((n) => n > 0);
    const totals = line(TOTAL_ROW);
    // 诉状只合计本金、利息另算的：减去利息或违约金一行对得上也算；表里别处有这个数的不报
    const less = [0, ...line(/^(?:利息|违约金)(?:未付)?（元）$/)];
    const same = (n: number): boolean => all.some((x) => Math.abs(n - x.n) < 0.02);
    if (totals.length === 0 || totals.some((t) => less.some((x) => same(t - x))) || (d.rows ?? []).some((r) => r.cells.some((c) => same(amount(c))))) return [];
    // 差的正好是一边另列的一项（律师费、利息另计）：说清楚是哪个数，只提醒
    const inClaim = paras.flatMap((p) => [...p.text.matchAll(/(\d[\d,]*(?:\.\d+)?)\s*元/g)].map((m) => amount(m[1])));
    const inSheet = (d.rows ?? []).filter((r) => !/合计|总计/.test(String(r.cells[0] ?? ""))).flatMap((r) => r.cells.slice(1).map(amount)).filter((n) => n > 0);
    const gaps = totals.map((t) => Math.round((said.n - t) * 100) / 100);
    const extra = gaps.find((x) => (x > 0 ? inClaim : inSheet).some((n) => Math.abs(n - Math.abs(x)) < 0.02));
    const yuan = (n: number): string => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return [{
      key: `claim-total-off|${d.filename}`,
      filename: d.filename,
      where: "汇总表的合计一行",
      text: "",
      problem: `《${claim.filename}》写的请求合计是 ${yuan(said.n)} 元，计算表的合计是 ${[...new Set(totals)].slice(0, 4).map(yuan).join("、")} 元，没有一栏对得上${extra ? `；差的 ${yuan(Math.abs(extra))} 元正好是${extra > 0 ? "诉状里另列的一项，计算表没有列它" : "计算表里的一项，诉状的合计没有算它"}` : ""}`,
      fix: "用 calc.ledger 把计算表重出一次（同一个文件名）：诉状采用的那一套放在第一栏，合计和诉状一字不差；请求按实际损失增加的违约金写成已确定数额的一笔，律师费、鉴定费等写成费用；其余口径排在后面。诉状的数本身算错的，先改诉状。",
      must: !extra,
      judge: true,
    }];
  });
}

export function runSheetIssues(deps: Parameters<typeof latestAmountDocs>[0], runId: string, matterId: string): CrossIssue[] {
  const docs = latestAmountDocs(deps, runId, matterId);
  return [...tableLeftovers(docs), ...scheduleIssues(docs), ...sameFallback(docs), ...claimTotalOff(docs), ...weakLetter(docs), ...lawyerJargon(docs), ...askedTableIssue(goalOfRun(deps.db, runId), docs)];
}
