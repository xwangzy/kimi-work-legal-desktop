/** ④ 回看：只对照最新版文件，核对“必须改”的意见是否真的落到了文件里。 */
import { changedThisRound, withinScope } from "./scope.ts";
import { replyFixSection } from "../../services/small-round.ts";
import { askedToWrite } from "../../services/review-guard.ts";
import { PATCHUP_SEQ, REVIEW_LIMIT_MS, REVIEW_SEQ } from "./limits.ts";
import { RunStatus } from "@zr-legal/domain";
import { MODEL_GONE_TEXT } from "../outcome-text.ts";
import { reviewTargets, followUpMaxTokens, reviewLawLines, reviewEffortOf, reviewRetryWait, REVIEW_RETRY_WAIT_MS, followUpLimitMs } from "../review-material.ts";
import { isInternalName } from "../../services/outbound.ts";
import { type ReviewFinding, lawRefsIn, firstLook, reviewNote, type FollowUpItem, followUpSection, introducedConflictSection, followUpMessages, quoteHints, parseFollowUp, reviewItems, settleElsewhere } from "../../services/independent-review.ts";
import { saidAgainstUs } from "../../services/half-quote-check.ts";
import { baseSlipsIn } from "../../services/unchecked-amounts.ts";
import { keptOriginal } from "../../services/redline-kept.ts";
import { answersLost, answersLostIssue } from "../../services/answers-kept.ts";
import { appendStillLost } from "../../services/append-only.ts";
import { decisionIssues } from "../../services/reply-decisions.ts";
import { type OrderVerdict, ORDER_UNANSWERED, orderIssues, LIST_MISSING, orderSection } from "../../services/lawyer-order-check.ts";
import { bansBlock } from "../../services/lawyer-ban-check.ts";
import { readBans, readOrders } from "../../services/lawyer-orders.ts";
import { respectChanges } from "../../services/said-later.ts";
import { type DocIssue, droppedLine, runDocIssues, docFindings, addedInFix, trimmedInFix, introducedConflicts, introducedConflictLine, lostInFix, toldToCut, changedInFix, factsLostInFix, catalogInFix, replyBeforeFix } from "../doc-reconcile.ts";
import { EXHIBIT_ABSENT, overDropIssue, overDropped, toldOut } from "../../services/exhibit-check.ts";
import { isInsider, type SourceMaterial } from "../../services/insider-facts-check.ts";
import { localToday } from "../../services/local-date.ts";
import { runAmountIssues, machineFindings, issueKey, newIssuesSince, isMachineFinding } from "../amount-reconcile.ts";
import { openCardsText } from "../../services/review-cards.ts";
import { type ChangedFigure, changedSection, lostSection, staleAmounts } from "../../services/rewrite-check.ts";
import { addedCheckMessages, parseAddedCheck, addedStill, pulledOut, toldToDrop } from "../../services/added-check.ts";
import { addedFactsMessages, parseAddedFacts } from "../../services/added-facts-check.ts";
import { appendEvent, getRun, assertNotCancelled, registerArtifact, kernelRouteOf, loadMatter, effortIfSupported, recordToolOperation, isModelGone } from "../run-context.ts";
import { nicknameLegend } from "@zr-legal/tokenizer";
import { reasonGrounds, saidDone } from "../../services/reply-handling.ts";
import type { ReviewRoom } from "./room.ts";
import type { ReviewResult } from "./first-review.ts";
import type { SmallChecks } from "./small-checks.ts";
/** 改稿之后没有核成的一项：key 供补改那一轮接着列，text 给律师看。 */
export type Gap = { key: string; text: string };
const gapsBefore = (db: ReviewRoom["db"], runId: string): Gap[] => {
  const row = db.get<{ payload: string }>(`SELECT payload FROM run_events WHERE run_id = ? AND type = 'review.followup' ORDER BY event_id DESC LIMIT 1`, [runId]);
  const list = (JSON.parse(row?.payload ?? "{}") as { unchecked?: unknown }).unchecked;
  return Array.isArray(list) ? (list as Gap[]) : [];
};
/** 补改以后又查出来、没有再改的：最终答复里只列得下三条，这里列全（架构第二十五轮：四句都有问题，只写了两句，另两句哪里也查不到）。 */
const clashSection = (lines: readonly string[]): string => (lines.length > 0 ? `\n\n## 补改以后又查出来、没有再改的 ${lines.length} 处\n\n只补改一次，下面几处留给你定：\n\n${lines.map((l, i) => `${i + 1}. ${l.replace(/\n/g, " ")}`).join("\n")}\n` : "");
const uncheckedSection = (gaps: readonly Gap[]): string => (gaps.length > 0 ? `\n\n## 改稿之后没有核成的 ${gaps.length} 项\n\n下面几项这一次没有核成（AI 服务没有答复，或者文书没有排出页数）：\n\n${gaps.map((g) => `- ${g.text}`).join("\n")}\n` : "");
const takenOutSection = (names: readonly string[]): string => (names.length > 0 ? `\n\n## 改稿时从证据目录里拿掉的 ${names.length} 份\n\n有的是照意见拿掉的，有的意见没有点名。请看一眼该不该拿掉；我方拿得到的，应当照列。\n\n${names.map((x) => `- ${x}`).join("\n")}\n` : "");
export type FollowUpResult = { ok: boolean; items: FollowUpItem[]; fresh?: string[]; fresh_findings?: ReviewFinding[]; introduced?: string[]; gaps?: Gap[]; /** 改稿时从证据目录里拿掉的几份 */ takenOut?: string[]; /** 前面的意见叫写上、改稿后另一道核对又叫删的：没有再改，留给律师定 */ clashes?: string[]; lost?: string[]; changed?: ChangedFigure[]; error?: string };

