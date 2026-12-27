/** 隐私第十三轮：Excel 左右两栏的第二个人、只叫名字的、审判长（V57）。人名、日期都是虚构的。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { MatterTokenizer } from "../src/index.ts";

const key = Buffer.alloc(32, 7);
const tk = (table: string[] = [], parties: string[] = []) => new MatterTokenizer({ matterKey: key, parties: parties.map((name) => ({ name, kind: "person" as const })), table: table.map((v) => new MatterTokenizer({ matterKey: key }).tokenFor("person", v, "recognizer")) });
const text = (s: string, table: string[] = []) => tk(table).tokenize(s).text;

test("Excel 每行开头的“[行3]”不算一格：第二个人的姓名、生日都换", () => {
  const two = text("[行1]\t项目\t男方\t女方\n[行2]\t姓名\t应少华\t樊青\n[行3]\t出生日期\t1984年5月2日\t1986年3月18日\n[行4]\t文化程度\t本科\t大专");
  for (const v of ["应少华", "樊青", "1984年5月2日", "1986年3月18日"]) assert.ok(!two.includes(v), `${v}：${two}`);
  assert.match(two, /\[行3\]\t出生日期\t〔出生日期·[^〕]+〕\t〔出生日期·[^〕]+〕/, "行号照旧留着，核对材料要用");
  assert.match(two, /文化程度\t本科\t大专/);
  const three = text("[行1]\t姓名\t应少华\t樊青\t应小满\n[行2]\t出生日期\t1984-05-02\t1986-03-18\t2012-09-03");
  for (const v of ["樊青", "应小满", "1986-03-18", "2012-09-03"]) assert.ok(!three.includes(v), `${v}：${three}`);
  // 竖着排的表照旧：列头下面才是生日，别的日期不动
  const list = text("[行1]\t姓名\t出生日期\t入职日期\n[行2]\t樊青\t1986-03-18\t2020-07-01");
  assert.ok(!list.includes("1986-03-18") && list.includes("2020-07-01"), list);
});

test("读成空格隔开的左右两栏：“出生日期”后面全是日期的，每个都换", () => {
  const out = text("姓名 应少华 樊青\n出生日期 1984年5月2日 1986年3月18日\n签订日期 2024年5月2日 2024年6月1日");
  assert.ok(!/1984|1986/.test(out), out);
  assert.match(out, /签订日期 2024年5月2日 2024年6月1日/);
  // 后面还说了别的话的，只换第一个
  assert.match(text("出生日期 1984年5月2日 于2024年6月1日入职"), /2024年6月1日/);
});

test("只叫名字：全名靠得住的，不用先有一句“去问宛青”", () => {
  for (const s of ["宛青，你回来吧。", "收条是宛青签的。", "我给宛青转了三万。", "宛青的工资卡在我这里。", "孩子一直跟宛青住。", "宛青已经离职了。", "我和宛青是同事。", "宛青妈说彩礼不退。"]) assert.ok(!text(s, ["应宛青"]).includes("宛青"), s);
});

test("只叫名字：全名多半认错的不派生，公司字号不拆", () => {
  for (const [full, s] of [["左对齐", "标题对齐，日期另起一行。"], ["云文档", "请在文档里写明。"], ["向锐川", "锐川应当付款。"], ["但棣升", "由棣升承担。"], ["晏霜原", "霜原冷链仓储（云溪）有限公司应当付款。"], ["付锦瑟", "原告锦瑟模具厂。"]] as const) assert.equal(text(s, [full]), s);
  // 说的是人，后面提到公司的，照换
  assert.ok(!text("宛青代表云溪某有限公司签字。", ["应宛青"]).includes("宛青"));
  assert.ok(!text("宛青到公司来闹过。", ["应宛青"]).includes("宛青"));
});

test("拿不准的列出来，写明可能是谁；位置对得上换过代号的文字", () => {
  const r = tk(["樊平安"]).tokenize("电话 13800138000。那天平安也在场，平安保险的业务员没来。");
  assert.deepEqual(r.given?.map((g) => [g.value, g.full]), [["平安", "樊平安"]], "“平安保险”不算");
  assert.equal(r.text.slice(r.given![0]!.index, r.given![0]!.index + 2), "平安");
  assert.match(r.text.slice(0, r.given![0]!.index), /那天$/);
  assert.equal(tk(["应宛青"]).tokenize("合同已经签订。").given, undefined);
});

test("同一行接着写的审判员：后面的姓名照换", () => {
  const out = text("审判长秦越　审判员罗丹\n审判长秦越 审判员罗丹 人民陪审员梁冰");
  for (const v of ["秦越", "罗丹", "梁冰"]) assert.ok(!out.includes(v), `${v}：${out}`);
});
