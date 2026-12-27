/** “这次看了什么、没看什么、替你定了什么”（V56，借鉴 Harvey 每次交付附的检查清单）。纯函数。 */
import type { RunAccount } from "../api.ts";
import { parseFlagsText } from "./labels.ts";
import type { ScenarioCard } from "./scenarios.ts";

/** 没填的选项：这次由助手按材料判断。收进“更多选项”的、只拼进说明的不算。 */
export function blankFields(card: Pick<ScenarioCard, "fields" | "args"> | null, args: Readonly<Record<string, unknown>> | null): string[] {
  if (!card) return [];
  return card.fields.filter((f) => !f.more && !f.goalOnly && !(f.key in (card.args ?? {})) && !String(args?.[f.key] ?? "").trim()).map((f) => f.label);
}
/** 读取时有限制的材料：没读到批注、页码、识别不清等，逐份一句。 */
export function readLimits(a: RunAccount): { names: string[]; note: string }[] {
  const seen = /批注|修订|识别|没有读出|公式|前一部分|不可信/;
  const by = new Map<string, string[]>();
  for (const f of [...a.read, ...(a.before?.read ?? [])]) {
    const note = parseFlagsText(f.flags).replace(/^已读取：?/, "").split("；").filter((x) => seen.test(x)).join("；");
    if (note) by.set(note, [...(by.get(note) ?? []), f.name]);
  }
  return [...by].map(([note, names]) => ({ note, names }));
}
/** 没读的写出名字：三份以内全写，多了写前两份加总数。 */
const unreadNames = (a: Pick<RunAccount, "unread">): string => {
  const names = a.unread.map((x) => `《${x.replace(/\.[a-z0-9]{2,5}$/i, "")}》`);
  return names.length <= 3 ? names.join("") : `${names.slice(0, 2).join("")}等 ${names.length} 份`;
};
/** 追问那几轮：先说这一轮做了什么，前几轮的另起一句（V57 第四轮界面评审必改 3）。 */
function followHead(a: RunAccount, before: NonNullable<RunAccount["before"]>): string {
  const past = [before.read.length > 0 ? `另外读过 ${before.read.length} 份材料` : "", before.articles > 0 ? `对照过 ${before.articles} 条法条原文` : "", (before.external ?? 0) > 0 ? `查过 ${before.external} 次外部数据库` : ""].filter(Boolean).join("、");
  return [
    `这一轮${[a.tracked ? (a.read.length > 0 ? `读了 ${a.read.length} 份材料` : "没再读材料") : "", a.law.articles > 0 ? `对照 ${a.law.articles} 条法条原文` : "没查法条", a.calc.length > 0 ? `算了${a.calc.join("、")}` : ""].filter(Boolean).join("，")}`,
    a.external.length > 0 ? externalText(a) : "",
    past ? `此前${past}` : "",
    a.tracked && a.unread.length > 0 ? `一直没读：${unreadNames(a)}` : "",
  ]
    .filter(Boolean)
    .join(" · ");
}
const externalText = (a: RunAccount): string => (a.external.length > 0 ? `查了${[...new Set(a.external.filter((e) => e.ok).map((e) => e.label))].join("、") || "外部数据库，没查成"}` : "没查外部数据库");
export function accountHead(a: RunAccount): string {
  if (a.before) return followHead(a, a.before);
  const total = a.read.length + a.unread.length;
  const left = a.left_out ?? [];
  return [
    a.tracked ? (a.unread.length > 0 ? `读了 ${a.read.length}/${total} 份材料（没读：${unreadNames(a)}）` : left.length > 0 ? `读了你勾的 ${total} 份材料（事项里另有 ${left.length} 份没带：${unreadNames({ unread: left })}）` : `读了全部 ${total} 份材料`) : "",
    a.law.articles > 0 ? `对照 ${a.law.articles} 条法条原文` : "",
    a.calc.length > 0 ? `算了${a.calc.join("、")}` : "",
    externalText(a),
  ]
    .filter(Boolean)
    .join(" · ");
}
/** 要律师留意的条数：没读的、读取有限制的、库里没有的法条、没查成的、由助手判断的。 */
export const accountFlags = (a: RunAccount, blanks: readonly string[]): number => a.unread.length + readLimits(a).length + (a.law.missing > 0 || (a.law.missing_names?.length ?? 0) > 0 ? 1 : 0) + a.external.filter((e) => !e.ok || e.note).length + decidedForYou(a, blanks).length;
/**
 * 替你定了什么（V56 P2-12）：只列有记录依据的两类——发起时没填、由助手按材料判断的选项；事项里没填、按缺省口径办的。
 * 助手在正文里自行做的取舍（选哪个依据、略过哪项主张）账本里没有逐条记录，认不准就不列；没定的争点按规则写成占位、不由助手定。
 */
export function decidedForYou(a: Pick<RunAccount, "defaults">, blanks: readonly string[]): string[] {
  return [...(blanks.length > 0 ? [`${blanks.join("、")}：你没填，由助手按材料判断`] : []), ...(a.defaults ?? [])];
}

/** 取不到条文的是哪几条（P2-11：原来只写“5 次没取到条文”）：按这次成果里法规库核不了的引用列；旧内核只给次数。 */
export function lawMissingText(a: Pick<RunAccount, "law">): string | null {
  const miss = a.law.missing_names ?? [];
  if (miss.length > 0) return `${miss.slice(0, 8).join("、")}${miss.length > 8 ? ` 等 ${miss.length} 条` : ""}：法规库里没有原文，请对照官方文本核对`;
  return a.law.missing > 0 ? `有 ${a.law.missing} 次没取到条文，用到时请查官方文本` : null;
}
