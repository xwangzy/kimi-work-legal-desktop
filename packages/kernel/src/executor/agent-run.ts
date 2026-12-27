/**
 * 助手任务（a1.agent_task）从头到尾：准备 → 跑 → 入库 → 收尾。
 *
 * 终态由助手宿主的完成记录裁定，逐一映射到任务终态；成果只取校验过 hash 的字节。
 * 文书一入库就落检查点：之后程序意外退出，重开时不重跑助手，从收尾里没做完的那一步接着做（出修订稿、写回、复核、改稿、回看各有检查点）。
 * 副作用工具调用走 outbox 与按任务的幂等键；上次尝试留下结果不明的调用时不盲目重跑，任务转人工对账。
 */
import { limitedScope } from "./review/scope.ts";
import type { KernelDb } from "../db.ts";
import { type KnowledgeSnapshot, knowledgePromptBlock } from "../services/kb-run.ts";
import { learnedPromptBlock } from "../services/learned.ts";
import { PACE_FAST_LINE } from "../services/intent.ts";
import { externalSteps } from "../services/external-steps.ts";
import { matterSide } from "../services/route-context.ts";
import { linksPromptBlock } from "../services/passage-links.ts";
import type { SkillSource } from "../skills-bundle.ts";
import type { LearnedSnapshot } from "../services/learned-api.ts";
import { rulesPromptBlock, type RulesSnapshot } from "../services/review-rules.ts";
import { prefsPromptLine } from "../services/writing-prefs.ts";
import { parseSweep, sweepMessages, sweepsFor } from "../services/premise-sweep.ts";
import { readAnswer } from "./read-answer.ts";
import { answeredCheck, notChecked, parseQuestionCheck, partlyChecked, QUESTION_CHECK_LIMIT_MS, questionCheckMessages, type QuestionNotes } from "../services/question-check.ts";
import { LOOK_LIMIT_MS, lookMessages, startLook } from "../services/second-look.ts";
import { splitSweep, halfBrief, withoutHalf, BRIEF_CUT, BRIEF_EFFORT, BRIEF_EVENT, SWEEP_CUT, BRIEF_LIMIT_MS, BRIEF_MAX_TOKENS, briefHanded, briefKindOf, briefMessages, briefText, matterGone, offerBrief, ruleHits, saveBrief, splitRules, startBrief } from "../services/argument-brief.ts";
import { outlineOpenItems } from "../services/argument-outlines.ts";
import { DomainError, RunStatus, TERMINAL_RUN_STATUSES, sha256Hex } from "@zr-legal/domain";
import { replaceDirectIdentifiers } from "@zr-legal/pseudonym";
import { agesLine, nicknameLegend, relationLegend } from "@zr-legal/tokenizer";
import { fileDay } from "./casefile.ts";
import { buildTimeline, timelineFacts } from "../services/facts-timeline.ts";
import { createXlsx } from "@zr-legal/docx-engine";
import { runCapabilities, runModeOf } from "../identity.ts";
import { errFields, slog } from "@zr-legal/safe-log";
import { ghostFileLines } from "../services/reply-files.ts";
import { LIVE_ARTIFACT, supersedeEarlierAttempts } from "../services/attempt-supersede.ts";
import { materialRepealedPromptLine } from "../services/material-repealed.ts";
import { onDemandMaterialsOf, REFERENCE_EVENT } from "../services/material-reads.ts";
import { followUpChain } from "../services/run-answers.ts";
import { saidLine, viewingLine, type Viewing } from "../services/matter-ask.ts";
import { methodLengthLine } from "../services/method-length.ts";
import { mustCheckForDraft, mustCheckOf } from "../services/must-check.ts";
import { lengthLine, type LengthTarget } from "../services/text-length.ts";
import { needsOf, needsPromptLine } from "../services/skill-needs.ts";
import { editedReviewTables } from "../services/review-tables.ts";
import { handEditedTables } from "../services/table-learning.ts";
import { WRITE_BACK_LINE } from "../services/write-back.ts";
import { ocrUncertainFooter, snapshotText, wantsRedlineStage, goalForReviewer, methodPromptLine, preflightOf, agentGoalPrompt, agentFollowUpPrompt, cancelledAskLine, followUpAddedLine, followUpEditLine, followUpReviewGoal } from "./prompt-text.ts";
import { replyWithoutLocalPaths, chainEditTargets, reviewLawLines } from "./review-material.ts";
import { remainingFor, agentFailureText, agentTimeoutText, deliveredBeforeDeadline, loadedPrimaryOutput, primaryDeliverableMissing, workspaceArtifactName, verifyOfficeArtifact, AGENT_STALL_MS } from "./outcome-text.ts";
import { leftLine, leftNote, referenceDocs } from "./reference-materials.ts";
import { broughtIn } from "../services/bring-materials.ts";
import { heldBack } from "../services/run-materials.ts";
import { effortIfSupported, kernelRouteOf, taskModelArgs, inputSnapshot, getRun, appendEvent, recordToolOperation, assertNotCancelled, assertAttemptHolds, withRole, loadMatter, matterCtxOf, registerArtifact, type RunRow, RunCancelled, type Ctx, runDocIds, mirrorAgentEvent, notifyAgentFailure, type ExecutorDeps } from "./run-context.ts";
import { runWriteBackStage, runRedlineStage, unwrittenRevisionLines, runUsedSkill } from "./agent-stages.ts";
import { runReviewStage } from "./review/stage.ts";
import { type MaterialSlice, sliceOf, stepLoadMaterials } from "./materials.ts";
import { stepSettle, NeedsReconciliation, RunTerminal, markTerminal } from "./run-end.ts";
import { watchTask, kernelStallMs, type TaskPoll, type TaskIdentity } from "./agent-task.ts";

/** 取消结果事件的账本序号（取消只发生在轮询未正常结束时，此时不会登记成果；与宿主事件段 10000+、成果段 69+ 不冲突）。 */
const AGENT_CANCEL_EVENT_SEQ = 88;
/**
 * 工作区产物被拒（外取引用等）的事件序号：独立占位（run_events 的 (run_id, seq) 唯一，INSERT OR IGNORE）——
 * 此前与 agent.outcome 同用 68，被唯一约束静默丢弃，时间线里永远看不到（第 4 批复核 B 范围外发现）。
 * 不用 69 起的成果序号段（成果数不定），也不用 10,000 起的过程事件镜像段。时间线按写入顺序展示，序号只需唯一。
 */
const AGENT_WORKSPACE_REJECTED_SEQ = 9_000;
/** 以外部核查为主、正文里已写全外部检索步骤（含没开通时怎么交代）的方法。 */
const EXTERNAL_LED: ReadonlySet<string> = new Set(["due-diligence", "legal-research-memo"]);
/** 主交付物缺失的事件序号（独立占位，不与成果段 69+、工作区被拒 9000、宿主事件 10000+ 冲突）。 */
const AGENT_PRIMARY_MISSING_SEQ = 9_001;
/** 到时限时主交付物已交出的事件序号（第 35 批）。 */
const AGENT_DEADLINE_DELIVERED_SEQ = 9_002;
/** 重新运行时上一次运行的文件已被取代的事件序号（第 44 批；独立占位，每次尝试另有偏移）。 */
const AGENT_EARLIER_SUPERSEDED_SEQ = 9_003;
/** 系统按已提交事实生成《事实时间线》的成果事件序号（V14 第 39 批；独立占位）。 */
const FACTS_TIMELINE_SEQ = 9_050;
/** 程序中途退出后接着收尾的事件序号（V57；每次尝试另有偏移）。 */
const AGENT_FINISH_RESUMED_SEQ = 9_004;

/**
 * A1 任务的总时长上限（含等待律师确认或回答；W1）。等待中超过总时长即“过期”。
 * 缺省不设固定工作时限（第 78 批）：真实尽调材料梳理（89 份、1.1 GB）正常也要跑很久，固定时限只会把它截断；失控由停滞判定、
 * 总时长、每单工具调用上限与额度预占兜住。本机配置 ZR_AGENT_WORK_LIMIT_MS 仍可设。
 * 运行令牌的有效期按此上限签发（活性仍由端点与闸门逐次向内核复核，任务终止即失效）。
 */
