/**
 * 同一件事在两份成果里写得不一样（V56，D-559）。
 *
 * ① 合同审查：意见书“问题 N”的替换文字与问题清单第 N 行的数对不上。真实任务里助手的对话被整理过一次，意见书重写了、清单没跟着重写，
 *    51 项里十余项数字不同（逾期付款一份写万分之五、一份写万分之三）；复核只指出一部分。律师照哪份谈都会被对方拿另一份顶回来。
 * ② 给律师的清单说某个数“没有写进答辩状”，正文里已经写了：律师以为留了底，其实已经递出去。
 */
import type { AmountDoc } from "./amount-check.ts";
import { cnNumber } from "./deadline-check.ts";
import type { CrossIssue } from "./cross-deliverable-check.ts";
import { MAIN_OUTBOUND } from "./outbound.ts";

/** 阿拉伯数字或整串中文数字（一百二十、一万二千、一亿二千万）；拿不准返回 NaN。 */
function num(s: string): number {
  if (/^\d[\d,]*(?:\.\d+)?$/.test(s)) return Number(s.replace(/,/g, ""));
  let total = 0;
  for (const m of s.matchAll(/([^万亿]*)([万亿]?)/g)) {
    if (!m[0]) continue;
    const v = m[1] ? cnNumber(m[1]) : null;
    if (v === null) return Number.NaN;
    total = m[2] === "亿" ? (total + v) * 100_000_000 : total + v * (m[2] ? 10_000 : 1);
  }
  return total;
}
const CN = "零〇一二两三四五六七八九十百千";
const N = `(\\d[\\d,]*(?:\\.\\d+)?|[${CN}]+)`;

/** 同一家机构的另一个名称。 */
const SAME_BODY: Readonly<Record<string, string>> = {
  上海国际经济贸易仲裁委员会: "上海国际仲裁中心",
  华南国际经济贸易仲裁委员会: "深圳国际仲裁院",
  深圳仲裁委员会: "深圳国际仲裁院",
  北京国际仲裁中心: "北京仲裁委员会",
  北京国际仲裁院: "北京仲裁委员会",
  广州国际仲裁院: "广州仲裁委员会",
};

type Kind = "违约金比率" | "金额" | "争议解决机构";
/** 一段替换文字里的约定数。只收两份各写一个就必然冲突的几类；天数、月数同一条里常有好几个，不比。 */
export function termsOf(text: string): Map<Kind, Map<string, string>> {
  const out = new Map<Kind, Map<string, string>>();
  const put = (k: Kind, v: string, said: string): void => void (out.get(k) ?? out.set(k, new Map()).get(k)!).set(v, said);
  // 括注里的折算（“年化 10.95%”）不是约定的数
  const t = text.replace(/[（(][^（）()]*(?:年化|折合|约合|即每)[^（）()]*[）)]/g, "").replace(/[【】\[\]\s]/g, "");
  // “原约定千分之五过高”“由千分之五降至万分之五”：前一个是改之前的数，不是这份给出的约定
  const old = (m: RegExpMatchArray): boolean => {
    const before = t.slice(Math.max(0, m.index! - 10), m.index!);
    const after = t.slice(m.index! + m[0].length, m.index! + m[0].length + 10);
    return /原(?:先|来|约定|合同|条款|定|为|的|文|是)*[^，。；、]{0,4}$/.test(before) || (/(?:由|从|将)[^，。；、]{0,8}$/.test(before) && /^[^，。；]{0,8}(?:降|调|改|减|提高|增)/.test(after));
  };
  // “不低于日万分之三的部分不再调减”说的是调减到哪里为止，不是约定的比率
  const bound = (m: RegExpMatchArray): boolean => /(?:不?[低高]于|不?超过|不足|以[上下])[^，。；]{0,4}$/.test(t.slice(Math.max(0, m.index! - 10), m.index!)) || /^(?:以[上下内]|的部分)/.test(t.slice(m.index! + m[0].length));
  for (const m of t.matchAll(new RegExp(`(万|千)分之${N}`, "g"))) if (!old(m) && !bound(m) && Number.isFinite(num(m[2]!))) put("违约金比率", String(num(m[2]!) / (m[1] === "万" ? 10_000 : 1_000)), m[0]);
  for (const m of t.matchAll(new RegExp(`(\\d[\\d,]*(?:\\.\\d+)?|[${CN}](?:[${CN}万亿]*[${CN}])?)([万亿])?元`, "g"))) {
    if (old(m)) continue;
    const v = /^\d/.test(m[1]!) ? num(m[1]!) * (m[2] === "亿" ? 100_000_000 : m[2] ? 10_000 : 1) : num(m[1]! + (m[2] ?? ""));
    if (v >= 1_000) put("金额", String(v), m[0]);
  }
  for (const m of t.matchAll(/[一-龥]{2,8}?仲裁(?:委员会|中心|院)/g)) {
    const who = m[0].replace(/^.*(?:提交|申请|选定|选择|约定|同意|向|由|或|至|为|交|到|在|均|应|可)/, "");
    // “原告所在地仲裁委员会”“有管辖权的仲裁机构”没有写是哪一家，不能说和另一份冲突
    if (who.length > 5 && !/所在地|住所地|所在|管辖|当地|约定|相应|上述|该/.test(m[0])) put("争议解决机构", SAME_BODY[who] ?? who, who);
  }
  return out;
}

