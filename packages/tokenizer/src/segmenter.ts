/** 运行时自带的中文分词（ICU 词典，本机、无网络）。单独一个文件：写法变体与姓名识别都用，免得互相引用。 */
let segmenter: Intl.Segmenter | null | undefined;
/** 有中文词典的分词器；运行时没有时为 null。 */
export function chineseSegmenter(): Intl.Segmenter | null {
  if (segmenter !== undefined) return segmenter;
  try {
    const s = new Intl.Segmenter("zh", { granularity: "word" });
    // 有中文词典的运行时把“法定”切成整词；没有词典的按单字切，那样每个姓氏都像人名，不能用
    segmenter = [...s.segment("法定代表人签字确认")].some((x) => x.segment.length >= 2) ? s : null;
  } catch {
    segmenter = null;
  }
  return segmenter;
}