export const AGENT_WALL_MS = 8 * 60 * 60_000;
/** 停下改方向（V55 B2b）：按律师新的意思重写；已读过的材料不重读，分节交过的从头交。 */
const AGENT_REDIRECT_LINE = "【停下改方向】上一轮写到一半，律师看了已写好的部分后停下，要求按下面的意思改。已经读过的材料不用重读；文书从头按新的意思写（分节交的，第一次 part 写 first，此前交过的作废）；律师没提到的要求照上一轮。";
/**
 * “接着做”交给助手的话（第 78 批，断点续跑）：会话里已有上一轮读过的材料、工作清单与工作区里的半成品；不从头重做，
 * 已交出且可用的文件在其上继续（用 docx.edit_draft / xlsx.edit_cells），最后照原任务交出主交付物与最终答复。
 */
/** 界面上“接着做”固定送来的说明：停掉之后没有新要求、只是接着做的，不当成改方向重写（与 apps/desktop/src/lib/run-resume.ts 同一句开头）。 */
const RESUME_GOAL = "接着上一轮没做完的部分继续做";
export const AGENT_RESUME_LINE =
  "【接着做】上一轮在中途停了下来（卡住、超时或 AI 服务出错），任务没有完成。先看工作清单与已交出的文件，从停下的地方接着做：已经读过的材料不必重读，已交出且可用的文件在原文书上继续改，不要从头重写；最后照原任务的要求交出主交付物，并完整写出最终答复。";

interface AgentDraftCheckpoint {
  status: "succeeded" | "partial";
  reason: string | null;
  remaining: string[];
  artifacts: { artifact_version_id: string; sha256: string }[];
}

export async function runAgentScenario(ctx: Ctx, runId: string, attemptId: string, fence: number): Promise<void> {
  const run = getRun(ctx.deps.db, runId);
  const job = await prepareJob(ctx, run, runId, attemptId, fence);
  const earlier = storedDraft(job);
  if (earlier) return finishRun(job, earlier, true);
  const done = await runAgent(job);
  if (done) await finishRun(job, await storeDraft(job, done), false);
}

