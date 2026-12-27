/**
 * 顶替原厂 lib/activitySummary.ts：活动组收起时的那一行。原厂按编程工具计数（“编辑 3 个文件、运行 2 条命令”），
 * 这里按律师看得懂的步骤名计数（“查看条文原文 9 条 · 阅读材料 6 份”）。步骤名与单位由宿主随每一项给出。
 */
import type { ActivitySummary, ActivitySummaryItem, LiveSummary, SummaryClause } from '@moonshot-ai/app-core/lib';
import { formatDuration } from '@moonshot-ai/app-core/lib';
import type { ActivityTool } from '../types';

export type { ActivitySummary, ActivitySummaryItem, LiveSummary, SummaryClause, SummaryFragment, SummaryTone } from '@moonshot-ai/app-core/lib';

const SHOWN = 3;
const clause = (text: string, tone: 'normal' | 'faint' = 'normal'): SummaryClause => ({ fragments: [{ text, tone }] });
const plain = (clauses: SummaryClause[]): string => clauses.map((c) => c.fragments.map((f) => f.text).join('')).join(' · ');

/** 同名步骤合在一起数，按第一次出现的先后；名目多了只写前几个，后面合成“等”。 */
function counts(items: readonly ActivitySummaryItem[], skip: ActivitySummaryItem | null = null): SummaryClause[] {
  const by = new Map<string, { n: number; unit: string }>();
  for (const it of items) {
    if (it.kind !== 'tool' || it === skip) continue;
    const t = it.tool as unknown as ActivityTool;
    const row = by.get(t.name) ?? { n: 0, unit: t.unit ?? '次' };
    row.n += 1;
    by.set(t.name, row);
  }
  const rows = [...by].map(([name, r]) => (r.n > 1 ? `${name} ${r.n} ${r.unit}` : name));
  return rows.length > SHOWN + 1 ? [...rows.slice(0, SHOWN), `等 ${[...by.values()].reduce((n, r) => n + r.n, 0)} 步`].map((x) => clause(x)) : rows.map((x) => clause(x));
}

export function summarizeActivity(_t: unknown, items: ActivitySummaryItem[], opts: { durationMs?: number } = {}): ActivitySummary {
  const thought = items.reduce((n, it) => n + (it.kind === 'thinking' ? ((it as { durationMs?: number }).durationMs ?? 0) : 0), 0);
  const done = counts(items);
  const clauses = done.length > 0 ? done : [clause('思考')];
  const span = formatDuration(done.length > 0 ? (opts.durationMs ?? 0) : opts.durationMs || thought, 'zh');
  if (span) clauses.push(clause(span, 'faint'));
  return { clauses, plain: plain(clauses), hasError: items.some((it) => it.kind === 'tool' && it.tool.status === 'error'), detail: '' };
}

export function summarizeLive(_t: unknown, items: ActivitySummaryItem[], current: ActivitySummaryItem | null): LiveSummary {
  const now = current === null ? null : current.kind === 'thinking' ? clause('正在思考') : clause(['正在' + current.tool.name.replace(/^正在/, ''), current.tool.arg].filter(Boolean).join(' '));
  const done = counts(items, current).map((c) => ({ fragments: c.fragments.map((f) => ({ ...f, tone: 'faint' as const })) }));
  return { current: now, done, plain: plain([...(now ? [now] : []), ...done]), detail: '' } as LiveSummary;
}
