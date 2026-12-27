/** 输入框“/”菜单里的法律方法（首页、事项、追问同一份清单）。 */
import type { ComposerSkill } from "@zr-legal/kimi-ui";
import { buildCatalog } from "./method-catalog.ts";
import { getsPlain } from "./scenarios.ts";

export const METHOD_SKILLS: ComposerSkill[] = buildCatalog().flatMap((s) => s.groups.flatMap((g) => g.cards)).map((c) => ({ id: c.id, name: c.title, description: `给 ${c.gives}，得到 ${getsPlain(c).join("、")}` }));

/** 点选的方法名会留在正文里；带进开始面板时去掉，只留律师自己写的话。 */
export function withoutSkill(text: string, title: string): string {
  return text.replace(title, "").replace(/^[\s，,、:：]+|\s+$/g, "").replace(/ {2,}/g, " ");
}
