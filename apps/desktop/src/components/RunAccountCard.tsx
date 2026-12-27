/** 任务页：这次看了什么、没看什么、替你定了什么（V56）。一行结论，点开看明细；数据只来自本机账本。 */
import { useEffect, useState, type ReactNode } from "react";
import { api, type RunAccount } from "../api.ts";
import { accountFlags, accountHead, decidedForYou, lawMissingText, readLimits } from "../lib/run-account.ts";

const names = (l: readonly string[], n = 8): string => `${l.slice(0, n).map((x) => `《${x}》`).join("")}${l.length > n ? ` 等 ${l.length} 份` : ""}`;

export function RunAccountCard({ runId, blanks }: { runId: string; blanks: readonly string[] }): ReactNode {
  const [a, setA] = useState<RunAccount | null>(null);
  useEffect(() => {
    let live = true;
    setA(null);
    api.runAccount(runId).then((r) => live && setA(r), () => {});
    return () => {
      live = false;
    };
  }, [runId]);
  if (!a || (!a.tracked && a.law.articles + a.external.length + a.calc.length + (a.before?.articles ?? 0) === 0)) return null;
  const limits = readLimits(a);
  const n = accountFlags(a, blanks);
  const rows: [string, ReactNode][] = [];
  if (a.unread.length > 0) rows.push(["没读的材料", names(a.unread)]);
  if ((a.left_out ?? []).length > 0) rows.push(["没带给助手的材料", names(a.left_out!)]);
  if (limits.length > 0)
    rows.push([
      "没读全的地方",
      <ul key="l">
        {limits.map((l) => (
          <li key={l.note}>
            {l.note}：{names(l.names)}
          </li>
        ))}
      </ul>,
    ]);
  const decided = decidedForYou(a, blanks);
  if (decided.length > 0)
    rows.push([
      "替你定了什么",
      <ul key="d">
        {decided.map((x) => (
          <li key={x}>{x}</li>
        ))}
        {/* 正文里的取舍没有逐条记录：说清楚为什么没列，不硬猜 */}
        <li className="muted">正文里选哪个依据、略过哪项主张，系统没有逐条记录，没法列在这里，请在成果里核对</li>
      </ul>,
    ]);
  const miss = lawMissingText(a);
  if (miss) rows.push(["本机法规库没有的", miss]);
  for (const e of a.external) rows.push([e.ok ? `查了${e.label}` : `${e.label}没查成`, [e.summary, e.note].filter(Boolean).join("：")]);
  if (a.read.length > 0) rows.push([a.before ? "这一轮读过的材料" : "读过的材料", names(a.read.map((f) => f.name), 20)]);
  if (a.before && a.before.read.length > 0) rows.push(["此前读过的材料", names(a.before.read.map((f) => f.name), 20)]);
  return (
    <details className="run-account">
      <summary>
        <span>{accountHead(a)}</span>
        {n > 0 && <span className="run-account-n">{n} 处要留意</span>}
      </summary>
      <dl>
        {rows.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}
