/** ① 独立复核：不带起草上下文的一次模型复核，加上系统自己的金额、期限、跨文件核对。 */
import { earlierBlock, earlierToSend, settleReversals } from "../../services/review-reversal.ts";
import { dropAbsent, keepAnswered, sameAsNow, settleSameRound } from "../../services/review-guard.ts";
import { REVIEW_LIMIT_MS, REVIEW_SEQ } from "./limits.ts";
import type { KernelDb } from "../../db.ts";
import { RunStatus } from "@zr-legal/domain";
import { mergeAnswerLines } from "../prompt-text.ts";
import { MODEL_GONE_TEXT } from "../outcome-text.ts";
import { citedOf, reviewLawLines, reviewEffortOf, reviewMaxTokens, reviewRetryWait, REVIEW_RETRY_WAIT_MS, reviewEffortDowngrade } from "../review-material.ts";
import { latestOutline, confirmedView } from "../../services/argument-outlines.ts";
import { type ReviewFinding, lawRefsIn, reviewMessages, parseFindings, AGAINST_LAWYER, reviewItems, type ReviewItem } from "../../services/independent-review.ts";
import { ledgerAnswers } from "../../services/run-answers.ts";
import { type OrderVerdict } from "../../services/lawyer-order-check.ts";
import { downgradeFigureSwap, downgradeAgainstOrders, downgradeAgainstBans } from "../../services/lawyer-ban-check.ts";
import { readBans, readOrders } from "../../services/lawyer-orders.ts";
import { respectChanges } from "../../services/said-later.ts";
import { DOC_FINDINGS_MAX, LOOK_FIRST, absorbSame, runDocIssues, docFindings, droppedLine, leftoverOf, mergeFindings, onePerSentence } from "../doc-reconcile.ts";
import { briefText, splitRules } from "../../services/argument-brief.ts";
import { mustCheckForReview, mustCheckOf } from "../../services/must-check.ts";
import { unusedAmountLines } from "../../services/unused-amounts.ts";
import { localToday } from "../../services/local-date.ts";
import { materialRepealedReviewLines } from "../../services/material-repealed.ts";
import { dropMisread, raiseSelfConflict } from "../../services/review-misread.ts";
import { downgradeMarked, downgradeAgainstConfirmed } from "../../services/review-vs-outline.ts";
import { runAmountIssues, machineFindings, issueKey } from "../amount-reconcile.ts";
import { appendEvent, getRun, assertNotCancelled, kernelRouteOf, loadMatter, effortIfSupported, recordToolOperation, runDocIds, isModelGone, inputSnapshot } from "../run-context.ts";
import { changedThisRound, limitedScope, stillHeld, withinScope, yieldToRules } from "./scope.ts";
import { appendLost } from "../../services/append-only.ts";
import { chosenIssues } from "../../services/choice-check.ts";
import { smallRoundMessages, takeBeyond, takeReplyFixes, thisRoundLines } from "../../services/small-round.ts";
import { onlyRenames } from "@zr-legal/tokenizer";
import { settledIn, type ReviewRoom } from "./room.ts";
import { explainedBefore, lastListed } from "../../services/review-items.ts";
import type { SmallChecks } from "./small-checks.ts";
export type ReviewResult = { ok: boolean; text: string; findings: ReviewFinding[]; amountKeys?: string[]; docKeys?: string[]; orderItems?: OrderVerdict[]; dropped?: string[]; /** 放不下、留到补改那一轮的（leftoverOf） */ leftover?: ReviewFinding[]; misread?: string[]; error?: string };

