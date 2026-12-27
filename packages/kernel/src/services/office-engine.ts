/**
 * 办公文件引擎（ONLYOFFICE）在内核里的唯一入口：文件转换与编辑器主机。
 *
 * 第一次用到时才备字体、起主机；平时不占内存。引擎文件缺失（开发机没取、安装不完整）时如实说明，
 * 不影响其余功能：成果页照样能看、能逐段改、能下载。
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { runtimeReady } from "../executor/child-env.ts";
import { DomainError } from "@zr-legal/domain";
import { type ConvertRequest, type ConvertResult, EditorHost, type HostRequest, type HostResponse, OfficeConverter, prepareFonts, sweepConversions } from "@zr-legal/office";

export interface OfficeEngineOptions {
  /** 引擎文件夹：web/（编辑器网页）、engine/（转换程序）、page/（宿主页）。null 为没有随包。 */
  dir: string | null;
  /** 字体索引与转换临时文件放这里（应用数据目录）。 */
  workDir: string;
  /** 允许把编辑器嵌进来的页面来源。 */
  embedder: string;
}

interface Started {
  converter: OfficeConverter;
  host: EditorHost;
}

/** 引擎随包时三个文件夹并排；开发时分别在 vendor-office 与源码包里。 */
export function officePaths(dir: string): { web: string; engine: string; page: string } | null {
  const first = (...c: string[]): string | undefined => c.find((p) => existsSync(p));
  const web = first(join(dir, "web"));
  const engine = first(join(dir, "engine"), join(dir, `engine-${process.platform}-${process.arch}`));
  const page = first(join(dir, "page"), join(dir, "..", "packages", "office", "web"));
  return web && engine && page ? { web, engine, page } : null;
}

export class OfficeEngine {
  readonly #o: OfficeEngineOptions;
  readonly #paths: ReturnType<typeof officePaths>;
  #started: Promise<Started> | null = null;
  readonly #swept: Promise<void>;

  constructor(o: OfficeEngineOptions) {
    this.#o = o;
    this.#paths = o.dir ? officePaths(o.dir) : null;
    // 上次异常退出留下的转换临时文件是明文：一启动就清，不等第一次用到编辑器
    this.#swept = sweepConversions(join(o.workDir, "tmp"));
  }

  get available(): boolean {
    return this.#paths !== null;
  }

  #start(): Promise<Started> {
    const p = this.#paths;
    if (!p) return Promise.reject(new DomainError("office_engine", "这台电脑上没有装好文档组件。请重新安装客户端；仍不行请联系我们。", 503));
    this.#started ??= (async (): Promise<Started> => {
      await runtimeReady();
      const fonts = await prepareFonts(p.engine, join(this.#o.workDir, "fonts"));
      const converter = new OfficeConverter({ home: p.engine, fontIndex: fonts.index, fontFiles: fonts.files, tempRoot: join(this.#o.workDir, "tmp") });
      await this.#swept;
      const host = new EditorHost({ assetsRoot: p.web, webRoot: p.page, converter, fontIndex: fonts.index, embedder: this.#o.embedder, rights: { branding: true, customization: true, advancedApi: true } });
      return { converter, host };
    })();
    // 没起来的不记住：装好字体、腾出磁盘后再点一次就能重来
    this.#started.catch(() => (this.#started = null));
    return this.#started;
  }

  async host(): Promise<EditorHost> {
    return (await this.#start()).host;
  }

  async convert(r: ConvertRequest): Promise<ConvertResult> {
    return (await this.#start()).converter.convert(r);
  }

  async handle(r: HostRequest): Promise<HostResponse> {
    if (!this.available) return { status: 404, headers: { "content-type": "text/plain" }, body: "" };
    return (await this.host()).handle(r);
  }

  /** 关闭前把开着的文书各存一次。 */
  async close(): Promise<void> {
    const s = this.#started;
    if (!s) return;
    this.#started = null;
    await s.then((x) => x.host.dispose()).catch(() => undefined);
  }
}
