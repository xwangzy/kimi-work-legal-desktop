/**
 * 知识库的条目在同事手里管不管用（V57 三级学习闭环的团队一级，偏差 D-722）。
 *
 * 原来批准之后就没有下文：批准人看不到这一条被带上过几次、同事是不是照样还得自己补一遍。这里每人在自己电脑上算出结果，
 * 往知识库里写一条只有次数的记录（没有哪个事项、哪份稿子），批准人看合计。
 *
 * - 只看现在用的这一版：换了版本从头数。
 * - 一个人说不对，可能只是他那件案子特别；两个人都说，才提示批准人看。不自动停：团队共用的要由批准人决定，停错了影响所有人。
 * - 要回到上一版，批准较早的那一版（library.ts 原有的做法）。
 */
import type { LearnedDeps } from "./learned.ts";
import { tallyOf } from "./learned-effects.ts";
import { entriesOf, myLibraries } from "./library.ts";
import { WRITE_ROLES } from "./review-flow.ts";
import { listRecords, writeRecord } from "./work-records.ts";

export interface EntryEffect {
  /** 几位同事带上过、合计几次 */
  people: number;
  used: number;
  held: number;
  again: number;
  wrong: number;
  /** 提示批准人看的原因；没有为 null */
  flag: string | null;
}
/** 几位同事都这样才提示 */
export const FLAG_PEOPLE = 2;
/** 合计处理过几份、一半以上又说了一遍，算没起作用 */
export const FLAG_HANDLED = 5;

interface Counts {
  submission: string;
  used: number;
  held: number;
  again: number;
  wrong: number;
}
const cap = (n: number): number => Math.min(9999, n);

/** 把本人对这几条的结果写进知识库；和上次写的一样就不写。不是知识库条目的不管。 */
export function noteLibraryUse(d: LearnedDeps, userId: string, itemIds: readonly string[]): void {
  if (itemIds.length === 0) return;
  const want = new Set(itemIds);
  for (const mid of myLibraries(d, userId)) {
    const role = d.db.get<{ r: string }>(`SELECT matter_role AS r FROM matter_members WHERE matter_id = ? AND user_id = ? AND removed_at IS NULL`, [mid, userId])?.r;
    if (!role || !WRITE_ROLES.has(role)) continue;
    for (const e of entriesOf(d, mid, userId)) {
      if (!e.current || !want.has(e.entry_id)) continue;
      const t = tallyOf(d, e.entry_id, e.current.decided_at ?? e.current.at);
      if (t.held + t.again + t.wrong === 0 && !listRecords(d, mid, ["library.effect"], e.entry_id).some((r) => r.author === userId)) continue;
      const body: Counts = { submission: e.current.submission, used: cap(t.used), held: cap(t.held), again: cap(t.again), wrong: cap(t.wrong) };
      const last = listRecords<Counts>(d, mid, ["library.effect"], e.entry_id).filter((r) => r.author === userId).at(-1)?.body;
      if (last && (Object.keys(body) as (keyof Counts)[]).every((k) => last[k] === body[k])) continue;
      writeRecord(d, { matterId: mid, kind: "library.effect", subjectId: e.entry_id, author: userId, body: { ...body } });
    }
  }
}

/** 每一条现在这一版的合计。每人只取最近一条记录。 */
export function libraryEffects(d: LearnedDeps, matterId: string, entries: readonly { entry_id: string; current: { submission: string } | null }[]): Map<string, EntryEffect> {
  const latest = new Map<string, Counts>();
  for (const r of listRecords<Counts>(d, matterId, ["library.effect"])) latest.set(`${r.subject_id}\n${r.author}`, r.body);
  return new Map(
    entries.flatMap((e): [string, EntryEffect][] => {
      const mine = [...latest].filter(([k, c]) => k.startsWith(`${e.entry_id}\n`) && c.submission === e.current?.submission).map(([, c]) => c);
      if (mine.length === 0) return [];
      const sum = (k: "used" | "held" | "again" | "wrong"): number => mine.reduce((n, c) => n + c[k], 0);
      const [used, held, again, wrong] = [sum("used"), sum("held"), sum("again"), sum("wrong")];
      const bad = mine.filter((c) => c.wrong > 0).length;
      const weak = mine.filter((c) => c.again > 0).length;
      const flag =
        bad >= FLAG_PEOPLE ? `${bad} 位同事说它用得不对` : weak >= FLAG_PEOPLE && held + again >= FLAG_HANDLED && again * 2 > held + again ? `带上它做了 ${held + again} 次，同事仍有 ${again} 次要再说一遍` : null;
      return [[e.entry_id, { people: mine.length, used, held, again, wrong, flag }]];
    }),
  );
}
