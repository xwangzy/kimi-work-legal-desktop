/** 独立复核与修改轮要看的稿子：挑哪几份、取什么文字、失败了等多久再试（V56 从 executor.ts 拆出）。 */
import type { KernelDb } from "../db.ts";
import { type FixTarget, type ReviewKind, REVIEW_KIND_OF_SKILL, type ReviewDoc, revisionDiff, workbookText, headerFooterText, labeledTextWithRows, reportText, lawRefsIn, lawExcerptLines, citedLabels, siblingLines } from "../services/independent-review.ts";
import { LIVE_ARTIFACT } from "../services/attempt-supersede.ts";
import { sourceDocumentTexts } from "../services/source-learning.ts";
import { sanitizeDocx, readZipEntries } from "@zr-legal/docx-engine";
import { AI_REVISION_AUTHOR } from "../services/structured-patch.ts";
import type { Lawdb } from "@zr-legal/lawdb";
import { localToday } from "../services/local-date.ts";
import { docxParagraphs } from "../services/rewrite-check.ts";
import { scrubLocalPaths } from "../services/reply-local-paths.ts";
import { MODEL_GONE_TEXT } from "./outcome-text.ts";
import { pickedIds, removedAfterUse } from "../services/run-materials.ts";
import type { ExecutorDeps } from "./run-context.ts";

/**
 * 追问链上此前各轮交出的、可以直接在上面改的文件（V18 第 43 批续五）：文书工具生成的 Word 草稿与表格工具生成的表格，每份取最新版。
 * 修订稿、清洁稿、修改对照表（在律师原件上生成）与系统生成的事实时间线不在内。纯查询。
 */
export function chainEditTargets(db: KernelDb, chain: readonly string[], matterId: string): FixTarget[] {
  if (chain.length === 0) return [];
  const rows = db.all<{ artifact_version_id: string; filename: string; kind: string; manifest: string | null; lineage: string | null }>(
    `SELECT artifact_version_id, filename, kind, manifest, lineage FROM artifact_versions WHERE run_id IN (${chain.map(() => "?").join(",")}) AND matter_id = ? AND (kind IN ('agent_report','agent_table') OR (kind = 'a1_workspace_file' AND lower(filename) LIKE '%.html')) AND ${LIVE_ARTIFACT} ORDER BY created_at, version`,
    [...chain, matterId],
  );
  const latest = new Map<string, FixTarget>();
  for (const r of rows) {
    const manifest = r.manifest ?? "";
    // 网页成果（第 79 批 D-403）：诉讼全景等 .html 原先不在追问清单里，律师追问改了 Word 后网页仍是旧口径（D-394 只覆盖同一任务的修改轮）
    if (r.kind === "a1_workspace_file") {
      latest.set(`html|${r.filename}`, { filename: r.filename, artifact_version_id: r.artifact_version_id, kind: "html" });
      continue;
    }
    if (r.kind === "agent_report" && !/"tool"\s*:\s*"docx\.(?:render_report|edit_draft)"/.test(manifest)) continue;
    if (r.kind === "agent_table" && manifest.includes('"system_generated":true')) continue;
    const k = r.kind === "agent_table" ? (/\.xlsx$/i.test(r.filename) ? "xlsx" : null) : /\.docx$/i.test(r.filename) ? "docx" : null;
    if (k) latest.set(`${r.kind}|${r.lineage ?? r.filename}`, { filename: r.filename, artifact_version_id: r.artifact_version_id, kind: k });
  }
  return [...latest.values()];
}
/**
 * 追问：前几轮交过、这一轮没有重出的文件（同名取最新一版）。复核只看这一轮重出的那几份，不告诉它别的已经交过，它就叫助手再交一遍
 * （V57 债权申报真实任务：首稿交了申报书和计算表，追问只改函件，验收把委托原话又对了一遍，判“申报书没有交”，任务落成部分完成）。
 * 那一轮用过的材料后来移出事项的，整轮不带；这次有材料没勾的，只给文件名。修订稿源自律师的原件，也只给文件名。
 */
