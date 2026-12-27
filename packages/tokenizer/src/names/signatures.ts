/** 落款、签名、出庭人员栏与文件名里的姓名。 */
import { surnameAt } from "../surnames.ts";
import { isPlaceName } from "../variants.ts";
import { wordAt, spansEnd } from "../word-bound.ts";
import { PURE_SURNAMES, nameish, SURE_GIVEN, PREP_SURNAMES, stillLooksLikeName } from "./evidence.ts";
import { cellName, WORDY_SURNAMES } from "./rosters.ts";
import { GIVEN_CHARS, COMMON_WORDS, FUNCTION_SURNAMES, BOUNDARY, FUNCTION_BEFORE, partyLabelEndsAt, givenOk, strongGivenOk } from "./words.ts";
import { JOB_AMBIGUOUS_SURNAMES, jobNameAt } from "./jobs.ts";
import { NICK_EXCLUDE, nicknameSurname } from "./nicknames.ts";
import { ROLE_START, TITLE_PAREN_CUE, NOT_NAME_TAIL } from "./headers.ts";
import { GAP } from "./read.ts";

/** “与王国民的聊天记录”“和李素芬的通话录音”；“由于建国主持”。 */
const CHAT_WITH = /(?:与|和|同|跟)([一-龥]{2,4}|[一-龥][ \u00a0\u3000]{1,2}[一-龥]{1,2})的(?=微信|聊天|通话|短信|录音|对话|往来|沟通|邮件|谈话)/g;
const BY_PREP_NAME = /由([于向][一-龥]{2})(?=主持|负责(?!人)|签收|经办|代收|签字|记录|保管|担任|起草|送达)/g;
/** 班主任、房管局、农民工、班组长：是一类人、一个部门，不是姓名。 */
export const plainNoun = (v: string): boolean =>
  surnameAt(v, 0) === 1 && !PURE_SURNAMES.has(v[0]!) && !nameish(v.slice(1)) && !SURE_GIVEN.has(v.slice(1)) && (wordAt(v, 0) !== "" || /(?:[委局办厂院队组部科]|[一-龥][工管长任客总员者]|师傅|师父)$/.test(v));
export function chatWithNames(text: string, out: Set<string>): void {
  for (const m of text.matchAll(CHAT_WITH)) {
    const v = cellName(m[1]!);
    if (v && plainNoun(v)) continue;
    if (v && (PURE_SURNAMES.has(v[0]!) || PREP_SURNAMES.has(v[0]!) || GIVEN_CHARS.has(v.at(-1)!))) out.add(v);
  }
  for (const m of text.matchAll(BY_PREP_NAME)) if (SURE_GIVEN.has(m[1]!.slice(1))) out.add(m[1]!);
}

/**
 * 单独一行“某某人：某某某”（V56，D-597；第八轮安全评审 M5）：称呼列不完，落款都是这个样子。后面这一格整个像姓名才认。
 */
const SIGN_OFF = /(?:^|\n)[ \t\u3000]*[一-龥]{0,8}(?:人|者|员|代表|经理|厂长|店长|队长|主任)[ \t\u3000]*(?:[（(][^（）()\n]{0,12}[）)])?[ \t\u3000]*[：:][ \t\u3000]*([一-龥][一-龥 \u00a0\u3000]{1,9})(?=[ \t\u3000]*(?:\n|$)|[ \t\u3000]{2,}[一-龥]{2,}(?!人：))/g;
export function signOffNames(text: string, out: Set<string>): void {
  for (const m of text.matchAll(SIGN_OFF)) {
    const v = cellName(m[1]!.trim());
    if (v && !plainNoun(v)) out.add(v);
  }
}

