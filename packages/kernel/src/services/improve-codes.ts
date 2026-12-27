/**
 * 把本机已经发生的事归到共性问题的代码上（V57）。全部是写死的规则，不问模型：同一句意见任何时候归到同一类，才谈得上“发布前后比一比”。
 *
 * - 程序自己查出来的（带 machine_key / hint_key）：按键的前缀对，准。
 * - 复核人写的一句话：按关键词，从最具体的往下试，第一条对上的算；都对不上记 other。会有归错的——归错在发布前后是同样地错，
 *   不影响“变多还是变少”，但看单独一类有多少时要留意（准头与校准方法见 research/2026-12-24-…/06）。
 * 关键词只在本机读意见原文，出本机的只有归好的代码。
 */
import type { ImproveReason } from "@zr-legal/firm-trust";

/** 确定性核对的键前缀 → 原因。产品里用到的每一个前缀都要列（test/v57-improve-dict.test.ts 逐个查）。 */
const KEYS: Partial<Record<ImproveReason, string>> = {
  amount: "look-money premise-base eq orphan stale-amount principal arrears-not-in-base partial-month",
  date: "look-date deadline deadline-weekday deadline-basis date-after served chat-date review-start wage-period xexam-late answer-days after-notice-days odd-time end-date-clash schedule-rest schedule-last tight-date",
  law: "statute-misquote statute-pending rule-repealed labor-article outline-basis burden-article clause-missing old-standard-hours newrule-rule-text regulator-hearing-basis unverified-many",
  evidence: "evcat evdup evref catalog-range catalog-loose catalog-excerpt catalog-not-in-hand claimed-evidence half-quote head-dropped own-excerpt quote-altered history-quote newrule-basis exhibit-absent exhibit-overdrop exhibit-amount exhibit-annex exhibit-beyond exhibit-fetch exhibit-purpose xexam-excerpt",
  evidence_unused: "evidence-unused evidence-uncited exclusion-unused xexam-selflimit",
  unsupported: "insider-unproven added-fact unseen-claim no-proof insider-todo sweeping xexam-notext notice-reason-added",
  fact_missed: "fact-lost notice-untold",
  party: "letter-you mixed-names party-name they-admit we-admit-flip",
  inconsistent: "said-not-done pages-said few-said self role twin-terms twin-versions review-tier review-redline review-floor effect-reversed addback-split unpaid-vs-paying said-not-in-body own-unaware xexam-both rule-version-split rate-both-ways notice-basis-shift history-count history-latest",
  regress: "introduced added-bad",
  stance: "whose-claim counter disclaim ask-our-record employer-burden-quoted repealed-for-them own-burden catalog-union-reply catalog-self-proof union-cure-hint xexam-early xexam-exception xexam-forthem xexam-slow xexam-ownpaper",
  admission: "concession own-admitted own-admit-undecided own-below own-fail labor-leave labor-own-defect letter-concede letter-vague-admit xexam-below xexam-ownfail",
  internal: "catalog-internal internal-cited insider-said insider-fact insider-bottom insider-clash insider-enclosed inside-talk to-lawyer brief-out self-rule xexam-drafting xexam-desk xexam-leak source-name stance-echo told-as-text unverified-outward catalog-purpose-open sheet-note",
  order: "append-lost ask-missing choice-unmet not-drafted no-annex skipped-silent answers-lost decision-bare reply-versus reply-letter page-limit order-missing order-clash ban-said ban-headcount ban-pay-gap ban-total basis-against-lawyer list-missing pay-unasked asked-table",
  blank: "agent-known",
  request: "answer-no-ask claim-range freeze-over regulator-request",
  procedure: "jurisdiction-side case-no closed-hearing final-award due-before-hearing regulator-hearing letter-when",
  issue_missed: "look-fallback dispute-reason redline-kept fallback-same claim-total-off letter-weak reader-jargon claim-fallback self-limit agreed-effect labor-weak labor-leave-rule labor-notice-basis labor-repeal labor-rule-version labor-union brief-premise brief-ask brief-use noncompete-cost own-offset deduct-cap union-cost judgment-reason court-claim-gone letter-reserve letter-right exhibit-edge history-conflict history-doc history-missing newrule-article newrule-fix newrule-contrary newrule-restday xexam-ownbelow xexam-burden xexam-chat xexam-receipt xexam-stance xexam-blanket xexam-unsure review-trade",
  thin: "worst-total look-both look-answer risk-untold late-notice brief-risk brief-answer",
  long: "twice-told xexam-reserve long-conclusion client-long",
  structure: "table-seq table-column catalog-row-outside closing-glued heading-flip",
  wording: "wording review-clause-talk dup-word half-sentence",
};
export const KEY_REASON: Readonly<Record<string, ImproveReason>> = Object.fromEntries(Object.entries(KEYS).flatMap(([r, l]) => l!.split(" ").map((k) => [k, r as ImproveReason])));
/** 顺序就是优先级：越靠前越具体。 */
const TEXT_RULES: readonly [ImproveReason, RegExp][] = [
  // 复核的几个专项写出来的固定开头（它们不一定带键）
  ["regress", /^修改时新写的|改稿(?:时|后)新(?:写|增|加)/],
  ["amount", /^正文已经改成 ?[\d.,]+ ?元/],
  ["inconsistent", /^这句话与同一套文书里别处/],
  ["issue_missed", /^起草前(?:已经)?想到|^列进证据目录的材料同时替对方证明/],
  ["internal", /^这句话是写给律师或内部看的/],
  ["party", /^同一方在这份文书里有两种叫法/],
  ["unsupported", /^这句概括/],
  ["evidence_unused", /^目录列了、文书正文从没引过/],

  ["order", /^律师写明|^少写了你要的|与律师的决定冲突|(?:未|没有|没).{0,6}(?:按|照|写入|写进|落实|执行|遵照)?.{0,4}律师.{0,4}(?:确认|确定|指定|定|要求|交代|指示)|(?:律师|委托人?|任务|原话|用户)(?:已|明确|特别)?(?:要求|指示|交代|写明|指定|嘱咐|确认).{0,40}(?:没有|未|遗漏|不符|违反|相反)|违反.{0,8}(?:指示|要求)/],
  ["internal", /(?:写进|写入|写到|放进|出现在|带进|混入).{0,12}(?:给|供)?(?:对方|乙方|甲方|法院|相对方).{0,6}(?:看|的文件|的合同|的条款)|要给对方看|内部(?:稿|策略|意见|工作|信息|内容|判断|说明)?.{0,8}(?:写进|写入|泄露|暴露|带进|混进|不应.{0,6}(?:出现|对外))|(?:暴露|透露|泄露).{0,14}(?:内部|底线|策略|风险)|工作底稿.{0,6}(?:写|混)/],
  ["blank", /占位|留空|空白(?:处|项|栏)|待填|待补|【\s*】|\[\s*\]|未填|XX|××|没有填|悬空|残留.{0,8}(?:备选|括号|符号|指令)/],
  ["admission", /自认|构成承认|视为承认|等于承认|替我方认可|无条件(?:写入)?认可|主动(?:写出|写入|承认|暗示|重复|展开|复述|让步)|专门写入.{0,20}(?:对方|原告|被告|申请人)/],
  ["stance", /站错立场|替对方|站在对方|把(?:对方|原告|被告|申请人|被申请人)的(?:主张|说法|观点).{0,10}(?:写成|当成|作为)/],
  ["evidence", /(?:证据|附件)\s*[\d一二三四五六七八九十]+\s*的?(?:页码|编号|名称|证明目的)/],
  ["inconsistent", /矛盾|相冲突|抵触|打架|口径不一|两套|不统一|未同步|没有同步|各写了|两处.{0,12}(?:不同|不一样)|与(?:正文|前文|后文|上文|下文|清单|意见书|目录|别处|自身|第[^，。]{1,8}[段条点节]).{0,24}(?:不一致|不符|对不上|冲突|相反)|前后.{0,10}(?:不一致|不符|对不上|不同)/],
  ["evidence", /(?:证据|目录|附件|材料编号).{0,40}(?:编号|页码|名称|序号|证明目的|三性).{0,30}(?:错|不一致|不符|有误|对不上|混|不对应|不能对应|不匹配|限定|夸大|超出)|证据\s*\d+.{0,30}(?:错|不符|有误|对不上|不能对应|不匹配|未列入)|未列入任何.{0,4}证据|(?:证据|证明目的).{0,20}(?:不能|无法).{0,8}证明/],
  ["evidence_unused", /(?:证据|材料|附件|聊天记录|微信|录音|邮件|原话).{0,20}(?:没有用|未使用|未引用|没有引用|未提及|没有提到|未纳入|没有纳入|没写进|未体现|未用上|没用上)|(?:没有|未|漏)(?:引用|用上?|提到|提及|列)(?:一条)?.{0,8}(?:证据|材料|附件)/],
  ["unsupported", /(?:材料|卷宗|案卷|证据|台账|委托|原文)(?:里|中|内)?.{0,14}(?:没有|未见|找不到|查无|并无|无记载|并不存在|未显示|未记载|没有记载|无此|看不出)|(?:没有|无|缺乏|缺少|未见)(?:任何)?(?:材料|证据|事实|来源|出处).{0,6}(?:支持|支撑|佐证|证明|依据)|超出.{0,12}(?:记载|材料|台账|证据)|只能(?:直接)?证明|不能(?:直接|完整)?证明|无中生有|凭空|虚构|臆测|编造|自行(?:添加|补充|推断)|未经(?:证实|核实)|直接断言/],
  ["law", /(?:援引|引用|适用|依据|错引|误引|误用|按|条号|款号|《[^》]{2,40}》第).{0,40}(?:《[^》]{2,40}》|第[一二三四五六七八九十百零〇\d]+条|条号|款号|司法解释|法条).{0,60}(?:错|有误|不符|失效|废止|修正|不适用|不贴切|无关|时间效力|未取得|没有规定|误|不能推出|归属|混淆|不是原文|没有引|却没有引用)|(?:没有|未|漏)引用.{0,20}(?:规定|条|法)|(?:条号|款号|法条|条文|法律依据).{0,16}(?:错|不清|有误|不足|不准|缺)|时间效力|《[^》]{2,40}》.{0,30}(?:误把|误将|已废止|已失效|未取得)/],
  ["party", /(?:当事人|主体|名称|法定代表人|负责人|统一社会信用代码|身份|住所|称谓|公司名|姓名|诉讼地位).{0,16}(?:写错|有误|错误|颠倒|写成|张冠李戴|列错|缺)|(?:写错|混淆|颠倒|混用).{0,8}(?:当事人|主体|名称|身份|甲方|乙方)|指代不清/],
  ["amount", /(?:金额|数额|合计|总额|小计|差额|本金|计算|算式|基数|违约金|利息|工资|赔偿|补偿|敞口|价款|货款).{0,40}(?:算错|有误|错误|不等|少算|多算|漏算|低估|高估|重复(?:计|算)|加不起来|未扣|未计|没有加|没有调整|不准|口径|不明|不成立|混在)|重复(?:计算|扣减)|算术|加总|勾稽|漏(?:算|计)/],
  ["date", /(?:日期|期限|起算|截止|到期|届满|期间|工期|节点|签收|送达|年份?).{0,40}(?:算错|有误|错误|颠倒|早于|晚于|超期|不准|不准确|不明|特殊起算|误写)|(?:起算点|起算日|时间线|先后顺序|届满日)|混淆.{0,10}年度/],
  ["request", /(?:诉讼请求|仲裁请求|请求事项|答辩请求|上诉请求|诉请|请求权).{0,40}(?:不对应|不匹配|脱节|没有对应|缺少|未列|漏列|遗漏|不明确|不具体|无法执行|超出|对不上|不明)|理由.{0,10}(?:与|和)(?:请求|结论).{0,10}/],
  ["procedure", /管辖|诉讼时效|仲裁时效|时效|举证期限|前置程序|仲裁前置|受理|立案|保全期限|除斥|起诉条件|程序(?:性|事项|问题)|反诉|第三人|审级|上诉期|章程|内部决议/],
  ["fact_missed", /(?:漏|遗漏|没有写|未写|没写|未提|没有提|没提|未交代|没有交代|未反映|没有反映|忽略|未披露|未解释|没有解释|只摘引).{0,30}(?:事实|情节|经过|事件|通知|付款|交付|验收|签收|催告|履行|记录|微信|回函)|(?:事实|经过|背景|案情).{0,16}(?:漏|不完整|不全|缺)/],
  ["wording", /笔误|错别字|语病|不通|歧义|含糊|模糊|口语|绝对化|过于绝对|说过头|过满|太满|过于肯定|贬|误导|容易被读成|容易误|不严谨|近似写成|无争议(?:的)?结论|措辞|用词|语气|写重了/],
  ["issue_missed", /漏|遗漏|缺少|缺失|没有回应|未回应|没有涉及|未涉及|没有处理|未处理|未覆盖|没有覆盖|没有审查|未审查|没有分析|未分析|未提示|没有提示|没有提醒|未明确|没有明确|未写明|没有写明|未说明|没有说明|没有落实|未落实|没有闭合|没有列|未列|没有约定|未约定|没有写进|没给|没有给|未接|没有锁住|欠缺|不完整|不全|只写了|只分析|只解释|只比|只规定|没有把|没有量化|未指出/],
  ["long", /太长|过长|冗长|啰嗦|重复(?!计|算|推荐|支付|扣)|多余|累赘|精简|篇幅/],
  ["thin", /论证|说理|没有展开|未展开|理由(?:不足|不够|单薄|太简)|只有结论|缺乏分析|分析(?:不足|不够|过于简单)|不充分|薄弱|笼统|空泛|不够具体|泛泛|说服力|直接推导/],
  ["structure", /格式|结构|层次|编号|标题|序号|排版|体例|小标题|分段|落款|抬头|版式|字体/],
  ["wording", /表述|不当|不宜|武断|不准确/],
];
export function reasonOfFinding(f: { where?: string; problem: string; fix?: string; machine_key?: string; hint_key?: string }): ImproveReason {
  const key = f.machine_key ?? f.hint_key;
  const known = key && KEY_REASON[key.split("|")[0]!];
  if (known) return known;
  // 先只看“问题”这一栏；看不出再把改法带上。引号里是稿子的原话，不参与判断
  const bare = (s: string): string => s.replace(/“[^”]{0,200}”|「[^」]{0,200}」/g, "“”");
  for (const text of [bare(f.problem), `${bare(f.problem)} ${bare(f.fix ?? "")}`]) for (const [r, re] of TEXT_RULES) if (re.test(text)) return r;
  return "other";
}

