/** 哪些文件算“要交出去的”（V57，D-818）：函件、申请书、申辩书都算；内部稿、对照表、清单不算。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { orderCheckMessages } from "../src/services/lawyer-order-check.ts";
import { counterReadDocs } from "../src/services/counter-read.ts";
import { isOutboundName, MAIN_OUTBOUND } from "../src/services/outbound.ts";

test("交给对方、法院、仲裁委、机关的都算；内部件不算", () => {
  for (const f of ["律师函.docx", "催告函.docx", "催款函-致青禾科技.docx", "回函.docx", "关于解约函的复函.docx", "告知函（第二次）.docx", "解除劳动合同通知书.docx", "听证申请书.docx", "陈述申辩书.docx", "管辖权异议申请书.docx", "财产保全申请书.docx", "劳动仲裁答辩书.docx", "民事起诉状.docx", "民事反诉状.docx", "代理词.docx", "质证意见.docx", "债权申报书-云州启檀包装材料有限公司.docx", "刑事控告书.docx", "投诉举报书（市监局）.docx", "承诺书.docx", "刑事自诉状.docx", "再审申诉状.docx", "调取证据申请.docx", "债权申报表.docx", "授权使用终止声明.docx"])
    assert.equal(MAIN_OUTBOUND(f), true, f);
  for (const f of ["来函应对（内部稿）-石桥重工.docx", "监管来函应对方案（内部稿）.docx", "提交前核对清单-仓储费.xlsx", "依据与发送前核对-冷库仓储费.xlsx", "答辩要点与证据对照表.xlsx", "独立复核意见-催告函.md", "金额测算-催款.xlsx", "设备买卖合同.docx", "研究备忘录-让与担保.docx", "尽调报告.docx", "法律意见书.docx", "法律分析函.docx", "发函前要点.docx", "申报配套分析与风险提示（内部稿）.docx", "采购合同书.docx", "股权转让协议书.docx", "投资建议书.docx", "授权委托书.docx", "民事判决书.docx", "商业计划书.docx", "使用说明书.docx", "营业执照与资格证书.docx", "声明与承诺条款分析.docx"])
    assert.equal(MAIN_OUTBOUND(f), false, f);
  assert.equal(isOutboundName("证据目录-装修案.xlsx"), true);
  assert.equal(MAIN_OUTBOUND("证据目录-装修案.xlsx"), false);
});

test("回函也核律师交代、也站在对方看一遍", () => {
  const docs = [{ filename: "来函应对（内部稿）.docx", text: "先不认可数额。" }, { filename: "回函.docx", text: "贵司来函已收悉。" }];
  const m = orderCheckMessages({ orders: [{ at: "对方称欠款八十万元", text: "写明已付二十万元" }], docs });
  assert.match(m![1]!.content, /《回函\.docx》/);
  assert.doesNotMatch(m![1]!.content, /先不认可数额/, "内部稿不当成正文");
  assert.deepEqual(counterReadDocs(docs)?.main.map((d) => d.filename), ["回函.docx"]);
});
