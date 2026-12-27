/** 助手写稿时把代号的外框写掉（V56 真实任务：尽调报告里 91 处“9X”“JEEGBM”换不回真名）：整串认得的补全，截短的打回让它写完整。 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { findTokens, reframeTokens, tokenInitials } from "@zr-legal/tokenizer";
import { readZipText } from "@zr-legal/docx-engine";
import { mintTaskToken } from "../src/identity.ts";
import { importBytes, liveTaskIdentity, makeKernel, type TestKernel } from "./helpers.ts";

const T = ["〔自然人·9X797K〕", "〔自然人·JEEGBM〕", "〔机构·H0VZQ5〕", "〔自然人·482915〕"].map((token) => ({ token }));

test("写掉外框、只剩一半括号、丢了间隔号的都补成完整写法；写对的不动", () => {
  const f = (t: string) => reframeTokens(t, T).text;
  assert.equal(f("创始人9X797K与JEEGBM、〔H0VZQ5〕共同承担"), "创始人〔自然人·9X797K〕与〔自然人·JEEGBM〕、〔机构·H0VZQ5〕共同承担");
  assert.equal(f("由自然人9X797K担任"), "由〔自然人·9X797K〕担任");
  assert.equal(f("由〔自然人·9X797K〕担任"), "由〔自然人·9X797K〕担任");
  assert.equal(f("同一义务（H0VZQ5、JEEGBM）"), "同一义务（〔机构·H0VZQ5〕、〔自然人·JEEGBM〕）");
});

test("不是代号的不动：长编号的一段、金额、纯数字代号、方括号里的空白", () => {
  for (const t of ["合同编号RC-JEEGBM-01", "AJEEGBM2", "支付482915元", "交割后〔30—60日〕内", "5G、4S店、3C认证、A4纸、24H"]) {
    const r = reframeTokens(t, T);
    assert.deepEqual([r.text, r.fixed, r.short], [t, 0, []], t);
  }
});

test("截短了的不猜是谁，列出来", () => {
  assert.deepEqual(reframeTokens("创始人9X承担赔偿", T), { text: "创始人9X承担赔偿", fixed: 0, short: [{ written: "9X", token: "〔自然人·9X797K〕" }] });
});

test("用头一个字母代替人名（V56 真实尽调 67 处“W个人被执行”）：认出来，两个人同一个字母开头的都列出；编号、单位、字母变量不算", () => {
  const W = [...T, { token: "〔自然人·WGHJZG〕" }, { token: "〔自然人·WDTJ24〕" }];
  const f = (t: string) => tokenInitials(t, W).map((x) => [x.written, x.count, x.sample, x.tokens.length]);
  assert.deepEqual(f("W个人被执行1,150万元，70%股东W签字加公章；〔自然人·WGHJZG〕另有说明"), [["W", 2, "W个人", 2]]);
  for (const t of ["W座三层、W轮融资、W公司、方案W的报价", "功率500W以上、附件W所列", "取 W=10，“W”表示重量", "J类岗位"]) assert.deepEqual(f(t), [], t);
});

/** 助手一侧：任务令牌加本机工具管道，和真实任务走同一条路。 */
async function agentTools(k: TestKernel, matterId: string, label: string) {
  const { Agent, fetch } = await import("undici");
  const l = liveTaskIdentity(k, matterId, label);
  const token = mintTaskToken({ tid: l.tid, uid: l.uid, mid: l.mid, rid: l.rid, aid: l.aid, fen: l.fence, fx: ["read", "write_draft"], scope: ["tool:legal"] }, 300);
  const dispatcher = new Agent({ connect: { socketPath: k.kernel.pipePath } });
  let id = 0;
  const raw = async (name: string, args: unknown): Promise<any> =>
    (await fetch("http://tools.kwl/mcp", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method: "tools/call", params: { name, arguments: args } }), dispatcher })).json();
  const call = async (name: string, args: unknown): Promise<any> => {
    const r = await raw(name, args);
    assert.equal(r.result?.isError, false, `${name}: ${JSON.stringify(r).slice(0, 400)}`);
    return r.result.structuredContent;
  };
  return Object.assign(call, { raw });
}

