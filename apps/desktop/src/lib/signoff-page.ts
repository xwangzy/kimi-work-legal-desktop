/**
 * 签发页与对外版导出页的纯函数（V55 06 §5.6、§5.7，04 §3.5）：每一条拦截跳到哪里、第二区每一行按钮怎么写、还能不能签、导出页差什么。
 */
import { openFactCount, unlistedText, type CitationItem } from "./citation-review.ts";
import type { Blank, CheckedRow, ConfirmRow, ExternalView, QuoteLine, SignBlocker, SignoffView } from "../api-casework.ts";

export const docPath = (artifactId: string, block?: string | null, mark?: string): string =>
  `/doc/${encodeURIComponent(artifactId)}${block ? `?block=${encodeURIComponent(block)}${mark ? `&mark=${encodeURIComponent(mark)}` : ""}` : ""}`;
/** 打开稿子并和某一版比较。 */
export const comparePath = (artifactId: string, from: string): string => `/doc/${encodeURIComponent(artifactId)}?from=${encodeURIComponent(from)}`;
export const signoffPath = (artifactId: string): string => `/signoff/${encodeURIComponent(artifactId)}`;
export const exportPath = (artifactId: string): string => `/export/${encodeURIComponent(artifactId)}`;
export const issuesPath = (matterId: string, sub?: string | null): string => `/matter/${encodeURIComponent(matterId)}/issues${sub ? `/${encodeURIComponent(sub)}` : ""}`;

/** 某份合同的审查工作台 */
export const reviewPath = (matterId: string, doc?: string | null): string => `/matter/${encodeURIComponent(matterId)}/review${doc ? `/${encodeURIComponent(doc)}` : ""}`;

/** 一条拦截怎么处理：跳到成果页的段落、争点页的那一项，或本页的哪一区。 */
export type BlockerGo = { to: "nav"; path: string; label: string } | { to: "anchor"; id: string; label: string } | { to: "save"; label: string } | { to: "write"; label: string };
/** 没有要核对的条目时怎么说：复核还在做、没做成、没做过，和查过没有问题，不是一回事（V57 产品负责人评审）。 */
export const nothingLeft = (r: SignoffView["review"]): string =>
  r?.state === "running" ? "独立复核还在做，意见出来会列在这里。" : r?.state === "failed" ? "这次独立复核没有做成，请自己多看一遍。系统检查没有留下要核对的条目。" : r?.state === "none" ? "这一稿没有做过独立复核。系统检查没有留下要核对的条目。" : r?.left ? "系统检查没有留下要核对的条目。" : "独立复核和系统检查没有留下要核对的条目。";

export function blockerGo(b: Pick<SignBlocker, "code" | "text" | "doc">, item: { block: string | null; issue_id: string | null } | null, artifactId: string, matterId: string): BlockerGo {
  switch (b.code) {
    case "unsaved":
      return { to: "save", label: "保存成新的一版" };
    case "decided_not_written":
      return item?.block ? { to: "nav", path: docPath(artifactId, item.block), label: "看这一处" } : { to: "write", label: "按已定的写出来" };
    case "placeholder":
    case "procedural":
      return { to: "nav", path: issuesPath(matterId, item?.issue_id), label: "去定" };
    case "card_unwritten":
      return { to: "nav", path: reviewPath(matterId, b.doc), label: "去审查工作台" };
    case "unmapped":
      return { to: "nav", path: issuesPath(matterId, "compare"), label: "去对照" };
    case "confirm":
    case "returned":
      return { to: "anchor", id: /重看/.test(b.text) ? "so-checked" : "so-confirm", label: "看下面" };
    case "reviewer_open":
    case "check_open":
      return /理由/.test(b.text) ? { to: "anchor", id: "so-reason", label: "去处理" } : { to: "anchor", id: "so-checked", label: "去处理" };
    case "concurrent":
      return { to: "nav", path: docPath(artifactId), label: "去合并" };
    default:
      return { to: "nav", path: docPath(artifactId, item?.block), label: "去处理" };
  }
}

