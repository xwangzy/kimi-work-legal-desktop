/**
 * 引擎漂移报警（Kimi Code 增量核查 K9-2；复核 B4-B09/B4-B10 扩充）：kap-server 无端口嵌入（ZP-19 `embed.ts`）复刻了上游 `start.ts` 的启动种子段，
 * 宿主的过程快照与事件映射依赖上游协议里若干事件的字段与若干工具的入参。上游升级或 rebase 后这些地方静默变化，
 * 会让嵌入形态漏掉种子，或让过程信息悄悄消失。
 *
 * - `start.ts` 的 `bootstrap(...)` 段规范化后摘要锁定；变化即失败，提示对照 embed.ts 同步或登记为有意省略；
 * - `start.ts` 里 `args` 的每个键要么出现在 embed.ts 的 `bootstrap(...)` 段，要么登记在 INTENTIONALLY_OMITTED（附原因）；
 * - 宿主依赖的事件字段仍在（Agent 事件的载荷接口——嵌入入口 hostEvents.ts 按原名转发）；任务信息、任务状态枚举、压缩结果、压缩触发方式一并锁定；
 * - 宿主策略与过程快照读取的工具入参（agent-core-v2 工具 schema）顶层键集合精确锁定：新增键即失败，提示复核拒绝规则与快照映射后更新登记表；
 * - 上游登记的内置工具逐个在宿主工具表或锁关集合里；上游的实验开关逐个在宿主的开关锁里；会另起助手的地方逐个登记；制品声明文件与制品实际导出一致。
 *
 * 跳过语义（复核 B4-B09）：只在 fork 目录本身（third_party/kimi-code，嵌套仓库，不入库）不在时跳过；目录在而任一文件缺失即失败——
 * 上游移动或改名文件正是本报警要防的场景，不得显示为“跳过”。截取与解析函数另有内嵌样例自测，不依赖 fork、CI 可跑。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const FORK = fileURLToPath(new URL("../../../third_party/kimi-code/", import.meta.url));
const forkPresent = existsSync(FORK);
const KS = "packages/kap-server/src/";
const AC = "packages/agent-core-v2/src/";

/** fork 在时读取上游文件；文件不在即失败（不跳过）。 */
function upstream(rel: string): string {
  const p = `${FORK}${rel}`;
  assert.ok(existsSync(p), `third_party/kimi-code 在，但 ${rel} 不在：上游可能移动或改名了该文件——请定位新位置、核对宿主依赖后更新本测试（报警不得静默跳过）`);
  return readFileSync(p, "utf8");
}

/** 2.11.0（5ee2c92e3）+ ZP 补丁下 start.ts 的 bootstrap(...) 段（规范化空白）摘要。 */
const START_BOOTSTRAP_SHA256 = "665d6b74436572d3c08c6e457c519aa30b90b5c826f4ca8caefaf76d42696cc6";
/** start.ts 的 args 中、嵌入形态有意不传的键（原因）。 */
const INTENTIONALLY_OMITTED: Record<string, string> = {
  experimentalProfile: "缺省按 surface 取 desktop；每个开关另由环境变量逐一锁死（engine-config.ts EXPERIMENTAL_LOCK），环境变量优先",
  clientKind: "只用于会话列表按来源客户端筛选与遥测归类，我们都不用",
};

// ─── 词法与截取（复核 B4-B10：跳过注释、字符串与模板字面量；按括号深度取键；识别简写属性） ───

interface Tok {
  k: "id" | "str" | "num" | "p" | "tpl";
  v: string;
  at: number;
  end: number;
}

/**
 * 词法切分：跳过 `//` 与 `/* *\/` 注释；字符串（含转义）为一个记号；模板字面量的文字段为记号、`${…}` 内照常切分（可嵌套）。
 * 不识别正则字面量（zod schema 与启动段里不出现；出现时多半让截取失败——安全方向）。
 */