/** 先前已经判过“已落实”、补改后再看一遍的：没答上来的沿用上一次；又没了的写明是补改时没的。纯函数。 */
export const reread = (items: readonly FollowUpItem[], again: ReadonlySet<number>): FollowUpItem[] =>
  items.flatMap((i) => (!again.has(i.no) ? [i] : i.verdict === "unknown" ? [] : i.verdict === "open" ? [{ ...i, note: `先前改好过，补改时又没了。${i.note}`.slice(0, 600) }] : [i]));

/** 补改那一轮已经带上的，不再列成“放不下”。 */
const stillDropped = (dropped: readonly string[], findings: readonly ReviewFinding[]): string[] => dropped.filter((d) => !findings.some((f) => droppedLine(f) === d));

// ④ 回看（V18 第 43 批）：复核人只对照最新版文件，核对“必须改”的意见是否真的落到了文件里。起草方自己读不回已生成的文件，
// 只凭会话记忆写“已改”“最新版已处理”；真实回归 19 单里 3 单的必须改没落到文件而任务记了成功
// 补改之后（prior 有值）只核交回补改的几条，其余沿用上一次的结论；findings 是写进《独立复核意见》的全部意见（含修改轮新带进来、补改时编了号的几处）
export function followUpRunner(room: ReviewRoom, checks: SmallChecks, review: ReviewResult) {
  const { ctx, run, runId, attemptId, p, db, broker, chain, picked, primary, targets, tok, stanceSent, amountSources } = room;
  const { askSmall, ordersSent, checkBans, checkOrders, checkLists, checkExhibits, checkConcession, checkPages, checkSaidNumbers, answersNow } = checks;
  const must = review.findings.filter((f) => f.must).length;
  return (mustList: readonly ReviewFinding[], findings: readonly ReviewFinding[], prior: readonly FollowUpItem[] | null) => ctx.step(prior ? "independent_review_followup_2" : "independent_review_followup", async (): Promise<FollowUpResult> => {
    const S = prior ? PATCHUP_SEQ : REVIEW_SEQ;
    const known = new Set(findings.flatMap((f) => [f.machine_key, f.hint_key, f.also_key].filter((k): k is string => !!k)));
    const nextNo = Math.max(0, ...findings.map((f) => f.no)) + 1;
    assertNotCancelled(db, runId);
    const latest = reviewTargets(ctx.deps, runId, run.matter_id, picked.kind, primary);
    if (!latest || latest.docs.length === 0) return { ok: false, items: [], error: "找不到最新版文件" };
    // 风险卡也是律师要用的成果：意见书改了、卡片没改的，同样算没落实
    const cards = openCardsText(db, run.matter_id, runId);
    if (cards) latest.docs.push({ ...latest.docs[0]!, filename: "审查工作台的风险卡", text: cards });
    const texts = tok([...latest.docs.map((d) => d.text), latest.reply, ...latest.diff]);
    const docs = latest.docs.map((d, i) => ({ filename: tok([d.filename])[0]!, text: texts[i]! }));
    const handling = texts[latest.docs.length] ?? "";
    // 法条原文：意见与处理情况里点到的条文（不带书名号的也跟），加上最新版交付件里引用的
    const lawRefs = lawRefsIn([...mustList.flatMap((f) => [f.where, f.problem, f.basis, f.fix]), handling, ...docs.map((d) => d.text)], { followBare: true });
    // 机器核对出的意见（D-229）由内核重跑同一项核对判断，不交给模型回看；模型只回看它自己提的
    const current = runAmountIssues(ctx.deps, runId, run.matter_id, amountSources());
    const stillThere = new Set(current.map(issueKey));
    // 期限复算与跨交付件核对（D-285、D-287）同样由内核在最新版上重跑；修改轮新带进来的必须改项列进系统核对结论
    const nth = prior ? "3" : "2";
    const items = review.orderItems ?? [];
    const fixFrom = db.get<{ created_at: string }>(`SELECT created_at FROM run_events WHERE run_id = ? AND type = 'review.fix_started' AND json_extract(payload, '$.patch_up') IS NULL ORDER BY event_id DESC LIMIT 1`, [runId])?.created_at;
    const patchFrom = prior ? db.get<{ created_at: string }>(`SELECT created_at FROM run_events WHERE run_id = ? AND type = 'review.fix_started' AND json_extract(payload, '$.patch_up') = 1 ORDER BY event_id DESC LIMIT 1`, [runId])?.created_at : fixFrom;
    // 这一轮新写进正文的句子（D-476）：单独过一遍。补改以后新写的也过，但不再改第三次：核出来的写给律师看一眼
    // （律师第十六轮：补改时把合同里交商标文件的日子写回“生效后 5 个工作日内”，和说明的 1 月 5 日打架，没有一道核对看过这一句）
    const checkAdded = async (): Promise<{ issues: DocIssue[]; unchecked: number }> => {
      const rows = patchFrom ? addedInFix(ctx.deps, runId, run.matter_id, patchFrom) : [];
      // 补改时删掉的，多半是上一轮点名叫删的那几句，不再问
      const cuts = patchFrom && !prior ? trimmedInFix(ctx.deps, runId, run.matter_id, patchFrom) : [];
      if (rows.length + cuts.length === 0) return { issues: [], unchecked: 0 };
      const said = tok(rows.map((r) => r.text));
      const cutSaid = tok(cuts.flatMap((c) => [c.gone, c.text]));
      const trimmed = cuts.map((c, i) => ({ filename: c.filename, gone: cutSaid[i * 2]!, text: cutSaid[i * 2 + 1]! }));
      const added = rows.map((r, i) => ({ filename: r.filename, text: said[i]! }));
      const messages = addedCheckMessages({ added, trimmed, docs, orders: ordersSent(), asked: findings.map((f) => `${f.where}：${f.fix}`), stance: stanceSent });
      if (!messages) return { issues: [], unchecked: 0 };
      try {
        return { issues: parseAddedCheck(await askSmall(messages, "added_check", nth, "修改时新写进正文的句子、删过话的段落：律师的交代、复核意见与这一批文书（代号形态）"), added, docs, trimmed), unchecked: 0 };
      } catch {
        return { issues: [], unchecked: rows.length + cuts.length };
      }
    };
    // 这一轮新写进去的事实，材料里有没有（D-664）；补改那一轮再写进新的，同样核
    const checkFacts = async (): Promise<DocIssue[]> => {
      const rows = patchFrom ? addedInFix(ctx.deps, runId, run.matter_id, patchFrom) : [];
      if (rows.length === 0) return [];
      const said = tok(rows.map((r) => r.text));
      const confirmed = checks.confirmedNow();
      const m = addedFactsMessages({ added: rows.map((r, i) => ({ filename: r.filename, text: said[i]! })), materials: p.snapshot, orders: ordersSent(), confirmed, stance: stanceSent });
      if (!m) return [];
      try {
        return parseAddedFacts(await askSmall(m.messages, "added_facts", nth, "修改时新写的事实逐句对材料：只含这几句、材料快照与律师的交代（代号形态）"), m.points);
      } catch {
        return [{ key: "added-fact-unchecked", filename: "", where: "全文", text: "", problem: "改稿时新写进去的事实，材料里有没有，这一次没有核成。", fix: "请对照《独立复核意见》末尾“改稿时换掉的日期和金额”，自己看一眼新写的几句。", must: false }];
      }
    };
    // 模型回看和几项小核对同时发：回看只看意见、处理情况和最新版文件，用不到小核对的结果
    // 补改动过文件的：先前由模型判“已落实”的几条也在最后一版上再看一遍（V57 第十四轮律师评审：两件案子各有四条标着“已落实”，
    // 改好的那句在补改时又被改回去或删掉了，意见里写的却还是第一次回看的结论）
    const patched = new Set(prior && patchFrom ? db.all<{ filename: string }>(`SELECT DISTINCT filename FROM artifact_versions WHERE run_id = ? AND created_at >= ? AND kind <> 'a1_review_note'`, [runId, patchFrom]).map((r) => r.filename) : []);
    const newMust = mustList.filter((f) => !isMachineFinding(f));
    const againNos = new Set((patched.size > 0 ? (prior ?? []) : []).filter((i) => i.verdict === "done" && !mustList.some((f) => f.no === i.no)).map((i) => i.no));
    // 只重看说的那份文件补改时真动过的；答复每次补改都会重写，说的是答复的照看。没动过的模型改了口，是两次看法不一样，
    // 不能写成“补改时又没了”、把任务记成部分完成（架构第二十轮 S2）
    const sentNames = latest.docs.flatMap((d, i) => (patched.has(d.filename) ? [docs[i]!.filename] : []));
    const stemOf = (n: string): string => n.replace(/\.[A-Za-z0-9]{1,8}$/, "");
    const rewritten = (f: ReviewFinding): boolean => {
      const named = docs.filter((d) => stemOf(d.filename).length >= 2 && f.where.includes(stemOf(d.filename)));
      return named.length > 0 ? named.some((d) => sentNames.includes(d.filename)) : /答复/.test(f.where) || sentNames.length > 0;
    };
    const againMust = findings.filter((f) => f.must && againNos.has(f.no) && !isMachineFinding(f) && rewritten(f));
    const modelMust = [...newMust, ...againMust];
    const askFollowUp = async (): Promise<{ text: string; seconds: number; requestId: string; error?: undefined } | { error: string; gone?: boolean }> => {
      const banText = bansBlock(readBans(db, run.matter_id, runId));
      const bans = banText ? tok([banText])[0]! : "";
      // 不说明称呼与全名是同一人，“致某总”写成全名会被一直判“未落实”
      const legend = ctx.deps.tokens ? nicknameLegend(ctx.deps.tokens.table(run.matter_id), [handling, ...modelMust.flatMap((f) => [f.where, f.problem, f.fix]), ...docs.map((d) => d.text)]) : "";
      const messages = followUpMessages({ findings: modelMust, handling, docs, hints: quoteHints(modelMust, docs), grounds: reasonGrounds(handling, modelMust.map((f) => f.no), p.snapshot), ...(againMust.length > 0 ? { again: againMust.map((f) => f.no), later: newMust.map((f) => `第 ${f.no} 条：${f.fix.slice(0, 200)}`) } : {}), laws: reviewLawLines(ctx.deps.lawdb, lawRefs, p.ctxM.asOf), asOf: p.ctxM.asOf, today: localToday(), ...(bans ? { bans } : {}), confirmed: checks.confirmedNow(), kept: room.untouched().map((d) => d.filename), ...(legend ? { legend } : {}) });
      const limit = followUpLimitMs(reviewEffortOf(ctx.deps), ctx.deps.reviewLimitMs ?? REVIEW_LIMIT_MS);
      let followRoute: string;
      try {
        followRoute = kernelRouteOf(ctx.deps, runId, attemptId, "review_followup");
      } catch (e) {
        if (!isModelGone(e)) throw e;
        return { error: MODEL_GONE_TEXT, gone: true };
      }
      for (let attempt = 1; ; attempt++) {
        const ac = new AbortController();
        const timer = setTimeout(() => ac.abort(), limit);
        const t0 = Date.now();
        try {
          const st = await broker.chatStream({
            matter: loadMatter(db, run.matter_id),
            task: { tid: run.tenant_id, uid: run.created_by, mid: run.matter_id, rid: runId, aid: attemptId },
            route: followRoute,
            messages,
            ...(effortIfSupported(ctx.deps, followRoute, reviewEffortOf(ctx.deps)) ? { effort: reviewEffortOf(ctx.deps) } : {}),
            maxTokens: followUpMaxTokens(reviewEffortOf(ctx.deps)),
            clientIdempotencyId: `review_followup_${runId}_${attemptId}_${prior ? "2_" : ""}${attempt}`,
            signal: ac.signal,
            knownOnly: true,
            note: "独立复核回看：只含复核意见、起草方的处理情况、律师说过不写的和确认过的、相关条文与最新版交付件文字（代号形态）",
          });
          let text = "";
          for await (const chunk of st.chunks) {
            if (ac.signal.aborted) break;
            if (chunk === "[DONE]") break;
            try {
              const c = JSON.parse(chunk)?.choices?.[0]?.delta?.content;
              if (typeof c === "string") text += c;
            } catch {}
          }
          await st.finalize().catch(() => undefined);
          if (ac.signal.aborted) throw new Error("回看超过时限没有完成");
          if (!text.trim()) throw new Error("回看没有给出结论（模型输出为空）");
          recordToolOperation(db, runId, attemptId, "model", "review_followup", { route: followRoute }, "succeeded");
          return { text, seconds: Math.round((Date.now() - t0) / 1000), requestId: st.requestId };
        } catch (e) {
          recordToolOperation(db, runId, attemptId, "model", "review_followup", { route: followRoute }, "failed");
          const error = String((e as Error)?.message ?? e).slice(0, 200);
          const wait = reviewRetryWait(error, attempt, ctx.deps.reviewRetryWaitMs ?? REVIEW_RETRY_WAIT_MS);
          if (wait !== null && !ac.signal.aborted && getRun(db, runId).status !== RunStatus.cancelled) {
            await new Promise((r) => setTimeout(r, wait));
            continue;
          }
          return { error };
        } finally {
          clearTimeout(timer);
        }
      }
    };
    const asked = modelMust.length > 0 ? askFollowUp() : null;
    // 小核对先出错退出时，不留下一个没人接的失败
    asked?.catch(() => undefined);
    // 复核推着写进去的承认最难发现：真实任务里“确认解除前未事先通知工会”就是照复核意见补的（D-820）。只看这一轮新写的句子
    const checkNewConcession = async (): Promise<DocIssue[]> => {
      const rows = prior || !fixFrom ? [] : addedInFix(ctx.deps, runId, run.matter_id, fixFrom);
      return rows.length > 0 ? checkConcession(docs, answersNow(), nth, tok(rows.map((r) => r.text))) : [];
    };
    // 上一轮没说找不到的那几份，这一轮不再叫撤；改稿时多撤的，叫加回来（V57 第十一轮律师评审 W1）
    const catalog = fixFrom ? catalogInFix(ctx.deps, runId, run.matter_id, fixFrom) : { filename: "", before: "", gone: [], was: [] };
    // 改稿前那一次就没核成的，不能当成“上一轮没说找不到”
    const heldOnce = prior ? !gapsBefore(db, runId).some((g) => g.key === "exhibit-unchecked") : !(review.docKeys ?? []).includes("exhibit-unchecked");
    const seen = catalog.before && heldOnce ? { before: catalog.before, told: toldOut(findings) } : null;
    const [bansNow, ordersRaw, listsNow, addedNow, factsNow, exhibitsNow, concededNow, pagesNow, saidNow] = await Promise.all([checkBans(docs, nth), items.length > 0 || room.small ? checkOrders(docs, items.length > 0 ? items : null, nth) : Promise.resolve({ issues: [] as DocIssue[], verdicts: [] as OrderVerdict[], failed: false }), checkLists(docs, handling, nth), checkAdded(), checkFacts(), checkExhibits(docs, nth, seen), checkNewConcession(), checkPages(latest.docs.map((d) => d.filename), findings.flatMap((f) => f.machine_key ?? [])), checkSaidNumbers(latest.docs.map((d) => d.filename), docs, handling, texts.slice(latest.docs.length + 1))]);
    // 律师的话补进去与上下文相抵、又按意见拿掉了的：不再当成“没写到”来回改，写明请律师定
    const flagged = [...known].filter((k) => k.startsWith("added-bad|"));
    const pulled = flagged.filter((k) => !addedStill(k, docs));
    // 上一轮复核点名叫删的话，这一轮不再叫补（D-480）：写明请律师定
    const settled = (asked: string): boolean => pulledOut(asked, pulled) || toldToDrop(asked, review.findings);
    const verdicts = ordersRaw.verdicts.map((v) => (v.met || !settled(v.asked) ? v : { ...v, gap: pulledOut(v.asked, pulled) ? "补进去与上下文相抵，已经拿掉，请你定怎么写" : "复核认为正文不该出现这句，已经删掉，请你定要不要留" }));
    const ordersNow = ordersRaw.failed ? { ...ordersRaw, verdicts } : { ...ordersRaw, verdicts, issues: orderIssues(verdicts.filter((v) => v.gap !== ORDER_UNANSWERED && !settled(v.asked)), ordersSent(), docs) };
    const changedNow = fixFrom ? changedInFix(ctx.deps, runId, run.matter_id, fixFrom) : [];
    // 主文书换了数，清单、附表还写着旧的（V56 新案 M）：交回去一并改
    const staleNow: DocIssue[] = staleAmounts(changedNow, latest.docs.map((d, i) => ({ filename: d.filename, text: texts[i]! }))).map((x) => ({
      key: `stale-amount|${x.filename}|${x.old}`,
      filename: x.filename,
      where: "",
      text: x.line,
      problem: x.now ? `正文已经改成 ${x.now}，这里还写着 ${x.old}：“${x.line}”` : `正文里已经没有 ${x.old} 这个数，这里还写着：“${x.line}”`,
      fix: x.sure ? `按正文现在的数改这一处，连同它前后按旧数写的算式和结论；确实要交代原来是多少的，写明“原为……”` : `先看是不是同一笔钱：是，就按正文现在的数改；引的是证据、合同原文或别的款项，不用动`,
      must: x.sure,
    }));
    const over = overDropped(catalog.gone, findings, p.snapshot.map((m) => ({ filename: m.filename, internal: isInsider({ ...m, content: m.text } as SourceMaterial) })), catalog.was);
    // 律师追问的几件事，改稿前逐条答过、重写答复时丢了的：加回来（V57 第十一轮三单真实追问里有两单整段没了）
    const unanswered = room.followUp && fixFrom ? answersLostIssue(answersLost(tok([replyBeforeFix(ctx.deps, runId, run.matter_id, fixFrom)])[0]!, latest.reply)) : null;
    const respected = respectChanges([...(room.asked ? appendStillLost(room.asked.places, room.delta().places, p.askNow ?? "") : []), ...(unanswered ? [unanswered] : []), ...(over.length > 0 ? [overDropIssue(catalog.filename, over)] : []), ...staleNow, ...bansNow.issues, ...ordersNow.issues, ...listsNow.issues, ...(prior ? [] : addedNow.issues), ...factsNow, ...exhibitsNow.issues, ...concededNow, ...pagesNow, ...saidNow, ...decisionIssues(latest.reply), ...keptOriginal(docs, latest.reply), ...saidAgainstUs(docs, p.snapshot), ...baseSlipsIn(db, run.matter_id, docs, latest.reply), ...(fixFrom ? factsLostInFix(ctx.deps, runId, run.matter_id, fixFrom) : []), ...runDocIssues(ctx.deps, runId, run.matter_id)], room.changes, {});
    const docNow = respected.kept;
    // 因为他后来改过主意而没列的，意见文件里留一笔，不悄悄放过（产品负责人第五轮复看）
    review.misread = [...new Set([...(review.misread ?? []), ...respected.dropped])];
    for (const k of flagged) if (addedStill(k, docs)) stillThere.add(k);
    for (const i of docNow) stillThere.add(i.key);
    // 改稿之后要核、这一次却没核成的几项：写进意见末尾，也列进“还差什么”（第十四轮技术评审 M3：原来被当成“不必须”的意见滤掉，律师只看到“已完成”）。
    // 只看新写内容的两项，补改那一轮不再重看：上一轮没核成的接着列
    const before = prior ? gapsBefore(db, runId) : [];
    const gaps: Gap[] = [
      ...(addedNow.unchecked > 0 ? [{ key: "added-unchecked", text: `这一轮新写进正文的、删过话的共 ${addedNow.unchecked} 处，有没有与上下文相抵、对我方有没有害处，没有单独核过。请自己看一遍。` }] : before.filter((g) => g.key === "added-unchecked")),
      ...docNow.filter((i) => i.key.endsWith("-unchecked")).map((i) => ({ key: i.key, text: `${i.problem}${i.fix}` })),
    ];
    for (const g of before) if (g.key === "added-fact-unchecked" && !gaps.some((x) => x.key === g.key)) gaps.push(g);
    const reported = review.docKeys === undefined ? [] : docNow.filter((i) => i.must && (!i.judge || i.regress) && !known.has(i.key) && !review.docKeys!.includes(i.key));
    // 小改的一轮改稿后才核全套：不在这一轮改过的地方的，前面整份复核时已经报过，不当成新冒出来的
    const mine = room.small ? changedThisRound(room.delta(), (f) => docs.find((d) => d.filename === f)?.text ?? "") : null;
    const newDoc = room.small ? reported.filter((i) => withinScope(docFindings([i], 1), mine, p.askNow ?? "")[0]?.must) : reported;
    // 新报的叫删，正是前面意见叫写上的那句：再改就是来回改（V57 第十二轮律师评审，股东查账案），列给律师定
    const against = new Map(newDoc.flatMap((i) => { const f = askedToWrite(i.key, i.text, findings, i.fix); return f ? [[i.key, f] as const] : []; }));
    const late = prior ? addedNow.issues.filter((i) => !known.has(i.key)).map((i) => i.problem.replace(/^修改时新写的这一句有问题：/, "补改时新写的").replace(/^修改时删掉了/, "补改时删掉了").replace(/。$/, "").replace("”。", "”，")) : [];
    const clashes = [...newDoc.flatMap((i) => (against.has(i.key) ? [`第 ${against.get(i.key)!.no} 条意见叫写上“${i.text.replace(/[“”]/g, "").slice(0, 60)}”，改稿后另一道核对又叫删（${i.problem.replace(/“[^”]{12,}”/g, "这句").slice(0, 80)}）`] : [])), ...late];
    const freshDoc = docFindings(newDoc.filter((i) => !against.has(i.key)), nextNo);
    // 修改轮新引入的算式不等（第 58 批，V31 企业催告函：修改轮把违约金基数原额改成 0，回看只核对上一轮报过的几条，没发现）：
    // 复核时没有、最新版里出现的，列进系统核对结论（旧检查点没有 amountKeys 的不比）
    const freshIssues = review.amountKeys === undefined ? [] : newIssuesSince(review.amountKeys, current).filter((i) => i.kind === "equation" && !known.has(issueKey(i)));
    const freshFindings: ReviewFinding[] = [...freshDoc, ...machineFindings(freshIssues, nextNo + freshDoc.length)];
    const fresh = freshFindings.map((f) => (f.where.endsWith("》") ? `${f.where}${f.problem}` : `${f.where}：${f.problem}`));
    // 第 76 批 L-3：修改轮改出的相反前提——修改前后两版各跑诉讼请求并用 / 择一规则（D-286），修改后才出现的列为“修改引入冲突”，交律师判断、不改文字
    // 补改之后仍与第一次修改之前的版本比：第一次修改引入、补改没有消掉的冲突还要报
    const introduced = fixFrom ? introducedConflicts(ctx.deps, runId, run.matter_id, fixFrom).map(introducedConflictLine) : [];
    // 复核没点名、改稿时却不见了的句子（D-472）：列给律师，不自动加回去
    const lostNow = fixFrom ? lostInFix(ctx.deps, runId, run.matter_id, fixFrom, findings.map((f) => [f.where, f.problem, f.fix].join("\n")), toldToCut(findings)) : [];
    const recheck = (f: ReviewFinding): FollowUpItem => {
      // 这一次没核成的，不能当成已落实
      const key = f.machine_key ?? "";
      if ((bansNow.failed && key.startsWith("ban-said|")) || (ordersNow.failed && key.startsWith("order-missing|")) || (listsNow.failed && key === LIST_MISSING) || (exhibitsNow.failed && key === EXHIBIT_ABSENT) || (key.startsWith("page-limit|") && pagesNow.some((x) => x.key === "page-limit-unchecked")) || (key.startsWith("pages-said|") && saidNow.some((x) => x.key === "pages-said-unchecked"))) return { no: f.no, verdict: "unknown" as const, note: /^pages?-/.test(key) ? "这一次没有数出页数，请打开文书看一眼" : "AI 服务没有答复，没有核对成" };
      const open = stillThere.has(key);
      const said = open && /^(?:order|list)-missing\|/.test(key) ? docNow.find((i) => i.key === key) : undefined;
      if (said) return { no: f.no, verdict: "open" as const, note: `${said.problem}。${said.fix.split("（在回应")[0]}`.slice(0, 600) };
      // 原来那一处改了、别处还有同类的：写明现在是哪一处，不拿旧位置让人去找
      const moved = open ? docNow.find((i) => i.key === key && i.problem !== f.problem) : undefined;
      if (moved) return { no: f.no, verdict: "open" as const, note: `系统重新核对：最新版文件里还有——《${moved.filename}》${moved.where}：${moved.problem}`.slice(0, 600) };
      return { no: f.no, verdict: open ? ("open" as const) : ("done" as const), note: open ? "系统重新核对：这处不一致还在最新版文件里" : "系统重新核对：最新版文件里已经一致" };
    };
    // 上一次判“已落实”、由系统核的几条，补改以后又查出来了：改回“没改好”（架构第十一轮 G3：拿掉的内部纪要在补改时写了回去，意见里仍写“已经一致”）。
    // 程序自己对的（目录项号、几份文书的数），结果变了一定是有文件变了，哪怕问题记在另一份名下也算（第十二轮 H3）；
    // 由 AI 判断的，这一份补改没有动过，是两次判断不一样：不改判，如实写给律师看一眼
    const judged = new Set([...bansNow.issues, ...ordersNow.issues, ...listsNow.issues, ...addedNow.issues, ...factsNow, ...exhibitsNow.issues, ...concededNow].map((i) => i.key));
    const undone = (patched.size > 0 ? (prior ?? []) : [])
      .filter((i) => i.verdict === "done" && !mustList.some((f) => f.no === i.no))
      .flatMap((i) => findings.filter((f) => f.no === i.no && isMachineFinding(f)))
      .flatMap((f): FollowUpItem[] => {
        const i = recheck(f);
        if (i.verdict !== "open") return [];
        const key = f.machine_key ?? "";
        const at = docNow.find((d) => d.key === key)?.filename;
        const same = at ? patched.has(at) : true;
        if (judged.has(key) && !same) return [{ no: f.no, verdict: "done", note: `前后两次核对的结果不一样，这份文件补改时没有动过，请看一眼。${i.note}`.slice(0, 600) }];
        return [{ ...i, note: `${same ? "补改时又写了回去" : "补改动了别的文件，这一处又对不上了"}。${i.note}`.slice(0, 600) }];
      });
    const machineItems: FollowUpItem[] = [...mustList.filter(isMachineFinding).map(recheck), ...undone];
    // 没改好的几条带上原话（V56 第九轮走查）：修改时新冒出来、后来才编号的，“复核完成”那条记录里没有，界面只能写“原文见末尾”，律师没法判断要不要采纳
    const openItems = (items: readonly FollowUpItem[]) => {
      const open = new Set(items.filter((i) => i.verdict === "open").map((i) => i.no));
      return open.size === 0 ? {} : { open_items: reviewItems(findings.filter((f) => open.has(f.no))) };
    };
    const finish = (modelItems: FollowUpItem[], extra: Record<string, unknown>): FollowUpItem[] => {
      const now = [...modelItems, ...machineItems];
      const items = [...(prior ?? []).filter((i) => !now.some((x) => x.no === i.no)), ...now].sort((a, b) => a.no - b.no);
      appendEvent(ctx.deps, runId, attemptId, S.followUp, "review.followup", {
        must: items.length,
        done: items.filter((i) => i.verdict === "done").length,
        justified: items.filter((i) => i.verdict === "justified").length,
        justified_nos: items.filter((i) => i.verdict === "justified").map((i) => i.no),
        open: items.filter((i) => i.verdict === "open").map((i) => i.no),
        unknown: items.filter((i) => i.verdict === "unknown").map((i) => i.no),
        settled: items.filter((i) => i.verdict === "done" || i.verdict === "justified").map((i) => i.no),
        ...openItems(items),
        ...(machineItems.length > 0 ? { machine: machineItems.length } : {}),
        ...(introduced.length > 0 ? { introduced_conflicts: introduced.length } : {}),
        ...(gaps.length > 0 ? { unchecked: gaps } : {}),
        ...(prior ? { patch_up: true } : {}),
        ...extra,
      });
      // 回看结论接在《独立复核意见》后面，登记为同名文件的新版本（代号形态，下载时还原）
      const left = stillDropped(review.dropped ?? [], findings);
      const buf = Buffer.from(reviewNote(targets.title, [...findings], review.text, true, chain.length - 1, left, review.misread, room.small, firstLook(findings, items, left)) + replyFixSection(room.replyFixes) + followUpSection(items, saidDone(handling)) + orderSection(ordersNow.verdicts, ordersNow.failed ? (review.orderItems ?? []).length : 0, readOrders(db, run.matter_id, runId).length) + clashSection(clashes) + uncheckedSection(gaps) + takenOutSection(catalog.gone) + changedSection(changedNow) + lostSection(lostNow) + introducedConflictSection(introduced), "utf8");
      const stored = ctx.deps.blobs.put(buf, run.matter_id);
      db.tx(() =>
        registerArtifact(ctx, run, runId, attemptId, {
          kind: "a1_review_note",
          filename: `独立复核意见-${targets.title}.md`,
          sha256: stored.sha256,
          storage_uri: stored.storage_uri,
          manifest: { note: "独立复核意见（含修改后的回看结论）", findings: findings.length, follow_up: true },
        }, S.followUpNote),
      );
      return items;
    };
    // 模型没答上来时：程序自己查得出的几条照样算数（还在的交回补改），只有交给模型回看的记“没核对成”
    const giveUp = (error: string, extra: Record<string, unknown> = {}) => {
      // 只是再看一遍的几条没核成，沿用上一次的结论，不改成“没核对成”
      const now: FollowUpItem[] = [...newMust.map((f) => ({ no: f.no, verdict: "unknown" as const, note: "AI 服务没有答复，没有核对成" })), ...machineItems];
      const items = [...(prior ?? []).filter((i) => !now.some((x) => x.no === i.no)), ...now].sort((a, b) => a.no - b.no);
      const of = (v: string): number[] => items.filter((i) => i.verdict === v).map((i) => i.no);
      appendEvent(ctx.deps, runId, attemptId, S.followUp, "review.followup", { must, failed: true, error, open: of("open"), unknown: of("unknown"), ...openItems(items), ...(gaps.length > 0 ? { unchecked: gaps } : {}), ...extra });
      return { ok: false, items, error, fresh, fresh_findings: freshFindings, introduced, gaps, takenOut: catalog.gone, clashes, lost: lostNow.flatMap((x) => x.lost), changed: changedNow.flatMap((x) => x.changed) };
    };
    if (modelMust.length === 0) return { ok: true, items: finish([], { seconds: 0 }), fresh, fresh_findings: freshFindings, introduced, gaps, takenOut: catalog.gone, clashes, lost: lostNow.flatMap((x) => x.lost), changed: changedNow.flatMap((x) => x.changed) };
    const said = await asked!;
    if (said.error !== undefined) return giveUp(said.error, said.gone ? { reason: "model_unavailable" } : {});
    return { ok: true, items: finish(reread(settleElsewhere(parseFollowUp(said.text, modelMust.map((f) => f.no)), modelMust, docs, isInternalName), againNos), { seconds: said.seconds, request_id: said.requestId }), fresh, fresh_findings: freshFindings, introduced, gaps, takenOut: catalog.gone, clashes, lost: lostNow.flatMap((x) => x.lost), changed: changedNow.flatMap((x) => x.changed) };
  });
}
export type FollowUpRunner = ReturnType<typeof followUpRunner>;