/** “去处理”要落到的那几行（UI 评审第 5 条：原来落到整区，滚到了区中间的引用列表）；页面上最靠前的一条由页面挑。没有对应的行时是空的，由调用处退回整区。 */
export function undoneRows(b: Pick<SignBlocker, "code" | "text">, v: Pick<SignoffView, "checked" | "confirm">): string[] {
  const ids = (list: readonly { item: string }[]): string[] => list.map((x) => `so-${x.item}`);
  switch (b.code) {
    case "reviewer_open":
      return ids(v.checked.filter((c) => c.kind === "reviewer" && !c.done));
    case "check_open":
      return /理由/.test(b.text) ? [] : ids(v.checked.filter((c) => c.kind !== "reviewer" && !c.done));
    case "confirm":
      return /重看/.test(b.text) ? ids(v.checked.filter((c) => c.recheck)) : ids(v.confirm.filter((c) => !c.confirmed && c.returned === null));
    case "returned":
      return ids(v.confirm.filter((c) => c.returned !== null));
    default:
      return [];
  }
}

/**
 * 能一起点的几组（第 56 批 P1-4）：系统拦下的同一种情况、同一类不必单独点的取舍，还没处理的有两条以上才归组。
 * 归组只是少点几次：每一条都要在屏幕上露出过，按钮才点得动（SeenConfirm）；有一条不同意，在那一条上单独处理。纯函数。
 */
export function batchGroups(v: Pick<SignoffView, "checked" | "confirm">): { checks: CheckedRow[][]; confirms: ConfirmRow[][] } {
  const by = <T,>(rows: readonly T[], key: (r: T) => string): T[][] => [...rows.reduce((m, r) => m.set(key(r), [...(m.get(key(r)) ?? []), r]), new Map<string, T[]>()).values()].filter((g) => g.length > 1);
  return {
    checks: by(v.checked.filter((r) => r.kind !== "reviewer" && !r.done && !r.recheck), (r) => r.group ?? r.item),
    confirms: by(v.confirm.filter((c) => c.alone === false && !c.confirmed && c.returned === null), (c) => c.kind),
  };
}

/** 第一区每一行是怎么处置的。 */
export function doneText(r: Pick<CheckedRow, "done" | "kind">, names: Readonly<Record<string, string>>, when: (iso: string) => string): string {
  if (!r.done) return "";
  // 修改之后系统回看认出已落实的：不是哪个人点的，写清是系统看的，不放心可以重看
  if (r.done.action === "system") return `系统回看：已改到${r.done.at ? `（${when(r.done.at)}）` : ""}`;
  const who = names[r.done.by] ?? "同事";
  const act = r.done.action === "done" ? "已改稿" : r.done.action === "declined" ? "没有改" : r.done.action === "false_positive" ? "看过，认为写得对" : "看过";
  return `${who}${r.done.at ? ` ${when(r.done.at)}` : ""} ${act}${r.done.note ? `：${r.done.note}` : ""}`;
}

/** 第二区每一行的确认按钮：写清确认的是什么。 */
export function confirmLabel(c: Pick<ConfirmRow, "kind" | "choice" | "quotes" | "issue_ids">): string {
  if (c.kind === "procedural") return c.choice?.startsWith("不") ? "确认不提" : c.choice === "提出" || c.choice === "提" ? "确认提" : "确认这样处理";
  if (c.kind === "admit") return "确认承认";
  if (c.kind === "partial") return "确认这个范围";
  if (c.kind === "unknown") return `确认这 ${c.issue_ids.length} 项`;
  if (c.kind === "release") return "确认放行";
  return "我已对照过";
}

/** 起草人的决定用争点页同一套短词。 */
const WORDS: Readonly<Record<string, string>> = { 提出: "提", 不提出: "不提", 稍后决定: "开庭前再定", 主张: "主打", 备位主张: "备用", 不主张: "不打" };
export const choiceWords = (c: string | null): string => (c ? (WORDS[c] ?? c) : "");

/** 先给签发人看的：说的就是这一项的、写了承认的、和承认范围对不上的；其余提到这一项的句子折叠。哪几句露出来由内核定。 */
export function splitQuotes(q: readonly QuoteLine[]): { shown: QuoteLine[]; rest: QuoteLine[] } {
  // 旧内核不带 admits：没有这个标记时照原来的办法，对不上的在前
  const key = q.filter((x) => x.lead ?? (x.admits || x.off_scope));
  const shown = key.length > 0 ? key : q.slice(0, q.length <= 3 ? 3 : 1);
  return { shown: [...shown], rest: q.filter((x) => !shown.includes(x)) };
}

