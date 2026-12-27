/**
 * 合同审查意见书的确定性核对（V55 最后一轮真实复验 m38）：
 *
 * - `review-floor`：逐条意见给的底线，和“需客户决定事项”里同一问题的底线是两个数（40% 对 20%）。客户拿到两个底线，不知道按哪个谈；
 * - `review-start`：替换条文改了服务期从哪天起算，合同里写死起止日期的那一条却没有修改意见，照着改完合同里有两个起算日。
 * - `review-tier`：同一条意见在逐条意见、分级表、《问题清单》里级别不一样，客户不知道能不能让；
 * - `review-trade`：列为“可以让”的问题没有写让到哪一步，客户拿去换时没有第二套文字。
 * - `review-redline`：表里写着某一条和客户底线冲突，逐条意见却把它标成可以让（V56 真实任务第三次评分：受让人可以不承接租约，
 *    840 万元装修一分不赔，被放进“可换”，三轮复核都没有发现）；
 * - `review-clause-talk`：要直接替换进合同的条文里写着“首选”“底线”“我方旧厂到期日”，照抄过去对方就看到了底牌。
 *
 * 只给线索，交复核人判断。纯函数；宁可漏报不误报。
 */
import type { AmountDoc } from "./amount-check.ts";
import type { CrossIssue } from "./cross-deliverable-check.ts";
import { typedName } from "./doc-type.ts";
import { GRADE_LABEL, gradeOf, type Grade } from "./grade-words.ts";

const OPINION = /审查意见/;
const ITEM_HEAD = /^问题\s*(\d{1,3})(?!\d)/;

type Bound = { dir: "min" | "max"; n: string; text: string };
/** “至少 40%”“不超过 20%”：方向与数字。 */
const bounds = (t: string): Bound[] =>
  [...t.matchAll(/(至少|不低于|不少于|不超过|不高于|至多|最多)(?:为|保留|留存)?\s*([^。；，、\d]{0,8}?)(\d+(?:\.\d+)?)\s*%/g)].map((m) => ({
    dir: /至少|不低于|不少于/.test(m[1]!) ? "min" : "max",
    n: String(Number(m[3])),
    text: m[0],
  }));

/** “必争为问题2、5、7—9”：分组里的问题号。 */
function groupOf(texts: readonly string[], name: string): number[] {
  const out = new Set<number>();
  for (const t of texts)
    for (const m of t.matchAll(new RegExp(`${name}(?:为|：|:)\\s*问题\\s*([\\d、，,\\s—–~～-]+)`, "g")))
      for (const x of m[1]!.matchAll(/(\d{1,3})(?:\s*[—–~～-]+\s*(\d{1,3}))?/g)) for (let n = Number(x[1]); n <= Math.min(Number(x[2] ?? x[1]), Number(x[1]) + 60); n++) out.add(n);
  return [...out].sort((a, b) => a - b);
}

/** 标题在 where 里（“问题6：付款过于前置 第 2 段”），正文段落里没有标题。 */
const HEAD_TAIL = /\s*第\s*\d+\s*段$/;

