/** 独立复核这一段的事件序号与时限。 */
/** 独立复核的事件序号段（V13 第 38 批）：与工作流固定序号、成果段 69+、宿主事件镜像 10000+ 都不冲突；交回修改那一轮的宿主事件镜像到 30000+。 */
export const REVIEW_SEQ = { started: 9_100, completed: 9_101, note: 9_102, fixStarted: 9_103, fixOutcome: 9_104, skipped: 9_105, sourceUnread: 9_106, retried: 9_107, followUp: 9_108, followUpNote: 9_109, replyNote: 9_110, choices: 9_115, tidyNote: 9_116, tidyReply: 9_117, fixArtifacts: 9_200, fixMirror: 30_000 } as const;
/** 补改那一次（V55）的序号段：同一次运行里修改与回看各可能做两次，序号不能撞。 */
export const PATCHUP_SEQ: { readonly [K in keyof typeof REVIEW_SEQ]: number } = { ...REVIEW_SEQ, fixStarted: 9_111, fixOutcome: 9_112, followUp: 9_113, followUpNote: 9_114, fixArtifacts: 9_250, fixMirror: 40_000 };
/** 复核一次给多久。上游一次流式请求约 10 分钟就断：自己先停、换低强度重来，不白等到被断开（做成的复核最长 8 分钟）。 */
export const REVIEW_LIMIT_MS = 9 * 60_000;
/** 只核律师写明不写的几条：材料短、推理浅，够用。 */
export const BAN_CHECK_LIMIT_MS = 5 * 60_000;
/** 拿“另算一遍”的单子对成品：要回材料重算，用高强度；真实回放 242～354 秒，与整份复核同时进行。到时没做完的换低强度再来一次（91～144 秒）。 */
export const LOOK_CHECK_LIMIT_MS = 7 * 60_000;
