/**
 * 发给模型的路径用固定的短名（V57，D-774）。
 *
 * 引擎把工作文件夹的完整路径写进系统提示，准则、技能目录、材料清单和工具结果里也有。原样发出去有两个坏处：
 * - 路径里有这台电脑的用户名、律所目录名和事项编号，跟着每次请求离开电脑；
 * - 系统提示从这里起每个事项都不一样，后面两万多 token 不变的准则和技能清单，换一个事项就要按全价重算。
 *
 * 所以只在宿主出口这一处换：出去的请求体把真实目录换成短名，回来的工具参数里把短名换回真实目录。引擎、宿主策略与界面看到的始终是真实路径。
 * 执行域（Bash）把同一目录另挂在短名下（MountSpec.alias），命令里直接写短名就行；命令文字不改——真实路径可能带空格，换进命令会断开。
 */
import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import { toShellPath, type PathClass } from "@zr-legal/exec-wasm";

export const SHORT = { work: "/matter/work", materials: "/matter/materials", home: "/matter/state", trusted: "/methods" } as const;
/** 引擎自带工具里装路径的那个参数。Bash 只换运行目录；写进文件的内容不动。 */
const PATH_ARG: Readonly<Record<string, "path" | "cwd">> = { Read: "path", Write: "path", Edit: "path", Glob: "path", Grep: "path", Skill: "path", Bash: "cwd" };

const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const inJson = (s: string): string => JSON.stringify(s).slice(1, -1);

export interface MatterDirs {
  work: string;
  materials: string;
  home: string;
  trusted: string | null;
}

/** 流式回复里的一段：只写用得到的字段，其余原样带着。 */
interface Piece {
  choices?: { index?: number; finish_reason?: string | null; delta?: { tool_calls?: { index?: number; function?: { name?: string; arguments?: string } }[] } }[];
  usage?: unknown;
}
/** 路径还没收全、先压着的工具参数，按调用序号存。 */
type Held = Map<number, { tool: string; args: string }>;

export class PathNames {
  readonly #out: { re: RegExp; name: string }[];
  readonly #back: ReadonlyMap<string, string>;
  readonly #ref: RegExp;

