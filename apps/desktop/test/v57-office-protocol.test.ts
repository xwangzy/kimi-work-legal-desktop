/** V57 编辑器专用协议：静态文件只出随包目录；其余交内核；编辑器来源不能当主窗口，也去不了别处。 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { test } from "node:test";

const req = createRequire(import.meta.url);
const { handleOfficeProtocol, parseOfficeUrl, staticFile } = req("../electron/office-protocol.cjs");
const { createUrlPolicy } = req("../electron/url-policy.cjs");

test("地址：只认本协议，去掉版本号前缀，非法字符不收", () => {
  assert.deepEqual(parseOfficeUrl("kwl-office://editor/10.0.0-16/web-apps/a.js?x=1"), { path: "/web-apps/a.js", query: "x=1" });
  for (const u of ["https://editor/web-apps/a.js", "kwl-office://other/a.js", "kwl-office://editor/a%00.js", "kwl-office://editor/a%5C..%5Cb.js", "kwl-office://editor/%E0%A4%A", "不是地址"]) assert.equal(parseOfficeUrl(u), null, u);
});

test("静态文件：不出目录；字体清单、中文用词、连接脚本、网页交内核", () => {
  assert.equal(staticFile("/pkg/web", "/sdkjs/word/sdk-all.js"), resolve("/pkg/web/sdkjs/word/sdk-all.js"));
  for (const p of ["/web-apps/../../x.js", "/kwl/host.js", "/host.html", "/doc-files/s/Editor.bin", "/web-apps/apps/documenteditor/main/index.html", "/sdkjs/common/AllFonts.js", "/web-apps/apps/documenteditor/main/locale/zh.json", "/web-apps/vendor/socketio/socket.io.min.js"]) assert.equal(staticFile("/pkg/web", p), null, p);
  assert.equal(staticFile(null, "/sdkjs/word/sdk-all.js"), null, "没有随包引擎时不读盘");
});

test("请求：只收 GET、POST；内核没回话给 503；过大的不收", async () => {
  let fn: any;
  const asked: any[] = [];
  handleOfficeProtocol({ handle: (_: string, f: any) => (fn = f) }, { webDir: () => "/pkg/web", readFile: async (f: string) => (f.endsWith("ok.js") ? "静态" : Promise.reject(new Error("无"))), request: async (r: any) => (asked.push(r), r.path === "/down" ? null : { status: 200, headers: { "content-type": "text/plain" }, body: "内核" }) });
  // 标准的 Request 不收自定义协议的地址，这里给同形状的对象
  const call = (u: string, method = "GET", body?: string, len?: number): Promise<Response> => fn({ url: u, method, headers: new Headers(len ? { "content-length": String(len) } : {}), arrayBuffer: async () => new TextEncoder().encode(body ?? "").buffer });
  assert.equal(await (await call("kwl-office://editor/web-apps/ok.js")).text(), "静态");
  assert.equal((await call("kwl-office://editor/web-apps/no.js")).status, 404);
  assert.equal(await (await call("kwl-office://editor/link/s", "POST", "[]")).text(), "内核");
  assert.equal(new TextDecoder().decode(asked[0].body), "[]");
  assert.equal((await call("kwl-office://editor/down")).status, 503);
  assert.equal((await call("kwl-office://editor/x", "DELETE")).status, 404);
  assert.equal((await call("kwl-office://editor/upload/s", "POST", "", 61 * 1024 * 1024)).status, 413);
});

test("导航：编辑器来源只能待在子框架的两类页面里，主窗口去不了；外站一律不行", () => {
  const p = createUrlPolicy({ isDev: false, devServer: "", devOrigins: [] });
  assert.equal(p.allowedMainNavigation("kwl-office://editor/host.html?s=1"), false);
  assert.equal(p.allowedFrameNavigation("kwl-office://editor/host.html?s=1"), true);
  assert.equal(p.allowedFrameNavigation("kwl-office://editor/web-apps/apps/documenteditor/main/index.html?x"), true);
  for (const u of ["https://example.com/", "kwl://app/index.html", "kwl-office://editor/doc-files/s/Editor.bin", "file:///etc/passwd"]) assert.equal(p.allowedFrameNavigation(u), false, u);
  assert.equal(p.allowedRendererUrl("https://api.onlyoffice.com/"), false);
});
