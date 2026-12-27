/**
 * 成果里的字和材料对照时用的几个小函数。成果里的人名、账号写成代号（〔自然人·……〕），材料是原文：
 * 代号那一段对不上不能算“找不到原文”，所以按代号和省略号切开，其余各段分别对。
 */
const GAP = /〔[^〕\n]{1,24}〕|…+|\.{3,}/;

/** 去掉空白与标点，只留字。 */
export const plainText = (t: string): string => t.replace(/[\s，。、；：:;,.!！?？“”"'‘’（）()【】〔〕《》〈〉\-—_·/]/g, "");

/** 按代号、省略号切开后的各段（去标点）。 */
export const piecesOf = (t: string, min = 4): string[] => t.split(GAP).map(plainText).filter((x) => x.length >= min);

/** 各段都能在材料里逐字找到；没有够长的一段时不判（返回 true）。corpus 须先过 plainText。 */
export const foundIn = (corpus: string, quote: string): boolean => piecesOf(quote).every((x) => corpus.includes(x));

/** 两个写法说的是不是同一份文件：一个全名、一个简称也算；开头的序号、扩展名不算。 */
export function sameFile(a: string, b: string): boolean {
  const bare = (t: string): string => t.replace(/\.[a-z0-9]{2,5}$/i, "").replace(/^\s*\d{1,3}(?=\D)/, "");
  const [x, y] = [plainText(bare(a)), plainText(bare(b))];
  if (!x || !y) return false;
  if (x === y || (Math.min(x.length, y.length) >= 4 && (x.includes(y) || y.includes(x)))) return true;
  // 有一边写着代号：其余各段都在另一边
  const [long, gapped] = GAP.test(a) ? [y, a] : GAP.test(b) ? [x, b] : ["", ""];
  const ps = piecesOf(bare(gapped), 2);
  return long !== "" && ps.join("").length >= 4 && ps.every((p) => long.includes(p));
}