/** 律师成稿之后补的一条要求。只收字典允许出现在“律师补要求”里的几类。 */
const ASK_RULES: readonly [ImproveReason, RegExp][] = [
  ["long", /太长|精简|简短|压缩|缩短|控制在|不超过\s*\d+|删(?:掉|去|减)|短一?点|短一些|简洁|去掉重复|啰嗦|字以内|页以内/],
  ["law", /法条|法规|法律依据|司法解释|条文|第[一二三四五六七八九十百零〇\d]+条|引用.{0,6}法|案例|判例|类案/],
  ["evidence", /证据|页码|出处|附件|证明目的|三性/],
  ["structure", /格式|标题|编号|表格|顺序|排版|分段|小标题|落款|抬头|字体|字号|列(?:成|个)?表|分点|模板|先写|再写|放(?:在|到)?(?:最)?前|调到|挪到/],
  ["thin", /展开|详细|写细|充实|论证|说理|理由再|多写|深入|具体一?点|具体些|补强|加强|再写(?:透|细)/],
  ["wording", /语气|措辞|用词|口气|强硬|缓和|委婉|客气|正式|口语|表述|改成说|说法|绝对/],
  ["fact_missed", /(?:补|加|写)(?:上|进|入|充)?.{0,16}(?:事实|经过|情况|付款|交付|验收|日期|时间|金额)|漏了?.{0,10}(?:事实|经过|情况)/],
  ["issue_missed", /补(?:充|上|写)?|加(?:上|一条|一段|一个|入|进)|漏|没写|没提|还(?:要|应)|增加|回应|另外/],
];
export function reasonOfAsk(text: string): ImproveReason {
  for (const [r, re] of ASK_RULES) if (re.test(text)) return r;
  return "other";
}

