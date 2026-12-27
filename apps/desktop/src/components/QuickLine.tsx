/** 一句话入口的一行确认（V55 06 §4.1）：要写什么、预计多久、还差什么；回车开始。 */
import { useEffect, useRef, type ReactNode } from "react";
import { BusyLabel } from "./Loading.tsx";
import { Icon } from "./Icons.tsx";
import { expectText, expectTip, quotaText, type Expect } from "../lib/quick-start.ts";

export function QuickLine(p: {
  title: string;
  gets: string;
  lead: string;
  expect: Expect | null;
  asks: ReactNode[];
  pickSide: boolean;
  /** 列出来的几项都已经有值（从事项、送达登记里带的），只是请他看一眼 */
  known?: boolean;
  why: string;
  canStart: boolean;
  /** 一行里问不完（缺材料、要填的多于三项）：转到全部选项。 */
  full: boolean;
  busy: boolean;
  fast?: boolean;
  onFast?: (v: boolean) => void;
  planFirst?: boolean;
  onPlanFirst?: (v: boolean) => void;
  /** 第一个要填的框：卡片一打开光标就在里面 */
  firstAsk?: string | null;
  onStart: () => void;
  onFull: () => void;
  /** 别的都齐了、只差材料：主按钮直接选文件，加完这一行自己变成“开始” */
  onAdd?: () => void;
  /** 技能只是按字面配上的、又还缺东西：先给“按我写的做”（V56 界面评审：一句小事不必先补材料） */
  unsure?: boolean;
  onSwitch: () => void;
  onPlain: () => void;
  /** 只要一个回答，不出文件（问一句、算个数；V56 界面评审 S5） */
  onAnswer?: () => void;
  onClose: () => void;
  note: string;
  /** 勾了一部分材料时，没带的是哪几份 */
  left?: ReactNode;
  /** V56：会查哪些库、还可能是哪几种做法 */
  route?: ReactNode;
  /** 放在哪个事项里（V56 P0-1）：一直看得见，随手能换；doubt = 原话和这个事项对不上，开始不抢焦点 */
  matter?: string | null;
  doubt?: string | null;
  onMatter?: () => void;
  /** V55 §7：这次会带上的写法与要点 */
  carry?: ReactNode;
  /** 发出去的内容里还有几处像姓名、没换成代号（V57 隐私第十三轮 S1） */
  names?: number;
  onNames?: () => void;
}) {
  const plainFirst = !!p.unsure && p.full;
  const startRef = useRef<HTMLButtonElement>(null);
  const was = useRef(false);
  const box = useRef<HTMLElement>(null);
  // 新版 Chromium 的 scrollIntoView 返回 Promise，不能当作清理函数返回
  useEffect(() => {
    void box.current?.scrollIntoView({ block: "nearest" });
  }, []);
  // 有要填的先填：光标直接进第一个框（律师还在输入框里、或焦点没落在别处时）
  const asked = useRef(false);
  useEffect(() => {
    if (asked.current || !p.firstAsk || p.full || p.doubt) return;
    asked.current = true;
    const a = document.activeElement;
    if (a && a !== document.body && !a.closest(".composer")) return;
    box.current?.querySelector<HTMLElement>(`.quick-asks [data-field="${CSS.escape(p.firstAsk)}"] :is(input, textarea, button)`)?.focus();
  }, [p.firstAsk, p.full, p.doubt]);
  // 能开始时焦点落在“开始”，回车即发起；正在填的时候不抢焦点
  useEffect(() => {
    if (p.canStart && !p.doubt && !was.current) {
      const a = document.activeElement;
      if (!a || a === document.body || a.closest(".composer")) startRef.current?.focus();
    }
    was.current = p.canStart;
  }, [p.canStart]);
  return (
    <section
      ref={box}
      className="quick"
      aria-label={`准备${p.title}`}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Escape") p.onClose();
        // 单行框里回车：填好了就到“开始”，再按一次才发起
        else if (e.key === "Enter" && p.canStart && (e.target as HTMLElement).matches('.quick-asks input[type="text"]')) {
          e.preventDefault();
          startRef.current?.focus();
        }
      }}
    >
      <p className="quick-main">
        准备<b>〈{p.title}〉</b>
        {p.lead ? `：${p.lead}` : p.gets ? `：会得到${p.gets}。` : "。"}
        {p.expect && (
          <span className="quick-time" title={expectTip(p.expect)}>
            {expectText(p.expect)}
            {p.fast ? "，写得更短" : ""}
            {quotaText(p.expect) ? `，${quotaText(p.expect)}` : ""}
          </span>
        )}
      </p>
      {p.matter && (
        <p className={`quick-matter${p.doubt ? " is-doubt" : ""}`} role={p.doubt ? "alert" : undefined}>
          {p.doubt ?? `放在〈${p.matter}〉里做。`}
          {p.onMatter && (
            <button type="button" className={p.doubt ? "btn btn-primary btn-sm" : "btn-link"} onClick={p.onMatter}>
              换一个事项
            </button>
          )}
        </p>
      )}
      {p.left && <p className="quick-matter">{p.left}</p>}
      {p.route}
      {p.asks.length > 0 && (
        <div className="quick-asks">
          <span className="quick-asks-h">{p.pickSide ? "这个事项有多方当事人，请你点一下我方是哪一方" : p.known ? "已经替你带出来了，看一眼对不对" : "还需要知道"}</span>
          {p.asks}
        </div>
      )}
      {p.carry}
      {!!p.names && (
        <p className="quick-matter" role="status">
          另有 {p.names} 处像姓名的文字没换成代号，会照原文发。
          <button type="button" className="btn-link" onClick={p.onNames}>
            去核对
          </button>
        </p>
      )}
      <div className="quick-foot">
        {plainFirst && (
          <button type="button" className="btn btn-primary btn-sm" disabled={p.busy} onClick={p.onPlain}>
            按我写的做
          </button>
        )}
        {!p.full ? (
          <button ref={startRef} type="button" className={p.doubt ? "btn-ghost btn-sm" : "btn btn-primary btn-sm"} disabled={p.busy || !p.canStart} aria-busy={p.busy} onClick={p.onStart}>
            <BusyLabel busy={p.busy} busyText="正在开始…">
              {p.doubt ? "就在这个事项里开始" : <>开始 <span aria-hidden="true">⏎</span></>}
            </BusyLabel>
          </button>
        ) : p.onAdd ? (
          <button type="button" className={plainFirst ? "btn-ghost btn-sm" : "btn btn-primary btn-sm"} disabled={p.busy} aria-busy={p.busy} onClick={p.onAdd}>
            <BusyLabel busy={p.busy} busyText="正在添加…">
              <Icon.plus /> 加材料
            </BusyLabel>
          </button>
        ) : (
          <button type="button" className={plainFirst ? "btn-ghost btn-sm" : "btn btn-primary btn-sm"} onClick={p.onFull}>
            去补齐
          </button>
        )}
        {p.onFast && (
          <label className="quick-fast" title="推理更快、写得更短；核对原文、核验引用和交付前检查不省">
            <input type="checkbox" checked={!!p.fast} onChange={(e) => p.onFast!(e.target.checked)} /> 快一点
          </label>
        )}
        {p.onPlanFirst && !p.full && (
          <label className="quick-fast" title="先把打算怎么做写给你，你同意了才动手；不勾就直接开始">
            <input type="checkbox" checked={!!p.planFirst} onChange={(e) => p.onPlanFirst!(e.target.checked)} /> 先看计划
          </label>
        )}
        <button type="button" className="btn-link" onClick={p.onSwitch}>
          换个技能
        </button>
        <button type="button" className="btn-link" onClick={p.onFull}>
          全部选项
        </button>
        {!plainFirst && (
          <button type="button" className="btn-link" onClick={p.onPlain}>
            不用技能，按我写的做
          </button>
        )}
        {p.onAnswer && (
          <button type="button" className="btn-link" disabled={p.busy} onClick={p.onAnswer} title="只读材料、只给回答，不生成文件">
            直接答，不出文件
          </button>
        )}
        <button type="button" className="icon-btn quick-x" aria-label="收起" title="收起（Esc）" onClick={p.onClose}>
          <Icon.x />
        </button>
      </div>
      {p.why && <p className="quick-why" role="status">{p.why}</p>}
      {p.note && <p className="quick-err" role="alert">{p.note}</p>}
    </section>
  );
}
