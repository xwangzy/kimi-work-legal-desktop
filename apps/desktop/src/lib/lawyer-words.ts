/**
 * 模型自由写的文字（工作清单、过程中写的话、思考过程、计划）里会带出内部的工具名、参数名、编号与路径，
 * 显示给律师之前换成律师看得懂的说法；只改显示，不改存下的原文。纯函数。
 */
import { SCENARIOS } from "./scenarios.ts";
import { LEGAL_TOOL_LABELS, TOOL_LABELS } from "./tool-labels.ts";

const NAMES = new Map<string, string>(
  [...Object.entries(LEGAL_TOOL_LABELS).flatMap(([k, v]) => [[k, v], [k.replaceAll(".", "_"), v]]), ...Object.entries(TOOL_LABELS).filter(([k]) => /[a-z][A-Z]/.test(k)), ["NotifyUser", "告诉你进展"]].map(([k, v]) => [k!, v!]),
);
/** 长名字在前：materials.read_excerpt 不能先被 materials.read 吃掉一半 */
const ALT = [...NAMES.keys()].sort((a, b) => b.length - a.length).map((k) => k.replace(".", "\\.")).join("|");
const TOOL = `\`?(?:mcp__legal__)?(?:${ALT})\`?(?:\\(\\))?`;
/** “整理争点（issues.submit）”：前面已经说了做什么，括号整个去掉 */
const IN_BRACKETS = new RegExp(`\\s*[（(]\\s*(?:用|调用|通过)?\\s*${TOOL}(?:\\s*[、,，/和与+]\\s*${TOOL})*\\s*[)）]`, "g");
const ALONE = new RegExp(`\`?\\b(?:mcp__legal__)?(${ALT})\\b\`?(?:\\(\\))?`, "g");
/** “用 `issues.submit` 逐项列出”：后面接着说做什么的，连“用”一起去掉 */
const USED = new RegExp(`(?:用|调用|通过|经|以)\\s*(?:一次\\s*)?${TOOL}(?:\\s*[/、和与]\\s*${TOOL})*\\s*(?=[一-龥])(?!的|和|与|及|或)`, "g");
/** 技能的英文代号（defense-draft）换成卡片上的名字；一个技能几张卡的取第一张 */
const SKILL_NAMES = new Map<string, string>([...SCENARIOS].reverse().flatMap((c) => (c.skill?.includes("-") ? [[c.skill, c.title] as const] : [])));
const SKILL_RE = new RegExp(`\`?(?<![A-Za-z0-9_/.-])(${[...SKILL_NAMES.keys()].sort((a, b) => b.length - a.length).join("|")})(?![A-Za-z0-9_/.-])\`?`, "g");
/** 参数、字段与取值：写给工具看的，去掉不影响意思 */
const FIELDS = /\s*`[a-z][A-Za-z0-9_.=:-]*`\s*(?:[/、]\s*`[a-z][A-Za-z0-9_.=:-]*`\s*)*/g;
const BARE_FIELD = /(?<![A-Za-z0-9_.@/-])(?:[a-z]+_[a-z_]+|as_of|premise|quote|title|doc_kind)(?![A-Za-z0-9_@/-])(?:\s*[=＝:：]\s*[A-Za-z0-9_-]+)?\s*/g;
/** 内部编号：对律师没有意义 */
const IDS = /\s*[（(]?\s*\b(?:docv|wit|mat|run|att|art|artv|fact|risk|out|outl|q|ap|pv|psv|anch|sess|iss|calc)_[0-9a-f]{6}[0-9a-f-]*\b\s*[)）]?/g;
/** 前面紧挨着字的不是路径：“承认/部分承认/否认/不知情”是并列，不能只剩最后一个（V56 第五轮界面评审查出）；“30%/30%/35%/5%”也是并列（V57 产品负责人评审：付款比例显示成“30%5%”） */
const PATHS = /(?<![一-龥A-Za-z0-9）)”%％‰℃°])(?:[A-Za-z]:)?(?:[\\/][^\s\\/，。；、“”（）()'"`]+){2,}[\\/]([^\s\\/，。；、“”（）()'"`]+)/g;
/** 思考里常见的字段名：换成律师看得懂的词（V56 真实任务 1,400 多段思考里出现最多的几十个）。 */
const FIELD_NAMES: Readonly<Record<string, string>> = {
  dry_run: "试改", anchor_text: "对应原文", proposed_text: "建议文字", insert_after: "插在后面", bottom_line: "底线", row_key: "行号", fact_id: "事实编号", fact_ids: "事实编号",
  clause_ref: "条款号", rule_source: "依据来源", rule_ref: "依据编号", paragraph_hint: "所在段", occurred_on: "发生日期", due_date: "到期日", append_rows: "加行", delete_rows: "删行",
  needs_client_decision: "要客户决定", not_found: "没找到", argument_notes: "论点说明", own_act: "自己的行为", as_of: "分析截止日", lawyer_words: "律师的话", lawyer_text: "律师写的话", firm_rule: "本所规则",
  this_task_only: "只看这次任务", internal_term: "内部用语", output_path: "保存位置", saved_sections: "已写好的几节", card_id: "风险卡编号", card_ids: "风险卡编号", arg_id: "论点编号", issue_id: "争点编号",
  anchor: "对应原文", suggestion: "首选修改", fallback: "可退让", severity: "严重程度", heading: "小标题", patches: "改动", patch: "改动", premise: "前提", nature: "性质", received_on: "收到日期",
  confirmed: "确认", proposed: "待确认", placeholder: "占位", placeholders: "占位", paragraph: "段落", paragraphs: "段落", section: "小节", sections: "小节", workbook: "表格文件", sheet: "工作表",
  column: "列", Skill: "技能", skill: "技能", Todo: "清单", TodoList: "清单", edit_draft: "修改草稿", evidence: "证据", elements: "要件", gap: "缺口", counter: "反证", schema: "格式要求",
};
/** 单个英文词只在中文句子里换：两边挨着英文词的是一整句英文，不动。 */
const FIELD_RE = new RegExp(`(?:(?<=[一-龥，。；：、（“”]) )?\`?(?<![A-Za-z0-9_.@/-])(?<![A-Za-z] )(${Object.keys(FIELD_NAMES).sort((x, y) => y.length - x.length).join("|")})(?![A-Za-z0-9_@/-])(?! [A-Za-z])\`?(?: (?=[一-龥，。；：、）“”]))?`, "g");
const WORDS: readonly (readonly [RegExp, string])[] = [
  [/加载(?:并(?:阅读|通读))?(?:方法|技能)模板|加载(?:方法|技能)(?![\u4e00-\u9fff]*要求)/g, "看这类文书的要求"],
  [/方法模板|技能模板|SKILL\.md/g, "这类文书的要求"],
  [/写回事项记录/g, "记进事项"],
  // 引擎自己的说法（V56 第六轮界面评审）：计划模式、随机英文名的计划草稿文件
  [/(?:在|处于)?(?:进入|退出)?计划模式(?:\s*[（(]?\s*[Pp]lan [Mm]ode\s*[）)]?)?|\b[Pp]lan [Mm]ode\b/g, "先写计划"],
  [/`?(?:plans?\/)?\b[a-z]{3,}(?:-[a-z]{3,}){2,}\.md\b`?/g, "计划草稿"],
  [/quality_check/g, "交付前检查"],
  // 工具连不上、权限被挡时引擎给助手看的说法（V56 第七轮界面评审）
  [/`?mcp__[a-z0-9]+__[A-Za-z0-9_]+`?/g, "法律工具"],
  [/`?chat_read_only`?/g, "只回答、不写文件"],
  [/`?question_ties_two_things`?/g, "一问里捆了几件事"],
  [/宿主策略拒绝[：:]\s*/g, "没有允许："],
  [/document_version_id|artifact_version_id/g, "文件版本"],
  [/(?:严格)?按方法(?:的)?\s*(\d+)\s*列/g, "$1 列"],
  [/工作准则第\s*[0-9一二三四五六七八九十]+\s*条/g, "工作要求"],
  [/按(?:本)?方法(?:要求)?(?=留|写|列|做|出)/g, ""],
  [/〖回应\s*(?:N|[0-9一二三四五六七八九十]+)[^〗]*〗/g, "“待你定”"],
  [/section table/gi, "表格"],
  [/[（(]\s*[，、；,;]*\s*[）)]/g, ""],
];
/** 只在计划里再收一遍：参数和字段名整个去掉（思考过程是模型原话，不这样删）。 */
export function planWords(text: string): string {
  const s = toolWords(text.replace(IN_BRACKETS, "").replace(USED, "")).replace(FIELDS, "").replace(BARE_FIELD, "");
  return s.replace(/[（(]\s*[，、；,;]*\s*[）)]/g, "").replace(/([，、；。：])[，、；：]+/g, "$1").replace(/([（(])[，、；：]+/g, "$1");
}

function toolWords(text: string): string {
  if (!text) return text;
  let s = text.replace(IN_BRACKETS, "").replace(ALONE, (_m, k: string) => `“${NAMES.get(k)!}”`).replace(PATHS, "$1").replace(IDS, "");
  for (const [re, to] of WORDS) s = s.replace(re, to);
  return s.replace(SKILL_RE, (_m, k: string) => `“${SKILL_NAMES.get(k)!}”`);
}
export const lawyerWords = (text: string): string => toolWords(text).replace(FIELD_RE, (_m, k: string) => FIELD_NAMES[k]!);

/** 讲工具怎么调、内部规则怎么写的句子：换几个词也看不懂，对律师没有用 */
const INNER = /Other|AskUser|dismissed|answers?\b|background|options?\b|multi_?select|Recommended|metadata|tool[_ ]?(?:call|output)|JSON|payload|token|上下文|系统自动|系统提示|系统规则|system|准则|开工前已知|指令(?:说|要求|里)|方法(?:里|中)?(?:要求|规定|说|写|指定|第)|工具(?:要求|必须|说|规定|不支持|限制|返回|提示|约束|定义)|(?:调用|加载|选择|使用)[^，。]{0,8}(?:工具|技能|Skill)|用提问工具|提问工具|选项(?:必须|最多|至少|要|无法)|必须选项|一次最多|并行(?:调用|读)|锚点|字段|参数|出稿工具|渲染|\bN\s*个工具|写给工具|part\s*=|blob|工作区|工作目录|环境变量|截断|最终答复|质量说明|内部编号|工具名|本批|分批|复核轮|proof|submit|xlsx|docx|quality/i;
/** 写给自己的排版、篇幅、交付步骤（小标题第几级、约多少字、写进哪张表、先交哪几节）：说的是怎么出文件，不是案子 */
const CRAFT = /\||用户指令|Word|Excel|加载|自检|子节|附页|交付前检查|文书写|任务(?:说|是|已|设计|里|要求)|系统(?:会|在|是|把|设计|自动)|复核\s*[0-9【]|【[0-9]+】|方法(?:主|只|禁|顺序|建议|里|中|要|提|描述|名|[0-9])|按方法|适用方法|(?<![A-Z0-9])(?=[A-Z]*[0-9])(?=[0-9]*[A-Z])[A-Z0-9]{6}(?![A-Z0-9])|(?:思考|回答|输出|答复)(?:必须|需要|要|应|应当)?(?:用|是)?中文|中文(?:思考|回答)|小标题|标题|段落|表格|工作表|行动表|附表|对照表|(?:第|[0-9])\s*[0-9]*\s*[列行]|一节|几节|小节|每节|这节|正文|全文|原文(?:用|是|已)|字数|字左右|[0-9]\s*字|篇幅|压缩|精简|改写|重复段|模板|技能|方法[：“"「]|检查器|校验|核对清单|现稿|试改|替换|抄作|代号|引号|括号|大纲|提纲|(?:文件|文档|成果|草稿)(?:名|夹|里|中|已|还|要|后|只)|计划文件|写计划|计划(?:第|大致|是)|工具|检索词|选项|推荐|第?\s*[0-9]+\s*题|提问|多选|单选|待你定|未回答|本轮|下一步(?:调|要|是)|一次(?:交|提交)|重新提交|先(?:交|提交|写|出)(?!催|函|律师函)|标注|列(?:出|明)?(?:为|成)?(?:单独)?(?:一|几)?[行栏]|复核意见|意见\s*[0-9]|^[-#*·\s]*(?:计划|执行|步骤|检查|注意|然后|接着|好的?|嗯|让我|现在|最后)[^，。]{0,6}[：:。]?$/;
/** 不是律师常见的英文词：混着就是给自己记的（level、next、warning、source quote） */
const PLAIN_EN = /(?<![A-Za-z0-9])(?!(?:Word|Excel|PPT|PDF|App|LPR|EMS|SaaS|Logo|logo|Wi-?Fi|OEM|ODM|IPO|VIE|SPV|GDPR|HTML|API)(?![A-Za-z]))[A-Za-z][A-Za-z_]{2,}(?![A-Za-z0-9])/;
/** 说的是案子：材料、法条、金额、日期、谁的主张。都沾不上的（“工具算。”“大致：”）不给 */
const CASE = /合同|协议|条款|约定|第[0-9一二三四五六七八九十百零]+[条款项]|违约|赔偿|责任|利息|租金|货款|工资|付款|支付|价款|期限|届满|时效|签收|送达|通知|解除|终止|起诉|答辩|仲裁|诉讼|法院|法庭|证据|证明|举证|事实|主张|抗辩|请求|争议|争点|承认|否认|对方|我方|原告|被告|申请人|委托人|客户|公司|股东|股权|担保|保证|抵押|法|司法解释|风险|依据|材料|金额|[0-9][0-9,.]*\s*(?:万?元|年|月|日|天|台|件|%)|判决|裁定|效力|权利|义务|债|劳动|规定|处罚|许可|登记|交付|验收|质量/;
/** 说自己在照谁的话做：“用户要求起草”——律师看着像在背后议论他，换成“你” */
const ABOUT_YOU = /(?:最终)?用户(?=(?:已经?|没有?|还|也|只|都|又|刚|明确|特别|原话|这次|可能|应该|想|会|在)*(?:要求|说|问|希望|提供|给|让|选|写|指定|指示|确认|提到|提出|交代|表示|回答|认为|决定|同意|要|的(?:要求|意思|说明|交代|原话|问题|指示)))/g;
/**
 * 思考过程给律师看的样子：留下说案情、说取舍的句子；讲工具和内部规则的、英文速记的整句略去。
 * 全略去就返回空，这一段就不出现。原文仍在这台电脑上，诊断时看得到。
 * live：还在想的，最后一句没写完就先不给——写完了才知道该不该给。
 */
export function thoughtWords(text: string, live = false): string {
  return (live ? text.replace(/[^。！？；\n]*$/, "") : text)
    .split("\n")
    .map((line) => (line.match(/[^。！？；?!;]+[。！？；?!;]*|[。！？；?!;]+/g) ?? []).filter((s) => CASE.test(s) && !INNER.test(s) && !CRAFT.test(s) && !PLAIN_EN.test(s)).join("").trim())
    .filter((line, i, all) => line || all[i - 1])
    .map((l) => lawyerWords(l.replace(ABOUT_YOU, "你").replace(/\*\*|`/g, "").replace(/^[-*·•]\s+/, "")))
    .join("\n")
    .replace(/先看这一步要做什么：\s*(?=\n|$)/g, "")
    .trim();
}
