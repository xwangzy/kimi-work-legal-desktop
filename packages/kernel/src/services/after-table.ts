/**
 * 整份重交时，表格后面那几段掉进了下一个标题下面，按上一版放回去（V57 新案“装修尾款答辩”）。
 *
 * 一节的正文排在表格前面，表后的话要另起一节、标题留空。真实任务里第一稿是这样交的；复核改稿整份重交时，
 * “2026年12月24日之后的违约金……”并进了“四、关于第三项诉讼请求：律师费……”，读起来答非所问，回看和交付前检查都没发现。
 * 只认上一版里确实排在表格后面、下一个标题前面的话；别的段落挪到哪里由助手定。
 */
import type { BlobStore } from "../blobs.ts";
import type { KernelDb } from "../db.ts";
import { sectionsOfDocx } from "../tools/tools/edit-draft.ts";
import { heldIn } from "./rewrite-check.ts";

interface Sec {
  heading?: string;
  paragraphs?: string[];
  table?: unknown;
}
const bare = (t: string): string => t.replace(/^〖[^〗]{1,20}〗/, "").trim();
const same = (a: string, b: string): boolean => a === b || (heldIn(a, b) >= 0.85 && heldIn(b, a) >= 0.85);

/** 纯函数：was 是上一版读回来的各节，now 是这次交的。moved 是放回去的段落。 */
export function keepAfterTable<T extends Sec>(was: readonly Sec[], now: readonly T[]): { sections: T[]; moved: string[] } {
  const tails = was.flatMap((s, i) => (i > 0 && was[i - 1]!.table && !s.heading ? (s.paragraphs ?? []) : [])).map(bare);
  const moved: string[] = [];
  if (tails.length === 0) return { sections: [...now], moved };
  const sections = now.flatMap((s, i): T[] => {
    const paras = Array.isArray(s?.paragraphs) ? s.paragraphs : [];
    if (i === 0 || !now[i - 1]?.table || !String(s?.heading ?? "").trim()) return [s];
    let n = 0;
    while (n < paras.length && tails.some((t) => same(t, bare(String(paras[n]))))) n++;
    if (n === 0) return [s];
    moved.push(...paras.slice(0, n).map(bare));
    return [{ heading: "", paragraphs: paras.slice(0, n) } as unknown as T, { ...s, paragraphs: paras.slice(n) }];
  });
  return { sections, moved };
}

/** 与本任务里同名文书的上一版比；没有上一版、读不出来的原样返回。 */
export function restoreAfterTable<T extends Sec>(deps: { db: KernelDb; blobs: BlobStore }, runId: string, title: string, sections: readonly T[]): { sections: T[]; moved: string[] } {
  try {
    const was = deps.db.get<{ storage_uri: string }>(`SELECT storage_uri FROM artifact_versions WHERE run_id = ? AND kind = 'agent_report' AND filename = ? ORDER BY version DESC LIMIT 1`, [runId, `${title}.docx`]);
    if (was) return keepAfterTable(sectionsOfDocx(deps.blobs.read(was.storage_uri)).sections as Sec[], sections);
  } catch {
    // 上一版读不出来：照交来的写
  }
  return { sections: [...sections], moved: [] };
}
export const afterTableNote = (moved: readonly string[]): { after_table?: string } =>
  moved.length === 0 ? {} : { after_table: `表格后面的 ${moved.length} 段在上一版里属于表格那一节，这次写进了下一个标题下面，已按上一版放回（“${moved[0]!.slice(0, 30)}…”）。确实要挪的，用 docx.edit_draft 改。` };
