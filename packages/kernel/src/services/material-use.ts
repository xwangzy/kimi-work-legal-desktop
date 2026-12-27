/**
 * 材料用途（律师标注，v9.2 Y4 §5 D-4）：写进材料快照清单里的文件名后缀，供 AI 区分我方、对方与参考材料。
 * 给律师看的意见里去掉（V56 第十四轮技术评审建议 8：“《客户说明.txt · 内部材料，不提交、不作为证据》”）。
 */
export const USE_TEXT: Readonly<Record<string, string>> = Object.freeze({ ours: "我方材料", theirs: "对方材料", reference: "参考材料", internal: "内部材料，不提交、不作为证据" });
const SUFFIX = new RegExp(` · (?:${Object.values(USE_TEXT).join("|")})`, "g");
export const withoutUse = (t: string): string => t.replace(SUFFIX, "");
