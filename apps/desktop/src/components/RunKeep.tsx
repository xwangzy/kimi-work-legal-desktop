/** 做完的任务：存成我的技能、记一条办案要点（V55 R-29、C3）。AI 只整理草稿，逐项看过改过、律师点保存才算。 */
import { useState } from "react";
import { nav } from "../App.tsx";
import { learnedApi, type MethodDraft } from "../api-learned.ts";
import { methodStart } from "../lib/learned-page.ts";
import { MethodEditor, PointEditor } from "./LearnedEditors.tsx";
import { saveToKb } from "./KbSave.tsx";
import { SkillHints } from "./SkillHints.tsx";
import { WaitBlock } from "./Loading.tsx";
import { RecurringEditor } from "./RecurringEditor.tsx";
import { Modal } from "./Modal.tsx";
import { Icon } from "./Icons.tsx";

export function RunKeep({ answer, runId, matter, skill, skillTitle, repeat, method }: { /** 这次的答复（真名已换回），存进知识库时先放进去给律师删改 */ answer?: string; /** 这次按自己的哪个技能做的 */ method?: string | null;  runId: string; matter: { matter_id: string; title: string }; skill: string | null; skillTitle?: string | null; /** 能设成定时再做的任务的名称 */ repeat?: string | null }) {
  const [at, setAt] = useState<"point" | "timed" | { since: number } | { fail: string } | { draft: MethodDraft; own: boolean } | null>(null);
  const [saved, setSaved] = useState<{ text: string; go: string; path: string } | null>(null);
  const draft = (): void => {
    const since = Date.now();
    setSaved(null);
    setAt({ since });
    // 等的时候关掉了窗口：整理结果回来也不再弹出
    const live = (cur: unknown): boolean => !!cur && typeof cur === "object" && "since" in cur && (cur as { since: number }).since === since;
    learnedApi.draftMethod(runId).then((d) => setAt((c) => (live(c) ? { draft: d, own: false } : c)), (e) => setAt((c) => (live(c) ? { fail: (e as Error).message } : c)));
  };
  const blank = (): MethodDraft => ({ title: "", purpose: "", base_skill: skill, from_run_id: runId, source_matter_id: matter.matter_id, scope: {}, steps: [], checks: [], problem: null });
  return (
    <>
    <SkillHints only={method ?? (skill ? `skill:${skill}` : null)} onSaved={(text) => setSaved({ text, go: "去看", path: "/methods/mine" })} />
    <div className="lk-keep" role="group" aria-label="留着以后用">
      <button type="button" className="lk-keep-btn" title="把这次的做法存成我的技能" onClick={draft}><Icon.sparkle />存成技能</button>
      {answer && <button type="button" className="lk-keep-btn" title="把答复里管用的留下来，存进知识库" onClick={() => saveToKb({ source: { run_id: runId }, body: answer })}><Icon.book />存进知识库</button>}
      <button type="button" className="lk-keep-btn" title="记一条办案要点，以后的任务会带上" onClick={() => { setSaved(null); setAt("point"); }}><Icon.pen />记要点</button>
      {repeat && <button type="button" className="lk-keep-btn" onClick={() => { setSaved(null); setAt("timed"); }}><Icon.clock />定时再做</button>}
      {saved && <span role="status" className="lk-hint">{saved.text}<button type="button" className="btn-link" onClick={() => nav(saved.path)}>{saved.go}</button></span>}
      {at === "timed" && repeat && <RecurringEditor sources={[{ run_id: runId, name: repeat, matter_title: matter.title }]} onClose={() => setAt(null)} onSaved={(i) => { setAt(null); setSaved({ text: `已设好：${i.cadence_text}。`, go: "去看", path: "/tasks/timed" }); }} />}
      {at === "point" && <PointEditor source={matter} onClose={() => setAt(null)} onSaved={(i) => { setAt(null); setSaved({ text: "记下了。", go: "去看", path: `/learned/${i.item_id}` }); }} />}
      {at && typeof at === "object" && "since" in at && (
        <Modal title="存成我的技能" onClose={() => setAt(null)}>
          <WaitBlock variant="inline" title="正在把这次的做法整理成步骤…" hint="看任务说明、你的回答和意见、你亲手改过的地方。整理完先给你看，你点保存才算。" longHint="比平时慢。可以先关掉，回头再点一次。" since={at.since} />
        </Modal>
      )}
      {at && typeof at === "object" && "fail" in at && (
        <Modal title="存成我的技能" onClose={() => setAt(null)}>
          <p role="alert">没有整理出来：{at.fail}</p>
          <div className="modal-actions">
            <button type="button" className="btn-ghost" onClick={() => setAt({ draft: blank(), own: true })}>自己写步骤</button>
            <button type="button" className="btn-primary" onClick={draft}>再试一次</button>
          </div>
        </Modal>
      )}
      {at && typeof at === "object" && "draft" in at && (
        <MethodEditor draft={at.draft} {...((at.draft.base_title ?? skillTitle) ? { baseTitle: (at.draft.base_title ?? skillTitle)! } : {})} lead={at.own ? "写清每一步做什么、看哪类材料、写到哪里。" : "AI 按这次任务整理的草稿，请逐条看一遍：不对的改掉，带案情的换成一般说法。"} onClose={() => setAt(null)} onSaved={(i) => { setAt(null); setSaved({ text: `已存成〈${i.body.title}〉。`, go: "用它开始", path: methodStart(i.item_id) }); }} />
      )}
    </div>
    </>
  );
}