export function checkReviewOpinion(docs: readonly AmountDoc[], contracts: readonly string[]): CrossIssue[] {
  const d = docs.find((x) => x.kind === "docx" && OPINION.test(typedName(x)));
  if (!d) return [];
  const items = new Map<number, string[]>();
  const heads = new Map<number, string>();
  const decide: string[] = [];
  for (const p of d.paragraphs ?? []) {
    const head = p.where.replace(HEAD_TAIL, "").trim();
    const no = ITEM_HEAD.exec(head);
    if (no) heads.set(Number(no[1]), head);
    if (no) items.set(Number(no[1]), [...(items.get(Number(no[1])) ?? []), p.text.trim()]);
    else if (/决定事项/.test(head)) decide.push(p.text.trim());
  }
  if (items.size === 0) return [];
  const out: CrossIssue[] = [];

  // 一、决定事项里的底线与逐条意见的底线：只看恰好指向带底线的问题、同方向的数一个都对不上的
  for (const t of decide) {
    const refs = [...t.matchAll(/问题\s*(\d{1,3})/g)].map((m) => Number(m[1]));
    if (refs.length === 0) continue;
    const said = refs.flatMap((n) => items.get(n) ?? []);
    const floors = said.filter((x) => /^建议底线|^底线/.test(x));
    if (floors.length === 0) continue;
    for (const b of bounds(t)) {
      if (b.dir !== "min") continue;
      const there = floors.flatMap(bounds).filter((x) => x.dir === b.dir);
      // 首选、可退让里写过同一个数的，说的可能是那一档
      if (there.length === 0 || said.flatMap(bounds).some((x) => x.dir === b.dir && x.n === b.n)) continue;
      out.push({
        key: `review-floor|${refs[0]}|${b.n}`,
        filename: d.filename,
        where: "需客户决定事项",
        text: t.length > 160 ? `${t.slice(0, 160)}……` : t,
        problem: `这里写“${b.text}”，问题 ${refs.join("、")} 的建议底线写的是“${there.map((x) => x.text).join("、")}”，客户会看到两个底线。`,
        fix: "先定哪一个是底线，两处写成同一个数；说的是不同的事（如只在价格让步时适用）的，写明各自适用的前提。",
        must: true,
        judge: true,
      });
    }
  }

  // 二、改了期限从哪天起算，写死日期的那一条没有出意见
  const quoted = [...items.values()].flat().filter((t) => /^原文/.test(t)).join("\n").replace(/\s/g, "");
  const proposals = [...items.entries()].flatMap(([n, ts]) => ts.filter((t) => /^(?:首选修改|可退让|建议新增|替换)/.test(t)).map((t) => ({ n, t })));
  const seen = new Set<string>();
  for (const c of contracts) {
    for (const m of c.matchAll(/(服务期限?|租赁期限?|租期|许可期限?|合作期限?|合同期限?)[^。；\n]{0,6}自\s*(\d{4}\s*年\s*\d{1,2}\s*月\s*\d{1,2}\s*日)\s*(?:起|至)[^。；\n]{0,40}/g)) {
      const word = m[1]!.replace(/限$/, "");
      const start = m[2]!.replace(/\s/g, "");
      if (seen.has(word + start) || quoted.includes(`自${start}`)) continue;
      const hit = proposals.find(({ t }) => t.split(/[。；\n]/).some((s) => new RegExp(`${word}限?[^。；]{0,16}自(?!\\s*\\d{4})[^。；]{2,24}(?:起算|起计|开始计算)`).test(s)));
      if (!hit) continue;
      seen.add(word + start);
      out.push({
        key: `review-start|${word}|${start}`,
        filename: d.filename,
        where: `问题 ${hit.n}`,
        text: hit.t.length > 160 ? `${hit.t.slice(0, 160)}……` : hit.t,
        problem: `这一条把${word}改成从另一个时点起算，合同里“${m[0].trim()}”却没有修改意见，照着改完合同里有两个起算日。`,
        fix: "给写死日期的那一条也出一条意见，把起止日期改成同一口径；引用这个期限的续期、解除、付款条款一并核对。",
        must: true,
        judge: true,
      });
    }
  }

  // 三、分级只有一套（必须改／尽量争／可以让）：总体意见的分组、分级表、《问题清单》和逐条意见写的是同一级；可以让的写明让到哪一步
  const all = (d.paragraphs ?? []).map((p) => p.text.trim()).filter((t) => gradeOf(t) !== null);
  const at = (nos: readonly number[]): string => nos.map((n) => `问题 ${n}`).join("、");
  const line = (re: RegExp): string => (all.find((t) => re.test(t)) ?? "").slice(0, 160);
  const own = new Map<number, Grade>();
  for (const [n, h] of heads) {
    const g = gradeOf(h) ?? items.get(n)!.slice(0, 3).map((t) => (/^(?:级别|分级|优先级|性质|第)/.test(t) && t.length < 60 ? gradeOf(t) : null)).find((x) => x !== null);
    if (g) own.set(n, g);
  }
  const said: { n: number; g: Grade; where: string; text: string }[] = [];
  for (const [g, name] of [["must", "(?:必须改|必争|不改不宜签)(?:的)?"], ["should", "(?:尽量争|力争)(?:的)?"], ["yield", "(?:可以让|可让|可换)(?:的)?"]] as const) for (const n of groupOf(all, name)) said.push({ n, g, where: "总体意见", text: line(new RegExp(`${name}(?:为|：|:)`)) });
  for (const x of docs)
    for (const r of x.rows ?? []) {
      const cols = (r.columns ?? []).map((c) => String(c ?? "").trim());
      const no = cols.findIndex((c) => /^(?:问题)?序号$/.test(c));
      const lv = cols.findIndex((c) => /^(?:级别|分级|优先级|性质)/.test(c));
      const n = no >= 0 ? Number(String(r.cells[no] ?? "").trim()) : Number.NaN;
      const g = lv >= 0 ? gradeOf(String(r.cells[lv] ?? "")) : null;
      if (Number.isInteger(n) && g) said.push({ n, g, where: x.filename === d.filename ? "分级表" : `《${x.filename}》`, text: r.cells.map(String).join("｜").slice(0, 160) });
    }
  const torn = said.filter((s) => own.has(s.n) && own.get(s.n) !== s.g);
  if (torn.length > 0) {
    const nos = [...new Set(torn.map((s) => s.n))];
    out.push({ key: `review-tier|${nos.join(",")}`, filename: d.filename, where: torn[0]!.where, text: torn[0]!.text, problem: `同一条意见两处级别不一样，客户不知道到底能不能让：${torn.slice(0, 8).map((s) => `问题 ${s.n} 逐条意见写“${GRADE_LABEL[own.get(s.n)!]}”，${s.where}写“${GRADE_LABEL[s.g]}”`).join("；")}。`, fix: "先定能不能让，意见书的逐条意见、分级表和《问题清单》写成同一级。", must: true, judge: true });
  }
  const yields = [...new Set([...[...own].filter(([, g]) => g === "yield").map(([n]) => n), ...said.filter((s) => s.g === "yield").map((s) => s.n)])].sort((x, y) => x - y);
  const bare = yields.filter((n) => own.get(n) !== "must" && items.has(n) && !items.get(n)!.some((x) => /可?退让|接受现稿|让到/.test(x)));
  if (bare.length > 0)
    out.push({ key: `review-trade|${bare.join(",")}`, filename: d.filename, where: "可以让的几条", text: line(/(?:可以让|可换|可让)/), problem: `${at(bare)}列为“可以让”，逐条意见里没有写让到哪一步，客户要拿它换的时候没有第二套文字。`, fix: "逐条写“可退让”的替换文字，接受现稿也行的写“接受现稿”；写错的数、没有上限的责任这类不该拿来换的，改成“必须改”。", must: true, judge: true });
  // 四、表里列为和客户底线冲突的条款，逐条意见里不能标成可以让的
  const clauseNos = (t: string): string[] => [...t.matchAll(/第\s*(\d{1,2}(?:\.\d{1,2})?)\s*条/g)].map((m) => m[1]!);
  const byClause = new Map<string, number[]>();
  for (const [n, h] of heads) for (const c of clauseNos(h)) byClause.set(c, [...(byClause.get(c) ?? []), n]);
  const soft = new Map<number, string>();
  for (const [n, ts] of items) {
    const tag = [heads.get(n) ?? "", ...ts.slice(0, 3)].map((t) => /(?:优先级|分组|性质)[：:]?\s*[^。；）)]{0,8}?(可换|可让|可以让|可谈判|可放弃)[^。；）)]{0,14}/.exec(t)?.[0]).find(Boolean);
    if (tag) soft.set(n, tag);
  }
  for (const n of yields) if (!soft.has(n)) soft.set(n, "列为可以让");
  const clash = new Map<number, string>();
  for (const r of d.rows ?? []) {
    const cells = r.cells.map((c) => String(c ?? ""));
    const state = cells.find((c) => /冲突|未落实|触碰底线|突破底线/.test(c) && !/无冲突|不冲突|没有冲突/.test(c));
    if (!state || !/底线|红线|不可接受/.test([...cells, ...(r.columns ?? []).map(String), r.where].join(" "))) continue;
    for (const c of cells.flatMap(clauseNos)) for (const n of byClause.get(c) ?? []) if (soft.has(n) && !clash.has(n)) clash.set(n, `第 ${c} 条：“${state.slice(0, 40)}”`);
  }
  if (clash.size > 0) {
    const rows = [...clash].slice(0, 6);
    out.push({
      key: `review-redline|${rows.map(([n]) => n).join(",")}`,
      filename: d.filename,
      where: `问题 ${rows[0]![0]}`,
      text: `${heads.get(rows[0]![0]) ?? ""}`.slice(0, 120),
      problem: `和客户底线的对照表里写着这几条与底线冲突，逐条意见却当成可以让的：${rows.map(([n, why]) => `问题 ${n}（${soft.get(n)}）对应${why}`).join("；")}。客户会把底线当成筹码让出去。`,
      fix: "先看这一条不改会让客户损失什么：碰到底线的改成“必须改”，写出首选、退让与底线；确实可以让的，把对照表里的“冲突”改掉并写明为什么。总体意见、分级表和问题清单里的级别一起改。",
      must: true,
      judge: true,
    });
  }

  // 五、要替换进合同的条文只写权利义务：不写档位、我方底牌和删改指令
  const TALK = /(?:首选|退让|底线|必争|可换|必须改|尽量争|可以让)(?:口径|方案|条文|为|是|值)|我方|我司(?!指)|委托人|谈判|筹码|原稿|原条款|招商(?:经理)?微信|内部(?:审批|预算|测算)|(?:设备|财务|生产|采购|销售|工程|行政|人事|法务|安环|技术|运营)部(?:门)?(?:的)?(?:排产|测算|估算|统计|说明|意见|反馈|掌握)|老板|见问题\s*\d|旧厂|原厂房(?:租约|租期)?(?:到期|届满)|(?<=[。；])\s*(?:删除|删去)[“‘「]/;
  // 只看首选条文：可退让、底线本来就常写成“可以让到……”的说明，不是拿去替换的
  const CLAUSE = /^(?:首选修改|首选|建议改为|建议修改为|替换为)[^：:]{0,24}[：:]\s*/;
  const clauseOnly = (t: string): string => t.replace(CLAUSE, "").split(/(?:可?退让|建议底线|谈判梯度|底线|理由|说明|备注)[^：:。；]{0,10}[：:]/)[0]!;
  const talk: { filename: string; where: string; text: string; word: string }[] = [];
  for (const [n, ts] of items) {
    let on = false;
    for (const t of ts) {
      if (CLAUSE.test(t)) on = true;
      else if (/^(?:问题|理由|影响|依据|原文|可?退让|建议底线|底线|谈判|说明|备注)/.test(t)) on = false;
      if (!on) continue;
      const m = TALK.exec(clauseOnly(t));
      if (m) talk.push({ filename: d.filename, where: `问题 ${n}`, text: t.slice(0, 160), word: m[0].trim() });
    }
  }
  for (const x of docs.filter((y) => y.kind === "xlsx"))
    for (const r of x.rows ?? [])
      (r.columns ?? []).forEach((c, i) => {
        const name = String(c ?? "").trim();
        if (!/^(?:首选|建议)修改|^替换文字|^修改为/.test(name)) return;
        const t = String(r.cells[i] ?? "");
        const m = TALK.exec(clauseOnly(t));
        if (m) talk.push({ filename: x.filename, where: `${r.where}“${name}”列`, text: t.slice(0, 160), word: m[0].trim() });
      });
  if (talk.length > 0)
    out.push({
      key: `review-clause-talk|${talk.length}|${talk[0]!.where}`,
      filename: talk[0]!.filename,
      where: talk[0]!.where,
      text: talk[0]!.text,
      problem: `要直接放进合同的条文里夹着写给自己人的话，共 ${talk.length} 处：${talk.slice(0, 10).map((x) => `《${x.filename}》${x.where}写着“${x.word}”`).join("；")}。照抄过去，对方就看到我方的档位、别处场地的到期日或内部安排。`,
      fix: "条文只留双方的权利义务：档位、理由、排期、删改说明移到“问题与影响”，条文里直接写改好以后的样子；一段条文以句号结尾。",
      must: true,
      judge: true,
    });
  return out;
}
