/**
 * 图示 → 演示文稿（V57 D-699）。时间轴、法律关系图、证据关系图都先排成“场景”（方块、连线、文字，单位是磅），
 * 界面照场景画，导出照场景写成 .pptx：每个方块是真的形状、连线粘在方块上，律师在演示稿里能直接拖、改字、换颜色。
 * 只写需要的部件：一个母版、一个空白版式、一套主题。
 */
import { listZipEntries, readZipText, writeZip } from "./zip.ts";

/** 颜色的意思，不写具体颜色：界面用自己的色板，演示稿用下面的 PAINT。 */
export type Tone = "plain" | "ours" | "theirs" | "quiet" | "warn" | "bad" | "none";

export interface SceneText {
  text: string;
  /** 按方块宽度折好的行（界面照画；演示稿自己折） */
  lines: string[];
  size: number;
  bold?: boolean;
  tone?: Tone;
}
export interface SceneBox {
  kind: "box";
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  tone: Tone;
  dashed?: boolean;
  align?: "left" | "center";
  blocks: SceneText[];
  /** 界面上点它去哪里：事实、材料、要件的编号 */
  ref?: { fact_id?: string; document_version_id?: string; element_id?: string };
}
export interface SceneLine {
  kind: "line";
  points: { x: number; y: number }[];
  tone: Tone;
  dashed?: boolean;
  arrow?: boolean;
  width?: number;
  /** 两头粘在哪个方块的哪一边 */
  from?: { id: string; side: Side };
  to?: { id: string; side: Side };
}
export interface SceneDot {
  kind: "dot";
  x: number;
  y: number;
  r: number;
  tone: Tone;
}
export type Side = "top" | "left" | "bottom" | "right";
export interface Scene {
  w: number;
  h: number;
  title: string;
  items: (SceneBox | SceneLine | SceneDot)[];
}

const PAINT: Record<Tone, { fill: string | null; line: string; text: string }> = {
  plain: { fill: "FFFFFF", line: "8A929E", text: "1F2329" },
  ours: { fill: "E8F1FE", line: "1F6FEB", text: "0B3B82" },
  theirs: { fill: "FDF1E7", line: "C2570C", text: "7A3407" },
  quiet: { fill: "F4F5F7", line: "B6BCC6", text: "5B6472" },
  warn: { fill: "FFF7E0", line: "B7791F", text: "7A4F0A" },
  bad: { fill: "FDECEC", line: "C62828", text: "8E1B1B" },
  none: { fill: null, line: "8A929E", text: "1F2329" },
};
const FONT = "微软雅黑";
const SITE: Record<Side, number> = { top: 0, left: 1, bottom: 2, right: 3 };

const emu = (pt: number): number => Math.round(pt * 12700);
// 控制字符写进 XML 会让整份打不开
const esc = (s: string): string => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const rels = (list: readonly [string, string, string][]): string =>
  `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map(([id, type, target]) => `<Relationship Id="${id}" Type="${type.startsWith("http") ? type : `${REL}/${type}`}" Target="${target}"/>`).join("")}</Relationships>`;
const solid = (hex: string): string => `<a:solidFill><a:srgbClr val="${hex}"/></a:solidFill>`;
const stroke = (tone: Tone, width: number, dashed?: boolean, arrow?: boolean): string => `<a:ln w="${emu(width)}">${solid(PAINT[tone].line)}${dashed ? '<a:prstDash val="dash"/>' : ""}${arrow ? '<a:tailEnd type="triangle"/>' : ""}</a:ln>`;

function paragraph(b: SceneText, align: string, tone: Tone): string {
  const run = `lang="zh-CN" altLang="en-US" sz="${Math.round(b.size * 100)}"${b.bold ? ' b="1"' : ""} dirty="0"`;
  const look = `${solid(PAINT[b.tone ?? tone].text)}<a:latin typeface="${FONT}"/><a:ea typeface="${FONT}"/>`;
  return `<a:p><a:pPr algn="${align}"/><a:r><a:rPr ${run}>${look}</a:rPr><a:t>${esc(b.text)}</a:t></a:r></a:p>`;
}

