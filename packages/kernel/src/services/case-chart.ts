/**
 * 案件图示的排版（V57 D-699）：时间轴、法律关系图、证据关系图。输入是核对过的数据，输出是场景（方块、连线、文字），
 * 界面和演示稿照同一份场景画，看到的就是导出的。这里只管怎么摆，不查材料、不调模型。
 *
 * - 时间轴：按先后等距排开，不按比例——案子的节点常挤在两三个月里，按比例画就叠成一团；隔得久的在轴上写“隔 7 个月”。
 *   上下两行各有意思（没有争议 / 有争议，或我方 / 对方），由调用方给。
 * - 法律关系图：分层排布用 dagre（MIT）。连线上的说明也当成一个方块排，互不压字；导出后拖方块，线跟着走。
 * - 证据关系图：请求 → 要件 → 事实 → 证据，几项请求能排在一页就排在一页；缺证据的、有反证没写怎么答的标出来，给合议庭看的那份不带这些。
 */
import dagre from "@dagrejs/dagre";
import { PAD, type Scene, type SceneBox, type SceneLine, type SceneText, type Side, type Tone } from "@zr-legal/docx-engine";
import { dateSortKey } from "./facts-timeline.ts";
import type { ProofClaim, ProofElement, ProofMap, ProofSource } from "./proof-map.ts";

export const PAGE = { w: 960, h: 540 };
const EDGE = 32;
const TOP = 66;
const LEAD = 1.32;

