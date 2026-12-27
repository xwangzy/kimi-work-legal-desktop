/** 令牌还原与搜索还原的计量：每分钟一个窗口，收尾时记一条带条数的审计（V56 从 createApi 里搬出，行为不变）。 */
import { sha256Hex } from "@zr-legal/domain";
import type { Identity } from "../../identity.ts";
import type { ApiContext, RestoreWindow, SearchWindow } from "../handlers/context.ts";
import { audit } from "../model.ts";

export function restoreMeterParts(cx: ApiContext) {
  const { db, keyctx, deps } = cx;
  /** 令牌还原计量（隐私安全审查 P1-5）：（成员, 事项）→ 本分钟的调用次数与还原条数。 */
  const RESTORE_MAX_CALLS_PER_MIN = 600;
  const RESTORE_MAX_TOKENS_PER_MIN = 50_000;
  const restoreMeter = new Map<string, RestoreWindow>();
  function safeAudit(identity: Identity, action: string, matterId: string, detail: Record<string, unknown>): void {
    try {
      audit(db, identity, action, "matter", matterId, sha256Hex(JSON.stringify(detail)), keyctx);
    } catch {
      // 审计写入失败不影响界面渲染（签名链另有告警）
    }
  }
  /** 窗口收尾：有还原就记一条带条数的审计（到期、内核关闭时各调用一次，只记一次）。 */
  function closeRestoreWindow(m: RestoreWindow): void {
    if (m.closed) return;
    m.closed = true;
    if (m.restored > 0 || m.throttled) safeAudit(m.identity, "matter.tokens_restored", m.matterId, { calls: m.calls, restored: m.restored, throttled: m.throttled, window_start: new Date(m.windowStart).toISOString() });
  }
  /**
   * 本分钟的计量窗口（复核 B3-A15）：窗口内第一次还原即预写一条“开始还原”审计（进程中途退出也留有记录）；
   * 到期（定时器，不阻止进程退出）或内核关闭时补记条数。
   */
  function restoreWindow(identity: Identity, matterId: string): RestoreWindow {
    const key = `${identity.userId}\u0000${matterId}`;
    const cur = restoreMeter.get(key);
    if (cur && Date.now() - cur.windowStart < 60_000) return cur;
    if (cur) closeRestoreWindow(cur);
    const m: RestoreWindow = { windowStart: Date.now(), calls: 0, restored: 0, started: false, throttled: false, closed: false, identity, matterId };
    restoreMeter.set(key, m);
    const t = setTimeout(() => {
      if (restoreMeter.get(key) === m) restoreMeter.delete(key);
      closeRestoreWindow(m);
    }, 60_000);
    t.unref?.();
    return m;
  }
  deps.onShutdown?.(() => {
    for (const m of restoreMeter.values()) closeRestoreWindow(m);
    restoreMeter.clear();
  });
  const searchMeter = new Map<string, SearchWindow>();
  const closeSearchWindow = (w: SearchWindow) => {
    if (w.closed) return;
    w.closed = true;
    if (w.restored > 0) {
      try {
        audit(db, w.identity, "search.titles_restored", "user", w.identity.userId, sha256Hex(JSON.stringify({ calls: w.calls, restored: w.restored, matters: w.matters.size, window_start: new Date(w.start).toISOString() })), keyctx);
      } catch {
        // 审计写入失败不影响搜索（签名链另有告警）
      }
    }
  };
  function searchRestoreWindow(identity: Identity): SearchWindow {
    const cur = searchMeter.get(identity.userId);
    if (cur && Date.now() - cur.start < 60_000) return cur;
    if (cur) closeSearchWindow(cur);
    const w: SearchWindow = { start: Date.now(), calls: 0, restored: 0, matters: new Set(), identity, closed: false };
    searchMeter.set(identity.userId, w);
    const t = setTimeout(() => {
      if (searchMeter.get(identity.userId) === w) searchMeter.delete(identity.userId);
      closeSearchWindow(w);
    }, 60_000);
    t.unref?.();
    return w;
  }
  deps.onShutdown?.(() => {
    for (const w of searchMeter.values()) closeSearchWindow(w);
    searchMeter.clear();
  });

  return { RESTORE_MAX_CALLS_PER_MIN, RESTORE_MAX_TOKENS_PER_MIN, safeAudit, restoreWindow, searchRestoreWindow };
}
