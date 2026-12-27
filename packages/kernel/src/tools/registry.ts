/**
 * 工具注册表：内核内模块（方案 v5.0 §15：tool-gateway 从独立服务改为内核内模块；
 * MCP 端点保留供 Agent 使用；确定性工作流进程内直接调用）。
 * “平台对工具 schema 校验严格”（§4.1）——inputSchema 一律 additionalProperties:false。
 * 外发、签发、删除类工具根本不在注册表内（§6.2）。
 */
import { DomainError } from "@zr-legal/domain";
import { ManifestRegistry, type ToolManifest } from "@zr-legal/host-policy";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { type ToolLock, loadSignedToolLock, verifyToolsAgainstLock, registryFromLock } from "./manifest-lock.ts";
import { compactionReminder } from "../services/after-compaction.ts";
import { takeBrief } from "../services/argument-brief.ts";
import { slog, errFields } from "@zr-legal/safe-log";
import type { ToolDef, InvokeCtx } from "./tool-def.ts";
import { LAW_TOOLS } from "./defs/law.ts";
import { CALC_TOOLS } from "./defs/calc.ts";
import { CHART_TOOLS } from "./defs/charts.ts";
import { DOCUMENT_TOOLS } from "./defs/documents.ts";
import { RECORD_TOOLS } from "./defs/records.ts";
import { SHEET_TOOLS } from "./defs/sheets.ts";
import { RESEARCH_TOOLS } from "./defs/research.ts";
import { validateParams } from "./params.ts";
import { rememberCalcResult } from "./calc-results.ts";
export { type ToolDef, LEGAL_TOOL_PURPOSES, type InvokeCtx } from "./tool-def.ts";
export { calcResultTexts } from "./calc-results.ts";
export { validateParams } from "./params.ts";

/** 全部法律工具；次序就是给助手看的次序，变了会让所有任务的缓存从头铺。 */
export const TOOLS: readonly ToolDef[] = [...LAW_TOOLS, ...CALC_TOOLS, ...CHART_TOOLS, ...DOCUMENT_TOOLS, ...RECORD_TOOLS, ...SHEET_TOOLS, ...RESEARCH_TOOLS];

export function findTool(name: string): ToolDef | undefined {
  return TOOLS.find((t) => t.name === name);
}

/** 法律工具清单（MCP 服务名 legal；引擎看到的名字为 mcp__legal__<name>）。 */
export const LEGAL_MCP_SERVER = "legal";

let lockState: { lock: ToolLock | null; registry: ManifestRegistry; problems: Map<string, string>; error: string | null } | null = null;

/**
 * 设定（或重设）验签后的工具清单锁文件（内核启动时以配置路径与内容签名公钥调用）。
 * 锁文件不可用时清单为空：任何法律工具都不暴露、不可调用（失败关闭）。
 */
export function setLegalToolLock(file: string | null, signerPub: string): void {
  let lock: ToolLock | null = null;
  let error: string | null = null;
  try {
    if (!file) throw new Error("未配置工具清单锁文件");
    lock = loadSignedToolLock(file, signerPub);
  } catch (e) {
    error = (e as Error).message;
    slog.event("TOOLS_LOCK_UNAVAILABLE", errFields(e));
  }
  const problems = verifyToolsAgainstLock(lock, TOOLS);
  for (const [name] of problems) if (lock) slog.event("TOOLS_TOOL_HIDDEN", { tool: /^[a-z][a-z0-9_.-]{0,47}$/.test(name) ? name : "unnamed" });
  lockState = { lock, registry: lock ? registryFromLock(lock) : new ManifestRegistry([]), problems, error };
}

