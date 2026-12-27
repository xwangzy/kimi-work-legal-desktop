/** 通用办公的五类（Chat 侧栏、首页“办公材料”、办公页同用）。 */
import type { OfficeMode } from "../api.ts";

export const OFFICE_MODE_ORDER: OfficeMode[] = ["doc", "ppt", "sheet", "research", "design"];
export const OFFICE_GETS: Record<OfficeMode, { label: string; gets: string; icon: "file" | "slides" | "table" | "telescope" | "palette" }> = {
  doc: { label: "文档", gets: "可编辑的 Word，标题与页码齐全", icon: "file" },
  ppt: { label: "PPT", gets: "可编辑的演示稿，附逐页预览", icon: "slides" },
  sheet: { label: "表格", gets: "带公式与图表的 Excel", icon: "table" },
  research: { label: "深度研究", gets: "联网检索公开资料，出带来源的报告", icon: "telescope" },
  design: { label: "设计", gets: "海报、头图等图片", icon: "palette" },
};
export function isOfficeMode(x: unknown): x is OfficeMode {
  return typeof x === "string" && (OFFICE_MODE_ORDER as string[]).includes(x);
}
