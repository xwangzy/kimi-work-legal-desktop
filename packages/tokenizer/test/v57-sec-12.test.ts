/**
 * V57 隐私第十二轮：①左右两栏的表（项目｜男方｜女方），后面几个人的生日、姓名原样发出；②“共有人某某”被“有人”那一条误排除，
 * 群主、预支、（代某某签）、甲方某某与乙方某某都漏；③数字和年月日之间隔着空格的生日，下面几行又有日期时单独认一遍认不出。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { MatterTokenizer } from "../src/index.ts";

const mk = () => new MatterTokenizer({ matterKey: Buffer.alloc(32, 7), parties: [] });
const tok = (t: string): string => mk().tokenize(t).text;
const found = (t: string, category: string): string[] => { const m = mk(); m.tokenize(t); return m.table().filter((e) => e.category === category).map((e) => e.value); };
const PEOPLE = ["樊青", "廖凯", "何苗", "刘桂英", "范振宇", "吴佳怡"];

test("M2：左右两栏、三栏的表，每个人的生日和姓名都换；一行里有别的日期的不动", () => {
  for (const sep of [" | ", "\t"])
    for (const [a, b] of [["1984年5月2日", "1986年3月18日"], ["1984-05-02", "1986.03.18"], ["1984 年 5 月 2 日", "1986 年 3 月 18 日"]]) {
      const t = [["项目", "男方", "女方"], ["姓名", "樊青", "何苗"], ["出生日期", a, b], ["民族", "汉", "汉"]].map((r) => r.join(sep)).join("\n");
      assert.deepEqual([a, b, "樊青", "何苗"].filter((x) => tok(t).includes(x!)), [], t);
    }
  assert.deepEqual(found("项目 | 父 | 母 | 子\n出生日期 | 1984年5月2日 | 不详 | 2012年3月1日", "birth_date"), ["1984年5月2日", "2012年3月1日"]);
  assert.match(tok("出生日期 | 1984年5月2日 | 入职日期 | 2010年3月1日"), /入职日期 \| 2010年3月1日/);
  assert.deepEqual(found("姓名 | 单位 | 职务", "person"), []);
});

test("M3：权属人、群主、代签、预支、并列的甲乙方：两个字三个字的姓名都换", () => {
  for (const s of ["共有人●同意出售该房屋。", "票据持有人●提示付款。", "占有人●拒不搬离。", "所有人 ●", "群主●把照片转到业主群。", "（代●签）", "预支●工资3000元。", "付●搬运费800元。", "甲方●与乙方谢天宇经协商一致，订立本协议。", "妻子●无业。", "给●彩礼8万元。", "致：●", "过户给●。", "双方育有一子一女●、谢天宇。", "●（签字）", "合同部 ●", "欠●的12万元"])
    assert.deepEqual(PEOPLE.filter((n) => tok(s.replaceAll("●", n)).includes(n)), [], s);
});

test("M3 的反面：说的不是一个写明了身份的人", () => {
  for (const s of ["没有人到场，也有人反对。", "全部材料已经移交。", "内部文件不得外传。", "本页无正文（签字页）", "模板与内容分发（签名包）。", "签约代表（签字）：", "甲方应当与乙方协商。", "甲方付款与乙方交货同时进行。", "付款后三日内支付运费。", "致：各位股东", "安装部署费由乙方承担。"])
    assert.deepEqual(found(s, "person"), [], s);
});

test("S1、S5：带空格的生日认得出；下面几行的登记日、领证日、合同起始日不当成生日", () => {
  const t = "出生日期 1986 年 3 月 18 日\n登记日期 2010年5月1日\n领证日期 2011年6月2日";
  assert.deepEqual(found(t, "birth_date"), ["1986 年 3 月 18 日"]);
  assert.match(tok("姓名 性别 出生日期\n合同自 2020年3月1日 起"), /2020年3月1日/);
  assert.deepEqual(found("姓名 性别 出生日期\n樊青 男 1984年5月2日\n何苗 女 1986年3月18日", "birth_date"), ["1984年5月2日", "1986年3月18日"]);
});
