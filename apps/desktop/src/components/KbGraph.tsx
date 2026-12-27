/** 关系图（V57 D-747）：以一条知识或一个事项为中心。右侧先给一跳的小图，放大后可看两跳、筛类别。点哪个去哪个。 */
import { useEffect, useMemo, useState } from "react";
import { nav } from "../App.tsx";
import { kbApi, type Graph, type GraphNode } from "../api-kb.ts";
import { docHref } from "../lib/doc-page.ts";
import { layout, NODE_KINDS, NODE_TEXT, nodeHref } from "../lib/kb-graph.ts";
import { ListSkeleton, LoadError } from "./Loading.tsx";
import { Modal } from "./Modal.tsx";

type At = { id: string } | { matter_id: string };
const keyOf = (at: At): string => ("id" in at ? at.id : at.matter_id);

function Drawing({ g, size, off, max, onGo }: { g: Graph; size: { w: number; h: number }; off?: ReadonlySet<GraphNode["kind"]>; max?: number; onGo: () => void }) {
  const l = useMemo(() => layout(g, size, off, max), [g, size.w, size.h, off, max]);
  const go = (n: GraphNode): void => {
    const to = n.kind === "artifact" ? docHref(n.id.slice(9), n.label) : nodeHref(n);
    if (!to || n.id === g.center) return;
    onGo();
    nav(to);
  };
  return (
    <>
      <svg className="kb-graph" viewBox={`${l.box.x} ${l.box.y} ${l.box.w} ${l.box.h}`} role="group" aria-label={`关系图：${l.nodes.length} 个，${l.edges.length} 处联系`}>
        {l.edges.map((e, i) => <line key={i} x1={e.from.x} y1={e.from.y} x2={e.to.x} y2={e.to.y} />)}
        {l.nodes.map((n) => {
          const to = n.id !== g.center && (n.kind === "artifact" || nodeHref(n));
          return (
            <g key={n.id} transform={`translate(${n.x} ${n.y})`} className={`kb-node is-${n.kind}${n.id === g.center ? " is-center" : ""}${n.trouble ? " is-bad" : ""}${to ? " can-go" : ""}`} {...(to ? { role: "link", tabIndex: 0, onClick: () => go(n), onKeyDown: (e: React.KeyboardEvent) => e.key === "Enter" && go(n) } : {})} aria-label={`${NODE_TEXT[n.kind]}：${n.label}${n.trouble ? "，要重新核对" : ""}${n.id === g.center ? "，当前" : ""}`}>
              <title>{`${NODE_TEXT[n.kind]}${n.shared ? "（团队共用）" : ""}：${n.label}${n.trouble ? "（引的法条有变化）" : ""}`}</title>
              <circle r={n.id === g.center ? 8 : 6} />
              <text y={22}>{n.short}</text>
            </g>
          );
        })}
      </svg>
      {l.more > 0 && <p className="lk-hint">还有 {l.more} 个没有画出来。</p>}
    </>
  );
}

/** 放大看：一跳或两跳，按类别筛。 */
export function KbGraphDialog({ at, title, onClose }: { at: At; title?: string; onClose: () => void }) {
  const [hops, setHops] = useState<1 | 2>(2);
  const [g, setG] = useState<Graph | null>(null);
  const [err, setErr] = useState("");
  const [off, setOff] = useState<ReadonlySet<GraphNode["kind"]>>(new Set());
  const load = (): void => {
    setErr("");
    kbApi.graph(at, hops).then(setG, (e) => setErr((e as Error).message));
  };
  useEffect(load, [keyOf(at), hops]);
  const count = (k: GraphNode["kind"]): number => g?.nodes.filter((n) => n.kind === k && n.id !== g.center).length ?? 0;
  return (
    <Modal title={((t) => (t ? `〈${t}〉的关系图` : "关系图"))(title ?? g?.nodes.find((n) => n.id === g.center)?.label)} size="xl" onClose={onClose}>
      {err ? (
        <LoadError what="关系图" message={err} onRetry={load} />
      ) : !g ? (
        <ListSkeleton rows={5} label="正在画关系图" />
      ) : (
        <>
          <div className="kb-graph-bar">
            <div className="seg" role="radiogroup" aria-label="看到多远">
              {([[1, "直接相关"], [2, "再远一层"]] as const).map(([h, label]) => <button key={h} type="button" role="radio" aria-checked={hops === h} className={`seg-btn${hops === h ? " on" : ""}`} onClick={() => setHops(h)}>{label}</button>)}
            </div>
            <div className="kb-kinds" role="group" aria-label="看哪些">
              {NODE_KINDS.filter((k) => count(k) > 0).map((k) => (
                <label key={k} className="lk-check">
                  <input type="checkbox" checked={!off.has(k)} onChange={(e) => setOff((s) => ((n) => (e.target.checked ? n.delete(k) : n.add(k), n))(new Set(s)))} />
                  <span><i className={`kb-dot is-${k}`} aria-hidden="true" />{NODE_TEXT[k]} {count(k)}</span>
                </label>
              ))}
            </div>
          </div>
          <Drawing g={g} size={{ w: 960, h: 540 }} off={off} onGo={onClose} />
        </>
      )}
    </Modal>
  );
}

/** 右侧小图：直接相关的十来个。没有联系时不画。 */
export function KbMiniGraph({ at, title, nonce }: { at: At; title: string; nonce?: unknown }) {
  const [g, setG] = useState<Graph | null>(null);
  const [big, setBig] = useState(false);
  useEffect(() => {
    let live = true;
    kbApi.graph(at, 1).then((x) => live && setG(x), () => live && setG(null));
    return () => {
      live = false;
    };
  }, [keyOf(at), nonce]);
  if (!g || g.nodes.length < 2) return null;
  return (
    <section className="kb-side-sec">
      <h3>关系图<button type="button" className="btn-link" onClick={() => setBig(true)}>放大看</button></h3>
      <Drawing g={g} size={{ w: 280, h: 200 }} max={11} onGo={() => {}} />
      {big && <KbGraphDialog at={at} title={title} onClose={() => setBig(false)} />}
    </section>
  );
}
