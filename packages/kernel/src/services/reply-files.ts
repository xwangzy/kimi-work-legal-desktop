/**
 * 答复里说“《……》已生成”，成果里却没有这一份（V56 第八轮界面评审 S5，D-620）：直接答只算不出文件，助手照样写“计算明细表已生成”，
 * 律师会去找，下一件任务也跟着引用。算的工具已写明这次没有文件；这里在收尾时再对一遍，对不上的列进“要你核对的”。
 */
import type { BlobStore } from "../blobs.ts";
import type { KernelDb } from "../db.ts";

const FILE_NAME = /(?:表|清单|目录|明细|时间线|书|状|函|稿|意见|报告|备忘录|说明|提纲|协议|合同)$/;
const SAID = /《([^》\n]{3,80})》((?:计算|测算)?(?:表|文件|文书)?(?:[（(](?:Word|Excel|docx|xlsx)[^）)]{0,20}[）)])?)[^。；;\n《]{0,8}?(?:已经?|均已)(?:另行|一并|同步)?(?:生成|写好|做好|交出|出好|登记|导出)/g;
const bare = (s: string): string => s.replace(/\.(?:docx|xlsx|md|pdf|html)$/i, "").replace(/〔[^〕]*〕/g, "").replace(/[^一-龥A-Za-z0-9]/g, "");

/** 答复里说已经生成、却不在 names 里的文件名（至多三个）。名称按去掉代号、标点后比。纯函数。 */
export function ghostFiles(reply: string, names: readonly string[]): string[] {
  const have = names.map(bare).filter(Boolean);
  const out: string[] = [];
  for (const m of reply.matchAll(SAID)) {
    const name = m[1]!.trim();
    const b = bare(name);
    if (b.length < 2 || !(FILE_NAME.test(b.replace(/\d+$/, "")) || m[2] || /明细|清单|测算|计算/.test(b))) continue;
    if (/(?:法|条例|规定|办法|解释|规则)$/.test(b)) continue;
    if (have.some((h) => h === b || h.includes(b) || b.includes(h)) || out.includes(name)) continue;
    out.push(name);
  }
  return out.slice(0, 3);
}

const IN_FILE = /(?:^|[，。；、：（(\s*])([一-龥]{2,10}(?:申请|函|通知|协议|方案)书?)(?:中|里)?(?:均|都|也)?已经?(?:安排|写明|写进|写入|载明|保留|列明|注明|提出|一并)/gm;
const THEIR_FILE = /对方|来函|贵|管理人|法院|仲裁|公司|双方|原|合同|客户|材料|补充|公告|微信|保密/;
/** 答复里说“取回申请中已安排……”，成果里却没有这份取回申请（至多两个）。名称对不上、又不是在说别人的文件才算。纯函数。 */
export function unwrittenFiles(reply: string, names: readonly string[]): string[] {
  const have = names.map(bare).filter(Boolean);
  const out: string[] = [];
  for (const m of reply.matchAll(IN_FILE)) {
    const name = m[1]!;
    const core = name.replace(/书$/, "").slice(-4);
    if (THEIR_FILE.test(name) || have.some((h) => h.includes(core)) || out.includes(name)) continue;
    out.push(name);
  }
  return out.slice(0, 2);
}

/** 这次任务的答复里提到、本事项却没有的文件：每份一句，列进“要你核对的”。读不到答复时为空。 */
export function ghostFileLines(db: KernelDb, blobs: BlobStore, runId: string, matterId: string, answerOnly: boolean): string[] {
  try {
    const r = db.get<{ storage_uri: string }>(`SELECT storage_uri FROM artifact_versions WHERE run_id = ? AND kind IN ('a1_agent_draft','a1_agent_draft_partial') ORDER BY created_at DESC, version DESC LIMIT 1`, [runId]);
    if (!r) return [];
    const names = [
      ...db.all<{ f: string }>(`SELECT DISTINCT filename AS f FROM artifact_versions WHERE matter_id = ?`, [matterId]),
      ...db.all<{ f: string }>(`SELECT DISTINCT v.filename AS f FROM document_versions v JOIN documents d ON d.document_id = v.document_id WHERE d.matter_id = ?`, [matterId]),
    ].map((x) => x.f);
    const reply = blobs.read(r.storage_uri).toString("utf8");
    return [...unwrittenFiles(reply, names).map((n) => `答复里说“${n}”里已经写了，成果里没有这份文件：还没起草，要的话接着让助手写`), ...ghostFiles(reply, names).map((n) => `答复里说《${n}》已经生成，成果里没有这份文件${answerOnly ? "：这次是直接答，不出文件，要的话再说一句“做成表”" : "，请以成果里列出的为准"}`)];
  } catch {
    return [];
  }
}
