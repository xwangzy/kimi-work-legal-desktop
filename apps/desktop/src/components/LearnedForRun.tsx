/**
 * 开始之前：这次会带上哪些写法、要点、本案指示（V55 06 §4.3、§7；04 §6.4）。一行说清数目，点开逐条取消。
 * 来源事项的成员与本事项对不上的，没点“用”就不带；文字里有来源案件当事人的不带，指到改的地方。
 */
import { useEffect, useRef, useState } from "react";
import { nav } from "../App.tsx";
import { learnedApi, type ForRun } from "../api-learned.ts";
import { answerAsk, askText, carryCount, carryLine, isMust, NO_CHOICE, toggleSkip, toggleUse, type LearnedChoice } from "../lib/learned-page.ts";

export function LearnedForRun({ matterId, docs, skill, output, goal, value, onChange }: { matterId: string; docs: readonly string[]; skill?: string | null; output?: string | null; goal: string; value: LearnedChoice; onChange: (c: LearnedChoice) => void }) {
  const [r, setR] = useState<ForRun | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  const [tick, setTick] = useState(0);
  // 换了事项：对上一个事项点过的“用 / 不用”作废
  const at = useRef(matterId);
  useEffect(() => {
    if (at.current === matterId) return;
    at.current = matterId;
    setR(null);
    onChange(NO_CHOICE);
  }, [matterId]);
  useEffect(() => {
    let live = true;
    const t = setTimeout(() => {
      learnedApi
        .forRun(matterId, { ...(skill ? { skill } : {}), ...(output ? { output } : {}), ...(goal ? { goal } : {}) })
        .then((x) => {
          if (!live) return;
          setR(x);
          setFailed(false);
        })
        .catch(() => live && setFailed(true));
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [matterId, skill, output, goal, tick]);

  if (failed) {
    return (
      <p className="lk-run lk-hint">
        没有读到你的写法和要点；照样可以开始，开始时会按同样的规则带上。<button type="button" className="btn-link" onClick={() => setTick(tick + 1)}>再读一次</button>
      </p>
    );
  }
  if (!r || r.use.length + r.ask.length + r.blocked.length + r.instructions.length + (r.elsewhere ?? []).length + (r.links ?? []).length === 0) return null;
  const links = (r.links ?? []).filter((l) => docs.length === 0 || l.docs.every((d) => docs.includes(d)));
  const told = r.instructions.filter((i) => !value.skip.includes(i.id)).length + (r.elsewhere ?? []).filter((i) => value.use.includes(i.id)).length;
  const also = [told > 0 ? `${told} 条本案指示` : "", links.length > 0 ? `${links.length} 处你连起来的原文` : ""].filter(Boolean).join("、");
  // 别的任务里定的那几条不自动带：说一声有几条，要带的点开勾
  const others = r.elsewhere ?? [];
  if (!also && r.instructions.length + others.length + r.use.length + r.ask.length + r.blocked.length === 0) return null;
  const n = carryCount(r, value);
  const off = r.use.filter((i) => !isMust(i) && value.skip.includes(i.item_id)).length;
  const head = r.use.length + r.ask.length > 0 ? carryLine(n, off) : r.blocked.length > 0 ? "有写法或要点这次用不了" : "";
  const kinds = [["style", "写法"], ["point", "办案要点"]] as const;
  return (
    <div className="lk-run" role="group" aria-label="这次会带上的写法和要点">
      <p className="lk-run-line" aria-live="polite">
        {head}{also ? (head ? `；另有 ${also}` : `这次会带上 ${also}`) : ""}
        {others.length > 0 && !others.some((i) => value.use.includes(i.id)) && `${head || also ? "；" : ""}这个案子别的任务里定的 ${others.length} 条要求，这次不带`}
        {n.asks === 0 && <button type="button" className="btn-link" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "收起" : "看看是哪几条"}</button>}
      </p>
      {r.ask.map((a) => {
        const yes = value.use.includes(a.item_id);
        const no = value.skip.includes(a.item_id);
        if ((yes || no) && !open) return null;
        return (
          <div key={a.item_id} className="lk-ask">
            <p><b>{a.text}</b></p>
            <p className="lk-hint">{askText(a)}</p>
            <span className="lk-row-actions">
              <button type="button" className={`btn-ghost btn-sm${yes ? " on" : ""}`} aria-pressed={yes} onClick={() => onChange(answerAsk(value, a.item_id, true))}>用</button>
              <button type="button" className={`btn-ghost btn-sm${no ? " on" : ""}`} aria-pressed={no} onClick={() => onChange(answerAsk(value, a.item_id, false))}>不用</button>
              {!yes && !no && <span className="lk-hint">没选就不带</span>}
            </span>
          </div>
        );
      })}
      {(open || n.asks > 0) && (
        <div className="lk-run-list">
          {kinds.map(([k, label]) => {
            const list = r.use.filter((i) => i.kind === k);
            return (
              list.length > 0 && (
                <fieldset key={k}>
                  <legend>{label}</legend>
                  {list.map((i) => {
                    const must = isMust(i);
                    return (
                      <label key={i.item_id} className="lk-check">
                        <input type="checkbox" checked={must || !value.skip.includes(i.item_id)} disabled={must} onChange={(e) => onChange(toggleSkip(value, i.item_id, e.target.checked))} />
                        <span>{i.text}{i.from_library && <span className="pill pill-gray">{i.from_library}</span>}</span>
                      </label>
                    );
                  })}
                </fieldset>
              )
            );
          })}
          {r.instructions.length > 0 && (
            <fieldset>
              <legend>本案指示（这个案子都照做；这次用不上的去掉勾）</legend>
              {r.instructions.map((i) => (
                <label key={i.id} className="lk-check">
                  <input type="checkbox" checked={!value.skip.includes(i.id)} onChange={(e) => onChange(toggleSkip(value, i.id, e.target.checked))} />
                  <span>{i.text}</span>
                </label>
              ))}
            </fieldset>
          )}
          {[...new Set(others.map((i) => i.from))].map((from) => (
            <fieldset key={from}>
              <legend>“{from}”里定的（这次也要照做的，勾上）</legend>
              {others.filter((i) => i.from === from).map((i) => (
                <label key={i.id} className="lk-check">
                  <input type="checkbox" checked={value.use.includes(i.id)} onChange={(e) => onChange(toggleUse(value, i.id, e.target.checked))} />
                  <span>{i.text}</span>
                </label>
              ))}
            </fieldset>
          ))}
          {links.length > 0 && (
            <fieldset>
              <legend>你连起来的原文（只当材料看；在事项记录里改）</legend>
              <ul className="lk-rows">{links.map((l) => <li key={l.id}>{l.text}</li>)}</ul>
            </fieldset>
          )}
        </div>
      )}
      {r.blocked.map((b) => (
        <p key={b.item_id} className="lk-warn">
          {b.why ? (
            <>“{b.text.replace(/[。；]$/, "")}”这次不带：{b.why}。</>
          ) : (
            <>“{b.text.replace(/[。；]$/, "")}”里有来源案件的当事人，这次不带。<button type="button" className="btn-link" onClick={() => nav(`/learned/${b.item_id}`)}>去改</button></>
          )}
        </p>
      ))}
    </div>
  );
}