/** 开发与测试默认：仓库内签名产物 + 开发内容签名公钥（生产由内核以配置路径显式设定）。 */
function defaultLockState(): NonNullable<typeof lockState> {
  if (!lockState) {
    let here: string | null = null;
    try {
      here = dirname(fileURLToPath(import.meta.url));
    } catch {
      here = typeof __dirname !== "undefined" ? __dirname : null;
    }
    const candidates = [
      process.env.ZR_TOOL_MANIFEST_FILE,
      here ? join(here, "..", "..", "..", "..", "content", "tool-manifest", "dist", "tool-manifest.lock.json") : undefined,
      here ? join(here, "tool-manifest", "tool-manifest.lock.json") : undefined,
    ].filter((p): p is string => !!p);
    const file = candidates.find((p) => existsSync(p)) ?? null;
    let pub = process.env.ZR_LAWDB_SIGNER_PUB ?? "";
    if (!pub && here) {
      const pubFile = [join(here, "..", "..", "..", "..", "content", "keys", "content-signing-dev.pub.json"), join(here, "lawdb", "content-signing.pub.json")].find((p) => existsSync(p));
      if (pubFile) pub = (JSON.parse(readFileSync(pubFile, "utf8")) as { publicKeyPem?: string }).publicKeyPem ?? "";
    }
    setLegalToolLock(file, pub);
  }
  return lockState!;
}

/** 工具清单注册表（来自验签后的锁文件；与实现不一致的工具已剔除）。 */
export function legalToolManifests(): ManifestRegistry {
  const st = defaultLockState();
  return new ManifestRegistry(st.registry.list().filter((m) => !st.problems.has(m.name)));
}

/** 不得暴露的工具（实现与锁文件不一致、锁文件未登记、锁文件不可用）。 */
export function legalToolLockProblems(): ReadonlyMap<string, string> {
  return defaultLockState().problems;
}

export function manifestFor(name: string): ToolManifest | undefined {
  return legalToolManifests().list().find((m) => m.name === name);
}

/** 进程内直接调用（确定性工作流）；MCP 端点见 ../local-server.ts。 */
export async function invokeTool(name: string, params: unknown, ctx: InvokeCtx): Promise<unknown> {
  const tool = findTool(name);
  if (!tool) throw new DomainError("not_found", `工具 ${name} 不存在`, 404);
  const given = wholeCodes(params, ctx);
  validateParams(tool.inputSchema, given ?? {});
  const out = await tool.invoke(given, ctx);
  rememberCalcResult(name, ctx, out);
  if (typeof ctx.claims?.rid !== "string" || !out || typeof out !== "object" || Array.isArray(out)) return out;
  const reminder = compactionReminder(ctx.db, ctx.claims.rid);
  // 意见类的推演随返回带一次；返回本身很长的不带（引擎把过长的结果转存成文件，助手读不到）
  const notes = JSON.stringify(out).length < 12_000 ? takeBrief(ctx.db, ctx.claims.rid) : null;
  return reminder || notes ? { ...(notes ?? {}), ...(reminder ? { already_done: reminder } : {}), ...(out as object) } : out;
}

/** 助手写掉外框的代号补全；截短了的不猜，让它写完整——否则导出时换不回真名，交到律师手里的就是“9X”。 */
function wholeCodes(params: unknown, ctx: InvokeCtx): unknown {
  if (!ctx.tokens || !ctx.claims?.mid || !params || typeof params !== "object") return params;
  const r = ctx.tokens.reframeArgs(ctx.claims.mid, params);
  // 材料里本来就有的写法（型号、规格）不是代号的缩写
  const short = r.short.filter((x) => !ctx.db.get(`SELECT 1 FROM document_versions dv JOIN parse_versions pv ON pv.document_version_id = dv.document_version_id JOIN parse_texts pt ON pt.parse_version_id = pv.parse_version_id WHERE dv.matter_id = ? AND instr(pt.content, ?) > 0 LIMIT 1`, [ctx.claims.mid!, x.sample ?? x.written]));
  if (short.length > 0)
    throw new DomainError("validation", `代号没有写完整：${short.slice(0, 8).map((x) => `“${x.written}”应写成“${x.token}”`).join("；")}。代号连同〔〕和类别照原样写全，不缩写，交付时系统才换得回真名。不是代号的，换一种写法。`, 422);
  return r.args;
}