export function untouchedFiles(deps: Pick<ExecutorDeps, "db" | "blobs">, at: { matterId: string; runId: string }, chain: readonly string[]): ReviewDoc[] {
  const { db, blobs } = deps;
  const stale = new Set(removedAfterUse(db, at.matterId, chain).map((r) => r.runId));
  const prior = chain.filter((r) => r !== at.runId && !stale.has(r));
  if (prior.length === 0) return [];
  const rows = db.all<{ run_id: string; filename: string; kind: string; storage_uri: string; manifest: string | null; lineage: string | null }>(
    `SELECT run_id, filename, kind, storage_uri, manifest, lineage FROM artifact_versions WHERE run_id IN (${[...prior, at.runId].map(() => "?").join(",")}) AND matter_id = ?
        AND (kind IN ('agent_report','agent_table','revision_draft') OR (kind = 'a1_workspace_file' AND lower(filename) LIKE '%.html')) AND ${LIVE_ARTIFACT} ORDER BY created_at, version`,
    [...prior, at.runId, at.matterId],
  );
  const redone = new Set(rows.filter((r) => r.run_id === at.runId).flatMap((r) => [r.filename, ...(r.lineage ? [`lineage|${r.lineage}`] : [])]));
  const latest = new Map<string, (typeof rows)[number]>();
  for (const r of rows) if (!redone.has(r.filename) && !(r.lineage && redone.has(`lineage|${r.lineage}`)) && !(r.manifest ?? "").includes('"system_generated":true')) latest.set(r.lineage ?? r.filename, r);
  const picked = pickedIds(db, at.runId);
  const shut = picked !== null && db.all<{ id: string }>(`SELECT document_version_id AS id FROM document_versions WHERE matter_id = ? AND quarantined_at IS NULL`, [at.matterId]).some((d) => !picked.has(d.id));
  return [...latest.values()].map((r) => {
    if (shut || r.kind === "revision_draft") return { filename: r.filename, text: "" };
    try {
      const bytes = blobs.read(r.storage_uri);
      return { filename: r.filename, text: /\.html$/i.test(r.filename) ? htmlPlainText(bytes.toString("utf8")) : r.kind === "agent_table" ? workbookText(bytes) : reportText(bytes) };
    } catch {
      return { filename: r.filename, text: "" };
    }
  });
}
// V18 第 43 批：复核调用失败（上游拒绝、连接中断、正文为空）先等一会儿重试一次；超时不重试（已经等过一个完整时限）
const REVIEW_ATTEMPTS = 2;
/**
 * 上游限流时复核与回看的重试次数（第 57 批全量验收：修订说明、按意见修改两单的主任务都成功，独立复核遇 429，15 秒内试 2 次就放弃，
 * 两单被记成“部分完成”——文书其实没问题，只是没人复核）。限流是会自己恢复的故障：最多试 6 次，间隔 15、30、60、60、60 秒（合计约 4 分钟）。
 */
const REVIEW_RATE_LIMIT_ATTEMPTS = 6;
const RATE_LIMITED_RE = /\b429\b|upstream_429|rate.?limit|限流/i;
/**
 * 上游暂时性故障（网关 500/502/503/504、流中断、连接失败；500 是 V55 第 28 轮真实任务补的：只等 15 秒试 2 次，回看没做成）的重试次数（第 76 批 L 真实回归：03:01 上游中断约 20 秒，复核与回看都只等 15 秒试 2 次，
 * m25-L-1 的独立复核被跳过、L-cr4 的回看没做成）：最多试 4 次，间隔 15、30、60 秒（合计约 1 分 45 秒）。
 */
const REVIEW_TRANSIENT_ATTEMPTS = 4;
const TRANSIENT_RE = /\b50[0234]\b|upstream_(?:error|stream)|terminated|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EPIPE|fetch failed|socket hang up|other side closed/i;
/** 第 attempt 次失败之后是否再试、等多久（毫秒）；不再试返回 null。纯函数。 */
export function reviewRetryWait(error: string, attempt: number, baseMs: number = REVIEW_RETRY_WAIT_MS): number | null {
  const limited = RATE_LIMITED_RE.test(error);
  const transient = !limited && TRANSIENT_RE.test(error);
  if (attempt >= (limited ? REVIEW_RATE_LIMIT_ATTEMPTS : transient ? REVIEW_TRANSIENT_ATTEMPTS : REVIEW_ATTEMPTS)) return null;
  return limited || transient ? Math.min(baseMs * 2 ** (attempt - 1), baseMs * 4) : baseMs;
}
/** 复核没做成的原因，写给律师看的说法（不带通道、端点、错误码这类研发用语）。纯函数。 */
export function reviewFailureReason(error: string | undefined): string {
  const e = error ?? "";
  if (RATE_LIMITED_RE.test(e)) return "AI 服务繁忙，请求被限流，重试几次仍没有成功";
  if (/超过 \d+ 分钟没有完成|超过时限/.test(e)) return "复核超过时限没有完成";
  if (/输出为空/.test(e)) return "复核没有给出意见";
  if (e.includes(MODEL_GONE_TEXT)) return MODEL_GONE_TEXT;
  return "AI 服务调用失败";
}
export const REVIEW_RETRY_WAIT_MS = 15_000;
// 回看（修改轮之后核对“必须改”是否落到文件里）：只输出每条一行的结论，给 5 分钟；高强度推理（第 58 批缺省）给 10 分钟
const REVIEW_FOLLOW_UP_LIMIT_MS = 5 * 60_000;
const REVIEW_FOLLOW_UP_LIMIT_HIGH_MS = 10 * 60_000;
/**
 * 独立复核与回看的推理强度（第 58 批 D-235）：缺省 high。高强度的思考 token 计入输出上限，
 * 第 57 批对照里 high 一次复核输出约 11k～17k token（低强度 2.5k～10k），所以上限随强度放宽，免得意见写到一半被截断。纯函数。
 */