/** 意见书里每个“问题 N”的替换文字（“建议改为：”“首选修改：”起到下一个小标题）。 */
function wordItems(doc: AmountDoc): Map<number, string> {
  const out = new Map<number, string>();
  let no: number | null = null;
  for (const p of doc.paragraphs ?? []) {
    const t = p.text.trim();
    const head = /^(?:问题|第)\s*(\d{1,3})\s*(?:项)?\s*[｜|：:、.]/.exec(t) ?? /问题\s*(\d{1,3})\s*[｜|]/.exec(p.where);
    if (head) no = Number(head[1]);
    const m = /^(?:建议改为|建议修改为|首选修改|首选|替换文字|修改为)[：:]\s*([\s\S]{10,})/.exec(t);
    if (no !== null && m) out.set(no, `${out.get(no) ?? ""}${m[1]}`);
  }
  return out;
}

/** 问题清单逐行的首选替换文字。 */
function listItems(doc: AmountDoc): Map<number, string> {
  const out = new Map<number, string>();
  for (const r of doc.rows ?? []) {
    const cols = (r.columns ?? []).map((c) => String(c ?? ""));
    const at = cols.findIndex((c) => /^(?:首选|建议)修改|^替换文字|^修改为|^建议改为/.test(c.trim()));
    if (at < 0) continue;
    const no = Number(String(r.cells[0] ?? "").trim());
    const text = String(r.cells[at] ?? "");
    if (Number.isInteger(no) && no > 0 && text.length >= 10) out.set(no, text);
  }
  return out;
}

/** 两段文字的相近程度（二字组 Dice 系数，0～1）。 */
function likeness(a: string, b: string): number {
  const grams = (s: string): Set<string> => {
    const t = s.replace(/[\s，。；：、“”（）()]/g, "");
    const m = new Set<string>();
    for (let i = 0; i < t.length - 1; i++) m.add(t.slice(i, i + 2));
    return m;
  };
  const [x, y] = [grams(a), grams(b)];
  let c = 0;
  for (const g of x) if (y.has(g)) c++;
  return x.size + y.size === 0 ? 1 : (2 * c) / (x.size + y.size);
}

