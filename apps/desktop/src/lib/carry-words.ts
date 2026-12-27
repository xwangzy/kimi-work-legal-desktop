/**
 * 律师写了还没交出去的话，换页时带着走（V56 第九轮界面评审 T6、T7）：事项页写的改稿意见带到文书页；计划卡上定了一半的几条，离开再回来还在。
 * 只留在内存里，不落盘：这些话可能写着案情，关掉应用就没了。
 */
const kept = new Map<string, unknown>();
const MAX = 50;

export function keep<T>(key: string, value: T | null): void {
  kept.delete(key);
  if (value === null) return;
  kept.set(key, value);
  if (kept.size > MAX) kept.delete(kept.keys().next().value!);
}
export function peek<T>(key: string): T | null {
  return (kept.get(key) as T | undefined) ?? null;
}
export const docWords = (artifactVersionId: string): string => `doc:${artifactVersionId}`;
export const runWords = (runId: string): string => `run:${runId}`;
export const planWordsKey = (approvalId: string): string => `plan:${approvalId}`;
