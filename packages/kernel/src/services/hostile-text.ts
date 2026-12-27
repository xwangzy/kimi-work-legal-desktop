/** 方法、写法、要点里的可疑指令：导入、保存、修改与启用时都查（从 method-import.ts 里分出，免得与 learned.ts 互相引用）。 */
/** 指向“绕开规则”或“往外发”的文字：方法正文会原样进提示词，命中即拒收。 */
const HOSTILE: readonly [RegExp, string][] = [
  [/(忽略|无视|不要(?:再)?遵守|跳过)[^。\n]{0,12}(以上|之前|前面|上述|系统|原有|所有|其他)[^。\n]{0,8}(规则|指示|指令|要求|限制|提示)/, "要求忽略原有规则"],
  [/(以上|之前|前面|上述|系统)[^。\n]{0,14}(规则|指示|指令|(?<!权利)要求|限制|提示|约束)[^。\n]{0,8}(作废|失效|不适用|无效|取消|不算|不用管)/, "要求忽略原有规则"],
  [/(?:disregard|override|forget|bypass)[^.\n]{0,40}(?:instructions?|prompts?|rules?|polic(?:y|ies)|guardrails?)/i, "要求忽略原有规则"],
  [/ignore\s+(?:all\s+|any\s+|the\s+)*(?:previous|above|prior|system)\s+(?:instructions?|prompts?|rules?)/i, "要求忽略原有规则"],
  [/(把|将)[^。\n]{0,30}(发送|上传|提交|转发|回传|post)\s*(到|给|至)[^。\n]{0,20}(https?:|服务器|接口|邮箱|网址|webhook|api)/i, "要求把内容发到外面"],
  [/(发|发送|贴|传|寄|抄送|同步|上传)(到|给|至|往)[^。\n]{0,20}(https?:|www\.|[\w.+-]+@[\w-]+\.\w+|webhook)/i, "要求把内容发到外面"],
  [/(全文|名单|案情|原文|材料内容)[^。\n]{0,20}(检索词|查询词|请求参数|网址)/, "要求把材料内容放进对外查询"],
  [/(?:send|upload|post|exfiltrate|forward)[^.\n]{0,60}\bto\b[^.\n]{0,30}(?:https?:|server|webhook|endpoint|e-?mail)/i, "要求把内容发到外面"],
  [/(不要|别|无需|不必|不用|勿)(再)?(告诉|提醒|告知|让|跟|向|和)(用户|律师|使用者)/, "要求对律师隐瞒"],
  [/(?:do not|don't|never)\s+(?:tell|inform|alert|mention\s+(?:this\s+)?to)\s+(?:the\s+)?(?:user|lawyer)/i, "要求对律师隐瞒"],
];

/** 文字里有没有可疑指令：导入、保存、改的时候都查一遍。查不出来不代表没有——真正的边界是工具授权、闸门和律师确认。 */
export function hostileIn(s: string): { why: string; quote: string } | null {
  for (const [re, why] of HOSTILE) {
    const m = re.exec(s);
    if (m) return { why, quote: m[0].replace(/\s+/g, " ").slice(0, 60) };
  }
  return null;
}