function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  const tpl: number[] = []; // 每层 `${` 内的花括号深度
  const n = src.length;
  let i = 0;
  while (i < n) {
    const c = src[i]!;
    if (c === " " || c === "\t" || c === "\n" || c === "\r") {
      i++;
      continue;
    }
    if (c === "/" && src[i + 1] === "/") {
      const e = src.indexOf("\n", i);
      i = e < 0 ? n : e;
      continue;
    }
    if (c === "/" && src[i + 1] === "*") {
      const e = src.indexOf("*/", i + 2);
      i = e < 0 ? n : e + 2;
      continue;
    }
    if (c === "'" || c === '"') {
      let j = i + 1;
      while (j < n && src[j] !== c) j += src[j] === "\\" ? 2 : 1;
      out.push({ k: "str", v: src.slice(i + 1, j), at: i, end: j + 1 });
      i = j + 1;
      continue;
    }
    if (c === "`" || (c === "}" && tpl.length > 0 && tpl[tpl.length - 1] === 0)) {
      if (c === "}") tpl.pop();
      let j = i + 1;
      while (j < n) {
        if (src[j] === "\\") {
          j += 2;
          continue;
        }
        if (src[j] === "`") {
          j++;
          break;
        }
        if (src[j] === "$" && src[j + 1] === "{") {
          tpl.push(0);
          j += 2;
          break;
        }
        j++;
      }
      out.push({ k: "tpl", v: src.slice(i, j), at: i, end: j });
      i = j;
      continue;
    }
    if (/[A-Za-z_$]/.test(c)) {
      let j = i + 1;
      while (j < n && /[\w$]/.test(src[j]!)) j++;
      out.push({ k: "id", v: src.slice(i, j), at: i, end: j });
      i = j;
      continue;
    }
    if (/[0-9]/.test(c)) {
      let j = i + 1;
      while (j < n && /[\w.]/.test(src[j]!)) j++;
      out.push({ k: "num", v: src.slice(i, j), at: i, end: j });
      i = j;
      continue;
    }
    if (src.startsWith("...", i)) {
      out.push({ k: "p", v: "...", at: i, end: i + 3 });
      i += 3;
      continue;
    }
    if (tpl.length > 0 && (c === "{" || c === "}")) tpl[tpl.length - 1]! += c === "{" ? 1 : -1;
    out.push({ k: "p", v: c, at: i, end: i + 1 });
    i++;
  }
  return out;
}

const OPEN = new Set(["(", "[", "{"]);
const CLOSE = new Set([")", "]", "}"]);

/** 与 toks[open] 配对的右括号下标（三种括号一起计深度）。 */
function matchClose(toks: Tok[], open: number): number {
  let depth = 0;
  for (let i = open; i < toks.length; i++) {
    const t = toks[i]!;
    if (t.k !== "p") continue;
    if (OPEN.has(t.v)) depth++;
    else if (CLOSE.has(t.v) && --depth === 0) return i;
  }
  throw new Error("括号不配对");
}

/** 从 from 起第一次出现记号序列 seq（按值比较；字符串记号比较其内容）的下标；to 为上限（不含）。 */
function findSeq(toks: Tok[], seq: string[], from = 0, to = toks.length): number {
  for (let i = from; i + seq.length <= to; i++) if (seq.every((v, k) => toks[i + k]!.v === v)) return i;
  return -1;
}

/** 截取 `name(` 起到配对右括号为止的段落（代码中的调用，不认注释与字符串里的同名文字）。 */
function callSection(src: string, name: string): string {
  const toks = tokenize(src);
  const at = toks.findIndex((t, i) => t.k === "id" && t.v === name && toks[i + 1]?.v === "(");
  assert.ok(at >= 0, `找不到 ${name}(`);
  return src.slice(toks[at]!.at, toks[matchClose(toks, at + 1)]!.end);
}

/** 对象字面量（toks[open] 为 `{`）的顶层键：`k: v`、简写 `k`、方法 `k(`、`'k': v`；展开记为 `...名`；嵌套对象的键不计。 */
function objectKeys(toks: Tok[], open: number): string[] {
  assert.equal(toks[open]?.v, "{", "objectKeys 需要从 { 开始");
  const keys: string[] = [];
  const close = matchClose(toks, open);
  let depth = 0;
  let expectKey = false;
  for (let i = open; i < close; i++) {
    const t = toks[i]!;
    if (t.k === "p" && OPEN.has(t.v)) {
      depth++;
      if (depth === 1) expectKey = true;
      continue;
    }
    if (t.k === "p" && CLOSE.has(t.v)) {
      depth--;
      continue;
    }
    if (depth !== 1) continue;
    if (t.k === "p" && t.v === ",") {
      expectKey = true;
      continue;
    }
    if (!expectKey) continue;
    expectKey = false;
    if (t.k === "p" && t.v === "...") keys.push(`...${toks[i + 1]?.v ?? ""}`);
    else if (t.k === "id" && (t.v === "async" || t.v === "get" || t.v === "set") && toks[i + 1]?.k === "id") keys.push(toks[i + 1]!.v);
    else if (t.k === "id" || t.k === "str" || t.k === "num") keys.push(t.v);
  }
  return keys;
}

