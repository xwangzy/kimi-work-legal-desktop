/**
 * 写给谁看，就该让谁看得出分量、看得懂（V57 第十轮律师评审，D-948）。
 *
 * - 发给对方的律师函、催告函：两件新案的函都只摆日期，没有一句“您已经违约（侵权）”，合同里明写着的违约金也一个字没提——
 *   对方是算过账才不履行的，函里看不到代价就不会动；
 * - 给委托人看的意见：满篇“口径”“主位”“备位”“敞口”，这是律师之间的话，拿主意的人看不下去。
 *
 * 只认字面，判断交给复核；纯函数。
 */
import type { AmountDoc } from "./amount-check.ts";
import { textsOf } from "./amount-check.ts";
import type { CrossIssue } from "./cross-deliverable-check.ts";
import { isForClient } from "./outbound.ts";

const LETTER = /律师函|催告函|催款函|催收函|警告函/;
const NOT_LETTER = /核对|依据|清单|应对|复核意见|草稿-|回函|复函/;
/** 说出“你违约了、侵权了、逾期了”的一句。只援引责任条款（“应当承担违约责任”“违约方”）不算说。 */
const SAYS_BREACH = /(?:已经?|均已|显已|明显|属于?|构成)(?:严重|根本|重大|持续)?[^。；，、]{0,6}(?:违约(?!金|责任|方)|侵权(?!责任|人)|违反)|构成(?:对)?[^。；，]{0,16}(?:侵害|侵犯)|违反(?:了)?(?:合同|上述|前述|双方|《|第[^，。]{1,6}条(?:的)?约定)|(?:已|已经)?(?:逾期|拖欠|迟延)(?:未|至今|已(?:经)?|达|共|\s*\d+\s*[日天])|至今(?:仍)?(?:未|没有|拒不)|(?:侵犯|侵害)|(?:拖欠|尚欠|仍欠|欠付|欠)[^。；，]{0,14}(?:款|费|金|元)|仍未|逾期(?:付款|支付|交货|交付|履行|还款|归还)|未(?:能)?(?:按照?|依照?|依)[^。；，]{0,12}(?:约定|合同|期限|时间)|未经[^。；，]{0,10}(?:许可|同意|授权)/;
/** 函里确实限期要对方做一件事。只说明程序、只答复情况的函，不谈违约不违约 */
const DEMAND = /(?:请|要求|催告|限|应当?|须)[^。；\n]{0,60}(?:前|内|之日起|立即|即刻)[^。；\n]{0,60}(?:支付|付清|付款|偿还|返还|退还|办理|履行|停止|删除|下架|撤回|注销|交付|移交|恢复|消除|赔偿|改正|腾退|过户)/;
const PENALTY = /违约金|赔偿|滞纳金/;
const NUMBER = /\d[\d,]*(?:\.\d+)?\s*(?:万)?元|[零壹贰叁肆伍陆柒捌玖拾佰仟万]{2,}元/;

/** 讲法条的句子。 */
const LAW_SAYS = /第[零〇一二两三四五六七八九十百千\d]{1,12}条[^。；]{0,14}规定|任何(?:组织|单位)(?:或者|和|、)个人|不得以/;
/** 讲法条的句子里点了对方的名（“依第五百七十七条规定，贵司已构成违约”）：是在说对方，不是抄法条（架构第十一轮 G6）。 */
const TO_YOU = /贵(?:司|方|公司|单位|行|店|院)|你(?:司|方|公司|单位|们)?|对方|被告|被申请人/;
/** 假设、泛指的半句：“如……”“就逾期履行产生的……” */
const SUPPOSED = /(?:^|[，。；：、])(?:(?:如果?|若|倘若?|假如|一旦|任何)[^，。；]*|(?:请|可以?)?(?:就|对于?)[^，。；]*(?:产生|造成|引起)的[^，。；]*)/g;
/** 紧挨着写明是货款、本金的数，不是违约金的数。 */
const OTHER_SUM = /(?:货款|本金|价款|租金|工程款|借款|欠款|服务费|尾款|余款|定金|押金)[^\d。；，违赔]{0,8}\d[\d,]*(?:\.\d+)?\s*万?元|\d[\d,]*(?:\.\d+)?\s*万?元的?(?:货款|本金|价款|租金|工程款|借款|欠款|服务费|尾款|余款)/g;
/** 这一段写没写违约金是多少：同一句里前后都算；同一句没有的只往后看一句，那一句要写着“计、合计、暂计”（架构第十轮 F3）。 */
function penaltyPriced(line: string): boolean {
  const xs = line.split(/(?<=[。；！])/);
  return xs.some((x, i) => PENALTY.test(x) && (NUMBER.test(x.replace(OTHER_SUM, "")) || (NUMBER.test(xs[i + 1] ?? "") && /(?:^|[，、])(?:以上|上述)?(?:暂|共|合|总)?计/.test(xs[i + 1] ?? "") && !/货款|本金|价款/.test(xs[i + 1] ?? ""))));
}

