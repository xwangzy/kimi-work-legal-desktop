/** V57 第九轮界面评审：能接着改的稿子列得全、同名的分得开；追问在跑时那一组仍写明是哪一笔。案情为虚构。 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createDocx, createXlsx } from "@zr-legal/docx-engine";
import { matterDrafts } from "../src/services/matter-ask.ts";
import { liveTaskIdentity, makeKernel, type TestKernel } from "./helpers.ts";
import { newMatter, putArtifact } from "./v55-helpers.ts";

let k: TestKernel;
before(async () => void (k = await makeKernel({}, "drafts-list")));
after(() => k.kernel.close());

async function setup() {
  const mid = await newMatter(k);
  const live = liveTaskIdentity(k, mid, "d0");
  const db = k.kernel.db;
  const doc = createDocx("律师函", [{ heading: "一", paragraphs: ["请付款。"] }]);
  const run = (id: string, snap: object, status = "succeeded"): void =>
    void db.run(
      `INSERT INTO runs (run_id, tenant_id, matter_id, scenario, workflow_version, status, idempotency_key, created_by, input_snapshot) VALUES (?, ?, ?, 'a1.agent_task', 'v', ?, ?, ?, ?)`,
      [id, live.tid, mid, status, id, live.uid, JSON.stringify(snap)],
    );
  const put = (runId: string, filename: string, kind = "agent_report", lineage = `run:${runId}|${filename}`): string => {
    const bytes = /xlsx$/.test(filename) ? createXlsx([{ name: "核对", rows: [["序号", "事项"], [1, "地址"]] }]) : doc;
    const id = putArtifact(k, mid, bytes, { tenant: live.tid, user: live.uid, filename, kind, lineage });
    db.run(`UPDATE artifact_versions SET run_id = ? WHERE artifact_version_id = ?`, [runId, id]);
    return id;
  };
  return { mid, db, run, put };
}

test("三封同名的律师函都列，名字后面写明哪一笔；表格、修订稿也列；清单排在后面", async () => {
  const { mid, db, run, put } = await setup();
  run("run_a", { title: "律师函" });
  run("run_b", { title: "律师函" });
  run("run_c", { title: "审合同" });
  const [a, at, b, c] = [put("run_a", "律师函.docx"), put("run_a", "发送前核对-十月花材款.xlsx", "agent_table"), put("run_b", "律师函.docx"), put("run_c", "补充协议-修订稿.docx", "revision_draft")];
  const thread = (id: string, about: string | undefined, files: [string, string, string][]) =>
    ({ title: "律师函", ...(about ? { about } : {}), follow: null, turns: [{ kind: "run", id, at: "2026-12-24T01:00:00.000Z", files: files.map(([artifact_version_id, filename, kind]) => ({ artifact_version_id, filename, kind, title: filename.replace(/\.\w+$/, ""), version: 1 })) }] }) as any;
  const l = matterDrafts(db, mid, [
    thread("run_a", "十月花材款", [[a, "律师函.docx", "agent_report"], [at, "发送前核对-十月花材款.xlsx", "agent_table"]]),
    thread("run_b", undefined, [[b, "律师函.docx", "agent_report"]]),
    thread("run_c", undefined, [[c, "补充协议-修订稿.docx", "revision_draft"]]),
  ]);
  assert.deepEqual(new Set(l.map((x) => x.title)), new Set(["律师函 · 十月花材款", "律师函 · 12月24日起草", "补充协议-修订稿", "发送前核对-十月花材款"]));
  assert.equal(l.at(-1)!.artifact_version_id, at, "表格排最后");
  assert.equal(new Set(l.map((x) => x.artifact_version_id)).size, 4);
});

test("追问和它接着的那次报同一件事；追问还在跑，那一组照样写明是哪一笔；第一次还在跑的不写", async () => {
  const { mid, run, put } = await setup();
  run("run_x1", { title: "催款函" });
  put("run_x1", "催款函.docx");
  put("run_x1", "核对-八月绿植费.xlsx", "agent_table");
  run("run_x2", { title: "催款函", followup_of: "run_x1" }, "running");
  put("run_x2", "催款函.docx", "agent_report", "run:run_x1|催款函.docx");
  run("run_y1", { title: "催款函" }, "running");
  put("run_y1", "核对-十月花材款.xlsx", "agent_table");
  const rows = (await k.inv("artifacts.list", { matter_id: mid })).artifacts as any[];
  const of = (id: string) => rows.filter((r) => r.run_id === id).map((r) => [r.run_thread, r.run_about]);
  assert.deepEqual(of("run_x2"), [["run_x1", "八月绿植费"]]);
  assert.deepEqual(new Set(of("run_x1").map(String)), new Set(["run_x1,八月绿植费"]));
  assert.equal(of("run_y1")[0]![0], "run_y1");
  assert.ok(!of("run_y1")[0]![1], "做到一半先出的附表，名字里的对象未必是这一封的");
});