/** `bootstrap(...)` 段里 `args: {...}` 的顶层键。 */
function argsKeys(section: string): string[] {
  const toks = tokenize(section);
  const at = findSeq(toks, ["args", ":", "{"]);
  assert.ok(at >= 0, "bootstrap 段里没有 args");
  return objectKeys(toks, at + 2);
}

/** `const <name> [: 类型] = …;` 声明：返回 `=` 之后的首个记号下标与声明末尾（深度 0 的 `;`）。 */
function declRange(toks: Tok[], name: string): { start: number; end: number } {
  const at = toks.findIndex((t, i) => t.k === "id" && t.v === name && toks[i - 1]?.v === "const");
  assert.ok(at >= 0, `上游源码里找不到 const ${name}`);
  let eq = at + 1;
  while (eq < toks.length && toks[eq]!.v !== "=") eq++;
  let depth = 0;
  for (let i = eq + 1; i < toks.length; i++) {
    const t = toks[i]!;
    if (t.k === "p" && OPEN.has(t.v)) depth++;
    else if (t.k === "p" && CLOSE.has(t.v)) depth--;
    else if (depth === 0 && t.v === ";") return { start: eq + 1, end: i };
  }
  return { start: eq + 1, end: toks.length };
}

/** zod schema 的字段名：`z.object({...})`（可在 `z.preprocess(fn, …)`、`.strict()` 等链中）或 `<基础>.extend({...})`（并入基础 schema 的字段）。 */
function schemaKeys(src: string, name: string, toks = tokenize(src)): string[] {
  const { start, end } = declRange(toks, name);
  const first = toks[start]!;
  let keys: string[] = [];
  if (first.k === "id" && first.v !== "z" && toks[start + 1]?.v === "." && toks[start + 2]?.v === "extend" && toks[start + 3]?.v === "(") {
    keys = [...schemaKeys(src, first.v, toks), ...objectKeys(toks, start + 4)];
  } else {
    const at = findSeq(toks, ["z", ".", "object", "(", "{"], start, end);
    assert.ok(at >= 0, `${name} 不是 z.object / .extend 形式（上游改了写法：请核对后更新本测试）`);
    keys = objectKeys(toks, at + 4);
  }
  return [...new Set(keys)].sort();
}

/** `z.enum([...])` 的取值；field 给出时取该声明中 `field: z.enum([...])`。 */
function enumValues(src: string, name: string, field?: string, toks = tokenize(src)): string[] {
  const { start, end } = declRange(toks, name);
  const at = findSeq(toks, [...(field ? [field, ":"] : []), "z", ".", "enum", "(", "["], start, end);
  assert.ok(at >= 0, `${name}${field ? `.${field}` : ""} 不是 z.enum([...])`);
  const open = at + (field ? 6 : 4);
  return toks
    .slice(open + 1, matchClose(toks, open))
    .filter((t) => t.k === "str")
    .map((t) => t.v)
    .sort();
}

/** `interface <name> extends A, Omit<B, 'x'> { readonly k?: … }` 自己声明的成员名（不含继承；嵌套对象类型的成员不计）。 */
function interfaceKeys(src: string, name: string, toks = tokenize(src)): string[] {
  const at = toks.findIndex((t, i) => t.k === "id" && t.v === name && toks[i - 1]?.v === "interface");
  assert.ok(at >= 0, `上游源码里找不到 interface ${name}`);
  let open = at;
  while (toks[open]!.v !== "{") open++;
  const close = matchClose(toks, open);
  const keys: string[] = [];
  let depth = 0;
  let expectKey = true;
  for (let i = open + 1; i < close; i++) {
    const t = toks[i]!;
    if (t.k === "p" && OPEN.has(t.v)) depth++;
    else if (t.k === "p" && CLOSE.has(t.v)) depth--;
    else if (depth === 0 && t.v === ";") expectKey = true;
    else if (depth === 0 && expectKey && t.k === "id" && t.v !== "readonly") {
      keys.push(t.v);
      expectKey = false;
    }
  }
  return keys.sort();
}

/** `type <name> = 'a' | 'b';` 的字符串取值。 */
function literalUnion(src: string, name: string, toks = tokenize(src)): string[] {
  const at = toks.findIndex((t, i) => t.k === "id" && t.v === name && toks[i - 1]?.v === "type");
  assert.ok(at >= 0, `上游源码里找不到 type ${name}`);
  const values: string[] = [];
  for (let i = at + 2; i < toks.length && toks[i]!.v !== ";"; i++) {
    assert.ok(toks[i]!.k === "str" || toks[i]!.v === "|", `${name} 不再是字符串联合`);
    if (toks[i]!.k === "str") values.push(toks[i]!.v);
  }
  return values.sort();
}