async function prepareJob(ctx: Ctx, run: RunRow, runId: string, attemptId: string, fence: number) {
  const { db } = ctx.deps;
  const goal = String(inputSnapshot(run)?.goal ?? "").slice(0, 8000);
  if (!goal) throw new DomainError("validation", "A1 任务需要 goal", 422);
  ctx.deps.guardPrompt?.(run, inputSnapshot(run));
  const ctxM = matterCtxOf(loadMatter(db, run.matter_id));
  // 律师从业务场景卡发起时指定的方法模板（发起时已核对为已安装的签名模板；模板正文由引擎从可信区加载）
  const skill = typeof inputSnapshot(run)?.skill === "string" ? String(inputSnapshot(run).skill) : null;
  // 卡片字段作为方法参数显式写出（v9.4 S1 §6.2 第 10 项）；参数值随整段提示词一起令牌化
  const skillArgs = skill && inputSnapshot(run)?.skill_args && typeof inputSnapshot(run).skill_args === "object" ? (inputSnapshot(run).skill_args as Record<string, string>) : null;
  const primaryOutput = skill && typeof inputSnapshot(run)?.skill_primary_output === "string" ? String(inputSnapshot(run).skill_primary_output) : null;
  const methodLine = methodPromptLine(skill, skillArgs, primaryOutput);
  // 本事项审查要点（发起时快照的那一版）与律师本人的写作偏好（v9.4 第 22 批，C1 #21、#29）：随整段提示词令牌化
  const rulesSnap = inputSnapshot(run)?.review_rules;
  const rulesBlock = rulesSnap && typeof rulesSnap === "object" && Array.isArray(rulesSnap.rules) ? rulesPromptBlock(rulesSnap as RulesSnapshot) : "";
  // V55 B3/C3/R-29：自己的方法、本案指示、办案要点、写法（发起时快照；随整段提示词换代号）
  const ls = inputSnapshot(run)?.learned as LearnedSnapshot | undefined;
  const learnedBlock = ls && Array.isArray(ls.items) ? learnedPromptBlock(ls.items, ls.instructions ?? [], ls.method ?? null) + linksPromptBlock(ls.links ?? []) : "";
  // V57（D-746）：律师勾的知识条目，当资料给，不当要求
  const kn = inputSnapshot(run)?.knowledge as KnowledgeSnapshot | undefined;
  const knowledgeBlock = kn && Array.isArray(kn.items) ? knowledgePromptBlock(kn) : "";
  const paceLine = inputSnapshot(run)?.pace === "fast" ? PACE_FAST_LINE : "";
  // V55 §4.2：方法前言声明要写回的（诉讼文书链路），任务说明里加固定一句；结束时内核再核对一次
  const writesBack = inputSnapshot(run)?.skill_writes === true;
  const needs = inputSnapshot(run)?.skill_needs;
  const needsLine = needsPromptLine(needsOf(db, run.matter_id, Array.isArray(needs) ? needs.map(String) : []));
  const recordLine = writesBack ? (ctx.deps.recordBlock?.({ matter_id: run.matter_id, tenant_id: run.tenant_id, run_id: runId }) ?? "") : "";
  const servedLine = ctx.deps.servedBlock?.({ matter_id: run.matter_id, tenant_id: run.tenant_id }) ?? "";
  // V55 恢复第 3、9 项：律师说话时正在看的那一项；目标篇幅
  const viewing = viewingLine(inputSnapshot(run)?.viewing as Viewing | undefined) + saidLine(inputSnapshot(run)?.said as { text?: unknown } | undefined);
  const target = (inputSnapshot(run)?.length_target ?? null) as LengthTarget | null;
  const ro0 = inputSnapshot(run)?.run_options as { mode?: unknown } | undefined;
  const lengthAsk = ro0?.mode === "chat" ? lengthLine(target, null) : lengthLine(target, null) || methodLengthLine(skill, target !== null);
  const prefsLine = `${viewing}${learnedBlock}${knowledgeBlock}${recordLine}${servedLine}${paceLine}${lengthAsk}${writesBack ? WRITE_BACK_LINE : ""}${needsLine}${prefsPromptLine(inputSnapshot(run)?.writing_prefs ?? null)}`;
  // 本次做法（V18 首轮 A3）：与宿主收到的“先出计划”同一来源（runOptionsOf：问答档一律不出计划，未给按不出计划）
  const ro = inputSnapshot(run)?.run_options as { mode?: unknown; plan_first?: unknown } | undefined;
  const chatOnly = ro?.mode === "chat";
  const planFirst = !chatOnly && ro?.plan_first === true;
  // 开工前已知（第 55 批 K1）：材料与事实数目由内核从库里算；追问不加（引擎已有上下文）
  const selectedIds: string[] = Array.isArray(inputSnapshot(run)?.document_version_ids) ? (inputSnapshot(run).document_version_ids as string[]) : [];
  const preflight = preflightOf(db, run.matter_id, selectedIds);
  // 负责人关掉了这个事项的外部检索：按没有外部数据库写，免得律师点了同意才被闸门拦下
  const searchOff = ctx.deps.searchOff?.({ matter_id: run.matter_id, tenant_id: run.tenant_id }) ?? false;
  const researchSources = chatOnly ? null : searchOff ? [] : (ctx.deps.researchSources?.() ?? null);
  const prodbSources = chatOnly ? null : searchOff ? [] : (ctx.deps.prodbSources?.() ?? null);
  const side = matterSide(db, run.matter_id, searchOff);
  // 关掉外部检索的走上面“没有”那条；这里只说“开通了、但这个事项的客户授权没列到它们”
  const lookupBlock = !searchOff && (researchSources?.length || prodbSources?.length) ? side.lookupBlock : null;
  // V56 D-493：方法声明的外部库里，这个事项现在能用的写成具体步骤；尽调、法规研究以外部核查为主，仍照方法正文
  const declared = (inputSnapshot(run)?.skill_sources ?? []) as SkillSource[];
  const external =
    chatOnly || !Array.isArray(declared) || !declared.some((d) => d.id !== "lawdb") || EXTERNAL_LED.has(skill ?? "")
      ? null
      : externalSteps(declared, { ...side, researchSources, prodbSources: prodbSources ?? [], lawdb: true, office: { ok: false, reason: null }, aiBlocked: null });
  const fullGoal = agentGoalPrompt({ ...ctxM, goal, methodLine, rulesBlock, prefsLine, planFirst, preflight, researchSources, prodbSources, lookupBlock, external });

  const materials = await ctx.step("load_materials", () => stepLoadMaterials(ctx, runId, attemptId));
  // Agent 工作区即令牌化视图（v9 第 02 篇 §8.4）：材料快照、文件名与目标都是事项令牌形态；代码在令牌数据上运行；
  // 出站闸门逐段复扫（幂等）。没有令牌存储时退回 v5 规则遮蔽
  // 材料快照写成文件由 Agent 按需读取（不内联进提示词），因此给全文；只有超大材料按上限截断，并在快照末尾写明，
  // 让模型知道后半部分未提供（不再静默截断：Kimi Code 集成核查 P0-2）
  const tz = ctx.deps.tokens;
  // 快照取解析全文（stepLoadMaterials 为工作流提示词只保留前 5 万字，检查点里也只有这部分；Agent 快照是文件，按全文给出——
  // 2026-10-13 复查发现此前快照实际仍被截在 5 万字，K3 的“上限 200 万字”并未生效）
  const fullText = (m: MaterialSlice): string => db.get<{ content: string }>(`SELECT content FROM parse_texts WHERE parse_version_id = ?`, [m.parse_version_id])?.content ?? m.text;
  const bodiesOf = (ms: readonly MaterialSlice[]): string[] => ms.map((m) => snapshotText(fullText(m)) + ocrUncertainFooter(db, m.parse_version_id));
  const viewOf = (ms: readonly MaterialSlice[], texts: readonly string[]): { filename: string; text: string }[] => {
    tz?.learnAliases(run.matter_id, texts, run.created_by);
    if (!tz) return ms.map((m, i) => ({ filename: withRole(db, m.document_version_id, m.filename), text: replaceDirectIdentifiers(texts[i]!).text }));
    const parts = tz.tokenizeAll(run.matter_id, [...ms.map((m) => m.filename), ...texts]);
    return ms.map((m, i) => ({ filename: withRole(db, m.document_version_id, parts[i]!.text), text: parts[ms.length + i]!.text }));
  };
  const bodies = bodiesOf(materials);
  const snapshot = viewOf(materials, bodies);
  const mine = tz ? [...handEditedTables(ctx.deps, run.matter_id), ...editedReviewTables(db, run.matter_id)] : [];
  if (mine.length > 0) tz!.tokenizeAll(run.matter_id, mine);
  // 没勾材料时，推演与复核对照本事项的现行材料（V56 第十一轮界面评审 V1）；助手自己仍按需读取
  const reference = (runIds: readonly string[]): { materials: { filename: string; text: string }[]; left: string[]; used: number } => {
    if (runDocIds(run).length > 0) {
      // 做到一半律师又带进来的（V57）：推演、提问核对、复核都要看得到
      const more = broughtIn(db, runId).flatMap((id) => sliceOf(db, run.matter_id, id) ?? []);
      return { materials: more.length > 0 ? [...snapshot, ...viewOf(more, bodiesOf(more))] : snapshot, left: [], used: snapshot.length + more.length };
    }
    const every = referenceDocs(db, run.matter_id, runIds);
    // 中途放进来、还没核对姓名的：助手读不到，复核和推演也一样不给（隐私第十四轮 M2）
    const held = heldBack(db, tz, run.matter_id, runId);
    const ids = every.ids.filter((id) => !held.has(id));
    const left = [...every.left, ...every.ids.filter((id) => held.has(id))];
    // 记下这一次对照了哪几份：移除材料时，用过它的成果才标得出来（隐私第七轮 S4）
    if (ids.length > 0) appendEvent(ctx.deps, runId, attemptId, runIds.length > 0 ? 44 : 43, REFERENCE_EVENT, { ids });
    const read = ids.flatMap((id) => sliceOf(db, run.matter_id, id) ?? []);
    const got = new Set(read.map((m) => m.document_version_id));
    const rest = [...ids.filter((id) => !got.has(id)), ...left].flatMap((id) => db.get<{ id: string; filename: string }>(`SELECT document_version_id AS id, filename FROM document_versions WHERE document_version_id = ?`, [id]) ?? []);
    const names = rest.map((r) => r.filename);
    const said = rest.map((r) => held.get(r.id) ?? r.filename);
    const shown = tz ? tz.tokenizeAll(run.matter_id, said).map((r) => r.text) : said.map((n) => replaceDirectIdentifiers(n).text);
    return { materials: [...viewOf(read, bodiesOf(read)), ...leftNote(shown)], left: names, used: read.length };
  };
  // 追问（集成核查 P1-1）：在上一次运行的会话上继续，引擎已有完整上下文，只送律师的追问与一句边界提醒
  const continueSession = typeof inputSnapshot(run)?.continue_session_id === "string" ? String(inputSnapshot(run).continue_session_id) : null;
  // 第 78 批“接着做”：上一轮卡住、超时或中途失败，在原会话上把没做完的做完（不是新的追问）
  const resuming = !!continueSession && inputSnapshot(run)?.resume === true;
  // V55 B2b：律师停下来改方向的（上一轮是取消的），不是“从停下的地方继续”，而是按新的意思重写
  const redirected = resuming && db.get<{ status: string }>(`SELECT status FROM runs WHERE run_id = ?`, [String(inputSnapshot(run)?.followup_of ?? "")])?.status === "cancelled" && !goal.startsWith(RESUME_GOAL);
  const cancelledRaw = continueSession ? cancelledAskLine(cancelledAsks(db, run.matter_id, runId, continueSession)) : "";
  const cancelledLine = cancelledRaw ? (tz ? tz.tokenize(run.matter_id, cancelledRaw).text : replaceDirectIdentifiers(cancelledRaw).text) : "";
  const promptText = continueSession ? `${cancelledLine}${resuming ? `${redirected ? AGENT_REDIRECT_LINE : AGENT_RESUME_LINE}\n` : ""}${viewing}${learnedBlock}${servedLine}${agentFollowUpPrompt(goal, methodLine, materials.length > 0, limitedScope(goal))}${lengthAsk ? `\n${lengthAsk.trim()}` : ""}` : fullGoal;
  // 追问补勾的材料（发起时由内核比对上一轮的勾选得出）：点名告诉模型哪几份是新增的，用快照里的文件名（与宿主列出的清单一致）
  const addedIds = new Set<string>(continueSession && Array.isArray(inputSnapshot(run)?.followup_added_document_version_ids) ? (inputSnapshot(run).followup_added_document_version_ids as string[]) : []);
  const addedLine = followUpAddedLine(materials.flatMap((m, i) => (addedIds.has(m.document_version_id) ? [snapshot[i]!.filename] : [])));
  // 追问可以在此前各轮的文件上直接改（偏离 D-185）：列出文件与成果编号，不靠会话记忆找（文件名是助手起的：只换已知名单）
  const chain = continueSession ? followUpChain(db, runId) : [runId];
  const editLineRaw = continueSession ? followUpEditLine(chainEditTargets(db, chain.slice(0, -1), run.matter_id)) : "";
  const editLine = editLineRaw ? (tz ? tz.tokenizeAll(run.matter_id, [editLineRaw], { knownOnly: true })[0]!.text : replaceDirectIdentifiers(editLineRaw).text) : "";
  // V32：材料里引用的已废止规定（法规名称与条号，不含当事人信息）——请起草方核对据此提出的主张的现行效力
  const repealedLine = continueSession ? "" : materialRepealedPromptLine(bodies, ctxM.asOf).trimEnd();
  const goalTokenized = `${tz ? tz.tokenize(run.matter_id, promptText).text : promptText}${addedLine ? `\n${addedLine}` : ""}${editLine ? `\n${editLine}` : ""}${repealedLine ? `\n${repealedLine}` : ""}`;
  // 称呼代号说明（V13 第 38 批）：“周总”与“周启明”各有代号，本事项只有一位同姓自然人时提示可能是同一人（只写代号）
  // 关联线索（第 58 批 D-241）：同姓且名字只差一字的两位自然人（本机比对明文，只写代号）
  // 没勾材料的，助手自己去读：年龄按本事项现行材料里出现的出生日期算。追问时引擎已有上一轮的，只补这一轮新出现的
  const readable = snapshot.length > 0 || continueSession || chatOnly ? snapshot : reference([]).materials;
  const legendTexts = [goalTokenized, ...readable.map((m) => m.text)];
  const names = tz ? `${nicknameLegend(tz.table(run.matter_id), legendTexts)}${relationLegend(tz.table(run.matter_id), legendTexts)}` : "";
  const ages = tz ? agesLine(tz.table(run.matter_id), [goalTokenized, ...readable.map((m) => m.text)], ctxM.asOf) : "";
  const legend = [names, ages].filter(Boolean).join("\n");
  const goalSent = legend ? `${goalTokenized}\n${legend}` : goalTokenized;
  // 这类事情必查的规定（V57 D-821）：不调模型，随委托一起给；只问一句的、求快的、接着原会话的不给
  const must =
    chatOnly || continueSession || inputSnapshot(run)?.pace === "fast"
      ? ""
      : mustCheckForDraft(mustCheckOf(`${goal}\n${filledIn(skillArgs)}`, readable, (points) => reviewLawLines(ctx.deps.lawdb, points, ctxM.asOf)));
  // 运行意图 → 工具用途（审查 R-09；复审 N-03）：由任务记录（场景）派生，与端点使用同一来源
  const { purpose, fx } = runCapabilities(run.scenario, runModeOf(run.input_snapshot));
  return {
    ctx, db, run, runId, attemptId, goal, ctxM, skill, skillArgs, primaryOutput, writesBack, rulesBlock, chatOnly, materials, snapshot, reference, continueSession, chain, addedIds, goalSent, must, legend, purpose, fx,
    identity: { tid: run.tenant_id, uid: run.created_by, mid: run.matter_id, rid: runId, aid: attemptId, fence } satisfies TaskIdentity,
    // 第 78 批：缺省不设固定工作时限（只有本机配置了才有）；停滞判定与总时长兜住失控
    timeoutMs: ctx.deps.agentWorkLimitMs ?? null,
    stallMs: ctx.deps.agentStallMs ?? AGENT_STALL_MS,
    wallMs: ctx.deps.agentWallMs ?? AGENT_WALL_MS,
  };
}
type Job = Awaited<ReturnType<typeof prepareJob>>;

