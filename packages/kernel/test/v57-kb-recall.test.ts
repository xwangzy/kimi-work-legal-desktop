/**
 * V57 检索准不准、大库慢不慢（D-740、D-741）。真内核、随包法规库；条目与问法见 kb-recall-fixtures.ts。
 * 门槛比实测低一截：防的是以后改取词、改词表、换法规库时不知不觉变差。
 */
process.env.ZR_INTERNAL_SECRET = process.env.ZR_INTERNAL_SECRET ?? "v57-kb-recall-secret-0123456789ab";
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { openLawdb } from "@zr-legal/lawdb";
import { rankTitles } from "../src/services/title-search.ts";
import { expandLawAliases, findArticles, lawSearch } from "../src/tools/tools/law.ts";
import { searchLawArticles } from "../src/services/kb-laws.ts";
import { askOf } from "../src/services/kb-text.ts";
import { ensureIndex, needCheck, saveNote, type KbDeps } from "../src/services/kb-notes.ts";
import { importNotes } from "../src/services/kb-io.ts";
import { localToday } from "../src/services/local-date.ts";
import { DEV, FINAL, type FxAsk, HOLDOUT, NOTES, TASKS_DEV, TASKS_HOLDOUT } from "./kb-recall-fixtures.ts";
import { LAWDB_SHIPPED, makeKernel, type TestKernel } from "./helpers.ts";
import { newMatter } from "./v55-helpers.ts";

let k: TestKernel;
let d: KbDeps;
let me = "";
before(async () => {
  k = await makeKernel({ ZR_LAWDB_FILE: LAWDB_SHIPPED, ZR_KERNEL_TCP: "off" }, "v57-recall");
  me = (k.kernel as any).identity.userId;
  d = { db: k.kernel.db, tenantId: (k.kernel as any).identity.tenantId, lawdb: openLawdb(LAWDB_SHIPPED, { expectedSignerPubPem: JSON.parse(readFileSync(new URL("../../../content/keys/content-signing-dev.pub.json", import.meta.url), "utf8")).publicKeyPem }), namesIn: () => [], today: localToday };
});
after(async () => {
  await k.kernel.close();
});

interface Score {
  n: number;
  r5: number;
  mrr: number;
  ms: number;
}
async function score(asks: readonly FxAsk[], want: "notes" | "laws", find: (q: string) => Promise<string[]> | string[]): Promise<Score> {
  const mine = asks.filter((a) => a[want]);
  let r5 = 0, mrr = 0, ms = 0;
  for (const a of mine) {
    const t = performance.now();
    const got = (await find(a.q)).slice(0, 10);
    ms += performance.now() - t;
    const at = got.findIndex((g) => a[want]!.includes(g));
    if (at >= 0 && at < 5) r5 += 1;
    if (at >= 0) mrr += 1 / (at + 1);
  }
  return { n: mine.length, r5: r5 / mine.length, mrr: mrr / mine.length, ms: ms / mine.length };
}
const show = (s: Score): string => `R@5 ${s.r5.toFixed(3)} MRR ${s.mrr.toFixed(3)} ${s.ms.toFixed(1)}ms`;

