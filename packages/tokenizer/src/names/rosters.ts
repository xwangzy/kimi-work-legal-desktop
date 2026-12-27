/** 表格、花名册、聊天记录、转账记录里的姓名。 */
import { surnameAt } from "../surnames.ts";
import { isPlaceName } from "../variants.ts";
import { wordAt } from "../word-bound.ts";
import { COMMON_WORDS, LINE_LABELS, GIVEN_CHARS, strongGivenOk } from "./words.ts";
import { NOT_NAME_TAIL, JOB_TAIL, nameEndingAt } from "./headers.ts";
import { stillLooksLikeName, PURE_SURNAMES, nameish, SURE_GIVEN, LOOSE_GIVEN } from "./evidence.ts";
import { readSpaced } from "./read.ts";

/**
 * 表格里的人名列（V14 第 39 批 L1 表格审阅：《售后服务记录》“客户签字”一列 6 行都是“李国栋”，名字旁边没有任何提示词，以真名发给了模型）。
 * 文字视图里表格一行一行写：Excel 用制表符分格，Word 表格写成“| 格 | 格 |”。表头某格是人名列（签字、签名、经办人、联系人、姓名、负责人……），
 * 其下各行同一列的值形如姓名（2～4 个汉字、姓氏开头、不是机构与常用词）时按强证据认出；列数变了或遇空行即停。
 */
const PERSON_COLUMN_RE = /(?:签字|签名|签到|签收人|经办人|经手人|联系人|负责人|姓名|员工|证人|收件人|寄件人|审批人|验收人|确认人|记录人|参会人|合伙人|代理人|法定代表人|承办人|业务员|户名|收款人|付款人|持卡人|开户人|出资人|发起人姓名|股东姓名|人员|成员|发送人|发送者|发言人|昵称|报销人|领款人|领取人|申请人|出借人|借款人|经手|签收|对接人|同事|联络人|接洽人|跟进人|主管|值班人|租客|房东|保管人|领用人|继承人|受益人|监护人|家属|子女|配偶|司机|驾驶员|操作员|质检员|仓管员|采购员)\s*$/;
/**
 * 按收尾的字认，不一个一个加词（隐私第八轮 N1：38 种常见列头有 36 种不认，“责任人”“职工”“审核人”“董事”下面两个字的姓名原样发了出去）。
 * 先去掉星号、括号和斜杠后面的：“经办人（签字）”“负责人/电话”“*姓名”。格子里的字还要形如姓名才算。
 */
const headWords = (c: string): string => c.replace(/^[*＊※★\s]+|[*＊※★\s]+$/g, "").replace(/[（(][^（）()]{0,16}[）)]?$/, "").replace(/(?<=[一-龥]{2})\s*[/／、及和与].{1,12}$/, "").replace(/\s+/g, "");
const PERSON_TAIL = /(?:(?<!法)人|[^全]员|(?:患|伤|死|作|记|劳动|消费|亲历|见证|管理|所有|使用|持有|参与)者|(?:业|户|房|车|货|机|船|雇|失)主|律师|法官|检察官|法代|法人代表|代表|董事|监事|董事长|总监|高管|职工|工人|名字|主办|协办|跟进|公证员|经理|组长|班长|队长|店长|上级|医师|护士|审判长|谁(?:来)?(?:做|办|负责|跟|管)|(?:交给|找|由)谁|老师|教师|医生|学生|姓\s*名)$/;
/** 收尾是“人”、但格子里写的多半可能是单位的。 */
const PARTY_TAIL = /(?:(?:被|申请|受)?执行|债权|债务|买受|出卖|出让|受让|转让|投保|被保险|保险|受益|购房|用人单位|权利|义务|相对|抵押|质押|出质|所有|使用|共有|承揽|定作|发包|分包|托运|承运|贷款|招标|投标|竞买|拍卖|委托|受托|赠与|受赠|特许|被特许|许可|原审|上诉|被上诉|再审|第三|实际施工)(?:权)?(?:人|者)$|^(?:业主|雇主|货主|车主|船主)$|^(?:相对|提供|责任|甲|乙|丙|买|卖|出借|借款|移交|接收|承办|出资|合作|签约|对接|付款|收款|对|委托|受托|转让|受让|发包|承包|出租|承租|定作|承揽)方$|^对方当事人$/;
/** 一格是栏目名：没有数字、短，收尾是这些字。 */
const LABEL = /(?:日期|时间|名称|事项|事情|编号|序号|案号|号码|金额|状态|备注|内容|单位|地址|电话|职务|岗位|部门|类型|类别|结果|要求|依据|材料|说明|期限|数量|单价|合计|摘要|用途|来源|文件|证据|进度|情况|工作|任务|动作|步骤|什么|哪[天里份]|何时|年限|权限|金|截止|项目|节点|阶段|风险|问题|措施|余额|账号|开户行|性别|民族|年龄|籍贯|关系|比例|方式)(?:[（(][^（）()]{0,12}[）)])?$/;
/**
 * 这一行是不是另起的一张表的表头：每一格都短、都没有数字，至少一格是栏目名，也没有哪一格像人名
 * （隐私第九轮 B2：表头上面有一行说明、同一页空一行接第二张表、两张表挨着的，“责任人”一列都不认）。
 */
