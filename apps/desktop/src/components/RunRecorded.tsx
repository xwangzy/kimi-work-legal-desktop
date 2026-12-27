/**
 * 本次记下了这些（V55 04 §4.2）：任务结束时写回事项记录的本案指示、依据、回应理由与新事实，列给律师看，可以改、可以不要。
 * 没写回过的任务（快速问答、非诉讼文书）不显示。
 */
import { useEffect, useState } from "react";
import { nav } from "../App.tsx";
import { casework, type RecordedView } from "../api-casework.ts";
import { lawLines, recordedHead } from "../lib/recorded.ts";

export function RunRecorded({ matterId, runId, canWrite }: { matterId: string; runId: string; canWrite: boolean }) {
  const [r, setR] = useState<RecordedView | null>(null);
  const [edit, setEdit] = useState<{ id: string; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [each, setEach] = useState(false);
  const [kept, setKept] = useState<string[]>([]);
  useEffect(() => {
    let on = true;
    casework.recorded(matterId, runId).then((x) => on && setR(x.recorded), () => undefined);
    return () => {
      on = false;
    };
  }, [matterId, runId]);
  const head = r ? recordedHead(r) : "";
  if (!r || (!head && kept.length === 0)) return null;
  const any = r.instructions.length + r.authorities.length + r.reasons.length + r.facts > 0;
  const act = async (f: () => Promise<unknown>): Promise<void> => {
    setBusy(true);
    setErr("");
    try {
      await f();
      setR((await casework.recorded(matterId, runId)).recorded);
      setEdit(null);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const { laws, rest } = lawLines(r.authorities);
  const dropLaw = (id: string) => canWrite && <button type="button" className="btn-link" disabled={busy} onClick={() => void act(() => casework.setAuthority(matterId, { id, active: false }))}>不记这条</button>;
  return (
    <details className="run-recorded">
      <summary>{head || "已记进本案指示"}</summary>
      {any && <p className="muted">依据、事实和理由，以后在这个事项里都用得上。你的要求只管这件任务和它的追问；整个案子都要照做的，点一下。</p>}
      {(r.instructions.length > 0 || kept.length > 0) && (
        <section>
          <h4 className="run-recorded-kind">你的要求</h4>
          <ul>
            {r.instructions.map((x) => (
              <li key={x.id}>
                {edit?.id === x.id ? (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void act(() => casework.setInstruction(matterId, { id: x.id, text: edit.text }));
                    }}
                  >
                    <input aria-label="本案指示" autoFocus maxLength={1000} value={edit.text} onChange={(e) => setEdit({ id: x.id, text: e.target.value })} />
                    <button type="submit" className="btn-primary btn-sm" disabled={busy || !edit.text.trim()}>保存</button>
                    <button type="button" className="btn-ghost btn-sm" onClick={() => setEdit(null)}>取消</button>
                  </form>
                ) : (
                  <>
                    <span>{x.text}</span>
                    {!x.only_here && <span className="muted">这个案子都照做</span>}
                    {canWrite && x.only_here && <button type="button" className="btn-link" disabled={busy} onClick={() => void act(() => casework.setInstruction(matterId, { id: x.id, whole_case: true }))}>这个案子都照做</button>}
                    {canWrite && <button type="button" className="btn-link" onClick={() => setEdit({ id: x.id, text: x.text })}>改</button>}
                    {canWrite && <button type="button" className="btn-link" disabled={busy} onClick={() => void act(() => casework.setInstruction(matterId, { id: x.id, active: false }))}>不记这条</button>}
                  </>
                )}
              </li>
            ))}
            {kept.map((x) => (
              <li key={`kept-${x}`}>
                <span>{x}</span>
                <span className="muted" role="status">已记进本案指示</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {r.authorities.length > 0 && (
        <section>
          <h4 className="run-recorded-kind">
            采用的依据
            {canWrite && laws.length > 0 && <button type="button" className="btn-link" aria-expanded={each} onClick={() => setEach((v) => !v)}>{each ? "并成一行" : "逐条改"}</button>}
          </h4>
          <ul>
            {each
              ? laws.flatMap((l) => l.items.map((x) => (
                  <li key={x.id}>
                    <span title={x.quote ?? undefined}>《{l.law}》第 {x.no.replace(/^(\d+)/, "$1 条")}</span>
                    {dropLaw(x.id)}
                  </li>
                )))
              : laws.map((l) => (
                  <li key={l.law}>
                    <span>《{l.law}》第 {l.items.map((x, i) => <span key={x.id}>{i > 0 && "、"}<span title={x.quote ?? undefined}>{x.no}</span></span>)} 条</span>
                  </li>
                ))}
            {rest.map((x) => (
              <li key={x.id}>
                <span title={x.quote ?? undefined}>{x.name}</span>
                {dropLaw(x.id)}
              </li>
            ))}
          </ul>
        </section>
      )}
      {(r.reasons.length > 0 || r.facts > 0) && (
        <section>
          <h4 className="run-recorded-kind">事实与回应</h4>
          <ul>
            {r.facts > 0 && (
              <li>
                <span>{r.facts} 条进了事实时间线</span>
                <button type="button" className="btn-link" onClick={() => nav(`/matter/${matterId}/facts`)}>去看</button>
              </li>
            )}
            {r.reasons.map((x) => (
              <li key={x.id}>
                <span>回应第 {x.no} 项“{x.text}”：{x.reason}</span>
                <button type="button" className="btn-link" onClick={() => nav(`/matter/${matterId}/issues/${x.id}`)}>去争点页</button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {r.once.length > 0 && (
        <>
          <p className="muted">下面几句只用在这次改稿，以后的任务不会照着做。</p>
          <ul aria-label="只用在这次改稿的话">
            {r.once.map((x) => (
              <li key={x}>
                <span>{x}</span>
                {canWrite && <button type="button" className="btn-link" disabled={busy} onClick={() => void act(async () => { await casework.setInstruction(matterId, { text: x }); setKept((k) => [...k, x]); })}>以后也照这样</button>}
              </li>
            ))}
          </ul>
        </>
      )}
      {err && <p role="alert" className="activate-error">{err}</p>}
    </details>
  );
}