/**
 * 起草前单独想的那一两次请求（说理参考 services/argument-brief.ts、前提反查 services/premise-sweep.ts）：
 * 与独立复核同一条出站路径、同一口径（各部分在调用前已是代号形态）。
 */
const THINK: Record<"argument_brief" | "premise_sweep" | "question_check" | "second_look", { id: string; note: string; limit: number; ok?: (text: string) => boolean; effort?: "low" }> = {
  argument_brief: { id: "brief", note: "起草前先想一遍：只含委托原话与材料快照（代号形态）", limit: BRIEF_LIMIT_MS },
  premise_sweep: { id: "sweep", note: "起草前把材料逐句对每一项的前提：只含委托原话与材料快照（代号形态）", limit: BRIEF_LIMIT_MS },
  second_look: { id: "look", note: "起草的同时不看推演单独列一遍要紧的几样：只含委托原话与材料快照（代号形态）", limit: LOOK_LIMIT_MS },
  // 律师正等着看题：想得多，上游一慢就到点落空（三件新案里两件）；少想一档，74 秒内答出，该提的两处都提了
  question_check: { id: "question", note: "提问给律师看之前对一遍材料：只含委托原话、律师先前的答复、这几道题与材料快照（代号形态）", limit: QUESTION_CHECK_LIMIT_MS, ok: answeredCheck, effort: "low" },
};
/** cut：到点停下，只留了已经写出来的整行。 */
type Thought = { text: string; cut: boolean };
async function thinkAhead(deps: ExecutorDeps, run: RunRow, runId: string, attemptId: string, name: keyof typeof THINK, messages: { role: "system" | "user"; content: string }[], nth = ""): Promise<Thought> {
  const route = kernelRouteOf(deps, runId, attemptId, name);
  const ac = new AbortController();
  let why: "late" | "cancelled" | null = null;
  const stop = (w: "late" | "cancelled"): void => {
    why ??= w;
    ac.abort();
  };
  const timer = setTimeout(() => stop("late"), THINK[name].limit);
  const watch = setInterval(() => {
    // 任务已经结束、事项已经删除的，想出来也没有人用：停下（隐私第七轮 S2）
    if (TERMINAL_RUN_STATUSES.includes(getRun(deps.db, runId).status as RunStatus) || matterGone(deps.db, run.matter_id)) stop("cancelled");
  }, 2_000);
  let ok = false;
  try {
    const s = await deps.broker.chatStream({
      matter: loadMatter(deps.db, run.matter_id),
      task: { tid: run.tenant_id, uid: run.created_by, mid: run.matter_id, rid: runId, aid: attemptId },
      route,
      messages,
      ...(effortIfSupported(deps, route, THINK[name].effort ?? BRIEF_EFFORT) ? { effort: THINK[name].effort ?? BRIEF_EFFORT } : {}),
      maxTokens: BRIEF_MAX_TOKENS,
      clientIdempotencyId: `${THINK[name].id}_${runId}_${attemptId}${nth}`,
      signal: ac.signal,
      knownOnly: true,
      note: THINK[name].note,
    });
    const text = await readAnswer(s.chunks, () => why);
    await s.finalize().catch(() => undefined);
    ok = text !== "" && THINK[name].ok?.(text) !== false;
    return { text, cut: why === "late" };
  } finally {
    // 只写出一部分的，留痕写明没写完（隐私第六轮 G1、G2）
    recordToolOperation(deps.db, runId, attemptId, "model", name, { route }, ok ? "succeeded" : "failed", ok && why === "late" ? "partial:time_limit" : null);
    clearTimeout(timer);
    clearInterval(watch);
  }
}

const NOTHING: Thought = { text: "", cut: false };

/** 打字发起的任务，委托至少这么多字才先想一遍。 */
const GOAL_WORTH_THINKING = 30;
/**
 * 起草的同时，另外请模型把说理想一遍、把材料逐句对一遍前提；想好了随工具返回交给助手。返回这个方法要不要想。
 * 律师直接打字说事、没有点方法卡片的，开工时还不知道是哪种文书：等助手加载方法时再想（V57，D-892）。
 * 原来只认卡片指定的方法，打字发起的任务这一步从来没有跑过，V57 的新案全是这样。
 */