function shapeOf(it: Scene["items"][number], id: number, ids: ReadonlyMap<string, number>): string {
  if (it.kind === "dot") {
    const p = PAINT[it.tone];
    return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="节点 ${id}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${emu(it.x - it.r)}" y="${emu(it.y - it.r)}"/><a:ext cx="${emu(it.r * 2)}" cy="${emu(it.r * 2)}"/></a:xfrm><a:prstGeom prst="ellipse"><a:avLst/></a:prstGeom>${solid(p.line)}<a:ln><a:noFill/></a:ln></p:spPr></p:sp>`;
  }
  if (it.kind === "box") {
    const p = PAINT[it.tone];
    const flat = it.tone === "none";
    const align = it.align === "center" ? "ctr" : "l";
    const name = esc((it.blocks[0]?.text ?? "").slice(0, 30)) || `方块 ${id}`;
    return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr${flat ? ' txBox="1"' : ""}/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${emu(it.x)}" y="${emu(it.y)}"/><a:ext cx="${emu(it.w)}" cy="${emu(it.h)}"/></a:xfrm>${flat ? '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/><a:ln><a:noFill/></a:ln>' : `<a:prstGeom prst="roundRect"><a:avLst><a:gd name="adj" fmla="val 6000"/></a:avLst></a:prstGeom>${p.fill ? solid(p.fill) : "<a:noFill/>"}${stroke(it.tone, 1, it.dashed)}`}</p:spPr><p:txBody><a:bodyPr wrap="square" lIns="${emu(flat ? 0 : PAD)}" tIns="${emu(flat ? 0 : PAD - 2)}" rIns="${emu(flat ? 0 : PAD)}" bIns="${emu(flat ? 0 : PAD - 2)}" anchor="${flat ? "t" : "ctr"}"><a:noAutofit/></a:bodyPr><a:lstStyle/>${it.blocks.map((b) => paragraph(b, align, it.tone)).join("")}</p:txBody></p:sp>`;
  }
  const xs = it.points.map((q) => q.x), ys = it.points.map((q) => q.y);
  const [x, y] = [Math.min(...xs), Math.min(...ys)];
  const [w, h] = [Math.max(...xs) - x, Math.max(...ys) - y];
  const a = it.points[0]!, b = it.points.at(-1)!;
  if (it.points.length === 2) {
    const glue = (tag: string, e?: { id: string; side: Side }): string => (e && ids.has(e.id) ? `<a:${tag} id="${ids.get(e.id)}" idx="${SITE[e.side]}"/>` : "");
    const flip = `${b.x < a.x ? ' flipH="1"' : ""}${b.y < a.y ? ' flipV="1"' : ""}`;
    return `<p:cxnSp><p:nvCxnSpPr><p:cNvPr id="${id}" name="连线 ${id}"/><p:cNvCxnSpPr>${glue("stCxn", it.from)}${glue("endCxn", it.to)}</p:cNvCxnSpPr><p:nvPr/></p:nvCxnSpPr><p:spPr><a:xfrm${flip}><a:off x="${emu(x)}" y="${emu(y)}"/><a:ext cx="${emu(w)}" cy="${emu(h)}"/></a:xfrm><a:prstGeom prst="line"><a:avLst/></a:prstGeom>${stroke(it.tone, it.width ?? 1, it.dashed, it.arrow)}</p:spPr></p:cxnSp>`;
  }
  // 要绕开别的方块的长线：折线，不粘
  const at = (q: { x: number; y: number }): string => `<a:pt x="${emu(q.x - x)}" y="${emu(q.y - y)}"/>`;
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="连线 ${id}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${emu(x)}" y="${emu(y)}"/><a:ext cx="${emu(w)}" cy="${emu(h)}"/></a:xfrm><a:custGeom><a:avLst/><a:gdLst/><a:ahLst/><a:cxnLst/><a:rect l="0" t="0" r="r" b="b"/><a:pathLst><a:path w="${emu(w)}" h="${emu(h)}" fill="none"><a:moveTo>${at(a)}</a:moveTo>${it.points.slice(1).map((q) => `<a:lnTo>${at(q)}</a:lnTo>`).join("")}</a:path></a:pathLst></a:custGeom><a:noFill/>${stroke(it.tone, it.width ?? 1, it.dashed, it.arrow)}</p:spPr></p:sp>`;
}

/** 方块里文字离边的距离（磅），排版与两处画法共用。 */
export const PAD = 6;

const GROUP = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';

function slideXml(s: Scene): string {
  // 先画线、后画方块：线从方块底下穿过
  const order = [...s.items.filter((i) => i.kind === "line"), ...s.items.filter((i) => i.kind !== "line")];
  const ids = new Map(order.flatMap((it, i): [string, number][] => (it.kind === "box" ? [[it.id, i + 2]] : [])));
  return `${HEAD}<p:sld ${NS}><p:cSld name="${esc(s.title.slice(0, 60))}"><p:bg><p:bgPr>${solid("FFFFFF")}<a:effectLst/></p:bgPr></p:bg><p:spTree>${GROUP}${order.map((it, i) => shapeOf(it, i + 2, ids)).join("")}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;
}

