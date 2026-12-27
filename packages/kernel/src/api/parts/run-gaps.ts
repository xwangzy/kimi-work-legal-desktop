/** 一次任务没读到、没读全的材料，以及离线未核的引用（V56 从 createApi 里搬出，行为不变）。 */
import type { Lawdb } from "@zr-legal/lawdb";
import type { KernelDb } from "../../db.ts";
import type { ApiContext } from "../handlers/context.ts";
import { parseJson } from "../model.ts";

export function runGapsParts(cx: ApiContext) {
  /**
   * 本次任务的材料缺口（Astra M-2）：最后一次 materials.loaded 里没读到的份数（失败的 + 要求了没读到的）。
   * 有缺口时签发须勾选“缺口已告知客户”（checklist.gaps_disclosed），写进签发留痕。
   */
  function materialGapCount(db2: KernelDb, runId: string | null): number {
    return materialGaps(db2, runId).count;
  }
  /**
   * 本次任务读的材料里 quality ≠ ok 的页（最多列 20 份、每份 30 页；余项续复核 RC-B-04/05）：
   * - 按任务当时读的那一版解析结果（materials.loaded 记下的 parse_version_id；老任务没有记录时退回最新一版），已隔离的材料不列；
   * - 分两类：pages 为识别不清或读不出的页；blank 为几乎没有文字的页（文本层不足 20 字、OCR 空文本：多为空白页、印章页、签署页）。
   * 只统计任务开始时提供的材料（Agent 用工具另读的材料不在内）。
   */
  function partialPages(db2: KernelDb, runId: string | null): { filename: string; pages: number[]; total: number; blank: number }[] {
    if (!runId) return [];
    const r = db2.get<{ input_snapshot: string | null }>(`SELECT input_snapshot FROM runs WHERE run_id = ?`, [runId]);
    const ids: string[] = parseJson<any>(r?.input_snapshot ?? "{}", {})?.document_version_ids ?? [];
    const ev = db2.get<{ payload: string }>(`SELECT payload FROM run_events WHERE run_id = ? AND type = 'materials.loaded' ORDER BY seq DESC LIMIT 1`, [runId]);
    const readVersion = new Map<string, string>(
      (parseJson<any>(ev?.payload ?? "{}", {})?.parse_versions ?? []).filter((x: any) => typeof x?.document_version_id === "string" && typeof x?.parse_version_id === "string").map((x: any) => [x.document_version_id, x.parse_version_id]),
    );
    const out: { filename: string; pages: number[]; total: number; blank: number }[] = [];
    for (const id of ids.slice(0, 200)) {
      const dv = db2.get<{ filename: string; quarantined_at: string | null }>(`SELECT filename, quarantined_at FROM document_versions WHERE document_version_id = ?`, [id]);
      if (!dv || dv.quarantined_at) continue;
      const pvId =
        readVersion.get(id) ??
        db2.get<{ parse_version_id: string }>(`SELECT parse_version_id FROM parse_versions WHERE document_version_id = ? ORDER BY created_at DESC LIMIT 1`, [id])?.parse_version_id;
      if (!pvId) continue;
      const rows = db2.all<{ page_no: number; note: string | null }>(`SELECT page_no, note FROM parse_pages WHERE parse_version_id = ? AND quality <> 'ok' ORDER BY page_no`, [pvId]);
      const isBlank = (note: string | null) => /^文本层仅 \d+ 字符|^OCR 空文本/.test(note ?? "");
      const unclear = rows.filter((x) => !isBlank(x.note)).map((x) => x.page_no);
      const blank = rows.length - unclear.length;
      if (unclear.length || blank) out.push({ filename: dv.filename, pages: unclear.slice(0, 30), total: unclear.length, blank });
      if (out.length >= 20) break;
    }
    return out;
  }
  /** 本次任务只读了前 5 万字的材料（余项续复核 RC-B-05 顺带项）。 */
  function truncatedReads(db2: KernelDb, runId: string | null): string[] {
    if (!runId) return [];
    const ev = db2.get<{ payload: string }>(`SELECT payload FROM run_events WHERE run_id = ? AND type = 'materials.loaded' ORDER BY seq DESC LIMIT 1`, [runId]);
    const t = parseJson<any>(ev?.payload ?? "{}", {})?.truncated;
    return Array.isArray(t) ? t.filter((x: unknown): x is string => typeof x === "string").slice(0, 20) : [];
  }

  /** 材料缺口的份数与文件名（文件名只在新版本记录的事件里有；复核 RB16B-07）。 */
  function materialGaps(db2: KernelDb, runId: string | null): { count: number; files: string[] } {
    if (!runId) return { count: 0, files: [] };
    const e = db2.get<{ payload: string }>(`SELECT payload FROM run_events WHERE run_id = ? AND type = 'materials.loaded' ORDER BY seq DESC LIMIT 1`, [runId]);
    if (!e) return { count: 0, files: [] };
    const m = parseJson<any>(e.payload, {});
    const requested = Number(m.requested ?? 0) || 0;
    const loaded = Number(m.loaded ?? 0) || 0;
    const failed = Number(m.failed ?? 0) || 0;
    const files = Array.isArray(m.missing) ? m.missing.map((x: any) => (typeof x?.filename === "string" ? x.filename : null)).filter((x: string | null): x is string => !!x) : [];
    return { count: Math.max(failed, requested - loaded, 0), files };
  }

  /** 成果引用面板中「未核实（离线）」的引用数（citations.verified 事件 payload；案号离线未核 → 签发门禁）。 */
  function unverifiedOfflineCount(db2: KernelDb, runId: string | null): number {
    if (!runId) return 0;
    // 每次尝试各有一条（重新运行后序号分段，不再被当成重复丢掉）：只算最近一次，不把两次尝试的数加在一起
    const evs = db2.all(`SELECT payload FROM run_events WHERE run_id = ? AND type = 'citations.verified' ORDER BY event_id DESC LIMIT 1`, [runId]);
    let n = 0;
    for (const e of evs as any[]) {
      const payload = parseJson<any>(e.payload, {});
      n += Number(payload.unverified_offline ?? 0);
    }
    return n;
  }

  /** 导出前逐来源校验 export 动作（§2.2：权限不足时停止相应动作）。 */
  function assertExportAllowed(lawdb2: Lawdb, db2: KernelDb, runId: string | null): void {
    if (!runId) return;
    const evs = db2.all(`SELECT payload FROM run_events WHERE run_id = ? AND type = 'citations.verified'`, [runId]);
    const sources = new Set<string>();
    for (const e of evs as any[]) {
      for (const v of parseJson<any>(e.payload, {})?.verdicts ?? []) {
        if (v?.lsv_id) {
          const s = lawdb2.sourceOfVersion(String(v.lsv_id));
          if (s) sources.add(s);
        }
      }
    }
    for (const s of sources) lawdb2.assertAction(s, "export");
  }

  return { materialGapCount, partialPages, truncatedReads, materialGaps, unverifiedOfflineCount, assertExportAllowed };
}
