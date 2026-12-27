/**
 * 文件转换（ONLYOFFICE x2t）：来源文件 → 编辑器格式、Word、Excel、PDF、纯文本。
 *
 * 每次转换一个独立进程、一个独立临时文件夹，用完即删；环境变量只给运行必需的几项（引擎拿不到任何令牌与密钥）；
 * 限时、限并发。转换失败如实报错，不拿半成品当结果。
 */
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { DomainError } from "@zr-legal/domain";
import { FORMAT, type FormatName } from "./formats.ts";
import { sandboxedLaunch } from "./sandbox.ts";

export interface OfficeEngine {
  /** 引擎文件夹（x2t 与它的库、sdkjs、字典）。 */
  home: string;
  /** 字体索引（AllFonts.js；同目录有 font_selection.bin，见 font-catalog.ts）。 */
  fontIndex: string;
  /** 索引里的字体文件：沙箱只放行这些。 */
  fontFiles: readonly string[];
  /** 引擎自身的临时文件夹根。 */
  tempRoot: string;
}

export interface ConvertRequest {
  /** 来源内容。文书在盘上是加密的，解开的内容只进这一次转换的临时文件夹，用完即删。 */
  from: Buffer;
  /** 来源扩展名（不带点）：引擎按扩展名认格式。 */
  fromExt: string;
  to: FormatName;
  /** 随 Editor.bin 一起的图片（从编辑器存回时要带上）。 */
  media?: ReadonlyMap<string, Buffer> | undefined;
  /** 在来源（编辑器格式）上依次应用的改动，按人分段；用来直接合成成品，不经过编辑器界面。 */
  changes?: readonly ChangeRun[] | undefined;
  /** 写进成品属性的“最后修改人”。 */
  modifiedBy?: string | undefined;
  password?: string | undefined;
  /** 成品自己的标题（PDF 窗口标题栏与文件信息里显示的那个）。 */
  title?: string | undefined;
  /** 给成品加打开密码。 */
  protect?: string | undefined;
  timeoutMs?: number | undefined;
}

/** 同一个人连续写下的一段改动；每条是编辑器给的一段序列化文本（已是 JSON 字符串）。 */
export interface ChangeRun {
  author: string;
  items: readonly string[];
}

export interface ConvertResult {
  bytes: Buffer;
  /** 转成编辑器格式时抽出来的图片：文件名 → 内容。 */
  media: Map<string, Buffer>;
  ms: number;
  sandboxed: boolean;
}

const EXT: Record<FormatName, string> = { docx: "docx", doc: "doc", odt: "odt", rtf: "rtf", txt: "txt", html: "html", ott: "ott", pptx: "pptx", ppt: "ppt", odp: "odp", xlsx: "xlsx", xls: "xls", ods: "ods", csv: "csv", pdf: "pdf", pdfa: "pdf", editor: "bin" };

