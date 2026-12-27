/** 事项这一侧的路由条件（V56 D-492、D-493）：保密级别、依据是否齐、相对方里有没有企业。统一匹配与执行器同一口径。 */
import { aiAuthorizedOf, dataLevelOf, headerPartyKind } from "../egress/gate-host.ts";
import { externalNoticeCovered } from "./ai-authorization.ts";
import type { KernelDb } from "../db.ts";
import type { RouteContext } from "./intent-route.ts";

export const SEARCH_OFF = "负责人关掉了这个事项的外部检索";
type MatterSide = Pick<RouteContext, "dataLevel" | "basisComplete" | "lookupBlock" | "hasMatter" | "counterparty">;
/** searchOff = 负责人关掉了这个事项的外部检索（必给：漏给会把关掉的库写进任务说明）。 */
export function matterSide(db: KernelDb, matterId: string | null, searchOff: boolean): MatterSide {
  const m = matterId ? db.get<Record<string, unknown>>(`SELECT * FROM matters WHERE matter_id = ?`, [matterId]) : undefined;
  if (!m) return { dataLevel: null, basisComplete: false, lookupBlock: null, hasMatter: false, counterparty: { org: false, person: false } };
  const names = String(m.counterparty ?? "").split(/[、,，;；\n]/).map((x) => x.trim()).filter(Boolean);
  const parties = db.all<{ name: string; kind: string }>(`SELECT name, kind FROM matter_parties WHERE matter_id = ? AND (role LIKE '%对方%' OR role LIKE '%相对方%')`, [matterId!]);
  const orgs = [...new Set([...names.filter((x) => headerPartyKind(x) === "org"), ...parties.filter((x) => x.kind === "org").map((x) => x.name)])];
  // 与闸门同一判定（gate-host.ts）：授权有效，且告知过的清单里有这些外部数据库；这里先说清楚，闸门照样会再拦
  const basisComplete = aiAuthorizedOf(m as never);
  const dataLevel = dataLevelOf(String(m.confidentiality ?? ""), m.consent_status as string | null);
  const lookupBlock = searchOff ? SEARCH_OFF : basisComplete && dataLevel !== "L0" && dataLevel !== "L1" && !externalNoticeCovered(m.basis_notice_version as string | null) ? (String(m.basis_notice_version ?? "").endsWith("-core") ? "还没告知客户会用外部数据库，这次不查；到“客户授权”补一次告知就能查" : "告知客户的清单是旧的，这次不查外部数据库；到“客户授权”按新清单补一次告知就能查") : null;
  return {
    dataLevel,
    basisComplete,
    lookupBlock,
    hasMatter: true,
    counterparty: { org: orgs.length > 0, person: names.some((x) => headerPartyKind(x) === "person") || parties.some((x) => x.kind === "person"), names: orgs },
  };
}
