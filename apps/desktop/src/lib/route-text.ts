/** 统一匹配与查法条的说法（V56）。纯函数。 */
import type { LawArticle, RouteSource } from "../api-home.ts";

const name = (s: RouteSource): string => (s.providers.length > 0 ? s.providers.join("、") : s.label);

/** 会用到的库一句话；现在用不上的只说与这次有关、律师能处理的。纯函数。 */
export function sourceLine(sources: readonly RouteSource[]): string {
  const ready = sources.filter((s) => s.state === "ready").map(name);
  const ask = [...new Set(sources.filter((s) => s.state === "confirm").flatMap((s) => (s.providers.length > 0 ? s.providers : [s.label])))];
  const fix = sources.filter((s) => s.state === "needs_name" || s.state === "blocked").map((s) => s.reason);
  return [ready.length > 0 ? `会查${ready.join("、")}` : "", ask.length > 0 ? `${ready.length > 0 ? "" : "会"}用到${ask.join("、")}时，每次先请你确认` : "", ...new Set(fix)].filter(Boolean).join("；");
}

/** 没查到的原因，说给律师听。纯函数。 */
export function articleMiss(a: LawArticle): string {
  if (a.repealed) return `这部法已经废止（${a.repealed.on.replace(/^(\d+)-0?(\d+)-0?(\d+)$/, "$1年$2月$3日")}，${a.repealed.by}）${a.repealed.successor ? `，现在看${a.repealed.successor}，条号要重新核对` : ""}`;
  if (a.reason === "law_not_in_lawdb") return a.near?.length ? `本机法规库没有叫这个名字的，相近的有${a.near.map((n) => `《${n}》`).join("、")}` : "本机法规库没有收录这部法";
  if (a.deleted) return "这一条已经被修正案删去";
  if (a.reason === "article_not_exist") return "这部法没有这一条，请核对条号";
  if (a.reason === "no_applicable_version") return "本机法规库里没有现在适用的版本";
  return "本机法规库只登记了这部法的目录，没有收这一条正文";
}
