/**
 * 真内核 + 真浏览器的共用接线：把当前源码打成正式包，起一个只读静态服务，给每个内核开一个浏览器页面，
 * 经 window.zrKernel 接上（与安装包同一条通道）。找不到 Playwright 或浏览器时 openRig 返回 null，用例写明原因后跳过。
 */
import { createReadStream, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";

const { forUi } = createRequire(import.meta.url)("../electron/kernel-events.cjs") as { forUi: (m: unknown) => object | null };

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const MIME: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2" };
export const NO_BROWSER = "没有找到 Playwright 或浏览器：npm i -g playwright && npx playwright install chromium，或设 KWL_PLAYWRIGHT";

/** args：另开调试端口（安装包验收驱动从这个端口接上）。 */
export async function browserOf(args: string[] = []): Promise<any | null> {
  for (const c of [process.env.KWL_PLAYWRIGHT, "playwright", join(dirname(process.execPath), "..", "lib", "node_modules", "playwright", "index.mjs")]) {
    if (!c) continue;
    try {
      return await (await import(c)).chromium.launch({ headless: true, args });
    } catch {
      /* 换下一处 */
    }
  }
  return null;
}

export type Invoke = (method: string, params: unknown) => Promise<unknown>;
export interface Seat {
  page: any;
  open: (hash: string) => Promise<void>;
  seen: (text: string | RegExp) => Promise<void>;
  skipGuide: () => Promise<void>;
  /** 内核广播（安装包里由主进程转给界面）：k.onBroadcast((m) => seat.emit(m))。 */
  emit: (msg: unknown) => void;
}
export interface Rig {
  browser: any;
  base: string;
  errors: string[];
  /** editor：这台电脑的编辑器请求交给谁（内核的 editorRequest）；给了就默认用“版面”看稿。 */
  seat: (inv: Invoke, viewport?: { width: number; height: number }, on?: any, editor?: (r: any) => Promise<any>) => Promise<Seat>;
  close: () => Promise<void>;
}

export async function openRig(): Promise<Rig | null> {
  const browser = await browserOf();
  if (!browser) return null;
  const out = mkdtempSync(join(tmpdir(), "kwl-render-"));
  // 打包会把 NODE_ENV 改成 production；不还原的话，随后在同一进程里起的测试控制面会按正式环境要密钥
  const env = process.env.NODE_ENV;
  const { build } = await import("vite");
  await build({ root: ROOT, configFile: join(ROOT, "vite.config.ts"), logLevel: "error", build: { outDir: out, emptyOutDir: true } });
  if (env === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = env;
  // 页面只许嵌自己与 kwl-office；浏览器里编辑器在另一个本机端口，只在这份临时产物里放开
  const page0 = join(out, "index.html");
  writeFileSync(page0, readFileSync(page0, "utf8").replace("frame-src 'self' kwl-office:", "frame-src 'self' http://127.0.0.1:*"));
  const server = createServer((req, res) => {
    const f = join(out, decodeURIComponent((req.url ?? "/").split("?")[0]!).replace(/^\/+/, "") || "index.html");
    if (!f.startsWith(out) || !existsSync(f)) return void res.writeHead(404).end();
    res.writeHead(200, { "content-type": MIME[extname(f)] ?? "application/octet-stream" });
    createReadStream(f).pipe(res);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/index.html`;
  const errors: string[] = [];
  const editors: ReturnType<typeof createServer>[] = [];
  /** 桌面端由 kwl-office 协议转给内核；浏览器里打不开自定义协议，另开一个本机来源做同样的转发。 */
  const editorOrigin = async (handle: (r: any) => Promise<any>): Promise<string> => {
    const s = createServer((req, res) => {
      void (async () => {
        const u = new URL(req.url ?? "/", "http://127.0.0.1");
        const chunks: Buffer[] = [];
        for await (const c of req) chunks.push(c as Buffer);
        const r = await handle({ method: req.method ?? "GET", path: u.pathname, query: u.searchParams, body: chunks.length ? Buffer.concat(chunks) : undefined });
        res.writeHead(r.status, r.headers).end(r.body);
      })().catch(() => (res.headersSent ? res.end() : res.writeHead(503).end()));
    });
    await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
    editors.push(s);
    return `http://127.0.0.1:${(s.address() as { port: number }).port}`;
  };
  const seat = async (inv: Invoke, viewport = { width: 1280, height: 800 }, on: any = browser, editor?: (r: any) => Promise<any>): Promise<Seat> => {
    const origin = editor ? await editorOrigin(editor) : null;
    const page = await (await on.newContext({ viewport })).newPage();
    page.setDefaultTimeout(10_000); // 点不到就早点红，不等默认的 30 秒
    page.on("pageerror", (e: Error) => errors.push(e.message));
    await page.exposeFunction("__kernel", async (method: string, params: unknown) => {
      try {
        return { ok: true, result: await inv(method, params ?? {}) };
      } catch (e) {
        return { ok: false, error: { code: (e as { code?: string }).code ?? "internal", message: (e as Error).message } };
      }
    });
    await page.addInitScript((editorAt: string | null) => {
      const w = window as any;
      if (editorAt && location.origin === editorAt) return; // 编辑器自己的框架，不装应用的接口
      // 没给编辑器来源的用例按“逐段”看稿
      try {
        if (!localStorage.getItem("kwl.doc.view")) localStorage.setItem("kwl.doc.view", editorAt ? "layout" : "blocks");
      } catch {
        /* 空白页没有存储 */
      }
      w.zrKernel = {
        platform: "darwin",
        frameless: false,
        ...(editorAt ? { editorOrigin: editorAt } : {}),
        onEvent: (cb: (m: unknown) => void) => {
          const on = (e: Event): void => cb((e as CustomEvent).detail);
          window.addEventListener("__kernel_event", on);
          return () => window.removeEventListener("__kernel_event", on);
        },
        setWindowTheme: () => {},
        updateStatus: async () => null,
        rendererNet: async () => ({ blocked: 0 }),
        reportUnsaved: (n: number) => void (w.__unsaved = n),
        onSaveNow: (cb: () => Promise<number>) => {
          w.__saveNow = cb;
          return () => {};
        },
        invoke: async (m: string, p: unknown) => {
          const r = await w.__kernel(m, p);
          if (!r.ok) throw Object.assign(new Error(r.error.message), { code: r.error.code });
          return r.result;
        },
      };
    }, origin);
    return {
      page,
      // 与安装包同一道转发：不在表里的类型、字段不合格的到不了界面
      emit: (msg) => {
        const ui = forUi(msg);
        if (ui) void page.evaluate((m: unknown) => window.dispatchEvent(new CustomEvent("__kernel_event", { detail: m })), ui).catch(() => {});
      },
      open: async (hash) => void (await page.goto(`${base}#${hash}`)),
      seen: async (text) => void (await page.getByText(text).first().waitFor({ timeout: 15_000 })),
      /** 新装第一次打开有上手导览，和律师一样点“跳过”。 */
      skipGuide: async () => {
        const skip = page.getByRole("button", { name: "跳过", exact: true }).first();
        await skip.waitFor({ timeout: 10_000 }).then(() => skip.click(), () => {});
      },
    };
  };
  return {
    browser,
    base,
    errors,
    seat,
    close: async () => {
      await browser.close();
      server.close();
      for (const s of editors) {
        s.closeAllConnections();
        s.close();
      }
      rmSync(out, { recursive: true, force: true });
    },
  };
}
