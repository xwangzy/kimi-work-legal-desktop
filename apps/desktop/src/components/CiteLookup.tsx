/** 本机核不了的引用，一键拿去华宇元典核（V57 D-693）：发出的只有法名、条号和案号；二十秒左右出结果，核完就地刷新。 */
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { api } from "../api.ts";
import { research, type AskQuote } from "../api-research.ts";
import { lookupOf } from "../lib/cite-groups.ts";
import type { CitationItem } from "../lib/citation-review.ts";
import { BusyLabel } from "./Loading.tsx";

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export function CiteLookup({ items, matterId, onDone }: { items: readonly CitationItem[]; matterId: string; onDone: () => void }): ReactNode {
  const ask = useMemo(() => lookupOf(items), [items]);
  const [open, setOpen] = useState<boolean | null>(null);
  const [quote, setQuote] = useState<AskQuote | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  useEffect(() => {
    let live = true;
    // 本机版没有云端，整块不出现；没开通的说一句，管理员知道去哪开
    api.quotaStatus().then((q) => live && setOpen(q.mode === "control_plane" && q.research ? q.research.sources.includes("yuandian_law") : null)).catch(() => {});
    if (ask) research.quote(ask.request).then((q) => live && setQuote(q)).catch(() => {});
    return () => {
      live = false;
    };
  }, [ask]);
  if (!ask || open === null) return null;
  if (!open) return <p className="cite-ask-line">本所开通华宇元典后，这 {ask.count + ask.rest} 处可以一键核对。</p>;
  const go = async (): Promise<void> => {
    setBusy(true);
    setErr("");
    try {
      const { job_id } = await research.ask(matterId, ask.request);
      for (;;) {
        await wait(1500);
        const j = await research.get(matterId, job_id);
        if (j.status === "queued" || j.status === "running") continue;
        if (j.status !== "done") throw new Error(j.error?.message ?? "这次没有查成，可以再试一次");
        break;
      }
      onDone();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="cite-ask">
      <button type="button" className="btn-ghost btn-sm" disabled={busy || quote?.ok === false} aria-busy={busy} onClick={() => void go()}>
        <BusyLabel busy={busy} busyText="正在核对，约二十秒">用华宇元典核对这 {ask.count} 处</BusyLabel>
      </button>
      <span className="cite-ask-line">{err || (quote?.ok === false ? quote.message : [quote?.cost?.replace(/^华宇元典/, ""), ask.rest > 0 ? `还有 ${ask.rest} 处，核完再点一次` : ""].filter(Boolean).join("；"))}</span>
    </div>
  );
}
