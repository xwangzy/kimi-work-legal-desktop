/**
 * V57 产品负责人第四轮：几处说法各说各的。复核意见书开头写“没有，都处理过了”、任务页写还有几条等你看；缺一件事实被标成“替我方自认”；
 * 律师自己改的两处写成“还没处理”；依据把问题又抄一遍；一字不错的扫描页写成“识别不清”。案情、公司、人名、证号全部虚构。
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { keyFieldIssues } from "@zr-legal/parse-ocr";
import { makeKernel, type TestKernel } from "./helpers.ts";
import { answerDocx, blockWith, depsOf, newMatter, putArtifact } from "./v55-helpers.ts";
import { firstLook, reviewNote, type ReviewFinding } from "../src/services/independent-review.ts";
import { repeats } from "../src/services/lawyer-words.ts";
import { categoryOf, declineReviewItem } from "../src/services/reviewer-requests.ts";

import { artifactLength } from "../src/services/text-length.ts";

/* eslint-disable @typescript-eslint/no-explicit-any */
let tk: TestKernel;
const who = { tenant: "ten_test-firm", user: "usr_test-firm_test-lawyer" };
before(async () => {
  tk = await makeKernel();
});
after(async () => {
  await tk.kernel.close();
});
const deps = (user = who.user): any => ({ ...depsOf(tk, who.tenant, who.user), userId: user, blobs: tk.kernel.blobs });

const f = (no: number, level: string, problem: string, fix = "改成一致"): ReviewFinding => ({ no, must: level === "must", level, where: `《催款函.docx》第${no}段`, problem, basis: "", fix }) as unknown as ReviewFinding;

test("复核意见书开头：材料定不了、留给律师定的列出来；只是建议的写明是哪几条；都是必须改且改好的才写“没有”", () => {
  const all = [f(1, "must", "届满日多算一天"), f(2, "risk", "未来利息的口径前后不一", "请律师决定未来计息口径"), f(3, "should", "两种说法，材料定不了，要你定：届满日是 29 日还是 30 日"), f(4, "should", "称呼前后不一")];
  const top = firstLook(all, [{ no: 1, verdict: "done" }] as any, []);
  assert.match(top, /1\. \*\*等你定\*\*｜《催款函\.docx》第2段：[^\n]*（下面第 2 条）/);
  assert.match(top, /2\. \*\*等你定\*\*｜[^\n]*（下面第 3 条）/);
  assert.match(top, /另外 1 条只是建议[^\n]*第 4 条/);
  assert.doesNotMatch(top, /都处理过了/);
  const only = firstLook([all[0]!, all[3]!], [{ no: 1, verdict: "done" }] as any, []);
  assert.match(only, /必须改的都改好了。另外 1 条只是建议/);
  assert.match(firstLook([all[0]!], [{ no: 1, verdict: "done" }] as any, []), /没有。下面的意见都处理过了/);
  // 多出来的不能指到一个没有它们的地方
  const many = firstLook(Array.from({ length: 8 }, (_, i) => f(i + 1, "should", `第${i}处两种说法，材料定不了，要你定`)), [], []);
  assert.match(many, /其余 3 条见下面。/);
});

test("“还缺一件事实、别写成某某”不算替我方自认；真写成了的照旧算", () => {
  const it = (problem: string) => ({ no: 1, level: "recheck", where: "《催款函.docx》全文", problem, fix: "" });
  assert.notEqual(categoryOf(it("影响结论、要请人确认，稿子里没写：实际转款账户与出借人的关系如何？由他人代付则如实写明代付关系，不把代付写成出借人本人转账。")), "admission");
  assert.equal(categoryOf(it("把对方主张的质量问题写成既成事实")), "admission");
  assert.equal(categoryOf(it("自认：把代付写成我方收过这笔钱")), "admission");
  assert.equal(categoryOf(it("稿子承认收过货，不要写成已验收")), "admission");
});

test("依据只是把问题又抄一遍的不再写；多说了一点的照写", () => {
  assert.equal(repeats("开工前记下的是：“若流水不足十二万元，会损害整体可信度。”", "最大的风险答复里没说：若流水不足十二万元，会损害整体可信度；先发函不必写细账。"), true);
  assert.equal(repeats("借条第2条原句：“于2026年6月30日前还清”", "届满日多算了一天"), false);
  assert.equal(repeats("", "届满日多算了一天"), false);
  const note = reviewNote("催款函", [{ ...f(1, "must", "漏了：要先核清流水"), basis: "开工前记下的是：“要先核清流水”" }, { ...f(2, "must", "多算了一天"), basis: "借条写明 6 月 30 日前还清" }] as ReviewFinding[], "", true, 0, [], []);
  assert.equal(note.match(/\*\*依据\*\*/g)?.length, 1);
});

