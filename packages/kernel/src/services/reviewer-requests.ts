/**
 * 独立复核的意见写成成果页上的意见（V55 B1a；04 §3.5 对外版门槛④）：自认、事实、数额、引用四类签发前要逐条处置，其余只提示。
 * 复核与回看照旧在任务里做；这里只在任务收尾时把结论落到文书的段落上。
 * 系统改过、回看也在最新版里找到了的，直接归到“已处理”，写明是系统回看认的；律师不放心可以改回没处理（第 56 批：此前每条都要人再点一次，意见写着“已落实”、签发仍按“没处理”数）。
 */
import { forLawyer, problemForLawyer } from "./lawyer-words.ts";
import { NO_CHANGE } from "./brief-check.ts";
import { blockKeysOf, listRequests, matterRequests, addRequest, setRequestStatus, originalBytes, type ArtRow, type PageDeps, type RequestView } from "./doc-page.ts";
import { fixCheck, fullyNamed, itemsOfRun, listedItems, pickedNos } from "./review-items.ts";
import { roundDelta } from "./round-delta.ts";
import { DomainError } from "@zr-legal/domain";
import { projectDocx } from "@zr-legal/docx-engine";
import { LIVE_ARTIFACT } from "./attempt-supersede.ts";
import { handlingOf } from "./reply-handling.ts";

export interface ReviewItemLite {
  no: number;
  level: string;
  where: string;
  problem: string;
  fix: string;
  machine?: boolean;
}

/** 先去掉“不认可”“没有明确否认”“无法确认”“对方已自认”这类说法，再看剩下的是不是在说我方自认。 */
const NOT_OURS =
  /不(?:予|能|得|应)?(?:认可|确认|承认)|(?:未|没有)(?:按[^，。；]{0,12})?(?:明确|直接|落实对?[^，。；]{0,20}的?)?(?:否认|认可|确认)|(?:无法|不能|能够|足以)(?:确认|核实)|(?:对方|原告|申请人|上诉人)(?:已|曾|当庭|在[^，。；]{0,16})?(?:自认|承认|认可)/g;
const SELF_ADMISSION = /自认|承认|认可|既成事实|坐实|默认|(?:直接|被理解为|等于|替[^，。；]{0,6})确认|对[^，。；]{0,30}的确认|肯定(?:口吻|口径|语气|表述|陈述|性)|为前提|采用被否认|写成/;
/** “影响结论、要请人确认，稿子里没写：……不把代付写成本人转账”：说的是还缺一件事实、提醒别这么写，不是稿子已经替我方认了什么（V57 产品负责人第四轮）。 */
const STILL_OPEN = /影响结论[，、]要请人确认|(?:不|别|不要|不得|不能|避免)(?:把|将)[^，。；]{1,20}(?:写成|当成|说成)[^，。；]*/g;
/** 这条意见说的是“没有承认词，但等于替我方自认”（V55 04 §3.4）。复核按要求以“自认：”起头；没照写的按说法认。 */
export const isSelfAdmission = (problem: string): boolean => /^\s*自认\s*[：:]/.test(problem) || SELF_ADMISSION.test(problem.replace(STILL_OPEN, "").replace(NOT_OURS, ""));

export type ReviewerCategory = "admission" | "fact" | "amount" | "citation" | "other";
/** 分类按字面判：拿不准的算“事实”，宁可多请人看一眼。级别为“建议改 / 风险提示”且不涉及四类的归“其他”。 */
export function categoryOf(i: ReviewItemLite): ReviewerCategory {
  const t = `${i.where}${i.problem}`;
  if (i.level !== "risk" && isSelfAdmission(i.problem)) return "admission";
  if (/《[^》]{2,40}》第|第[一二三四五六七八九十百千零〇\d]+条|法条|条号|引用|援引|案号|判例|司法解释/.test(t)) return "citation";
  if (/金额|数额|合计|基数|利率|利息|违约金|复算|算式|计算|\d[\d,，.]*\s*(?:万|亿)?元|大写|小写|比例|税率/.test(t)) return "amount";
  if (/事实|材料|证据|原文|日期|时间|当事人|名称|签订|交付|付款|无出处|没有出处|不一致|矛盾/.test(t) || i.level === "must") return "fact";
  return "other";
}

