/** V56 真实尽调（虚构材料）：访谈纪要里的口语称呼、职务后的两字名没换成代号，真名发给了模型；法条里的介词被当成姓氏（D-552）。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { MatterTokenizer } from "../src/index.ts";

const mk = (...names: string[]) => new MatterTokenizer({ matterKey: Buffer.alloc(32, 7), parties: names.map((name) => ({ kind: "person" as const, name })) });

test("职务后的两字名：右边是括号，或同一份材料里有同姓的称呼，直接换；没有佐证的词头不换", () => {
  const r = mk("鲍晓衡").tokenize("核心人员：厂长施锐（2018 年入职）。\n有 10 个点其实是老施（厂长施锐）的，这次转让老施知道。老施是关键人。").text;
  assert.doesNotMatch(r, /施锐|老施/);
  for (const t of ["厂长施工（二期）未完成", "财务成本（含税）", "班长任期，两年", "组长成员（五人）"]) assert.equal(mk().tokenize(t).text, t, t);
});

test("已知姓氏的称呼后面接口语，照换；组成别的词的不换", () => {
  const t = mk("鲍晓衡", "费启明");
  for (const s of ["鲍总那 30% 里头有别人的", "鲍总名下还有两套房", "每年分红，鲍总转给他", "鲍总是老板", "老费撕了合同", "小费扣着原件", "鲍姐考虑一下", "费总计划下月来", "鲍总经常来", "费总公开承认过", "鲍总2万元"])
    assert.doesNotMatch(t.tokenize(`对方讲，${s}。`).text, /鲍总|老费|小费|鲍姐|费总/, s);
  const g = mk("方以南", "高见深", "金知遥", "于归舟");
  for (const s of ["，方总监到场", "，金总额有出入", "，小金额的不计", "，小高层住宅", "，小方块地砖", "，高总价偏高", "，于总部签字", "，方总结了会议"]) assert.equal(g.tokenize(s).text, s, s);
});

test("“景行、知行”作名字：不截成两字；后面是“行使、行驶”的照旧取短", () => {
  const f = (t: string) => mk().tokenize(t).text;
  assert.match(f("2026 年 8 月，员工郎景行酸液灼伤，未参保"), /员工〔自然人·\w{6}〕酸液灼伤/);
  assert.match(f("员工郎景行使职权"), /〕行使职权/);
});

test("法条里的介词“向”不是姓氏；向姓的真名照认", () => {
  for (const t of ["用人单位应当为其职工向社会保险经办机构申请办理社会保险登记。", "债务人向两个以上债权人负债", "承包人向更高资质单位分包"]) assert.equal(mk().tokenize(t).text, t, t);
  assert.doesNotMatch(mk().tokenize("原告：向国强，男，汉族").text, /向国强/);
});

test("角色词后面直接接常用词不是姓名；真名、带动词边界的照认（D-555）", () => {
  const t = (x: string) => mk().tokenize(x).text;
  for (const s of ["已向被告明示风险", "被告明示放弃该权利", "原告支持该方案", "被告解释称货未到", "公司解聘了两名员工", "被告相信对方会付款", "买方关注交货时间"]) assert.equal(t(s), s, s);
  for (const [s, n] of [["被告高峰支付货款", "高峰"], ["原告张三同律师一起到庭", "张三"], ["被告付清泉辩称不欠款", "付清泉"], ["原告：文明，女，汉族", "文明"]] as const) assert.ok(!t(s).includes(n), `${s} → ${t(s)}`);
});

test("“某某说，”的“说”不是名字的末字：同一个人不编成两个代号", () => {
  const z = mk();
  const a = z.tokenize("库管裘志说，托运单他签过几十次。").text;
  assert.match(a, /库管〔自然人·\w{6}〕说，/);
  assert.equal(/〔自然人·\w{6}〕/.exec(z.tokenize("经办人：裘志，2026年6月").text)?.[0], /〔自然人·\w{6}〕/.exec(a)?.[0]);
});
