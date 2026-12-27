/**
 * 律师为这个案子写下的交代，哪些管这一件任务（V57 第六轮界面评审必改 3）。
 * 助手记下的多是答题时选的（“本函只催第二笔”“财产保全：本次不申请”），说的是当时那一份：只管那件任务和它的追问。
 * 律师亲手写的、说了以后都照做的、不让写给对方看的，整个案子都管。另开一件任务时，别的任务里定的列出来，由律师勾了才带。
 */
import type { KernelDb } from "../db.ts";
import { bansIn, type LawyerBan } from "./lawyer-ban-check.ts";
import { followUpChain } from "./run-answers.ts";

const ALWAYS = /(?:^|[，。；,;、])(?:以后|今后|往后)(?!再)|以后(?:都|也|每)|一律|始终|每次都|每份都|凡是|(?:所有|全部|各份)的?(?:对外)?(?:文书|文件|材料|函件)|(?:本案|这个案子|整个案子)(?:里|中)?(?:都|均|一律|全部|所有)/;
/** 说的是手上这一份、这一次 */
const HERE = /本函|本次|这次|此次|这份|这封|这一稿|本稿|本函件|先不|暂不|暂时/;

/** 叮嘱不许做什么（“不要承认对方已经交货”“没核实的别写成事实”）；“不提反诉”是取舍，不算 */
const NEVER = /(?<!要)不(?:要(?!求|紧)|得(?!不)|许|准(?!备|确|时|予))|不能(?!不|按|履行|继续|证明|成立|支持)|切勿|(?<![特分区识差类级鉴个性告派国])别(?!的|人|处|墅|样)/;

/**
 * 不能让对方知道的事，换一份文书照样不能说：“暂时”“先”说的是现在，不是只说这一份。
 * 要有“告诉、知道、看到”这类字才算：“不向对方主张违约金”“不给对方宽限期”是这一份文书的取舍（架构第十五轮 S2）；
 * 要先说了“别、不要”才算：“先公开道歉”“先告诉他解除的后果”是要写的内容，“保密条款”“保密义务”说的是合同（第十六轮 M2）。
 */
const NOT = "(?:别|勿|不(?:要(?!求)|得|能|许|准|可|用|必)|不(?=向|跟|和|让|给|对(?:方|外)|告诉|透露|披露|公开)|(?:先|暂)(?:时)?不(?:要(?!求))?)";
const SECRET = new RegExp(
  [
    `${NOT}[^，。；]{0,8}(?:告诉|透露|泄露|披露|公开(?!道歉|赔礼)|声张|外传|说出去|传出去|亮出来)`,
    `${NOT}[^，。；]{0,4}(?:让|跟|和|向|给|对)[^，。；]{0,8}(?:知道|晓得|看[到见出]|察觉|发现|看(?!待)|说(?!明)|讲(?!究)|提(?=[^，。；]{0,2}(?:我们|我方|咱|已|这件|这个|那|录音|底线)))`,
    `${NOT}[^，。；]{0,6}(?:写|发|交)(?:进|给)[^，。；]{0,3}对方(?!承担|负担|支付)`,
    "不[^，。；]{0,4}对外(?:说|讲|提|公)",
    "(?<!商业|约定的?|其)保密(?!条款|协议|义务|费|约定|期|违约|责任|承诺|金|合同|措施|制度|信息|范围)",
  ].join("|"),
);
const THIS_ONE = /本函|这份(?:函|稿|文书|文件|意见|答复|说明|[^，。；]{0,4}[状书])|这封|这一稿|本稿/;
/** “只写第二笔货款”“仅催质保金”：说的是手上这一份写哪些，换一份文书未必还这样 */
const ONLY = /(?:^(?:[^，。；]{0,8}[：:])?|[，,]\s*)(?:这次|本次)?(?:只|仅)(?:写|催|提|要求|主张|列|谈|起诉)(?!事实|材料)/;

/** 整个案子都管的话：说了以后都照做，或者叮嘱不许写、不许说的（写明只指这一份的除外）。 */
export const forWholeCase = (said: string): boolean => ALWAYS.test(said) || (SECRET.test(said) && !THIS_ONE.test(said)) || ((bansIn([{ at: null, text: said }]).length > 0 || NEVER.test(said)) && !HERE.test(said) && !ONLY.test(said.trim()));

/**
 * 追问里问我们的、说我们没写好的：“人家女儿先卖了呢？”“我翻了两遍没看到你怎么回他的”。答在答复里就行，不是以后每份文书都要写上的话
 * （V57 追加股东案真实任务：五句问话记成了本案指示，复核拿“人家女儿先卖了呢”去申请书里找，判“没有写到”，任务落成部分完成）。
 * 问句里带着要求的（“管辖异议不要提，行吗？”）照记。
 */
const ASKED = /[？?]\s*$|(?:没|没有)(?:看到|见到|找到|看见)[^。；]{0,12}(?:你|怎么|哪)|你(?:给我|写给|跟|让|说|交)[^。；]{0,24}(?:又说|却|怎么|不是一个意思)|不是一个意思/;
const TELLS = /(?<!要)不要|(?<!能)不能|(?<!得)不得|必须|务必|一律|统一(?:写|用|按|称)|别(?:写|提|说|用|承认)|请(?:写|按|用|改|删)/;
export const unasked = (text: string): string =>
  text
    .split(/(?<=[。；;！!？?\n])/)
    .filter((x) => !ASKED.test(x.trim()) || TELLS.test(x))
    .join("")
    .trim();

