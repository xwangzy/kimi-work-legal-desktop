/** V56 评审 P0-1：一句话不在别人的案子里开跑。名称均为虚构。 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { matterDoubt, saidStance, startAsking } from "../src/lib/matter-fit.ts";
import { suggestMatterTitle } from "../src/lib/matter-place.ts";
import { preselectDocs } from "../src/lib/scenarios.ts";
import { articleMiss } from "../src/lib/route-text.ts";

const labor = { title: "某劳动仲裁答辩", stance: "用人单位" };
const plaintiff = { title: "货款纠纷", stance: "原告" };

test("原话写明的立场与事项相反：先问是不是这个事项", () => {
  assert.equal(saidStance("帮原告写一份起诉状，追讨借款50万元"), "原告");
  assert.equal(saidStance("我们是被上诉人，帮我写二审答辩状"), "被上诉人");
  assert.equal(saidStance("给被告公司发律师函"), null, "给对方发函，不是说我方立场");
  assert.match(matterDoubt("审查这份股权转让协议，我方为受让方", labor) ?? "", /受让方.*用人单位/);
  assert.match(matterDoubt("我们是被告，货有质量问题，帮我写答辩状", plaintiff) ?? "", /被告.*原告/);
  for (const ok of ["写一份质证意见", "我方为原告，写起诉状"]) assert.equal(matterDoubt(ok, plaintiff), null, ok);
  assert.equal(matterDoubt("我们是被告，写答辩状", labor), null, "用人单位也可能是被告，说不准不提醒");
});
test("提到的当事人在另一个事项里：指出来", () => {
  assert.match(matterDoubt("给石桥重工写催款函", plaintiff, [{ title: "石桥重工货款案" }]) ?? "", /〈石桥重工货款案〉里，不在〈货款纠纷〉里/);
});
test("审合同：案卷里没有像合同的，一份都不替律师选；点了名的优先", () => {
  const card = { minMaterials: 1, scenario: "a1.agent_task", skill: "contract-review" } as never;
  const d = (id: string, filename: string) => ({ document_version_id: id, filename });
  assert.deepEqual(preselectDocs(card, [d("a", "人力资源部情况说明（内部）.docx"), d("b", "仲裁申请书.docx")], "审查这份股权转让协议"), []);
  assert.deepEqual(preselectDocs(card, [d("a", "情况说明.docx"), d("b", "采购合同.docx"), d("c", "股权转让协议.docx")], "审查这份股权转让协议，我方为受让方"), ["c"]);
  assert.deepEqual(preselectDocs(card, [d("a", "情况说明.docx"), d("b", "采购合同.docx")]), ["b"]);
  assert.deepEqual(preselectDocs(card, [d("a", "扫描件001.pdf")]), ["a"], "只有一份就是它");
});
test("换事项、提醒时开始不抢焦点；首页不自动带事项", () => {
  const q = readFileSync(new URL("../src/components/QuickLine.tsx", import.meta.url), "utf8");
  assert.match(q, /p\.canStart && !p\.doubt/);
  assert.match(readFileSync(new URL("../src/pages/Home.tsx", import.meta.url), "utf8"), /=== cur\) \? cur : null\)/);
});
test("查法条没查到：已废止的说清现在看哪里，名称不准的给相近的", () => {
  assert.equal(articleMiss({ found: false, reason: "law_not_in_lawdb", repealed: { on: "2021-01-01", by: "《民法典》第一千二百六十条", successor: "《民法典》合同编" } }), "这部法已经废止（2021年1月1日，《民法典》第一千二百六十条），现在看《民法典》合同编，条号要重新核对");
  assert.match(articleMiss({ found: false, reason: "law_not_in_lawdb", near: ["工伤保险条例"] }), /相近的有《工伤保险条例》/);
});
test("首页有待办时菜单向上弹，“放进哪个事项”的浮层不受它影响（否则上下都被钉住，塌成一条线）", () => {
  const css = readFileSync(new URL("../src/styles-home.css", import.meta.url), "utf8");
  for (const m of css.matchAll(/^[^\n{]*\.composer-menu[^\n{]*\{[^}]*bottom/gm)) assert.match(m[0], /:not\(\.place-pop\)/);
});
test("就地新建的事项名称：只说了写哪种文书时按诉求猜案由，猜不出留空；立场放括注", () => {
  const st = ["原告", "被告", "受让方"];
  assert.equal(suggestMatterTitle("帮原告写一份起诉状，追讨借款50万元", st), "借款合同纠纷（原告）");
  assert.equal(suggestMatterTitle("帮我写一份答辩状，对方起诉要货款三十二万", st), "买卖合同纠纷（被告）", "写答辩状的就是被告");
  assert.equal(suggestMatterTitle("写一份律师函", st), "");
  assert.equal(suggestMatterTitle("准备证据，员工要加班费", st), "劳动争议");
  assert.equal(suggestMatterTitle("审查这份股权转让协议，我方为受让方", st), "股权转让协议审查（受让方）");
});

test("首页卡片：默认最近用的类，劳动争议归诉讼仲裁，与我方地位相反的文书排到最后（V56 产品评审 P2-6）", async () => {
  const { defaultArea, topCards } = await import("../src/lib/method-catalog.ts");
  assert.equal(defaultArea([], "inhouse", undefined, "用人单位"), "dispute");
  const ids = topCards("dispute", undefined, "被告").map((c) => c.id);
  if (ids.includes("pleading")) assert.ok(ids.indexOf("pleading") > ids.findIndex((x) => x !== "pleading"), "被告事项上起诉状不在最前");
  assert.equal(topCards("dispute", undefined, "被告").length, topCards("dispute").length);
});

test("首页与事项页：只是按字面配上的技能又缺材料时，先给“按我写的做”；只差材料时主按钮就是加材料；加附件不关掉准备好的那一行", () => {
  const read = (p: string) => readFileSync(new URL(`../src/${p}`, import.meta.url), "utf8");
  const q = read("components/QuickLine.tsx");
  assert.match(q, /const plainFirst = !!p\.unsure && p\.full;/);
  assert.match(q, /p\.onAdd \?/);
  for (const f of ["pages/Home.tsx", "components/MatterAsk.tsx"]) assert.match(read(f), /!\w+\.route \|\| \w+\.route\.by === "local"/, f);
  assert.match(read("components/MatterAsk.tsx"), /unsure: !card\.named && /, "律师自己点名的技能不算把握不大");
  assert.match(read("pages/Home.tsx"), /if \(wordsOf\(v\.goal\) !== wordsOf\(value\.goal\)\) \{/);
});
test("“只看”的事项：选事项的三处都标出来、不能选；事项列表由内核给出能不能改", () => {
  const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
  for (const f of ["components/MatterMenu.tsx"]) assert.match(read(`src/${f}`), /disabled=\{viewOnly\(m\)\}/, f);
  assert.match(read("../../packages/kernel/src/api/handlers/matters.ts"), /can_write: cx\.canWriteMatter\(m\.matter_id, id\),/);
});
test("技能文件里写的名字与界面卡片同名（匹配结果、备选里显示的就是它），一张卡不会有两个叫法", async () => {
  const { SCENARIOS } = await import("../src/lib/scenarios.ts");
  const { readdirSync } = await import("node:fs");
  const root = new URL("../../../content/skills/", import.meta.url);
  let n = 0;
  for (const d of readdirSync(root, { withFileTypes: true })) {
    if (!d.isDirectory() || d.name === "dist") continue;
    let text = "";
    try {
      text = readFileSync(new URL(`${d.name}/SKILL.md`, root), "utf8");
    } catch {
      continue;
    }
    for (const m of text.matchAll(/\{ id: ([\w-]+), title: ([^,]+),/g)) {
      const card = SCENARIOS.find((c) => c.id === m[1]);
      if (card) assert.equal(m[2], card.title, `${d.name} 的 ${m[1]}`), n++;
    }
  }
  assert.ok(n >= 30, `只核到 ${n} 张`);
});
test("劳动争议事项：备选里不推另一边用的文书", async () => {
  const { otherSide } = await import("../src/lib/card-layout.ts");
  assert.equal(otherSide("labor-apply", "用人单位"), true);
  assert.equal(otherSide("labor-response", "用人单位"), false);
  assert.equal(otherSide("labor-response", "申请人（劳动者）"), true);
  assert.equal(otherSide("pleading", "用人单位"), false, "对裁决不服照样要起诉");
  assert.equal(otherSide("contract-review", "买方"), false);
});

test("说明里提到别的事项的当事人：先问一句，同意才带确认再发；不同意不发；其他错误照常抛（D-524）", async () => {
  const refuse = Object.assign(new Error("x"), { detail: { reason: "other_matter", other_matters: [{ matter_id: "a", title: "甲案" }] } });
  const run = async (yes: boolean, err: unknown = refuse) => {
    const calls: boolean[] = [];
    const asked: string[] = [];
    const start = async (ok: boolean): Promise<string> => {
      calls.push(ok);
      if (!ok) throw err;
      return "run_1";
    };
    const out = await startAsking(start, async (q) => (asked.push(q.body), yes), "乙案").catch((e: Error) => e.message);
    return { calls, asked, out };
  };
  const yes = await run(true);
  assert.deepEqual([yes.calls, yes.out], [[false, true], "run_1"]);
  assert.match(yes.asked[0]!, /〈甲案〉里，不在〈乙案〉里.*换成代号/);
  const no = await run(false);
  assert.deepEqual(no.calls, [false]);
  assert.match(no.out, /没有开始/);
  const other = await run(true, new Error("额度用完了"));
  assert.deepEqual([other.asked.length, other.out], [0, "额度用完了"]);
  assert.match(matterDoubt("柏青禾那边", { title: "乙案" }, [{ title: "甲案", no_cloud: true }])!, /要求不用云端 AI/);
});
