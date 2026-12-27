/**
 * 云端任务的进度（V56 D-495）。只有固定的步骤名与次数：查了什么、搜了什么、写了什么都不在这里——
 * 进度会进轮询、界面刷新等多处，内容只在任务做完后按原来的校验流程取回。
 */
export const PROGRESS_STEPS = Object.freeze({
  start: "正在理解要求",
  read: "正在读取材料",
  fetch: "正在查询数据库",
  company: "正在查天眼查",
  law: "正在查华宇元典",
  web: "正在联网查资料",
  write: "正在整理内容",
  deliver: "正在交付文件",
  check: "正在取回并核对结果",
});
export type ProgressStep = keyof typeof PROGRESS_STEPS;
const COUNTS = { company: ["天眼查", "次"], law: ["华宇元典", "次"], web: ["联网搜索", "次"], pages: ["打开网页", "个"], files: ["交付文件", "个"] } as const;
export type ProgressCounts = Record<keyof typeof COUNTS, number>;
export interface JobProgress {
  step: ProgressStep;
  label: string;
  counts: ProgressCounts;
  /** 一句话：步骤 + 有数的计数。 */
  text: string;
  updated_at: string;
}

const KEYS = Object.keys(COUNTS) as (keyof ProgressCounts)[];
export const noCounts = (): ProgressCounts => ({ company: 0, law: 0, web: 0, pages: 0, files: 0 });

export function progressOf(step: ProgressStep, counts: ProgressCounts, updatedAt: string): JobProgress {
  const parts = KEYS.filter((k) => counts[k] > 0).map((k) => `${COUNTS[k][0]} ${counts[k]} ${COUNTS[k][1]}`);
  return { step, label: PROGRESS_STEPS[step], counts, text: PROGRESS_STEPS[step] + (parts.length ? `（${parts.join("、")}）` : ""), updated_at: updatedAt };
}

/** 收到别处传来的进度：只认步骤编号与数字，文字一律本地重写；不合规返回 null。 */
export function readProgress(x: unknown): JobProgress | null {
  const p = x as { step?: unknown; counts?: Record<string, unknown>; updated_at?: unknown } | null;
  if (!p || typeof p !== "object" || typeof p.step !== "string" || !Object.hasOwn(PROGRESS_STEPS, p.step)) return null;
  const at = Date.parse(String(p.updated_at ?? ""));
  if (!Number.isFinite(at)) return null;
  const c = noCounts();
  for (const k of KEYS) {
    const n = Number(p.counts?.[k] ?? 0);
    c[k] = Number.isInteger(n) && n > 0 ? Math.min(n, 9999) : 0;
  }
  return progressOf(p.step as ProgressStep, c, new Date(at).toISOString());
}
