/**
 * 各类文书正文写多长合适（V56 真实任务：意见书的方法写着“不超过一万字”，交出来三万二千字；审查意见书四万字、尽调报告五万字）。
 * 方法里写了没有用——模型写的时候不知道自己写了多少。内核数好告诉它：开工时按节分字数，分几次交的每次报累计，整份交上来超了的写明长在哪几节、先删什么。
 * 律师自己定了篇幅的，以律师的为准，这里不出声。只提醒，不截断、不拦。
 */
import type { KernelDb } from "../db.ts";
import { sectionChars } from "./version-shrink.ts";

/** 正文（不含附件、清单）的合适上限，按方法。没列的不管。 */
export const METHOD_LENGTH: Readonly<Record<string, number>> = {
  "client-advice": 12_000,
  "legal-research-memo": 12_000,
  "case-analysis": 12_000,
  "policy-review": 12_000,
  "labor-dispute": 12_000,
  "contract-review": 18_000,
  "due-diligence": 30_000,
  "defense-draft": 9_000,
  "labor-arbitration-draft": 9_000,
  "agency-statement": 10_000,
  "appeal-draft": 8_000,
  "pleading-draft": 7_000,
  "arbitration-application": 8_000,
  "hearing-outline": 9_000,
  "cross-exam-opinion": 10_000,
};
/** 超过多少才提醒：差一点的不来回改。 */
const SLACK = 1.15;
const SIDE_DOC = /清单|附件|附表|对照表|目录|明细|函|说明|要点/;
const LITIGATION: ReadonlySet<string> = new Set(["defense-draft", "labor-arbitration-draft", "agency-statement", "appeal-draft", "pleading-draft", "arbitration-application", "cross-exam-opinion", "hearing-outline"]);

/** 这个任务的正文上限；律师自己定过篇幅、没套方法或这类方法不设上限的为 null。 */
export function methodCapOf(db: KernelDb, runId: string | null | undefined): { cap: number; skill: string } | null {
  if (!runId) return null;
  try {
    const s = JSON.parse(db.get<{ s: string | null }>(`SELECT input_snapshot AS s FROM runs WHERE run_id = ?`, [runId])?.s ?? "{}") as { skill?: unknown; length_target?: unknown };
    const skill = typeof s.skill === "string" ? s.skill : "";
    return s.length_target || !METHOD_LENGTH[skill] ? null : { cap: METHOD_LENGTH[skill]!, skill };
  } catch {
    return null;
  }
}

/** 开工时的一句。 */
export function methodLengthLine(skill: string | null | undefined, lawyerSet: boolean): string {
  const cap = skill && !lawyerSet ? METHOD_LENGTH[skill] : undefined;
  if (!cap) return "";
  const how = LITIGATION.has(skill!)
    ? "同一条理由、同一组日期和金额只展开写一次，别处一句话带过；对方的主张不整段复述"
    : `动笔前先按节分好字数：事实、文件清单与声明合计不超过六分之一（约 ${Math.round(cap / 6 / 100) * 100} 字），只留结论用得到的；每一问先写结论，再写决定它的两三条理由，正反两种读法各写最强的一条；同一个条件、条文、算式只展开写一次，别处写“见第几部分”；整章替换条文、逐条审查、台账复算放进附件或表格`;
  return `【篇幅】主文书正文以 ${cap} 字以内为宜（不含附件和清单），长了读的人找不到结论。${how}。影响结论的事实、依据、请求和律师点名要写的不能为了篇幅删。\n`;
}

type Section = { heading?: unknown; level?: unknown; paragraphs?: unknown; table?: unknown };
/** 按大节数字数（小节并进它所在的大节），长的在前。 */
export function bigSections(sections: readonly Section[]): { heading: string; chars: number }[] {
  const out: { heading: string; chars: number }[] = [];
  for (const s of sections) {
    const h = String(s?.heading ?? "").trim();
    const n = sectionChars([s]);
    if (out.length === 0 || (h && !(Number(s?.level) > 1))) out.push({ heading: h || "开头", chars: n });
    else out.at(-1)!.chars += n;
  }
  return out.sort((a, b) => b.chars - a.chars);
}

/** 分几次交的，每次告诉它累计多少、还剩多少。 */
export function partLengthNote(cap: number | null, title: string, sections: readonly Section[]): string {
  if (!cap || SIDE_DOC.test(title)) return "";
  const n = sectionChars(sections);
  const left = cap - n;
  return left > 0 ? `到这里共 ${n} 字；整份以 ${cap} 字以内为宜，后面的节一共还有约 ${left} 字。` : `到这里已经 ${n} 字，超过这类文书合适的 ${cap} 字。后面的节只写结论和前面没写过的；写完的那次交之前，回头把前面重复的删短。`;
}

/** 整份交上来超了的：写明长在哪几节、先删什么。没超、是附件清单的返回 null。 */
export function methodLengthNote(cap: number | null, title: string, sections: readonly Section[]): { chars: number; limit: number; over: number; note: string } | null {
  if (!cap || SIDE_DOC.test(title)) return null;
  const chars = sectionChars(sections);
  if (chars <= cap * SLACK) return null;
  const top = bigSections(sections).slice(0, 3).map((s) => `“${s.heading.slice(0, 24)}”${s.chars} 字`);
  return {
    chars,
    limit: cap,
    over: chars - cap,
    note: `正文约 ${chars} 字，这类文书以 ${cap} 字以内为宜。最长的几节：${top.join("、")}。现在就压一遍，用同一个标题重新生成一份：先删重复的（同一事实、条件、条文、算式在几处各展开一遍的，只留一处，别处写“见第几部分”），再删和结论无关的背景与对合同原文的整段复述，成段的替换条文与逐条审查移到附件或表格。影响结论的事实、依据、数额、请求和律师点名要写的一样不能少；压到合适长度以后不用再压第二遍。`,
  };
}

/** 提不提醒压短：头两版提醒；按复核意见改稿的时候不提（那时只逐处改，不重写）。 */
export function asksToShorten(db: KernelDb, runId: string | null, filename: string): boolean {
  if (!runId) return false;
  const n = db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM artifact_versions WHERE run_id = ? AND kind = 'agent_report' AND filename = ?`, [runId, filename])?.n ?? 0;
  return n <= 2 && !db.get(`SELECT 1 AS x FROM run_events WHERE run_id = ? AND type = 'review.fix_started' LIMIT 1`, [runId]);
}