const norm = (s: string) => s.replace(/\s+/g, " ").trim();

// ─── 登记表 ───

const TURN_OPS = "agent/loop/turnOps.ts";
const TURN_EVENTS = "agent/loop/turnEvents.ts";
const TOOL_EVENTS = "agent/toolExecutor/toolExecutorEvents.ts";
const COMPACTION = "features/compaction/compactionOps.ts";

/**
 * 宿主过程快照（progress.ts）与事件映射（runtime.ts）读取的事件字段——上游改名或删除即失败。
 * agentId 由嵌入入口（hostEvents.ts）统一附上，不在各事件的载荷里核对；background.task.* 是 task.* 的同载荷别名，也由它发出。
 */
const CONSUMED: { type: string; file: string; payload: string; fields: string[] }[] = [
  { type: "tool.call.started", file: TOOL_EVENTS, payload: "ToolCallStartedPayload", fields: ["args", "description", "name", "toolCallId", "turnId"] },
  { type: "tool.result", file: TOOL_EVENTS, payload: "ToolResultEventPayload", fields: ["isError", "output", "toolCallId"] },
  { type: "compaction.started", file: COMPACTION, payload: "CompactionStartedPayload", fields: ["trigger"] },
  { type: "compaction.completed", file: COMPACTION, payload: "CompactionCompletedPayload", fields: ["result"] },
  { type: "compaction.blocked", file: COMPACTION, payload: "CompactionBlockedPayload", fields: [] },
  { type: "compaction.cancelled", file: COMPACTION, payload: "CompactionCancelled", fields: [] },
  { type: "task.started", file: "features/task/agent/taskOps.ts", payload: "TaskStarted", fields: ["info"] },
  { type: "task.terminated", file: "features/task/agent/taskOps.ts", payload: "TaskTerminatedNoticePayload", fields: ["info"] },
  { type: "turn.started", file: TURN_EVENTS, payload: "TurnStartedPayload", fields: ["turnId"] },
  { type: "turn.ended", file: TURN_OPS, payload: "TurnEndedPayload", fields: ["error", "reason", "turnId"] },
  { type: "turn.step.completed", file: TURN_EVENTS, payload: "TurnStepCompletedPayload", fields: ["finishReason", "providerFinishReason"] },
  { type: "turn.step.retrying", file: TURN_EVENTS, payload: "TurnStepRetryingPayload", fields: ["maxAttempts", "nextAttempt", "statusCode"] },
  { type: "assistant.delta", file: TURN_EVENTS, payload: "AssistantDeltaPayload", fields: ["delta"] },
  { type: "permission.approval.requested", file: "agent/toolApproval/toolApprovalService.ts", payload: "PermissionApprovalRequestedPayload", fields: ["display", "id", "toolCallId", "toolInput", "toolName"] },
  { type: "permission.approval.resolved", file: "agent/toolApproval/toolApprovalService.ts", payload: "PermissionApprovalResolvedPayload", fields: ["decision", "scope"] },
  { type: "error", file: "errors.ts", payload: "ErrorEvent", fields: ["code", "message", "retryable"] },
];

/**
 * 宿主读取的工具入参（顶层键集合精确锁定）。reads 说明宿主读哪些键、用于什么——上游新增键时据此复核拒绝规则与快照映射。
 */
const TOOL_INPUTS: { tool: string; file: string; schema: string; keys: string[]; reads: string }[] = [
  { tool: "TodoList", file: "features/todo/tools/todo-list/todo-list.ts", schema: "TodoListInputSchema", keys: ["todos"], reads: "progress.ts：工作清单" },
  { tool: "TodoList 清单项", file: "features/todo/tools/todo-list/todo-list.ts", schema: "TodoItemSchema", keys: ["status", "title"], reads: "progress.ts：todos[].title / status" },
  { tool: "NotifyUser", file: "features/notify/tools/notify-user/notify-user.ts", schema: "NotifyUserInputSchema", keys: ["message", "title"], reads: "progress.ts：进展通知（title 截到 noteTitle 后与正文合成一条）" },
  { tool: "Skill", file: "features/skill/tools/skill.ts", schema: "SkillToolInputSchema", keys: ["args", "path", "skill"], reads: "progress.ts：方法模板名（path 只在已登记的同名方法之间选择）" },
  { tool: "WebSearch", file: "features/web/tools/web-search/web-search.ts", schema: "WebSearchInputSchema", keys: ["query"], reads: "policy.ts：检索式预筛与出站摘要" },
  { tool: "FetchURL", file: "features/web/tools/fetch-url/fetch-url.ts", schema: "FetchURLInputSchema", keys: ["url"], reads: "policy.ts：域名白名单与出站摘要" },
  {
    tool: "Bash",
    file: "agent/tools/os/bash/bash.ts",
    schema: "BashInputSchema",
    keys: ["command", "cwd", "description", "disable_timeout", "run_in_background", "timeout"],
    reads: "policy.ts：cwd 路径区域、后台超时上限、禁止 disable_timeout",
  },
  { tool: "TaskOutput", file: "features/task/tools/task-output/task-output.ts", schema: "TaskOutputInputSchema", keys: ["task_id", "timeout"], reads: "不读入参；等待上限必须短于停滞判定（下面核对）" },
];

