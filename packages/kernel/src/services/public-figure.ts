/**
 * 国家机关公布、谁都查得到的数（V57）：贷款市场报价利率、存贷款基准利率。法院自己会查，不用当事人举证，也不是案卷材料里该有的事实。
 *
 * 保洁服务合同纠纷答辩状：违约金调减写明“按一年期贷款市场报价利率 3% 测算”，算得对，复核却报“材料里找不到、证据目录里没有公告”，
 * 改了两轮，最后正文只剩一个得数、没有利率，法官看不出怎么算的；整单还因此标成“部分完成”。纯函数。
 */
const RATE = /贷款市场报价利率|(?<![A-Za-z])LPR(?![A-Za-z])|全国银行间同业拆借中心|(?:存款|贷款)基准利率/;

export const publicRate = (text: string): boolean => RATE.test(text);

/** 去掉讲公布利率的那几小句，剩下的才是案件里的事。 */
export const withoutPublicRate = (text: string): string => (publicRate(text) ? text.split(/(?<=[，。；])/).filter((x) => !publicRate(x)).join("") : text);

/** 写进核对提示词的一句。 */
export const PUBLIC_RATE_RULE = "贷款市场报价利率（LPR）、存贷款基准利率由国家机关公布，谁都查得到，法院自己会核：材料里没有、证据目录里没有，都不是问题，不列。";
