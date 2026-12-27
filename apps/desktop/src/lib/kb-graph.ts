/**
 * 关系图的排布（V57 D-747）：以一条知识或一个事项为中心，一到两跳。力导向用 d3-force（ISC），一次算完再画，不做持续动画；
 * 同一份数据每次排出来一样。标签按方块避让，字不叠在一起。
 */
import { forceCenter, forceLink, forceManyBody, forceSimulation, forceX, forceY, type SimulationNodeDatum } from "d3-force";
import type { Graph, GraphNode } from "../api-kb.ts";
import { lawHref, lawShort } from "./kb-href.ts";

export const NODE_TEXT: Readonly<Record<GraphNode["kind"], string>> = { note: "知识条目", law: "法条", case: "案例", matter: "事项", artifact: "成果" };
export const NODE_KINDS = Object.keys(NODE_TEXT) as GraphNode["kind"][];

export interface Placed extends GraphNode {
  x: number;
  y: number;
  /** 图上写的字（太长截断） */
  short: string;
}
export interface Laid {
  nodes: Placed[];
  edges: { from: Placed; to: Placed }[];
  box: { x: number; y: number; w: number; h: number };
  /** 中心旁边还有多少没画 */
  more: number;
}
const LABEL = 11;
const clip = (s: string): string => ([...s].length > LABEL ? `${[...s].slice(0, LABEL - 1).join("")}…` : s);
const wide = (s: string): number => [...s].reduce((n, c) => n + (c.charCodeAt(0) > 0x2e7f ? 12 : 7), 10);

/** 关掉的类别不画；只连着它们的点也跟着去掉（从中心走不到的不留孤点）。 */
export function visible(g: Graph, off: ReadonlySet<GraphNode["kind"]>): Pick<Graph, "nodes" | "edges"> {
  const keep = new Set(g.nodes.filter((n) => n.id === g.center || !off.has(n.kind)).map((n) => n.id));
  const edges = g.edges.filter((e) => keep.has(e.from) && keep.has(e.to));
  const seen = new Set([g.center]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const e of edges)
      if (seen.has(e.from) !== seen.has(e.to)) {
        seen.add(e.from);
        seen.add(e.to);
        grew = true;
      }
  }
  return { nodes: g.nodes.filter((n) => seen.has(n.id)), edges: edges.filter((e) => seen.has(e.from) && seen.has(e.to)) };
}

type Sim = SimulationNodeDatum & { n: GraphNode; w: number; short: string };
/** 标签方块两两推开。 */
function apart(gap: number) {
  let all: Sim[] = [];
  const f = (): void => {
    for (let i = 0; i < all.length; i++)
      for (let j = i + 1; j < all.length; j++) {
        const [a, b] = [all[i]!, all[j]!];
        const dx = b.x! - a.x!;
        const dy = b.y! - a.y!;
        const ox = (a.w + b.w) / 2 + gap - Math.abs(dx);
        const oy = 34 + gap - Math.abs(dy);
        if (ox <= 0 || oy <= 0) continue;
        // 往近的那一边推
        if (ox < oy * 1.6) {
          const s = ((dx < 0 ? -1 : 1) * ox) / 2;
          a.x! -= s;
          b.x! += s;
        } else {
          const s = ((dy < 0 ? -1 : 1) * oy) / 2;
          a.y! -= s;
          b.y! += s;
        }
      }
  };
  f.initialize = (n: Sim[]): void => void (all = n);
  return f;
}

export function layout(g: Graph, size: { w: number; h: number }, off: ReadonlySet<GraphNode["kind"]> = new Set(), max = Infinity): Laid {
  const v = visible(g, off);
  const shown = [...v.nodes].sort((a, b) => a.hop - b.hop).slice(0, max);
  const ids = new Set(shown.map((n) => n.id));
  const nodes: Sim[] = shown.map((n) => ((short) => ({ n, short, w: wide(short), ...(n.id === g.center ? { x: 0, y: 0 } : {}) }))(n.kind === "law" && n.law && n.article ? lawShort(n.law, n.article, 8) : clip(n.label)));
  const links = v.edges.filter((e) => ids.has(e.from) && ids.has(e.to)).map((e) => ({ source: e.from, target: e.to }));
  const flat = size.w / Math.max(1, size.h);
  forceSimulation(nodes)
    .force("link", forceLink<Sim, { source: string | Sim; target: string | Sim }>(links).id((d) => d.n.id).distance(70).strength(0.5))
    .force("charge", forceManyBody().strength(-260))
    .force("center", forceCenter(0, 0))
    // 画布宽就往横里摊
    .force("x", forceX(0).strength(0.05 / flat))
    .force("y", forceY(0).strength(0.05 * flat))
    .force("apart", apart(6))
    .stop()
    .tick(240);
  // 点少、画布大：把距离拉开，字的大小不变
  const span = (v: number[]): number => Math.max(...v) - Math.min(...v);
  const roomX = (size.w - 40 - Math.max(...nodes.map((s) => s.w))) / Math.max(1, span(nodes.map((s) => s.x!)));
  const roomY = (size.h - 80) / Math.max(1, span(nodes.map((s) => s.y!)));
  const k = Math.min(1.8, Math.max(1, Math.min(roomX, roomY)));
  for (const s of nodes) (s.x! *= k), (s.y! *= k);
  const at = new Map(nodes.map((s): [string, Placed] => [s.n.id, { ...s.n, short: s.short, x: Math.round(s.x!), y: Math.round(s.y!) }]));
  const pad = 14;
  const left = Math.min(...nodes.map((s) => s.x! - s.w / 2)) - pad;
  const right = Math.max(...nodes.map((s) => s.x! + s.w / 2)) + pad;
  const top = Math.min(...nodes.map((s) => s.y!)) - pad;
  const bottom = Math.max(...nodes.map((s) => s.y!)) + 26 + pad;
  // 点少的时候不放大：框至少和画布一样大，中心居中
  const w = Math.max(size.w, right - left);
  const h = Math.max(size.h, bottom - top);
  return {
    nodes: [...at.values()],
    edges: links.flatMap((l) => ((a, b) => (a && b ? [{ from: a, to: b }] : []))(at.get(((l.source as unknown as Sim).n ?? { id: l.source }).id as string), at.get(((l.target as unknown as Sim).n ?? { id: l.target }).id as string))),
    box: { x: (left + right) / 2 - w / 2, y: (top + bottom) / 2 - h / 2, w, h },
    more: v.nodes.length - shown.length + g.left,
  };
}
/** 点一下去哪里。法条在知识库页里看原文。 */
export function nodeHref(n: GraphNode): string | null {
  const key = n.id.slice(n.kind.length + 1);
  if (n.kind === "note") return `/kb/${key}`;
  if (n.kind === "law") return n.law && n.article ? lawHref(n.law, n.article) : null;
  if (n.kind === "matter") return `/matter/${key}`;
  if (n.kind === "artifact") return `/doc/${key}`;
  return null;
}
