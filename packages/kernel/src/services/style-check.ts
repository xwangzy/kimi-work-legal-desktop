/**
 * 起草时当场核对律师的写法（V57，偏差 D-721）。
 *
 * 写法原来只写进提示词：助手照不照做没有人看，律师每次还得自己改。这里在助手出稿、改稿的工具返回里，把还没照写法写的地方逐处指出来，
 * 让它在交稿之前改掉。只核一眼能认准的几条；拿不准的（条款号、证据括号）不核，免得逼着助手乱改。
 */
import type { KernelDb } from "../db.ts";
import { chainRuns } from "./artifact-lineage.ts";

/** 引文、书名号里的照抄不改，不算没照做。 */
const bare = (s: string): string => s.replace(/“[^”]*”|《[^》]*》|「[^」]*」/g, (m) => "　".repeat(m.length));
/** 稿子里还有哪几段没照这条写法写。只核一眼能认准的几条；拿不准的（条款号、证据括号）不核，免得逼着助手乱改。 */
const BREAKS: Readonly<Record<string, (t: string) => RegExpExecArray | null>> = {
  no_closer: (t) => /综上所述[，,]?|综上[，,]/.exec(bare(t)),
  law_short: (t) => /《中华人民共和国[^》]{2,30}》/.exec(t.replace(/“[^”]*”/g, (m) => "　".repeat(m.length))),
  amount_thousands: (t) => /(?<![\d,.第])\d{5,}(?:\.\d+)?(?=\s?元)/.exec(bare(t)),
  amount_plain: (t) => /\d{1,3}(?:,\d{3})+(?:\.\d+)?(?=\s?元)/.exec(bare(t)),
  date_cn: (t) => /(?<![\d-])\d{4}[-/.]\d{1,2}[-/.]\d{1,2}(?![\d-])/.exec(bare(t)),
  punct_full: (t) => /[一-鿿][,;?!](?=[一-鿿]|$)/.exec(bare(t)),
};
export interface StyleCheck {
  rule?: string;
  from?: string;
  to?: string;
}
/** 写法里能当场核的部分，随任务快照带着。 */
export function checkOf(it: { rule_key: string | null; body: any }): StyleCheck | undefined {
  const rule = it.rule_key?.startsWith("f:") ? it.rule_key.slice(2) : null;
  if (rule) return Object.hasOwn(BREAKS, rule) ? { rule } : undefined;
  return typeof it.body.from === "string" && it.body.from ? { from: it.body.from, ...(it.body.to ? { to: it.body.to } : {}) } : undefined;
}
export function styleBreaks(styles: readonly { text: string; check?: StyleCheck | undefined }[], blocks: readonly string[]): { style: string; places: string[] }[] {
  return styles.flatMap((s) => {
    const c = s.check;
    if (!c) return [];
    const at = (t: string): number => {
      if (c.rule) return BREAKS[c.rule]?.(t)?.index ?? -1;
      // “不用甲”而新写法里本来就含着甲的（“付款”→“支付款项”反过来），不算
      const i = c.from ? bare(c.to && c.to.includes(c.from) ? t.replaceAll(c.to, "　".repeat(c.to.length)) : t).indexOf(c.from) : -1;
      return i;
    };
    const places = blocks.flatMap((t) => {
      const i = at(t);
      return i < 0 ? [] : [t.slice(Math.max(0, i - 12), i + 24).trim()];
    });
    return places.length > 0 ? [{ style: s.text, places: places.slice(0, 6) }] : [];
  });
}

/** 这一轮用着的写法与要点（文字以那时的快照为准）：追问的快照里没有，往回找到带上它们的那一轮。 */
export function carriedItems(db: KernelDb, runId: string): { item_id: string; kind?: string; text: string; check?: StyleCheck }[] {
  for (const r of chainRuns(db, runId)) {
    const raw = db.get<{ l: string | null }>(`SELECT json_extract(input_snapshot, '$.learned.items') AS l FROM runs WHERE run_id = ?`, [r])?.l;
    const items = raw ? (JSON.parse(raw) as { item_id: string; kind?: string; text: string; check?: StyleCheck }[]) : [];
    if (items.length > 0) return items;
  }
  return [];
}
/** 这次任务带着的写法，对着刚写出来的稿子核一遍。没有不合的返回空。 */
export function styleNote(db: KernelDb, runId: string | null, blocks: () => readonly string[]): { lawyer_style?: { note: string; places: { style: string; places: string[] }[] } } {
  if (!runId) return {};
  const styles = carriedItems(db, runId).filter((x) => x.kind === "style" && x.check);
  if (styles.length === 0) return {};
  const places = styleBreaks(styles, blocks());
  return places.length > 0 ? { lawyer_style: { note: "下面这些地方没照律师的写法写，交稿前用 docx.edit_draft 改过来；引文、法条原文、合同原句照抄的不用改", places } } : {};
}
