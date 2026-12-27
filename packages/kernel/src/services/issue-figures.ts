/**
 * 改稿时换了金额，争点页的论点还写着旧数（V56 第九轮界面评审 T8）：律师按新基数改了稿，再点“确认并开始写”，带进去的是旧论点。
 * 不替他改，在那条论点旁写明“稿子第 4 版已经改成多少”，点一下一起改。
 * 认法和“正文改了、附表没改”同一套（staleAmounts）：只认同一笔钱、一句里能一一对上的；对不上的不提。
 */
import type { BlobStore } from "../blobs.ts";
import type { KernelDb } from "../db.ts";
import { LIVE_ARTIFACT } from "./attempt-supersede.ts";
import { withFileVersions } from "./artifact-lineage.ts";
import type { IssueView } from "./matter-record.ts";
import { changedFigures, docxParagraphs, staleAmounts, type ChangedFigure } from "./rewrite-check.ts";

export interface MovedFigure {
  /** 论点里写的旧数（原样）与稿子里现在的数 */
  was: string;
  now: string;
  title: string;
  version: number;
  /** 改完以后这条论点的整句：点之前先看得到 */
  after: string;
}
/** “对方认可的 50,000 元”“被告主张 5 万元”：写的是对方的数，我方改稿不跟着动 */
const THEIRS = /(?:对方[^，。；、]{0,8}(?:认|同意|主张|诉请|请求|确认|提出|回函)|(?:被告|原告|被申请人|申请人|被上诉人|上诉人|被答辩人|答辩人|买方|卖方|承租人|出租人|公司)[^，。；、]{0,8}(?:认可|承认|自认|同意|只认|仅认))[^，。；]{0,10}$/;
/**
 * 一份稿子相邻几版之间改了哪些金额：文件按内容存、不会变，算过一次就记着（只在内存里，每个库最多记 80 对）。
 * 争点页、任务页一次会来取两三回，原来每回都把最近 6 版重新读一遍，长稿子要几百毫秒，还卡着别的请求。
 */
interface Diff { now: string; changed: ChangedFigure[] }
const seen = new WeakMap<BlobStore, Map<string, Diff>>();
function diffOf(blobs: BlobStore, uris: readonly string[]): Diff {
  const mine = seen.get(blobs) ?? new Map<string, Diff>();
  seen.set(blobs, mine);
  const key = uris.join("|");
  const had = mine.get(key);
  if (had) return had;
  const now = docxParagraphs(blobs.read(uris.at(-1)!));
  const d = { now: now.join("\n"), changed: uris.slice(0, -1).flatMap((u) => changedFigures(docxParagraphs(blobs.read(u)), now)) };
  if (mine.size >= 80) mine.delete(mine.keys().next().value!);
  mine.set(key, d);
  return d;
}

const AMOUNT = /\d[\d,，]*(?:\.\d+)?\s*(?:万|亿)?\s*元/;

export function movedFigures(deps: { db: KernelDb; blobs: BlobStore }, matterId: string, issues: readonly IssueView[]): Map<string, MovedFigure[]> {
  const out = new Map<string, MovedFigure[]>();
  const rows = issues.filter((i) => i.type === "ours" && AMOUNT.test(i.text));
  if (rows.length === 0) return out;
  try {
    const files = deps.db.all<{ artifact_version_id: string; kind: string; audience: string; lineage: string | null; filename: string; storage_uri: string; version: number }>(
      `SELECT artifact_version_id, kind, audience, lineage, filename, storage_uri, version FROM artifact_versions WHERE matter_id = ? AND kind = 'agent_report' AND lower(filename) LIKE '%.docx' AND ${LIVE_ARTIFACT} ORDER BY filename, created_at, version`,
      [matterId],
    );
    const byName = new Map<string, typeof files>();
    for (const f of files) byName.set(f.filename, [...(byName.get(f.filename) ?? []), f]);
    for (const [filename, vs] of byName) {
      if (vs.length < 2) continue;
      const last = vs.at(-1)!;
      const { now: text, changed } = diffOf(deps.blobs, vs.slice(-6).map((v) => v.storage_uri));
      if (changed.length === 0) continue;
      for (const x of staleAmounts([{ filename, changed }], [{ filename, text }, ...rows.map((i) => ({ filename: i.issue_id, text: i.text }))])) {
        const issue = rows.find((i) => i.issue_id === x.filename);
        const said = issue && x.now ? writtenAs(issue.text, x.old) : null;
        if (!issue || !said || THEIRS.test(issue.text.slice(0, issue.text.indexOf(said)))) continue;
        const have = out.get(x.filename) ?? [];
        if (have.some((h) => h.was === said)) continue;
        const now = likeWritten(x.now!, said);
        const after = (have.at(-1)?.after ?? issue.text).split(said).join(now);
        out.set(x.filename, [...have.map((h) => ({ ...h, after })), { was: said, now, after, title: filename.replace(/\.docx$/i, ""), version: withFileVersions(deps.db, matterId, [last])[0]!.version }]);
      }
    }
  } catch {
    return out;
  }
  return out;
}

/** 新数照旧数的写法：有没有千分位、“元”前空不空格。 */
function likeWritten(now: string, was: string): string {
  const [int, dec] = now.replace(/[,，\s元]/g, "").split(".") as [string, string | undefined];
  const n = /[,，]/.test(was) || int.length > 4 ? int.replace(/\B(?=(\d{3})+$)/g, ",") : int;
  return `${n}${dec ? `.${dec.padEnd(/\.\d\d(?!\d)/.test(was) ? 2 : dec.length, "0")}` : ""}${/\s元$/.test(was) ? " " : ""}元`;
}

/** 这个数在论点里是怎么写的（“22,365.52 元”“22365.52元”）。 */
function writtenAs(text: string, old: string): string | null {
  const want = old.replace(/[,，\s元]/g, "");
  return [...text.matchAll(new RegExp(AMOUNT.source, "g"))].map((m) => m[0]).find((t) => Number(t.replace(/[,，\s元]/g, "")) === Number(want)) ?? null;
}