  constructor(dirs: MatterDirs, pathClass: PathClass, userHome = realHome()) {
    const own: [dir: string, name: string][] = [[dirs.work, SHORT.work], [dirs.materials, SHORT.materials], [dirs.home, SHORT.home], ...(dirs.trusted ? [[dirs.trusted, SHORT.trusted] as [string, string]] : [])];
    // 其他地方碰巧带出来的（报错、环境说明）：至少不带用户名；只出不进
    const all = [...own, ...(userHome.length > 3 ? [[userHome, "~"] as [string, string]] : [])].sort((a, b) => b[0].length - a[0].length);
    const win = pathClass === "win32";
    // JSON 里转义一次；工具参数是 JSON 里的 JSON，再转义一次——先换层数深的
    this.#out = all.flatMap(([dir, name]) =>
      [2, 1].map((depth) => {
        const deep = (s: string): string => (depth === 2 ? inJson(inJson(s)) : inJson(s));
        const forms = [dir, dir.normalize("NFC"), dir.normalize("NFD")].flatMap((d) => (win ? [d, d.replaceAll("\\", "/"), toShellPath(d, pathClass)] : [d]));
        const any = [...new Set(forms.map(deep))].sort((a, b) => b.length - a.length).map(esc).join("|");
        // Windows：后面跟着的子路径一并改成正斜杠，与执行域里的写法一致
        const tail = win ? `((?:${esc(deep("\\"))}(?!\\\\)[^\\\\/"\\s]+)*)` : "()";
        return { re: new RegExp(`(?:${any})(?![A-Za-z0-9_-])${tail}`, win ? "gi" : "g"), name };
      }),
    );
    // 换回来用正斜杠写法：Windows 的文件接口两种都认，也不必再转义
    this.#back = new Map(own.map(([dir, name]) => [name, inJson(win ? dir.replaceAll("\\", "/") : dir)]));
    this.#ref = new RegExp(`("(path|cwd)"\\s*:\\s*")(${own.map(([, name]) => esc(name)).join("|")})(?=[/\\\\"])`, "g");
  }

  /** 请求体（JSON 文字）：真实目录 → 短名。同样的内容换出来总是一样，不影响缓存前缀。 */
  hide(body: string): string {
    return this.#out.reduce((s, { re, name }) => s.replace(re, (_all, tail: string) => name + tail.replace(/\\+/g, "/")), body);
  }

  /** 一次工具调用的参数（JSON 文字）：短名 → 真实目录。只动装路径的那一个参数，其余一个字节不改。 */
  reveal(tool: string, args: string): string {
    const key = PATH_ARG[tool];
    return key ? args.replace(this.#ref, (all, head: string, k: string, name: string) => (k === key ? head + this.#back.get(name)! : all)) : args;
  }

  /** 流式回复：装路径的参数收全了再换回来交给引擎；其余原样放行，不耽误思考、正文和长文件内容一段段出来。 */
  stream(): { push(chunk: Buffer): Buffer; end(): Buffer } {
    let rest: Buffer = Buffer.alloc(0);
    let last: Piece = {};
    const held: Held = new Map();
    return {
      push: (chunk) => {
        rest = Buffer.concat([rest, chunk]);
        let out = "";
        // 事件之间空一行。按字节切，汉字不会断在中间
        for (let end = eventEnd(rest); end > 0; end = eventEnd(rest)) {
          const raw = rest.subarray(0, end).toString("utf8");
          rest = rest.subarray(end);
          const line = /^data: ?(.*)$/m.exec(raw)?.[1] ?? "";
          if (held.size > 0 ? !/"tool_calls"|"finish_reason"|^\[DONE\]/.test(line) : !line.includes('"tool_calls"')) {
            out += raw;
            continue;
          }
          const j = piece(line);
          // 收尾了还没见到完整的路径参数（漏写、写坏了）：原样交出去，由引擎报参数错
          if (!j) out += this.#release(last, held) + raw;
          else {
            const changed = this.#hold(j, held);
            out += (j.choices?.[0]?.finish_reason != null ? this.#release(j, held) : "") + (changed ? `data: ${JSON.stringify(j)}\n\n` : raw);
            last = j;
          }
        }
        return Buffer.from(out, "utf8");
      },
      // 半路断了：压着的参数不补发，引擎按没收完处理
      end: () => rest,
    };
  }

  #hold(j: Piece, held: Held): boolean {
    let changed = false;
    for (const t of j.choices?.[0]?.delta?.tool_calls ?? []) {
      const i = t.index ?? 0;
      const tool = t.function?.name;
      if (tool && PATH_ARG[tool]) held.set(i, { tool, args: "" });
      const h = held.get(i);
      if (!h || typeof t.function?.arguments !== "string") continue;
      h.args += t.function.arguments;
      const whole = new RegExp(`"${PATH_ARG[h.tool]}"\\s*:\\s*"(?:[^"\\\\]|\\\\.)*"`).test(h.args);
      t.function.arguments = whole ? this.reveal(h.tool, h.args) : "";
      if (whole) held.delete(i);
      changed = true;
    }
    return changed;
  }

  #release(like: Piece, held: Held): string {
    if (held.size === 0) return "";
    const tool_calls = [...held].map(([index, h]) => ({ index, function: { arguments: h.args } }));
    held.clear();
    const { usage: _usage, ...head } = like;
    return `data: ${JSON.stringify({ ...head, choices: [{ index: like.choices?.[0]?.index ?? 0, delta: { tool_calls }, finish_reason: null }] })}\n\n`;
  }
}

function piece(line: string): Piece | null {
  try {
    const j = JSON.parse(line) as Piece;
    return j && typeof j === "object" ? j : null;
  } catch {
    return null;
  }
}

/** 下一个事件的结尾（\n\n 或 \r\n\r\n）；没有返回 0。 */
function eventEnd(b: Buffer): number {
  const n = b.indexOf("\n\n");
  const r = b.indexOf("\r\n\r\n");
  if (n < 0 && r < 0) return 0;
  return r >= 0 && (n < 0 || r < n) ? r + 4 : n + 2;
}

function realHome(): string {
  try {
    return realpathSync.native(homedir());
  } catch {
    return homedir();
  }
}