const labelRow = (cells: readonly string[]): boolean => cells.every((c) => c.length > 0 && c.length <= 14 && !/\d/.test(c)) && cells.some((c) => LABEL.test(c)) && !cells.some((c) => rosterName(c) && !LABEL.test(c));
/** 中途另起一张表的，要求更严：整格就是栏目名的至少一格，其余也都是栏目名；写人的那一格至少三个字（“律师”是填进去的，“责任人”才是列头）。 */
const EXACT_LABEL = /^(?:序号|编号|事项|内容|任务|日期|时间|期限|备注|状态|金额|数量|名称|单位|部门|材料|文件|地址|电话|说明|依据|截止|完成日期|完成时间)$/;
const ROW_MARK = /^[\[［]\s*行?\s*\d{1,5}\s*[\]］]$/;
const newTable = (cells: readonly string[]): boolean => {
  const own = cells.filter((c) => !ROW_MARK.test(c));
  const who = own.filter((c) => c.length >= 3 && PERSON_TAIL.test(headWords(c)));
  return labelRow(own) && who.length > 0 && own.some((c) => EXACT_LABEL.test(c)) && own.every((c) => LABEL.test(c) || who.includes(c));
};
/** 按收尾的字认的，只在表头那一行算：“办理人”列下面填的“律师”“承办律师”也以这些字收尾，再往下的格子不是人名。 */
const personColumn = (c: string, top: boolean): boolean => c.length <= 30 && (PERSON_COLUMN_RE.test(c) || (top && headWords(c).length <= 14 && !EITHER_COLUMN.test(headWords(c)) && !PARTY_TAIL.test(headWords(c)) && (PERSON_COLUMN_RE.test(headWords(c)) || PERSON_TAIL.test(headWords(c)) || c.split(/[/／、]|及/).some((x) => x.length >= 2 && PERSON_TAIL.test(headWords(x))))));
const eitherColumn = (c: string, top: boolean): boolean => EITHER_COLUMN.test(c) || (top && (EITHER_COLUMN.test(headWords(c)) || PARTY_TAIL.test(headWords(c))));
/** 可能写人也可能写单位的一列：流水、账单、债权表 */
const EITHER_COLUMN = /^(?:交易对[方手]|对[方手](?:信息)?|债权人|债务人|申报人|收[款货]方|付款方|客户|往来(?:单位|方)|承租[人方]|出租[人方]|承包人|受托人|委托人|收货人|送货人|发货人|担保人|保证人|当事人|被告|原告)$/;
/** 第 79 批：岗位、职务列（“模块 | 岗位 | 名称 | 月人天数”）旁边一列的值形如姓名时按姓名读（人员明细表、项目组成员表）。 */
const ROLE_COLUMN_RE = /^(?:岗位|岗位名称|职务|职位|角色|职称|项目角色)$/;
function tableCells(line: string): string[] | null {
  // Excel 读出来的每一行开头是工作表行号“[行3]”，不是一格（隐私第十三轮 M1）；去掉以后只剩一格的留着，单列的名单照原来的读
  if (line.includes("\t")) return line.replace(/^\[行\d+\]\t(?=[^\n]*\t)/, "").split("\t").map((c) => c.trim());
  const t = line.trim();
  if (t.startsWith("|") && t.endsWith("|") && t.length > 2) return t.slice(1, -1).split("|").map((c) => c.trim());
  // 第 79 批：扫描件识别出的表格一行写成“格 | 格 | 格”（版面还原用“ | ”分列，两头没有竖线），真实尽调材料的股东出资表、银行对账单、
  // 人员明细表都是这种写法，原先一格都不读。至少三格才算表格（两格的多半是表单里左右两栏）
  const cells = t.split(" | ");
  if (cells.length >= 3) return cells.map((c) => c.trim());
  return csvCells(t);
}
/** 微信、支付宝、网银导出的账单存成逗号隔开的（CSV）：一格一格隔开，和表格一样认列头（隐私第十轮 M1）。一句话里带几个英文逗号的，逗号后面有空格、有句号，不算。 */
function csvCells(t: string): string[] | null {
  if (t.length > 600 || (t.match(/,/g)?.length ?? 0) < 3 || /[。；]|, /.test(t)) return null;
  const cells = [...`${t},`.matchAll(/("(?:[^"]|"")*"|[^,]*),/g)].map((m) => m[1]!.replace(/^"|"$/g, "").trim());
  return cells.length >= 4 && cells.every((c) => c.length <= 60) ? cells : null;
}
/** 按月的工资表、“就诊医院”“付款公司”：带着数字、收尾是“公司”，说的还是栏目，不是填进去的内容（架构第二十四轮 M2：这样的表整列姓名没有换代号）。 */
const COLUMN_NOT_VALUE = /^(?:医院|门店|分店|中心|公司|工厂|车间|单位|银行|法院)$|^(?:\d{2,4}\s*年)?\s*\d{1,2}\s*月份?$|^\d{2,4}\s*年度?$|^第?[\d一二三四]\s*季度$|^(?:就诊|接诊|送治|送诊|康复|体检|培训|治疗|住院|转诊|所属|所在|隶属|工作|就职|供职|任职|实际|付款|收款|付费|开发|物业|代理|承办|签约|签订|用工|用人|劳务|派遣|派驻|承保|投保|保险|建设|施工|监理|设计|担保|借款|贷款|供货|采购|销售|运输|承运|开户|代发|发卡|办案|受理|管辖|鉴定|评估|审计|劳动合同|社保缴纳|缴纳|登记|对方|我方|甲方|乙方|申报|出具|关联|母|子|分)[^\d]{0,6}(?:公司|事务所|厂|店|局|院|中心|委员会|银行)$/;
/** 这一格里填的是内容，不是栏目名：人名、单位、带数字的；认出来已经盖成空白的也算。 */
function filledIn(line: string, cells: readonly string[], k: number, below: readonly string[] = []): boolean {
  const c = cells[k];
  if (c === undefined) return false;
  if (!c) {
    const raw = line.includes("\t") ? line.split("\t")[k] : line.trim().startsWith("|") ? line.trim().slice(1, -1).split("|")[k] : line.split(" | ")[k];
    return (raw?.length ?? 0) >= 4;
  }
  // 左边这一格往下有两行以上写着三个字的姓名：左边是列头，右边写什么都不管
  if (COLUMN_NOT_VALUE.test(c) || below.filter((v) => v.length >= 3 && !LABEL.test(v) && rosterName(v)).length >= 2) return false;
  // “姓名”“员工”“业主”右边写着数、日期的是考勤、工资的栏目（“姓名｜1日｜2日”）：人的名字填出来不会是一个数（架构第二十五轮）。
  // “姓名”那一格右边只有写着人名才是竖着填的表
  if (/姓名$/.test(headWords(cells[k - 1] ?? ""))) return !LABEL.test(c) && (rosterName(c) || c.includes("〔"));
  if (/^[（(¥￥]?\d[\d,，.\-\/年月日号元万%Xx*]*[）)]?$/.test(c)) return false;
  return !LABEL.test(c) && (rosterName(c) || /\d+\s*(?:号|幢|栋|室|弄|单元)|〔|有限|公司|事务所|(?:厂|店|局|院|中心|委员会)$/.test(c));
}
const ROSTER_WORDS = new Set("单休 双休 居间 张家口 仲裁 国资".split(" "));
/** 表格里“姓名”那一格写的是不是人名。 */
function rosterName(v: string): boolean {
  if (!/^[一-龥]{2,4}$/.test(v)) return false;
  const s = surnameAt(v, 0);
  if (s === 0 || v.length - s < 1 || v.length - s > 2) return false;
  // “提交人”那一列写着“申请人”“答辩人”；三个字的地名
  if (/^[一-龥]{2,3}[人的]$/.test(v) || ROSTER_WORDS.has(v) || (v.length >= 3 && isPlaceName(v))) return false;
  return !(COMMON_WORDS.has(v.slice(0, 2)) || NOT_NAME_TAIL.has(v.at(-1)!) || JOB_TAIL.has(v.at(-1)!) || !stillLooksLikeName(v));
}
/** “樊青经理”“何律师某某”以外的常见填法：名字后面跟着职务，两个人用“和”连着。 */
function peopleIn(v: string): string[] {
  const parts = v.split(/[和与及]/).map((x) => x.replace(/(?:总?经理|总监|主任|主管|组长|队长|店长|工程师|律师|法官|老师|医生|师傅|先生|女士|会计|出纳|助理|专员|等)$/, ""));
  return parts.every((x) => rosterName(x)) && (parts.length > 1 || parts[0] !== v) ? parts : [];
}
/** 扫描的花名册，列没有切开（“序号 姓名 | 身份证号 | …”下面是“3 廖凯 | 叉车工”）：序号后面那个就是姓名（V56 第九轮安全评审 M1）。 */
const SEQ_HEAD = /^[\s|]*(?:序号|编号|No\.?)[\s|]+(?:员工)?姓名(?=[\s|]|$)/i;
function seqNames(lines: readonly string[], out: Set<string>): void {
  let left = 0;
  for (const l of lines) {
    if (SEQ_HEAD.test(l)) left = 300;
    else if (l.length === 0) left = 0;
    else if (left-- > 0) {
      const v = /^[\s|]*\d{1,4}[\s|]+([一-龥]{2,4})(?=[\s|]|$)/.exec(l)?.[1];
      if (v && rosterName(v)) out.add(v);
    }
  }
}
/** 聊天记录：一行开头是发言人，后面是时间；“[时间] 某某:”；“某某：”单独一行。 */
const SPEAKER = [/^([一-龥]{2,4})[ \t\u3000]+(?:\d{4}[-\/.年]\d{1,2}[-\/.月]\d{1,2}日?[ \t]+)?(?:上午|下午|晚上|凌晨|中午)?\d{1,2}:\d{2}(?::\d{2})?(?=[ \t\u3000]|$)/gm, /^\[?\d{4}[-\/.年]\d{1,2}[-\/.月]\d{1,2}日?[ \t]+\d{1,2}:\d{2}(?::\d{2})?\]?[ \t\u3000]*([一-龥]{2,4})[ \t]*(?=[:：]|$)/gm, /^[【\[]?\d{1,2}:\d{2}(?::\d{2})?[】\]]?[ \t\u3000]+([一-龥]{2,4})(?=[:：])/gm];
export function chatNames(text: string, out: Set<string>): void {
  const spoke = new Map<string, number>();
  for (const re of SPEAKER) for (const m of text.matchAll(re)) spoke.set(m[1]!, (spoke.get(m[1]!) ?? 0) + 1);
  // 发言人的位置本身就是凭据：形如姓名的说一句就算；用字少见的，说过两句以上、不是称呼也不是单位的也算
  for (const [n, c] of spoke) if (rosterName(n) || (c >= 2 && !COMMON_WORDS.has(n) && !/[哥姐总工群]$|经理$|客服|师傅|财务|会计|公司|对方|我方|客户|售后|系统|管理员|房东|中介|老板|律师|老师|主任|主管|店长|助理/.test(n))) out.add(n);
  // “姓名：话”：来回说了两句以上、两个人以上的才算（写明是聊天的，一个人连说两句也算）
  // 过磅单、出库单的栏目也是“两三个字加冒号”（“毛重：45.32 吨”），有的开头还是姓：后面只有数字、编号的不算说话；
  // 认得出是姓名的不到六成，这一篇就是表单，不是聊天（第十四轮技术评审建议 2）
  const said = new Map<string, number>();
  const talks = new Set<string>();
  for (const m of text.matchAll(/^([一-龥]{2,4})[:：][ \t]*(\S[^\n]*|(?=\n[^\n]))/gm)) {
    said.set(m[1]!, (said.get(m[1]!) ?? 0) + 1);
    if (!/^[A-Za-z\d][\w.\-\/%,，:：]*\s*[^，。！？\s]{0,3}$/.test(m[2]!.trim())) talks.add(m[1]!);
  }
  const lines = [...said.values()].reduce((x, y) => x + y, 0);
  let who = [...said.keys()].filter((n) => rosterName(n) && !LINE_LABELS.has(n) && talks.has(n));
  if (who.reduce((n, x) => n + said.get(x)!, 0) < lines * 0.6) who = [];
  if ((who.length >= 2 || /微信|群聊|聊天|短信|对话/.test(text)) && [...said].some(([n, c]) => c >= 2 && who.includes(n))) for (const n of who) out.add(n);
  // 群聊截图认出来的字：发言人单独占一行，下一行是他说的话。名字本身要靠得住，而且有人单独占过两行（说过两次话）才算
  const alone = new Map<string, number>();
  for (const m of text.matchAll(/^[ \t]*([一-龥]{2,4})[ \t]*\n(?=[ \t]*[^\s|])/gm)) alone.set(m[1]!, (alone.get(m[1]!) ?? 0) + 1);
const group = [...alone].filter(([n]) => !isPlaceName(n) && rosterName(n) && (PURE_SURNAMES.has(n[0]!) || nameish(n.slice(surnameAt(n, 0)))));
  if (group.some(([, c]) => c >= 2)) for (const [n] of group) out.add(n);
}
/**
 * 转账、借款、还款经过里的付钱人和收钱人（“2024年5月11日，王静向张小龙转账3000元”“李明还了王静5000元”）：民间借贷、欠薪、代垫的案情多是这样写的。
 * 位置和后面的动词都要对上，值还要形如姓名才算（V56 第十三轮技术评审 M3）。
 */
const HOW = "(?:于[^，。；\\n]{2,20}?|在[^，。；\\n]{2,12}?|通过[^，。；\\n]{2,12}?|[用以][^，。；\\n]{2,10}?|当场|当面|再次|又|已经?|曾|先后|陆续|分别|共计?|一共|分[两二三四五]次)*";
const MONEY = "(?:人民币|现金|共计?|合计|[￥¥])*\\s*(?:\\d|[一二两三四五六七八九十百]+[千万元块])";
const PAYS = `(?:(?:转了|转给|转到|汇了|汇给|打了|打给|付了|付给|借了|借给|借走|还了|还给|归还|偿还|垫付|垫了|收到|欠)[^，。；\\n]{0,16}?(?:元|万|款|钱|\\d)|(?:转账|转款|汇款|打款|付款|支付|借款|还款|垫款|收款)(?:了|的|给[^，。；\\n]{2,12}?)?${MONEY})`;
const PAYER = new RegExp(`(?<=^|[^一-龥\\dA-Za-z]|日)(?![年月日元])([一-龥]{2,4}?)(?=${HOW}(?:(?:向|给|替|帮|从|跟|找)[^，。；\\n]{2,12}?|(?:把|将)[^，。；\\n]{1,12}?)?${PAYS})`, "gm");
const PAYEE = /(?:转给|汇给|打给|付给|借给|还给|还了|欠(?![付薪款缴发税费交债租货])|转到|汇到|打到)([一-龥]{2,4}?)(?=的?(?:银行|微信|支付宝|账户|账号|卡|名下|本人)|[\d一二两三四五六七八九十]+(?:[,，]\d{3})*(?:\.\d+)?\s*[万千百]?元?|，|。|；|$)/gm;
/** “单利付给……”“那就是一共还了 313 吨”：开头的字凑巧是姓 */
const MONEY_WORD = /^(?:但|支[付取出]|[付汇转][款账给])|[利息款金费额钱价租]$|[是就都也了没不]/;
export function moneyNames(text: string, out: Set<string>): void {
  for (const re of [PAYER, PAYEE]) for (const m of text.matchAll(re)) {
    const v = m[1]!;
    if (!MONEY_WORD.test(v) && rosterName(v) && !isPlaceName(v) && (PURE_SURNAMES.has(v[0]!) || nameish(v.slice(surnameAt(v, 0))))) out.add(v);
  }
}
export function tableColumnNames(text: string, out: Set<string>, firms: string[]): void {
  const lines = text.split("\n");
  seqNames(lines, out);
  // 一张表里第几行是表头：第一行；第一行有空格子的（合并单元格的两层表头、上面有标题行），再往下一行也算
  let above: string[] | null = null;
  let tops = 0;
  for (let i = 0; i < lines.length; i++) {
    const head = tableCells(lines[i]!);
    if (!head || head.length < 2) {
      if (lines[i]!.trim() || !lines[i]) above = null;
      continue;
    }
    // 整行都是空格子的，下面另起一张表
    if (head.every((c) => !c)) {
      above = null;
      continue;
    }
    const top = above === null || above.length !== head.length || (tops < 3 && above.some((c) => !c)) || (tops === 1 && labelRow(head)) || newTable(head);
    // 左右两栏、三栏的表：“姓名｜男方的｜女方的”，后面几格都是人名（隐私第十二轮 M2）
    if (/姓名$/.test(headWords(head[0]!)) && head.length >= 3 && head.slice(1).every((v) => rosterName(v) && !LABEL.test(v))) {
      for (const v of head.slice(1)) out.add(v);
      continue;
    }
    // 左边写栏目、右边填名字的一对：“责任人｜某某｜复核人｜某某”
    for (let k = 0; k + 1 < head.length; k++) {
      const v = head[k + 1]!;
      if (head[k]!.length >= 3 && head[k]!.length <= 8 && /[人员者]$/.test(headWords(head[k]!)) && personColumn(head[k]!, true) && !LABEL.test(v) && rosterName(v) && holderName(v)) out.add(v);
    }
    tops = above === null ? 1 : tops + 1;
    above = head;
    // 表头格可能很长（“股东（发起人）、外国投资者 名称或姓名”）：人名列只看格尾（第 79 批，原先限 12 字）
    // “买受人｜某某｜房号｜3幢501室”是左边写栏目、右边填内容的表：右边那格已经填着人名、单位、数字的，这一格不是列头，
    // 下面的“房号、全款、利率”也就不是人名（架构第二十三轮）
    const under = lines.slice(i + 1, i + 7).map((x) => tableCells(x)).filter((x): x is string[] => x?.length === head.length);
    const filled = (k: number): boolean => filledIn(lines[i]!, head, k + 1, under.map((x) => x[k]!));
    const cols = head.map((c, k) => (personColumn(c, top) && !filled(k) ? k : -1)).filter((k) => k >= 0);
    for (let k = 0; k < head.length; k++) {
      if (!ROLE_COLUMN_RE.test(head[k]!)) continue;
      for (const a of [k - 1, k + 1]) if (a >= 0 && a < head.length && !cols.includes(a) && !ROLE_COLUMN_RE.test(head[a]!)) cols.push(a);
    }
    const holders = head.map((c, k) => ((HOLDER_COLUMN.test(c) || eitherColumn(c, top)) && !filled(k) ? k : -1)).filter((k) => k >= 0 && !cols.includes(k));
    if (cols.length === 0 && holders.length === 0) continue;
    for (let r = i + 1; r < lines.length; r++) {
      // 整行都是折下来的号码，已经盖成空白了：还是同一张表（第九轮安全评审 M1；真正的空行长度是 0）
      if (lines[r]!.length > 0 && !lines[r]!.trim()) continue;
      let row = tableCells(lines[r]!);
      // 表中夹一行小计、说明（“现场人天汇总：189”）后同一张表接着写（第 79 批人员明细表）：跳过这一行，下一行列数相同才接着读
      if (!row && lines[r]!.trim() && tableCells(lines[r + 1] ?? "")?.length === head.length) row = tableCells(lines[++r]!);
      // 识别时有一行两格粘成一格（“8 周守诚 会计 | 8450”）：跳过它，后面列数又对得上就接着读（D-597）
      if (!row || row.length !== head.length) {
        if (row && [1, 2].some((n) => tableCells(lines[r + n] ?? "")?.length === head.length)) continue;
        break;
      }
      for (const k of holders) {
        const v = cellName(row[k]!) ?? (/^[一-龥]{2}$/.test(row[k]!) && top && PARTY_TAIL.test(headWords(head[k]!)) ? row[k]! : null) ?? (eitherColumn(head[k]!, top) ? (/^([一-龥]{2,4})(?=[\s\d])/.exec(row[k]!)?.[1] ?? null) : null);
        // “被执行人、投保人、买受人”下面两个字的，几乎都是人（单位很少只写两个字）
        if (v && rosterName(v) && (holderName(v) || (v.length === 2 && top && PARTY_TAIL.test(headWords(head[k]!))))) out.add(v);
        else if (/^[一-龥]{2,6}$/.test(row[k]!)) firms.push(row[k]!);
      }
      for (const k of cols) {
        const spaced = readSpaced(row[k]!, 0);
        if (spaced?.end === row[k]!.length) {
          out.add(spaced.name);
          continue;
        }
        for (const v0 of row[k]!.split(/[、，,；;/／：:\s]+/)) {
          const v = v0.replace(/[（(][^）)]*[）)]$/, "");
          if (rosterName(v)) out.add(v);
          else for (const x of peopleIn(v)) out.add(x);
        }
      }
    }
  }
}