function thinkFirst(job: Job, skill: string | null): boolean {
  const { ctx, db, run, runId, attemptId, goal, ctxM, snapshot, reference, continueSession, legend } = job;
  const tz = ctx.deps.tokens;
  // 立场、法域是律师填的原文：先换成代号再发（与独立复核同一口径）
  const own = (t: string): string => (tz ? tz.tokenizeAll(run.matter_id, [t])[0]!.text : replaceDirectIdentifiers(t).text);
  // 中断后自动重来的：上一次已经想好的照用，不再花一次钱
  const briefKind = briefKindOf(skill ?? "");
  const sweeps = sweepsFor(skill ?? "");
  if (!briefKind && !sweeps) return false;
  // 会自己读 issues.get、outline.get 的由助手读；其余随工具返回交一次
  const handed = briefHanded(skill ?? "");
  if (handed && briefText(db, runId)) offerBrief(runId);
  const worth = !continueSession && !!ctx.deps.argumentBrief && inputSnapshot(run)?.pace !== "fast" && (snapshot.some((m) => m.text.trim().length > 0) || (runDocIds(run).length === 0 && onDemandMaterialsOf(db, run.matter_id).total > 0));
  // 推演先想错的，起草和后面的核对都跟着错：另外不看推演单独列一遍，复核时拿来对成品（V57 第十四轮律师评审）
  if (worth && briefKind && ctx.deps.independentReview !== false) {
    const look = lookMessages({ goal: `${own(goal)}${legend ? `\n${legend}` : ""}`, materials: reference([]).materials, orders: [], stance: own(ctxM.stance), asOf: ctxM.asOf });
    if (look) startLook(db, { runId, matterId: run.matter_id, documentVersionIds: runDocIds(run) }, async () => (await thinkAhead(ctx.deps, run, runId, attemptId, "second_look", look)).text);
  }
  if (worth && !(briefText(db, runId) && !halfBrief(briefText(db, runId)!)))
    startBrief(runId, async (early) => {
      const before = reference([]).materials;
      const p = { stance: own(ctxM.stance), jurisdiction: own(ctxM.jurisdiction), asOf: ctxM.asOf, goal: `${own(goal)}${legend ? `\n${legend}` : ""}`, materials: before };
      const sweepAsk = sweeps ? sweepMessages(p) : null;
      const sweptOf = (t: Thought): { sweep: readonly string[]; queries: readonly string[] } => {
        const got = parseSweep(t.text, before);
        return { sweep: got.lines.length > 0 && t.cut ? [...got.lines, SWEEP_CUT] : got.lines, queries: got.queries };
      };
      let left = 2;
      const [notes, swept] = await Promise.all([
        (briefKind ? thinkAhead(ctx.deps, run, runId, attemptId, "argument_brief", briefMessages(p, briefKind)).catch(() => NOTHING) : Promise.resolve(NOTHING)).then((t) => {
          if (--left > 0 && sweepAsk && t.text) early({ ...t, sweep: [], queries: [] });
          return t;
        }),
        (sweepAsk ? thinkAhead(ctx.deps, run, runId, attemptId, "premise_sweep", sweepAsk).catch(() => NOTHING) : Promise.resolve(NOTHING)).then((t) => {
          if (--left > 0 && briefKind && t.text) early({ text: "", ...sweptOf(t) });
          return t;
        }),
      ]);
      return { ...notes, ...sweptOf(swept) };
    }, (text) => {
      const last = briefText(db, runId);
      // 正文只存本机的表；事件里只记有多长（事件会同步给同事、抹不掉）
      if (!saveBrief(db, runId, run.matter_id, runDocIds(run), text) || (last !== null && withoutHalf(last) === text)) return;
      if (handed) offerBrief(runId);
      const rules = splitRules(text).rules;
      const premises = (splitSweep(text).sweep.match(/^\d+\. /gm) ?? []).length;
      const about = halfBrief(text) && premises ? "premise" : briefKind === "opinion" || briefKind === "contract" ? briefKind : briefKind ? null : "premise";
      // 先好的一半和写全的各记一条：同一个序号写第二次会被丢掉
      appendEvent(ctx.deps, runId, attemptId, halfBrief(text) ? 41 : 42, BRIEF_EVENT, { chars: text.length, ...(text.includes(BRIEF_CUT) ? { cut: true } : {}), ...(about ? { about } : {}), ...(premises ? { premises } : {}), ...(rules ? { rules: (rules.match(/^【/gm) ?? []).length } : {}) });
    }, (queries) => {
      const asOf = /^\d{4}-\d{2}-\d{2}$/.test(ctxM.asOf) ? ctxM.asOf : undefined;
      const hits = ruleHits(queries, (q) => ctx.deps.lawdb.searchArticles(q, 4, asOf), (law, article) => ctx.deps.lawdb.articlesCiting(law, article, 2, asOf));
      return reviewLawLines(ctx.deps.lawdb, hits.map((h) => ({ law: h.law, article: h.article })), ctxM.asOf);
    });
  return true;
}

/** 助手提问时先对一遍材料（D-918）：题目没说的不利原句、顺带说定的安排。随便问问、快速出稿的不加这一步。 */
function questionNotes(job: Job): { questionNotes?: (questions: readonly unknown[]) => Promise<ReadonlyMap<number, QuestionNotes>> } {
  const { ctx, run, runId, attemptId, reference, chatOnly, chain } = job;
  if (chatOnly || inputSnapshot(run)?.pace === "fast") return {};
  let nth = 0;
  return {
    questionNotes: async (questions) => {
      const materials = reference([]).materials;
      const messages = questionCheckMessages({ questions, goal: lawyerWords(job), answers: chain.flatMap((rid) => ctx.deps.agentClient.answered?.(rid) ?? []), materials });
      if (!messages) return new Map();
      const { text, cut } = await thinkAhead(ctx.deps, run, runId, attemptId, "question_check", messages, `_${++nth}`);
      if (!answeredCheck(text)) return notChecked();
      const notes = parseQuestionCheck(text, { questions, materials });
      return cut ? partlyChecked(notes) : notes;
    },
  };
}