/** 段落属于文书的哪一部分：看它上面最近的一个标题，没有标题的看位置。 */
export type DraftPart = "edit_head" | "edit_request" | "edit_fact" | "edit_reason" | "edit_clause" | "edit_table" | "edit_tail" | "edit_body";
const PART_RULES: readonly [DraftPart, RegExp][] = [
  ["edit_request", /请求|诉请|结论|意见摘要|建议$|处理意见|审查结论|答辩意见$/],
  ["edit_fact", /事实|经过|背景|案情|概况|基本情况|履行情况|时间线/],
  ["edit_reason", /理由|分析|论证|争议焦点|法律依据|意见$|观点|评估|风险/],
  ["edit_clause", /^第[一二三四五六七八九十百零〇\d]+条/],
  ["edit_tail", /^此致|附[：:件]|落款|签署|^附录|证据目录|附件清单/],
];
export interface PartBlock {
  text: string;
  heading: boolean;
  table: boolean;
}
export function partsOf(blocks: readonly PartBlock[]): DraftPart[] {
  let cur: DraftPart | null = null;
  const contract = blocks.filter((b) => /^\s*第[一二三四五六七八九十百零〇\d]+条/.test(b.text)).length >= 3;
  return blocks.map((b, i) => {
    const text = b.text.trim();
    if (b.table) return "edit_table";
    // 带编号的小标题“一、诉讼请求”“二、事实与理由”：很多稿子没用标题样式
    const title = b.heading || /^(?:[一二三四五六七八九十]+[、.．]|[（(][一二三四五六七八九十]+[)）])?\s*[^，。；]{2,24}[：:]?$/.test(text);
    const hit = title || /^此致|^附[：:]/.test(text) || (contract && /^第[一二三四五六七八九十百零〇\d]+条/.test(text)) ? PART_RULES.find(([, re]) => re.test(text.replace(/^[一二三四五六七八九十（）()、.．\s]+/, "").replace(/[：:]$/, "")))?.[0] : undefined;
    if (hit) cur = hit;
    if (cur) return cur;
    return i < Math.max(3, Math.ceil(blocks.length * 0.15)) ? "edit_head" : "edit_body";
  });
}

