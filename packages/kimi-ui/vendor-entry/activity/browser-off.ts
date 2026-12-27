/** 顶替原厂活动组里与“操作浏览器”有关的两个模块：我方没有这类工具。接口与原厂同名同型。 */
import type { ActivityItem } from '@moonshot-ai/app-components/chatTurnRendering';

export type ActivityRunItem = ActivityItem & { kind: 'thinking' | 'tool' };
export const browserToolFailed = (): boolean => false;
export function foldBrowserRetries(items: ActivityItem[]): { items: ActivityRunItem[]; recovered: ReadonlySet<object> } {
  return { items: items as ActivityRunItem[], recovered: new Set() };
}