/** 跑助手，直到它交出成果；到时限时主交付物已经交出的，在这里按部分完成结掉，返回 null。 */
async function runAgent(job: Job): Promise<{ poll: TaskPoll; taskId: string } | null> {
  const { ctx, db, run, runId, attemptId, identity, skill, timeoutMs, stallMs, wallMs } = job;
  // 上次尝试留下结果不明的副作用调用 → 不重跑 Agent
  assertNoUnresolved(db, runId);

  // 重新运行（或崩溃恢复）要从头重跑 Agent（第 44 批）：上一次运行登记的草稿成果标成“已被取代”、旧提纲撤回、Agent 之后各步的检查点清掉——
  // 这一次会重新问律师、重新定计划，成果、复核与修改轮只认这一次的文件。第一次运行时什么都没有，不记事件
  const superseded = supersedeEarlierAttempts(db, runId);
  if (superseded.files.length > 0 || superseded.kept.length > 0 || superseded.outlines > 0) {
    appendEvent(ctx.deps, runId, attemptId, AGENT_EARLIER_SUPERSEDED_SEQ, "run.earlier_superseded", {
      files: superseded.files.map((f) => f.filename).slice(0, 50),
      count: superseded.files.length,
      kept: superseded.kept.map((f) => ({ filename: f.filename, status: f.status })).slice(0, 20),
      outlines: superseded.outlines,
    });
  }

  assertNotCancelled(db, runId);
  const taskId = await ctx.deps.agentClient.start(identity, { goal: job.must ? `${job.goalSent}\n${job.must}` : job.goalSent, materials: job.snapshot, ...(timeoutMs ? { timeout_ms: timeoutMs } : {}), stall_ms: stallMs, wall_ms: wallMs, purpose: job.purpose, fx: job.fx, ...(job.continueSession ? { continue_session_id: job.continueSession } : {}), ...taskModelArgs(ctx.deps, runId) }, questionNotes(job));
  appendEvent(ctx.deps, runId, attemptId, 40, "agent.task_started", { agent_task_id: taskId, attempt_id: attemptId });
  let thought = job.chatOnly || thinkFirst(job, skill);

  const cap = wallMs >= 3_600_000 ? `${Math.round(wallMs / 3_600_000)} 小时` : `${Math.round(wallMs / 1000)} 秒`;
  const overWait = new RunTerminal("expired", `等待律师确认或回答的任务总时长超过上限（${cap}）：已过期（可重新发起）`);
  let mirrorSeq = 41;
  const w = await watchTask(ctx, runId, identity, taskId, {
    limitMs: timeoutMs,
    // 宿主按同一工作时限自判超时并上报终态；内核再等时限的 1/10（5～60 秒）仍没收到才判超时
    graceMs: Math.min(60_000, Math.max(5_000, Math.round((timeoutMs ?? 0) / 10))),
    wallMs,
    stallMs: kernelStallMs(stallMs),
    why: "run ended abnormally",
    onEvent: (ev) => {
      // W1 执行态时间线（第 03 篇 §4.3）：kap 宿主的工具调用、确认、提问与执行域事件按宿主序号镜像到事项账本（独立序号段 10000+，
      // 不与工作流固定序号冲突；载荷只保留时间线需要的字段，均为令牌形态）
      const mirrored = mirrorAgentEvent(ctx.deps, runId, attemptId, 10_000 + ev.seq, ev);
      // 一两句话的小事（“列一份三行的清单”）不为它多想一遍
      if (!thought && !skill && ev.type === "agent.skill" && typeof ev.payload?.skill === "string" && job.goal.trim().length >= GOAL_WORTH_THINKING) thought = thinkFirst(job, ev.payload.skill);
      if (mirrored) return;
      // 只镜像关键事件（引擎细节事件留 agent 宿主，可按需拉取）
      if (["agent.ready", "agent.approval", "agent.error", "agent.timeout", "agent.exited"].includes(ev.type) && mirrorSeq < 68) {
        appendEvent(ctx.deps, runId, attemptId, mirrorSeq++, `agent.${ev.type.replace(/^agent\./, "")}`, ev.payload);
      }
    },
    // 先落终态（等待 → 过期，状态机允许），再取消宿主：宿主取消时的“离开等待”不得把终态改回运行中，
    // 否则状态机不允许运行中 → 过期，任务会停在运行中、重启后被当作中断重跑（复核 S5-B17）
    beforeStop: async (end) => {
      if (end.end === "wall" && end.waiting) await markTerminal(ctx.deps, runId, "expired", overWait);
    },
    // 取消结果直接写入事项账本（复核 B4-B07）：宿主未停住时律师与审计只看到“已取消”。
    // 强制取消也失败 = 本机任务可能仍在运行（律师层提示）；经强制取消才停住 = 处理细节
    onStopped: (c) => {
      if (!c || (c.confirmed && !c.forced)) return;
      appendEvent(ctx.deps, runId, attemptId, AGENT_CANCEL_EVENT_SEQ, c.confirmed ? "agent.cancel_forced" : "agent.cancel_unconfirmed", {
        agent_task_id: taskId,
        forced: c.forced,
        cause: typeof c.cause === "string" ? c.cause.slice(0, 40) : null,
        error: typeof c.error === "string" ? c.error.slice(0, 300) : null,
      });
    },
  });
  if (w.end === "wall" && w.waiting) throw overWait;
  // 案卷整理：事实已入库而助手没交时间线表的，由系统生成（不论是否按时收尾；V14 第 39 批）
  if (w.poll?.status !== "cancelled") await ensureFactsTimeline(ctx, run, runId, attemptId, skill);
  if (!w.poll) {
    // 内核兜底判超时（宿主没按时上报终态）同样先看主交付物是否已交出
    if (await settleDelivered(job, "kernel_deadline")) return null;
    throw new RunTerminal(
      "timed_out",
      w.end === "stalled"
        ? agentTimeoutText("run_stalled", { stallMs: kernelStallMs(stallMs) })
        : w.end === "wall"
          ? `Agent 任务总时长超过上限（${cap}）仍未收尾`
          : // 给律师看的说明（V10 真实走查 V17：原先写“宿主未在时限内上报终态”，律师看不懂、不知道下一步）
            "到了工作时限仍没有做完（等你确认或回答的时间不计在内），这次没有交出文书。可以在本页重新发起；多次出现时，可能是 AI 服务响应慢，稍后再试",
    );
  }
  const { poll } = w;
  appendEvent(ctx.deps, runId, attemptId, 68, "agent.outcome", {
    status: poll.status,
    reason: poll.reason,
    remaining: remainingFor(poll.status, poll.reason),
    artifacts: poll.artifacts.map((a) => ({ kind: a.kind, filename: a.filename, sha256: a.sha256, bytes: a.bytes.length })),
    error: poll.error,
  });
  switch (poll.status) {
    case "succeeded":
    case "partial":
      return { poll, taskId };
    case "cancelled":
      throw new RunCancelled();
    case "timed_out":
      if (await settleDelivered(job, poll.reason)) return null;
      throw new RunTerminal("timed_out", agentTimeoutText(poll.reason, { limitMs: timeoutMs, stallMs }));
    case "expired":
      throw new RunTerminal("expired", `Agent 任务过期（${poll.reason ?? "expired"}）`);
    default:
      notifyAgentFailure(ctx.deps, poll.error);
      throw new DomainError("internal", agentFailureText(poll.reason, poll.error), 502);
  }
}

/** 这次任务应当交出的主文书。律师选了“直接答，不出文件”的没有（V56 第六轮界面评审 Q8：答完却标“部分完成：没有交出《计算明细》”）。 */
function expectedPrimary({ ctx, db, runId, skill, primaryOutput, chatOnly }: Job): string | null {
  return chatOnly ? null : (primaryOutput ?? (!skill && ctx.deps.skillPrimaryOf ? loadedPrimaryOutput(db, runId, ctx.deps.skillPrimaryOf) : null));
}

/** 到工作时限时主交付物已交出（第 35 批真实走查 N1：《股权转让协议》已交出 5 版，任务仍记“已超时、需要重试”）→ 按部分完成结算。 */
async function settleDelivered(job: Job, reason: string | null): Promise<boolean> {
  const { ctx, db, runId, attemptId } = job;
  const delivered = deliveredBeforeDeadline(db, runId, expectedPrimary(job), job.timeoutMs, reason);
  if (!delivered) return false;
  assertNoUnresolved(db, runId);
  appendEvent(ctx.deps, runId, attemptId, AGENT_DEADLINE_DELIVERED_SEQ, "agent.deadline_delivered", { files: delivered.files, reason });
  await ctx.step("settle", () => stepSettle(ctx, runId, attemptId, RunStatus.partial, [delivered.note]));
  return true;
}

/** 成果入库。成果行与检查点在同一事务里：有检查点就一定有成果。 */
function storeDraft({ ctx, db, run, runId, attemptId }: Job, { poll, taskId }: { poll: TaskPoll; taskId: string }): Promise<AgentDraftCheckpoint> {
  const outcomeStatus = poll.status as "succeeded" | "partial";
  const remaining = remainingFor(poll.status, poll.reason);
  return ctx.step("agent_store_draft", async (): Promise<AgentDraftCheckpoint> => {
    assertNotCancelled(db, runId);
    // 先写内容寻址块（幂等，非事务）；再在同一事务里登记成果行与检查点（审查 R-04：成果入库与终态记录原子）
    // 工作区产物（核查 P0-1）：Office 文件先做外取引用复核，不过关的不登记（不让一份文件拖垮整个任务），在时间线说明
    const rejected: { filename: string; reason: string }[] = [];
    const accepted = poll.artifacts.filter((a) => {
      if (a.kind !== "workspace_file") return true;
      try {
        verifyOfficeArtifact(a.filename, () => Buffer.from(a.bytes));
        return true;
      } catch (e) {
        rejected.push({ filename: a.filename, reason: (e as Error).message.slice(0, 200) });
        return false;
      }
    });
    const blobsStored = accepted.map((a) => {
      const buf = Buffer.from(a.bytes);
      if (sha256Hex(buf) !== a.sha256) throw new DomainError("internal", "成果 hash 与完成记录不一致（F5）", 502);
      return { a, stored: ctx.deps.blobs.put(replyWithoutLocalPaths(a.kind, buf), run.matter_id) };
    });
    if (rejected.length) appendEvent(ctx.deps, runId, attemptId, AGENT_WORKSPACE_REJECTED_SEQ, "agent.workspace_rejected", { files: rejected });
    return db.tx(() => {
      assertAttemptHolds(db, runId, attemptId);
      let seq = 69;
      const artifacts: AgentDraftCheckpoint["artifacts"] = [];
      for (const { a, stored } of blobsStored) {
        const isFile = a.kind === "workspace_file";
        const artifactVersionId = registerArtifact(ctx, run, runId, attemptId, {
          kind: isFile ? "a1_workspace_file" : outcomeStatus === "partial" ? "a1_agent_draft_partial" : "a1_agent_draft",
          // 起草前论点没经律师确认就从工作区或最终回复产出的（复核 Q2-03）：标未决项，签发前须处理
          open_items: outlineOpenItems(db, runId),
          filename: isFile ? workspaceArtifactName(a.filename) : `草稿-${fileDay()}${outcomeStatus === "partial" ? "-部分完成" : ""}.md`,
          sha256: stored.sha256,
          storage_uri: stored.storage_uri,
          manifest: {
            agent_task_id: taskId,
            agent_artifact_kind: a.kind,
            ...(isFile ? { workspace_path: a.filename } : {}),
            outcome: outcomeStatus,
            outcome_reason: poll.reason,
            remaining,
            note: "A1 产物状态只能是草稿；进入复核流前不得交付",
            budget_cap: 60,
          },
        }, seq++);
        artifacts.push({ artifact_version_id: artifactVersionId, sha256: stored.sha256 });
      }
      const ck: AgentDraftCheckpoint = { status: outcomeStatus, reason: poll.reason, remaining, artifacts };
      db.run(`INSERT OR REPLACE INTO step_checkpoints (run_id, step_name, attempt_id, result_json, created_at) VALUES (?,?,?,?,?)`, [
        runId,
        "agent_store_draft",
        attemptId,
        JSON.stringify(ck),
        new Date().toISOString(),
      ]);
      return ck;
    });
  });
}