/** 落款只写着名字、下一行是日期的（“　　　张伟⏎2024年3月1日”）。 */
const BARE_SIGN = /\n[ \t\u3000]*([一-龥][一-龥 \u00a0\u3000]{1,6})[ \t\u3000]*\n+[ \t\u3000]*(?:(?:19|20)\d{2}|[二一][〇零一二三四五六七八九]{3})\s?年\s?[\d一二三四五六七八九十]{1,2}\s?月/g;
export function bareSignatures(text: string, out: Set<string>): void {
  for (const m of `\n${text}`.matchAll(BARE_SIGN)) {
    const v = cellName(m[1]!.trim());
    if (v && !isPlaceName(v) && (PURE_SURNAMES.has(v[0]!) || nameish(v.slice(surnameAt(v, 0))))) out.add(v);
  }
}

/**
 * 裁判文书落款，职务和姓名连着写、独占一行（V57，真实扫描件量化）：“审判长柯芸芸”“书记员祁云舟”。识别出来的版面不留两者之间的空，
 * 而这几个职务在别处要求有冒号或空白才读姓名（“审判员应当……”），整页的合议庭成员一个没换。只认整行就这几个字的。
 */
const COURT_LINE = /(?:^|\n)[ \t\u3000]*(?:代理审判员|人民陪审员|首席仲裁员|审判长|审判员|陪审员|代书记员|书记员|仲裁员|执行员|执行长)([一-龥]{2,4})[ \t\u3000]*(?=\r?\n|$)/g;
/**
 * 签字处冒号后面的两三个字就是名字，不管像不像姓（V57）：手写签名常被认错字（“代理人签字：营禾”），姓对不上名册也是那个人的签名。
 * 同意、属实、日期、签章这类填在签字处的平常词除外。
 */