/** 工具名 → 哪一类步骤。 */
export function toolReason(tool: string): ImproveReason {
  const t = tool.replace(/^mcp__[a-z_-]+__/i, "").replace(/_/g, ".").toLowerCase();
  if (/^(?:law|citations|research|prodb)\b|websearch|webfetch/.test(t)) return "tool_law";
  if (/^calc\b/.test(t)) return "tool_calc";
  if (/^docx\.(?:edit|amend|apply|revise)|^xlsx\.edit|^table\.fill|^edit$|^multiedit$/.test(t)) return "tool_edit";
  if (/^docx\.render|^xlsx\.render|^write$/.test(t)) return "tool_write";
  if (/^materials\b|^read$|^grep$|^glob$|^docx\.compare|^facts|^evidence|^table\.get/.test(t)) return "tool_read";
  return "tool_other";
}

/** 任务没做完的原因。reason 是宿主给的代码，said 是记在任务上的那句话。 */
export function finishReason(status: string, reason: string | null, said: string | null, code: string | null): ImproveReason | null {
  if (status === "succeeded") return null;
  if (status === "cancelled") return "stopped";
  if (status === "timed_out" || status === "expired" || /^run_(?:deadline|wall_deadline)_exceeded$|^run_stalled$/.test(reason ?? "")) return "timeout";
  const s = `${said ?? ""}`;
  if ((code ?? "").startsWith("content_blocked") || /内容安全策略拦截/.test(s)) return "blocked";
  // 额度、登录、授权、事项设置：是这家律所或这个人的事，不是产品共性问题
  if (/^(?:quota_|seat_|price_|account_|client_outdated|basis_|endpoint_|data_level|l3a_)/.test(code ?? "") || /额度|登录已失效|使用授权|四项数据依据|版本过旧|已被停用/.test(s)) return null;
  if (/AI 服务(?:繁忙|暂时连不上|没有接受)|所选模型已停用/.test(s) || /^(?:upstream_|model_)/.test(code ?? "")) return "model_down";
  if (/没有(?:交出|出来|生成)|缺少.{0,12}(?:文书|文件)|主交付物|没有.{0,10}Word/.test(s) || /deliverable|primary/.test(reason ?? "")) return "no_file";
  return status === "failed" ? "internal_error" : null;
}