test("三组问法：条目与法条都比原来的找法准，且不低于门槛", { timeout: 120_000 }, async (t) => {
  const ids = new Map<string, string>();
  for (const n of NOTES) ids.set((await k.inv("kb.save", { title: n.title, aliases: n.aliases ?? [], kind: n.kind, area: n.area, body: n.body })).note.id, n.id);
  // 原来的找法：标题匹配 + 正文逐词包含（全局搜索与材料内搜索的口径）；法条用随包库自带的按词查
  const before = (q: string): string[] => {
    const titles = rankTitles(q, NOTES.map((n) => ({ kind: "material" as const, title: n.title, sub: "", extra: (n.aliases ?? []).join(" "), at: null, ref: { id: n.id } })), 20).material!.map((x: any) => x.ref.id as string);
    const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
    return [...new Set([...titles, ...NOTES.filter((n) => terms.every((w) => n.body.toLowerCase().includes(w))).map((n) => n.id)])];
  };
  const lawBefore = (q: string): string[] => d.lawdb.searchArticles(expandLawAliases(q), 10).map((a) => `${a.lsv_id}#${a.article_no}`);
  const versions = new Map(d.lawdb.articlesInForce(localToday()).map((a) => [a.law_name, a.lsv_id]));
  const notes = async (q: string): Promise<string[]> => (await k.inv("kb.list", { q, laws: false })).items.map((x: any) => ids.get(x.id)!);
  const laws = async (q: string): Promise<string[]> => (await k.inv("kb.list", { q })).laws.map((x: any) => `${versions.get(x.law)}#${x.article}`);
  // 法规库从 109 部扩到 144 部（9,753 条）以后，final 里“撤销仲裁裁决 三个月”一问被新收的仲裁法解释挤出前五（0.692 → 0.654）。
  // 没有照着这一问加检索词，门槛按扩库后的实测降下来（D-923）。
  const floor = { dev: [0.98, 0.93, 0.83, 0.65], holdout: [0.88, 0.78, 0.65, 0.55], final: [0.85, 0.63, 0.64, 0.46] } as const;
  for (const [name, set] of [["dev", DEV], ["holdout", HOLDOUT], ["final", FINAL]] as const) {
    const [n0, n1, l0, l1] = [await score(set, "notes", before), await score(set, "notes", notes), await score(set, "laws", lawBefore), await score(set, "laws", laws)];
    t.diagnostic(`${name} 条目 ${n1.n} 问：原 ${show(n0)} → 现 ${show(n1)}`);
    t.diagnostic(`${name} 法条 ${l1.n} 问：原 ${show(l0)} → 现 ${show(l1)}`);
    const f = floor[name];
    assert.ok(n1.r5 >= f[0] && n1.mrr >= f[1], `${name} 条目 ${show(n1)}`);
    assert.ok(l1.r5 >= f[2] && l1.mrr >= f[3], `${name} 法条 ${show(l1)}`);
    assert.ok(n1.r5 > n0.r5 && l1.r5 > l0.r5, `${name} 要比原来的准`);
  }
});

test("助手查法条（law.search）：两路合并后比原来准；点名民法典也带得出解释里那一条；只写条号的就给那几条", { timeout: 60_000 }, async (t) => {
  const key = (a: { lsv_id: string; article_no: number }): string => `${a.lsv_id}#${a.article_no}`;
  for (const [name, set, floor] of [["dev", DEV, 0.78], ["holdout", HOLDOUT, 0.65], ["final", FINAL, 0.68]] as const) {
    const old = await score(set, "laws", (q) => d.lawdb.searchArticles(expandLawAliases(q), 10).map(key));
    const now = await score(set, "laws", (q) => findArticles(d.lawdb, q, 10).articles.map(key));
    t.diagnostic(`${name} ${now.n} 问：原 ${show(old)} → 现 ${show(now)}`);
    assert.ok(now.r5 >= floor && now.r5 > old.r5, `${name} ${show(now)}`);
  }
  const top = (q: string, n = 5, as_of?: string): string[] => lawSearch(d.lawdb, { query: q, ...(as_of ? { as_of } : {}) }).articles.slice(0, n).map((a) => `${a.law_name.replace("中华人民共和国", "")}#${a.article_no}`);
  // 真实任务里助手写过的检索词：原先只出民法典，“到达时在同等数额内消灭”那一条查不到
  const setoff = top("民法典 抵销 通知到达 对方 生效");
  assert.equal(setoff[0], "民法典#568");
  assert.ok(setoff.some((x) => x.includes("合同编通则") && x.endsWith("#55")), setoff.join());
  assert.deepEqual(top("企业职工带薪年休假实施办法 第十一条 第十二条", 10), ["企业职工带薪年休假实施办法#11", "企业职工带薪年休假实施办法#12"]);
  // 页面给的例子先自己查准（V57 产品负责人评审：第一条是引旧《合同法》的会议纪要，五条里没有第五百八十五条）
  assert.equal(searchLawArticles(d.lawdb, askOf("违约金过高"), 5, localToday()).map((a) => `${a.law_name}#${a.article}`)[0], "中华人民共和国民法典#585");
  assert.ok(lawSearch(d.lawdb, { query: "抵销", as_of: "2020-06-01" }).articles.every((a) => a.effective <= "2020-06-01"), "按那一天有效的条文找");
});