/**
 * 花名册、名册的一行：行首（可以有序号）是姓名，隔一个空格是“男”或“女”（V56，D-577）。PDF 读出来的表格没有分列符，
 * 原先只认得出紧跟表头的第一行，后面的人都是真名。纯函数。
 */
const ROSTER_ROW = /(?:^|\n)[ \t\u3000|]*(?:\d{1,4}[、.．]?[ \t\u3000|]*)?([一-龥]{2,4}?)(?:[ \t\u3000|]+[男女](?=[ \t\u3000|\n\d]|$)|[男女](?=[ \t\u3000|]*\d{6}|\u3000{10,}))/g;
/** 有序号、姓名贴着性别的（“1 王建国男 仓库”）；“李素芬女，1985年生”“李素芬女汉族”。 */
const ROSTER_STUCK = /(?:^|\n)[ \t\u3000|]*\d{1,4}[、.．]?[ \t\u3000|]*([一-龥]{2,4}?)[男女](?=[ \t\u3000|]|\n|$)/g;
const GENDER_STUCK = /[男女](?=[，,]\s?(?:(?:19|20)\d{2}年|[一-龥]{1,3}族|身份证|住[址所])|[一-龥]{1,2}族)/g;
const ROSTER_SPACED = /(?:^|\n)[ \t\u3000|]*(?:\d{1,4}[、.．]?[ \t\u3000|]+)?(?=[一-龥]{1,2}[ \u3000]+[一-龥][一-龥 \u3000|]{0,9}[男女](?:[ \t\u3000|\n]|$))/g;
/** 一格一行读出来的：姓名一行，下一行只写着“男”或“女”。 */
const ROSTER_LINES = /(?:^|\n)[ \t\u3000]*([一-龥 \u3000]{2,8}?)[ \t\u3000]*\n[ \t\u3000]*[男女][ \t\u3000]*(?=\n|$)/g;
/** 股东、出资人那一列可能写的是公司简称：三个字的、或者头一个字几乎只作姓氏用的才当姓名。 */
const HOLDER_COLUMN = /^(?:股东|出资人|合伙人|发起人|投资人)(?:[（(][^（）()]{1,8}[）)])?(?:名称|姓名|名称或姓名|姓名或名称|姓名[/／]名称|名称[/／]姓名)?$/;
/** 也是平常字、公司简称常拿来开头的姓氏（“金沙江”“易方达”“石桥泵”）：后面两个字得都像名字才当人（D-597）。 */
export const WORDY_SURNAMES = new Set([..."金石康温易施乐全莫华普国安方平万任毛梅高柏汤宝时于向白蓝黄元雷盛明海龙江山泰东南北新大中天和长古成常富田池水阳春夏秋冬米麦花叶林阮艾连通达步包双计凌云银沙满米储青文武仁伍尚智公危解应毕储盖曾农原习桓韶"]);
/** 股东、出资人那一列的一格像不像自然人；分不清的不当人（公司名本来就按原文发，见 D-597）。 */
function holderName(v: string): boolean {
  const given = v.slice(surnameAt(v, 0));
  if (/[科技置商贸投实控集团]/.test(given)) return false;
  return !WORDY_SURNAMES.has(v[0]!) || nameish(given) || SURE_GIVEN.has(given) || LOOSE_GIVEN.has(given);
}
/** 整份材料只出现一次、也没有称呼的，像不像人名：姓平常也作别的字用的，名字得像名字，两个字的不算（“钱转、费预估、云溪、余元”）。 */
const SPOKEN_SURNAMES = new Set([..."钱费余关满时明楼那迟元都门任成和申盖查房计进宁衡丁"]);
export function likelyPerson(v: string): boolean {
  const n = surnameAt(v, 0), given = v.slice(n);
  if (/^(?:总|董|工|律|女士|先生|老师|律师|法官|经理|主任)$/.test(given)) return !SPOKEN_SURNAMES.has(v[0]!);
  if (isPlaceName(v) || /[市县区镇乡村路街号做有转等后前中到去]$/.test(given)) return false;
  return (n > 1 || (!WORDY_SURNAMES.has(v[0]!) && !SPOKEN_SURNAMES.has(v[0]!))) || (given.length === 2 && (nameish(given) || SURE_GIVEN.has(given) || LOOSE_GIVEN.has(given)));
}
/** 分类统计表、货品表里跟着“男、女”的词，不是姓名（“1 成年 男 12 人”“2 高中 女”）。 */
const GROUP_WORDS = new Set("成年 成人 高中 高龄 高职 高管 高级 单人 双人 应届 往届 全省 全市 全国 全体 时薪 时长 常住 农业 未婚 已婚 童鞋 路人 家属 师傅 班长 冬装 夏装 春装 秋装".split(" "));
/** 恰好是平常词、真有不少人叫的姓名：跟着“男、女”的就认（第十轮安全评审）。 */
const WORD_NAMES = new Set("高峰 文静 常青 白雪 江山 黎明 高远 林海 安静 康乐 雷雨 高兴 华丽 江南 雷达 安宁 谷雨 白云 田野 高洁 宁静 马达 金星 方圆 石磊 温馨 关怀 高贵 康健 冷静 任重 夏至 秋实 汪洋 梁栋 路遥 高明 高山 高原 高升 高歌 高阳 高翔 高飞 文明 文雅 文武 安康 安定 安心 安然 康宁 平安 平静 方正 方舟 黄河 黄山 金山 金石 金波 江河 江海 海洋 海涛 海燕 海鸥 白杨 白桦 白鹭 白露 春雨 春晓 严明 严谨 严冬 严肃 明亮 明朗 向阳 向荣 胡杨 柳絮 柳叶 丁香 杜鹃 乐观 乐意 和平 和睦 成功 成长 成才 成龙 元旦 万里 沈阳 洪亮 凌云 凌霄 甘泉 甘霖 温和 雷鸣 雷霆 雷锋 石林 云霞 钱塘 史诗 包容 殷勤 易经 麦冬".split(" "));
export function rosterNames(text: string, out: Set<string>): void {
  // PDF、扫描件读出来的左右几栏，中间只剩空格：“姓名 应少华 樊青 应小满”，后面每一段都形如姓名的，都是（隐私第十三轮 M1）
  for (const m of text.matchAll(/^[ \t\u3000]*(?:姓[ \u3000]*名|名字)[ \u3000]+([^\n]{4,60})$/gm)) {
    const cells = m[1]!.trim().split(/[ \u3000]+/);
    if (cells.length >= 2 && cells.every((v) => rosterName(v) && !LABEL.test(v))) for (const v of cells) out.add(v);
  }
  for (const m of text.matchAll(ROSTER_LINES)) {
    const v = cellName(m[1]!.trim());
    if (v && !isPlaceName(v)) out.add(v);
  }
  for (const m of text.matchAll(ROSTER_SPACED)) {
    const r = readSpaced(text, m.index! + m[0].length);
    if (r && /^[ \t\u3000|]+[男女]/.test(text.slice(r.end, r.end + 8))) out.add(r.name);
  }
  for (const m of text.matchAll(GENDER_STUCK)) {
    const v = nameEndingAt(text, m.index!);
    if (v && (PURE_SURNAMES.has(v[0]!) || nameish(v.slice(surnameAt(v, 0))))) out.add(v);
  }
  for (const m of [...text.matchAll(ROSTER_ROW), ...text.matchAll(ROSTER_STUCK)]) {
    const v = m[1]!;
    const s = surnameAt(v, 0);
    if (!WORD_NAMES.has(v) && (s === 0 || v.length - s < 1 || v.length - s > 2 || COMMON_WORDS.has(v.slice(0, 2)) || !stillLooksLikeName(v))) continue;
    // 同一行有证件号（已经遮成一长段空白）、行首有序号的，恰好是平常词的姓名也认（“1 高峰 男 〔证件号〕”）；没有的只认常见的那些
    if (!GROUP_WORDS.has(v) && (WORD_NAMES.has(v) || (v.length === 2 && !JOB_TAIL.has(v[1]!) && !NOT_NAME_TAIL.has(v[1]!) && (/^\n?[ \t\u3000|]*\d{1,4}(?:[、.．]|[ \t\u3000|])/.test(m[0]) || /^[^\n]{0,24}(?:\u3000{15,}|\d{17}[\dXx])/.test(text.slice(m.index! + m[0].length)))))) {
      out.add(v);
      continue;
    }
    // “成年 男”“高中 女”“应届男”“童装 男”是统计表、货品表
    if (JOB_TAIL.has(v.at(-1)!) || NOT_NAME_TAIL.has(v.at(-1)!) || (wordAt(v, 0) === v && (!GIVEN_CHARS.has(v.at(-1)!) || (v.length === 2 && !PURE_SURNAMES.has(v[0]!))))) continue;
    out.add(v);
  }
}

