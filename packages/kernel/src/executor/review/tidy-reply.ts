/** ⑥ 复核与修改都收尾之后：把最终答复里逐条处理的流水账搬进《独立复核意见》，答复里只留一句（services/reply-handling.ts）。 */
import { REVIEW_SEQ } from "./limits.ts";
import type { Place } from "../../services/round-delta.ts";
import { LIVE_ARTIFACT } from "../../services/attempt-supersede.ts";
import { droppedIn, handlingSection, plainOpening, splitHandling, splitPreamble, withoutSelfPraise } from "../../services/reply-handling.ts";
import { withReplyFixes } from "../../services/small-round.ts";
import { withRealChanges } from "../../services/reply-changes.ts";
import { registerArtifact } from "../run-context.ts";
import type { ReviewRoom } from "./room.ts";

/** 复核开始之后又改的几处：基准是复核时看到的那一版。 */
function laterPlaces(room: ReviewRoom): Place[] {
  const at = room.db.get<{ created_at: string }>(`SELECT created_at FROM run_events WHERE run_id = ? AND type = 'review.started' ORDER BY event_id LIMIT 1`, [room.runId])?.created_at;
  return at ? room.delta({ after: at }).places : [];
}

export async function tidyReply(room: ReviewRoom): Promise<void> {
  const { ctx, run, runId, attemptId, db, targets } = room;
  await ctx.step("independent_review_tidy", async () => {
    const latest = (kinds: string, filename?: string) =>
      db.get<{ storage_uri: string; filename: string; kind: string }>(
        `SELECT storage_uri, filename, kind FROM artifact_versions WHERE run_id = ? AND matter_id = ? AND kind IN (${kinds}) ${filename ? "AND filename = ?" : ""} AND ${LIVE_ARTIFACT} ORDER BY created_at DESC, version DESC LIMIT 1`,
        [runId, run.matter_id, ...(filename ? [filename] : [])],
      );
    const draft = latest("'a1_agent_draft','a1_agent_draft_partial'");
    const note = latest("'a1_review_note'", `独立复核意见-${targets.title}.md`);
    if (!draft) return { moved: 0 };
    const read = ctx.deps.blobs.read(draft.storage_uri).toString("utf8");
    const was = room.asked ? withRealChanges(withReplyFixes(read, room.replyFixes), { later: laterPlaces(room), changed: room.delta().places.length, beyond: room.beyond, unclear: room.beyondUnclear === true }) : read;
    const put = (kind: string, filename: string, text: string, why: string, seq: number): void => {
      const stored = ctx.deps.blobs.put(Buffer.from(text, "utf8"), run.matter_id);
      registerArtifact(ctx, run, runId, attemptId, { kind, filename, sha256: stored.sha256, storage_uri: stored.storage_uri, manifest: { stage: "independent_review_tidy", note: why } }, seq);
    };
    // 没有《独立复核意见》可搬的（没做成复核），答复只改“这一轮改了什么”
    if (!note) {
      if (was !== read) db.tx(() => put(draft.kind, draft.filename, was, "最终答复：这一轮改了什么按前后两版比对的写", REVIEW_SEQ.tidyReply));
      return { moved: 0 };
    }
    // 回看认定还没改好的几条：助手自己说“已改”也不算数
    const seen = db.get<{ payload: string }>(`SELECT payload FROM run_events WHERE run_id = ? AND type = 'review.followup' ORDER BY event_id DESC LIMIT 1`, [runId]);
    const back = seen ? (JSON.parse(seen.payload) as { open?: number[]; unknown?: number[]; settled?: number[]; justified?: number }) : {};
    // 改稿那几轮有没有动过文件：一个字没动的不能写“都改过了”，同一页上面正写着“没有改动文件”（V57 第六轮界面评审该改 2）
    const fixes = db.all<{ payload: string }>(`SELECT payload FROM run_events WHERE run_id = ? AND type = 'review.fix_outcome'`, [runId]).map((x) => JSON.parse(x.payload) as { revised?: number });
    const untouched = fixes.length > 0 && fixes.every((x) => x.revised === 0);
    const first = db.get<{ payload: string }>(`SELECT payload FROM run_events WHERE run_id = ? AND type = 'review.completed' ORDER BY event_id DESC LIMIT 1`, [runId]);
    const asked = first ? ((JSON.parse(first.payload) as { items?: { no: number }[] }).items ?? []).map((x) => x.no) : [];
    const noteNow = ctx.deps.blobs.read(note.storage_uri).toString("utf8");
    const cut = splitHandling(was, { asked, open: back.open ?? [], unknown: back.unknown ?? [], settled: back.settled ?? [], justified: back.justified ?? 0, untouched, total: (noteNow.match(/^### \d+\. /gm) ?? []).length, listed: [...noteNow.matchAll(/^### (\d+)\. /gm)].map((m) => Number(m[1])), dropped: droppedIn(noteNow) });
    const { reply: rest, aside } = splitPreamble(cut.reply);
    const reply = withoutSelfPraise(plainOpening(rest));
    const items = [...cut.items, ...(aside ? [`答复开头原有一段：${aside}`] : [])];
    if (items.length === 0 && reply === read) return { moved: 0 };
    const noteText = items.length === 0 ? "" : `${noteNow.trimEnd()}\n${handlingSection(items)}`;
    db.tx(() => {
      if (noteText) put(note.kind, note.filename, noteText, "独立复核意见：末尾加了助手逐条怎么处理的", REVIEW_SEQ.tidyNote);
      put(draft.kind, draft.filename, reply, items.length > 0 ? "最终答复：逐条处理的说明搬进《独立复核意见》" : "最终答复：开头去掉写给复核人的话", REVIEW_SEQ.tidyReply);
    });
    return { moved: items.length };
  });
}