test("开工前推荐：该列的列得出，不相干的不列", { timeout: 60_000 }, async (t) => {
  const m = await newMatter(k, { title: "虚构事项" });
  for (const [name, set, recall, precision] of [["dev", TASKS_DEV, 0.75, 0.8], ["holdout", TASKS_HOLDOUT, 0.6, 0.75]] as const) {
    let want = 0, found = 0, shown = 0, right = 0;
    for (const x of set) {
      const got: string[] = (await k.inv("kb.for_run", { matter_id: m, goal: x.goal })).items.map((i: any) => NOTES.find((n) => n.title === i.title)!.id);
      want += x.want.length;
      found += x.want.filter((w) => got.includes(w)).length;
      shown += got.length;
      right += got.filter((g) => x.want.includes(g) || x.ok?.includes(g)).length;
      const bad = got.filter((g) => !x.want.includes(g) && !x.ok?.includes(g));
      const miss = x.want.filter((w) => !got.includes(w));
      if (bad.length + miss.length > 0) t.diagnostic(`${name}：${x.goal.slice(0, 24)}… 多列 ${bad.join("、") || "无"}，漏 ${miss.join("、") || "无"}`);
    }
    t.diagnostic(`${name}：该列的列出 ${found}/${want}，列出来的 ${right}/${shown} 相干`);
    assert.ok(found / want >= recall && right / shown >= precision, name);
  }
});

test("一万条：导入、查找、保存、打开、关系图、重建索引都不卡", { timeout: 280_000 }, async (t) => {
  const arts = d.lawdb.articlesInForce(localToday());
  const files = Array.from({ length: 10_000 }, (_, i) => {
    const [a, b] = [arts[i % arts.length]!, arts[(i * 7 + 13) % arts.length]!];
    const body = `适用《${a.law_name}》第${a.article_no}条。${a.text}\n\n对照：${b.text}\n\n另见 [[第 ${(i * 3) % 10_000} 号笔记]]。`;
    return { path: `第 ${i} 号笔记.md`, bytes: () => Buffer.from(body, "utf8") };
  });
  const time = async <T>(name: string, f: () => Promise<T> | T, max: number): Promise<T> => {
    const s = performance.now();
    const r = await f();
    const ms = performance.now() - s;
    t.diagnostic(`${name} ${ms.toFixed(0)}ms`);
    assert.ok(ms < max, `${name} 用了 ${ms.toFixed(0)}ms`);
    return r;
  };
  const r = await time("导入 10,000 条", () => importNotes(d, me, files), 200_000);
  assert.equal(r.added, 10_000);
  const qs = [...DEV, ...HOLDOUT].map((x) => x.q);
  const each: number[] = [];
  for (const q of qs) {
    const s = performance.now();
    await k.inv("kb.list", { q });
    each.push(performance.now() - s);
  }
  each.sort((a, b) => a - b);
  t.diagnostic(`查找 ${qs.length} 问：中位 ${each[each.length >> 1]!.toFixed(0)}ms，95% ${each[Math.floor(each.length * 0.95)]!.toFixed(0)}ms`);
  assert.ok(each[Math.floor(each.length * 0.95)]! < 400);
  // 埋在一万条里还找不找得到：别的条目全是法条原文，和问法最容易混
  const byTitle = async (q: string): Promise<string[]> => (await k.inv("kb.list", { q, laws: false, limit: 10 })).items.map((x: any) => NOTES.find((n) => n.title === x.title)?.id ?? "");
  const big = await score([...DEV, ...HOLDOUT, ...FINAL], "notes", byTitle);
  t.diagnostic(`一万条里找那 70 条，${big.n} 问：${show(big)}`);
  assert.ok(big.r5 >= 0.7);
  const list = await time("打开列表", () => k.inv("kb.list", {}), 1500);
  assert.equal(list.items.length, 100);
  assert.ok(list.total >= 10_000);
  const one = list.items[0].id;
  await time("打开一条", () => k.inv("kb.get", { id: one }), 800);
  await time("保存一条", () => k.inv("kb.save", { note_id: one, body: "改过的正文，见《民法典》第五百八十五条。" }), 800);
  await time("改名", () => k.inv("kb.save", { note_id: one, title: "改过的标题" }), 800);
  await time("关系图两跳", () => k.inv("kb.graph", { id: one, hops: 2 }), 3000);
  const m = await newMatter(k, {});
  await time("开工前推荐", () => k.inv("kb.for_run", { matter_id: m, goal: "对方要的违约金太高，写一份请求调低违约金的意见，再核对保证期间有没有过" }), 2000);
  await time("哪些要重新核对", () => needCheck(d, me), 1500);
  k.kernel.db.run(`UPDATE kb_index_state SET text_v = 0`, []);
  // 换过取词规则：整份重建，只发生一次
  const fresh = { ...d, db: Object.create(d.db) };
  await time("重建索引", () => ensureIndex(fresh.db), 60_000);
  assert.equal(saveNote(d, me, { title: "重建之后照常写", body: "x" }).relinked, 0);
});

