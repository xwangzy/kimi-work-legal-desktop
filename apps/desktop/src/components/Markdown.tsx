/**
 * 安全的 Markdown 渲染（只生成 React 元素，不注入 HTML）：标题、段落、多级列表、引用、代码块、表格、粗体、斜体、行内代码。
 * V56 评估过换成原厂 app-markdown：它会加载外链图片、点链接直接开浏览器，也没有代号还原与引用角标（次数须与内核数法一致）的位置，
 * 所以只照它的字号、行距与间距（styles.css .md，取自 app-ui/markdown-tokens.css），渲染仍用这一份（偏差 D-521）。
 * 链接只显示文字（不可点击，不导航、不打开外部浏览器——第 04 篇 §1.2 约束 3）。代号按 tokenMap 还原并淡色标记。
 */
import { Fragment, type ReactNode } from "react";
import { splitTokens } from "../lib/tokens.ts";
import { parseBlocks, type Block } from "../lib/markdown-blocks.ts";
import { factSupOf, type PreviewCite } from "../lib/marks.ts";
import { placeMarks, scanMarks } from "../lib/cite-scan.ts";

/** cites：成果里的引用角标（v9.4 第 20 批 C-03）——第 n 次出现的引用后加角标，颜色与悬停说明由调用方给。 */
export function Markdown({ text, tokenMap, cites, links }: { text: string; tokenMap?: Map<string, string | null>; cites?: PreviewCite[]; links?: BodyLinks }) {
  const blocks = parseBlocks(text);
  const cx: CiteCx | undefined = links ? { cites: [], seen: new Map(), raws: [], links } : cites && cites.length > 0 ? { cites, seen: new Map(), raws: [...new Set(cites.map((c) => c.raw))].sort((a, b) => b.length - a.length) } : undefined;
  return <div className="md">{blocks.map((b, i) => renderBlock(b, i, tokenMap, cx))}</div>;
}

/** 知识条目的正文（V57 D-743）：双链、法条、案号、事项与成果点得动，由调用方画；别的地方链接仍只显示文字。 */
export interface BodyLinks {
  text: (s: string) => ReactNode;
  uri: (label: string, uri: string) => ReactNode | null;
}
interface CiteCx {
  links?: BodyLinks;
  cites: PreviewCite[];
  seen: Map<string, number>;
  raws: string[];
}

/* 第 77 批（恢复事实上标）：事实状态改回紧跟事实右上角的彩色上标（见 withCites），不再按段落加角标——段落不拆分、不改排版。 */