/** 复核意见与律师已确认的论点对照（D-290）：本任务没有确认过的提纲时原样返回；对照本身出错也原样返回。 */
export function againstConfirmedOutline(db: KernelDb, runId: string, findings: ReviewFinding[]): ReviewFinding[] {
  try {
    const o = latestOutline(db, runId);
    if (!o || o.status !== "confirmed") return findings;
    const args = confirmedView(o).map((a) => ({
      claim: a.claim,
      texts: [
        ...a.basis.flatMap((b) => [b.law, b.note ?? "", b.exceptions ?? "", ...(b.elements ?? []).flatMap((e) => [e.element, ...e.facts.map((f) => f.statement)])]),
        ...a.facts.map((f) => f.statement),
      ],
    }));
    return downgradeAgainstConfirmed(findings, args).findings;
  } catch {
    return findings;
  }
}

/** 检查点：重试时不重复调用模型。 */
export function independentReview(room: ReviewRoom, checks: SmallChecks): Promise<ReviewResult> {
  const { ctx, run, runId, attemptId, p, db, broker, agentClient, chain, picked, followUp, targets, tok, stanceSent, jurisdictionSent, decidedSent, amountSources } = room;
  const { checkBans, checkOrders, checkLists, checkExhibits, checkBrief, checkSweeping, checkCounter, checkLook, checkAsk, checkConcession, checkPages, checkChosen, checkSaidNumbers } = checks;
  return ctx.step("independent_review", async (): Promise<ReviewResult> => {
    assertNotCancelled(db, runId);
    const docTexts = tok([...targets.docs.map((d) => d.text), ...targets.diff, targets.reply, ...targets.inventory]);
    const docs = targets.docs.map((d, i) => ({ filename: tok([d.filename])[0]!, text: docTexts[i]! }));
    const diff = docTexts.slice(targets.docs.length, targets.docs.length + targets.diff.length);
    const reply = docTexts[targets.docs.length + targets.diff.length] ?? "";
    const inventory = [...docTexts.slice(targets.docs.length + targets.diff.length + 1), ...room.untouched().map((d) => `${d.filename}（前几轮交的，这一轮没有重出，仍然有效；不要叫助手再交一份）`)];
    appendEvent(ctx.deps, runId, attemptId, REVIEW_SEQ.started, "review.started", { kind: picked.kind, skill: picked.skill, docs: docs.map((d) => d.filename), diff_lines: diff.length, ...(followUp ? { followup: true, changed: room.asked?.places.length ?? 0 } : {}), ...(room.small ? { small: true } : { grounds: room.grounds }) });
    // 律师在任务中对提问的答复（已是代号形态）：没有时复核人会把律师确认过的商业条件当成“无出处”（V13 W6）。
    // 追问：此前各轮里律师答过的也带上。第 55 批 K2：以事项账本为准（作答随“已回答”事件镜像进 run_events，重启后仍在），
    // 本进程内存里的作答只补账本里还没有的（例如事件尚未轮询到）
    const answers = mergeAnswerLines(ledgerAnswers(db, chain), chain.flatMap((rid) => agentClient.answered?.(rid) ?? []));
    // 文书引用的法条：本机法规库查原文一并交给复核人（复核人查不了法规库，凭记忆判条号会判错）
    const laws = reviewLawLines(ctx.deps.lawdb, lawRefsIn(docs.map((d) => d.text)), p.ctxM.asOf);
    const refs = lawRefsIn(docs.map((d) => d.text));
    const cited = citedOf(ctx.deps.lawdb, refs, p.ctxM.asOf);
    // 追问：说理参考在最初那一次；这次的材料变了，按旧材料想的参考就不拿来对照
    let argNotes: string | undefined;
    const docsNow = [...runDocIds(run)].sort().join();
    for (const rid of chain) {
      const r = db.get<Parameters<typeof runDocIds>[0]>(`SELECT input_snapshot FROM runs WHERE run_id = ?`, [rid]);
      if (r && [...runDocIds(r)].sort().join() === docsNow) argNotes ??= briefText(db, rid) ?? undefined;
    }
    // 接着改的稿子：前几轮复核提过什么一并交给复核人，免得同一句话来回要求（V56 第九轮界面评审 T9）
    const earlier = earlierToSend(db, { matterId: run.matter_id, runId }, chain.filter((rid) => rid !== runId), tok);
    const earlierText = earlierBlock(earlier);
    // 说了别的不动的追问：把这一轮改了哪几处给复核人，由他标明意见说的是不是这几处、有没有没叫改却改了的
    const changedHere = room.limited && room.asked && room.asked.unread.length === 0 ? room.asked.places.slice(0, 20) : [];
    const messages = room.small && room.asked ? smallRoundMessages({ said: room.p.askNow ?? "", limited: room.limited, later: room.beforeSent, reply, places: room.asked.places, docs: docs.filter((d) => room.asked!.files.includes(d.filename)), others: [...docs.filter((d) => !room.asked!.files.includes(d.filename)), ...room.untouched().filter((d) => d.text)], laws: reviewLawLines(ctx.deps.lawdb, lawRefsIn(room.asked.places.map((x) => x.after)), p.ctxM.asOf) }) : reviewMessages({ kind: picked.kind, ...(earlierText ? { earlier: earlierText } : {}), ...(changedHere.length > 0 ? { thisRound: thisRoundLines(room.p.askNow ?? "", changedHere) } : {}), stance: stanceSent, jurisdiction: jurisdictionSent, asOf: p.ctxM.asOf, today: localToday(), goal: p.goalSent, materials: p.snapshot, docs, diff, inventory, reply, answers, laws, ...(decidedSent ? { decided: decidedSent } : {}), ...((picked.kind === "pleading" || picked.kind === "exam" || picked.kind === "opinion") && argNotes ? { argumentNotes: argNotes } : {}), mustCheck: mustCheckForReview(mustCheckOf(p.askSent ?? p.goalSent, p.snapshot, (points) => reviewLawLines(ctx.deps.lawdb, points, p.ctxM.asOf)), docs.map((d) => d.text), cited.labels), siblings: cited.siblings, materialNotes: materialRepealedReviewLines(p.snapshot.map((m) => m.text), p.ctxM.asOf), unused: unusedAmountLines(p.snapshot, [...docs.map((d) => d.text), reply]) });
    // 本次复核用的推理强度：高强度一次跑了很久后被上游断开（第 58 批真实复测：劳动仲裁答辩书三份交付件一起复核，两次都在 10 分钟整被断开，
    // 复核没做成、任务记部分完成）——重试改用低强度，宁可推理浅一些也要做完复核（reviewEffortDowngrade）
    let effortNow = room.small ? "low" : reviewEffortOf(ctx.deps);
    const banned = checkBans(docs, "1");
    const ordered = checkOrders(docs, null, "1");
    const listed = checkLists(docs, reply, "1");
    const exhibits = checkExhibits(docs, "1");
    const briefed = checkBrief(docs, reply, argNotes === undefined ? undefined : splitRules(argNotes).notes, answers, "1");
    const countered = checkCounter(docs, "1");
    const looked = checkLook(docs, reply, answers, "1");
    const swept = checkSweeping(docs, "1");
    const asked = checkAsk(docs, reply, answers, "1");
    const conceded = checkConcession(docs, answers, "1");
    const paged = checkPages(targets.docs.map((d) => d.filename));
    const chosen = checkChosen(docs, reply);
    const saidNumbers = checkSaidNumbers(targets.docs.map((d) => d.filename), docs, reply, diff);
    // 第 66 批：独立复核跟随任务所选模型（推理强度只在它支持时带）；第 72 批：所选模型已不可用时不改用 K3，复核明确记“没有做成”并说明原因
    let reviewRoute: string;
    try {
      reviewRoute = kernelRouteOf(ctx.deps, runId, attemptId, "independent_review");
    } catch (e) {
      if (!isModelGone(e)) throw e;
      appendEvent(ctx.deps, runId, attemptId, REVIEW_SEQ.skipped, "review.skipped", { kind: picked.kind, reason: "model_unavailable", error: MODEL_GONE_TEXT, attempts: 0 });
      return { ok: false, text: "", findings: [], error: MODEL_GONE_TEXT };
    }
    for (let attempt = 1; ; attempt++) {
      const limit = ctx.deps.reviewLimitMs ?? REVIEW_LIMIT_MS;
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), limit);
      const started = Date.now();
      try {
        const s = await broker.chatStream({
          matter: loadMatter(db, run.matter_id),
          task: { tid: run.tenant_id, uid: run.created_by, mid: run.matter_id, rid: runId, aid: attemptId },
          route: reviewRoute,
          messages,
          ...(effortIfSupported(ctx.deps, reviewRoute, effortNow) ? { effort: effortNow } : {}),
          maxTokens: reviewMaxTokens(effortNow),
          clientIdempotencyId: `review_${runId}_${attemptId}`,
          signal: ac.signal,
          // 闸门整段只替换已知名单（令牌带 model:known_only）：各部分已在上面按来源处理过，闸门再按“律师写的”识别会把文书里的普通词认成姓名
          knownOnly: true,
          note: "独立复核：只含委托原话、材料快照与交付件文字（代号形态）",
        });
        let text = "";
        for await (const chunk of s.chunks) {
          if (ac.signal.aborted) break;
          if (chunk === "[DONE]") break;
          try {
            const d = JSON.parse(chunk);
            const c = d?.choices?.[0]?.delta?.content;
            if (typeof c === "string") text += c;
          } catch {}
        }
        await s.finalize().catch(() => undefined);
        if (ac.signal.aborted) throw new Error(`复核超过 ${Math.round(limit / 60_000)} 分钟没有完成`);
        // 正文为空不是“没有问题”（V13 实验：上游缺省推理强度下 32,000 个输出 token 全部用在推理上，正文为空）
        if (!text.trim()) throw new Error("复核没有给出意见（模型输出为空，可能是推理用尽了输出上限）");
        recordToolOperation(db, runId, attemptId, "model", "review", { route: reviewRoute }, "succeeded");
        // 答复里把没改的说成改了的，换成对的，不为这个再开一轮改稿；没叫改却改了的，由系统写进答复
        const changedNow = room.small ? (room.asked?.places ?? []) : changedHere;
        if (changedNow.length > 0) {
          const taken = takeReplyFixes(text, reply, changedNow);
          const more = takeBeyond(taken.rest, changedNow, room.p.askNow ?? "");
          text = more.rest;
          room.replyFixes.splice(0, room.replyFixes.length, ...taken.fixes);
          room.beyond.splice(0, room.beyond.length, ...(room.limited ? more.beyond : []));
          room.beyondUnclear = room.limited && more.unclear;
        }
        // “未发现实质问题”由 parseFindings 判断：复核人写“1. …｜必须改”又在末尾写“其余未发现实质问题”的，意见照样认出
        // 复核意见推翻律师已确认论点所依据的文件（第 65 批，D-290）：降为“建议改”、交律师决定，修改轮不自动执行
        // 改法只是把称呼换成全名的不列：那是遮盖姓名造成的
        const people = ctx.deps.tokens?.table(run.matter_id) ?? [];
        let renamed = 0;
        const notRename = (fix: string): boolean => (onlyRenames(fix, people) ? (renamed++, false) : true);
        const alike: string[] = [];
        const changes = (f: ReviewFinding): boolean => (sameAsNow(f, room.real, docs.map((d) => d.text)) ? (alike.push(`${f.where}：${f.problem.slice(0, 160)}（两处说的是同一串字，稿子里已经这样写着）`), false) : true);
        const tables = dropMisread(parseFindings(text).filter((f) => notRename(f.fix) && changes(f)), p.snapshot);
        // 前几轮交过、仍然有效的文件被说成“没有交”（V57 第十二轮律师评审）：不交回去改
        const { kept: present, misread: had } = dropAbsent(tables.kept, room.untouched().map((d) => d.filename));
        const { kept, dropped: undone } = respectChanges(present, room.changes, { level: "should", yours: true });
        const misread = [...tables.misread, ...had, ...alike, ...undone];
        const own = settleReversals(againstConfirmedOutline(db, runId, downgradeFigureSwap(downgradeAgainstOrders(downgradeAgainstBans(downgradeMarked(raiseSelfConflict(kept, docs.map((d) => d.text), AGAINST_LAWYER)), readBans(db, run.matter_id, runId), AGAINST_LAWYER), readOrders(db, run.matter_id, runId), AGAINST_LAWYER), readOrders(db, run.matter_id, runId), AGAINST_LAWYER)), earlier);
        // 整单金额勾稽（D-229）：写出来的算式逐条复算、文书里的金额要在最新计算表或材料里有出处——机器核对出的不一致并入意见、列为必须改
        const amountIssues = runAmountIssues(ctx.deps, runId, run.matter_id, amountSources());
        const machine = machineFindings(amountIssues, own.reduce((n, f) => Math.max(n, f.no), 0) + 1, { orphanMust: p.snapshot.every((m) => m.text.trim().length > 0) });
        // 整单期限复算与跨交付件核对（第 65 批，D-285、D-287）：同一层并入，编号接在金额勾稽之后
        const orderRun = await ordered;
        const docIssues = [...(room.asked ? appendLost(room.asked.places, room.p.askNow ?? "") : []), ...(await banned).issues, ...orderRun.issues, ...(await listed).issues, ...(await exhibits).issues, ...runDocIssues(ctx.deps, runId, run.matter_id), ...(await paged), ...(await saidNumbers), ...onePerSentence([...chosenIssues(await chosen, await asked), ...(await asked), ...(await looked).slice(0, LOOK_FIRST), ...(await conceded), ...(await swept), ...(await countered), ...(await looked).slice(LOOK_FIRST)]), ...(await briefed)];
        // 律师交代没写到的单独占名额：一项交代一条，不与文件核对的八条抢位置
        const { reviewer: parsed, issues: apart } = absorbSame(own, respectChanges(docIssues, room.changes, {}).kept.filter((i) => !orderRun.issues.includes(i)));
        const startNo = [...parsed, ...machine].reduce((n, f) => Math.max(n, f.no), 0) + 1;
        const orderFound = docFindings(orderRun.issues.filter((i) => notRename(i.fix)), startNo);
        const docAll = docFindings(apart.filter((i) => notRename(i.fix)), startNo + orderFound.length, 40);
        const docMachine = [...orderFound, ...docAll.slice(0, DOC_FINDINGS_MAX)];
        const merged = mergeFindings(parsed, machine, docMachine);
        // 追问写了“其他不动”的，只有落在这一轮改动上的才自动改；与固定规则相反的、系统附的表，不交助手改（D-583）
        const ruled = yieldToRules(merged.findings);
        // 中间撤掉过几条的，编号重排：律师看到的不能从 6 跳到 9
        const scope = room.asked ? changedThisRound(room.asked, (f) => docs.find((d) => d.filename === f)?.text ?? "") : null;
        const within = (list: readonly ReviewFinding[]): ReviewFinding[] => withinScope(list, scope, room.p.askNow ?? "");
        // 系统查出来、前几轮已经说明过理由也认了的同一句，不再列一遍
        const explained = room.followUp ? explainedBefore(db, chain.filter((rid) => rid !== runId), room.grounds, room.p.askNow ?? "") : () => false;
        const news = ruled.filter((f) => !(f.hint_key && explained(f.problem)));
        const bounded = room.limited ? within(news) : news;
        // 小改的一轮：程序核对报的、不在改过的地方的，前面几轮已经报过，不再列一遍
        const fresh = room.small ? bounded.filter((f) => !(f.machine_key || f.hint_key) || within([f])[0]!.must) : bounded;
        const scoped = room.small ? [...fresh, ...stillHeld(lastListed(db, chain.filter((rid) => rid !== runId), (rid) => settledIn(ctx.deps, rid, run.matter_id)), [...docs, ...room.untouched()], fresh, room.edits())] : fresh;
        // 照律师追问新写的句子不自动删；一条叫加、一条叫删同一句的，都留给律师定。编号先排好：问题里会写“与第 N 条相反”
        const findings = settleSameRound(keepAnswered(scoped, scope?.edited ?? []).map((f, i) => ({ ...f, no: i + 1 })));
        // 名额之外的查漏提示一并记着，留给补改那一轮；判得出对错的改稿后自己会再报
        const dropped = [...merged.dropped, ...docAll.slice(DOC_FINDINGS_MAX).filter((f) => f.hint_key)];
        // 放不下的、没并入的，不记成“复核时已经提过”：修改之后还在的，作为新发现交回补改
        const told = new Set(findings.flatMap((f) => [f.machine_key, f.hint_key, f.also_key].filter((k): k is string => !!k)));
        const untold = (i: { key: string; must: boolean; judge?: boolean }): boolean => i.must && !i.judge && !told.has(i.key);
        appendEvent(ctx.deps, runId, attemptId, REVIEW_SEQ.completed, "review.completed", {
          kind: picked.kind,
          findings: findings.length,
          must: findings.filter((f) => f.must).length,
          ...(machine.length + docMachine.length > 0 ? { machine: machine.length + docMachine.length } : {}),
          // 只是把称呼换成全名、没有列出来的几条：记一个数，免得意见少了没人知道
          ...(renamed > 0 ? { only_renames: renamed } : {}),
          ...(alike.length > 0 ? { same_as_now: alike.length } : {}),
          ...(room.replyFixes.length > 0 ? { reply_fixed: room.replyFixes.length } : {}),
          ...(room.beyond.length > 0 ? { beyond: room.beyond.length } : {}),
          seconds: Math.round((Date.now() - started) / 1000),
          request_id: s.requestId,
          // 逐条意见（D-223，代号形态、各栏截断、至多 15 条）：任务页据此列出“复核建议”，律师勾选后可按意见修改
          items: reviewItems(findings),
        });
        // 复核时机器核对出的全部条目（第 58 批）：回看时在最新版上重跑，修改轮新带进来的算式不等由此认出
        return { ok: true, text, findings, amountKeys: amountIssues.filter((i) => i.kind !== "equation" || told.has(issueKey(i))).map(issueKey), docKeys: docIssues.filter((i) => !untold(i)).map((i) => i.key), orderItems: orderRun.verdicts, ...(dropped.length > 0 ? { dropped: dropped.map(droppedLine), leftover: leftoverOf(dropped) } : {}), ...(misread.length > 0 ? { misread } : {}) };
      } catch (e) {
        recordToolOperation(db, runId, attemptId, "model", "review", { route: reviewRoute }, "failed");
        const error = String((e as Error)?.message ?? e).slice(0, 200);
        // 失败先重试一次（真实回归：上游一阵拒绝，20 单里 3 单的复核就这样没做成）；自己停下的，能降强度就马上重来，不能降就不再试；律师已取消的不重试
        const lower = reviewEffortDowngrade(effortNow, error, Date.now() - started);
        const wait = ac.signal.aborted ? (lower ? 0 : null) : reviewRetryWait(error, attempt, ctx.deps.reviewRetryWaitMs ?? REVIEW_RETRY_WAIT_MS);
        if (wait !== null && getRun(db, runId).status !== RunStatus.cancelled) {
          appendEvent(ctx.deps, runId, attemptId, REVIEW_SEQ.retried, "review.retried", { kind: picked.kind, error, attempt, ...(lower ? { effort: lower } : {}) });
          if (lower) effortNow = lower;
          await new Promise((r) => setTimeout(r, wait));
          continue;
        }
        ctx.assertOpen?.();
        appendEvent(ctx.deps, runId, attemptId, REVIEW_SEQ.skipped, "review.skipped", { kind: picked.kind, reason: "review_failed", error, attempts: attempt });
        return { ok: false, text: "", findings: [], error };
      } finally {
        clearTimeout(timer);
      }
    }
  });
}
