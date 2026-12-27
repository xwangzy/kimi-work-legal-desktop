/** 内核各部分共用的底座：账本、配置、身份、本机设备与签名链。启动时定下，之后不换。 */
import { sha256Hex } from "@zr-legal/domain";
import { audit } from "../api/model.ts";
import type { KernelConfig } from "../config.ts";
import type { KernelDb } from "../db.ts";
import type { ensureDevice, ensureFirmIdentity } from "../devices.ts";
import type { Identity } from "../identity.ts";
import type { createLedgerSigner } from "../ledger-signer.ts";

export interface KernelCore {
  db: KernelDb;
  config: KernelConfig;
  env: KernelConfig["env"];
  identity: Identity;
  device: ReturnType<typeof ensureDevice>;
  firm: ReturnType<typeof ensureFirmIdentity>;
  signer: ReturnType<typeof createLedgerSigner>;
  keysDir: string;
}

/** 内核接口表：方法名 → 处理函数。各模块往里装自己的方法。 */
export type ApiTable = Record<string, ((params: any, identity: Identity) => unknown) | undefined>;

/** 问答、通用办公的附件与各处打进来的字里拒收带国家秘密标志的内容：记审计，只记密级与命中处，不记原文。 */
export const classifiedAudit =
  (core: KernelCore, kind: "qa" | "office" | "typed", action = "ai.classified_refused") =>
  (tenantId: string, userId: string, level: string, where: string): void =>
    audit(core.db, { ...core.identity, tenantId, userId }, action, kind, core.device.deviceId, sha256Hex(JSON.stringify({ level, where })), { signer: core.signer, device: core.device, firm: core.firm, keysDir: core.keysDir });
