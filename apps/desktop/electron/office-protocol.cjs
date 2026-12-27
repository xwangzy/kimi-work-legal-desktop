/**
 * 文书编辑器（ONLYOFFICE）的专用协议 kwl-office://editor/（V57）。
 *
 * 编辑器网页与应用界面不同源：编辑器拿不到界面的数据，也没有调用内核方法的通道（preload 不进子框架，IPC 只认主框架）。
 * 静态文件（编辑器自带的脚本、图标）由主进程直接读随包目录；其余——文书内容、协同消息、宿主页——转给内核的编辑器主机。
 * 只收 GET 与 POST，不连网；页面的内容安全策略由内核随页面给出，只许连自己。
 */
const path = require("node:path");
const { contentTypeOf } = require("./app-protocol.cjs");

const OFFICE_SCHEME = "kwl-office";
const OFFICE_ORIGIN = `${OFFICE_SCHEME}://editor`;
const TYPES = { ".bin": "application/octet-stream", ".mem": "application/octet-stream", ".cur": "image/x-icon", ".template": "text/plain; charset=utf-8" };
const STATIC = new Set([".js", ".mjs", ".css", ".json", ".svg", ".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".woff2", ".woff", ".ttf", ".wasm", ".txt", ...Object.keys(TYPES)]);
/** 这几样虽在编辑器目录下，内容由内核给（字体清单按本机字体生成；中文用词统一过；用不着的脚本给空文件） */
const DYNAMIC = [/^\/sdkjs\/common\/AllFonts\.js$/, /\/locale\/zh\.json$/, /^\/sdkjs\/common\/spell\//, /^\/web-apps\/vendor\/socketio\//];
const BODY_MAX = 60 * 1024 * 1024;

/** 地址不是本协议、含非法字符时为 null；path 已去掉编辑器自己加的版本号前缀。 */
function parseOfficeUrl(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (`${u.protocol}//${u.host}` !== OFFICE_ORIGIN) return null;
  let p;
  try {
    p = decodeURIComponent(u.pathname);
  } catch {
    return null;
  }
  if (p.includes("\0") || p.includes("\\")) return null;
  return { path: p.replace(/^\/\d+\.\d+\.\d+[.-]\w+\//, "/"), query: u.search.slice(1) };
}

/** 能由主进程直接读的静态文件；不是静态文件或跑出目录的返回 null（交内核处理，内核自己再核一遍）。 */
function staticFile(webDir, p) {
  if (!webDir || !/^\/(?:web-apps|sdkjs)\//.test(p) || DYNAMIC.some((re) => re.test(p))) return null;
  if (!STATIC.has(path.extname(p).toLowerCase())) return null;
  const root = path.resolve(webDir);
  const file = path.resolve(root, `.${p}`);
  return file.startsWith(root + path.sep) ? file : null;
}

function handleOfficeProtocol(protocol, { webDir, readFile, request }) {
  protocol.handle(OFFICE_SCHEME, async (req) => {
    const gone = () => new Response("", { status: 404 });
    const at = req.method === "GET" || req.method === "POST" ? parseOfficeUrl(req.url) : null;
    if (!at) return gone();
    const file = req.method === "GET" ? staticFile(webDir(), at.path) : null;
    if (file) {
      try {
        return new Response(await readFile(file), { status: 200, headers: { "content-type": TYPES[path.extname(file).toLowerCase()] ?? contentTypeOf(file), "x-content-type-options": "nosniff", "cache-control": "max-age=86400" } });
      } catch {
        return gone();
      }
    }
    let body;
    if (req.method === "POST") {
      if (Number(req.headers.get("content-length") ?? 0) > BODY_MAX) return new Response("", { status: 413 });
      body = new Uint8Array(await req.arrayBuffer());
      if (body.byteLength > BODY_MAX) return new Response("", { status: 413 });
    }
    const r = await request({ method: req.method, path: at.path, query: at.query, ...(body ? { body } : {}) });
    if (!r || typeof r.status !== "number") return new Response("", { status: 503 });
    return new Response(r.body, { status: r.status, headers: { ...r.headers, "x-content-type-options": "nosniff" } });
  });
}

module.exports = { OFFICE_SCHEME, OFFICE_ORIGIN, parseOfficeUrl, staticFile, handleOfficeProtocol };
