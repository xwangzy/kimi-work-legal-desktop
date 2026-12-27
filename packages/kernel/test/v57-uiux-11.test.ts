/**
 * V57 第十一轮界面评审（⑧ 3.9）的回归：改门牌号改对了却判“没改好”、只叫加字却删了原来的、换个说法就走不了小改、
 * 依据摘要跟着每轮新带的指示来回变。案情、姓名、公司名全部虚构。
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { MatterTokenizer, restoreTokens } from "@zr-legal/tokenizer";
import { appendLost, onlyAdds } from "../src/services/append-only.ts";
import { sweepingSentences } from "../src/services/sweeping-check.ts";
import { sameSpot } from "../src/services/reviewer-requests.ts";
import { sameAsNow } from "../src/services/review-guard.ts";
import { withinScope } from "../src/executor/review/scope.ts";
import { docFindings } from "../src/executor/doc-reconcile.ts";
import { isSmallRound } from "../src/services/small-round.ts";
import type { Place, RoundDelta } from "../src/services/round-delta.ts";

const place = (at: string, before: string, after: string, filename = "依据与发送前核对.xlsx"): Place => ({ filename, kind: "changed", at, before, after });
const delta = (places: Place[]): RoundDelta => ({ places, computed: [], fresh: [], unread: [], files: [...new Set(places.map((p) => p.filename))] });

test("必改 1：律师话里的“澄湖路20号”和稿子里写全的那一处是同一个代号；楼号、机构名、别的门牌照旧", () => {
  const t = new MatterTokenizer({ matterKey: randomBytes(32), parties: [] });
  t.tokenize("联系地址：云溪市望江区澄湖路18号（测试）");
  const said = t.tokenize("联系地址里的“澄湖路18号”改成“澄湖路20号”，别的不动").text;
  assert.doesNotMatch(said, /澄湖|\d+号/, said);
  const [was, now] = said.match(/〔地址·[A-Z0-9]+〕/g)!;
  assert.notEqual(was, now);
  const draft = t.tokenize("联系地址：云溪市望江区澄湖路20号（测试）").text;
  assert.ok(draft.includes(now!), `${said}｜${draft}`);
  assert.equal(restoreTokens(said, t.table()).text, "联系地址里的“澄湖路18号”改成“澄湖路20号”，别的不动");
  // 路名后面的派出所不是地址；只写路名的照旧
  assert.match(t.tokenize("澄湖路派出所出具的回执").text, /澄湖路派出所/);
  assert.match(t.tokenize("澄湖路的门店已经关了").text, /^〔地址·/);
  // 小区的楼号照旧留原文，同一个小区一个代号
  const u = new MatterTokenizer({ matterKey: randomBytes(32), parties: [] });
  u.tokenize("位于云州市梧桐里 8 幢 301 室的房屋");
  assert.match(u.tokenize("梧桐里3号楼那套").text, /^〔地址·[A-Z0-9]+〕3号楼那套$/);
});

test("必改 1：改前、改后还原成真名一个字不差的意见不列；真要改的、叫删叫补的照列", () => {
  const names: Record<string, string> = { "〔地址·AAAAAA〕": "澄湖路22号", "〔地址·BBBBBB〕": "澄湖路" };
  const real = (t: string): string => t.replace(/〔地址·[A-Z]+〕/g, (m) => names[m] ?? m);
  const draft = ["联系地址：云溪市望江区〔地址·AAAAAA〕（测试）\n联系地址：〔地址·AAAAAA〕\n自收到本函之日起七日内"];
  const f = (problem: string, fix: string) => ({ where: "《律师函》第13段", problem, fix });
  assert.equal(sameAsNow(f("“联系地址：云溪市望江区〔地址·AAAAAA〕（测试）”：律师要求改成“〔地址·BBBBBB〕22号”", "联系地址：云溪市望江区〔地址·BBBBBB〕22号（测试）"), real, draft), true);
  assert.equal(sameAsNow(f("“联系地址：〔地址·AAAAAA〕”改错了", "怎么改：“联系地址：〔地址·BBBBBB〕22号”"), real, draft), true);
  assert.equal(sameAsNow(f("“联系地址：〔地址·AAAAAA〕（测试）”", "怎么改：“联系地址：〔地址·BBBBBB〕22号”"), real, draft), false, "（测试）去掉了，是真改动");
  assert.equal(sameAsNow(f("“自收到本函之日起七日内”与核对表不一致", "将“自收到本函之日起七日内”改为“自收到本函之日起五日内”"), real, draft), false);
  assert.equal(sameAsNow(f("“甲方应付清全部货款”出现了两次", "删掉一处“甲方应付清全部货款”"), real, draft), false);
  assert.equal(sameAsNow(f("“甲方应付清全部货款”没有写期限", "在“甲方应付清全部货款”后面补上付款期限"), real, draft), false);
  assert.equal(sameAsNow(f("两处不一致", "照第三条改"), real, draft), false);
});

test("该改 1：只叫在后面加几个字，原来的字少了——列为必须改、把改动前的全文交给助手；叫删叫换的不管", () => {
  const before = "三笔未付本金合计 88,000 元；第一笔违约金按约定的标准算到函件日。已与台账核对";
  const bad = [place("序号 2 的“当前状态”", before, "已与台账核对（12月25日再次核过）")];
  const said = "把8月绿植租摆费那份发送前核对，序号2的当前状态后面加上“（12月25日再次核过）”，只改这一格";
  const got = appendLost(bad, said);
  assert.equal(got.length, 1);
  assert.match(got[0]!.problem, /只叫在这里加几个字，原来的“三笔未付本金合计 88,000 元/);
  assert.ok(got[0]!.how!.includes(before));
  // 说了只改这一格，这一条照样交回去改
  const f = withinScope(docFindings(got, 1), null, said);
  assert.equal(f[0]!.must, true);
  assert.ok(f[0]!.machine_key?.startsWith("append-lost|"));
  assert.deepEqual(appendLost([place("序号 2 的“当前状态”", before, `${before}（12月25日再次核过）`)], said), [], "只加了字");
  for (const x of ["把序号2的当前状态改成“已核”，后面加上日期", "序号2恢复成第9版的原文，末尾加上“（已报主任）”", "去掉“前述”二字，最后加一句“特此函告”"]) assert.equal(onlyAdds(x), false, x);
  for (const x of ["序号3后面加上“（改成电话确认）”", "第二段末尾补一句“特此函告”，别的不动", "在开头加上“致：”"]) assert.equal(onlyAdds(x), true, x);
});

test("该改 2：先说在哪一份、哪一格，再说改什么，也是小改；问别的、另做一件事的照常整份复核", () => {
  const d = delta([place("序号 3 的“当前状态”", "已核对", "已核对（已电话确认）")]);
  for (const x of [
    "8月绿植租摆费那份发送前核对，序号3的当前状态后面加上“（已电话确认）”，只改这一格",
    "把8月绿植租摆费的发送前核对序号3的当前状态后面加上“（已电话确认）”，别的不动",
    "律师函里，付款期限那一段，把“七日”换成“十日”",
    "10月那份发送前核对，序号15的当前状态改成“已向客户索要”，只改这一格",
  ]) assert.equal(isSmallRound(d, x), true, x);
  for (const x of ["8月那份律师函，客户觉得太硬了，序号3后面加上“（已电话确认）”", "发送前核对，序号3", "把序号3加上“（已电话确认）”，另外起草一份回函", "对方昨天来了一封函，序号3后面加上“已回”"]) assert.equal(isSmallRound(d, x), false, x);
});

test("该改 5：你交代要写的同一条，几轮引法不一样，认得出是同一处；另一条交代不并", () => {
  const a = "（复核人认为必须改；因为你说了别的不动，没有改）你交代正文要写、最新版里没有写到或没写全的 1 处：“冲抵本金，无后续变动”\n建议：补在首段已付款说明之后，写明该两万元冲抵本金，且无后续变动。";
  const b = "你交代正文要写、最新版里没有写到或没写全的 2 处：“冲抵本金”；“无后续变动”\n建议：写明“该已付款冲抵本金”。";
  const c = "律师交代正文要写、最新版里没有写到或没写全的 1 处：“已付款抵充及后续款项变动：冲抵本金，无后续变动”\n建议：补在第二段。";
  const d = "你交代正文要写、最新版里没有写到或没写全的 1 处：“已付款日期：两万元是10月12日付的”\n建议：补在首段。";
  for (const [x, y] of [[a, b], [b, c], [a, c]] as const) assert.equal(sameSpot(x, y), true);
  for (const x of [a, b, c]) assert.equal(sameSpot(x, d), false);
});

test("假设以后怎样的话不当成对事实的概括；“如前所述”“如约”后面说的事照核", () => {
  const got = (line: string): number => sweepingSentences([{ filename: "律师函.docx", text: line }]).length;
  for (const x of ["如贵司未在上述期限内足额履行，委托人将依法采取诉讼、财产保全等措施维护其合法权益，并继续主张相应款项及损失。", "如贵司已支付上述款项，请在上述期限内向本所提供付款凭证，以便核对。", "若贵司逾期仍未足额支付，本所将代为提起诉讼。"]) assert.equal(got(x), 0, x);
  for (const x of ["如前所述，我司此前各期款项均已按期足额支付。", "我司已如约足额支付全部货款，不存在任何逾期。", "贵司长期多次拖欠货款，经反复催要始终不付。"]) assert.equal(got(x), 1, x);
});