const NAME_HEAD = /^(?:姓名|员工姓名|人员姓名|职工姓名|股东姓名|联系人|经办人)$/;
/** 一格里只写着一个姓名。 */
export function cellName(v: string): string | null {
  const spaced = readSpaced(v, 0);
  if (spaced?.end === v.length) return spaced.name;
  if (!/^[一-龥]{2,4}$/.test(v)) return null;
  const s = surnameAt(v, 0);
  if (s === 0 || v.length - s < 1 || v.length - s > 2 || COMMON_WORDS.has(v) || COMMON_WORDS.has(v.slice(0, 2)) || NOT_NAME_TAIL.has(v.at(-1)!) || JOB_TAIL.has(v.at(-1)!) || !stillLooksLikeName(v) || !strongGivenOk(v.slice(s))) return null;
  return !PURE_SURNAMES.has(v[0]!) && wordAt(v, 0) === v ? null : v;
}
/**
 * PDF 读出来的花名册（V56，D-592；第七轮安全评审小毛病）：列与列之间只剩空格（“序号 姓名 岗位 工资”），或者一格一行。没有性别列的，10 个人漏 8 个。
 * 表头里要有单独一格“姓名”，下面同样格数的各行取同一格；一格一行的，隔同样的行数取，连着两行以上都像姓名才算。
 */
