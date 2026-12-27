/** ⑤ 修改之后怎么收尾：补改一次、把没落实的如实写给律师、决定这次任务记成功还是部分完成。 */
import { REVIEW_SEQ } from "./limits.ts";
import { LIVE_ARTIFACT } from "../../services/attempt-supersede.ts";
import { reviewFailureReason, revisedSinceFix } from "../review-material.ts";
import { type ReviewFinding, withFollowUpNote } from "../../services/independent-review.ts";
import { withCheckNote } from "../../services/reply-handling.ts";
import { registerArtifact } from "../run-context.ts";
import { cutKeepingTokens } from "../../services/artifact-title.ts";
import type { ReviewRoom } from "./room.ts";
import type { ReviewResult } from "./first-review.ts";
import type { FixResult, FixRunner } from "./fix.ts";
import type { FollowUpRunner } from "./follow-up.ts";
type StageEnd = { remaining: string[]; partial: boolean };
const none: StageEnd = { remaining: [], partial: false };
const lostFinding = (lost: readonly string[], no: number): ReviewFinding => ({
  no,
  where: "上一次修改涉及的各段",
  problem: `改稿时有 ${lost.length} 句话不见了，复核意见没有点名要删：${lost.slice(0, 12).map((s) => `“${cutKeepingTokens(s, 160)}”`).join("；")}`,
  basis: "修改前后两版逐句对照",
  fix: "逐句看：只有这一句里的事实、证据、数额现在全文都找不到、又确实用得上的，才加回原来的位置；意思已经在别处写过的、被新说法代替的、讲改稿经过的（“原稿……现统一为”）、为压缩篇幅删掉的，一律不加回，只在“独立复核处理情况”这一条里用一句话写明，不写进答复正文",
  must: false,
  level: "should",
});

