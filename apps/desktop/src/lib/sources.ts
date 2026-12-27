/** 首页托盘“专业数据库”列的几行：本机法规库、本所订阅的两家、平台的两家。纯函数。 */
import type { ProdbStatus } from "../api.ts";
import type { PlatformDbState } from "../components/ProDatabases.tsx";

export interface SourceRow {
  id: string;
  name: string;
  what: string;
  /** 现在就能查 */
  on: boolean;
  state: string;
  /** 律师自己能处理的：去连接、重新授权 */
  fix: string | null;
}

const PLATFORM: readonly [string, string, string][] = [
  ["tianyancha", "天眼查", "企业工商、股东、司法与经营风险"],
  ["yuandian_law", "华宇元典", "法规与案例"],
];
const WHAT: Record<string, string> = { pkulaw: "法条原文与效力、类案、引用核验", wkinfo: "法规与法条、类案、引用核验" };

export function sourceRows(db: readonly ProdbStatus[], platform: PlatformDbState): SourceRow[] {
  const mine = db.map((d): SourceRow => {
    const on = d.allowed && d.state === "connected";
    return {
      id: d.source,
      name: d.label,
      what: WHAT[d.source] ?? "",
      on,
      state: !d.allowed ? "本所未允许" : on ? "已连接" : d.state === "connecting" ? "等待授权" : "",
      fix: !d.allowed || on || d.state === "connecting" ? null : d.state === "needs_reauth" ? "重新授权" : "去连接",
    };
  });
  const cloud = PLATFORM.map(([id, name, what]): SourceRow => {
    const on = platform.state === "ready" && platform.sources.includes(id);
    return { id, name, what, on, state: on ? "本所已开通" : platform.state === "local" ? "本机版没有" : platform.state === "unreachable" ? "暂时读不到" : "本所未开通", fix: null };
  });
  return [{ id: "lawdb", name: "本机法规库", what: "随安装包的现行法条，不联网", on: true, state: "可查", fix: null }, ...mine, ...cloud];
}
