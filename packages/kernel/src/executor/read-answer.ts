/** 半截的最后一行不要。 */
const wholeLines = (t: string): string => t.slice(0, t.lastIndexOf("\n") + 1).trim();

/**
 * 读完一次流式答复的正文。到点断开的，已经写出来的整行留用（V57 第八组，D-925：原来整段作废）；
 * 律师取消的返回空串；上游自己断了、出错的照抛。
 */
export async function readAnswer(chunks: AsyncIterable<string>, stopped: () => "late" | "cancelled" | null): Promise<string> {
  let text = "";
  try {
    for await (const chunk of chunks) {
      if (stopped() || chunk === "[DONE]") break;
      try {
        const c = JSON.parse(chunk)?.choices?.[0]?.delta?.content;
        if (typeof c === "string") text += c;
      } catch {
        // 半截的数据块：跳过
      }
    }
  } catch (e) {
    if (!stopped()) throw e;
  }
  return stopped() === "late" ? wholeLines(text) : stopped() ? "" : text;
}
