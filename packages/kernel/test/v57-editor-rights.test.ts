/** V57 编辑器开着的时候人被移出、改成只看或事项结案：之后写的不进工作副本，也不合成版本；已停用的电脑不能导出。 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { DomainError } from "@zr-legal/domain";
import { editBlockText, projectDocx } from "@zr-legal/docx-engine";
import { createEditorApi } from "../src/services/editor-api.ts";
import { commitIdleDrafts, draftOf, type PageDeps } from "../src/services/doc-page.ts";
import { makeKernel, type TestKernel } from "./helpers.ts";
import { answerDocx, newMatter, putArtifact } from "./v55-helpers.ts";

let k: TestKernel;
let M = "";
let deps: PageDeps;
const id = { tenantId: "ten_test-firm", userId: "usr_test-firm_test-lawyer" } as any;
before(async () => {
  k = await makeKernel();
  M = await newMatter(k);
  deps = { db: k.kernel.db, blobs: k.kernel.blobs, tenantId: id.tenantId, memberName: () => "测试律师" } as unknown as PageDeps;
});
after(() => k.kernel.close());

/** 只替掉编辑器网页那一头：底稿、权限、工作副本都走真的。 */
function editor(may: { write: boolean }) {
  let doc: any = null;
  const host = {
    open: (d: any) => ((doc = d), { sid: "s1", page: "/host.html" }),
    opened: async () => undefined,
    save: async () => undefined,
    close: async () => undefined,
    state: () => null,
    midOf: () => null,
  };
  const api = createEditorApi({
    depsOf: () => deps,
    requireArtifact: (a: string) => k.kernel.db.get(`SELECT * FROM artifact_versions WHERE artifact_version_id = ?`, [a]),
    requireMatterWriter: () => {
      if (!may.write) throw new DomainError("forbidden", "你在这个事项里是“只看”：不能修改这个事项，请找负责人", 403);
    },
    engine: { available: true, host: async () => host },
    rooms: { open: async () => null },
    nameOf: () => "测试律师",
    isMember: () => true,
    aiBlock: () => null,
    audit: () => undefined,
    notify: () => undefined,
  } as any);
  return { api, doc: () => doc };
}
const write = (b: Buffer, text: string): Buffer => editBlockText(b, projectDocx(b).blocks.findIndex((x) => x.text.includes("显然与事实不符")), text, { author: "测试律师" });

test("开着编辑器时被改成只看：自动保存、点保存都不写，原因说得清", async () => {
  const A = putArtifact(k, M, answerDocx(), { tenant: id.tenantId, user: id.userId, lineage: "r1" });
  const may = { write: true };
  const e = editor(may);
  const { sid } = (await e.api["editor.open"]!({ artifact_version_id: A }, id)) as any;
  await e.doc().onAutosave({ bytes: write(e.doc().bytes, "原告主张已交付全部货物，与事实不符。"), rev: 1 });
  const saved = draftOf(deps, A, id.userId)!;
  assert.equal(saved.rev, 1);
  may.write = false;
  await assert.rejects(e.doc().onAutosave({ bytes: write(e.doc().bytes, "被移出以后写的。"), rev: 2 }), /只看/);
  await assert.rejects(async () => e.api["editor.save"]!({ sid, commit: true }, id), /只看/);
  assert.equal(draftOf(deps, A, id.userId)!.sha256, saved.sha256, "工作副本停在被移出之前");
});

test("空闲合成版本也逐份看还能不能写", async () => {
  const A = putArtifact(k, M, answerDocx(), { tenant: id.tenantId, user: id.userId, lineage: "r2" });
  const e = editor({ write: true });
  await e.api["editor.open"]!({ artifact_version_id: A }, id);
  await e.doc().onAutosave({ bytes: write(e.doc().bytes, "空闲前写的一句。"), rev: 1 });
  const later = Date.now() + 3_600_000;
  const mine = (made: string[]): boolean => made.some((v) => k.kernel.db.get<any>(`SELECT lineage FROM artifact_versions WHERE artifact_version_id = ?`, [v])?.lineage === "r2");
  assert.equal(mine(commitIdleDrafts(deps, id.userId, () => false, later)), false);
  assert.ok(draftOf(deps, A, id.userId), "写的还留在工作副本里");
  assert.equal(mine(commitIdleDrafts(deps, id.userId, () => true, later)), true);
});