/**
 * 上一次已经入库的成果（之后程序意外退出，或副作用对账后重试）；没有返回 null。
 * 检查点缺失、损坏或和成果对不上（行不存在、hash 不符）→ 不默认成功，转人工对账（审查 R-04）。
 */
function storedDraft({ db, run, runId }: Job): AgentDraftCheckpoint | null {
  const stored = db.get<{ result_json: string | null }>(`SELECT result_json FROM step_checkpoints WHERE run_id = ? AND step_name = 'agent_store_draft'`, [runId]);
  if (!stored) return null;
  let ck: AgentDraftCheckpoint | null = null;
  try {
    ck = stored.result_json ? (JSON.parse(stored.result_json) as AgentDraftCheckpoint) : null;
  } catch {
    ck = null;
  }
  const intact =
    (ck?.status === "succeeded" || ck?.status === "partial") &&
    Array.isArray(ck.artifacts) &&
    ck.artifacts.length > 0 &&
    ck.artifacts.every((a) => db.get<{ sha256: string }>(`SELECT sha256 FROM artifact_versions WHERE artifact_version_id = ? AND matter_id = ?`, [a.artifact_version_id, run.matter_id])?.sha256 === a.sha256);
  if (!ck || !intact) throw new NeedsReconciliation("成果检查点缺失或与已入库成果不一致：不默认成功，转人工对账");
  return ck;
}

/** F6：存在结果不明的副作用调用 → 不重跑、不结算，转人工对账（审查 R-07：避免“提示结果不明而任务照常成功”）。 */
function assertNoUnresolved(db: KernelDb, runId: string): void {
  const unresolved = db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM tool_operations WHERE run_id = ? AND status IN ('pending','unknown')`, [runId])!;
  if (unresolved.n > 0) throw new NeedsReconciliation(`${unresolved.n} 个副作用工具调用的结果不明（outbox pending/unknown）`);
}

/**
 * 独立复核（V13 第 38 批）：主任务完整交出文书后才做。
 * 追问（V18 第 43 批续四，偏离 D-184）：原先追问一律不复核——但追问会重出主文书（补了材料的追问尤其如此），那一版就成了没人复核过的最新版。
 * 现在追问这一轮只要重新交出了文书或表格，同样复核；只用文字回答的追问没有复核对象，照旧不复核（runReviewStage 按本轮登记的文件取对象）。
 * 追问自己通常不带方法：方法、主交付物沿追问链往回取；委托原话换成“最初的委托 + 各轮追问”
 */
function reviewGoalOf({ ctx, db, run, goal, rulesBlock, continueSession, chain, materials, addedIds, goalSent, legend }: Job): string {
  const tz = ctx.deps.tokens;
  if (!continueSession || chain.length < 2) return goalForReviewer(goalSent);
  const snapOf = (rid: string): any => {
    try {
      return JSON.parse(db.get<{ input_snapshot: string | null }>(`SELECT input_snapshot FROM runs WHERE run_id = ?`, [rid])?.input_snapshot ?? "{}") ?? {};
    } catch {
      return {};
    }
  };
  const root = snapOf(chain[0]!);
  const rootSkill = typeof root.skill === "string" ? root.skill : null;
  const rootArgs = rootSkill && root.skill_args && typeof root.skill_args === "object" ? (root.skill_args as Record<string, string>) : null;
  const text = followUpReviewGoal({
    rootGoal: String(root.goal ?? "").slice(0, 8000),
    methodLine: methodPromptLine(rootSkill, rootArgs, rootSkill && typeof root.skill_primary_output === "string" ? root.skill_primary_output : null),
    rulesBlock,
    earlier: chain.slice(1, -1).map((rid) => String(snapOf(rid).goal ?? "").slice(0, 2000)),
    current: goal,
    added: materials.flatMap((m) => (addedIds.has(m.document_version_id) ? [withRole(db, m.document_version_id, m.filename)] : [])),
  });
  const sent = goalForReviewer(tz ? tz.tokenize(run.matter_id, text).text : replaceDirectIdentifiers(text).text);
  // 首稿的委托里带着称呼说明，追问重新拼的这一份也要带：否则“致某总”写成全名，复核会判成收件人写错
  return legend ? `${sent}\n${legend}` : sent;
}

/** 只有律师说的话（代号形态）：委托与各轮追问，不带系统附的办法、准则和工作方式。验收要求、数页数只认这一份（D-819）。 */
const filledIn = (args: Record<string, string> | null | undefined): string => Object.values(args ?? {}).map(String).filter((v) => v.trim().length >= 4).join("\n");
function lawyerWords({ ctx, db, run, goal, chain, skillArgs }: Job): string {
  const said = chain.slice(0, -1).flatMap((rid) => {
    const g = inputSnapshot(getRun(db, rid))?.goal;
    return typeof g === "string" && g.trim() ? [g.slice(0, 8_000)] : [];
  });
  const text = [...said, goal, filledIn(skillArgs)].filter(Boolean).join("\n");
  return ctx.deps.tokens ? ctx.deps.tokens.tokenize(run.matter_id, text).text : replaceDirectIdentifiers(text).text;
}

/** 收尾接着做的次数上限：每次都断在同一步，再试也是一样，如实记部分完成。中间又做完一步的，从头数（收尾常有二三十分钟，律师正常退出几次不该算卡住）。 */
const FINISH_RETRIES = 2;
const FINISH_GAVE_UP = "程序在收尾（独立复核、修改）时几次中途退出，这一步没有做完：这一稿请按任务页“你来核对”的清单核对后再用，或发起追问请助手复核";

/** 收尾：出修订稿 → 写回 → 独立复核与修改 → 结算。每一步有检查点，做过的不重做。resumed：上次断在收尾里，这次接着做。 */
async function finishRun(job: Job, ck: AgentDraftCheckpoint, resumed: boolean): Promise<void> {
  const { ctx, db, run, runId, attemptId, identity, skill, skillArgs, continueSession, writesBack, snapshot, reference, chain, ctxM, purpose, fx, wallMs } = job;
  const { status: outcomeStatus, remaining } = ck;
  // 做到一半带进来的材料记在任务快照里：成果的材料清单按现在的范围写
  run.input_snapshot = getRun(db, runId).input_snapshot;
  // 成果已入库（检查点在案）；本次尝试中若有副作用调用结果不明 → 转对账，对账后 runs.retry 按检查点结算、不重跑 Agent
  assertNoUnresolved(db, runId);
  if (resumed) {
    const before = db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM run_events WHERE run_id = ? AND type = 'agent.finish_resumed' AND created_at >= COALESCE((SELECT MAX(created_at) FROM step_checkpoints WHERE run_id = ?), '')`, [runId, runId])!.n;
    if (before >= FINISH_RETRIES) return void (await ctx.step("settle", () => stepSettle(ctx, runId, attemptId, RunStatus.partial, [...remaining, FINISH_GAVE_UP])));
    appendEvent(ctx.deps, runId, attemptId, AGENT_FINISH_RESUMED_SEQ, "agent.finish_resumed", { time: before + 1 });
  }
  // 主交付物核对（第 28 批）：文书类方法没交出任何 Word 文书时不记“完成”——真实走查里起诉状任务只交了两份表格却显示“已完成”
  // 律师直接描述任务（没从场景卡指定方法）时按助手自己加载的方法核对（第 34 批：原先这类任务没有任何主交付物核对）
  const expected = expectedPrimary(job);
  const missing = outcomeStatus === "succeeded" ? primaryDeliverableMissing(db, runId, expected) : null;
  if (missing) appendEvent(ctx.deps, runId, attemptId, AGENT_PRIMARY_MISSING_SEQ, "agent.primary_missing", { primary: missing.primary, cause: missing.cause });
  // 出建议修订稿（V16 第 41 批，偏离 D-178）：律师在开始面板选了同时出修订稿的，审查完整交出后另起一段（单独时限）在原件上写；
  // 这一段没做完不影响审查成果，独立复核照常做（复核对象是当时已登记的全部文书）
  const redline =
    outcomeStatus === "succeeded" && !missing && !continueSession && wantsRedlineStage(skill, skillArgs)
      ? await runRedlineStage(ctx, run, runId, attemptId, identity, { snapshot, purpose, fx, wallMs })
      : { remaining: [] as string[], partial: false };
  // 写回事项记录（V55 §4.2）：助手没主动写回的，接着原会话固定追问一次；放在复核之前，会话还在缓存时限内。不影响任务结果
  if (outcomeStatus === "succeeded" && !missing && writesBack) await runWriteBackStage(ctx, run, runId, attemptId, identity, { snapshot, purpose, fx, wallMs });
  assertNoUnresolved(db, runId);
  const shown = outcomeStatus === "succeeded" && !missing ? reference(chain) : null;
  const reviewed = shown
    ? await runReviewStage(ctx, run, runId, attemptId, identity, { skill, goalSent: reviewGoalOf(job), askSent: lawyerWords(job), askNow: lawyerWords({ ...job, chain: [runId] }), snapshot: shown.materials, agentMaterials: snapshot, unread: leftLine(shown.left, shown.used), ctxM, purpose, fx, wallMs, chain })
    : { remaining: [] as string[], partial: false };
  if (ctx.deps.onReviewed && outcomeStatus === "succeeded" && !missing) {
    const note = ctx.deps.onReviewed;
    await ctx.step("review_to_page", async () => {
      try {
        note({ run_id: runId, matter_id: run.matter_id, created_by: run.created_by, tenant_id: run.tenant_id });
      } catch (e) {
        // 意见没落到段落上不影响任务结果：《独立复核意见》照常在成果里
        slog.event("KERNEL_REVIEW_REQUESTS_FAILED", errFields(e));
      }
      return true;
    });
  }
  assertNoUnresolved(db, runId);
  const finalStatus = outcomeStatus === "partial" || missing || redline.partial || reviewed.partial ? RunStatus.partial : RunStatus.succeeded;
  const finalRemaining = [...remaining, ...(missing ? [missing.note] : []), ...redline.remaining, ...reviewed.remaining, ...unwrittenRevisionLines(db, runId), ...ghostFileLines(db, ctx.deps.blobs, runId, run.matter_id, runModeOf(run.input_snapshot) === "chat")];
  await ctx.step("settle", () => stepSettle(ctx, runId, attemptId, finalStatus, finalRemaining));
}