/** 弯引号、省略号、破折号在中文字体里也占一格：按半格量，格子里的字会多折一行、顶到边框。 */
const wide = (c: string): number => (c.charCodeAt(0) > 0x2e7f || /[“”‘’…—]/.test(c) ? 1 : /[iljt.,:;'| ]/.test(c) ? 0.34 : /[A-Z0-9mw%]/.test(c) ? 0.66 : 0.57);
export const widthOf = (s: string, size: number): number => [...s].reduce((n, c) => n + wide(c), 0) * size;
/** 行首不放这些标点 */
const HANG = /^[，。；：、！？）》」』”’%…]/;
/** 行尾不留这些 */
const OPEN = /[（《「『“‘]+$/;
/** 行尾的一个字或一个词，连同跟着它的标点 */
const TAIL = /(?:[\x21-\x7e]+|[^\x21-\x7e])[，。；：、！？）》」』”’…]*$/u;

/** 文件名在图上不写扩展名 */
export const bare = (filename: string): string => filename.replace(/\.(?:docx?|pdf|xlsx?|pptx?|png|jpe?g|txt|md|wps|et)$/i, "");
/** 轴上、格子里已经写了日期，句子里不再写一遍 */
export function undated(text: string, on: string | null): string {
  const [y, m, d] = (on ?? "").split("-");
  if (!y || !m) return text;
  const day = new RegExp(`(?:于|在)?\\s*${y}\\s*(?:年|-|\\.)\\s*0?${Number(m)}\\s*(?:月|-|\\.)?${d ? `\\s*0?${Number(d)}\\s*日?` : ""}(?!\\d|\\s*[日至到、～-])[，,]?`);
  const out = text.replace(day, "").trim();
  // “签订日期为 2024 年 3 月 1 日”去掉日期就剩半句：原样留着
  return out.length >= 6 && !/(?:日期|时间|[为是于在自从由：])$/.test(out) ? out : text;
}
/** 图上一格写得下的长度：先在句号、分号处收，再在逗号处收；收过的末尾写“…”。 */
export function brief(text: string, max = 58): string {
  const t = text.trim().replace(/。$/, "");
  if ([...t].length <= max) return t;
  const head = [...t].slice(0, max).join("");
  const at = Math.max(...["；", "。"].map((c) => head.lastIndexOf(c)));
  const cut = at >= 16 ? at : head.lastIndexOf("，");
  return `${cut >= 16 ? head.slice(0, cut) : head}…`;
}

/** 按宽度折行：日期、数字、英文词不拆开；放不下的行数截掉，末尾写“…”。 */
export function wrap(text: string, width: number, size: number, max = 99): string[] {
  const all = fold(text, width, size, max);
  const last = all.at(-1) ?? "";
  // 末行只剩一两个字（“争议 / 议）”）难看也难读：收一收宽度，两行匀着放
  if (all.length < 2 || last.endsWith("…") || widthOf(last, size) > size * 2.6) return all;
  for (let w = width - size; w > width * 0.55; w -= size) {
    const next = fold(text, w, size, max);
    if (next.length !== all.length) break;
    if (widthOf(next.at(-1)!, size) > size * 2.6) return next;
  }
  return all;
}
function fold(text: string, width: number, size: number, max: number): string[] {
  const out: string[] = [];
  let line = "";
  // 各家排版差一点点，留三个百分点
  const room = width * 0.97;
  const put = (part: string): void => {
    if (line && widthOf(line + part, size) > room) {
      // 放不下的标点把前一个字一起带到下一行：编辑器不让标点伸出格子，留在原行会多折一行
      const tail = HANG.test(part) ? TAIL.exec(line)?.[0] : undefined;
      if (tail === line) return void (line += part);
      const open = OPEN.exec(line)?.[0] ?? tail ?? "";
      out.push(line.slice(0, line.length - open.length).trimEnd());
      line = open + part.trimStart();
    } else line += part;
  };
  for (const word of text.replace(/\s+/g, " ").trim().match(/[\x21-\x7e]+|./gu) ?? []) {
    // 比一整行还长的（网址、长编号）只好拆
    if (word.length > 1 && widthOf(word, size) > room) for (const c of word) put(c);
    else put(word);
  }
  if (line) out.push(line);
  if (out.length <= max) return out;
  const cut = out.slice(0, max);
  cut[max - 1] = `${[...cut[max - 1]!].slice(0, -1).join("")}…`;
  return cut;
}
/** 折成几行就把宽度收到刚好那几行：不留下末行一两个字。 */
const snug = (text: string, size: number, max: number): number => {
  const all = widthOf(text, size) / 0.97;
  const rows = Math.ceil(all / max);
  let w = Math.min(max, all / rows + size);
  while (w < max && wrap(text, w, size).length > rows) w += size;
  return Math.min(w, max);
};

/** 一段字：先折行；截过的，演示稿里也写截过的那几行，两边一致。 */
export function block(text: string, width: number, size: number, o: { max?: number; bold?: boolean; tone?: Tone } = {}): SceneText {
  const lines = wrap(text, width, size, o.max);
  const cut = lines.length > 0 && lines.at(-1)!.endsWith("…") && !text.trim().endsWith("…");
  return { text: cut ? lines.join("") : text.replace(/\s+/g, " ").trim(), lines, size, ...(o.bold ? { bold: true } : {}), ...(o.tone ? { tone: o.tone } : {}) };
}
export const heightOf = (bs: readonly SceneText[]): number => Math.ceil(bs.reduce((n, b) => n + b.lines.length * b.size * LEAD, 0)) + 2 * (PAD - 2) + 2;

const label = (id: string, x: number, y: number, w: number, text: string, size: number, o: { bold?: boolean; tone?: Tone; align?: "left" | "center"; max?: number } = {}): SceneBox => {
  const b = block(text, w, size, { max: o.max ?? 2, ...(o.bold ? { bold: true } : {}), tone: o.tone ?? "plain" });
  return { kind: "box", id, x, y, w, h: Math.ceil(b.lines.length * size * LEAD) + 2, tone: "none", blocks: [b], ...(o.align ? { align: o.align } : {}) };
};
const heading = (title: string, sub: string, page: number, pages: number): SceneBox[] => [
  label("t", EDGE, 18, PAGE.w - 2 * EDGE - 80, title, 18, { bold: true, max: 1 }),
  ...(sub ? [label("s", EDGE, 44, PAGE.w - 2 * EDGE, sub, 10, { tone: "quiet", max: 1 })] : []),
  ...(pages > 1 ? [label("n", PAGE.w - EDGE - Math.ceil(widthOf(`${page} / ${pages}`, 10)) - 4, 22, 40, `${page} / ${pages}`, 10, { tone: "quiet", max: 1 })] : []),
];
/** 用到了哪几种颜色、线型就写哪几种。 */
function legend(items: readonly { tone: Tone; dashed?: boolean; text: string }[], y = PAGE.h - 27): (SceneBox | SceneLine)[] {
  let x = EDGE;
  return items.flatMap((it, i) => {
    // 量字时留了三个百分点，这里照样留，长图例才不会被截
    const w = Math.ceil(widthOf(it.text, 9) / 0.97) + 6;
    const sw: SceneBox = { kind: "box", id: `lg${i}`, x, y: y + 2, w: 16, h: 10, tone: it.tone, blocks: [], ...(it.dashed ? { dashed: true } : {}) };
    const tx = label(`lgt${i}`, x + 21, y, w, it.text, 9, { tone: "quiet", max: 1 });
    x += 21 + w + 14;
    return [sw, tx];
  });
}

// ── 时间轴 ──────────────────────────────────────────────

export interface ChartEvent {
  /** YYYY-MM-DD；只知道年月写 YYYY-MM */
  on: string;
  text: string;
  /** 放在轴的上面还是下面 */
  lane: 0 | 1;
  tone: Tone;
  dashed?: boolean;
  /** 按规则推算出来的届满日，不是已经发生的事 */
  reckoned?: boolean;
  source: string | null;
  /** 并进这一格、没有写出来的条数 */
  more?: number;
  ref?: SceneBox["ref"];
}
const COLS = 6;
/** 庭审用的一张至多几格：法官扫一眼要找得到重点 */
export const COURT_NODES = 10;
const dayText = (on: string): string => {
  const [y, m, d] = on.split("-");
  return d ? `${y}.${m}.${d}` : m ? `${y}.${m}（日不详）` : `${y} 年（月日不详）`;
};
const daysBetween = (a: string, b: string): number => {
  const at = (s: string): number => Date.parse(s.length === 7 ? `${s}-15` : s.length === 4 ? `${s}-07-01` : s);
  return (at(b) - at(a)) / 86_400_000;
};
/** 隔了多久，三个月以上才说。 */
export function gapText(a: string, b: string): string | null {
  const days = daysBetween(a, b);
  if (!(days >= 90)) return null;
  const m = Math.round(days / 30.44);
  return m < 24 ? `隔 ${m} 个月` : `隔 ${Math.floor(m / 12)} 年${m % 12 ? ` ${m % 12} 个月` : ""}`;
}

/** 排在 asOf 之后的是还没到的期限：画成虚线，不和已经发生的事混在一起。 */
export function ahead(events: readonly ChartEvent[], asOf: string): ChartEvent[] {
  return events.map((e) => (e.tone === "plain" && dateSortKey(e.on) > dateSortKey(asOf) ? { ...e, tone: "warn" as Tone, dashed: true } : e));
}

/** 一行至多 7 格，多了接着往下排一行；一页放得下几行就放几行。 */
export function timelineScenes(title: string, sub: string, lanes: readonly [string, string], events: readonly ChartEvent[], notes: readonly { tone: Tone; dashed?: boolean; text: string }[], asOf?: string): Scene[] {
  const list = [...events].sort((a, b) => dateSortKey(a.on).localeCompare(dateSortKey(b.on)));
  const bands = Math.max(1, Math.ceil(list.length / COLS));
  // 末行不留一两个孤零零的：各行匀开
  const per = Math.ceil(list.length / bands);
  const left = EDGE + 24;
  const colW = (PAGE.w - left - EDGE) / Math.min(COLS, Math.max(per, 4));
  const boxW = Math.min(colW - 8, 190);
  const w = boxW - 2 * PAD;
  const ROOM = PAGE.h - TOP - 10 - 34;
  const DATE = 22, BETWEEN = 20;
  // 只用到一行时上下没有意思可分：交错着放，不留半页空白，也不写左边那两个词
  const plain = list.every((e) => e.lane === list[0]!.lane);
  // 只有一行时上下各能放半页；几行叠着排的，一格至多五行字
  const layout = (size: number, STEM: number) => {
    const linesOf = (foot: SceneText[]): number => (bands > 1 ? 5 : Math.max(2, Math.floor((ROOM / 2 - STEM - heightOf(foot)) / (size * LEAD))));
    interface Cell { e: ChartEvent; prev: ChartEvent | null; blocks: SceneText[]; h: number }
    const rows = Array.from({ length: bands }, (_, k) => {
      const cells = list.slice(k * per, (k + 1) * per).map((given, i): Cell => {
        const e = plain ? { ...given, lane: (i % 2) as 0 | 1 } : given;
        const foot = [...(e.more ? [block(`同日另有 ${e.more} 条`, w, 10, { max: 1, tone: "quiet" })] : []), ...(e.source ? [block(e.source, w, 10, { max: 2, tone: "quiet" })] : [])];
        const blocks = [block(e.text, w, size, { max: linesOf(foot) }), ...foot];
        return { e, prev: list[k * per + i - 1] ?? null, blocks, h: heightOf(blocks) };
      });
      // 这一侧没有内容，只留写日期的地方；左边竖写的那个词要 64
      const tall = (lane: 0 | 1): number => ((hs) => (hs.length > 0 ? Math.max(plain ? 0 : 64, ...hs) + STEM : DATE))(cells.filter((c) => c.e.lane === lane).map((c) => c.h));
      return { k, cells, up: tall(0), h: tall(0) + tall(1) };
    });
    const pages: { rows: typeof rows; h: number }[] = [];
    for (const r of rows) {
      const last = pages.at(-1);
      if (last && last.h + BETWEEN + r.h <= ROOM) (last.rows.push(r), (last.h += BETWEEN + r.h));
      else pages.push({ rows: [r], h: r.h });
    }
    return { pages, STEM };
  };
  // 只差一点就能少一页的，字小一号、连线短一点（V57 真实任务：十九格摆了三页，前两页下半页空着）
  const base = per <= 5 ? 13 : 12;
  const tries = [layout(base, 26), layout(base, 20), layout(base - 1, 20)];
  const least = Math.min(...tries.map((t) => t.pages.length));
  const { pages, STEM } = tries.find((t) => t.pages.length === least)!;
  return pages.map(({ rows: mine, h }, pg): Scene => {
    // 富余的高度匀在行与行之间，不全堆在页底
    const slack = mine.length > 1 ? Math.min(36, (ROOM - h) / mine.length) : 0;
    const items: Scene["items"] = [...heading(title, sub, pg + 1, pages.length)];
    // 一页只有一行的，往中间放一点
    let y0 = TOP + 10 + (mine.length === 1 && pages.length > 1 ? Math.min(70, (ROOM - h) / 3) : 0);
    for (const { k, cells, up, h: tall } of mine) {
      const axis = y0 + up;
      items.push({ kind: "line", points: [{ x: left - 6, y: axis }, { x: PAGE.w - EDGE + 6, y: axis }], tone: "quiet", width: 1.5, arrow: k === bands - 1 });
      if (!plain) for (const lane of [0, 1] as const) if (cells.some((c) => c.e.lane === lane)) items.push(label(`lane${k}-${lane}`, EDGE - 14, lane === 0 ? axis - 24 - [...lanes[lane]].length * 14 : axis + STEM, 14, lanes[lane], 10.5, { bold: true, tone: "quiet", max: 20 }));
      cells.forEach(({ e, prev, blocks, h: bh }, i) => {
        const x = left + colW * (i + 0.5);
        const id = `e${k}-${i}`;
        const y = e.lane === 0 ? axis - STEM - bh : axis + STEM;
        const gap = prev && gapText(prev.on, e.on);
        items.push(
          { kind: "line", points: [{ x, y: axis }, { x, y: e.lane === 0 ? y + bh : y }], tone: e.tone, to: { id, side: e.lane === 0 ? "bottom" : "top" } },
          { kind: "dot", x, y: axis, r: 4, tone: e.tone },
          { kind: "box", id, x: x - boxW / 2, y, w: boxW, h: bh, tone: e.tone, blocks, ...(e.dashed ? { dashed: true } : {}), ...(e.ref ? { ref: e.ref } : {}) },
          label(`${id}d`, x - colW / 2, e.lane === 0 ? axis + 7 : axis - 21, colW, dayText(e.on), 11, { bold: true, align: "center", max: 1 }),
        );
        // 间隔写在两点之间，和日期错开一行；一行的头一格只有半格宽
        const now = !!asOf && !!prev && dateSortKey(prev.on) <= dateSortKey(asOf) && dateSortKey(e.on) > dateSortKey(asOf);
        if (gap && !now) items.push(label(`${id}g`, i > 0 ? x - colW : left - 8, e.lane === 0 ? axis - 15 : axis + 5, i > 0 ? colW : colW / 2, gap, 10, { tone: "warn", align: "center", max: 1 }));
        // 今天落在哪两格之间：过去的和还没到的一眼分开
        if (now) {
          const at = i > 0 ? x - colW / 2 : left - 2;
          items.push({ kind: "line", points: [{ x: at, y: axis - 9 }, { x: at, y: axis + 9 }], tone: "warn", width: 2 }, label(`${id}now`, at - 22, e.lane === 0 ? axis + 9 : axis - 24, 44, "今天", 10, { bold: true, tone: "warn", align: "center", max: 1 }));
        }
      });
      y0 += tall + BETWEEN + slack;
    }
    const used = new Set(mine.flatMap((r) => r.cells.map((c) => c.e.tone)));
    items.push(...legend(notes.filter((n) => used.has(n.tone)), Math.min(PAGE.h - 27, y0 - BETWEEN - slack + 20)));
    return { ...PAGE, title: pages.length > 1 ? `${title}（${pg + 1}）` : title, items };
  });
}

/**
 * 庭审用的时间轴（V57 律师评审：给法官看的那张挤了十二格、字号 11 磅，投到屏幕上看不清，还把有争议、推算的届满日摆了上去）。
 * 一页、一条轴、上下交错，字能放多大就放多大；不标颜色、不写图例，出处写材料名。
 */
export function courtTimeline(title: string, headline: string, events: readonly ChartEvent[]): Scene {
  const list = [...events].sort((a, b) => dateSortKey(a.on).localeCompare(dateSortKey(b.on)));
  const colW = (PAGE.w - 2 * EDGE) / (list.length + 1);
  const boxW = Math.min(2 * colW - 12, 250);
  const w = boxW - 2 * PAD;
  const top = headline ? 104 : 74;
  const axis = top + (PAGE.h - 26 - top) / 2;
  const STEM = 32;
  const room = axis - top - STEM;
  const draw = (size: number): SceneText[][] => list.map((e) => [block(e.text, w, size, { bold: true }), ...(e.source ? [block(e.source, w, 11, { max: 2, tone: "quiet" })] : [])]);
  // 从大到小试：放得下的最大一号
  const sizes = [20, 19, 18, 17, 16, 15, 14, 13, 12];
  const size = sizes.find((s) => draw(s).every((b) => heightOf(b) <= room)) ?? 12;
  const items: Scene["items"] = [
    label("t", EDGE, 20, PAGE.w - 2 * EDGE - 90, title, 24, { bold: true, max: 1 }),
    ...(headline ? [label("s", EDGE, 60, PAGE.w - 2 * EDGE, headline, 17, { max: 1 })] : []),
    { kind: "line", points: [{ x: EDGE, y: axis }, { x: PAGE.w - EDGE, y: axis }], tone: "quiet", width: 2.5, arrow: true },
  ];
  draw(size).forEach((blocks, i) => {
    const e = list[i]!;
    const x = EDGE + colW * (i + 1);
    const up = i % 2 === 0;
    const kept = heightOf(blocks) <= room ? blocks : [block(e.text, w, size, { bold: true, max: Math.max(1, Math.floor((room - 44) / (size * LEAD))) }), ...blocks.slice(1)];
    const h = heightOf(kept);
    // 折成几行就把格子收到刚好那几行：末行不剩一个字
    const wide1 = Math.max(snug(e.text, size, w), Math.min(w, widthOf(e.source ?? "", 11) / 0.97 + 2), 60) + 2 * PAD;
    const y = up ? axis - STEM - h : axis + STEM;
    const id = `e${i}`;
    items.push(
      { kind: "line", points: [{ x, y: axis }, { x, y: up ? y + h : y }], tone: "plain", to: { id, side: up ? "bottom" : "top" } },
      { kind: "dot", x, y: axis, r: 5.5, tone: "plain" },
      { kind: "box", id, x: x - wide1 / 2, y, w: wide1, h, tone: "plain", blocks: kept, ...(e.ref ? { ref: e.ref } : {}) },
      label(`${id}d`, x - boxW / 2, up ? axis + 9 : axis - 28, boxW, dayText(e.on), Math.min(14, Math.max(12, size - 2)), { bold: true, align: "center", max: 1 }),
    );
  });
  return { ...PAGE, title, items };
}

// ── 法律关系图 ──────────────────────────────────────────

export interface ChartParty {
  id: string;
  name: string;
  /** 在本案里是什么人：出借人、原审被告…… */
  role: string | null;
  side: "ours" | "theirs" | "third";
}
export interface ChartRelation {
  from: string;
  to: string;
  /** 线上写的字：什么关系、金额、日期 */
  text: string;
  /** 现行有效 / 已经结束 / 有争议 / 只有一方这样说 */
  state: "active" | "ended" | "disputed" | "claimed";
  /** 依据一行：哪份材料、第几页、原话 */
  basis: string;
}
const RELATION: Record<ChartRelation["state"], { tone: Tone; dashed: boolean; text: string }> = {
  active: { tone: "plain", dashed: false, text: "现行有效" },
  ended: { tone: "quiet", dashed: true, text: "已经结束" },
  disputed: { tone: "bad", dashed: false, text: "双方有争议" },
  claimed: { tone: "warn", dashed: true, text: "只有一方这样说" },
};
const PARTY: Record<ChartParty["side"], { tone: Tone; text: string }> = { ours: { tone: "ours", text: "我方" }, theirs: { tone: "theirs", text: "对方" }, third: { tone: "quiet", text: "第三方" } };

type Pt = { x: number; y: number };
const hits = (a: Pt, b: Pt, r: SceneBox): boolean => {
  // 线段穿不穿过方块（留 2 磅余量）
  let [t0, t1] = [0, 1];
  for (const [p, q, lo, hi] of [[a.x, b.x, r.x - 2, r.x + r.w + 2], [a.y, b.y, r.y - 2, r.y + r.h + 2]] as const) {
    const d = q - p;
    if (Math.abs(d) < 1e-6) {
      if (p < lo || p > hi) return false;
      continue;
    }
    const [u, v] = [(lo - p) / d, (hi - p) / d];
    t0 = Math.max(t0, Math.min(u, v));
    t1 = Math.min(t1, Math.max(u, v));
  }
  return t0 < t1;
};

function place(parties: readonly ChartParty[], relations: readonly ChartRelation[], dir: "TB" | "LR", k: number): { boxes: SceneBox[]; lines: SceneLine[]; w: number; h: number } {
  const g = new dagre.graphlib.Graph({ multigraph: true });
  g.setGraph({ rankdir: dir, nodesep: 26 * k, ranksep: 15 * k, marginx: 0, marginy: 0 });
  g.setDefaultEdgeLabel(() => ({}));
  const boxes = new Map<string, SceneBox>();
  const add = (b: SceneBox): void => {
    boxes.set(b.id, b);
    g.setNode(b.id, { width: b.w, height: b.h });
  };
  for (const p of parties) {
    const w = 142 * k;
    const blocks = [block(p.name, w - 2 * PAD, 12 * k, { bold: true, max: 3 }), ...(p.role ? [block(p.role, w - 2 * PAD, 9.5 * k, { max: 2 })] : [])];
    add({ kind: "box", id: p.id, x: 0, y: 0, w, h: heightOf(blocks) + 6, tone: PARTY[p.side].tone, align: "center", blocks });
  }
  relations.forEach((r, i) => {
    const size = 9.5 * k;
    const w = Math.max(60 * k, snug(`${i + 1}. ${r.text}`, size, 150 * k) + 2 * PAD + 2);
    const blocks = [block(`${i + 1}. ${r.text}`, w - 2 * PAD, size, { max: 4 })];
    const s = RELATION[r.state];
    add({ kind: "box", id: `r${i}`, x: 0, y: 0, w, h: heightOf(blocks), tone: s.tone, align: "center", blocks, ...(s.dashed ? { dashed: true } : {}) });
    g.setEdge(r.from, `r${i}`, {}, `${i}a`);
    g.setEdge(`r${i}`, r.to, {}, `${i}b`);
  });
  dagre.layout(g);
  for (const id of g.nodes()) {
    const n = g.node(id) as { x: number; y: number };
    const b = boxes.get(id)!;
    b.x = n.x - b.w / 2;
    b.y = n.y - b.h / 2;
  }
  const all = [...boxes.values()];
  const lines = relations.flatMap((r, i): SceneLine[] => {
    const s = RELATION[r.state];
    const link = (from: string, to: string, name: string, arrow: boolean): SceneLine => {
      const [a, b] = [boxes.get(from)!, boxes.get(to)!];
      const down = dir === "TB" ? a.y < b.y : a.x < b.x;
      const [out, into]: [Side, Side] = dir === "TB" ? (down ? ["bottom", "top"] : ["top", "bottom"]) : down ? ["right", "left"] : ["left", "right"];
      const site = (x: SceneBox, e: Side): Pt => ({ x: e === "left" ? x.x : e === "right" ? x.x + x.w : x.x + x.w / 2, y: e === "top" ? x.y : e === "bottom" ? x.y + x.h : x.y + x.h / 2 });
      const [p, q] = [site(a, out), site(b, into)];
      const clear = !all.some((o) => o.id !== from && o.id !== to && hits(p, q, o));
      const bends = (g.edge({ v: from, w: to, name }) as { points: Pt[] }).points.slice(1, -1).map(({ x, y }) => ({ x, y }));
      return { kind: "line", points: clear ? [p, q] : [p, ...bends, q], tone: s.tone, width: 1.2 * k, ...(s.dashed ? { dashed: true } : {}), ...(arrow ? { arrow: true } : {}), from: { id: from, side: out }, to: { id: to, side: into } };
    };
    return [link(r.from, `r${i}`, `${i}a`, false), link(`r${i}`, r.to, `${i}b`, true)];
  });
  const right = Math.max(...all.map((b) => b.x + b.w), ...lines.flatMap((l) => l.points.map((p) => p.x)));
  const bottom = Math.max(...all.map((b) => b.y + b.h));
  return { boxes: all, lines, w: right - Math.min(...all.map((b) => b.x)), h: bottom - Math.min(...all.map((b) => b.y)) };
}

/** 一页放得下的最小字号比例；再小就看不清，请调用方拆成两张。 */
const SMALLEST = 0.7;
export function relationScenes(title: string, sub: string, parties: readonly ChartParty[], relations: readonly ChartRelation[]): Scene[] | null {
  const room = { w: PAGE.w - 2 * EDGE, h: PAGE.h - TOP - 36 };
  let best: ReturnType<typeof place> | null = null;
  for (let k = 1; k >= SMALLEST - 1e-6 && !best; k -= 0.05) for (const dir of ["TB", "LR"] as const) {
    const p = place(parties, relations, dir, k);
    if (!best && p.w <= room.w && p.h <= room.h) best = p;
  }
  if (!best) return null;
  const dx = EDGE + (room.w - best.w) / 2 - Math.min(...best.boxes.map((b) => b.x));
  const dy = TOP + (room.h - best.h) / 2 - Math.min(...best.boxes.map((b) => b.y));
  for (const b of best.boxes) (b.x += dx), (b.y += dy);
  for (const l of best.lines) l.points = l.points.map((p) => ({ x: p.x + dx, y: p.y + dy }));
  const states = [...new Set(relations.map((r) => r.state))];
  const sides = [...new Set(parties.map((p) => p.side))];
  const chart: Scene = {
    ...PAGE, title,
    items: [...heading(title, sub, 1, 1), ...best.lines, ...best.boxes, ...legend([...sides.map((s) => PARTY[s]), ...states.map((s) => RELATION[s])])],
  };
  // 依据另起页：图上每条线的编号对得上
  const name = new Map(parties.map((p) => [p.id, p.name]));
  const rows = relations.map((r, i) => {
    const w = PAGE.w - 2 * EDGE;
    const bs = [block(`${i + 1}. ${name.get(r.from)} → ${name.get(r.to)}：${r.text}`, w, 11, { bold: true, max: 2 }), block(r.basis, w, 10, { max: 3, tone: "quiet" })];
    return { bs, h: bs.reduce((n, b) => n + b.lines.length * b.size * LEAD, 0) + 9 };
  });
  const sheets: (typeof rows)[] = [];
  let used = Infinity;
  for (const r of rows) {
    if (used + r.h > PAGE.h - TOP - 20) (sheets.push([]), (used = 0));
    sheets.at(-1)!.push(r);
    used += r.h;
  }
  return [chart, ...sheets.map((list, i): Scene => {
    let y = TOP;
    return { ...PAGE, title: "各条关系的依据", items: [...heading("各条关系的依据", "编号与图上一致；引号里是材料原话", i + 1, sheets.length), ...list.map((r, j): SceneBox => {
      const b: SceneBox = { kind: "box", id: `b${j}`, x: EDGE, y, w: PAGE.w - 2 * EDGE, h: r.h - 6, tone: "none", blocks: r.bs };
      y += r.h;
      return b;
    })] };
  })];
}

// ── 证据关系图 ──────────────────────────────────────────

const COL = [{ x: EDGE, w: 150 }, { x: 226, w: 200 }, { x: 470, w: 226 }, { x: 740, w: 188 }] as const;

/** 证据关系图一页里能放要件的高度：下面留一行图例 */
const PROOF_ROOM = PAGE.h - TOP - 22 - 36;
interface Row { h: number; draw: (y: number) => Scene["items"] }
/** 一个要件至多占满一页：放不下就先少画证据，再少画事实，反证留到最后减；少画了几条都写在图上。 */
function elementRow(e: ProofElement, id: string): Row {
  const keep = { facts: 5, proofs: 6, against: 4 };
  for (;;) {
    const r = drawRow(e, id, keep);
    if (r.h <= PROOF_ROOM) return r;
    if (keep.proofs > 2) keep.proofs -= 1;
    else if (keep.facts > 2) keep.facts -= 1;
    else if (keep.against > 1) keep.against -= 1;
    else return r;
  }
}
/** 一个要件占一组：左边要件，中间事实，右边证据；反证用红虚线。 */
function drawRow(e: ProofElement, id: string, keep: { facts: number; proofs: number; against: number }): Row {
  const lack = e.burden !== "them" && (e.state === "none" || e.state === "weak");
  const open = e.burden !== "them" && e.state !== "exempt" && e.counter.length > 0 && !e.rebut;
  const w = (i: number): number => COL[i]!.w - 2 * PAD;
  const eb = [block(`${e.no}  ${e.text}`, w(1), 11, { bold: true, max: 4 }), ...(e.state_label ? [block(`${e.burden === "them" ? "对方举证 · " : ""}${e.state_label}${e.gap ? `：${e.gap}` : ""}`, w(1), 9.5, { max: 3 })] : [])];
  const facts = e.facts.slice(0, keep.facts).map((f) => ({ f, bs: [block(`${f.no}  ${f.on ? `${f.on.replace(/-/g, ".")} ` : ""}${undated(f.statement, f.on)}`, w(2), 10.5, { max: 3 })] }));
  const more = e.facts.length - facts.length;
  // 证据与反证各按材料合并，页码并写
  const group = (list: readonly ProofSource[]): { id: string; name: string; at: string; quote: string }[] => {
    const m = new Map<string, { id: string; name: string; at: Set<string>; quotes: Set<string> }>();
    for (const s of list) {
      const x = m.get(s.document_version_id) ?? m.set(s.document_version_id, { id: s.document_version_id, name: bare(s.filename), at: new Set(), quotes: new Set() }).get(s.document_version_id)!;
      x.at.add(s.page ? `第 ${s.page} 页` : (s.at ?? ""));
      if (s.quote?.trim()) x.quotes.add(s.quote.trim());
    }
    return [...m.values()].map((x) => ({ id: x.id, name: x.name, at: [...x.at].filter(Boolean).join("、"), quote: [...x.quotes][0] ?? "" }));
  };
  // 一份材料里常常既有我方的话、又有对方的话（微信记录与答辩摘要装订在一起）：只有引的就是那一句反证的，才不算支持
  // （V57 真实任务：代持协议、微信记录整份被画成反证，法定代表人亲口提到代持的那句看上去没有证据）
  const same = (a: ProofSource, b: ProofSource): boolean => a.document_version_id === b.document_version_id && ((x, y) => !x || !y || x.includes(y) || y.includes(x))((a.quote ?? "").replace(/\s/g, ""), (b.quote ?? "").replace(/\s/g, ""));
  const fromFacts = e.facts.flatMap((f) => (f.source ? [f.source] : []));
  const allProofs = group([...e.evidence, ...fromFacts.filter((s) => !e.counter.some((c) => same(c, s)))]);
  const allAgainst = group(e.counter);
  const proofs = allProofs.slice(0, keep.proofs), against = allAgainst.slice(0, keep.against);
  const hidden = [allProofs.length > proofs.length ? `另有 ${allProofs.length - proofs.length} 份证据` : "", allAgainst.length > against.length ? `${allAgainst.length - against.length} 份反证` : ""].filter(Boolean).join("、");
  // 按它证明的事实从上到下排，线不交叉；反证排在最后
  const order = (p: { id: string; bad: boolean }): number => ((at) => (p.bad ? 99 : at.length > 0 ? at.reduce((n, i) => n + i, 0) / at.length : 50))(facts.flatMap((x, i) => (x.f.source?.document_version_id === p.id ? [i] : [])));
  const docs = [...proofs.map((p) => ({ ...p, bad: false })), ...against.map((p) => ({ ...p, bad: true }))].sort((a, b) => order(a) - order(b)).map((p) => ({ p, bs: [block(`${p.bad ? "反证：" : ""}${p.name}`, w(3), 10.5, { max: 2 }), ...(p.at ? [block(p.at, w(3), 9.5, { max: 1, tone: "quiet" })] : []), ...(p.bad && p.quote && proofs.some((x) => x.id === p.id) ? [block(`“${p.quote.replace(/^[“"]|[”"]$/g, "").slice(0, 60)}”`, w(3), 9.5, { max: 2, tone: "quiet" })] : [])] }));
  const stack = (hs: number[]): number => hs.reduce((n, h) => n + h + 7, 0) - (hs.length ? 7 : 0);
  const eh = heightOf(eb);
  const fh = facts.map((x) => heightOf(x.bs));
  const dh = docs.map((x) => heightOf(x.bs));
  const rebut = open ? 14 : 0;
  // 不经事实、直接连到要件的证据：线从事实那一列下面走，一条占一道
  const viaFact = (p: { id: string; bad: boolean }): boolean => !p.bad && facts.some((x) => x.f.source?.document_version_id === p.id);
  const lanes = facts.length > 0 ? docs.filter((d) => !viaFact(d.p)).length * 6 : 0;
  const h = Math.max(eh + rebut, stack(fh) + (more > 0 ? 14 : 0) + lanes, stack(dh) + (hidden ? 14 : 0));
  return {
    h,
    draw: (y) => {
      const items: Scene["items"] = [];
      const mid = (top: number, hh: number): number => top + hh / 2;
      const ey = y + (h - eh - rebut) / 2;
      const eid = `${id}`;
      const tone: Tone = lack ? "warn" : open ? "bad" : "plain";
      items.push({ kind: "box", id: eid, x: COL[1].x, y: ey, w: COL[1].w, h: eh, tone, blocks: eb, ref: { element_id: e.element_id }, ...(e.state === "none" ? { dashed: true } : {}) });
      if (open) items.push(label(`${id}o`, COL[1].x, ey + eh + 2, COL[1].w, "有反证，还没写怎么答", 9.5, { tone: "bad", max: 1 }));
      let fy = y + (h - stack(fh) - (more > 0 ? 14 : 0) - lanes) / 2;
      const factAt = new Map<string, { id: string; y: number }>();
      facts.forEach((x, i) => {
        const fid = `${id}f${i}`;
        items.push({ kind: "box", id: fid, x: COL[2].x, y: fy, w: COL[2].w, h: fh[i]!, tone: x.f.confirmed ? "plain" : "quiet", blocks: x.bs, ref: { fact_id: x.f.fact_id }, ...(x.f.confirmed ? {} : { dashed: true }) });
        items.push({ kind: "line", points: [{ x: COL[1].x + COL[1].w, y: mid(ey, eh) }, { x: COL[2].x, y: mid(fy, fh[i]!) }], tone: "quiet", from: { id: eid, side: "right" }, to: { id: fid, side: "left" } });
        if (x.f.source) factAt.set(`${x.f.source.document_version_id}#${i}`, { id: fid, y: mid(fy, fh[i]!) });
        fy += fh[i]! + 7;
      });
      if (more > 0) items.push(label(`${id}m`, COL[2].x, fy - 4, COL[2].w, `另有 ${more} 条事实没有画出`, 9.5, { tone: "quiet", max: 1 }));
      let lane = fy + (more > 0 ? 12 : 0);
      let dy = y + (h - stack(dh) - (hidden ? 14 : 0)) / 2;
      docs.forEach((x, i) => {
        const did = `${id}d${i}`;
        const to = { x: COL[3].x, y: mid(dy, dh[i]!) };
        items.push({ kind: "box", id: did, x: COL[3].x, y: dy, w: COL[3].w, h: dh[i]!, tone: x.p.bad ? "bad" : "ours", blocks: x.bs, ref: { document_version_id: x.p.id }, ...(x.p.bad ? { dashed: true } : {}) });
        const via = !viaFact(x.p) ? [] : [...factAt].filter(([k]) => k.startsWith(`${x.p.id}#`)).map(([, v]) => v);
        // 证据经事实连到要件；没有对应事实的直接连要件
        if (via.length > 0) for (const v of via) items.push({ kind: "line", points: [{ x: COL[2].x + COL[2].w, y: v.y }, to], tone: "quiet", from: { id: v.id, side: "right" }, to: { id: did, side: "left" } });
        else {
          const under = facts.length > 0 ? [{ x: COL[2].x - 14, y: lane }, { x: COL[2].x + COL[2].w + 14, y: lane }] : [];
          lane += 6;
          items.push({ kind: "line", points: [{ x: COL[1].x + COL[1].w, y: mid(ey, eh) }, ...under, to], tone: x.p.bad ? "bad" : "quiet", from: { id: eid, side: "right" }, to: { id: did, side: "left" }, ...(x.p.bad ? { dashed: true } : {}) });
        }
        dy += dh[i]! + 7;
      });
      if (hidden) items.push(label(`${id}x`, COL[3].x, dy - 4, COL[3].w, `${hidden}没有画出`.replace(/^(?!另有)/, "另有 "), 9.5, { tone: "quiet", max: 1 }));
      return items;
    },
  };
}

/** 一页最高到 A4 竖版的比例：律师要“一页”时按内容加高，打印出来还看得清。 */
const TALLEST = Math.round(PAGE.w * 1.414);

export interface ProofOptions {
  /** 标题下面一行，例如“请求与要件由 AI 按材料列出，还没有经律师确认” */
  note?: string;
  /** 一页里有几项请求时用的标题 */
  title?: string;
  /** 分了几页时前面加一页总览：每项请求够不够、最要紧的一处（给律师看的那份才要） */
  overview?: boolean;
  /** 都画在一页上；加高到 A4 竖版还放不下返回 null */
  onePage?: boolean;
}

/**
 * 给合议庭、对方看的那一份：没有材料的要件、缺口、反证和“还没确认”都不画——那是律师自己要补的，画上去等于替对方指路。
 * 拿掉了什么逐条返回，由助手在答复里告诉律师。编号只写数字：“我方、对方”是律师自己的说法，合议庭看不懂是哪一边。
 */
export function forCourt(claims: readonly ProofClaim[]): { claims: ProofClaim[]; left_out: string[] } {
  const left_out: string[] = [];
  let n = 0;
  const out = claims.flatMap((c): ProofClaim[] => {
    // 按现有材料站不住的主张不摆到庭上，由律师先定还提不提
    if (c.doubt) {
      left_out.push(`${c.no} ${c.text}：按现有材料基本不成立，没有画（${c.doubt}）`);
      return [];
    }
    if (c.rewrite) left_out.push(`${c.no} ${c.text}：请求要改写——${c.rewrite}`);
    const elements = c.elements.flatMap((e): ProofElement[] => {
      const at = `${e.no} ${e.text}`;
      const bare0 = e.facts.length + e.evidence.length === 0;
      if (bare0) left_out.push(`${at}：没有材料，没有画${e.gap ? `（${e.gap}）` : ""}`);
      else if (e.gap) left_out.push(`${at}：还要补——${e.gap}`);
      if (e.counter.length > 0) left_out.push(`${at}：有反证 ${[...new Set(e.counter.map((x) => bare(x.filename)))].join("、")}${e.rebut ? `（我方答：${e.rebut}）` : "，还没写怎么答"}`);
      return bare0 ? [] : [{ ...e, state: "in_hand", state_label: "", gap: null, rebut: null, counter: [], facts: e.facts.map((f) => ({ ...f, confirmed: true })) }];
    });
    if (elements.length === 0) return [];
    n += 1;
    return [{ ...c, rewrite: null, no: String(n), elements: elements.map((e, i) => ({ ...e, no: `${n}-${i + 1}` })) }];
  });
  return { claims: out, left_out };
}

/** 一项请求现在够不够，一眼看得完：先看站不站得住，再看缺不缺，再看反证答了没有。 */
export function claimStanding(c: ProofClaim): { tone: Tone; word: string; why: string } {
  const ours = c.type === "ours";
  const need = c.elements.filter((e) => e.burden !== "them");
  const none = need.filter((e) => e.state === "none"), weak = need.filter((e) => e.state === "weak");
  const open = need.filter((e) => e.state !== "exempt" && e.counter.length > 0 && !e.rebut);
  const line = (list: readonly ProofElement[], say: (e: ProofElement) => string): string => `${list.slice(0, 2).map((e) => `${e.no} ${e.text}${say(e)}`).join("；")}${list.length > 2 ? `；另有 ${list.length - 2} 处` : ""}`;
  const gap = (e: ProofElement): string => (e.gap ? `：${e.gap}` : "");
  if (c.doubt) return { tone: "bad", word: ours ? "基本站不住" : "对方难成立", why: c.doubt };
  if (c.rewrite) return { tone: "warn", word: "请求要改写", why: c.rewrite };
  if (!ours) {
    const bare0 = c.elements.filter((e) => e.facts.length + e.evidence.length === 0);
    return bare0.length > 0 ? { tone: "plain", word: "对方还缺证据", why: line(bare0, gap) } : { tone: "theirs", word: "对方有材料", why: line(c.elements.filter((e) => e.gap || e.rebut), (e) => (e.rebut ? `：我方答，${e.rebut}` : gap(e))) || "见后面分页" };
  }
  if (none.length > 0) return { tone: "warn", word: "缺证据", why: line([...none, ...weak], gap) };
  if (open.length > 0) return { tone: "bad", word: "反证还没答", why: line(open, (e) => `：反证 ${[...new Set(e.counter.map((x) => bare(x.filename)))].slice(0, 2).join("、")}`) };
  if (weak.length > 0) return { tone: "warn", word: "证据偏弱", why: line(weak, gap) };
  return { tone: "ours", word: "证据在手", why: need.some((e) => e.rebut) ? line(need.filter((e) => e.rebut), (e) => `：有反证，我方答，${e.rebut}`) : "每个要件都有材料" };
}
/**
 * 分了几页的，前面加一页总览（V57 律师评审：律师要的是“哪一项够、哪一项不够”，五页十五个要件里只有一项写了总判断）。
 * 一项一行：请求、够不够、最要紧的一处。放不下时整页缩小字号，再放不下就不加这一页。
 */
function overview(claims: readonly ProofClaim[], title: string, note: string, pages: number): Scene | null {
  const cols = [{ x: EDGE, w: 330 }, { x: EDGE + 346, w: 108 }, { x: EDGE + 470, w: PAGE.w - 2 * EDGE - 470 }] as const;
  for (const size of [13, 12, 11, 10]) {
    const rows = claims.map((c) => {
      const s = claimStanding(c);
      const cells = [[block(`${c.no}  ${c.text}`, cols[0].w - 2 * PAD, size, { bold: true, max: 4 })], [block(s.word, cols[1].w - 2 * PAD, size, { bold: true, max: 2 })], [block(s.why, cols[2].w - 2 * PAD, size, { max: 5 })]];
      return { c, s, cells, h: Math.max(...cells.map(heightOf)) };
    });
    const h = rows.reduce((n, r) => n + r.h + 9, 0);
    if (h > PROOF_ROOM) continue;
    let y = TOP + 22;
    const items: Scene["items"] = [
      ...heading(title, note, 1, pages),
      ...["请求与抗辩", "够不够", "最要紧的一处"].map((t, i) => label(`h${i}`, cols[i]!.x, TOP - 8, cols[i]!.w, t, 10, { bold: true, tone: "quiet", max: 1 })),
    ];
    rows.forEach((r, k) => {
      r.cells.forEach((blocks, i) => items.push({ kind: "box", id: `o${k}-${i}`, x: cols[i]!.x, y, w: cols[i]!.w, h: r.h, tone: i === 0 ? (r.c.type === "ours" ? "ours" : "theirs") : i === 1 ? r.s.tone : "none", blocks }));
      y += r.h + 9;
    });
    return { ...PAGE, title: `${title}（总览）`, items };
  }
  return null;
}

/** 几项请求能排在一页就排在一页；一项占不下一页的拆开。 */
export function proofScenes(map: Pick<ProofMap, "claims">, o: ProofOptions = {}): Scene[] | null {
  const gap = 16, between = 26;
  interface Part { c: ProofClaim; rows: Row[]; claim: SceneText[]; h: number }
  const room = o.onePage ? TALLEST - (PAGE.h - PROOF_ROOM) : PROOF_ROOM;
  const parts = map.claims.flatMap((c): Part[] => {
    const claim = [block(c.no, COL[0].w - 2 * PAD, 10), block(c.text, COL[0].w - 2 * PAD, 12, { bold: true, max: 8 }), ...(c.doubt ? [block(`按现有材料基本不成立：${c.doubt}`, COL[0].w - 2 * PAD, 10.5, { tone: "bad", max: 7 })] : c.rewrite ? [block(`请求要改写：${c.rewrite}`, COL[0].w - 2 * PAD, 10.5, { tone: "warn", max: 7 })] : [])];
    const out: Part[] = [];
    for (const [i, e] of c.elements.entries()) {
      const row = elementRow(e, `${c.issue_id}:${i}`);
      const last = out.at(-1);
      const h = last ? last.h + gap + row.h : 0;
      if (last && h <= room) (last.rows.push(row), (last.h = h));
      else out.push({ c, rows: [row], claim, h: Math.max(row.h, heightOf(claim)) });
    }
    return out;
  });
  const pages: { parts: Part[]; h: number }[] = [];
  for (const x of parts) {
    const last = pages.at(-1);
    if (last && last.h + between + x.h <= room) (last.parts.push(x), (last.h += between + x.h));
    else pages.push({ parts: [x], h: x.h });
  }
  if (o.onePage && pages.length > 1) return null;
  const front = o.overview && !o.onePage && pages.length > 1 ? overview(map.claims, o.title ?? "证据关系图", o.note ?? "", pages.length + 1) : null;
  const total = pages.length + (front ? 1 : 0);
  const drawn = pages.map(({ parts: list, h }, pg): Scene => {
    const c = list[0]!.c;
    const split = parts.filter((x) => x.c === c).length > 1;
    const title = new Set(list.map((x) => x.c)).size > 1 || (o.onePage && o.title) ? (o.title ?? "证据关系图") : `${c.type === "ours" ? "我方主张" : "对方主张"}：${c.text}`;
    const height = o.onePage ? Math.max(PAGE.h, h + PAGE.h - PROOF_ROOM) : PAGE.h;
    const items: Scene["items"] = [
      ...heading(title, o.note ?? "", pg + 1 + (front ? 1 : 0), total),
      ...["主张", "要证明什么", "事实", "证据"].map((t, i) => label(`h${i}`, COL[i]!.x, TOP - 8, COL[i]!.w, t, 9.5, { bold: true, tone: "quiet", max: 1 })),
    ];
    let y = TOP + 22;
    for (const [k, x] of list.entries()) {
      const ch = heightOf(x.claim);
      const tall = x.rows.reduce((n, r) => n + r.h + gap, -gap);
      const cy = y + (x.h - ch) / 2;
      let ry = y + (x.h - tall) / 2;
      if (k > 0) items.push({ kind: "line", points: [{ x: EDGE, y: y - between / 2 }, { x: PAGE.w - EDGE, y: y - between / 2 }], tone: "quiet", dashed: true });
      items.push({ kind: "box", id: `claim${k}`, x: COL[0].x, y: cy, w: COL[0].w, h: ch, tone: x.c.doubt ? "bad" : x.c.type === "ours" ? "ours" : "theirs", blocks: x.claim });
      for (const r of x.rows) {
        const drawn = r.draw(ry);
        const e = drawn[0] as SceneBox;
        items.push({ kind: "line", points: [{ x: COL[0].x + COL[0].w, y: cy + ch / 2 }, { x: e.x, y: e.y + e.h / 2 }], tone: "quiet", from: { id: `claim${k}`, side: "right" }, to: { id: e.id, side: "left" } }, ...drawn);
        ry += r.h + gap;
      }
      y += x.h + between;
    }
    const used = new Set(items.flatMap((i) => (i.kind === "box" ? [`${i.tone}${i.dashed ? "-" : ""}`] : [])));
    items.push(...legend([
      ...(used.has("warn") || used.has("warn-") ? [{ tone: "warn" as Tone, text: "我方缺证据或偏弱" }] : []),
      ...(used.has("bad") || used.has("bad-") ? [{ tone: "bad" as Tone, dashed: true, text: `反证，或有反证还没答${list.some((x) => x.c.doubt) ? "；红框的主张按现有材料基本不成立" : ""}` }] : []),
      ...(used.has("quiet-") ? [{ tone: "quiet" as Tone, dashed: true, text: "AI 列的事实，还没确认" }] : []),
    ], Math.min(height - 27, y - between + 22)));
    return { w: PAGE.w, h: height, title: split && list.length === 1 ? `${title}（${pg + 1}）` : title, items };
  });
  return front ? [front, ...drawn] : drawn;
}