/** 起草前想到的、只写给律师看的风险：提醒律师，和这份稿子能不能签没有关系，不拦签发（V56 第七轮界面评审 R2，D-599）。 */
const ownRisk = (i: ReviewItemLite): boolean => /只写给律师看|给律师的清单和答复里没有写明/.test(`${i.problem}${i.fix}`);
const sq = (t: string): string => t.replace(/[\s，。、；：,.;:“”"'（）()【】《》]/g, "");
const quotes = (i: ReviewItemLite): string[] => [...`${i.where}\n${i.problem}`.matchAll(/[“「"]([^“”「」"\n]{4,80})[”」"]/g)].map((m) => m[1]!);

/** 一条意见里能认出“说的是哪一处”的东西：引的原话、带单位的数、对方第几项。 */
interface Marks {
  quotes: string[];
  figures: Set<string>;
  item: string | null;
}
const marksOfText = (t: string): Marks => ({
  quotes: [...t.matchAll(/[“「"]([^“”「」"\n]{5,80})[”」"]/g)].map((m) => sq(m[1]!)).filter((x) => x.length >= 5 && !/^\d+$/.test(x)),
  figures: new Set([...t.matchAll(/\d[\d,，]*\.\d{2}\s?(?:万)?元|\d{1,3}(?:[,，]\d{3})+\s?元/g)].map((m) => m[0].replace(/[,，\s]/g, ""))),
  item: /第\s?(\d{1,2})\s?项/.exec(t)?.[1] ?? null,
});
/**
 * 两条意见说的是不是同一处（V56 第七轮界面评审 R2，D-599：同一个漏改的金额、同一句“已另行提交”、同一项承认各列了两遍，律师要点两次）。
 * 引了同一句原话，或者点了同样两个以上的金额，才算；拿不准的分开列。
 */
export function sameSpot(a: string, b: string): boolean {
  // 你交代要写的那几个字，每一轮引法不一样：“冲抵本金”；“无后续变动”、“冲抵本金，无后续变动”、“……后续款项变动：冲抵本金，无后续变动”
  // 说的是同一条（V57 第十一轮界面评审该改 5：一条意见列成了三张卡）
  // 两边都带着“某某：”、又不是同一个的，是两件事：“质量异议：不予认可”和“数量短少：不予认可”（架构第二十一轮 S2）
  const told = (t: string): { of: string; say: string }[] =>
    /交代(?:正文)?要写/.test(t) ? [...t.split(/\n(?:建议|助手说)：/)[0]!.matchAll(/“([^”\n]{4,80})”/g)].map((m) => { const h = /^([^：]{2,30})：(.+)$/.exec(m[1]!); return { of: sq(h?.[1] ?? ""), say: sq(h?.[2] ?? m[1]!) }; }).filter((x) => x.say.length >= 4) : [];
  const [p, q] = [told(a), told(b)];
  const alike = (x: { of: string; say: string }, y: { of: string; say: string }): boolean =>
    x.of && y.of ? (x.of === y.of || x.of.includes(y.of) || y.of.includes(x.of)) && (x.say.includes(y.say) || y.say.includes(x.say)) : (x.say.includes(y.say) || y.say.includes(x.say)) && !/^[\d年月日元]+$/.test(x.say.length < y.say.length ? x.say : y.say);
  if (p.length > 0 && q.length > 0) return p.some((x) => q.some((y) => alike(x, y)));
  const x = marksOfText(a);
  const y = marksOfText(b);
  if (x.item && y.item && x.item !== y.item) return false;
  // “有什么证据”是意见自己的问法，两条都这么写不等于说的同一处（V56 第十轮界面评审：银行流水和律师费发票并成了一条）
  const own = (q: string): boolean => /^(?:有什么证据|依据是什么|凭什么|怎么证明|怎么算的?)[？?]?$/.test(q);
  if (x.quotes.some((q) => !own(q) && y.quotes.some((r) => q === r || (Math.min(q.length, r.length) >= 6 && (q.includes(r) || r.includes(q)))))) return true;
  return [...x.figures].filter((n) => y.figures.has(n)).length >= 2;
}

/**
 * 建议类的意见没有回看：文书里改到了就由代码认出来，不再挡着签发（第十一轮界面评审 V10：引的那句已经是改完后的句子，签发页还写“没处理”）。
 * 认两种：建议里给的那句话，头一版没有、现在有了；或者意见引的原句，头一版有、现在一处都没有了。
 */
export function alreadyChanged(was: string, now: string, quoted: readonly string[], fix: string): boolean {
  const long = (t: readonly string[]): string[] => t.map(sq).filter((x) => x.length >= 8);
  const suggested = long([...fix.matchAll(/[“「"]([^”」"\n]{8,300})[”」"]/g)].map((m) => m[1]!));
  if (suggested.some((x) => now.includes(x) && !was.includes(x))) return true;
  const old = long(quoted).filter((x) => was.includes(x));
  return old.length > 0 && old.every((x) => !now.includes(x));
}

/**
 * 意见说的那句现在的稿子里还有没有。一句都找不到、也没有哪句和它差不多的，才算不在了；只换了几个字的，毛病可能还在，照挂着。
 * 意见本身除了引那句什么都没说的（“联系地址：……20号”），原句变了就没有可处理的了。
 */
export function goneFrom(text: string, now: readonly string[]): boolean {
  const said = text.split(/\n(?:建议|助手说|复核还有一条)：?/)[0]!;
  const qs = [...said.matchAll(/[“「"]([^“”「」"\n]{4,300})[”」"]/g)].map((m) => sq(m[1]!)).filter((x) => x.length >= 8);
  if (qs.length === 0 || qs.some((q) => now.some((t) => t.includes(q)))) return false;
  if (sq(said.replace(/[“「"][^“”「」"\n]{4,300}[”」"]/g, "")).length < 6) return true;
  const pairs = (t: string): string[] => Array.from({ length: Math.max(0, t.length - 1) }, (_, i) => t.slice(i, i + 2));
  return qs.every((q) => { const want = pairs(q); return !now.some((t) => want.filter((w) => t.includes(w)).length / want.length >= 0.6); });
}

/** 一次任务的复核意见落到它交出的 Word 文书上。重复调用不重复写。返回写了几条。 */
export function recordReviewerRequests(deps: PageDeps, run: { run_id: string; matter_id: string; created_by: string }): number {
  const ev = (type: string): any | null => {
    const r = deps.db.get<{ payload: string }>(`SELECT payload FROM run_events WHERE run_id = ? AND type = ? ORDER BY seq DESC LIMIT 1`, [run.run_id, type]);
    return r ? JSON.parse(r.payload) : null;
  };
  const fu = ev("review.followup");
  const asked = (ev("review.completed")?.items ?? []) as ReviewItemLite[];
  // 回看时又提出来、没落实的，编号接在后面，不在第一次那份清单里：意见书上写着“还没改好”的那条，稿子页和签发页都没有（V57 产品负责人第三轮）
  const items = [...asked, ...((fu?.open_items ?? []) as ReviewItemLite[]).filter((i) => !asked.some((x) => x.no === i.no))];
  const left = new Set<number>(fu?.open ?? []);
  const unchecked = new Set<number>(fu?.unknown ?? []);
  // 建议类的没有回看：把助手改没改、为什么不改的说明带上，律师不用自己去《独立复核意见》里对（V57）
  const noteRow = deps.db.get<{ storage_uri: string }>(`SELECT storage_uri FROM artifact_versions WHERE run_id = ? AND matter_id = ? AND kind = 'a1_review_note' AND ${LIVE_ARTIFACT} ORDER BY created_at DESC, version DESC LIMIT 1`, [run.run_id, run.matter_id]);
  const handled = noteRow ? handlingOf(deps.blobs.read(noteRow.storage_uri).toString("utf8")) : new Map<number, string>();
  const arts = deps.db.all<ArtRow>(`SELECT * FROM artifact_versions WHERE run_id = ? AND matter_id = ? AND filename LIKE '%.docx' AND ${LIVE_ARTIFACT} ORDER BY version DESC`, [run.run_id, run.matter_id]);
  // 同一份文件只看最新版
  const latest = [...new Map(arts.map((a) => [a.lineage ?? a.filename, a] as const).reverse()).values()];
  if (latest.length === 0) return 0;
  const docs = latest.map((art) => {
    const blocks = projectDocx(originalBytes(deps, art)).blocks;
    // 这次任务里头一版是什么样：建议类的意见改没改，和它比
    const first = arts.filter((a) => (a.lineage ?? a.filename) === (art.lineage ?? art.filename)).at(-1)!;
    const was = first.artifact_version_id === art.artifact_version_id ? null : projectDocx(originalBytes(deps, first)).blocks.map((b) => sq(b.text)).join("\n");
    return { art, was, keys: blockKeysOf(deps, art).keys, texts: blocks.map((b) => sq(b.text)), size: blocks.reduce((n, b) => n + b.text.length, 0), name: sq(art.filename.replace(/\.docx$/i, "")) };
  });
  const main = [...docs].sort((a, b) => b.size - a.size)[0]!;
  const real = (t: string): string => deps.restore?.(run.matter_id, t).text ?? t;
  const tables = deps.db.all<{ filename: string }>(`SELECT DISTINCT filename FROM artifact_versions WHERE matter_id = ? AND filename LIKE '%.xlsx' AND ${LIVE_ARTIFACT}`, [run.matter_id]).map((x) => sq(x.filename.replace(/\.xlsx$/i, ""))).filter((x) => x.length >= 4);
  const earlier = new Map(docs.map((d) => [d, listRequests(deps, d.art).filter((r) => r.source === "reviewer")] as const));
  // 稿子又交了一版：说的那句早就不在了的旧意见，归到处理过的，不再挂着（V57 第十二轮界面评审该改 5）。
  // 只看当初就在稿子里找到过原句的：“合同写着‘三十日内付款’，函里没有写”，引的话本来就不在，不等于改好了（架构第二十二轮 M1：
  // 三条没动过的“漏写”被归掉两条，签发页也不拦了）
  const chosen = pickedCards(deps, run);
  const places = chosen.size > 0 ? roundDelta({ db: deps.db, blobs: deps.blobs, restore: deps.restore }, run.run_id, run.matter_id).places : [];
  for (const [d, list] of earlier)
    for (const old of list.filter((r) => r.status === "open" && r.quote !== null)) {
      const said = sq(old.quote!);
      const own = d.texts.some((t) => t.includes(said)) ? undefined : chosen.get(old.request_id);
      // 勾了的：原句动过，还要看改法写明的那几样都做到了没有；没做到、没写明的照挂，写明请律师看（架构第二十三轮 M2、第二十四轮 M1）。
      // 一张卡上并着几条的，每一条都看；有没勾的，也不归
      const mine = places.filter((p) => p.filename === d.art.filename);
      const checks = own?.items.map((x) => fixCheck(real(x.fix), quotes({ ...x, where: real(x.where), problem: real(x.problem) }).find((q) => mine.some((p) => sq(p.before).includes(sq(q)))) ?? old.quote!, mine));
      const fixed = own !== undefined && own.all && checks!.every((x) => x === "done");
      const why = !own ? "" : !own.all ? "这一句改过了，同一处还有一条意见你没有勾，请看一眼" : checks!.includes("off") ? "这一句改过了，和意见写的字面不一样，请你看一眼" : checks!.includes("more") && !checks!.includes("untold") ? "这一处改过了，意见还叫改别处，请你看一眼" : "这一句改过了，意见没有写明要改成什么话，系统判断不了，请你看一眼";
      if (own && !fixed) setRequestStatus(deps, run.matter_id, old.request_id, run.created_by, "open", { note: why, artifactVersionId: d.art.artifact_version_id, bySystem: true });
      else if (fixed || goneFrom(old.text, d.texts)) setRequestStatus(deps, run.matter_id, old.request_id, run.created_by, "done", { note: fixed ? "按你勾选的意见改过了" : "说的那句已经不在稿子里", artifactVersionId: d.art.artifact_version_id, bySystem: true });
    }
  const existing = new Set([...earlier.values()].flat().map((r) => r.text));
  /** 这一次写进去的，按文书放：说同一处的并进先写的那一条 */
  const added = new Map<(typeof docs)[number], { text: string; blocks: string[]; quote: string | null; category: ReviewerCategory; recheck: "open" | "unknown" | "done" | null }[]>();
  for (const i of items) {
    const where = sq(real(i.where));
    const qs = quotes({ ...i, where: real(i.where), problem: real(i.problem) });
    const find = (d: (typeof docs)[number]): { key: string; quote: string } | null => {
      for (const q of qs) {
        const k = d.texts.findIndex((t) => t.includes(sq(q)));
        if (k >= 0) return { key: d.keys[k]!, quote: q };
      }
      return null;
    };
    // 说的是哪张表里的哪一格：引的话在函里碰巧也有，也不挂到函上——在函里点“让 AI 改”，改的是表里那一格的话（V57 第十二轮界面评审该改 4）
    // 表名要写在书名号里，或者后面跟着第几行、哪一格：“第二条付款计划第1款”说的是协议，不是《付款计划》那张表（架构第二十二轮）
    if (tables.some((t) => inTable(real(i.where), t)) && !docs.some((d) => where.includes(d.name))) continue;
    const order = [...docs].sort((a, b) => Number(where.includes(b.name)) - Number(where.includes(a.name)) || Number(b === main) - Number(a === main));
    const hit = order.map((d) => ({ d, at: find(d) })).find((x) => x.at) ?? { d: order[0]!, at: null };
    // 只说表格、不说文书的意见留在《独立复核意见》里，不硬挂到文书上
    if (!hit.at && /\.xlsx|计算表|对照表|清单/.test(i.where) && !where.includes(hit.d.name)) continue;
    const recheck = i.level === "must" && fu ? (left.has(i.no) ? "open" : unchecked.has(i.no) || (fu.failed && !fu.unknown) ? "unknown" : "done") : i.level !== "must" && hit.d.was !== null && alreadyChanged(hit.d.was, hit.d.texts.join("\n"), qs, real(i.fix)) ? "done" : null;
    // 结论是“无需修改”的，没有什么要律师处置
    if (NO_CHANGE.test(i.fix.replace(/^(改法|建议|修改建议)[：:]\s*/, ""))) continue;
    const advice = forLawyer(real(i.fix).replace(/^(改法|建议|修改建议)[：:]\s*/, ""));
    const did = recheck === null || recheck === "unknown" ? handled.get(i.no) : undefined;
    // 助手说过怎么处理的，就不再列那段写给助手看的改法
    const text = `${problemForLawyer(real(i.problem))}${did ? `\n助手说：${forLawyer(real(did)).slice(0, 400)}` : advice ? `\n建议：${advice}` : ""}`;
    if (existing.has(text)) continue;
    existing.add(text);
    // 上一版里律师处置过的同一处、那句话也没变：不再问一遍
    const settled = earlier.get(hit.d)!.find((r) => r.status_by !== null && (r.status === "done" || r.status === "declined") && sameSpot(r.text, text));
    if (settled && hit.at && settled.quote === hit.at.quote) continue;
    const list = added.get(hit.d) ?? [];
    added.set(hit.d, list);
    const category = ownRisk(i) ? ("other" as const) : categoryOf(i);
    const same = list.find((x) => (x.category === "other") === (category === "other") && (x.recheck === "done") === (recheck === "done") && sameSpot(x.text, text));
    if (same) {
      same.text = `${same.text}\n复核还有一条说的是同一处：${forLawyer(real(i.problem)).replace(/^（[^（）]{4,40}）/, "").slice(0, 160)}`;
      if (same.blocks.length === 0 && hit.at) Object.assign(same, { blocks: [hit.at.key], quote: hit.at.quote });
      if (recheck === "open") same.recheck = "open";
      continue;
    }
    list.push({ text, blocks: hit.at ? [hit.at.key] : [], quote: hit.at?.quote ?? null, category, recheck });
  }
  let n = 0;
  for (const [d, list] of added) {
    // 还没处置的旧意见，这一次又说到同一处：以新的为准，旧的归到已处理，不让律师对着两条点两次
    for (const old of earlier.get(d)!.filter((r) => r.status !== "done" && r.status !== "declined" && list.some((x) => sameSpot(r.text, x.text))))
      setRequestStatus(deps, run.matter_id, old.request_id, run.created_by, "done", { note: "新一轮复核又说到同一处，看新的那一条", artifactVersionId: d.art.artifact_version_id, bySystem: true });
    for (const x of list) {
      addRequest(deps, d.art, { userId: run.created_by, blocks: x.blocks, text: x.text, quote: x.quote, source: "reviewer", raisedBy: null, raisedName: "独立复核", category: x.category, recheck: x.recheck });
      n++;
    }
  }
  return n;
}

/** 写进文书的复核意见还有几条没处置：任务页写“助手都改过了，还有 2 条等你看”，和签发页同一个数（V57 第五轮界面评审该改 6）。 */
export function openReviewCount(deps: PageDeps, run: { run_id: string; matter_id: string }): number {
  const arts = deps.db.all<ArtRow>(`SELECT * FROM artifact_versions WHERE run_id = ? AND matter_id = ? AND filename LIKE '%.docx' AND ${LIVE_ARTIFACT} ORDER BY version DESC`, [run.run_id, run.matter_id]);
  return [...new Map(arts.map((a) => [a.lineage ?? a.filename, a] as const).reverse()).values()].flatMap((a) => listRequests(deps, a)).filter((q) => q.source === "reviewer" && q.status !== "done" && q.status !== "declined").length;
}

/** 位置里写的是不是这张表：“《核对表》第 3 行”“核对表“状态”格”。 */
const inTable = (where: string, table: string): boolean => {
  const w = where.replace(/[\s，。、；：,.;:“”"'（）()【】]/g, "");
  if (w.includes(`《${table}`) || new RegExp(`${table.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:xlsx|》)`, "i").test(w)) return true;
  const at = w.indexOf(table);
  return at >= 0 && !/第[^第]{0,8}[条款]/.test(w) && /第?[\d一二三四五六七八九十]+行|序号|格|列|工作表|单元格|汇总|合计/.test(w.slice(at + table.length));
};
const bare = (t: string): string => t.replace(/^（[^（）]{4,60}）/, "").slice(0, 160);
const nameOf = (filename: string): string => sq(filename.replace(/\.(?:docx|xlsx)$/i, ""));
/**
 * 写进文书的意见里，说的是任务页这一条的几张。位置里点了名的，只认挂在那一份上的：律师函和解除通知各有一条“落款没有写日期”，
 * 标了一条不用改，另一条也算处理过了（架构第二十二轮、隐私第八轮）。一条点了两份的，两份都算（架构第二十三轮）。
 */
const cardsOf = (deps: PageDeps, matterId: string, item: { where: string; problem: string }, all: readonly RequestView[]): RequestView[] => {
  const real = (t: string): string => deps.restore?.(matterId, t).text ?? t;
  const p = forLawyer(real(item.problem));
  const hits = all.filter((q) => q.source === "reviewer" && (q.text.startsWith(p) || (bare(p).length >= 8 && q.text.includes(bare(p)))));
  if (hits.length === 0) return hits;
  const files = deps.db.all<{ id: string; filename: string }>(`SELECT artifact_version_id AS id, filename FROM artifact_versions WHERE matter_id = ? AND (filename LIKE '%.docx' OR filename LIKE '%.xlsx')`, [matterId]);
  const said = new Set(fullyNamed(real(item.where), files.map((f) => f.filename)).map(nameOf));
  if (said.size === 0) return hits;
  const on = new Map(files.map((f) => [f.id, nameOf(f.filename)]));
  return hits.filter((q) => { const n = on.get(q.artifact_version_id); return n === undefined || said.has(n); });
};
/** 这一轮是照勾选的意见改的：勾了的那几条挂在哪几张卡上。items 是这张卡上勾了的几条；all：卡上的几条都勾了。 */
function pickedCards(deps: PageDeps, run: { run_id: string; matter_id: string }): Map<string, { items: ReviewItemLite[]; all: boolean }> {
  const out = new Map<string, { items: ReviewItemLite[]; all: boolean }>();
  const r = deps.db.get<{ s: string }>(`SELECT input_snapshot AS s FROM runs WHERE run_id = ?`, [run.run_id]);
  const snap = r ? JSON.parse(r.s) : null;
  if (snap?.review_apply !== true || typeof snap.followup_of !== "string") return out;
  const nos = pickedNos(String(snap.goal ?? ""));
  const cards = matterRequests(deps, run.matter_id);
  const on = (itemsOfRun(deps.db, snap.followup_of) ?? []).map((i) => ({ i, on: cardsOf(deps, run.matter_id, i, cards).map((q) => q.request_id) }));
  for (const { i, on: ids } of on)
    if (nos.includes(i.no)) for (const id of ids) out.set(id, { items: [...(out.get(id)?.items ?? []), i], all: on.every((x) => nos.includes(x.i.no) || !x.on.includes(id)) });
  return out;
}
/**
 * 任务页列着的复核意见里，哪几条律师已经处置过（V57 界面评审：处理完了，任务页还挂着能勾）。返回意见的序号。
 * 同一处并成一条写进文书的，各自都算。在哪一轮、哪一份上处置的都算：接着追问时不再列一遍。
 */
export function settledReviewItems(deps: PageDeps, run: { run_id: string; matter_id: string }): number[] {
  const items = itemsOfRun(deps.db, run.run_id) ?? [];
  if (items.length === 0) return [];
  const all = matterRequests(deps, run.matter_id).filter((q) => q.status_by !== null && (q.status === "done" || q.status === "declined"));
  return items.filter((i) => cardsOf(deps, run.matter_id, i, all).length > 0).map((i) => i.no);
}

/**
 * 任务页还列着、又没有挂到任何一份文书上的意见有几条（V57 产品负责人第四轮：早先的任务没有挂这一步，任务页写“1 条没有落实”，
 * 稿子页写“都处理过了”）。旧单不补挂——当时挂在哪一段已经说不准——只在稿子页说还有几条、去哪看。
 */
export function unplacedReviewItems(deps: PageDeps, art: Pick<ArtRow, "run_id" | "matter_id">): number {
  const items = art.run_id ? (listedItems(deps.db, art.run_id) ?? []) : [];
  if (items.length === 0) return 0;
  const all = matterRequests(deps, art.matter_id);
  return items.filter((i) => cardsOf(deps, art.matter_id, i, all).length === 0).length;
}

/**
 * 任务页上标“不用改”（或撤回）。挂在文书上的，改那一张的状态；说表格的、没有挂上去的，在这份文件名下记一条（V57 第十二轮界面评审小项 7：
 * 表格的意见只能勾选让 AI 改，没有“不用改”）。
 */
export function declineReviewItem(deps: PageDeps, run: { run_id: string; matter_id: string }, userId: string, no: number, undo: boolean): void {
  const item = (itemsOfRun(deps.db, run.run_id) ?? []).find((i) => i.no === no);
  if (!item) throw new DomainError("not_found", "找不到这条意见", 404);
  const cards = cardsOf(deps, run.matter_id, item, matterRequests(deps, run.matter_id));
  // 系统自己归掉的（回看认的）不算律师处置过：他点了“不用改”就记成他的决定，不然点了没有反应、一直列着（架构第二十二轮 M2）
  const open = cards.filter((q) => (undo ? q.status === "declined" && q.status_by !== null : q.status_by === null || (q.status !== "done" && q.status !== "declined")));
  for (const q of open) setRequestStatus(deps, run.matter_id, q.request_id, userId, undo ? "open" : "declined");
  if (undo || cards.length > 0) return;
  const real = (t: string): string => deps.restore?.(run.matter_id, t).text ?? t;
  const arts = deps.db.all<ArtRow>(`SELECT * FROM artifact_versions WHERE matter_id = ? AND (filename LIKE '%.xlsx' OR filename LIKE '%.docx') AND ${LIVE_ARTIFACT} ORDER BY (run_id = ?) DESC, created_at DESC, version DESC`, [run.matter_id, run.run_id]);
  const where = sq(real(item.where));
  const art = arts.find((a) => where.includes(sq(a.filename.replace(/\.(?:xlsx|docx)$/i, "")))) ?? arts[0];
  if (!art) throw new DomainError("not_found", "这件任务没有文件，标不了", 404);
  const r = addRequest(deps, art, { userId, blocks: [], text: problemForLawyer(real(item.problem)), source: "reviewer", raisedBy: null, raisedName: "独立复核", category: "other" });
  setRequestStatus(deps, run.matter_id, r.subject_id, userId, "declined");
}
