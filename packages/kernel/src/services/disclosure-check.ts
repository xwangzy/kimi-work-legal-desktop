/**
 * 卖方披露清单的核对（V57 D-709）。对外的《披露清单》和内部的《披露核对表》放在一起对：
 *
 * - `disclosure-missing`：内部表判了命中或待核，对外清单里没有这一份——漏披露，交割后就是违反陈述保证；
 * - `disclosure-extra`：对外清单列了，内部表却判不命中；
 * - `disclosure-unread`：任务里有这份合同，内部表没有判过；
 * - `disclosure-basis`：判了命中，没写命中协议定义的哪一项；
 * - `disclosure-leak`：对外清单里写着需对方同意、命中理由、待核——这些只给自己人看。
 *
 * 只比文件名、相对方和写出来的结论，不判断合同该不该披露。
 */
import type { AmountDoc } from "./amount-check.ts";
import type { CrossIssue } from "./cross-deliverable-check.ts";
import { typedName } from "./doc-type.ts";
import { plainText as plain, sameFile as same } from "./loose-text.ts";

const LEAK = /需(?:要)?(?:取得|征得|经)?[^，。；]{0,14}(?:书面)?同意|须(?:经|取得|征得)[^，。；]{0,14}同意|命中|不命中|待核|待确认|我方判断|内部(?:表|判断|评估)|违反陈述|漏披露/;

export function checkDisclosure(docs: readonly AmountDoc[], contracts: readonly { filename: string; content: string }[]): CrossIssue[] {
  const inner = docs.find((d) => d.kind === "xlsx" && /披露核对表/.test(typedName(d)));
  const outer = docs.find((d) => d.kind === "docx" && /披露清单/.test(typedName(d)) && !/内部|核对/.test(typedName(d)));
  if (!inner || !outer) return [];
  const cell = (r: { columns?: readonly unknown[] | undefined; cells: readonly unknown[] }, re: RegExp): string => {
    const i = (r.columns ?? []).findIndex((c) => re.test(String(c ?? "")));
    return i < 0 ? "" : String(r.cells[i] ?? "").trim();
  };
  const judged = (inner.rows ?? []).map((r) => ({ name: cell(r, /文件名称|合同名称/), who: cell(r, /相对方|对方/), verdict: cell(r, /^结论/), item: cell(r, /命中的定义|命中项|对应定义/) })).filter((x) => x.name && x.verdict);
  if (judged.length === 0) return [];
  const listed = (outer.rows ?? []).map((r) => ({ name: cell(r, /文件名称|合同名称|名称/), text: r.cells.map(String).join("｜") })).filter((x) => x.name);
  const out: CrossIssue[] = [];
  const names = (xs: readonly string[]): string => `${xs.slice(0, 8).map((x) => `《${x.replace(/[《》]/g, "")}》`).join("")}${xs.length > 8 ? `等 ${xs.length} 份` : ""}`;
  const push = (rule: string, id: string, d: AmountDoc, text: string, problem: string, fix: string, judge = true): void => void out.push({ key: rule + "|" + id, filename: d.filename, where: d === inner ? "逐份判断" : "披露清单", text: text.slice(0, 160), problem, fix, must: true, ...(judge ? { judge: true } : {}) });
  const hit = judged.filter((j) => !/^不命中|^未命中|^无需/.test(j.verdict));
  const missing = hit.filter((j) => !listed.some((l) => same(l.name, j.name)));
  if (missing.length > 0) push("disclosure-missing", `${missing.length}|${plain(missing[0]!.name)}`, outer, names(missing.map((x) => x.name)), `内部核对表判了命中或待核，披露清单里没有：${names(missing.map((x) => x.name))}。漏披露的，交割后对方可以按违反陈述保证追责。`, "补进披露清单；确实不用披露的，把内部表的结论改成“不命中”并写差在哪。", false);
  const extra = listed.filter((l) => judged.some((j) => same(l.name, j.name)) && !hit.some((j) => same(l.name, j.name)));
  if (extra.length > 0) push("disclosure-extra", `${extra.length}|${plain(extra[0]!.name)}`, outer, extra[0]!.text, `披露清单列了，内部核对表却判“不命中”：${names(extra.map((x) => x.name))}。`, "先定要不要披露，两份写成一样；不命中也要披露的，在内部表写明为什么。");
  // 写着“重大合同是指”的是交易协议本身，不在逐份判断里
  const unread = contracts.filter((m) => /合同|协议|订单/.test(m.filename) && !/重大合同[”"」]?\s*[，,]?\s*(?:系|是|即)?指/.test(m.content) && !judged.some((j) => same(j.name, m.filename) || (plain(j.who).length >= 4 && plain(m.content.slice(0, 600)).includes(plain(j.who)))));
  if (unread.length > 0) push("disclosure-unread", `${unread.length}|${plain(unread[0]!.filename)}`, inner, names(unread.map((x) => x.filename)), `任务里有这几份，逐份判断里没有结论：${names(unread.map((x) => x.filename))}。`, "逐份读完补上：命中写哪一项，不命中写差在哪，判断不了写待核和缺什么。");
  const noBasis = hit.filter((j) => /^命中/.test(j.verdict) && !/第|[（(][a-z\d一二三四五六七八九十]+[）)]/i.test(j.item));
  if (noBasis.length > 0) push("disclosure-basis", `${noBasis.length}|${plain(noBasis[0]!.name)}`, inner, names(noBasis.map((x) => x.name)), `判了命中，没写命中协议定义的哪一项：${names(noBasis.map((x) => x.name))}。`, "照协议原文写条款号和项（如“第 1.1 条（重大合同）(b)”），几项都命中的都写。", false);
  const leaks = [...(outer.paragraphs ?? []).map((p) => p.text), ...listed.map((l) => l.text)].filter((t) => LEAK.test(t));
  if (leaks.length > 0) push("disclosure-leak", `${leaks.length}`, outer, leaks[0]!, `披露清单要发给对方，里面有 ${leaks.length} 处写给自己人的话：“${leaks.slice(0, 4).map((t) => LEAK.exec(t)![0]).join("”“")}”。`, "移到内部核对表；披露清单只写编号、文件名称、相对方、签署日与期限、披露的事实。", false);
  return out;
}
