/**
 * 问题反馈（V57 D-723）：技能哪里常出错，发给平台去改。律所与本人都打开才发；发出去的只有技能、版本、环节、原因与次数。
 * 这一页回答四件事：开没开、发出去的到底是什么（逐条原文）、平台改了什么、怎么关和怎么删。
 */
import { useCallback, useEffect, useState } from "react";
import { nav } from "../App.tsx";
import { onKernelEvent } from "../api.ts";
import { improveApi, type ImproveItem, type ImproveNote, type ImproveState } from "../api-improve.ts";
import { hitText, itemState, noteText, outcomeText, skillName, wireText } from "../lib/improve.ts";
import { ago } from "../lib/doc-page.ts";
import { ConfirmButton } from "../components/ConfirmButton.tsx";
import { KnowledgeTabs } from "../components/KnowledgeTabs.tsx";
import { ListSkeleton, LoadError } from "../components/Loading.tsx";

const FIRST = 20;

export function FeedbackPage() {
  const [st, setSt] = useState<ImproveState | null>(null);
  const [list, setList] = useState<{ tasks: ImproveItem[]; notes: ImproveNote[] }>({ tasks: [], notes: [] });
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [all, setAll] = useState(false);
  const load = useCallback(async (): Promise<void> => {
    try {
      const s = await improveApi.state();
      if (s.available) setList(await improveApi.items());
      // 读清单时会顺手收一遍做完的任务，条数以收完的为准
      setSt(s.available ? await improveApi.state() : s);
      setErr("");
    } catch (e) {
      setErr((e as Error).message);
    }
  }, []);
  useEffect(() => {
    void load();
    // 打开页面取一次平台的处理结果；连不上就看上次取到的
    improveApi.refresh().then(load, () => {});
    return onKernelEvent((m) => m?.type === "improve.updated" && void load());
  }, [load]);
  const news = st?.available ? st.outcomes.some((o) => !o.seen) : false;
  useEffect(() => {
    if (news) void improveApi.seen().catch(() => {});
  }, [news]);
  const act = async (fn: () => Promise<string>): Promise<void> => {
    setBusy(true);
    setMsg("");
    try {
      setMsg(await fn());
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
      await load();
    }
  };
  return (
    <main className="main">
      <div className="main-wide lk-page">
        <header className="mc-head">
          <div className="mc-head-text">
            <h1 className="page-title">知识库</h1>
          </div>
        </header>
        <KnowledgeTabs at="feedback" />
        {st && !st.available ? null : <p className="lk-lead">技能哪里常出错，可以告诉平台去改。发出去的只有类别和次数：哪个技能、哪一版、在哪一步、什么问题、几次。案情、文件名、当事人、金额和对话都不发。</p>}
        {msg && <p className="lk-msg" role="status">{msg}</p>}
        {err ? (
          <LoadError what="问题反馈" message={err} onRetry={() => void load()} />
        ) : !st ? (
          <ListSkeleton rows={4} label="正在读取问题反馈" />
        ) : !st.available ? (
          <p className="lk-empty">这台电脑没有连接本所的云端账号，用不了问题反馈，也不会向平台发送任何东西。</p>
        ) : (
          <>
            <Consent st={st} busy={busy} onSet={(on) => void act(async () => (await improveApi.set(on), on ? "打开了。从现在起做的任务，做完以后才发。" : "关掉了。还没发出的已经清掉。"))} />
            {st.outcomes.length > 0 && (
              <section className="lk-sec" aria-label="平台改了什么">
                <div className="lk-sec-head"><h2 className="section-title">你反馈的问题，平台改了什么</h2></div>
                <ul className="lk-list">
                  {st.outcomes.map((o) => (
                    <li key={o.key} className="lk-item">
                      <p className="lk-text">{skillName(st.dict, o.skill)}：{hitText(st.dict, o)} {!o.seen && <span className="pill pill-blue">新</span>}</p>
                      <p>{outcomeText(o)}</p>
                      <p className="lk-meta">{ago(o.at)}</p>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {(list.tasks.length > 0 || list.notes.length > 0) && (
              <section className="lk-sec" aria-label="发出的每一条">
                <div className="lk-sec-head">
                  <h2 className="section-title">发出的每一条<span className="lk-count">{[st.sent > 0 ? `已发 ${st.sent} 条` : "", st.pending > 0 ? `${st.pending} 条等着发` : "", st.notes > 0 ? `补充 ${st.notes} 句` : ""].filter(Boolean).join(" · ")}</span></h2>
                  {st.sent + st.notes > 0 && (
                    <ConfirmButton label="要求删除云端的" className="btn-ghost btn-sm" disabled={busy} question="云端把你发过的问题记录和补充说明全部删掉，不能恢复。已经据此改好的技能不受影响。" confirmLabel="删除" onConfirm={() => act(async () => {
                      const r = await improveApi.erase();
                      return `云端已删除 ${r.tasks} 条记录${r.notes > 0 ? `、${r.notes} 句补充` : ""}。`;
                    })} />
                  )}
                </div>
                <ul className="lk-list">
                  {list.notes.map((n) => (
                    <li key={n.wire.id} className="lk-item">
                      <p className="lk-text">“{n.wire.text}” <State i={{ ...n, dropped: null }} /></p>
                      <p className="lk-meta">你补的话 · {noteText(st.dict, n.wire)} · {ago(n.sent_at)}</p>
                      <Raw v={n.wire} />
                    </li>
                  ))}
                  {(all ? list.tasks : list.tasks.slice(0, FIRST)).map((i) => (
                    <li key={i.wire.id} className="lk-item">
                      <p className="lk-text">{wireText(st.dict, i.wire)} <State i={i} /></p>
                      <Raw v={i.wire} go={i.run_id && i.matter_id ? `/run/${i.run_id}/${i.matter_id}` : null} />
                    </li>
                  ))}
                </ul>
                {!all && list.tasks.length > FIRST && <button type="button" className="btn-link" onClick={() => setAll(true)}>看其余 {list.tasks.length - FIRST} 条</button>}
              </section>
            )}
          </>
        )}
      </div>
    </main>
  );
}

function State({ i }: { i: Pick<ImproveItem, "sent_at" | "dropped" | "erased_at"> }) {
  const s = itemState(i);
  return <span className={`pill pill-${s.tone}`}>{s.text}</span>;
}
/** 发给云端的原文，一个字不差。 */
function Raw({ v, go }: { v: unknown; go?: string | null }) {
  return (
    <details className="lk-more">
      <summary>看发出的原文</summary>
      <pre className="lk-raw">{JSON.stringify(v)}</pre>
      {go && <p className="lk-hint">编号换过，对得上哪次任务的只有这台电脑。<button type="button" className="btn-link" onClick={() => nav(go)}>看这次任务</button></p>}
    </details>
  );
}
function Consent({ st, busy, onSet }: { st: Extract<ImproveState, { available: true }>; busy: boolean; onSet: (on: boolean) => void }) {
  const on = st.on_at !== null;
  const firmOff = st.firm.state === "off";
  return (
    <section className="lk-sec" aria-label="开关">
      <div className="lk-who">
        <div>
          <p className="lk-text">把问题类别发给平台</p>
          <p className="lk-meta">{firmOff ? "本所还没有打开这一项，请管理员在云端控制台“风控与审计 · 设置”里打开。" : st.active ? "已打开。任务做完、稿子签发一天后（没签发的七天后）才发。云端不记你的姓名和律所名，只记换过的编号。" : "现在关着，什么都不发。打开之前做的任务也不会补发。"}</p>
        </div>
        <button role="switch" aria-checked={on} aria-label="把问题类别发给平台" className="switch" disabled={busy || (firmOff && !on)} onClick={() => onSet(!on)} />
      </div>
    </section>
  );
}