const SIGN_LABEL = /(?:签字|签名|签章|签署)(?:[（(][^（）()\n]{1,8}[）)])?[ \t\u3000]*[：:][ \t\u3000]*([一-龥]{2,3})(?=[ \t\u3000]*(?:\||\r?\n|$|[（(]|日期))/g;
/** “姓名：梁禾”“姓名：时禾”：栏目写明了是姓名，姓氏后面什么字都认。 */
const NAME_LABEL = /(?:^|[^一-龥])姓[ \t\u3000]*名[ \t\u3000]*[：:][ \t\u3000]*([一-龥]{2,3})(?=[ \t\u3000]*(?:\||\r?\n|$|[（(，,；;]|日期|职务|职位|性别|身份|电话))/g;
/** “领导顾总当场表了态”：称呼前面写着是谁，姓什么不必另有出处。 */
const BOSS = /(?:领导|老板|负责人|高管|客户|东家)([一-龥]总)(?![监额结体共计部局包装编之裁统理会])/g;
/** “审批权限为王禾董事”“由李强监事签字”。 */
const FOR_TITLE = /[为由经报请](?=[一-龥]{2,3}(?:董事|监事)(?![会长]))/g;
const SIGN_WORD = /^(?:同意|属实|无误|情况|日期|盖章|公章|签章|签字|签名|无|见|已|未|年月|代理|甲方|乙方|丙方|双方|单位|公司|个人|本人|电话|地址|联系)/;
export function signedNames(text: string, out: Set<string>): void {
  for (const m of text.matchAll(COURT_LINE)) {
    const v = cellName(m[1]!);
    if (v) out.add(v);
  }
  for (const m of text.matchAll(SIGN_LABEL)) {
    const v = m[1]!;
    if (!SIGN_WORD.test(v) && !COMMON_WORDS.has(v) && (cellName(v) !== null || wordAt(v, 0) === "")) out.add(v);
  }
  for (const m of text.matchAll(NAME_LABEL)) {
    const v = m[1]!;
    if (surnameAt(v, 0) > 0 && !SIGN_WORD.test(v) && !COMMON_WORDS.has(v) && stillLooksLikeName(v)) out.add(v);
  }
  for (const m of text.matchAll(BOSS)) if (surnameAt(m[1]!, 0) === 1 && !JOB_AMBIGUOUS_SURNAMES.has(m[1]![0]!) && !FUNCTION_SURNAMES.has(m[1]![0]!) && !NICK_EXCLUDE.has(m[1]!)) out.add(m[1]!);
  for (const m of text.matchAll(FOR_TITLE)) {
    const name = jobNameAt(text, m.index! + 1, false, "rule", ["董事", "监事"]);
    if (name && /^[董监]事/.test(text.slice(m.index! + 1 + name.length))) out.add(name);
  }
}

/**
 * 并列的前一个（V57）：“（张禾、胡听雨已确认）”只有后一个接着“已确认”，前一个没有别的依据。认出后一个之后往前看：
 * 顿号前面到标点、行首为止整段就是一个姓名的才认。
 */
export function namesListedBefore(text: string, out: Set<string>): void {
  const queue = [...out].filter((n) => nicknameSurname(n) === null && stillLooksLikeName(n));
  while (queue.length > 0) {
    const n = queue.pop()!;
    for (let i = text.indexOf(n); i >= 0; i = text.indexOf(n, i + 1)) {
      const m = /(?:^|[，。；：:、（(\n|“"\s])([一-龥]{2,4})、$/.exec(text.slice(Math.max(0, i - 6), i));
      const v = m ? cellName(m[1]!) : null;
      if (!v || out.has(v) || ROLE_START.test(v) || (!PURE_SURNAMES.has(v[0]!) && !nameish(v.slice(surnameAt(v, 0)))) || plainNoun(v) || isPlaceName(v)) continue;
      out.add(v);
      queue.push(v);
    }
  }
}

/** 落款里连称呼也隔开写的：“审　判　长　　王　磊”“书 记 员 赵静”。 */
const SPREAD_ROLE = new RegExp(`(?:^|\\n)${GAP}*(?:${["代理审判员", "人民陪审员", "首席仲裁员", "审判长", "审判员", "陪审员", "书记员", "法官助理", "仲裁员", "执行员", "公证员", "委托代理人", "法定代表人", "代理人"].map((w) => [...w].join(`${GAP}+`)).join("|")})${GAP}*[：:]?${GAP}*(?=([一-龥][一-龥 \\u00a0\\u3000]{1,9})(?:\\n|$))`, "g");
export function spreadRoleNames(text: string, out: Set<string>): void {
  for (const m of text.matchAll(SPREAD_ROLE)) {
    const v = cellName(m[1]!.trim());
    if (v) out.add(v);
  }
}

/** 文件名里常见的文书、材料名目。 */
const FILE_KIND = /^(?:的)?(?:个人|本人|微信|银行|离婚|买卖|劳动|租赁|借款|房屋|服务|委托|授权|情况|工资|聊天|转账|通话|询问|谈话|证人|离职|辞职|入职|考勤|社保|送货|身份|户口|结婚|医疗|住院|伤残|工伤){0,3}(?:合同|协议|书|证|证件|证言|证明|记录|笔录|流水|表|条|单|说明|材料|资料|简历|档案|病历|录音|视频|照片|截图|复印件|扫描件|原件|函|信|票|状|意见|声明|承诺|借条|欠条|收条|身份证)(?:复印件|扫描件|原件|照片|正反面)?(?:[（(].*)?$/;
const FILE_RE = /([^\s《》“”"'<>|/\\：:，,；;。](?:[^\s《》“”"'<>|/\\：:，,；;。]| (?! )){1,60})\.(?:docx?|pdf|txt|xlsx?|csv|jpe?g|png|md|eml|msg|pptx?|wps|et|zip|m4a|mp3|mp4)(?![A-Za-z0-9])/gi;
/** 三个字的文件名里，末字是这些的是文书、款项、物件（“花名册”“公积金”“施工图”“石膏板”），不是姓名（D-597）。 */
/** 后面紧接着个人证件的（“安子墨身份证复印件.pdf”），前面就是一个人。 */
const FILE_ID = /^(?:的)?(?:居民)?(?:身份证|户口[本簿]|护照|驾驶证|结婚证|离婚证|银行卡)/;
const FILE_TAIL = new Set([..."册单表图证款金函页品卡工板房书名员据票件稿版本集录帐账费税簿料物器机泵阀管线见"]);
/**
 * 文件名里写着的姓名（V56，D-592、D-597）：“李素芬.txt”“禚子墨身份证复印件.pdf”“张三与李四买卖合同.docx”。材料正文里没有的，原先照原样发出，也没有提示。
 * sure：姓氏少见或两个字都常作名字的，当姓名全案替换；其余只在文件名这一处换——单凭文件名就全案替换，一份“花名册.xlsx”会把所有材料里的“花名册”换成代号。
 */
export function fileNameNames(text: string): { value: string; start: number; end: number; sure: boolean }[] {
  const out: { value: string; start: number; end: number; sure: boolean }[] = [];
  FILE_RE.lastIndex = 0;
  for (const m of text.matchAll(FILE_RE)) {
    for (const seg of m[1]!.matchAll(/(?:(?![-_—–.+&、（）()【】\[\]\s\d与诉]).)+/g)) {
      const role = /^(?:证人|原告|被告|员工|申请人|被申请人|借款人|出借人|当事人|客户|股东|法人|附件|证据)/.exec(seg[0])?.[0] ?? "";
      const part = seg[0].slice(role.length);
      const s = surnameAt(part, 0);
      if (s === 0) continue;
      const add = (v: string): void => {
        const given = v.slice(s);
        const known = nameish(given) || SURE_GIVEN.has(given);
        const plain = !PURE_SURNAMES.has(v[0]!) && !known;
        if (plain && !(FILE_ID.test(part.slice(v.length)) && !COMMON_WORDS.has(v.slice(0, 2))) && (wordAt(part, 0) !== "" || (WORDY_SURNAMES.has(v[0]!) && wordAt(given, 0) === given))) return;
        if (!known && FILE_TAIL.has(v.at(-1)!) && !(PURE_SURNAMES.has(v[0]!) && /[金书本]$/.test(v))) return;
        const start = m.index! + seg.index! + role.length;
        out.push({ value: v, start, end: start + v.length, sure: v.length >= 3 || PURE_SURNAMES.has(v[0]!) || role !== "" ? known || !WORDY_SURNAMES.has(v[0]!) : false });
      };
      const whole = cellName(part);
      if (whole) {
        if (part.length >= 3 || PURE_SURNAMES.has(part[0]!) || role !== "" || nameish(part.slice(s))) add(whole);
        continue;
      }
      for (const n of [s + 2, s + 1]) {
        const v = cellName(part.slice(0, n));
        if (!v || !FILE_KIND.test(part.slice(n)) || spansEnd(part, 1, n)) continue;
        if (n === s + 1 && !GIVEN_CHARS.has(v.at(-1)!) && !PURE_SURNAMES.has(v[0]!)) continue;
        add(v);
        break;
      }
    }
  }
  return out;
}

export function titleParenNames(text: string, out: Set<string>): void {
  TITLE_PAREN_CUE.lastIndex = 0;
  for (const m of text.matchAll(TITLE_PAREN_CUE)) {
    const k = m.index!;
    for (const len of [4, 3, 2]) {
      const j = k - len;
      if (j < 0) continue;
      const before = j === 0 ? "" : text[j - 1]!;
      // 当事方称谓之后直接写姓名再接言语动词（“转让方方明表示同意”“受让方方晓东签字确认”）：称谓等同边界（第 58 批 D-236）
      if (before !== "" && !BOUNDARY.test(before) && !FUNCTION_BEFORE.has(before) && !partyLabelEndsAt(text, j)) continue;
      const s = surnameAt(text, j);
      if (s === 0 || len - s < 1 || len - s > 2) continue;
      if (s === 1 && FUNCTION_BEFORE.has(text[j]!) && surnameAt(text, j + 1) > 0) continue;
      const given = text.slice(j + s, k);
      if (!(givenOk(given) || strongGivenOk(given)) || NOT_NAME_TAIL.has(given.at(-1) ?? "")) continue;
      if (COMMON_WORDS.has(text.slice(j, j + 2))) continue;
      out.add(text.slice(j, k));
      break;
    }
  }
}