function renderBlock(b: Block, key: number, map?: Map<string, string | null>, cx?: CiteCx): ReactNode {
  switch (b.t) {
    case "h": {
      const Tag = (["h3", "h3", "h4", "h5"] as const)[b.level - 1] ?? "h5";
      return <Tag key={key}>{inline(b.text, map, cx)}</Tag>;
    }
    case "p": {
      return <p key={key}>{inline(b.text, map, cx)}</p>;
    }
    case "ul":
      return <ul key={key}>{b.items.map((it, i) => item(i, it, map, cx, b.kids?.[i]))}</ul>;
    case "ol":
      // 保留原文起始编号（第 71 批第二轮）：流式半截与被段落隔开的列表都按原文编号
      return <ol key={key} start={b.start !== 1 ? b.start : undefined}>{b.items.map((it, i) => item(i, it, map, cx, b.kids?.[i]))}</ol>;
    case "quote": {
      return <blockquote key={key}>{inline(b.text, map, cx)}</blockquote>;
    }
    case "code":
      countCites(b.text, cx);
      return <pre key={key}><code>{b.text}</code></pre>;
    case "hr":
      return <hr key={key} />;
    case "table":
      return (
        <div className="md-table" key={key}>
          <table className="data">
            <thead><tr>{b.head.map((h, i) => <th key={i}>{inline(h, map, cx)}</th>)}</tr></thead>
            <tbody>
              {b.rows.map((r, i) => (
                <tr key={i}>
                  {r.map((c, j) => {
                    return <td key={j}>{inline(c, map, cx)}</td>;
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
  }
}

function item(i: number, text: string, map: Map<string, string | null> | undefined, cx: CiteCx | undefined, kids?: Block[]): ReactNode {
  return <li key={i}>{inline(text, map, cx)}{kids?.map((k, n) => renderBlock(k, n, map, cx))}</li>;
}

/** 行内：`代码`、**粗体**、*斜体*（律师文书里只用于强调）、[文字](链接 → 只显示文字)、代号还原。 */
function inline(text: string, map?: Map<string, string | null>, cx?: CiteCx): ReactNode {
  const parts: ReactNode[] = [];
  const re = /`([^`]+)`|\*\*([^*]+)\*\*|\[([^\]]+)\]\(([^)]+)\)|(?<![*\w])\*(?!\s)([^*\n]+?)(?<!\s)\*(?![*\w])/g;
  let last = 0;
  let k = 0;
  for (const m of text.matchAll(re)) {
    const at = m.index ?? 0;
    if (at > last) parts.push(<Fragment key={k++}>{withCites(text.slice(last, at), map, cx)}</Fragment>);
    // 代码与链接文字不加角标，但照样数出现次数（复核 Q3-04）
    if (m[1] !== undefined) {
      countCites(m[1], cx);
      parts.push(<code key={k++}>{tokens(m[1], map)}</code>);
    }
    else if (m[2] !== undefined) parts.push(<strong key={k++}>{withCites(m[2], map, cx)}</strong>);
    else if (m[5] !== undefined) parts.push(<em key={k++}>{withCites(m[5], map, cx)}</em>);
    else {
      countCites(m[3] ?? "", cx);
      const to = cx?.links?.uri(m[3] ?? "", m[4] ?? "");
      parts.push(to ? <Fragment key={k++}>{to}</Fragment> : <span key={k++} className="md-link" title={m[4]}>{tokens(m[3] ?? "", map)}</span>);
    }
    last = at + m[0].length;
  }
  if (last < text.length) parts.push(<Fragment key={k++}>{withCites(text.slice(last), map, cx)}</Fragment>);
  return parts;
}

/** 只数出现次数、不加角标（代码、链接文字；复核 Q3-04：编号与内核一致）。 */
function countCites(text: string, cx: CiteCx | undefined): void {
  if (cx) scanMarks(text, cx.raws, cx.seen);
}

/** 文字段里的引用后加角标（按出现先后数第几次，与内核编号一致，见 lib/cite-scan.ts scanMarks）；没有角标时同 tokens。 */
function withCites(text: string, map: Map<string, string | null> | undefined, cx: CiteCx | undefined): ReactNode {
  if (cx?.links) return cx.links.text(text);
  if (!cx || !cx.raws.some((r) => text.includes(r))) return tokens(text, map);
  // 第 77 批：事实处加细虚下划线与一枚彩色上标（已确认 / 未确认）；第 56 批：上标放到这一小句末尾，不插在句中
  const hits = scanMarks(text, cx.raws, cx.seen).map((h) => ({ ...h, c: cx.cites.find((x) => x.raw === h.raw && x.nth === h.nth) }));
  return placeMarks(text, hits).map((p, k) => {
    if (p.k === "text") return <Fragment key={k}>{tokens(p.s, map)}</Fragment>;
    if (p.k === "at") return <span key={k} className={`fact-at fact-at-${p.c.fact}`}>{tokens(p.s, map)}</span>;
    const glue = p.glue ? (p.glue.at ? <span className={`fact-at fact-at-${p.glue.at.fact}`}>{tokens(p.glue.s, map)}</span> : tokens(p.glue.s, map)) : null;
    const fs = p.c.fact ? factSupOf(p.c.fact, p.c.title) : null;
    const mark = fs ? (
      <sup className={`fact-sup fact-sup-${p.c.fact}`} title={fs.title} aria-label={fs.aria}>
        {fs.label}
      </sup>
    ) : (
      <sup className={`cite-mark cite-tone-${p.c.tone}`} title={p.c.title}>{p.c.mark}</sup>
    );
    return (
      <span key={k} className="fact-pair">
        {glue}
        {mark}
        {p.tail}
      </span>
    );
  });
}


/** asSent：照发出去的样子显示代号，真名放在悬停说明里（“看这次发出的文字”）。 */
export function tokens(text: string, map?: Map<string, string | null>, asSent = false): ReactNode {
  if (!map || map.size === 0) return text;
  return splitTokens(text, map).map((s, i) =>
    s.kind === "text" ? (
      <Fragment key={i}>{s.text}</Fragment>
    ) : asSent && s.value ? (
      <span key={i} className="tok-restored" title={`${s.value}：真名没有发出，只在你的电脑上显示`}>{s.token}</span>
    ) : s.value ? (
      <span key={i} className="tok-restored" title={`代号 ${s.token}：真名只在你的电脑上显示`}>{s.value}</span>
    ) : (
      <span key={i} className="tok-raw" title="未能还原的代号（未知或冲突代号不还原）">{s.token}</span>
    ),
  );
}
