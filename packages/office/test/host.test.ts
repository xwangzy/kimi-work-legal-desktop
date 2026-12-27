/** 编辑器主机：只给会话里的内容、不出目录；自动保存不丢不重；用词统一。引擎用替身，真实引擎见 engine.test.ts。 */
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { DomainError } from "@zr-legal/domain";
import { EditorHost, type HostResponse, type OfficeConverter, writeSelection, zhWords } from "../src/index.ts";

const dir = mkdtempSync(join(tmpdir(), "kwl-office-"));
after(() => rmSync(dir, { recursive: true, force: true }));
mkdirSync(join(dir, "web/web-apps/apps/documenteditor/main/locale"), { recursive: true });
writeFileSync(join(dir, "web/web-apps/apps/documenteditor/main/index.html"), "<html><head><title>x</title></head></html>");
writeFileSync(join(dir, "web/web-apps/apps/documenteditor/main/locale/zh.json"), JSON.stringify({ a: "同意当前更改", b: "跟踪更改" }));
writeFileSync(join(dir, "secret.txt"), "不该读到");
writeFileSync(join(dir, "font_selection.bin"), writeSelection([]));
writeFileSync(join(dir, "AllFonts.js"), 'window["__fonts_files"] = [];\nwindow["__fonts_infos"] = [];');

const calls: { changes: number; author?: string | undefined }[] = [];
const converter = {
  convert: async (r: any) => {
    if (r.to === "editor") return { bytes: Buffer.from("BIN:" + r.from), media: new Map([["image1.png", Buffer.from("png")]]), ms: 1, sandboxed: true };
    const items = (r.changes ?? []).flatMap((c: any) => c.items);
    calls.push({ changes: items.length, author: r.modifiedBy });
    return { bytes: Buffer.from(`DOCX:${items.join("")}`), media: new Map(), ms: 1, sandboxed: true };
  },
} as unknown as OfficeConverter;
const host = new EditorHost({ converter, assetsRoot: join(dir, "web"), webRoot: fileURLToPath(new URL("../web", import.meta.url)), fontIndex: join(dir, "AllFonts.js"), embedder: "kwl://app", rights: { branding: true, customization: true, advancedApi: true } });
after(() => host.dispose());
const get = (path: string, query = ""): Promise<HostResponse> => host.handle({ method: "GET", path, query: new URLSearchParams(query) } as any);
const post = (path: string, body: unknown): Promise<HostResponse> => host.handle({ method: "POST", path, query: new URLSearchParams(), body: Buffer.from(JSON.stringify(body)) } as any);
const user = { id: "u1", name: "甲律师" };
const sidOf = (page: string): string => new URLSearchParams(page.split("?")[1]).get("s")!;
const change = (items: string[]): unknown => ({ msg: { type: "saveChanges", changes: JSON.stringify(items), startSaveChanges: true, endSaveChanges: true, deleteIndex: -1, releaseLocks: true } });
const join1 = (sid: string): Promise<HostResponse> => post(`/link/${sid}`, [{ connect: 1 }, { msg: { type: "auth", openCmd: { c: "open" } } }]);

test("出不了编辑器目录；宿主页与编辑器主页都带内容安全策略，只许应用自己嵌", async () => {
  for (const p of ["/web-apps/../../secret.txt", "/web-apps/%2e%2e/%2e%2e/secret.txt", "/kwl/../secret.txt", "/etc/passwd", "/fonts/99"]) assert.equal((await get(p)).status, 404, p);
  for (const p of ["/host.html", "/10.0.0-16/web-apps/apps/documenteditor/main/index.html"]) {
    const r = await get(p);
    assert.equal(r.status, 200, p);
    const csp = r.headers["content-security-policy"]!;
    assert.match(csp, /default-src 'none'/);
    assert.match(csp, /connect-src 'self' data: blob:/);
    assert.match(csp, /frame-ancestors 'self' kwl:\/\/app$/);
  }
  const main = String((await get("/web-apps/apps/documenteditor/main/index.html")).body);
  assert.ok(main.indexOf("/kwl/link.js") < main.indexOf("<title>"), "连接脚本先于编辑器自己的脚本");
  assert.match(String((await get("/kwl/tokens.css")).body), /--kwl-bg-surface: var\(--kwl-p-white\)/);
});