/**
 * 从第 at 行起每隔 step 行取一个姓名；至少两个才算。中间有一格空着、一个名字认不出的（D-597），往下错开一两行接着找，不就此停下。
 */
function everyNth(lines: readonly string[], at: number, step: number): string[] {
  const found: string[] = [];
  let miss = 0;
  for (let r = at; r < lines.length; r += step) {
    const near = [r, r - 1, r + 1].find((k) => cellName(lines[k] ?? "") !== null);
    if (near === undefined) {
      if (++miss > 2) break;
      continue;
    }
    // 头两个要正好落在这一格上，免得把旁边一列的词当成姓名
    if (near !== r && found.length < 2) return [];
    found.push(cellName(lines[near]!)!);
    miss = 0;
    r = near;
  }
  return found.length >= 2 ? found : [];
}
export function plainRosterNames(text: string, out: Set<string>): void {
  if (!text.includes("姓名") && !/联系人|经办人/.test(text)) return;
  const lines = text.split("\n").map((l) => l.trim());
  // 证件号、电话已经遮成一长段空白，占一格
  const rowOf = (l: string): string[] => l.replace(/\u3000{5,}/g, " ■ ").split(/[ \t\u3000|]+/).filter(Boolean);
  lines.forEach((l, i) => {
    const head = l.split(/[ \t\u3000|]+/).filter(Boolean);
    const col = head.findIndex((c) => NAME_HEAD.test(c));
    if (col < 0) return;
    if (head.length >= 3 && head.every((c) => /^[一-龥A-Za-z（）()/]{1,12}$/.test(c))) {
      let read = 0, off = 0;
      for (let r = i + 1; r < lines.length && off < 8; r++) {
        const row = rowOf(lines[r]!);
        // 折下来的半行、空一格的行跳过，不就此停下
        if (row.length !== head.length) {
          off++;
          continue;
        }
        off = 0;
        const v = cellName(row[col]!) ?? (WORD_NAMES.has(row[col]!) ? row[col]! : null);
        if (v) (out.add(v), read++);
      }
      // 表头写在一行，下面却一格一行
      if (read === 0) for (const v of everyNth(lines, i + 1 + col, head.length)) out.add(v);
    } else if (head.length === 1) {
      let best: string[] = [];
      for (let step = 3; step <= 12; step++) {
        const found = everyNth(lines, i + step, step);
        if (found.length > best.length) best = found;
      }
      for (const v of best) out.add(v);
    }
  });
}