export function reviewEffortOf(deps: { reviewEffort?: "low" | "high" | undefined }): "low" | "high" {
  return deps.reviewEffort ?? "high";
}
/**
 * 高强度复核跑了很久没做完（上游单次流式请求约 10 分钟上限，“terminated”、连接重置；或到了自己的时限）：重试降为低强度。
 * 只看这一次花了多久（≥ 7 分钟）与错误是不是断开类，限流、参数错误不降。返回降级后的强度，不降返回 null。纯函数。
 */
export function reviewEffortDowngrade(effort: "low" | "high", error: string, elapsedMs: number): "low" | null {
  if (effort !== "high" || elapsedMs < 7 * 60_000) return null;
  return /terminated|socket|ECONNRESET|other side closed|timeout|超时|分钟没有完成|aborted|UND_ERR/i.test(error) ? "low" : null;
}
export function reviewMaxTokens(effort: "low" | "high"): number {
  return effort === "high" ? 32_000 : 24_000;
}
export function followUpMaxTokens(effort: "low" | "high"): number {
  return effort === "high" ? 16_000 : 8_000;
}
export function followUpLimitMs(effort: "low" | "high", reviewLimitMs: number): number {
  return Math.min(reviewLimitMs, effort === "high" ? REVIEW_FOLLOW_UP_LIMIT_HIGH_MS : REVIEW_FOLLOW_UP_LIMIT_MS);
}
// 修改轮时限：V16 第 41 批 15 → 25 分钟（偏离 D-163）。第 79 批 D-404：缺省不再设固定时限，与主任务（第 78 批）一致按停滞判定——
// T3 首轮复核后修改撞 25 分钟、部分完成，律师勾选后再改一轮才收齐，而那一轮一直在正常出版本。本机配置 ZR_REVIEW_FIX_LIMIT_MS 时仍按固定时限

/** 本任务实际用到的方法：律师指定的优先，其次助手加载的（按加载顺序第一个属于复核范围的）。 */
export function reviewKindOf(db: KernelDb, runId: string, skill: string | null): { kind: ReviewKind; skill: string } | null {
  if (skill) return REVIEW_KIND_OF_SKILL[skill] ? { kind: REVIEW_KIND_OF_SKILL[skill]!, skill } : null;
  for (const row of db.all<{ payload: string }>(`SELECT payload FROM run_events WHERE run_id = ? AND type = 'agent.skill' ORDER BY seq`, [runId])) {
    let s: unknown = null;
    try {
      s = JSON.parse(row.payload)?.skill;
    } catch {}
    if (typeof s === "string" && REVIEW_KIND_OF_SKILL[s]) return { kind: REVIEW_KIND_OF_SKILL[s]!, skill: s };
  }
  return null;
}

/** 给律师的附件（起草说明、核对清单、对照表等）：复核时排在正文之后。 */
const ATTACHMENT_NAME = /起草说明|核对清单|对照表|待定事项|待确认事项|修改说明|修改对照|说明表|附件|证据目录|清单/;

/**
 * 复核对象：本任务登记的全部 Word 文书与表格附件（每个文件名取最新一版），按主次排好——主交付物（方法定的那一份）在前，
 * 其次是 Word 正文、表格（以表格为主交付物的方法表格在前），起草说明、核对清单一类附件在后；字数按主次分配见 reviewMessages。
 * 修改文书任务取清洁稿与修改对照表，并按清洁稿登记的原件做段落差异。整理审查要点的任务取本任务存下的审查要点草稿。
 * 纯查询 + 读成果块。
 */
