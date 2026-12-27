/**
 * 话里有像人名、又没换成代号的词，内核先不发（V56，D-562；reason: unsure_names）：问律师一句，按他的回答登记，再发一次。
 * 发起任务前、Chat 里已经会问；这里补上回答助手的提问、按意见修改。
 */
import { pick } from "./ask.ts";

export interface UnsureDetail {
  reason?: string;
  matter_id?: string;
  names?: string[];
}
type Review = (matterId: string, items: { value: string; decision: "name" | "not_name" }[]) => Promise<unknown>;

export async function withNamesChecked<T>(send: () => Promise<T>, review: Review): Promise<T> {
  try {
    return await send();
  } catch (e) {
    const d = (e as { detail?: UnsureDetail }).detail;
    if (d?.reason !== "unsure_names" || !d.matter_id || !d.names?.length) throw e;
    const said = await pick({
      title: "这几个词像是人名",
      body: `${d.names.map((v) => `“${v}”`).join("、")}还没有换成代号，这句话没有发出。`,
      yes: "换成代号再发",
      no: "不是人名，照原文发",
    });
    if (said === null) throw new Error("没有发出：你写的话还在");
    await review(d.matter_id, d.names.map((value) => ({ value, decision: said ? "name" : "not_name" })));
    return send();
  }
}
