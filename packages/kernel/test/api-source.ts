/**
 * 读本机接口的全部源码（api/index.ts、api/model.ts、api/handlers/*、api/parts/*），给“源码里有 / 没有某写法”的静态用例用。
 * 接口按域拆成多个文件后，只读 index.ts 的反向检查（doesNotMatch）会变成永远通过，所以一律从这里读整组。
 * handlers/ 里闭包变量写作 cx.xxx，这里去掉前缀，写法与拆分前一致。
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const API = join(import.meta.dirname, "../src/api");
export const kernelApiFiles = (): string[] => ["index.ts", "model.ts", "w1.ts", ...readdirSync(join(API, "handlers")).sort().map((f) => `handlers/${f}`), ...readdirSync(join(API, "parts")).sort().map((f) => `parts/${f}`)];
export function kernelApiSource(): string {
  return kernelApiFiles().map((f) => readFileSync(join(API, f), "utf8").replace(/\bcx\./g, "")).join("\n");
}

/** 内核组装的全部源码（index.ts 与 boot/*）：拆成几个文件之后，反向检查同样要读整组。 */
export function kernelBootSource(): string {
  const src = join(API, "..");
  return ["index.ts", ...readdirSync(join(src, "boot")).sort().map((f) => `boot/${f}`)].map((f) => readFileSync(join(src, f), "utf8")).join("\n");
}