// ─── 自测（不依赖 fork） ───

test("K9-2 漂移报警的截取与解析自测（复核 B4-B10）：注释里的撇号与括号、嵌套对象、简写属性、模板字面量、.extend、z.preprocess、枚举、接口与字符串联合", () => {
  const start = `
    // don't be fooled by this comment's apostrophe (or this paren
    /* nor by this block ) comment's quote " */
    const { app } = bootstrap(
      {
        homeDir,
        args: {
          requestHeaders: createKimiDefaultHeaders({ homeDir, ...opts.hostIdentity }),
          skillDirs: opts.skillDirs, // isn't a key: (nested)
          nested: { inner: 1, deeper: { x: 2 } },
          label: \`a \${fmt({ y: ")" })} b\`,
          shorthand,
          ...spread,
          'quoted-key': "v)",
        },
      },
      [...seeds],
    );
    after(1);`;
  const sec = callSection(start, "bootstrap");
  assert.ok(sec.startsWith("bootstrap(") && sec.endsWith(")") && sec.includes("[...seeds]") && !sec.includes("after(1)"), sec);
  assert.deepEqual(argsKeys(sec), ["requestHeaders", "skillDirs", "nested", "label", "shorthand", "...spread", "quoted-key"]);
  const zod = `
    export const baseSchema = z.object({ taskId: z.string(), status: statusSchema, nested: z.object({ notTop: z.string() }) });
    export const statusSchema = z.enum(['running', 'completed']);
    const pSchema = baseSchema.extend({ kind: z.literal('process'), pid: z.number() });
    export const evSchema = z.object({
      type: z.literal('thing.happened'),
      agentId: z.string(), // the agent's id
      trigger: z.enum(['manual', 'auto']),
      info: pSchema,
    }) satisfies z.ZodType<X>;
    export const Pre = z.preprocess((input) => { const r = { ...input }; return r; }, z.object({ prompt: z.string(), fork: z.boolean().optional() }));
    export const Strict = z
      .object({ items: z.array(z.string()).max(128).optional(), desc: z.string().describe(\`x \${String(N)} y\`) })
      .strict();`;
  assert.deepEqual(schemaKeys(zod, "pSchema"), ["kind", "nested", "pid", "status", "taskId"]);
  assert.deepEqual(enumValues(zod, "statusSchema"), ["completed", "running"]);
  assert.deepEqual(enumValues(zod, "evSchema", "trigger"), ["auto", "manual"]);
  assert.deepEqual(schemaKeys(zod, "Pre"), ["fork", "prompt"]);
  assert.deepEqual(schemaKeys(zod, "Strict"), ["desc", "items"]);
  const ts = `
    export type Status =
      | 'running' // it's on
      | 'lost';
    export interface Payload extends Base, Omit<Other, 'agentId'> {
      readonly agentId: string;
      readonly nested?: { readonly inner: string; list: string[] };
      readonly reason: 'a;b' | 'c';
      plain: Map<string, number>;
    }`;
  assert.deepEqual(literalUnion(ts, "Status"), ["lost", "running"]);
  assert.deepEqual(interfaceKeys(ts, "Payload"), ["agentId", "nested", "plain", "reason"]);
  assert.throws(() => interfaceKeys(ts, "Missing"), /找不到 interface/);
});

// ─── 对照锁版上游（fork 目录不在时跳过；在而文件缺失即失败） ───

const SKIP = forkPresent ? false : "third_party/kimi-code 不在（嵌套仓库不入库）：报警在引擎升级的机器上起作用";

// CI 的 engine-drift 作业按台账重建 fork 后设 KWL_REQUIRE_FORK=1（复核 B13-C02）：此时 fork 不在即失败，不静默跳过
test("CI：要求 fork 在场", { skip: process.env.KWL_REQUIRE_FORK !== "1" && "只在 CI 的 engine-drift 作业里检查" }, () => {
  assert.ok(forkPresent, "KWL_REQUIRE_FORK=1 但 third_party/kimi-code 不在：重建步骤失败或路径不对");
});