const THEME = `${HEAD}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="图示"><a:themeElements><a:clrScheme name="图示"><a:dk1><a:srgbClr val="1F2329"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="0B3B82"/></a:dk2><a:lt2><a:srgbClr val="F4F5F7"/></a:lt2>${["1F6FEB", "C2570C", "B7791F", "C62828", "5B6472", "2E7D32"].map((c, i) => `<a:accent${i + 1}><a:srgbClr val="${c}"/></a:accent${i + 1}>`).join("")}<a:hlink><a:srgbClr val="1F6FEB"/></a:hlink><a:folHlink><a:srgbClr val="5B6472"/></a:folHlink></a:clrScheme><a:fontScheme name="图示"><a:majorFont><a:latin typeface="${FONT}"/><a:ea typeface="${FONT}"/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="${FONT}"/><a:ea typeface="${FONT}"/><a:cs typeface=""/></a:minorFont></a:fontScheme><a:fmtScheme name="图示"><a:fillStyleLst>${'<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>'.repeat(3)}</a:fillStyleLst><a:lnStyleLst>${[6350, 12700, 19050].map((w) => `<a:ln w="${w}"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln>`).join("")}</a:lnStyleLst><a:effectStyleLst>${"<a:effectStyle><a:effectLst/></a:effectStyle>".repeat(3)}</a:effectStyleLst><a:bgFillStyleLst>${'<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>'.repeat(3)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;
const LEVELS = (tag: string): string => `<p:${tag}><a:lvl1pPr><a:defRPr sz="1200"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/><a:ea typeface="+mn-ea"/></a:defRPr></a:lvl1pPr></p:${tag}>`;

/** 场景写成 .pptx：一个场景一页，尺寸取第一个场景的。 */
export function createPptx(title: string, scenes: readonly Scene[]): Buffer {
  if (scenes.length === 0) throw new Error("没有内容");
  const { w, h } = scenes[0]!;
  const parts: [string, string][] = [
    ["[Content_Types].xml", `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/><Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/><Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>${scenes.map((_, i) => `<Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`).join("")}</Types>`],
    ["_rels/.rels", rels([["rId1", "officeDocument", "ppt/presentation.xml"], ["rId2", "http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties", "docProps/core.xml"], ["rId3", "extended-properties", "docProps/app.xml"]])],
    ["docProps/core.xml", `${HEAD}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${esc(title)}</dc:title></cp:coreProperties>`],
    ["docProps/app.xml", `${HEAD}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Slides>${scenes.length}</Slides></Properties>`],
    ["ppt/presentation.xml", `${HEAD}<p:presentation ${NS}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>${scenes.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 3}"/>`).join("")}</p:sldIdLst><p:sldSz cx="${emu(w)}" cy="${emu(h)}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`],
    ["ppt/_rels/presentation.xml.rels", rels([["rId1", "slideMaster", "slideMasters/slideMaster1.xml"], ["rId2", "theme", "theme/theme1.xml"], ...scenes.map((_, i): [string, string, string] => [`rId${i + 3}`, "slide", `slides/slide${i + 1}.xml`])])],
    ["ppt/theme/theme1.xml", THEME],
    ["ppt/slideMasters/slideMaster1.xml", `${HEAD}<p:sldMaster ${NS}><p:cSld><p:bg><p:bgPr>${solid("FFFFFF")}<a:effectLst/></p:bgPr></p:bg><p:spTree>${GROUP}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst><p:txStyles>${LEVELS("titleStyle")}${LEVELS("bodyStyle")}${LEVELS("otherStyle")}</p:txStyles></p:sldMaster>`],
    ["ppt/slideMasters/_rels/slideMaster1.xml.rels", rels([["rId1", "slideLayout", "../slideLayouts/slideLayout1.xml"], ["rId2", "theme", "../theme/theme1.xml"]])],
    ["ppt/slideLayouts/slideLayout1.xml", `${HEAD}<p:sldLayout ${NS} type="blank" preserve="1"><p:cSld name="空白"><p:spTree>${GROUP}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`],
    ["ppt/slideLayouts/_rels/slideLayout1.xml.rels", rels([["rId1", "slideMaster", "../slideMasters/slideMaster1.xml"]])],
    ...scenes.flatMap((s, i): [string, string][] => [
      [`ppt/slides/slide${i + 1}.xml`, slideXml(s)],
      [`ppt/slides/_rels/slide${i + 1}.xml.rels`, rels([["rId1", "slideLayout", "../slideLayouts/slideLayout1.xml"]])],
    ]),
  ];
  return writeZip(parts.map(([name, xml]) => ({ name, data: Buffer.from(xml, "utf8") })));
}

const unxml = (s: string): string => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n))).replace(/&amp;/g, "&");
/** 演示稿的全部可见文字：按页序，一段一行（同一段拆成几块的连起来），备注跟在各页后面。 */
export function pptxText(buf: Buffer): string {
  const parts = listZipEntries(buf)
    .map((e) => ({ name: e.name, m: /^ppt\/(slides\/slide|notesSlides\/notesSlide)(\d+)\.xml$/.exec(e.name) }))
    .filter((x) => x.m)
    .sort((a, b) => Number(a.m![2]) - Number(b.m![2]) || b.m![1]!.localeCompare(a.m![1]!));
  return parts
    .map(({ name }) => {
      const xml = readZipText(buf, name) ?? "";
      return [...xml.matchAll(/<a:p\b[^>]*?(?:\/>|>([\s\S]*?)<\/a:p>)/g)]
        .map((p) => unxml([...(p[1] ?? "").matchAll(/<a:t>([^<]*)<\/a:t>|<a:br\b/g)].map((t) => t[1] ?? " ").join("")))
        .filter((t) => t.trim())
        .join("\n");
    })
    .join("\n");
}