/** 稿子里写到的事项事实，还有几条没确认：和任务页、预览下拉同一个数（V57 第六轮界面评审该改 5）。确认过一半也要说，不拦签发。 */
export function factsLeftLine(marks: SignoffView["fact_marks"]): string | null {
  const left = openFactCount(marks);
  return left > 0 ? `稿子里写到的案件事实，有 ${left} 条你们还没有确认过。` : null;
}
/** 事实都确认过，稿子却还写了清单里没有的日期、金额（V57）：去事实页没有东西可确认，要回稿子里对一眼。 */
export function factsUnlistedLine(marks: SignoffView["fact_marks"]): string | null {
  const said = unlistedText(marks);
  return said ? `稿子里有 ${said}` : null;
}
/** 事项的事实清单。 */
export const factsPath = (matterId: string): string => `/matter/${encodeURIComponent(matterId)}/facts`;

/** 没有分节的稿子，整份算一节，叫这个名字。 */
export const WHOLE = "全文";
/** 还没打开过的节：一句放在顶上，一句放在签发按钮旁。 */
export function unseenLine(u: SignoffView["unseen"]): string | null {
  if (u.length === 0) return null;
  if (u.length === 1 && u[0]!.title === WHOLE) return "这份稿子你还没从头看过。";
  const t = u.map((x) => x.title);
  return `你还没打开过的节（${t.length}）：${t.slice(0, 5).join(" · ")}${t.length > 5 ? " 等" : ""}`;
}
export const unseenShort = (u: SignoffView["unseen"]): string | null => (u.length === 0 ? null : u.length === 1 && u[0]!.title === WHOLE ? "这份稿子你还没从头看过" : u.length <= 3 ? `${u.map((x) => `“${x.title}”`).join("、")}你还没打开过` : `还有 ${u.length} 节你没打开过`);

export const countConfirm = (v: Pick<SignoffView, "confirm">): { total: number; confirmed: number; returned: number } => ({ total: v.confirm.length, confirmed: v.confirm.filter((c) => c.confirmed).length, returned: v.confirm.filter((c) => c.returned !== null).length });

// ── 导出页 ──
export const PENDING_LABEL = [
  ["ai", "AI"],
  ["member", "同事"],
  ["external", "外部"],
  ["self", "你自己"],
] as const;
export const pendingTotal = (p: ExternalView["pending"]): number => p.ai + p.member + p.external + p.self;
export const pendingLine = (p: ExternalView["pending"]): string => PENDING_LABEL.filter(([k]) => p[k] > 0).map(([k, l]) => `${l} ${p[k]} 处`).join(" · ");
/** 只剩本人改的（含按审查卡片逐张决定过的）：送签发时并入正文，不用再逐处点。 */
export function pendingText(p: ExternalView["pending"]): string {
  const total = pendingTotal(p);
  if (total === p.self) return `你自己改的 ${total} 处还带着修订痕迹。送签发时会并入正文，不用逐处处理。`;
  return `还没处理的修改：${pendingLine(p)}。${p.self > 0 ? `你自己的 ${p.self} 处送签发时会并入正文；其余 ${total - p.self} 处先处理完` : `先处理完这 ${total} 处`}，才能导出对外版。`;
}

/** 通过时把查的结果说成一句话（检查名本身像是在说有问题）。 */
const PASSED: Readonly<Record<string, string>> = { tokens: "没有残留的代号", parties: "当事人名称与诉讼地位对得上", placeholders: "对方主张怎么回应都定了", blanks: "没有【待填】、“（原文待核）”这类没补完的空" };

/** 同一段里连着的几个空并成一行（“户名【待填】，开户行【待填】，账号【待填】”），不列成三行越来越长的重复句（V57 界面评审）。 */
export function blankRows<T extends Pick<Blank, "block" | "cell">>(items: readonly T[]): T[][] {
  const out: T[][] = [];
  for (const b of items) {
    const last = out.at(-1);
    if (last && b.block && last[0]!.block === b.block && last[0]!.cell === b.cell) last.push(b);
    else out.push([b]);
  }
  return out;
}
/** 一处空在哪：表格里的写哪一行哪一列，当事人栏里的写是谁的；认不出是谁的，把上一行原文摆出来，不猜（V57 第六轮界面评审必改 4）。 */
export function blankWhere(b: Pick<Blank, "near" | "cell" | "whose" | "above">): string {
  if (b.cell) return `${b.cell}：`;
  const near = b.near && `${b.near.length > 24 ? "…" : ""}${b.near.slice(-24)}`;
  return b.whose ? `${b.whose}的${near}` : b.above ? `（上一行：${b.above}）${near}` : near;
}

