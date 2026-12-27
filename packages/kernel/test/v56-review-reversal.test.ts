/** V56 第九轮界面评审 T9：前后两轮复核对同一句话意见相反时，不来回改，写清两种说法请律师定。文字虚构。 */
import test from "node:test";
import assert from "node:assert/strict";
import { earlierBlock, settleReversals } from "../src/services/review-reversal.ts";

const f = (fix: string, problem = "原句“该回复表明被申请人已知悉申请人关于加班费的催问”", must = true) => ({ no: 1, where: "事实与理由第三段", problem, basis: "", fix, must, level: must ? "must" : "should", raw: "" }) as any;
const was = [{ where: "事实与理由第三段", problem: "“该回复表明被申请人已知悉并认可尚欠加班费”说过头，回复里没有认可欠款", fix: "收窄为“已知悉申请人的催问”，不写成认可" }];

test("上一轮叫收窄、这一轮叫补强：降为建议，写清上一轮怎么说", () => {
  const [r] = settleReversals([f("将“该回复表明被申请人已知悉申请人关于加班费的催问”补强为：该回复表明被申请人知悉并认可存在尚待结算的加班费")], was);
  assert.equal(r!.must, false);
  assert.match(r!.problem, /前后两轮复核意见相反/);
  assert.match(r!.fix, /上一轮的意见正好相反：收窄为/);
});
test("方向一样、说的是别的句子、机器核出来的：不动", () => {
  assert.equal(settleReversals([f("删掉“该回复表明被申请人已知悉并认可尚欠加班费”里的“并认可”")], was)[0]!.must, true);
  assert.equal(settleReversals([f("在“双方约定加班费以基本工资6,000元为计算基数”后补上合同条号", "“双方约定加班费以基本工资6,000元为计算基数”没有写条号")], was)[0]!.must, true);
  assert.equal(settleReversals([{ ...f("补上“该回复表明被申请人已知悉并认可尚欠加班费”"), machine_key: "order-missing|x" }], was)[0]!.must, true);
  assert.equal(settleReversals([f("补强“该回复表明被申请人已知悉申请人关于加班费的催问”")], [])[0]!.must, true);
});
test("说得出硬伤的（编的判例、查不到、和材料对不上、日期金额写错）：上一轮怎么说都照样必须改（第十三轮技术评审建议 3）", () => {
  const said = "参照（2021）沪01民终12345号判决，被申请人应当支付加班费";
  const more = [{ where: "正文", problem: `“${said}”说得不够`, fix: "补强为判决的裁判要旨" }];
  for (const why of ["这个案号检索不到，是虚构的", "判决日期写错，与材料原文不符", "本事项材料里没有依据"]) assert.equal(settleReversals([f(`删去“${said}”`, `“${said}”：${why}`)], more)[0]!.must, true, why);
  assert.equal(settleReversals([f(`删去“${said}”`, `“${said}”语气太满`)], more)[0]!.must, false);
});
test("交给复核人的一段有上限", () => {
  assert.equal(earlierBlock([]), "");
  assert.ok(earlierBlock(Array.from({ length: 200 }, () => was[0]!)).length <= 5_200);
});
