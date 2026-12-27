/**
 * 会拼进提示词的、律师写的文字（V56，D-524 / D-541）：发起、重新运行、真正发给 AI 之前都从这里取，逐条核对里面有没有另一位客户的名字。
 *
 * 原先哪一处写的字要核对是一处一处列的，新加一类（审查要点、已采用的依据、材料关系里的想法、自己的方法、写作偏好）就漏一类。现在分两半：
 *   · 发起时记下的（runs.input_snapshot）：快照里的每一段文字都算，不列名目——以后快照里多带一样东西，自动在内；
 *   · 事项里现在生效的（本案指示、争点、依据、审查要点、材料关系的想法）：matterWords。
 * 材料原文与摘引不在此列：材料里写到谁是材料的事，按代号表处理。
 */
import { activeLinks } from "./passage-links.ts";
import { activeAuthorities, activeInstructions, listIssues } from "./matter-record.ts";
import type { FlowDeps } from "./review-flow.ts";
import { activeRules } from "./review-rules.ts";

/** 一段律师写的话；where 是律师看得懂的位置，被拦时告诉他去哪里改。 */
export interface Said {
  where: string;
  text: string;
}

const WHERE: Record<string, string> = {
  goal: "任务说明",
  skill_args: "开始前填写的内容",
  review_rules: "审查要点",
  writing_prefs: "写作偏好",
  viewing: "正在看的那一项",
  said: "刚才的问答",
  knowledge: "带进来的知识条目",
};
const WHERE_LEARNED: Record<string, string> = { instructions: "本案指示", method: "自己的方法", items: "写法与办案要点", links: "材料关系里写的想法" };
/** 材料的摘引，不是律师写的话。 */
const QUOTED = new Set(["from", "to", "quote", "filename"]);

/** 一个值里的全部文字（对象、数组逐层取）。 */
export function textsIn(v: unknown, skip: ReadonlySet<string> = new Set()): string[] {
  if (typeof v === "string") return v.trim() ? [v] : [];
  if (Array.isArray(v)) return v.flatMap((x) => textsIn(x, skip));
  if (v && typeof v === "object") return Object.entries(v).flatMap(([k, x]) => (skip.has(k) ? [] : textsIn(x, skip)));
  return [];
}

/** 发起时记下的快照里的全部文字。 */
export function snapshotWords(snapshot: unknown): Said[] {
  if (!snapshot || typeof snapshot !== "object") return [];
  const at = (where: string, v: unknown): Said[] => textsIn(v, QUOTED).map((text) => ({ where, text }));
  return Object.entries(snapshot).flatMap(([k, v]) =>
    k === "learned" && v && typeof v === "object" ? Object.entries(v).flatMap(([part, x]) => at(WHERE_LEARNED[part] ?? "写法与办案要点", x)) : at(WHERE[k] ?? "任务说明", v),
  );
}

/** 事项里现在生效、每次发给 AI 都现取的。 */
export function matterWords(d: FlowDeps, matterId: string): Said[] {
  const rules = activeRules(d.db, matterId);
  return [
    ...activeInstructions(d, matterId).map((x) => ({ where: "本案指示", text: x.text })),
    ...listIssues(d, matterId).flatMap((i) => [i.ai ? "" : i.text, i.decision_reason ?? "", i.scope ?? ""].map((text) => ({ where: "争点的理由", text }))),
    ...activeAuthorities(d, matterId).flatMap((x) => [x.name, x.quote ?? ""].map((text) => ({ where: "已采用的依据", text }))),
    ...activeLinks(d, matterId).map((x) => ({ where: WHERE_LEARNED["links"]!, text: x.note ?? "" })),
    ...(rules ? textsIn([rules.title, rules.rules]).map((text) => ({ where: "审查要点", text })) : []),
  ].filter((x) => x.text.trim() !== "");
}