let tk: TestKernel;
before(async () => void (tk = await makeKernel({}, "v56-bare-codes")));
after(async () => void (await tk.kernel.close()));

test("真实工具链：正文写掉外框，导出仍是真名；写成一半的打回并说明怎么写", { timeout: 120_000 }, async () => {
  const { matter } = await tk.inv("matters.create", { title: "增资尽调", stance: "投资方", consent_status: "agreed" });
  await tk.inv("matters.parties.upsert", { matter_id: matter.matter_id, name: "方景行", kind: "person" });
  const doc = await importBytes(tk.inv, matter.matter_id, "访谈.txt", Buffer.from("创始人方景行持股70%。", "utf8"), "text/plain");
  const call = await agentTools(tk, matter.matter_id, "v56_bare");
  {
    const ex = await call("materials.read_excerpt", { parse_version_id: doc.parse_version_id, char_start: 0, char_end: 100 });
    const tok = findTokens(ex.text).find((t: string) => t.startsWith("〔自然人"))!;
    const code = tok.slice(5, -1);
    const r = await call("docx.render_report", { title: "尽调报告", sections: [{ heading: "一、结论", paragraphs: [`由创始人${code}承担赔偿责任。`] }] });
    const dl = await tk.inv("artifacts.download", { artifact_version_id: r.artifact_version_id });
    const text = (readZipText(Buffer.from(dl.data_base64, "base64"), "word/document.xml") ?? "").replace(/<[^>]+>/g, "");
    assert.match(text, /由创始人方景行承担赔偿责任/);
    assert.ok(!text.includes(code));
    if (/[A-Z]/.test(code.slice(0, 5))) {
      const cut = await call.raw("docx.render_report", { title: "尽调报告", sections: [{ heading: "一、结论", paragraphs: [`由创始人${code.slice(0, 5)}承担赔偿责任。`] }] });
      assert.match(JSON.stringify(cut), /代号没有写完整/);
    }
  }
});

test("表格一格里传来对象：拒收并说明，不把代码写进要递交的证据目录；包了一层的文字照取", { timeout: 120_000 }, async () => {
  const { matter } = await tk.inv("matters.create", { title: "劳动争议", stance: "用人单位", consent_status: "agreed" });
  const call = await agentTools(tk, matter.matter_id, "v56_odd_cell");
  const table = (cell: unknown) => ({ title: "证据目录", sheets: [{ name: "证据目录", columns: ["编号", "名称", "备注"], rows: [["证据一", "微信记录", cell]] }] });
  for (const odd of [{ __probe_invalid__: true }, [{ a: 1 }]]) assert.match(JSON.stringify(await call.raw("xlsx.render_table", table(odd))), /第 1 行“备注”传来的不是一格的内容/);
  const made = await call("xlsx.render_table", table({ text: "原件在人事部" }));
  const bytes = async (id: string) => Buffer.from((await tk.inv("artifacts.download", { artifact_version_id: id })).data_base64, "base64");
  const { xlsxToText } = await import("@zr-legal/docx-engine");
  assert.match(xlsxToText(await bytes(made.artifact_version_id)).text, /原件在人事部/);
  const doc = JSON.stringify(await call.raw("docx.render_report", { title: "情况说明", sections: [{ heading: "一、情况", paragraphs: [{ __probe_invalid__: true }] }] }));
  assert.ok(/isError":true|"error"/.test(doc), doc.slice(0, 300));
});

test("劳动案里的“N”“2N”“N+1”是经济补偿的写法，不当成代号写短了；别处的单字母照拦", () => {
  const table = [{ token: "〔自然人·N7Q2MX〕" }, { token: "〔自然人·2NKQ7X〕" }];
  const text = "主位请求二倍赔偿金（2N）199,839.96元，备位请求N即6个月经济补偿；代通知金按N+1的算法不适用，N的基数含年终奖。";
  assert.deepEqual(tokenInitials(text, table), []);
  assert.deepEqual(reframeTokens(text, table).short, []);
  assert.equal(tokenInitials("70%股东N签字，N个人被执行1,150万元。", table)[0]?.count, 2);
});
