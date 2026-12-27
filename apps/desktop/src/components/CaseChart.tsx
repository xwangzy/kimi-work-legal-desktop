/**
 * 案件图示（V57 D-699）：时间轴、证据关系图。照内核排好的场景画成 SVG，点方块去它说的那条事实、那份材料、那个要件；
 * “存成演示稿”存的是同一份场景，在成果页能直接拖方块、改字。
 */
import { useEffect, useState, type KeyboardEvent } from "react";
import { analysis, type ChartKind, type ChartView, type Scene, type SceneBox } from "../api-analysis.ts";
import { nav } from "../App.tsx";
import { docHref } from "../lib/doc-page.ts";
import { notifyDataChanged } from "../lib/events.ts";
import type { Desk } from "./AnalysisDesk.tsx";
import { BusyLabel, ListSkeleton, LoadError } from "./Loading.tsx";

/** 与内核排版同一组数：行距、文字离边 */
const LEAD = 1.32;
const PAD = 6;
type Ref = NonNullable<SceneBox["ref"]>;

export function SceneView({ scene, onGo }: { scene: Scene; onGo?: (r: Ref) => void }) {
  const lines = scene.items.filter((i) => i.kind === "line");
  const rest = scene.items.filter((i) => i.kind !== "line");
  // 演示稿一页是定高的；在界面里只画到有内容的地方
  const h = Math.min(scene.h, Math.max(...scene.items.map((i) => (i.kind === "line" ? 0 : i.kind === "dot" ? i.y + i.r : i.y + i.h))) + 16);
  return (
    <svg className="scene" viewBox={`0 0 ${scene.w} ${h}`} role="group" aria-label={scene.title}>
      {lines.map((l, i) => l.kind === "line" && <path key={i} className={`sc-line is-${l.tone}${l.dashed ? " is-dashed" : ""}`} strokeWidth={l.width ?? 1} d={`M${l.points.map((p) => `${p.x} ${p.y}`).join("L")}`} />)}
      {lines.map((l, i) => l.kind === "line" && l.arrow && <Arrow key={i} points={l.points} tone={l.tone} />)}
      {rest.map((b, i) => (b.kind === "dot" ? <circle key={i} className={`sc-dot is-${b.tone}`} cx={b.x} cy={b.y} r={b.r} /> : b.kind === "box" ? <Box key={i} b={b} {...(onGo ? { onGo } : {})} /> : null))}
    </svg>
  );
}

/** 箭头自己画：SVG 的 marker 不跟着线的颜色走 */
function Arrow({ points, tone }: { points: readonly { x: number; y: number }[]; tone: string }) {
  const [a, b] = [points.at(-2)!, points.at(-1)!];
  const deg = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
  return <path className={`sc-tip is-${tone}`} transform={`translate(${b.x} ${b.y}) rotate(${deg})`} d="M0 0L-7 -3.2V3.2Z" />;
}

function Box({ b, onGo }: { b: SceneBox; onGo?: (r: Ref) => void }) {
  const total = b.blocks.reduce((n, t) => n + t.lines.length * t.size * LEAD, 0);
  let y = b.y + (b.tone === "none" ? 0 : Math.max(PAD - 2, (b.h - total) / 2));
  const mid = b.align === "center";
  const x = mid ? b.x + b.w / 2 : b.x + (b.tone === "none" ? 0 : PAD);
  const text = b.blocks.flatMap((t, i) =>
    t.lines.map((line, j) => {
      y += t.size * LEAD;
      return (
        <text key={`${i}-${j}`} x={x} y={y - t.size * 0.32} fontSize={t.size} className={`sc-text is-${t.tone ?? b.tone}${t.bold ? " is-bold" : ""}`} textAnchor={mid ? "middle" : "start"}>
          {line}
        </text>
      );
    }),
  );
  const go = b.ref && onGo ? () => onGo(b.ref!) : null;
  const full = b.blocks.map((t) => t.text).join("\n");
  return (
    <g className={go ? "sc-box is-link" : "sc-box"} {...(go ? { role: "button", tabIndex: 0, "aria-label": full, onClick: go, onKeyDown: (e: KeyboardEvent) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), go()) } : {})}>
      {b.tone !== "none" && <rect className={`sc-rect is-${b.tone}${b.dashed ? " is-dashed" : ""}`} x={b.x} y={b.y} width={b.w} height={b.h} rx={4} />}
      {b.blocks.length > 0 && go && <title>{full}</title>}
      {text}
    </g>
  );
}

const TEXT: Record<ChartKind, { what: string; empty: string }> = {
  timeline: { what: "时间轴", empty: "还没有带日期的事实。确认或补记事实时写上日期，这里就画出来。" },
  proof: { what: "证据关系图", empty: "还没有列要件。先按清单列，或自己加一条，这里就画出来。" },
};

export function CaseChart({ desk, kind }: { desk: Desk; kind: ChartKind }) {
  const { matterId, view, locked } = desk;
  const [chart, setChart] = useState<ChartView | null>(null);
  const [err, setErr] = useState("");
  const [saving, setSaving] = useState(false);
  const load = (): void => {
    setErr("");
    analysis.chart(matterId, kind).then(setChart, (e) => setErr((e as Error).message));
  };
  // 事实、要件、证据一变就重画
  useEffect(load, [matterId, kind, view]);
  const go = (r: Ref): void => {
    if (r.fact_id) return desk.go("facts", r.fact_id);
    if (r.element_id) return desk.go("elements", r.element_id);
    const doc = view.evidence.find((e) => e.document_version_id === r.document_version_id);
    if (doc) desk.onOpenDoc(doc);
  };
  const save = (): void => {
    setSaving(true);
    analysis
      .chartSave(matterId, kind)
      .then((r) => {
        notifyDataChanged();
        nav(docHref(r.artifact_version_id, r.filename));
      })
      .catch((e) => desk.setNote(`没有存成：${(e as Error).message}`))
      .finally(() => setSaving(false));
  };
  if (err && !chart) return <LoadError what={TEXT[kind].what} message={err} onRetry={load} />;
  if (!chart) return <ListSkeleton rows={4} label={`正在画${TEXT[kind].what}`} />;
  if (chart.scenes.length === 0) return <div className="cw-empty an-empty">{TEXT[kind].empty}</div>;
  const { undated, over } = chart.left_out;
  return (
    <div className="case-chart">
      <div className="case-chart-bar">
        <span className="muted">
          点方块看出处。
          {undated > 0 && `${undated} 条事实没有日期，没有画。`}
          {over > 0 && `还有 ${over} 条放不下，先画你确认过的和对方表过态的。`}
        </span>
        {!locked && (
          <button type="button" className="btn-ghost btn-sm" disabled={saving} aria-busy={saving} title="存进成果，可以拖方块、改字，再导出或打印" onClick={save}>
            <BusyLabel busy={saving} busyText="正在存">存成演示稿</BusyLabel>
          </button>
        )}
      </div>
      {chart.scenes.map((s, i) => (
        <SceneView key={i} scene={s} onGo={go} />
      ))}
    </div>
  );
}
