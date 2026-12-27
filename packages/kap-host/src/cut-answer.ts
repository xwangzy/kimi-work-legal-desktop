/**
 * 答复在半句话处停下（V56，D-579；真实任务 h5 代理词）：模型写到“……付款（鉴定 11 月 12 日出”就停了笔，上报的却是正常结束。
 * 任务照常显示完成，律师看到半截的总结，后面几条要他拿主意的事一个字都没有。
 * 这里只认看得准的断法：最后一行有没合上的括号、引号、书名号，或者停在逗号、顿号、冒号上。拿不准的（没写句号、以数字结尾）不算。
 */
const PAIRS: readonly (readonly [string, string])[] = [["（", "）"], ["《", "》"], ["“", "”"], ["【", "】"], ["〔", "〕"]];
const count = (s: string, c: string): number => s.split(c).length - 1;

export function cutShort(text: string): boolean {
  const t = text.trimEnd();
  if (t.length < 200) return false;
  const last = t.slice(t.lastIndexOf("\n") + 1).trim();
  if (last === "" || last.startsWith("```")) return false;
  if (PAIRS.some(([a, b]) => count(last, a) > count(last, b))) return true;
  return /[，、：]$/.test(last) && !last.startsWith("|");
}

export const continuePrompt = (text: string): string =>
  `你上一条答复没有写完，停在“${text.trimEnd().slice(-40)}”这里。请只写后面缺的部分：第一个字就接在断掉的地方，不重复前面写过的，不解释为什么断了，不再调用工具。`;

/** 把补写的接上去：补写时又从断句的开头写起的，去掉重叠；整篇重写了的，用重写的那篇。 */
export function joinCut(head: string, tail: string): string {
  const a = head.trimEnd();
  const b = tail.trim();
  if (b === "") return a;
  if (b.length >= a.length * 0.8 && b.slice(0, 20) === a.trimStart().slice(0, 20)) return b;
  for (let k = Math.min(200, a.length, b.length); k >= 2; k--) if (a.endsWith(b.slice(0, k))) return a + b.slice(k);
  // 没有逐字重叠，但从断句的开头重写了这一句：用重写的这一句换掉断句
  const line = a.slice(a.lastIndexOf("\n") + 1);
  if (line.length >= 8 && b.startsWith(line.slice(0, 8))) return a.slice(0, a.length - line.length) + b;
  return a + b;
}