interface InstructionBody {
  text: string;
  ai?: boolean;
  run_id?: string | null;
  only_run?: string | null;
}
/** 这条指示只管哪件任务（那件任务的编号）；管整个案子的是 null。没写明的（以前记的）按同一条规则认，“事由：原话”只看原话。 */
export const onlyRunOf = (b: InstructionBody): string | null => (b.only_run !== undefined ? b.only_run : b.ai && b.run_id && !forWholeCase(b.text.replace(/^[^：]{1,40}：/, "")) ? b.run_id : null);

type LearnedPart = { instructions?: unknown; instruction_ids?: unknown; left_out?: unknown };
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

/** 哪些指示管这一次任务：整个案子都管的（开始时去掉的除外）、这条追问链上定的、开始时勾上带来的。没有任务的只算整个案子都管的。 */
export function inForce(db: KernelDb, runId: string | null): (x: { id: string; text: string; only_run: string | null }) => boolean {
  if (!runId) return (x) => x.only_run === null;
  const chain = followUpChain(db, runId);
  const parts = chain.map((id): LearnedPart => {
    try {
      return (JSON.parse(db.get<{ s: string | null }>(`SELECT json_extract(input_snapshot, '$.learned') AS s FROM runs WHERE run_id = ?`, [id])?.s ?? "{}") ?? {}) as LearnedPart;
    } catch {
      return {};
    }
  });
  const [mine, brought, left] = [new Set(chain), new Set(parts.flatMap((p) => [...strings(p.instructions), ...strings(p.instruction_ids)])), new Set(parts.flatMap((p) => strings(p.left_out)))];
  return (x) => !left.has(x.id) && (x.only_run === null || mine.has(x.only_run) || brought.has(x.id) || brought.has(x.text));
}

/** 律师对每一项对方主张的完整交代，连同管这一次任务的本案指示。按记录折叠出当前值。 */
export function readOrders(db: KernelDb, matterId: string, runId: string | null): { at: string | null; text: string; when?: string }[] {
  const issue = new Map<string, string>();
  const said = new Map<string, string>();
  const told = new Map<string, { id: string; text: string; only_run: string | null }>();
  const when = new Map<string, string>();
  for (const r of db.all<{ k: string; s: string; p: string; w: string }>(`SELECT kind AS k, subject_id AS s, payload AS p, at AS w FROM work_records WHERE matter_id = ? AND kind IN ('issue.set', 'issue.decide', 'issue.remove', 'instruction.set') ORDER BY seq, at, record_id`, [matterId])) {
    const b = (JSON.parse(r.p) as { body: InstructionBody & { choice?: string; scope?: string | null; reason?: string | null; active?: boolean } }).body;
    if (r.k !== "issue.set") when.set(r.s, r.w);
    if (r.k === "issue.set") issue.set(r.s, b.text ?? "");
    else if (r.k === "issue.remove") said.delete(r.s);
    // 不提的程序事项，理由是写给自己看的（“本案不需要”），除非说了正文怎么写（V56 真实任务：代理词被要求补一句“本案不需要追加当事人”）
    else if (r.k === "issue.decide") said.set(r.s, b.choice === "undecided" ? "" : [b.scope, b.choice === "waive" && !/写|保留|正文|答辩|代理词|提示|清单/.test(b.reason ?? "") ? "" : b.reason].filter(Boolean).join("；"));
    // 以前助手替律师记下来的问句（“人家女儿先卖了呢？”）不是交代，不拿它去成果里找
    else if (b.active && !(b.ai && !unasked((b.text ?? "").replace(/^[^：]{1,40}：/, "")))) told.set(r.s, { id: r.s, text: b.text ?? "", only_run: onlyRunOf(b) });
    else told.delete(r.s);
  }
  return [...[...said].map(([k, text]) => ({ at: issue.get(k) ?? null, text, when: when.get(k)! })), ...[...told.values()].filter(inForce(db, runId)).map((x) => ({ at: null, text: x.text, when: when.get(x.id)! }))].filter((x) => x.text.trim());
}

/** 照着那次任务再做一回（定时）：那次任务里定的、那次勾上的，这回也带；那次去掉的照样不带。 */
export function sameAs(db: KernelDb, matterId: string, runId: string): { use: string[]; skip: string[] } {
  const on = inForce(db, runId);
  const now = new Map<string, { id: string; text: string; only_run: string | null }>();
  for (const r of db.all<{ s: string; p: string }>(`SELECT subject_id AS s, payload AS p FROM work_records WHERE matter_id = ? AND kind = 'instruction.set' ORDER BY seq, at, record_id`, [matterId])) {
    const b = (JSON.parse(r.p) as { body: InstructionBody & { active?: boolean } }).body;
    if (b.active) now.set(r.s, { id: r.s, text: b.text ?? "", only_run: onlyRunOf(b) });
    else now.delete(r.s);
  }
  const all = [...now.values()];
  return { use: all.filter((x) => x.only_run !== null && on(x)).map((x) => x.id), skip: all.filter((x) => x.only_run === null && !on(x)).map((x) => x.id) };
}

/** 管这一次任务的禁令：争点页的回应范围与理由、本案指示。 */
export const readBans = (db: KernelDb, matterId: string, runId: string | null): LawyerBan[] => bansIn(readOrders(db, matterId, runId));
