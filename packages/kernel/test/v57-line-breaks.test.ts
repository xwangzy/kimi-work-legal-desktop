/** V57 架构第十九轮 N2：文书页叫 AI 改一段，这一段本来就分行的（开户行、户名、账号一行一个）改完仍分行；本来是一整段的，不会多出换行。内容虚构。 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { ModelBroker } from "@zr-legal/model-broker";
import { createDocx, readZipEntries, writeZip } from "@zr-legal/docx-engine";
import { makeKernel, type TestKernel } from "./helpers.ts";
import { newMatter, putArtifact, until } from "./v55-helpers.ts";

let k: TestKernel;
const who = { tenant: "ten_test-firm", user: "usr_test-firm_test-lawyer" };
before(async () => {
  k = await makeKernel({ ZR_TOKENIZE: "1" });
});
after(() => k.kernel.close());

const account = "开户行：云溪银行@@户名：东棠贸易行@@账号：1234567890";
const letter = (): Buffer =>
  writeZip(
    [...readZipEntries(createDocx("催款函", [{ heading: "一、收款", paragraphs: ["请付至下列账户。", account, "请于五日内付清全部款项。"] }]))].map(([name, data]) => ({
      name,
      data: name === "word/document.xml" ? Buffer.from(data.toString("utf8").replace(/<w:t([^>]*)>([^<]*@@[^<]*)<\/w:t>/g, (_m, _a, t: string) => t.split("@@").map((x) => `<w:t xml:space="preserve">${x}</w:t>`).join("<w:br/>"))) : data,
    })),
  );

async function ask(tag: string, find: string, text: string, said = "照客户说的改"): Promise<string> {
  const M = await newMatter(k);
  const A = putArtifact(k, M, letter(), { ...who, lineage: `breaks-${tag}` });
  const page = await k.inv("drafts.open", { artifact_version_id: A });
  const at = page.blocks.findIndex((x: any) => x.text.includes(find));
  const { request_id } = await k.inv("requests.add", { artifact_version_id: A, blocks: [page.blocks[at].key], text: said });
  const chat = ModelBroker.prototype.chat;
  let n = 0;
  (ModelBroker.prototype as any).chat = async () => (n++ > 0 ? { content: "好了", toolCalls: [] } : { content: null, toolCalls: [{ id: "a", type: "function", function: { name: "replace_paragraph", arguments: JSON.stringify({ block: `P${at + 1}`, text, reason: "照意见" }) } }] });
  try {
    await k.inv("requests.run", { artifact_version_id: A, request_ids: [request_id] });
    await until(async () => (await k.inv("drafts.status", { artifact_version_id: A })).running === null);
  } finally {
    ModelBroker.prototype.chat = chat;
  }
  const last = (await k.inv("drafts.status", { artifact_version_id: A })).latest_artifact_version_id;
  return (await k.inv("drafts.open", { artifact_version_id: last })).blocks[at].text;
}

test("本来分三行的一段：改完仍是三行；多写的空行去掉", async () => {
  assert.equal(await ask("lines", "开户行", "开户行：云溪银行东棠支行\n\n户名：东棠贸易行\n账号：1234567890"), "开户行：云溪银行东棠支行\n户名：东棠贸易行\n账号：1234567890");
});

test("本来是一整段的：律师叫分行写、写回来一行一个“名目：内容”的，照样分行（架构第二十轮 S9）", async () => {
  assert.equal(await ask("split", "付至下列", "付至甲账户。\n付至乙账户。", "分两行写"), "付至甲账户。\n付至乙账户。");
  assert.equal(await ask("rows", "付至下列", "开户行：云溪银行\n户名：东棠贸易行\n账号：1234567890"), "开户行：云溪银行\n户名：东棠贸易行\n账号：1234567890");
});

test("本来是一整段的：文字里夹带的换行去掉", async () => {
  assert.equal(await ask("one", "五日内付清", "请于七日内\n付清全部款项。"), "请于七日内付清全部款项。");
});