/** 校验位正确的虚构证号 */
const idNo = (head17: string): string => head17 + "10X98765432"[[...head17].reduce((s, c, i) => s + Number(c) * [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2][i]!, 0) % 11];

test("扫描页：11、12、51 开头、末位 X 的身份证号不当成信用代码；写着信用代码的照查", () => {
  let n = 0;
  for (const area of ["110105", "120103", "510104", "520102", "530102"])
    for (let seq = 1; seq < 200 && n < 25; seq++) {
      const id = idNo(`${area}19880312${String(seq).padStart(3, "0")}`);
      if (!id.endsWith("X")) continue;
      n++;
      assert.deepEqual(keyFieldIssues(`收款人身份证号：${id}`), [], id);
    }
  assert.ok(n >= 20, String(n));
  assert.ok(keyFieldIssues("统一社会信用代码：91310115MA1K4BCD1X").length > 0, "校验位不符的信用代码照提示");
});

/** 一份文书：原文“十五日”，某个人留下一处还没定的修改 */
async function withEdit(title: string): Promise<{ mid: string; art: string }> {
  const mid = await newMatter(tk, { title });
  const art = putArtifact(tk, mid, answerDocx(), { ...who, lineage: "pm4" });
  const p = await tk.inv("drafts.open", { artifact_version_id: art });
  const b = blockWith(p, "显然与事实不符");
  await tk.inv("drafts.edit", { artifact_version_id: art, rev: 0, ops: [{ op: "replace", block: b.key, text: "原告主张已交付全部货物，与事实不符。" }] });
  return { mid, art: (await tk.inv("drafts.commit", { artifact_version_id: art })).artifact_version_id };
}

test("“几处修改还没处理”：自己改的不算；换一个人看，照算", async () => {
  const { art } = await withEdit("自己改了一处");
  assert.equal(artifactLength(deps(), art, who.user).changes ?? 0, 0);
  assert.equal(artifactLength(deps("usr_other"), art, "usr_other").changes, 1);
});

test("早先的任务：任务页还列着、没有挂到文书上的意见，稿子页说还有几条，不说“都处理过了”；标了“不用改”就不再说", async () => {
  const mid = await newMatter(tk, { title: "旧单" });
  const run = `run_${"0".repeat(8)}-0000-4000-8000-0000000000a4`;
  const db = tk.kernel.db;
  db.db.pragma("foreign_keys = OFF");
  const now = new Date().toISOString();
  const cols = db.all(`PRAGMA table_info(runs)`) as any[];
  const row: Record<string, unknown> = { run_id: run, matter_id: mid, tenant_id: who.tenant, user_id: who.user, status: "partial", created_at: now, updated_at: now };
  for (const c of cols) if (c.notnull && c.dflt_value === null && !(c.name in row)) row[c.name] = /INT|REAL/i.test(c.type) ? 0 : "x";
  const keys = Object.keys(row).filter((k) => cols.some((c) => c.name === k));
  db.run(`INSERT INTO runs (${keys.join(",")}) VALUES (${keys.map(() => "?").join(",")})`, keys.map((k) => row[k]));
  const item = { no: 1, level: "must", where: "《答辩状.docx》第2段", problem: "付款条件的起算日没有写", fix: "补上" };
  const put = (type: string, payload: unknown, n: number) => {
    const c = db.all(`PRAGMA table_info(run_events)`) as any[];
    const r: Record<string, unknown> = { run_id: run, type, payload: JSON.stringify(payload), created_at: now, at: now, seq: n, step: `s${n}` };
    for (const x of c) if (x.notnull && x.dflt_value === null && !x.pk && !(x.name in r)) r[x.name] = /INT/i.test(x.type) ? n : `x${n}`;
    const ks = Object.keys(r).filter((k) => c.some((x) => x.name === k));
    db.run(`INSERT INTO run_events (${ks.join(",")}) VALUES (${ks.map(() => "?").join(",")})`, ks.map((k) => r[k]));
  };
  put("review.completed", { items: [item] }, 1);
  put("review.followup", { open: [1], open_items: [item] }, 2);
  const art = putArtifact(tk, mid, answerDocx(), { ...who, lineage: "old" });
  db.run(`UPDATE artifact_versions SET run_id = ? WHERE artifact_version_id = ?`, [run, art]);
  assert.equal((await tk.inv("drafts.open", { artifact_version_id: art })).review_unplaced, 1);
  declineReviewItem(deps(), { run_id: run, matter_id: mid }, who.user, 1, false);
  assert.equal((await tk.inv("drafts.open", { artifact_version_id: art })).review_unplaced, 0);
});
