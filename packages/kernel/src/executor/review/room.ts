/** 独立复核这一段共用的料：用哪个方法、复核哪些文件、哪些文字已经换成代号。开头不满足条件时整段跳过。 */
import { REVIEW_SEQ } from "./limits.ts";
import { mergeAnswerLines } from "../prompt-text.ts";
import { loadedPrimaryOutput } from "../outcome-text.ts";
import { reviewKindOf, reviewTargets, untouchedFiles } from "../review-material.ts";
import { latestOutline, confirmedView } from "../../services/argument-outlines.ts";
import { type ReviewDoc, type ReviewKind } from "../../services/independent-review.ts";
import { replaceDirectIdentifiers } from "@zr-legal/pseudonym";
import { primaryFileOf } from "../../services/doc-type.ts";
import { ledgerAnswers } from "../../services/run-answers.ts";
import { calcResultTexts } from "../../tools/registry.ts";
import type { LearnedSnapshot } from "../../services/learned-api.ts";
import { editsOf, handDelta, roundDelta, type Place, type RoundDelta } from "../../services/round-delta.ts";
import { saidElsewhere, changesOver, saidInOrder, saidLines, type SaidOnce } from "../../services/said-later.ts";
import { isSmallRound, type ReplyFix } from "../../services/small-round.ts";
import { limitedScope, notPicked } from "./scope.ts";
import { lastListed, pickedNos, type Edits } from "../../services/review-items.ts";
import { settledReviewItems } from "../../services/reviewer-requests.ts";
import { groundsMark, wholeReviewStands } from "./reviewed-before.ts";
import { type Ctx, type RunRow, appendEvent, getRun, inputSnapshot, type ExecutorDeps } from "../run-context.ts";

/** 律师已经定下的：争点页的决定与法庭焦点、已采用的依据（事项记录），本任务确认过的论点与所挂事实。没有内容返回空串。 */
function decidedText(deps: ExecutorDeps, runId: string, run: RunRow): string {
  let record = "";
  try {
    record = deps.recordBlock?.(run) ?? "";
  } catch {}
  // 登记过的收到日期与期限（V56 第六轮界面评审 Q5）：复核人看不到更正记录，会把改对了的日期判成没依据
  let served = "";
  try {
    served = deps.servedBlock?.(run) ?? "";
  } catch {}
  const o = latestOutline(deps.db, runId);
  const args = o?.status === "confirmed" ? confirmedView(o).map((a, i) => [`${i + 1}. ${a.claim}`, ...a.facts.map((f) => `   事实：${f.statement}`)].join("\n")) : [];
  // 律师对本案的指示（发起时的快照，与起草时看到的一致）
  const told = (inputSnapshot(run)?.learned as LearnedSnapshot | undefined)?.instructions ?? [];
  return [record.trim(), served.trim(), told.length > 0 ? `律师对本案的指示：\n${told.map((t, i) => `${i + 1}. ${t}`).join("\n")}` : "", args.length > 0 ? `律师在本任务确认过的论点：\n${args.join("\n")}` : ""].filter(Boolean).join("\n");
}

/** 律师在文书页、签发页处置过的那几条（序号）。读不出来的当没有处置过。 */
export function settledIn(deps: ExecutorDeps, runId: string, matterId: string): number[] {
  try {
    return deps.settledReview?.(runId, matterId) ?? [];
  } catch {
    return [];
  }
}
/** 前几轮交过、这一轮没有重出的文件；读不出来的不影响。 */
function filesBefore(deps: ExecutorDeps, matterId: string, runId: string, chain: readonly string[]): { filename: string; text: string }[] {
  try {
    return untouchedFiles(deps, { matterId, runId }, chain);
  } catch {
    return [];
  }
}