test("K9-2 引擎漂移报警：start.ts 启动种子段锁定、args 键与 embed.ts 一致（或登记有意省略）、宿主依赖的事件字段仍在", { skip: SKIP }, () => {
  const start = upstream(`${KS}start.ts`);
  const embed = upstream(`${KS}embed.ts`);
  const s = callSection(start, "bootstrap");
  const e = callSection(embed, "bootstrap");
  const digest = createHash("sha256").update(norm(s)).digest("hex");
  assert.equal(digest, START_BOOTSTRAP_SHA256, "上游 start.ts 的 bootstrap 种子段已变化：请对照 embed.ts（ZP-19）同步或登记为有意省略，然后更新本常量");
  const embedKeys = new Set(argsKeys(e));
  for (const k of argsKeys(s)) assert.ok(embedKeys.has(k) || INTENTIONALLY_OMITTED[k], `start.ts 的 args.${k} 未在 embed.ts 传入，也未登记为有意省略`);
  for (const c of CONSUMED) {
    const src = upstream(`${AC}${c.file}`);
    assert.ok(src.includes(`type = '${c.type}'`) || (c.file !== TURN_OPS && src.includes(`type: '${c.type}'`)) || upstream(`${AC}${TURN_EVENTS}`).includes(`type: '${c.type}'`), `${c.file} 不再定义事件 ${c.type}`);
    const have = new Set(interfaceKeys(src, c.payload));
    for (const f of c.fields) assert.ok(have.has(f), `上游事件 ${c.type}（${c.payload}）不再有字段 ${f}（宿主过程快照与事件映射依赖它）`);
  }
  const feed = upstream(`${KS}hostEvents.ts`);
  for (const alias of ["background.task.started", "background.task.terminated", "event.question.requested", "event.question.answered", "event.question.dismissed"])
    assert.ok(feed.includes(`'${alias}'`), `hostEvents.ts 不再发出 ${alias}`);
});

test("复核 B4-B09 引擎漂移报警（嵌套结构）：任务信息字段与种类、任务状态枚举、压缩结果、压缩触发方式锁定", { skip: SKIP }, () => {
  const types = upstream(`${AC}features/task/agent/types.ts`);
  const base = new Set(interfaceKeys(types, "AgentTaskInfoBase"));
  for (const f of ["taskId", "description", "status", "detached", "endedAt"]) assert.ok(base.has(f), `AgentTaskInfoBase 不再有 ${f}（progress.ts 后台任务、runtime.ts 收尾判断）`);
  assert.deepEqual(interfaceKeys(types, "AgentTaskInfoByKind"), ["agent", "process", "question"], "任务种类变化：复核 progress.ts 的 kind 映射（process→本机计算、question 不算后台任务）");
  assert.deepEqual(literalUnion(types, "AgentTaskStatus"), ["completed", "failed", "killed", "lost", "running", "timed_out"], "任务状态枚举变化：复核 progress.ts 的状态映射");
  const compaction = upstream(`${AC}features/compaction/types.ts`);
  const cr = new Set(interfaceKeys(compaction, "CompactionResult"));
  for (const f of ["tokensBefore", "tokensAfter", "droppedCount"]) assert.ok(cr.has(f), `CompactionResult 不再有 ${f}`);
  assert.deepEqual(literalUnion(compaction, "CompactionSource"), ["auto", "manual"], "压缩触发方式变化：复核 progress.ts 与内核里程碑白名单");
});

test("复核 B4-B09 引擎漂移报警（工具入参）：宿主策略与过程快照读取的工具 schema 顶层键精确锁定——新增键即失败（复核拒绝规则与快照映射）", { skip: SKIP }, () => {
  for (const t of TOOL_INPUTS) {
    const src = upstream(`${AC}${t.file}`);
    assert.deepEqual(schemaKeys(src, t.schema), [...t.keys].sort(), `${t.tool}（${t.schema}）的入参键变化：宿主读取 ${t.reads}——复核后更新登记表`);
  }
  const todo = upstream(`${AC}features/todo/tools/todo-list/todo-list.ts`);
  assert.deepEqual(enumValues(todo, "TodoItemSchema", "status"), ["done", "in_progress", "pending"], "清单状态枚举变化：复核 progress.ts 与内核白名单");
});

