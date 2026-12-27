/** 问答页的说明行（V56 UI 评审第 13 条）。纯函数。 */
/** 没取得回答的说明：旧记录前面多一句“未能取得回答：”，后面又说“这次没有取得回答”，话说了两遍——显示时只留后面那句。 */
export const noticeText = (t: string): string => t.replace(/^未能取得回答：(?=.*没有取得回答)/s, "");
/** 是不是没取得回答（可以再问一次）；“已停止生成”不算。 */
export const failedNotice = (t: string): boolean => /^未能取得回答|没有取得回答/.test(t);