/** 两份各写各的：同一类约定，双方都有对方没有的值。纯函数。 */
export function twinTermIssues(docs: readonly AmountDoc[]): CrossIssue[] {
  const words = docs.filter((d) => d.kind === "docx").map((d) => ({ d, items: wordItems(d) })).filter((x) => x.items.size >= 3);
  const lists = docs.filter((d) => d.kind === "xlsx").map((d) => ({ d, items: listItems(d) })).filter((x) => x.items.size >= 3);
  const out: CrossIssue[] = [];
  for (const w of words)
    for (const l of lists) {
      const rows: string[] = [];
      const versions: number[] = [];
      for (const [no, text] of w.items) {
        const other = l.items.get(no);
        if (!other) continue;
        if (Math.min(text.length, other.length) >= 80 && !/见(?:《?问题)?清单|见附件/.test(text) && likeness(text, other) < 0.72) versions.push(no);
        const [a, b] = [termsOf(text), termsOf(other)];
        for (const [k, va] of a) {
          const vb = b.get(k);
          if (!vb) continue;
          const [onlyA, onlyB] = [[...va].filter(([v]) => !vb.has(v)), [...vb].filter(([v]) => !va.has(v))];
          if (onlyA.length > 0 && onlyB.length > 0) rows.push(`问题 ${no}：意见书写${onlyA.map(([, s]) => `“${s}”`).join("、")}，清单写${onlyB.map(([, s]) => `“${s}”`).join("、")}`);
        }
      }
      if (versions.length > 0)
        out.push({
          key: `twin-versions|${w.d.filename}|${l.d.filename}`,
          filename: w.d.filename,
          where: "各问题的替换文字",
          text: `问题 ${versions[0]}`,
          problem: `同一个问题，意见书和《${l.d.filename}》各写了一段不同的替换条文：问题 ${versions.slice(0, 20).join("、")}。律师不知道该拿哪一段去改合同。`,
          fix: "逐项定下以哪一段为准（回到合同与客户底线核对），两份改成逐字相同；一般、提示类的，意见书只写一句改什么，并写“替换文字见问题清单第 N 项”",
          must: true,
          judge: true,
        });
      if (rows.length === 0) continue;
      out.push({
        key: `twin-terms|${w.d.filename}|${l.d.filename}`,
        filename: w.d.filename,
        where: "各问题的替换文字",
        text: rows[0]!.slice(0, 120),
        problem: `意见书与《${l.d.filename}》对同一个问题给出了两套修改文字，共 ${rows.length} 处数不一样：${rows.slice(0, 20).join("；")}`,
        fix: "逐处定下用哪一个（回到合同与委托核对），两份改成同一个数。成段的替换条款只留在清单里，意见书写改什么、改到什么程度，并写“替换文字见问题清单第 N 项”",
        must: true,
      });
    }
  return out;
}