test("别的会话号、猜的会话号拿不到内容", async () => {
  const { page } = host.open({ bytes: Buffer.from("一"), ext: "docx", title: "a.docx", user, view: false, trackChanges: true, theme: "light" });
  const sid = sidOf(page);
  await host.opened(sid);
  assert.equal(String((await get(`/doc-files/${sid}/Editor.bin`)).body), "BIN:一");
  assert.equal((await get(`/doc-files/${sid}x/Editor.bin`)).status, 404);
  assert.equal((await get(`/doc-files/${sid}/media/../Editor.bin`)).status, 404);
  await host.close(sid);
  assert.equal((await get(`/doc-files/${sid}/Editor.bin`)).status, 404, "关掉后内容不再给");
});

test("自动保存：交出来的是到此刻为止的全部改动；没存上会保留，下次带上；没有新改动不重复存", async () => {
  const saved: string[] = [];
  let fail = true;
  const { sid } = host.open({ bytes: Buffer.from("二"), ext: "docx", title: "b.docx", user, view: false, trackChanges: true, theme: "light", onAutosave: async (o) => { if (fail) throw new Error("磁盘满"); saved.push(String(o.bytes)); } });
  await host.opened(sid);
  await join1(sid);
  await post(`/link/${sid}`, [change(["甲"])]);
  await assert.rejects(host.save(sid), /磁盘满/);
  assert.equal(host.state(sid)!.stored, 0);
  await post(`/link/${sid}`, [change(["乙"])]);
  fail = false;
  await host.save(sid);
  await host.save(sid);
  assert.deepEqual(saved, ['DOCX:"甲""乙"']);
  assert.deepEqual(calls.at(-1), { changes: 2, author: "甲律师" });
  assert.deepEqual(host.state(sid)!.contributors, { u1: "甲律师" });
  // 关之前没存的也存
  await post(`/link/${sid}`, [change(["丙"])]);
  await host.close(sid);
  assert.equal(saved.at(-1), 'DOCX:"甲""乙""丙"');
});

test("只看的会话写不进任何改动；形状不对的消息不理会", async () => {
  const { sid } = host.open({ bytes: Buffer.from("三"), ext: "docx", title: "c.docx", user, view: true, trackChanges: false, theme: "light" });
  await host.opened(sid);
  await join1(sid);
  await post(`/link/${sid}`, [change(["坏"]), { msg: { type: "saveChanges", changes: "不是数组" } }, { msg: null }, 7, { msg: { type: "constructor" } }]);
  assert.equal(host.state(sid)!.rev, 0);
  await host.close(sid);
});

test("不认识的格式当场说明能开哪些", () => {
  assert.throws(() => host.open({ bytes: Buffer.from(""), ext: "exe", title: "x.exe", user, view: true, trackChanges: false, theme: "light" }), /可以编辑的有 Word、Excel、PPT 和 WPS/);
});

test("编辑器中文用词：修订、接受、拒绝；改正繁体字；还是合法 JSON", async () => {
  const j = JSON.parse(String((await get("/web-apps/apps/documenteditor/main/locale/zh.json")).body));
  assert.deepEqual(j, { a: "接受当前更改", b: "修订" });
  assert.equal(zhWords('{"x":"同意","y":"否决所有更改","z":"縮放{0}%","w":"{0}不再使用“跟踪更改”。"}'), '{"x":"接受","y":"拒绝所有更改","z":"缩放{0}%","w":"{0}不再使用修订。"}');
  assert.equal(zhWords('{"DE.Controllers.Main.textChangesSaved":"所有更改已保存","Common.Views.Header.textSaveBegin":"保存中..."}'), '{"DE.Controllers.Main.textChangesSaved":"","Common.Views.Header.textSaveBegin":""}', "存没存上以页面写的为准");
});
