/** 一个法律工具长什么样、调用时手里有什么。 */
import type { CapabilityClaims } from "@zr-legal/service-auth";
import type { SideEffect, ToolResource } from "@zr-legal/host-policy";
import type { Lawdb } from "@zr-legal/lawdb";
import type { KernelDb } from "../db.ts";
import type { BlobStore } from "../blobs.ts";
import type { WorkDeps } from "./tools/issues.ts";
import type { MatterTokenStore } from "../egress/matter-tokens.ts";
import type { ResearchJobs } from "../services/research-jobs.ts";
import type { ProdbService } from "../services/prodb.ts";

export interface ToolDef {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  /** 副作用类别（v9 第 04 篇 §9 F3：授权依据之一；非 read 的调用走 outbox 与幂等键，F6）。 */
  sideEffect: SideEffect;
  /** 作用资源（事项绑定检查）。 */
  resource: ToolResource;
  /** 工具版本（语义变化即升版本；schema hash 由清单自动计算）。 */
  version: string;
  invoke: (params: any, ctx: InvokeCtx) => Promise<unknown> | unknown;
}

/** 锁文件生成时的默认用途（--regenerate 草稿用；正式用途以评审后的锁文件为准）。 */
export const LEGAL_TOOL_PURPOSES = ["legal_analysis"] as const;

export interface InvokeCtx {
  claims: CapabilityClaims;
  db: KernelDb;
  blobs: BlobStore;
  lawdb: Lawdb;
  /** 事项令牌存储（结构化产出核对锚点用；结果令牌化在本机端点统一做）。 */
  tokens?: MatterTokenStore;
  /** 激活记录里的律所名称（V14 第 39 批：对外修订稿的署名在没设修订署名时用它，10-23 拍板）；开发形态为 null。 */
  firmName?: string | null;
  /** V55 B2a：争点与段落对应要写本人签名的记录（设备密钥在内核，工具这里只拿现成的依赖）；单独用例不传即不处理标记。 */
  work?: ((tenantId: string) => WorkDeps) | undefined;
  /** 第 77 批：专业数据库检索任务（没有云端检索服务的形态为空：research.* 工具如实报不可用）。 */
  research?: ResearchJobs;
  /** 第 78 批：律所自有订阅的专业数据库（北大法宝、威科先行；没有启用的形态为空）。 */
  prodb?: ProdbService;
  /** 排一遍，数这份 Word 实际几页（没有排版引擎的形态为空）。 */
  /** 按导出时的版式排一遍，数页数。 */
  pages?: (docx: Buffer, filename: string, tenantId: string) => Promise<number | null>;
}
export const dateSchema = { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" };