const NOT_IN = /(?:没有|尚未|未|没)(?:写进|写入|列入|放进|载入|进入)(?:答辩状|代理词|起诉状|上诉状|申请书|答辩书|正文|对外文书)|备位参考[^。；]{0,6}未写入/;
/** 款项的名称：报“写进去了”之前，先看是不是同一笔。 */
const ITEM = /租金|利息|违约金|滞纳金|律师费|运费|保证金|押金|定金|货款|工程款|价款|尾款|首付款|工资|奖金|提成|加班费|报酬|补偿|赔偿|诉讼费|受理费|保全费|鉴定费|维修|装修|物业|水电|服务费|管理费|本金|罚款|差额|余额|抵销|扣款|税/g;
const itemsNear = (t: string, at: number): Set<string> => new Set([...(/[^。；，,\n]*$/.exec(t.slice(0, at))![0] + /^[^。；，,\n]*/.exec(t.slice(at))![0]).matchAll(ITEM)].map((m) => m[0]));
/** 这个数前面写的是哪一笔（“换主播扣款 30,000 元”“第 5 场投流费 30,000 元”）：两边都写了名称、又没有两个字相同的，不是同一笔（V56 真实任务误报）。 */
const nameNear = (t: string, at: number): string => /([一-龥]{2,8}(?:费|款|金|息|酬|价|资|税|额|损失|抵销))[^一-龥。；\n]{0,6}(?:为|是|计|约|共|合计)?\s*$/.exec(t.slice(Math.max(0, at - 24), at))?.[1] ?? "";
const differs = (a: string, b: string): boolean => a !== "" && b !== "" && ![...a].some((_, i) => i + 2 <= a.length && b.includes(a.slice(i, i + 2)));
/** 0 不是同一笔；1 看不出是哪一笔；2 是同一笔。 */
function sameItem(cell: string, at: number, body: string, raw: string): 0 | 1 | 2 {
  const mine = itemsNear(cell, at);
  let best: 0 | 1 | 2 = 0;
  for (const m of body.matchAll(new RegExp(`(?<![\\d.])${raw.replace(".", "\\.").replace("万", "\\s*万")}(?![\\d.])`, "g"))) {
    const theirs = itemsNear(body, m.index!);
    if (differs(nameNear(cell, at), nameNear(body, m.index!))) continue;
    if ([...mine].some((x) => theirs.has(x))) return 2;
    if (mine.size === 0 || theirs.size === 0) best = 1;
  }
  return best;
}
/** 清单说没写进正文的数，正文里写着。纯函数。 */
export function saidNotInBody(docs: readonly AmountDoc[]): CrossIssue[] {
  const bodies = docs.filter((d) => d.kind === "docx" && MAIN_OUTBOUND(d.filename) && !/说明/.test(d.filename)).map((d) => ({ d, text: [...(d.paragraphs ?? []).map((p) => p.text), ...(d.rows ?? []).map((r) => r.cells.join(" "))].join("\n").replace(/[,，](?=\d{3})/g, "") }));
  if (bodies.length === 0) return [];
  const out: CrossIssue[] = [];
  for (const d of docs.filter((x) => x.kind === "xlsx"))
    for (const r of d.rows ?? [])
      r.cells.forEach((c, i) => {
        const cell = String(c ?? "");
        for (const s of cell.split(/(?<=[。；\n])/)) {
          if (!NOT_IN.test(s)) continue;
          // 说的是这一句里的数；“以下……均未写入”的，看到本格结尾
          const scope = /以下|下列/.test(s) ? cell.slice(cell.indexOf(s)) : s;
          const hit = [...scope.matchAll(/(\d[\d,]*(?:\.\d+)?)\s*(万)?元/g)]
            .filter((m) => !/已(?:经)?写|不在此列|除外/.test(/[^。；\n]*$/.exec(scope.slice(0, m.index!))![0].split(/[，,]/).at(-1)! + /^[^。；，,\n]*/.exec(scope.slice(m.index!))![0]))
            .map((m) => {
              const raw = m[1]!.replace(/,/g, "") + (m[2] ?? "");
              return { said: m[0], raw, sure: raw.length < 4 ? 0 : Math.max(...bodies.map((b) => sameItem(scope, m.index!, b.text, raw))) };
            })
            .filter((x) => x.sure > 0);
          if (hit.length === 0) continue;
          const col = String(r.columns?.[i] ?? "").trim();
          out.push({
            key: `said-not-in-body|${d.filename}|${r.where}|${hit.map((h) => h.raw).join(",")}`,
            filename: d.filename,
            where: `${r.where}${col ? `“${col}”列` : ""}`,
            text: s.trim().slice(0, 120),
            problem: `这一格说没有写进对外文书，但《${bodies[0]!.d.filename}》里已经写着 ${[...new Set(hit.map((h) => h.said))].slice(0, 5).join("、")}`,
            fix: "看正文该不该写：该写的，把这一格改成“正文已写入”并写明在哪一段；不该写的，从正文拿掉",
            // 数字一样、款项名称也对得上的才算必改；看不出是哪一笔的交人看
            ...(hit.some((h) => h.sure === 2) ? { must: true } : { must: false, judge: true }),
          });
          return;
        }
      });
  return out;
}

export const checkTwinTexts = (docs: readonly AmountDoc[]): CrossIssue[] => [...twinTermIssues(docs), ...saidNotInBody(docs)];
