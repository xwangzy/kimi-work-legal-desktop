/** V56：各类文书正文写多长合适——开工说一句、分次交报累计、整份超了写明长在哪几节（method-length.ts）。 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { makeKernel, type TestKernel } from "./helpers.ts";
import { asksToShorten, bigSections, METHOD_LENGTH, methodCapOf, methodLengthLine, methodLengthNote, partLengthNote } from "../src/services/method-length.ts";
import { shrinkCheck } from "../src/services/version-shrink.ts";

const sec = (heading: string, n: number, level = 1) => ({ heading, level, paragraphs: ["字".repeat(n)] });
let k: TestKernel;
before(async () => {
  k = await makeKernel({}, "v56-method-length");
});
after(async () => {
  await k.kernel.close();
});

test("开工一句：按方法给上限；律师自己定了篇幅、不设上限的方法不出声", () => {
  assert.match(methodLengthLine("client-advice", false), /12000 字以内/);
  assert.match(methodLengthLine("client-advice", false), /六分之一（约 2000 字）/);
  assert.match(methodLengthLine("defense-draft", false), /9000 字以内/);
  assert.equal(methodLengthLine("client-advice", true), "");
  assert.equal(methodLengthLine("doc-revise", false), "");
  assert.equal(methodLengthLine(null, false), "");
});

test("整份超了：写明最长的几节与先删什么；差一点的、清单附件不提醒；小节并进大节", () => {
  const cap = METHOD_LENGTH["client-advice"]!;
  const s = [sec("一、结论", 900), sec("二、问题一", 3000), sec("（一）能不能", 4000, 2), sec("三、问题二", 9000), sec("四、事实", 2000)];
  assert.deepEqual(bigSections(s).slice(0, 2).map((x) => x.heading), ["三、问题二", "二、问题一"]);
  const n = methodLengthNote(cap, "关于某事项的法律意见书", s)!;
  assert.ok(n.chars > 18_000 && n.over === n.chars - cap);
  assert.match(n.note, /“三、问题二”900\d 字、“二、问题一”70\d\d 字/);
  assert.match(n.note, /不能少/);
  assert.equal(methodLengthNote(cap, "提交前核对清单", s), null);
  assert.equal(methodLengthNote(cap, "法律意见书", [sec("一", cap)]), null);
  assert.equal(methodLengthNote(null, "法律意见书", s), null);
});

test("分次交的：每次报累计与还剩多少；超了要求收住", () => {
  assert.match(partLengthNote(12_000, "法律意见书", [sec("一", 5000)]), /共 5001 字.*还有约 6999 字/);
  assert.match(partLengthNote(12_000, "法律意见书", [sec("一", 13_000)]), /超过这类文书合适的 12000 字/);
  assert.equal(partLengthNote(null, "法律意见书", [sec("一", 5000)]), "");
});

test("压短的那一版不说“少了内容”；压过头的照样提示；第三版起、按复核意见改稿时不再催", async () => {
  const { matter } = await k.inv("matters.create", { title: "篇幅", stance: "委托人一方", consent_status: "agreed" });
  const run = "run_v56_len";
  const db = k.kernel.db;
  const cols = db.all<{ name: string }>(`SELECT name FROM pragma_table_info('runs') WHERE "notnull" = 1 AND dflt_value IS NULL`).map((c) => c.name);
  const val: Record<string, unknown> = { run_id: run, matter_id: matter.matter_id, tenant_id: matter.tenant_id, scenario: "a1.agent_task", status: "running", created_by: matter.created_by ?? "u", input_snapshot: JSON.stringify({ skill: "client-advice" }) };
  const use = [...new Set([...cols, "run_id", "input_snapshot"])];
  db.run(`INSERT INTO runs (${use.join(",")}) VALUES (${use.map(() => "?").join(",")})`, use.map((c) => (val[c] ?? (/_at$/.test(c) ? new Date().toISOString() : /version|cents|count/.test(c) ? 0 : `x-${c}`)) as never));
  assert.deepEqual(methodCapOf(db, run), { cap: 12_000, skill: "client-advice" });
  db.run(`UPDATE runs SET input_snapshot = ? WHERE run_id = ?`, [JSON.stringify({ skill: "client-advice", length_target: { max: 5000 } }), run]);
  assert.equal(methodCapOf(db, run), null, "律师定过的以律师的为准");
  const add = (id: string, chars: number, at: string): void => {
    const c = db.all<{ name: string }>(`SELECT name FROM pragma_table_info('artifact_versions') WHERE "notnull" = 1 AND dflt_value IS NULL`).map((x) => x.name);
    const v: Record<string, unknown> = { artifact_version_id: id, matter_id: matter.matter_id, tenant_id: matter.tenant_id, run_id: run, kind: "agent_report", filename: "法律意见书.docx", version: Number(id.at(-1)), manifest: JSON.stringify({ text_chars: chars }), created_at: at, sha256: id, storage_uri: id, status: "draft", audience: "internal" };
    const u = [...new Set([...c, "artifact_version_id", "run_id", "manifest", "filename", "created_at"])];
    db.run(`INSERT INTO artifact_versions (${u.join(",")}) VALUES (${u.map(() => "?").join(",")})`, u.map((x) => (v[x] ?? `x-${x}`) as never));
  };
  add("art1", 31_000, "2026-12-01T00:00:00Z");
  assert.equal(asksToShorten(db, run, "法律意见书.docx"), true);
  assert.equal(shrinkCheck(db, run, "agent_report", "法律意见书.docx", "art2", 12_500, 12_000), null);
  assert.ok(shrinkCheck(db, run, "agent_report", "法律意见书.docx", "art2", 5_000, 12_000), "压过头");
  assert.ok(shrinkCheck(db, run, "agent_report", "法律意见书.docx", "art2", 12_500), "没有上限的照旧");
  add("art2", 20_000, "2026-12-01T00:01:00Z");
  add("art3", 16_000, "2026-12-01T00:02:00Z");
  assert.equal(asksToShorten(db, run, "法律意见书.docx"), false, "催过两次就不再催");
});