test("TaskOutput 一次最多等 25 分钟（2.11.0）：短于宿主“有工具在执行时”的停滞判定，正常等待不会被判成卡住", { skip: SKIP }, async () => {
  const m = /TASK_OUTPUT_MAX_TIMEOUT_S = (\d+) \* (\d+);/.exec(upstream(`${AC}features/task/tools/task-output/task-output.ts`));
  assert.ok(m, "找不到 TASK_OUTPUT_MAX_TIMEOUT_S");
  const { TOOL_STALL_MS } = await import("../src/runtime.ts");
  assert.ok(Number(m[1]) * Number(m[2]) * 1000 < TOOL_STALL_MS, `${m[0]} 不短于 TOOL_STALL_MS=${TOOL_STALL_MS}`);
});

test("复核 S5B-14 引擎漂移报警（NotifyUser）：界面能力名、开关编号与环境变量名锁定，嵌入声明与宿主开关一致——上游改名时工具不会静默消失", { skip: SKIP }, async () => {
  const avail = upstream("packages/agent-core-v2/src/features/notify/notifyUserAvailability.ts");
  assert.match(avail, /NOTIFY_USER_UI_CAPABILITY[^=]*=\s*'update_panel'/, "界面能力名不再是 update_panel：同步 embed.ts（ZP-19）");
  assert.match(avail, /bootstrap\.args\.uiCapabilities/, "可用性判断不再读 bootstrap.args.uiCapabilities");
  const flag = upstream("packages/agent-core-v2/src/features/notify/flag.ts");
  assert.match(flag, /NOTIFY_USER_FLAG_ID\s*=\s*'notify_user'/);
  assert.match(flag, /NOTIFY_USER_FLAG_ENV\s*=\s*'KIMI_CODE_EXPERIMENTAL_NOTIFY_USER'/);
  assert.match(upstream(`${KS}embed.ts`), /uiCapabilities:\s*\[NOTIFY_USER_UI_CAPABILITY\]/, "embed.ts 未声明进展面板能力");
  const { EXPERIMENTAL_LOCK } = await import("../src/engine-config.ts");
  assert.equal(EXPERIMENTAL_LOCK.notify_user, true);
  const cfg = (await import("../src/engine-config.ts")).buildEngineConfig({ matterId: "m", execDomainAvailable: false, legalMcpTools: [], searchConfigured: false, fetchConfigured: false });
  assert.equal(cfg.env.KIMI_CODE_EXPERIMENTAL_NOTIFY_USER, "1");
});

/** agent-core-v2 源码逐个文件（路径相对 src）。 */
function coreFiles(): { file: string; src: string }[] {
  const names = readdirSync(`${FORK}${AC}`, { recursive: true, encoding: "utf8" }).filter((n) => n.endsWith(".ts"));
  return names.map((n) => ({ file: n.split("\\").join("/"), src: readFileSync(`${FORK}${AC}${n}`, "utf8") }));
}

/**
 * 上游会起助手的每一处。宿主策略拒绝主助手之外的一切请求（不派子任务）：这里多出一处，就要先看它是不是引擎自己要用的——
 * 是的话那条规则会误伤它；不是的话确认宿主没有路由通到它。
 */
const AGENT_STARTS: Record<string, string> = {
  "features/btw/btwService.ts": "旁问：宿主的路由白名单里没有",
  "features/sessionInit/sessionInitService.ts": "/init 生成说明文件：嵌入入口没有调用",
  "features/subagent/session/subagentService.ts": "派子任务：工具关掉，宿主策略也拒绝",
  "features/subagent/tools/agent/agentTool.ts": "派子任务（续做旧的）：同上",
  "features/swarm/session/sessionSwarmService.ts": "集群：工具关掉，宿主策略也拒绝",
  "features/tower/sandbox/ops/spawn.ts": "工作树编排：实验开关关掉",
  "project/sessionLifecycle/sessionLifecycleService.ts": "新建、分叉会话时的主助手",
  "session/agentLifecycle/createAwaitingClose.ts": "上面几处共用的等待",
  "session/agentLifecycle/getOrRestoreAgent.ts": "按编号恢复会话里已有的助手：宿主只对主助手发话",
  "session/agentLifecycle/mainAgent.ts": "主助手",
};

/** 上游源码里的字符串常量：`const X = '…'`。 */
function stringConstant(files: { src: string }[], name: string): string {
  for (const { src } of files) {
    const hit = new RegExp(`const ${name}(?::[^=]+)? = '([^']+)'`).exec(src);
    if (hit) return hit[1]!;
  }
  assert.fail(`上游源码里找不到常量 ${name}`);
}