/** 前一个空和这一个空之间的字；隔得太远的只留挨着的几个字。 */
export function between(prev: Pick<Blank, "mark">, now: Pick<Blank, "near">): string {
  const at = now.near.lastIndexOf(prev.mark);
  return at < 0 ? `…${now.near.slice(-12)}` : now.near.slice(at + prev.mark.length);
}

/** 一处空后面写一句怎么办：系统其实已经核到原文的，删掉那几个字就行。cites：引用核对的结果，kind 是 ok 的来源与版本都核到了。 */
export function blankHint(b: Pick<Blank, "mark" | "near">, cites: readonly Pick<CitationItem, "raw" | "kind" | "law_name">[]): string | null {
  if (!/原文|待核|未收录|未核对/.test(b.mark)) return null;
  const hit = cites.some((c) => {
    const law = c.law_name ?? /《([^》]+)》/.exec(c.raw)?.[1];
    return c.kind === "ok" && !!law && b.near.includes(law);
  });
  return hit ? "这一条系统已经核到原文，删掉这几个字就行" : null;
}
/** 导出页每一项检查：没查过的写“不适用”，不打勾。 */
export function checkLine(c: ExternalView["checks"][number]): { mark: "✓" | "✕" | "–"; text: string; tone: "ok" | "bad" | "info" } {
  if (c.state === "na") return { mark: "–", text: `${c.label}：${c.detail ?? "不适用"}`, tone: "info" };
  return c.state === "ok" ? { mark: "✓", text: PASSED[c.key] ?? c.label, tone: "ok" } : { mark: "✕", text: `${c.label}${c.detail ? `：${c.detail}` : ""}`, tone: "bad" };
}

/** 带修订痕迹时：和内部版本比较，内部删掉的内容对方看得到。 */
export function baselineWarning(v: Pick<ExternalView, "baselines">, id: string | null): string | null {
  const b = v.baselines.find((x) => x.artifact_version_id === id);
  if (!b || b.source) return null;
  // 第二轮往来：和对方发回来的那一份比，就是这一轮我方改了什么
  if (b.returned) return v.baselines.some((x) => x.returned && x.version > b.version) ? "对方后来又发回过一份：和这一份比，会把对方后来自己改的也标成我方改的。" : null;
  const partly = v.baselines.some((x) => x.source || x.returned) ? `只标出和第 ${b.version} 版的差别，对原稿的改动不会都标出来。` : "";
  return b.exported ? partly || null : `${partly}这一版没有发出去过：内部删掉的内容会以删除线出现在对方看到的修订里。`;
}
/** 和哪一版比较：每一项怎么写。 */
export const baselineLabel = (b: ExternalView["baselines"][number], when: (at: string) => string): string => (b.source ? `对方发来的原稿 · 《${b.source.replace(/\.docx$/i, "")}》` : b.returned ? `对方发回来的稿子 · 《${b.returned.replace(/\.docx$/i, "")}》` : b.exported ? `第 ${b.version} 版 · ${when(b.at)} 导出过对外版` : `第 ${b.version} 版 · 内部版本，${when(b.at)}`);

/** 审合同工作台：对外版要卡片全部决定完。 */
export function cardsLeftText(open: number): string | null {
  return open > 0 ? `还有 ${open} 张卡片没决定；全部决定完才能导出对外版。` : null;
}

/** “你来核对”没勾完也能签，但要说出来（V56 界面评审 S12）；勾完了或没有这几条返回 null。 */
export const uncheckedNote = (ticked: number, total: number): string | null => (total > ticked ? `“你来核对”还有 ${total - ticked} 项没勾，签发记录里会写明` : null);
/** 签发之后照实写勾了几项。 */
export const signedChecksText = (c: { ticked: number; total: number } | null | undefined): string => (!c ? "" : c.ticked >= c.total ? `“你来核对”的 ${c.total} 项都勾过。` : `“你来核对”的 ${c.total} 项里有 ${c.total - c.ticked} 项签发时没有勾。`);