/** 网页成果转纯文字（复核用）：去脚本与样式，块级元素换行、表格单元格用制表符隔开，保留 SVG 里的文字（图表标签与金额）。 */
export function htmlPlainText(html: string): string {
  return html
    .replace(/<(script|style|noscript|template)\b[\s\S]*?<\/\1>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<br\s*\/?>|<\/(?:p|div|tr|li|h[1-6]|section|article|header|footer|table|caption|figure|figcaption|text|title|dt|dd)>/gi, "\n")
    .replace(/<\/t[dh]>/gi, "\t")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, "&")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function reviewTargets(deps: Pick<ExecutorDeps, "db" | "blobs">, runId: string, matterId: string, kind: ReviewKind, primary: string | null = null): { docs: ReviewDoc[]; diff: string[]; title: string; inventory: string[]; reply: string; sources: string[]; unlearned: string[] } | null {
  if (kind === "rules") return rulesReviewTarget(deps, runId, matterId);
  const rows = deps.db.all<{ filename: string; storage_uri: string; manifest: string | null; created_at: string; kind: string }>(
    `SELECT filename, storage_uri, manifest, created_at, kind FROM artifact_versions WHERE run_id = ? AND matter_id = ? AND kind IN ('agent_report','revision_draft','revision_clean') AND lower(filename) LIKE '%.docx' AND ${LIVE_ARTIFACT} ORDER BY created_at, version`,
    [runId, matterId],
  );
  const latest = new Map<string, (typeof rows)[number]>();
  for (const r of rows) latest.set(r.filename, r);
  let picked = [...latest.values()];
  let diff: string[] = [];
  /**
   * 源自律师上传原件的文书（修订稿、清洁稿、对外版、修改对照表）对应的每一份原件全文（正文、表格、页眉页脚、脚注、批注与文件名）：
   * 复核前完整识别一遍，原件里的姓名一定进事项代号表，复核请求才能“只换已知名单”（见 runReviewStage）。
   * 安全评审 H2：原先只有“修改文书”类、只取最后一份清洁稿的原件，读原件失败还静默吞掉——审合同出了修订稿的任务，原件页眉里的姓名以明文进了复核请求。
   * 找不到原件（manifest 没写、原件读不到）的文书列进 unlearned：这些文书整段完整识别，不走“只换已知名单”。
   */
  const sources: string[] = [];
  const unlearned: string[] = [];
  const srcIdOf = (manifest: string | null): string => {
    try {
      const v = JSON.parse(manifest ?? "{}")?.source_document_version_id;
      return typeof v === "string" ? v : "";
    } catch {
      return "";
    }
  };
  const fromSource = (r: (typeof rows)[number]) => r.kind === "revision_draft" || r.kind === "revision_clean" || /"tool":"docx\.revise"/.test(r.manifest ?? "") || !!srcIdOf(r.manifest);
  const sourceText = new Map<string, string[] | null>();
  for (const r of latest.values()) {
    if (!fromSource(r)) continue;
    const id = srcIdOf(r.manifest);
    if (id && !sourceText.has(id)) sourceText.set(id, sourceDocumentTexts(deps.db, deps.blobs, matterId, id));
    const texts = id ? sourceText.get(id) : null;
    if (!texts) unlearned.push(r.filename);
  }
  for (const texts of sourceText.values()) if (texts) sources.push(...texts);
  // 第 76 批 L 真实回归（L-cr3 复核误报“原合同编号全部脱落”）：原来只有“修改文书”（revise）剔除修订稿、改看清洁稿。审合同（D-178 拆两段后
  // 同样交修订稿 / 清洁稿 / 对外版）的修订稿走 reportText 进复核全文，Word 自动编号（第一条、1.1）不在其中——复核人拿它对照带编号的原件，
  // 判成“编号全部脱落”，修改轮为此空转。现在只要交了清洁稿就一样：修订稿不进全文（只在清单里写痕迹概况），正文看带自动编号的清洁稿
  // V55 G0③：任务不再出清洁稿。复核人要看的“修订后全文”由系统在内存里把修订稿接受全部修改得到（不登记、不落盘）；旧任务已有清洁稿的照旧用它
  const derived = new Map<string, Buffer>();
  if (!picked.some((r) => /（清洁稿）\.docx$/i.test(r.filename))) {
    for (const r of [...picked]) {
      if (r.kind !== "revision_draft" || !/（修订稿）\.docx$/i.test(r.filename)) continue;
      try {
        const name = r.filename.replace(/（修订稿）\.docx$/i, "（修订后全文）.docx");
        derived.set(name, sanitizeDocx(deps.blobs.read(r.storage_uri)).docx);
        picked.push({ ...r, filename: name });
      } catch {
        /* 派生不出来的按修订稿本身复核 */
      }
    }
  }
  const bytesOf = (r: { filename: string; storage_uri: string }): Buffer => derived.get(r.filename) ?? deps.blobs.read(r.storage_uri);
  const cleanDraft = picked.filter((r) => /（(?:清洁稿|修订后全文)）\.docx$/i.test(r.filename)).at(-1);
  if (kind === "revise" || cleanDraft) {
    const clean = cleanDraft;
    picked = picked.filter((r) => !/（修订稿(?:·对外版)?）\.docx$/i.test(r.filename));
    if (clean) {
      const srcId = (() => {
        try {
          return String(JSON.parse(clean.manifest ?? "{}")?.source_document_version_id ?? "");
        } catch {
          return "";
        }
      })();
      const src = srcId ? deps.db.get<{ storage_uri: string }>(`SELECT storage_uri FROM document_versions WHERE document_version_id = ? AND matter_id = ?`, [srcId, matterId]) : undefined;
      if (src) {
        try {
          diff = revisionDiff(deps.blobs.read(src.storage_uri), bytesOf(clean));
        } catch {
          diff = [];
        }
      }
    }
  }
  // 表格附件（V16 第 41 批：m29 发给对方董秘的资料清单、m26 计算表原先不在复核范围）：系统按事实生成的事实时间线不复核
  const tableRows = deps.db.all<{ filename: string; storage_uri: string; manifest: string | null }>(
    `SELECT filename, storage_uri, manifest FROM artifact_versions WHERE run_id = ? AND matter_id = ? AND kind = 'agent_table' AND lower(filename) LIKE '%.xlsx' AND ${LIVE_ARTIFACT} ORDER BY created_at, version`,
    [runId, matterId],
  );
  const latestTable = new Map<string, (typeof tableRows)[number]>();
  for (const r of tableRows) latestTable.set(r.filename, r);
  const tables = [...latestTable.values()].filter((r) => !(r.manifest ?? "").includes('"system_generated":true'));
  // 网页成果（第 79 批 T3 盲评，D-394）：诉讼全景等 .html 原先不在复核范围——复核与修改轮只看 Word/Excel，修改后网页仍是首轮口径
  // （“已结”标错、待付款漏计、判决写成“和解”），三份文件互相矛盾。按同一文件名取最新一版，按纯文字（含图表的 SVG 文字）交复核与回看
  const pageRows = deps.db.all<{ filename: string; storage_uri: string }>(
    `SELECT filename, storage_uri FROM artifact_versions WHERE run_id = ? AND matter_id = ? AND kind = 'a1_workspace_file' AND lower(filename) LIKE '%.html' AND ${LIVE_ARTIFACT} ORDER BY created_at, version`,
    [runId, matterId],
  );
  const latestPage = new Map<string, (typeof pageRows)[number]>();
  for (const r of pageRows) latestPage.set(r.filename, r);
  const pages = [...latestPage.values()];
  if (picked.length === 0 && tables.length === 0) return null;
  // 主次：方法定的主交付物 → 正文（以表格为主的方法表格在前）→ 附件；同一档按生成先后
  // 方法前言里的名字带“（草稿）”，成果文件名不带（V55 m07：答辩状从没认成主文书，复核意见挂在先生成的《管辖权异议申请书》名下）
  const stem = (primary ?? "").replace(/\.(docx|xlsx)$/i, "").replace(/（[^）]*）$/, "").replace(/[《》]/g, "").trim();
  const rank = (filename: string, isTable: boolean): number => {
    if (stem && filename.includes(stem)) return 0;
    if (ATTACHMENT_NAME.test(filename.replace(/\.(docx|xlsx)$/i, ""))) return 3;
    return isTable === (kind === "table") ? 1 : 2;
  };
  const ordered = [...picked.map((r) => ({ r, isTable: false })), ...tables.map((r) => ({ r, isTable: true }))]
    .map((x, i) => ({ ...x, i, rank: /（(?:清洁稿|修订后全文)）\.docx$/i.test(x.r.filename) ? -1 : rank(x.r.filename, x.isTable) }))
    .sort((a, b) => a.rank - b.rank || a.i - b.i);
  const docs = ordered.map(({ r, isTable }) => {
    if (isTable) {
      let text = "";
      try {
        text = workbookText(deps.blobs.read(r.storage_uri));
      } catch {
        text = "";
      }
      return { filename: r.filename, text };
    }
    const buf = bytesOf(r);
    let text = "";
    try {
      // 合同类文书（修订后全文；派生不出时留下的修订稿）带自动编号写出，其余按标题与段落
      text = /（(?:清洁稿|修订后全文|修订稿(?:·对外版)?)）\.docx$/i.test(r.filename) ? [...headerFooterText(buf), ...labeledTextWithRows(buf)].join("\n") : reportText(buf);
    } catch {
      text = "";
    }
    if (!text.trim()) {
      try {
        text = labeledTextWithRows(buf).join("\n");
      } catch {}
    }
    return { filename: r.filename, text };
  });
  for (const r of pages) {
    let text = "";
    try {
      text = htmlPlainText(deps.blobs.read(r.storage_uri).toString("utf8"));
    } catch {
      text = "";
    }
    if (text.trim()) docs.push({ filename: r.filename, text });
  }
  const main = ordered[0]!.r;
  // 本任务交出的全部文件与助手的最终答复（V13 W2：复核人没看到修订稿与答复，误报“没交修订稿”“其他问题没列给律师”）
  // 修订稿只给复核人一行“痕迹概况”（V14 第 39 批，基线走查 B 独立评分：复核人只看清洁稿，看不到修订作者是 AI 标签、带着内部批注，
  // 律师说“修订稿要能直接发回对方”时没法发现）：修订处数、修订作者、批注条数
  const redlineNote = (filename: string): string => {
    const r = latest.get(filename);
    if (!r || !/（修订稿(?:·对外版)?）\.docx$/i.test(filename)) return "";
    try {
      const files = readZipEntries(deps.blobs.read(r.storage_uri));
      const xml = [...files.entries()].filter(([n]) => /^word\/(?:document|header\d*|footer\d*)\.xml$/.test(n)).map(([, d]) => d.toString("utf8")).join("");
      const authors = [...new Set([...xml.matchAll(/<w:(?:ins|del)\b[^>]*\sw:author="([^"]*)"/g)].map((m) => m[1]))];
      const marks = (xml.match(/<w:(?:ins|del)\b/g) ?? []).length;
      // 批注按作者分开数（V16 第 41 批真实任务 D1：清单只写“批注 1 条”，复核人把对外版保留的对方批注判成“必须全部删除”）
      const unescape = (v: string) => v.replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
      const commentAuthors = [...(files.get("word/comments.xml")?.toString("utf8") ?? "").matchAll(/<w:comment\b([^>]*)>/g)].map((m) => unescape(/\sw:author="([^"]*)"/.exec(m[1]!)?.[1] ?? ""));
      const ours = commentAuthors.filter((a) => a === AI_REVISION_AUTHOR).length;
      const theirs = commentAuthors.filter((a) => a !== AI_REVISION_AUTHOR);
      const theirsAuthors = [...new Set(theirs.map((a) => a || "未署名"))];
      const commentPart = `本产品写的批注 ${ours} 条；原件原有的批注 ${theirs.length} 条${theirs.length > 0 ? `（作者：${theirsAuthors.join("、")}）` : ""}`;
      // 第 76 批第四轮重跑 L-cr4：复核人把对外版修订作者“律师审定（Kimi Work 辅助起草）”判为必须改，修改轮的工具改不了它
      // （作者取自本所“修订署名”设置，V9.4 拍板），回看判未落实，任务只能部分完成；评分人同样指出两条规则冲突。
      // 作者怎么写由律师在设置里定：告诉复核人这一点，有意见写成给律师的建议，不列必须改
      const external = /（修订稿·对外版）\.docx$/i.test(filename)
        ? "；对外版按设计只去掉本产品写的批注，原件原有的批注保留，不算遗漏；修订作者取自本所“修订署名”设置（律师在设置里改，修改轮的工具改不了），认为不妥的列“建议改”并写明请律师在设置里改，不列“必须改”"
        : "";
      return `（修订标记 ${marks} 处；修订作者：${authors.join("、") || "无"}；${commentPart}${external}）`;
    } catch {
      return "";
    }
  };
  const inventory = [
    ...new Set(
      deps.db
        .all<{ filename: string }>(`SELECT filename FROM artifact_versions WHERE run_id = ? AND matter_id = ? AND kind IN ('agent_report','revision_draft','revision_clean','agent_table','a1_workspace_file') AND ${LIVE_ARTIFACT} ORDER BY created_at`, [runId, matterId])
        .map((r) => r.filename),
    ),
  ].map((f) => `${f}${redlineNote(f)}`);
  return { docs: docs.filter((d) => d.text.trim().length > 0), diff, title: main.filename.replace(/\.(docx|xlsx)$/i, ""), inventory, reply: finalReply(deps, runId, matterId), sources, unlearned };
}

/** 助手给律师的最终答复（最新一版）。 */
function finalReply(deps: Pick<ExecutorDeps, "db" | "blobs">, runId: string, matterId: string): string {
  const replyRow = deps.db.get<{ storage_uri: string }>(`SELECT storage_uri FROM artifact_versions WHERE run_id = ? AND matter_id = ? AND kind IN ('a1_agent_draft','a1_agent_draft_partial') AND ${LIVE_ARTIFACT} ORDER BY created_at DESC, version DESC LIMIT 1`, [runId, matterId]);
  try {
    return replyRow ? deps.blobs.read(replyRow.storage_uri).toString("utf8") : "";
  } catch {
    return "";
  }
}

/**
 * 整理审查要点的复核对象（V16 第 41 批：E5、m41、m44 的主交付物是存进事项的审查要点草稿，不是文件，原先没有复核）：
 * 本任务最近一次 rules.propose 存下的草稿（代号形态），逐条写成一行。没有草稿时不复核。
 */
function rulesReviewTarget(deps: Pick<ExecutorDeps, "db" | "blobs">, runId: string, matterId: string): { docs: ReviewDoc[]; diff: string[]; title: string; inventory: string[]; reply: string; sources: string[]; unlearned: string[] } | null {
  const row = deps.db.get<{ title: string; rules: string }>(`SELECT title, rules FROM matter_review_rules WHERE run_id = ? AND matter_id = ? AND status = 'draft' ORDER BY created_at DESC LIMIT 1`, [runId, matterId]);
  if (!row) return null;
  let rules: { no?: unknown; topic?: unknown; standard?: unknown; fallback?: unknown; red_line?: unknown }[] = [];
  try {
    rules = JSON.parse(row.rules);
  } catch {
    rules = [];
  }
  if (!Array.isArray(rules) || rules.length === 0) return null;
  const text = rules.map((r, i) => `要点 ${Number(r.no) || i + 1}｜${String(r.topic ?? "")}｜我方标准：${String(r.standard ?? "")}｜可退让：${r.fallback ? String(r.fallback) : "（未写）"}｜不可谈：${r.red_line ? String(r.red_line) : "（未写）"}`).join("\n");
  const title = `审查要点草稿《${row.title}》`;
  // 同一任务写进工作区的说明文件（《使用说明》等，文本类）一并交给复核人与回看（第 57 批全量验收：修改轮把“不可谈的让步须经总经理书面批准”
  // 写进了《使用说明》，回看看不到这份文件，判“未落实”，一份已经改好的要点草稿被记成部分完成）
  const noteRows = deps.db.all<{ filename: string; storage_uri: string }>(
    `SELECT filename, storage_uri FROM artifact_versions WHERE run_id = ? AND matter_id = ? AND kind = 'a1_workspace_file' AND (lower(filename) LIKE '%.md' OR lower(filename) LIKE '%.txt') AND ${LIVE_ARTIFACT} ORDER BY created_at, version`,
    [runId, matterId],
  );
  const latestNote = new Map<string, (typeof noteRows)[number]>();
  for (const r of noteRows) latestNote.set(r.filename, r);
  const notes: ReviewDoc[] = [];
  for (const r of [...latestNote.values()].slice(0, 4)) {
    try {
      const t = deps.blobs.read(r.storage_uri).toString("utf8").slice(0, 20_000);
      if (t.trim()) notes.push({ filename: r.filename, text: t });
    } catch {
      // 读不出的说明文件不参与复核
    }
  }
  return { docs: [{ filename: title, text }, ...notes], diff: [], title, inventory: [`${title}（共 ${rules.length} 条，存在事项的审查要点草稿里，律师审定启用前不生效）`, ...notes.map((n) => n.filename)], reply: finalReply(deps, runId, matterId), sources: [], unlearned: [] };
}

/** 法条原文一节（分析截止日格式不对时按今天取版本；查库出错不影响复核，只是不附原文）。 */
export function reviewLawLines(lawdb: Lawdb, refs: Readonly<ReturnType<typeof lawRefsIn>>, asOf: string): string[] {
  if (refs.length === 0) return [];
  try {
    return lawExcerptLines(lawdb, refs, /^\d{4}-\d{2}-\d{2}$/.test(asOf) ? asOf : localToday());
  } catch {
    return [];
  }
}

/** 文书引过哪些条、引到的司法解释里还有哪些条没引。查库出错的当作没有，不影响复核。 */
export function citedOf(lawdb: Lawdb, refs: Readonly<ReturnType<typeof lawRefsIn>>, asOf: string): { labels?: Set<string>; siblings: string[] } {
  try {
    return { labels: citedLabels(lawdb, refs), siblings: siblingLines(lawdb, refs, /^\d{4}-\d{2}-\d{2}$/.test(asOf) ? asOf : localToday()) };
  } catch {
    return { siblings: [] };
  }
}

/**
 * 修改轮附上现稿全文（D-472）：长任务到了修改这一步，会话上下文可能刚好自动压缩，助手手上没有正文就会整份重写。
 * 每份 Word 取最新一版的原文（改稿的锚点要逐字照抄），合计四万字以内；放不下的不附、只写明。
 */
export function currentDraftText(deps: Pick<ExecutorDeps, "db" | "blobs">, runId: string, matterId: string): string {
  let left = 40_000;
  const parts: string[] = [];
  for (const t of fixTargetsOf(deps.db, runId, matterId).filter((x) => x.kind === "docx")) {
    try {
      const row = deps.db.get<{ storage_uri: string }>(`SELECT storage_uri FROM artifact_versions WHERE artifact_version_id = ?`, [t.artifact_version_id])!;
      const text = docxParagraphs(deps.blobs.read(row.storage_uri)).join("\n");
      if (text.length > left) continue;
      left -= text.length;
      parts.push(`--- 《${t.filename}》最新版 ---\n${text}`);
    } catch {}
  }
  return parts.length > 0 ? `\n\n【现稿全文】下面是要改的 Word 文书最新一版的原文，锚点从这里逐字照抄。只改意见点到的地方，其余一个字不动；不要凭印象整份重写——重写会丢掉律师要求写的话，丢得多的系统不收。\n${parts.join("\n\n")}` : "";
}

/** 修改轮要改的文件：本任务已生成的 Word 文书与表格，每个文件名取最新一版（给出成果编号，不靠会话记忆找文件）。 */
export function fixTargetsOf(db: KernelDb, runId: string, matterId: string): FixTarget[] {
  const rows = db.all<{ artifact_version_id: string; filename: string; kind: string; manifest: string | null }>(
    `SELECT artifact_version_id, filename, kind, manifest FROM artifact_versions WHERE run_id = ? AND matter_id = ? AND (kind IN ('agent_report','agent_table') OR (kind = 'a1_workspace_file' AND lower(filename) LIKE '%.html')) AND ${LIVE_ARTIFACT} ORDER BY created_at, version`,
    [runId, matterId],
  );
  const latest = new Map<string, FixTarget>();
  for (const r of rows) {
    // 修改对照表是 docx.revise 按实际写入的修改生成的，docx.edit_draft 不改它（V16 第 41 批分段复验二：清单里写“用 docx.edit_draft”，被工具拒绝）
    if (r.kind === "agent_report" && /"tool"\s*:\s*"docx\.revise"/.test(r.manifest ?? "")) continue;
    const k = r.kind === "a1_workspace_file" ? "html" : r.kind === "agent_table" ? (/\.xlsx$/i.test(r.filename) ? "xlsx" : null) : /\.docx$/i.test(r.filename) ? "docx" : null;
    if (k) latest.set(r.filename, { filename: r.filename, artifact_version_id: r.artifact_version_id, kind: k });
  }
  return [...latest.values()];
}

/**
 * 最终答复登记前去掉本机路径链接（V16 第 41 批真实任务：答复里有“sandbox:/private/tmp/…/outputs/管辖与时效核查表.xlsx”，
 * 律师点不开，还露出本机目录）：换成“《文件名》（见本任务的成果）”。工作区文件原样登记。主任务与修改轮共用。
 */
export function replyWithoutLocalPaths(kind: string, buf: Buffer): Buffer {
  if (kind === "workspace_file") return buf;
  const text = buf.toString("utf8");
  const cleaned = scrubLocalPaths(text);
  return cleaned === text ? buf : Buffer.from(cleaned, "utf8");
}

/** 修改轮开始（review.fix_started）之后新登记的交付件：Word 文书、修订稿、清洁稿、表格（版本数与文件名）。 */
export function revisedSinceFix(db: KernelDb, runId: string, matterId: string): { versions: number; filenames: string[] } {
  const fixFrom = db.get<{ created_at: string }>(`SELECT created_at FROM run_events WHERE run_id = ? AND type = 'review.fix_started' ORDER BY event_id DESC LIMIT 1`, [runId])?.created_at;
  if (!fixFrom) return { versions: 0, filenames: [] };
  const rows = db.all<{ filename: string }>(
    `SELECT filename FROM artifact_versions WHERE run_id = ? AND matter_id = ? AND created_at >= ? AND (kind IN ('agent_report','revision_draft','revision_clean','agent_table') OR (kind = 'a1_workspace_file' AND lower(filename) LIKE '%.html')) AND ${LIVE_ARTIFACT} ORDER BY created_at`,
    [runId, matterId, fixFrom],
  );
  // 整理审查要点：修改轮重交的是审查要点草稿（存进事项，不是文件）
  const rules = db.all<{ title: string }>(`SELECT title FROM matter_review_rules WHERE run_id = ? AND matter_id = ? AND created_at >= ?`, [runId, matterId, fixFrom]);
  return { versions: rows.length + rules.length, filenames: [...new Set([...rows.map((r) => r.filename), ...rules.map((r) => `审查要点草稿《${r.title}》`)])] };
}