test("升级门禁：上游登记的内置工具逐个在宿主工具表或锁关集合里，表里也没有上游已经取消的工具", { skip: SKIP }, async () => {
  const files = coreFiles();
  const names = files
    .filter((f) => /Tool\.ts$/.test(f.file))
    .flatMap(({ src }) => {
      const hit = /^ {2}readonly name(?:: string)? = (?:'([^']+)'|([A-Z_]+))/m.exec(src);
      return hit ? [hit[1] ?? stringConstant(files, hit[2]!)] : [];
    })
    .sort();
  const { BUILTIN_TOOLS, LOCKED_OFF_TOOLS } = await import("../src/tool-table.ts");
  assert.deepEqual([...new Set(names)], [...Object.keys(BUILTIN_TOOLS), ...LOCKED_OFF_TOOLS].sort(), "上游内置工具有增减：逐个决定开或锁，写进 tool-table.ts");
});

test("升级门禁：上游会另起助手的地方逐个登记；主助手的编号与宿主认的一致", { skip: SKIP }, async () => {
  const files = coreFiles();
  const starts = files.filter(({ src }) => /\bcreateAgentAwaitingClose\(|\b(?:\w*[aA]gentLifecycle|\w*[aA]gents|lifecycle|get\(IAgentLifecycleService\))\s*\.(?:create|fork)\(/.test(src));
  assert.deepEqual(starts.map((f) => f.file).sort(), Object.keys(AGENT_STARTS).sort(), "上游起助手的地方有增减：逐个看清是谁在用，再更新 AGENT_STARTS");
  const { MAIN_AGENT } = await import("../src/policy.ts");
  assert.equal(stringConstant(files, "MAIN_AGENT_ID"), MAIN_AGENT);
});

test("升级门禁：上游的实验开关逐个在宿主的开关锁里（编号与环境变量名都对得上）", { skip: SKIP }, async () => {
  const files = coreFiles();
  const value = (src: string, key: string) => {
    const hit = new RegExp(`\\b${key}: (?:'([^']+)'|([A-Z_]+))`).exec(src);
    assert.ok(hit, `实验开关定义里找不到 ${key}`);
    return hit[1] ?? stringConstant(files, hit[2]!);
  };
  const flags = files
    .flatMap(({ src }) => [...src.matchAll(/: FlagDefinitionInput = (\{[\s\S]*?\n\});/g)].map((m) => m[1]!))
    .map((body) => [value(body, "id"), value(body, "env")] as const);
  const { EXPERIMENTAL_LOCK, buildEngineConfig } = await import("../src/engine-config.ts");
  assert.deepEqual(flags.map(([id]) => id).sort(), Object.keys(EXPERIMENTAL_LOCK).sort(), "上游实验开关有增减：逐个决定开或关，写进 EXPERIMENTAL_LOCK");
  const { env } = buildEngineConfig({ matterId: "m", execDomainAvailable: false, legalMcpTools: [], searchConfigured: false, fetchConfigured: false });
  for (const [id, name] of flags) assert.equal(env[name], EXPERIMENTAL_LOCK[id as keyof typeof EXPERIMENTAL_LOCK] ? "1" : "0", `${name} 未按开关锁设置`);
});

test("制品声明（kap-embed.d.mts）里的每个值都真的从制品导出，制品也没有未声明的导出", async () => {
  const vendor = new URL("../vendor/kap-embed/", import.meta.url);
  const declared = [...readFileSync(new URL("kap-embed.d.mts", vendor), "utf8").matchAll(/^export (?:declare )?(?:abstract )?(?:const|function|class) (\w+)/gm)].map((m) => m[1]!);
  assert.deepEqual(Object.keys(await import(new URL("kap-embed.mjs", vendor).href)).sort(), [...new Set(declared)].sort());
});

test("上下文窗口：K3 缺省 524288；云端目录写了更小的按目录；测试专用值只接受 4096–262143、越界忽略（复核 S5B-15；V56 D-557）", async () => {
  const { buildEngineConfig } = await import("../src/engine-config.ts");
  const k3 = (max_context: number | null) => ({ id: "legal/k3", capabilities: ["tool_use", "thinking"], max_context, thinking: "effort" as const });
  const ctx = (n?: number, taskModels: ReturnType<typeof k3>[] = []) => (buildEngineConfig({ matterId: "m", execDomainAvailable: false, legalMcpTools: [], searchConfigured: false, fetchConfigured: false, testMaxContextSize: n, taskModels }).config.models as any)["legal/k3"].max_context_size;
  assert.equal(ctx(), 524288);
  assert.equal(ctx(undefined, [k3(262144)]), 262144);
  assert.equal(ctx(undefined, [k3(null)]), 524288);
  assert.equal(ctx(16384, [k3(262144)]), 16384);
  for (const bad of [100, 10_000_000, 16384.5]) assert.equal(ctx(bad), 524288);
});