export function openReviewRoom(
  ctx: Ctx,
  run: RunRow,
  runId: string,
  attemptId: string,
  identity: { tid: string; uid: string; mid: string; rid: string; aid: string; fence: number },
  p: { skill: string | null; goalSent: string; /** 只有律师说的话（D-819） */ askSent?: string; /** 这一次说的话（代号形态）；追问时与 askSent 不同，验收只对这一段 */ askNow?: string; /** 复核对照的材料：勾了的那几份；没勾时是本事项的现行材料 */ snapshot: { filename: string; text: string }[]; /** 交给助手接着改的那一轮的材料，与主任务同一份 */ agentMaterials?: { filename: string; text: string }[]; /** 有材料没对照到时，写进“还差什么” */ unread?: string | null; ctxM: { stance: string; jurisdiction: string; asOf: string }; purpose: string; fx: readonly string[]; wallMs: number; chain?: readonly string[] },
) {
  const { db, broker, agentClient } = ctx.deps;
  if (ctx.deps.independentReview === false) return null;
  // 用的是哪个方法：本次任务的优先；追问自己通常不带方法、也不再加载方法，沿追问链往回找（最近的一轮优先）
  const chain = p.chain && p.chain.length > 0 ? p.chain : [runId];
  const snapOfRun = (rid: string): any => (rid === runId ? inputSnapshot(run) : inputSnapshot(getRun(db, rid)));
  let picked: { kind: ReviewKind; skill: string } | null = null;
  let methodRun = runId;
  for (const rid of [...chain].reverse()) {
    const sk = rid === runId ? p.skill : typeof snapOfRun(rid)?.skill === "string" ? String(snapOfRun(rid).skill) : null;
    picked = reviewKindOf(db, rid, sk);
    if (picked) {
      methodRun = rid;
      break;
    }
  }
  if (!picked) return null;
  const followUp = chain.length > 1;
  // 主交付物排在复核对象最前（字数按主次分配）：律师指定方法的取任务快照里的，自由描述的先看点名要哪一份，再取助手加载的方法
  const methodSnap = snapOfRun(methodRun);
  const primary = typeof methodSnap?.skill_primary_output === "string" ? String(methodSnap.skill_primary_output) : primaryFileOf(db, runId, () => (ctx.deps.skillPrimaryOf ? loadedPrimaryOutput(db, methodRun, ctx.deps.skillPrimaryOf) : null));
  const targets = reviewTargets(ctx.deps, runId, run.matter_id, picked.kind, primary);
  if (!targets || targets.docs.length === 0) return null;
  const tz = ctx.deps.tokens;
  /** 代号还原成真名：只在本机比字用，不交给模型、不写进事件 */
  const real = (t: string): string => (tz ? tz.restore(run.matter_id, t).text : t);
  const deltaDeps = { db, blobs: ctx.deps.blobs, restore: tz ? (mid: string, text: string) => tz.restore(mid, text) : null };
  // 律师在任务页勾选复核意见后点“按勾选的意见修改”发起的追问（偏离 D-223）：律师已在环内、自己选了条目，
  // 这一轮不再全量复核、不再自动修改（否则一次点击会再串复核与修改轮两段模型）；其余追问照 D-184 复核
  if (inputSnapshot(run)?.review_apply === true) {
    const goal = String(inputSnapshot(run)?.goal ?? "");
    const before = chain.filter((rid) => rid !== runId);
    const left = notPicked(lastListed(db, before, (rid) => settledIn(ctx.deps, rid, run.matter_id)), pickedNos(goal), [...targets.docs, ...filesBefore(ctx.deps, run.matter_id, runId, chain)], editsOf(roundDelta(deltaDeps, runId, run.matter_id), handDelta(deltaDeps, runId, run.matter_id, chain[0]!)), real);
    appendEvent(ctx.deps, runId, attemptId, REVIEW_SEQ.skipped, "review.skipped", { kind: picked.kind, reason: "review_apply", items: left });
    return null;
  }
  // 交给复核人的文书、答复、文件清单和交回修改的意见，都是助手或复核人写的文字：只把事项里已经认得的姓名、机构换成代号，不再从这些文字里“认新名字”
  // （V16 第 41 批两轮真实回归：文书里的“被告应予返还”“应休”“应发”“曾根据”“权限”被当成新姓名换成代号，复核人看到一句读不通的话，
  // 报“无出处的自然人代号，必须改”，修改轮照改甚至删掉了实质内容）。真实姓名不会因此漏遮盖：助手只见过代号，文书里的真名都是导出时由已有代号还原的，
  // 事项的代号表里一定有；律师的委托与回答、材料原文在各自送出时照常识别新名字
  const tok = (texts: string[]) => (tz ? tz.tokenizeAll(run.matter_id, texts, { knownOnly: true }).map((r) => r.text) : texts.map((t) => replaceDirectIdentifiers(t).text));
  // 复核请求经出站闸门时整段只换已知名单（broker 调用带 knownOnly），所以律师写的与材料里的文字必须在这里先照常识别过：
  // - 委托原话（goalSent）与材料快照（snapshot）在助手开工前已照常识别（runAgentTask），律师的回答与退回计划的意见在 runs.answer / runs.decide 收到时已照常识别；
  // - 事项口径里的立场、法域是律师填的，在这里照常识别；
  // - 修改文书任务的原件（页眉页脚不在材料快照里）在这里照常识别一遍，原件里的姓名进代号表，清洁稿里的同一个名字才换得掉
  // - 律师已经定下的内容（争点页的决定、确认过的论点）：律师写的字，同样照常识别
  const decidedRaw = decidedText(ctx.deps, runId, run);
  // 律师在文书页、另一条追问里说过的：复核人只看这条追问链的话，会拿早就改了主意的旧选择来挑（V57 第九轮界面评审）
  const saidRaw = ((): SaidOnce[] => {
    try {
      return saidInOrder(db, run.matter_id, runId, chain, ctx.deps.workRecords?.(run, ["request.add", "request.status"]) ?? []);
    } catch {
      return [];
    }
  })();
  const laterRaw = saidElsewhere(saidRaw) ? saidLines(saidRaw) : "";
  const beforeRaw = saidLines(saidRaw.filter((x) => x.where !== "这一次说的"));
  const learned = tz ? tz.tokenizeAll(run.matter_id, [p.ctxM.stance, p.ctxM.jurisdiction, decidedRaw, laterRaw, beforeRaw, ...saidRaw.map((x) => x.text), ...targets.sources]).map((r) => r.text) : [p.ctxM.stance, p.ctxM.jurisdiction, decidedRaw, laterRaw, beforeRaw, ...saidRaw.map((x) => x.text)].map((t) => replaceDirectIdentifiers(t).text);
  // 安全评审 H2：找不到原件的修订稿、清洁稿、修改对照表——这几份不走“只换已知名单”：整段（连同文件名）先完整识别、写回代号表，
  // 下面再按已知名单替换时其中的姓名一定已是代号；记一条事件（只记份数），不静默
  if (targets.unlearned.length > 0) {
    const texts = targets.docs.filter((d) => targets.unlearned.includes(d.filename)).map((d) => d.text);
    if (tz) tz.tokenizeAll(run.matter_id, [...targets.unlearned, ...texts]);
    appendEvent(ctx.deps, runId, attemptId, REVIEW_SEQ.sourceUnread, "review.source_unread", { files: targets.unlearned.length, note: "复核对象里有源自原件的文书找不到原件：这几份按完整识别处理" });
  }
  const stanceSent = learned[0] ?? p.ctxM.stance;
  const jurisdictionSent = learned[1] ?? p.ctxM.jurisdiction;
  const laterSent = learned[3] ?? "";
  /** 这一次之前说过的几句（小改核对用：和这次说的不一样的，按这次的算） */
  const beforeSent = learned[4] ?? "";
  /** 律师后来说过的每一句（代号形态，按先后），和其中把哪个数改成了哪个数 */
  const saidSent: SaidOnce[] = saidRaw.map((x, i) => ({ ...x, text: learned[5 + i] ?? "" }));
  const changes = changesOver(saidSent.map((x) => x.text));
  const decidedSent = [learned[2] ?? "", laterSent ? `律师在这份文书上先后说过的（按时间排，最后一条是这一次说的；几条互相不一样、或者和前面的选择、委托不一样的，按后说的算）：\n${laterSent}` : ""].filter((x) => x.trim()).join("\n");

  // 金额勾稽时可作为数字出处的文字：委托原话、材料快照、律师在任务中的回答（都是代号形态，数字不受影响）
  // 第 58 批：确定性计算工具（诉讼费、单段利息、劳动补偿）返回的数也算出处，免得把工具算出的正确金额报成“找不到出处”
  const amountSources = (): string[] => [p.goalSent, ...p.snapshot.map((m) => m.text), ...mergeAnswerLines(ledgerAnswers(db, chain), chain.flatMap((rid) => agentClient.answered?.(rid) ?? [])), ...calcResultTexts(chain)];
  // 前几轮交过、这一轮没有重出的文件（代号形态）；读不出来的不影响复核
  let kept: ReviewDoc[] | undefined;
  const untouched = (): ReviewDoc[] => {
    if (kept || !followUp) return kept ?? [];
    try {
      const found = untouchedFiles(ctx.deps, { matterId: run.matter_id, runId }, chain);
      const t = tok(found.flatMap((d) => [d.filename, d.text]));
      kept = found.map((_, i) => ({ filename: t[2 * i]!, text: t[2 * i + 1]! }));
    } catch {
      kept = [];
    }
    return kept;
  };
  // 这一轮改了哪几处（两版比出来，代号形态）。o.before / o.after 见 round-delta.ts；首轮任务没有上一版，不比
  const delta = (o: { before?: string; after?: string } = {}): RoundDelta => {
    const d = roundDelta(deltaDeps, runId, run.matter_id, o);
    const all = [...d.places, ...d.computed];
    const t = tok([...all.flatMap((x) => [x.filename, x.at, x.before, x.after]), ...d.fresh, ...d.unread, ...d.files]);
    const n = all.length * 4;
    const sent: Place[] = all.map((x, i) => ({ ...x, filename: t[i * 4]!, at: t[i * 4 + 1]!, before: t[i * 4 + 2]!, after: t[i * 4 + 3]! }));
    const rest = t.slice(n);
    return { places: sent.filter((x) => !x.computed), computed: sent.filter((x) => x.computed), fresh: rest.slice(0, d.fresh.length), unread: rest.slice(d.fresh.length, d.fresh.length + d.unread.length), files: rest.slice(d.fresh.length + d.unread.length) };
  };
  // 复核开始那一刻的改动：之后改稿又动过的不算“律师叫改的”
  const startedAt = db.get<{ created_at: string }>(`SELECT created_at FROM run_events WHERE run_id = ? AND type = 'review.started' ORDER BY event_id LIMIT 1`, [runId])?.created_at;
  const asked: RoundDelta | null = followUp ? delta(startedAt ? { before: startedAt } : {}) : null;
  /** 这一轮动过的地方（连律师自己在文书页上改的）：原来写什么、现在写什么；代号形态 */
  const edits = (): Edits => {
    const hand = editsOf(handDelta(deltaDeps, runId, run.matter_id, chain[0]!));
    const sent = tok(hand.flatMap((e) => [e.file, e.was, e.wrote]));
    return [...editsOf(asked), ...hand.map((_, i) => ({ file: sent[i * 3]!, was: sent[i * 3 + 1]!, wrote: sent[i * 3 + 2]! }))];
  };
  const grounds = groundsMark(ctx.deps, run, chain);
  // 只核改过的几处，前提是别处前面整份核过、没有剩下的问题，这一轮律师也没有另外答过什么
  const saidNow = String(inputSnapshot(run)?.goal ?? "");
  const small = asked !== null && isSmallRound(asked, saidNow) && ledgerAnswers(db, [runId]).length === 0 && wholeReviewStands(deltaDeps, run, grounds);
  // 律师说了别的不动
  const limited = followUp && limitedScope(saidNow);
  return { ctx, run, runId, attemptId, identity, p, db, broker, agentClient, chain, picked, followUp, untouched, primary, targets, tok, real, stanceSent, jurisdictionSent, decidedSent, laterSent, beforeSent, saidSent, changes, amountSources, delta, asked, edits, grounds, small, limited, replyFixes: [] as ReplyFix[], beyond: [] as Place[], beyondUnclear: false };
}
export type ReviewRoom = NonNullable<ReturnType<typeof openReviewRoom>>;
