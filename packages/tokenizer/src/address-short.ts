/**
 * 地址的简短写法（V57 第九轮律师评审，D-941）。
 *
 * 财产表里的“云州市梧桐里 8 幢 301 室”换成了代号，录像里说的“梧桐里的房子”原样留着：起草和复核看到的是一个代号和一个没见过的地名，
 * 四处写成“指哪一套房屋，现有材料未能确定”，当事人一眼就知道律师没看材料；路名、小区名也没有遮住。
 * 事项里认出过的地址，别处只写路名、小区名的，一并换成代号；门牌不同名同一条路的，由代号说明写清是哪条路上的哪几处。纯函数。
 */
import type { TokenEntry } from "./index.ts";

const KIND = /(?:路|街|大道|道|巷|弄|里|胡同|坊|小区|花园|公寓|大厦|家园|苑|新村|山庄|华庭|府邸|广场|城|村)$/;
const UNIT = /^(?:号院|号楼|号|弄|栋|幢|座|单元|楼|层|室|户|院|期|之|组|社|队)+/;
/** “该小区”“老花园”：不是名字。 */
const PLAIN = /^(?:该|本|此|其|某|涉案|案涉|上述|前述|所在|同一|附近|周边|整个|老|新|大|小|一|两|三|几|各|每|那|这)?(?:小区|花园|公寓|大厦|家园|广场|村里|城里|这里|那里|哪里|新村|山庄)$/;
/** 后面接着单位、机构名的是另一样东西：“亚太路派出所”“柳荫路支行”。 */
const PLACE_AFTER = /^[^的、，。；：在给由是与和及\s〔（(0-9]{0,6}(?:派出所|支行|分行|分理处|支公司|分公司|公司|门店|分店|店|法庭|法院|检察院|站|小学|中学|学校|医院|幼儿园|街道|办事处|居委会|公园|项目部|市场)|^[^的、，。；：在给由\s〔0-9]{0,12}(?:有限公司|集团|合伙企业|事务所)/;

const bare = (v: string): string => v.replace(/\s+/g, "");

/** 地址里的路名、小区名（去掉乡镇街道、门牌、楼栋）。 */
export function addressStems(value: string): string[] {
  const out: string[] = [];
  const add = (s: string): void => {
    if (s.length >= 3 && s.length <= 12 && KIND.test(s) && !PLAIN.test(s) && !out.includes(s)) out.push(s);
  };
  for (const run of bare(value).split(/[^一-龥A-Za-z]+/)) {
    const s = run.replace(UNIT, "").replace(/^[一-龥]{1,8}?(?:镇|乡|街道)(?=[一-龥]{3})/, "").replace(/[一二三四五六七八九十]{1,3}$/, "");
    const two = /^([一-龥]{2,8}?(?:大道|路|街|巷|胡同))([一-龥]{3,})$/.exec(s);
    if (two) (add(two[1]!), add(two[2]!));
    else add(s);
  }
  return out;
}

/** 路名后面紧跟着的门牌（“澄湖路”+“20号”）；“梧桐里3号楼”的楼号照旧留原文。 */
const DOOR = /^[ \u00a0]?(?:\d{1,5}(?:[ \u00a0]?[-－—–~～][ \u00a0]?\d{1,4})?|[一二三四五六七八九十百零〇]{1,5})[甲乙丙丁]?(?:附\d{1,3})?[ \u00a0]?(?:号院|号(?![楼线])|弄)(?:[之附]\d{1,3})?/;
/** “澄湖路20号前搬走”：20 号是日子。本事项里就有这个门牌的，仍当门牌。 */
const DAY = /^(?:之?前(?![门院厅楼面排台])|以前|之?后(?![门院厅楼面排巷街])|以后|起(?!重)|交(?![界汇叉])|发的|[上下中]午|[早晚]上|当[天晚])/;
/**
 * 文字里出现的已知地址：原样的（没写省市也算），或者只写了路名、小区名的。
 * 路名后面跟着门牌的，连门牌一起换：律师说“改成‘澄湖路20号’”换成了“〔路名的代号〕20号”，稿子里写全的那一处是另一个代号，
 * 复核人看成两个地址，改对了也判“没改好”（V57 第十一轮界面评审必改 1）。
 * “后面是机构名就不换”只管没有门牌的路名（“亚太路派出所”）：有门牌的就是地址，后面写着收件公司、门店的照样换
 * （架构第二十一轮 M1：“寄到澄湖路18号云帆花艺有限公司”整处原文发了出去）。
 */
export function findKnownAddresses(text: string, values: readonly string[], taken: readonly { start: number; end: number }[]): { start: number; end: number; value: string }[] {
  const names = [...new Set(values.flatMap((v) => [...(bare(v).length >= 4 ? [bare(v)] : []), ...addressStems(v)]))].sort((a, b) => b.length - a.length);
  const doors = new Set(values.flatMap((v) => addressStems(v).flatMap((s) => { const at = bare(v).indexOf(s); const d = at < 0 ? null : DOOR.exec(bare(v).slice(at + s.length)); return d ? [s + d[0]] : []; })));
  const out: { start: number; end: number; value: string }[] = [];
  const free = (s: number, e: number): boolean => ![...taken, ...out].some((t) => s < t.end && e > t.start);
  for (const n of names) {
    if (!text.includes(n[0]!)) continue;
    const re = new RegExp(`${[...n].map((c) => c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("[ \\u00a0]?")}${/\d$/.test(n) ? "(?!\\d)" : /号$/.test(n) ? "(?!楼)" : ""}`, "g");
    for (const m of text.matchAll(re)) {
      const after = text.slice(m.index! + m[0].length);
      const found = /\d$/.test(n) ? null : DOOR.exec(after);
      const door = found && (!DAY.test(after.slice(found[0].length)) || doors.has(n + bare(found[0]))) ? found[0] : "";
      const end = m.index! + m[0].length + door.length;
      if (free(m.index!, end) && (door !== "" || /\d/.test(n) || !PLACE_AFTER.test(text.slice(end, end + 14)))) out.push({ start: m.index!, end, value: text.slice(m.index!, end) });
    }
  }
  return out.sort((a, b) => a.start - b.start);
}

/**
 * 只写了路名、小区名的代号，说明它是本事项里哪几处地址所在的那条路、那个小区；写了门牌但省掉镇名、楼栋的，说明它是哪一处的简写
 * （架构第二十一轮 S6：“城关镇建设路12号”和“建设路12号”是两个代号，复核人会看成两个地址）。只写代号，不写原文。
 */
export function addressLegend(entries: readonly TokenEntry[], present: ReadonlySet<string>): string {
  const all = [...new Map(entries.filter((e) => e.category === "address" && present.has(e.token)).map((e) => [e.token, e])).values()];
  const lines: string[] = [];
  for (const e of all) {
    const own = bare(e.value);
    if (lines.length >= 6) continue;
    if (/\d/.test(own)) {
      // 前面多出来的要是镇、街道、小区、楼栋这一类：“大澄湖路18号”和“澄湖路18号”是两条路（架构第二十二轮）
      const full = all.filter((f) => {
        const v = bare(f.value);
        const at = f !== e && v.length > own.length ? v.lastIndexOf(own) : -1;
        return at >= 0 && (at === 0 || /(?:[省市区县旗镇乡村屯庄苑园里坊寓]|街道|小区|社区|新区|开发区|花园|\d|[号栋幢座弄院])$/.test(v.slice(0, at))) && (at + own.length === v.length || /[号弄院]$/.test(own));
      });
      if (full.length > 0) lines.push(`${e.token}是${full.map((f) => f.token).join("、")}的简写，门牌相同，说的是同一个地方`);
      continue;
    }
    const at = all.filter((f) => f !== e && addressStems(f.value).includes(own));
    if (at.length > 0) lines.push(`${e.token}只写了路名或小区名，本事项里在那里的地址有${at.map((f) => f.token).join("、")}${at.length === 1 ? "，多半说的就是它（上下文明显不是的除外）" : "：按上下文看是哪一处"}`);
  }
  return lines.length > 0 ? `【地址代号】${lines.join("；")}。不要写成“指哪一处不明”：那是遮盖地址造成的。\n` : "";
}
