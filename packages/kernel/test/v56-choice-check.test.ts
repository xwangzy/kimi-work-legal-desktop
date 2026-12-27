/** 律师在提问里选的写法，最后一版照写了没有（V56 第十一轮界面评审 V2）。案情、姓名均为虚构。 */
process.env.ZR_INTERNAL_SECRET = "v56-choice-secret-0123456789abcdef";
import test from "node:test";
import assert from "node:assert/strict";
import { choiceCheckMessages, choicesOf, parseChoiceCheck } from "../src/services/choice-check.ts";
import { fixPrompt, forLawyerToDecide } from "../src/services/independent-review.ts";

const LINES = ["问：口述说从未被税务询问，客户说明写着来过电话，函里怎么写？　答：按口述写：从未收到税务机关的任何询问", "问：先查企业工商还是先起草？　答：继续", "问：违约金截到哪天？　答：截到 2026 年 12 月 20 日", "律师退回计划时的修改意见：先写事实"];
const LETTER = { filename: "律师函.docx", text: "贵司主张的税务处理发生在签约之后。违约金暂计至2026年12月23日。" };

test("只问选过写法的；没答过、没有文书不发请求", () => {
  const c = choicesOf(LINES);
  assert.deepEqual(c.map((x) => x.chose), ["按口述写：从未收到税务机关的任何询问", "截到 2026 年 12 月 20 日"]);
  assert.equal(choicesOf(["问：怎么写？　答：由你判断"]).length, 0);
  const m = choiceCheckMessages({ choices: c, docs: [LETTER, { filename: "核对清单.xlsx", text: "内部清单" }], reply: "三句按复核建议改了。" })!;
  assert.match(m[1]!.content, /按口述写[\s\S]*违约金暂计至[\s\S]*三句按复核建议改了/);
  assert.doesNotMatch(m[1]!.content, /内部清单/, "只看对外文书");
  assert.equal(choiceCheckMessages({ choices: [], docs: [LETTER], reply: "" }), null);
});

test("没照写的才列；现句要在文书里找得到；答不全重核", () => {
  const c = choicesOf(LINES);
  const ok = parseChoiceCheck("1｜没照写｜写明从未被税务询问｜税务处理发生在签约之后｜客户说明写着来过电话\n2｜没照写｜违约金截到 12 月 20 日｜违约金暂计至2026年12月23日｜答复没有说明", c, [LETTER]);
  assert.deepEqual(ok.map((x) => [x.want, x.now, x.why]), [["写明从未被税务询问", "税务处理发生在签约之后", "客户说明写着来过电话"], ["违约金截到 12 月 20 日", "违约金暂计至2026年12月23日", ""]]);
  assert.deepEqual(parseChoiceCheck("1｜没照写｜写明从未被询问｜文书里没有的一句编出来的话｜无\n2｜照写｜无｜无｜无", c, [LETTER]), [], "编的原句不算");
  assert.equal(parseChoiceCheck("1｜没照写｜写明从未被询问｜没有写｜无\n2｜不涉及｜无｜无｜无", c, [LETTER])[0]!.now, "");
  const said = [{ ask: "怎么写", chose: "税务处理发生在签约之后" }];
  assert.deepEqual(parseChoiceCheck("1｜没照写｜写税务时间｜没有写｜无", said, [LETTER]), [], "选的那句原样在文书里");
  // 只选了哪一类、全称没人给过：那个位置留【待填】不算没照写；给了具体名称还留空的才算（V57 真实任务误报）
  const arb = [{ filename: "劳动仲裁申请书.docx", text: "此致\n【待填】劳动人事争议仲裁委员会" }];
  const line = "1｜没照写｜向履行地仲裁委员会申请｜【待填】劳动人事争议仲裁委员会｜仍需补齐履行地仲裁委员会全称";
  assert.deepEqual(parseChoiceCheck(line, [{ ask: "向哪个仲裁委员会申请", chose: "履行地仲裁委（推荐）" }], arb), []);
  assert.equal(parseChoiceCheck("1｜没照写｜写 12 月 3 日届满｜【待填】劳动人事争议仲裁委员会｜答复没有说明", [{ ask: "哪天", chose: "12月3日" }], arb).length, 1);
  assert.throws(() => parseChoiceCheck("无", c, [LETTER]));
});

test("复核人不同意律师定下的写法：交回修改时标成“留给律师定”，文件不改", () => {
  const f = [
    { no: 1, where: "正文", problem: "日期写错", basis: "", fix: "改成 8 月 18 日", must: true, level: "must" as const },
    { no: 2, where: "事实第 2 段", problem: "【与律师的决定冲突】“依约按期办完”可被登记通知书反驳", basis: "", fix: "删去", must: false, level: "should" as const },
  ];
  assert.deepEqual(f.map(forLawyerToDecide), [false, true]);
  const p = fixPrompt("pleading", f, "");
  assert.match(p, /【2】.*留给律师定（文件不改）/);
  assert.match(p, /文件照现在的留着，不删不改不收窄/);
  assert.doesNotMatch(fixPrompt("pleading", [f[0]!], ""), /留给律师定/);
});