/**
 * 同一会话里，上一次做完之后律师说完又取消的几句（会话记忆里有，追问链里没有：下一次追问接的是做完的那一轮）。
 * 停下之后又接着做的不算取消。
 */
function cancelledAsks(db: ExecutorDeps["db"], matterId: string, runId: string, session: string): string[] {
  const rows = db.all<{ run_id: string; status: string; goal: string | null; sid: string | null; prev: string | null; resume: number | null }>(
    `SELECT run_id, status, json_extract(input_snapshot,'$.goal') AS goal, json_extract(input_snapshot,'$.continue_session_id') AS sid,
            json_extract(input_snapshot,'$.followup_of') AS prev, json_extract(input_snapshot,'$.resume') AS resume
       FROM runs WHERE matter_id = ? AND scenario = 'a1.agent_task' AND rowid < (SELECT rowid FROM runs WHERE run_id = ?) ORDER BY rowid DESC LIMIT 60`,
    [matterId, runId],
  );
  const out: string[] = [];
  const self = db.get<{ prev: string | null; resume: number | null }>(`SELECT json_extract(input_snapshot,'$.followup_of') AS prev, json_extract(input_snapshot,'$.resume') AS resume FROM runs WHERE run_id = ?`, [runId]);
  const resumed = new Set([...rows, ...(self ? [self] : [])].flatMap((r) => (r.resume && r.prev ? [r.prev] : [])));
  for (const r of rows) {
    if (r.sid !== session) continue;
    if (r.status !== "cancelled") break;
    if (r.goal && !resumed.has(r.run_id)) out.unshift(r.goal);
  }
  return out;
}

/**
 * 案卷整理任务交出《事实时间线》（V14 第 39 批；根因见 services/facts-timeline.ts）：本任务提交过事实、而助手自己没有交出时间线表的，
 * 由系统按本事项全部未驳回的事实生成并登记（与助手的表同为草稿成果，代号形态存放、下载时还原）。不论任务是否在时限内收尾都做——
 * 时限到了，事实已经入库，表不该跟着丢。失败只记事件，不影响任务结算。
 */
async function ensureFactsTimeline(ctx: Ctx, run: RunRow, runId: string, attemptId: string, skill: string | null): Promise<void> {
  const { db } = ctx.deps;
  try {
    if (!runUsedSkill(db, runId, skill, "casefile-organize")) return;
    const submitted = db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM matter_facts WHERE run_id = ?`, [runId])?.n ?? 0;
    if (submitted === 0) return;
    const own = db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM artifact_versions WHERE run_id = ? AND filename LIKE '事实时间线%' AND ${LIVE_ARTIFACT}`, [runId])?.n ?? 0;
    if (own > 0) return;
    await ctx.step("facts_timeline", async () => {
      const tz = ctx.deps.tokens;
      const tok = (s: string) => (tz && s ? tz.tokenize(run.matter_id, s).text : s);
      const names = new Map<string, string>();
      const table = buildTimeline(timelineFacts(db, run.matter_id), (f) => {
        if (!f.filename) return "";
        if (!names.has(f.filename)) names.set(f.filename, tok(f.filename));
        return names.get(f.filename)!;
      });
      const buf = createXlsx(table.sheets);
      const stored = ctx.deps.blobs.put(buf, run.matter_id);
      const title = String(loadMatter(db, run.matter_id)?.title ?? "").replace(/[\\/:*?"<>|\u0000-\u001f]/g, "").trim().slice(0, 40);
      const filename = `事实时间线${title ? `-${tok(title)}` : ""}.xlsx`;
      db.tx(() =>
        registerArtifact(ctx, run, runId, attemptId, {
          kind: "agent_table",
          filename,
          sha256: stored.sha256,
          storage_uri: stored.storage_uri,
          manifest: { tool: "facts.timeline", system_generated: true, facts: table.facts, rows: table.rows, merged: table.merged, note: "系统按本事项已提交的事实生成的事实时间线（V14 第 39 批）；只有“律师确认”一列经律师确认" },
        }, FACTS_TIMELINE_SEQ),
      );
      return { rows: table.rows };
    });
  } catch (e) {
    appendEvent(ctx.deps, runId, attemptId, FACTS_TIMELINE_SEQ + 1, "agent.facts_timeline_failed", { error: String((e as Error)?.message ?? e).slice(0, 200) });
  }
}