const xmlEscape = (s: string): string => s.replace(/[<>&'"]/g, (c) => `&#${c.charCodeAt(0)};`);

function params(fields: Record<string, string | number | boolean | undefined>): string {
  const body = Object.entries(fields)
    .filter((e): e is [string, string | number | boolean] => e[1] !== undefined)
    .map(([k, v]) => `<${k}>${typeof v === "string" ? xmlEscape(v) : String(v)}</${k}>`)
    .join("");
  return `\ufeff<?xml version="1.0" encoding="utf-8"?><TaskQueueDataConvert xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema">${body}</TaskQueueDataConvert>`;
}

/** 引擎退出码里律师能处理的几种，其余归为“没转成”。 */
function explain(code: number | null, signal: string | null): DomainError {
  if (code === 90 || code === 91) return new DomainError("office_password", code === 91 ? "密码不对，请再输一次。" : "这份文件有打开密码，请先输入密码。", 422);
  if (code === 85) return new DomainError("office_drm", "这份文件加了权限保护（DRM），打不开。请向对方要一份没有保护的文件。", 422);
  return new DomainError("office_convert", "这份文件没能转换。文件可能已损坏，或不是它扩展名所写的格式。", 422, { engine_exit: signal ?? code });
}

/** 简单的并发闸：转换吃内存，同时最多几个。 */
class Gate {
  #free: number;
  readonly #waiting: (() => void)[] = [];
  constructor(n: number) {
    this.#free = n;
  }
  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.#free > 0) this.#free--;
    else await new Promise<void>((r) => this.#waiting.push(r));
    try {
      return await fn();
    } finally {
      const next = this.#waiting.shift();
      if (next) next();
      else this.#free++;
    }
  }
}

/** 清掉上次异常退出留下的转换临时文件夹（明文）。 */
export async function sweepConversions(tempRoot: string): Promise<void> {
  for (const n of await readdir(tempRoot).catch(() => [] as string[])) if (n.startsWith("conv-")) await rm(join(tempRoot, n), { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined);
}

export class OfficeConverter {
  readonly #engine: OfficeEngine;
  readonly #gate: Gate;
  constructor(engine: OfficeEngine, o: { parallel?: number } = {}) {
    this.#engine = engine;
    this.#gate = new Gate(o.parallel ?? 2);
  }

  get exe(): string {
    return join(this.#engine.home, process.platform === "win32" ? "x2t.exe" : "x2t");
  }

  convert(r: ConvertRequest): Promise<ConvertResult> {
    return this.#gate.run(() => this.#once(r));
  }

  async #once(r: ConvertRequest): Promise<ConvertResult> {
    const e = this.#engine;
    await mkdir(e.tempRoot, { recursive: true });
    const box = await mkdtemp(join(e.tempRoot, "conv-"));
    const started = performance.now();
    try {
      const tmp = join(box, "tmp");
      const outDir = join(box, "out");
      await mkdir(tmp);
      await mkdir(outDir);
      // 引擎读不到用户的文件夹，文件名也不带事项信息
      const src = join(box, r.fromExt === "bin" ? "Editor.bin" : `in.${/^[a-z0-9]{1,8}$/i.test(r.fromExt) ? r.fromExt.toLowerCase() : "bin"}`);
      await writeFile(src, r.from, { mode: 0o600 });
      const changes = (r.changes ?? []).filter((c) => c.items.length > 0);
      if (changes.length > 0) {
        await mkdir(join(box, "changes"));
        for (const [i, c] of changes.entries()) await writeFile(join(box, "changes", `changes${i}.json`), `[${c.items.join(",")}]`, { mode: 0o600 });
      }
      if (r.media && r.media.size > 0) {
        await mkdir(join(box, "media"));
        for (const [n, b] of r.media) if (MEDIA_NAME.test(n) && !n.startsWith(".")) await writeFile(join(box, "media", n), b, { mode: 0o600 });
      }
      const out = join(outDir, r.to === "editor" ? "Editor.bin" : `out.${EXT[r.to]}`);
      const paramFile = join(box, "params.xml");
      await writeFile(
        paramFile,
        params({
          m_sFileFrom: src,
          m_sFileTo: out,
          m_nFormatTo: FORMAT[r.to],
          m_bIsPDFA: r.to === "pdfa" ? true : undefined,
          m_bFromChanges: changes.length > 0 ? true : undefined,
          m_sTempDir: tmp,
          m_sFontDir: dirname(e.fontIndex),
          m_sAllFontsPath: e.fontIndex,
          m_sThemeDir: join(e.home, "sdkjs", "slide", "themes"),
          m_bIsNoBase64: r.to === "editor" ? false : undefined,
          m_sPassword: r.password,
          m_sSavePassword: r.protect,
          m_sTitle: r.title,
          m_nCsvTxtEncoding: r.fromExt === "csv" || r.to === "csv" || r.to === "txt" ? 46 : undefined,
          m_nCsvDelimiter: r.fromExt === "csv" || r.to === "csv" ? 4 : undefined,
          m_nLcid: 2052,
        }),
        { mode: 0o600 },
      );
      const sandboxed = await this.#run(paramFile, box, r.timeoutMs ?? 120_000, r.modifiedBy);
      const bytes = await readFile(out).catch(() => null);
      if (!bytes || bytes.length === 0) throw explain(0, null);
      return { bytes, media: r.to === "editor" ? await readMedia(join(outDir, "media")) : new Map(), ms: Math.round(performance.now() - started), sandboxed };
    } finally {
      await rm(box, { recursive: true, force: true, maxRetries: 3 });
    }
  }

  #run(paramFile: string, box: string, timeoutMs: number, modifiedBy: string | undefined): Promise<boolean> {
    const e = this.#engine;
    const env: NodeJS.ProcessEnv = { LANG: "zh_CN.UTF-8", TMPDIR: join(box, "tmp"), TEMP: join(box, "tmp"), TMP: join(box, "tmp") };
    for (const k of ["SystemRoot", "SYSTEMROOT", "windir"]) if (process.env[k] !== undefined) env[k] = process.env[k];
    if (process.platform === "linux") env.LD_LIBRARY_PATH = e.home;
    if (modifiedBy) {
      env.LAST_MODIFIED_BY = modifiedBy;
      env.MODIFIED = `${new Date().toISOString().slice(0, 19)}Z`;
    }
    const plan = sandboxedLaunch(this.exe, [paramFile], { read: [e.home, dirname(e.fontIndex), ...e.fontFiles], write: [box] });
    return new Promise((resolve, reject) => {
      const child = spawn(plan.command, plan.args, { cwd: e.home, env, stdio: "ignore", windowsHide: true });
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        child.kill("SIGKILL");
      }, timeoutMs);
      child.once("error", (err) => {
        clearTimeout(timer);
        reject(new DomainError("office_engine", "文件转换组件没能启动。请重新安装客户端；仍不行请联系我们。", 500, { cause: (err as NodeJS.ErrnoException).code ?? "spawn" }));
      });
      child.once("close", (code, signal) => {
        clearTimeout(timer);
        if (timedOut) reject(new DomainError("office_timeout", "这份文件转换用时过长，已停下。文件可能过大或已损坏。", 504));
        else if (code === 0) resolve(plan.sandboxed);
        else reject(explain(code, signal));
      });
    });
  }
}

/** 编辑器的图片文件夹是平的；只收普通文件，名字按白名单。 */
export const MEDIA_NAME = /^[A-Za-z0-9._-]{1,120}$/;

async function readMedia(dir: string): Promise<Map<string, Buffer>> {
  const out = new Map<string, Buffer>();
  for (const n of await readdir(dir).catch(() => [] as string[])) if (MEDIA_NAME.test(n) && !n.startsWith(".")) out.set(n, await readFile(join(dir, n)));
  return out;
}