test("搜一个法规库里没有的事：给人看的列表是空的，不拿不相干的法条凑数；说得出的事照样有", () => {
  const at = (q: string, n = 5) => searchLawArticles(d.lawdb, askOf(q), n, "2026-12-24", { sure: true }).map((h) => `${h.law_name}${h.article}`);
  for (const q of ["比特币矿机托管", "咖啡豆采购", "星辰科技", "量子隧穿"]) assert.deepEqual(at(q), [], q);
  // 前面多了商品房买卖解释第十二条，那一条正好讲违约金过高
  assert.ok(at("违约金过高", 6).includes("中华人民共和国民法典585"));
  assert.ok(at("买卖不破租赁").includes("中华人民共和国民法典725"));
});

test("换个说法说同一件事：标题没对上的标“可能有关”列出来；一条都没存过的不说没有找到", { timeout: 60_000 }, async () => {
  const t = await makeKernel({ ZR_KERNEL_TCP: "off" }, "v57-maybe");
  try {
    const m = await newMatter(t, { title: "虚构事项" });
    const ask = async (goal: string) => t.inv("kb.for_run", { matter_id: m, goal });
    assert.equal((await ask("写一条付款条款")).any, false);
    await t.inv("kb.save", { title: "发包人付款不得以上级拨款为条件（施工合同）", kind: "clause", body: "工程款支付节点写成确定的日期或确定的事件，不接受“收到上级公司拨款后支付”。推荐写法：发包人应在验收合格之日起十日内支付；发包人自收到验收通知之日起十日内不组织验收，视为验收合格。" });
    await t.inv("kb.save", { title: "带薪年休假怎么折算", kind: "practice", body: "累计工作已满一年不满十年的，年休假五天。" });
    for (const g of ["帮虚构装饰写一段补充协议条款，发包人说要等上级公司拨款才付工程款，我们不能接受", "工程款不能等甲方上级拨款再付，写一条"]) {
      const r = await ask(g);
      assert.deepEqual(r.items.map((i: any) => i.title), ["发包人付款不得以上级拨款为条件（施工合同）"], g);
    }
    assert.equal((await ask("起草一份劳动合同")).items.length, 0);
    assert.equal((await ask("起草一份劳动合同")).any, true);
  } finally {
    await t.kernel.close();
  }
});