const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n)}…` : s);
/** 给律师看的一条：哪份文件哪一处、什么问题、要做什么。只写条号等于让律师自己去另一份文件里对。 */
export function openLine(f: Pick<ReviewFinding, "no" | "where" | "problem">, elsewhere?: string): string {
  if (elsewhere) return `《${elsewhere}》里还留着同样的说法（${f.where}那一处已经改好）：${clip(f.problem.split(/(?<=[。；])/)[0]!.replace(/[。；]$/, ""), 90)}。改好再用，改法见《独立复核意见》第 ${f.no} 条`;
  return `${f.where}还没改好：${clip(f.problem.split(/(?<=[。；])/)[0]!.replace(/[。；]$/, ""), 90)}。改好再用，改法见《独立复核意见》第 ${f.no} 条`;
}
/** 头一句，书名号、引号里的标点不算断句（文件名里带冒号的，原来截成“答复里说《给权知夏的说明”）；太长的截在书名号外面。 */
const firstOf = (t: string): string => /^(?:《[^》]*》|“[^”]*”|[^。；：《“]|[《“])*/.exec(t)![0].trim();
const placeOf = (f: Pick<ReviewFinding, "where" | "problem">): string => {
  const where = f.where.replace(/^《([^》]+)》\1$/, "《$1》");
  const cut = clip(`${where}：${firstOf(f.problem)}`, 60);
  const open = cut.lastIndexOf("《");
  return open > cut.lastIndexOf("》") && open > 8 ? `${cut.slice(0, open).replace(/[，、：\s]+$/, "")}…` : cut;
};
export function residueLine(f: Pick<ReviewFinding, "where">, note: string, elsewhere?: string): string {
  const said = [...note.matchAll(/“([^”]{2,60})”/g)].at(-1)?.[1];
  return `${f.where}已经按复核意见改过，${elsewhere ? `《${elsewhere}》里` : ""}可能还有一处没跟着改${said ? `（“${said}”）` : ""}：请看一眼`;
}

export async function settleFix(room: ReviewRoom, review: ReviewResult, fix: FixResult, runFix: FixRunner, runFollowUp: FollowUpRunner): Promise<StageEnd> {
  const { ctx, run, runId, attemptId, db } = room;
  const firstMust = review.findings.filter((f) => f.must);
  const must = firstMust.length;
  if (must === 0) return none;
  let untouched = (fix.revised ?? revisedSinceFix(db, runId, run.matter_id).versions) === 0;
  let fu = await runFollowUp(firstMust, review.findings, null);
  // ⑤ 补改一次（V55）：回看仍没落实的、修改时新带进来的不一致，交回原会话只改这几处，再核一遍。只补一次：还不成的如实留给律师。
  // 请求之间的冲突（introduced）不在其内——哪一项该留是律师的事，系统不替改
  const left = [...firstMust.filter((f) => fu.items.some((i) => i.no === f.no && (i.verdict === "open" || i.residue))).map((f) => withFollowUpNote(f, fu.items)), ...(fu.fresh_findings ?? [])];
  // 第一轮放不下的几条跟着补改一起处理；其中有必须核对的，单为它们也再改一次
  const base = Math.max(...review.findings.map((f) => f.no), ...left.map((f) => f.no));
  const more = (review.leftover ?? []).map((f, i) => ({ ...f, no: base + i + 1 }));
  if (left.length > 0 || more.some((f) => f.must)) {
    // 反正要再改一次，把改稿时不见了的句子一并交回：误删的加回去，该删的说明理由（此前只列给律师看，律师得自己去旧版里找）
    const gone = fu.lost ?? [];
    const again = await runFix(gone.length > 0 ? [...left, ...more, lostFinding(gone, base + more.length + 1)] : [...left, ...more], true);
    if (again.status !== "start_failed") {
      if ((again.revised ?? revisedSinceFix(db, runId, run.matter_id).versions) > 0) untouched = false;
      const second = await runFollowUp([...left, ...more.filter((f) => f.must)], [...review.findings, ...(fu.fresh_findings ?? []), ...more], fu.items);
      if (second.ok) fu = second;
    }
  }
  const at = new Map([...left, ...more, ...(fu.fresh_findings ?? []), ...review.findings].map((f) => [f.no, f]));
  const open = fu.items.filter((i) => i.verdict === "open").map((i) => i.no);
  const lost = fu.lost ?? [];
  const lostNote = `改稿时有 ${lost.length} 句话不见了，复核意见并没有点名要删（如“${cutKeepingTokens(lost[0] ?? "", 40)}”）：逐句列在《独立复核意见》末尾，请看一眼要不要留`;
  // 复核改过的日期和金额（D-480）：复核也会把对的改错，告诉律师先看这几处
  const changed = fu.changed ?? [];
  const changedNote = `按复核意见改稿时换掉了 ${changed.length} 处日期或金额（如 ${changed[0]?.from[0] ?? ""} 换成 ${changed[0]?.to[0] ?? ""}）：改前改后列在《独立复核意见》末尾，递交前请逐处看一眼`;
  const unknown = fu.items.filter((i) => i.verdict === "unknown").map((i) => i.no);
  const fresh = fu.fresh ?? [];
  const introduced = fu.introduced ?? [];
  const uncheckedNote = `独立复核标为必须改的意见里，第 ${unknown.join("、")} 条的处理结果没有核对出来：请对照《独立复核意见》核对`;
  const openLines = open.slice(0, 3).flatMap((no) => (at.has(no) ? [openLine(at.get(no)!, fu.items.find((i) => i.no === no)?.elsewhere)] : []));
  const openRest = open.length - openLines.length;
  const gaps = fu.gaps ?? [];
  const gapNote = `改稿之后有 ${gaps.length} 项没有核成：${gaps.slice(0, 2).map((g) => g.text.split(/(?<=。)/)[0]).join("")}${gaps.length > 2 ? "其余" : "请"}见《独立复核意见》末尾“没有核成的”一节${gaps.length > 2 ? "，请自己看一遍" : "，自己看一遍"}`;
  const takenOut = fu.takenOut ?? [];
  const takenNotes = takenOut.length > 0 ? [`改稿时从证据目录里拿掉了 ${takenOut.length} 份：${takenOut.slice(0, 4).map((x) => `“${cutKeepingTokens(x, 30)}”`).join("、")}${takenOut.length > 4 ? "等" : ""}。请看一眼该不该拿掉；我方拿得到的，应当照列`] : [];
  const clashAll = fu.clashes ?? [];
  const clashNotes = [...clashAll.slice(0, 3).map((x) => `${x}：没有再改，留不留请你定`), ...(clashAll.length > 3 ? [`另有 ${clashAll.length - 3} 处也没有再改，列在《独立复核意见》末尾“补改以后又查出来”一节，请看一眼`] : [])];
  const known = open.length > 0 || fresh.length > 0 || introduced.length > 0;
  if (!fu.ok && !known) {
    // 回看没做成：改过稿的不降级（复核与修改都做了），如实提示；一个字没改、又没核出有没有道理的，必须改的意见等于没处理，记部分完成
    return {
      remaining: [
        untouched
          ? `独立复核提出 ${must} 条必须改的意见，助手没有改动文件：每条的理由在《独立复核意见》末尾，请逐条看一眼`
          : `独立复核提出 ${must} 条必须改的意见，已交回修改，但修改结果没有核对成（${reviewFailureReason(fu.error)}）：请对照《独立复核意见》核对`,
        ...(gaps.length > 0 ? [gapNote] : []),
        ...takenNotes,
        ...clashNotes,
      ],
      partial: untouched,
    };
  }
  // “必须改”没有落到文件里、或修改轮新带进来算式不等、或改出了相反的请求前提：成果里留着已知问题，不记成功
  if (known) {
    // 最终答复与回看结论对齐（第 57 批全量验收，庭审提纲一单）：起草方在答复里写“已改……均能定位”，回看核对最新版文件后判第 1 条未落实，
    // 律师在同一页看到“已改”和“未落实”两种相反说法。在最终答复第一段后面加一段系统核对结论（登记为同名答复的新版本），以它为准
    await ctx.step("independent_review_reply_note", async () => {
      const row = db.get<{ storage_uri: string; filename: string; kind: string }>(
        `SELECT storage_uri, filename, kind FROM artifact_versions WHERE run_id = ? AND matter_id = ? AND kind IN ('a1_agent_draft','a1_agent_draft_partial') AND ${LIVE_ARTIFACT} ORDER BY created_at DESC, version DESC LIMIT 1`,
        [runId, run.matter_id],
      );
      if (!row) return { ok: false };
      // 只写哪一处、什么问题：核对经过、判断理由在《独立复核意见》末尾，不占律师先看结论的地方（V57 第七轮律师评审，D-903）
      const left = (no: number) => fu.items.find((i) => i.no === no)?.elsewhere;
      const notes = open.map((no) => `第 ${no} 条${at.has(no) ? `（${placeOf(left(no) ? { ...at.get(no)!, where: `《${left(no)}》` } : at.get(no)!)}）` : ""}`);
      const openPart = notes.length > 0 ? `复核意见${notes.join("、")}，在文件里没有核到改动，用之前看一眼；为什么这样判，见《独立复核意见》末尾。` : "";
      const freshPart = fresh.length > 0 ? `修改轮之后系统重新核对，还有没改好的：${fresh.join("；")}。请核对改正后再使用。` : "";
      const introducedPart = introduced.length > 0 ? `修改引入冲突（交你判断，系统没有改动文字）：对照修改前的版本，这一轮改动后出现了不能并用的请求——${introduced.join("；")}。` : "";
      const note = `> **系统核对**：${openPart}${freshPart}${introducedPart}`;
      const stored = ctx.deps.blobs.put(Buffer.from(withCheckNote(ctx.deps.blobs.read(row.storage_uri).toString("utf8"), note), "utf8"), run.matter_id);
      db.tx(() => registerArtifact(ctx, run, runId, attemptId, { kind: row.kind, filename: row.filename, sha256: stored.sha256, storage_uri: stored.storage_uri, manifest: { stage: "independent_review_followup", note: "最终答复：第一段后面加了回看的核对结论（与文件不一致的说法以核对结论为准）" } }, REVIEW_SEQ.replyNote));
      return { ok: true };
    });
    return {
      remaining: [
        ...openLines,
        ...(openRest > 0 ? [`${openLines.length > 0 ? "另有" : "有"} ${openRest} 条必须改的意见没有落实到文件：见《独立复核意见》末尾的“回看”一节，处理后再使用`] : []),
        ...(unknown.length > 0 ? [uncheckedNote] : []),
        ...(gaps.length > 0 ? [gapNote] : []),
        ...takenNotes,
        ...clashNotes,
        ...(changed.length > 0 ? [changedNote] : []),
        ...(lost.length > 0 ? [lostNote] : []),
        ...fresh.slice(0, 3).map((x) => `改稿之后再核对：${x}`),
        ...(fresh.length > 3 ? [`改稿之后还有 ${fresh.length - 3} 处对不上，见最终答复里的“系统核对”`] : []),
        ...introduced.slice(0, 3).map((x) => `这次改动让两处说法对不上，请你定用哪个：${x}`),
      ],
      partial: true,
    };
  }
  const residue = fu.items.filter((i) => i.residue);
  // 助手以“律师已确认”为由留下、而材料里写着相反情况的说法：不替律师改，但要让律师再看一眼（V56，D-595）
  const again = fu.items.filter((i) => i.verdict === "justified" && /请律师再定/.test(i.note));
  const soft = [...again.slice(0, 3).map((i) => `这句话照你原来的意思留着，但材料里有相反的记载，请再定一次：${i.note.replace(/^.*?请律师再定[：:]?/, "").slice(0, 200)}`), ...residue.slice(0, 3).flatMap((i) => (at.has(i.no) ? [residueLine(at.get(i.no)!, i.note, i.elsewhere)] : [])), ...(unknown.length > 0 ? [uncheckedNote] : []), ...(gaps.length > 0 ? [gapNote] : []), ...takenNotes, ...clashNotes, ...(changed.length > 0 ? [changedNote] : []), ...(lost.length > 0 ? [lostNote] : [])];
  // 一个字没改、又没核出改没改好的：必须改的意见等于没处理，不记完成（架构复评 N4）
  if (soft.length > 0) return { remaining: soft, partial: untouched && unknown.length > 0 };
  return none;
}

export function unfinishedFix(room: ReviewRoom, review: ReviewResult, fix: FixResult): StageEnd {
  const { run, runId, db } = room;
  // 复核提出了意见而修改没做完：已知问题未处理，记部分完成并写明（文书是复核前或处理到一半的版本）
  if (fix.status === "partial") return { remaining: [`独立复核意见已交回助手处理，处理没有全部完成：请对照《独立复核意见》核对`], partial: true };
  // 修改轮没做完时，助手可能已经用文书工具改出了新版本（工具当场登记，不随修改轮超时作废）——不能一律说“文书是复核前的版本”
  // （V13 真实走查 W4：修改轮 15 分钟超时，意见书已改出第 4～6 版、计算表第 3 版，提示却写“文书是复核前的版本”）
  const why = fix.status === "timed_out" ? "超过时限" : fix.error ?? fix.status;
  const revised = revisedSinceFix(db, runId, run.matter_id).filenames;
  if (revised.length > 0) {
    return { remaining: [`独立复核提出 ${review.findings.length} 条意见，助手按意见改出了新版本（${revised.map((f) => `《${f.replace(/\.(docx|xlsx)$/i, "")}》`).join("")}），但修改没有全部完成（${why}），也没有逐条说明怎么处理的：请以最新版本为准，按《独立复核意见》逐条核对哪些已改`], partial: true };
  }
  return { remaining: [`独立复核提出 ${review.findings.length} 条意见，交回助手修改没有完成（${why}）：文书是复核前的版本，请按《独立复核意见》逐条核对`], partial: true };
}