export function weakLetter(docs: readonly AmountDoc[]): CrossIssue[] {
  // 只看我方自己的计算表：核对清单里常写着对方向我方要的违约金
  const others = docs.filter((d) => /计算|明细|测算/.test(d.filename)).flatMap(textsOf).map((x) => x.text);
  return docs.filter((d) => d.kind === "docx" && LETTER.test(d.filename) && !NOT_LETTER.test(d.filename)).flatMap((d): CrossIssue[] => {
    const lines = textsOf(d).map((x) => x.text);
    const text = lines.join("\n");
    if (!DEMAND.test(text)) return [];
    // 抄的法条（“不得以侮辱等方式侵害他人名誉权”）、假设的话（“如贵司逾期付款”“就逾期履行产生的责任”）不算说对方违约（架构第十轮 F5）
    const sentences = lines.flatMap((l) => l.split(/(?<=[。；！])/));
    const silent = !sentences.filter((x) => !LAW_SAYS.test(x) || TO_YOU.test(x)).some((x) => SAYS_BREACH.test(x.replace(SUPPOSED, "")));
    // 计算表、意见里已经算出了违约金，函里一个数都没有
    const priced = others.some((t) => /违约金/.test(t) && NUMBER.test(t) && !/对方|贵方|(?:原告|申请人)(?:主张|要求|请求)/.test(t));
    const free = priced && !lines.some(penaltyPriced);
    if (!silent && !free) return [];
    const why = [silent ? "没有一句直接说对方已经违约（侵权、逾期）" : "", free ? "没有写约定的违约金（赔偿）是多少，而计算表里已经算出来了" : ""].filter(Boolean).join("；");
    return [{
      key: `letter-weak|${d.filename}`,
      filename: d.filename,
      where: "正文",
      text: "",
      problem: `函里${why}：对方读完看不到不履行的代价`,
      fix: `${silent ? "摆完事实以后补一句结论：哪一项义务、到哪天为止没有做、已经构成违约（侵权）。" : ""}${free ? "写明依合同第几条按什么标准算、是多少元；算法有争议的写“依第×条约定”并保留选择其他责任方式的权利，不要整个不提。" : ""}律师在提问里或交代里定过不写的，不改，在最终答复里写一句。我方自己晚了几天、对方没有提过的，只写“经您同意于某日付清”，不替对方算逾期。`,
      // “没有一句说违约”只认字面，认不出的说法总有：只提醒。算好了的违约金一个数没写，才叫改
      must: free,
      judge: true,
    }];
  });
}

const JARGON = /主位|备位|(?<!授信|风险|资金)敞口|(?<!会计|统计|财务|税务)口径|兜底数|抗辩权基础|请求权基础/g;

export function lawyerJargon(docs: readonly AmountDoc[]): CrossIssue[] {
  return docs.filter((d) => d.kind === "docx" && isForClient(d.filename)).flatMap((d): CrossIssue[] => {
    const hits = textsOf(d).flatMap((x) => (x.text.match(JARGON) ?? []).map((w) => ({ w, where: x.where })));
    const words = [...new Set(hits.map((h) => h.w))];
    if (hits.length < 5) return [];
    return [{
      key: `reader-jargon|${d.filename}`,
      filename: d.filename,
      where: hits[0]!.where,
      text: "",
      problem: `这一份是给委托人本人看的，${words.map((w) => `“${w}”`).join("、")}这类律师之间的话用了 ${hits.length} 处，拿主意的人看不下去`,
      fix: "换成平常话：“主位、备位”写成“先要……，要不到再要……”；“口径”写成“按什么算”；“敞口”写成“还可能要付的钱”。要他选的几条路，第一页用一张表并排比（最好、比较稳、最坏各到手或付出多少，每一格和同一个标准比）；算式和条文出处放到后面。",
      must: false,
      judge: true,
    }];
  });
}
