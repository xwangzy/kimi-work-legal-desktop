/**
 * 思考用中文（V57 D-695）。
 *
 * 思考原文逐字给律师看，英文等于没给看。只靠写要求，同一个首轮请求发几十次，约一半是英文（写在系统提示、任务开头、末尾都一样），
 * 首轮一旦是英文，后面每一步跟着英文。所以给思考起个中文的头，让模型接着写：同一请求 12 次全是中文。
 *
 * 每次接到新的话（最后一条是用户的）都给；中途只在上一步的思考不是中文时给。开头是一句固定的话，不含事项内容；
 * 它要补回返回的思考里（LeadSplicer），律师看到的、下一轮带回给模型的，才是完整的一段。
 *
 * 同一段对话里不重复用同一句：对话里已有一段这样起头的思考时，模型会照着把那一段从头抄一遍
 * （真实任务里一段 455 字的思考抄了 12 次、一段 6,127 字的抄了 3 次；同一请求试 4 次抄 4 次，换一句就不抄）。
 */
import type { EgressPurpose } from "@zr-legal/firm-trust/purposes";

/** 只有这几种用途的思考会给律师看；复核、读材料、学习这些后台调用不加，免得动到它们的输出。 */
export const SHOWN_USES: ReadonlySet<EgressPurpose> = new Set<EgressPurpose>(["task", "edit", "qa"]);

export const THINK_LEAD = "先看这一步要做什么：";
/** 后面再要给开头时，按次序取还没用过的一句；都用过就不给了。 */
export const THINK_LEADS: readonly string[] = [THINK_LEAD, "接着往下做，", "看完刚才的结果，", "对照要求再想一遍，", "手头这一步，", "继续，", "先核对一下，", "把剩下的理一理，", "回到律师的要求，", "这一步做完之后，", "再看还差什么，", "往下走，"];

/**
 * 是不是用中文想的。看英文单词多不多，不看汉字占几成：真实的英文思考引了大段中文材料，汉字也能占到三成七；
 * 中文思考里算式、参数多的，汉字不到两成。工具名、参数名（带下划线、数字的）不算英文单词。
 */
export function mostlyChinese(s: string): boolean {
  const words = s.match(/(?<![\w-])[A-Za-z]{2,}(?![\w-])/g)?.length ?? 0;
  return words * 5 <= (s.match(/[\u4e00-\u9fff]/g)?.length ?? 0);
}

/** 这次给哪一句开头；null 为不给。 */
export function leadFor(body: Record<string, unknown>): string | null {
  if (!wantsLead(body)) return null;
  const said = (body.messages as any[]).flatMap((m) => (m?.role === "assistant" && typeof m.reasoning_content === "string" ? [m.reasoning_content.trimStart() as string] : []));
  return THINK_LEADS.find((l) => !said.some((s) => s.startsWith(l))) ?? null;
}

/** 要不要给开头。只对流式的请求；指定了输出格式的不给（上游不许两样一起用），末尾已经有预填的不动。 */
export function wantsLead(body: Record<string, unknown>): boolean {
  if (body.stream !== true || body.response_format !== undefined) return false;
  const ms = body.messages;
  if (!Array.isArray(ms) || ms.length === 0) return false;
  const last = ms[ms.length - 1] as { role?: unknown } | null;
  if (last?.role === "user") return true;
  if (last?.role !== "tool") return false;
  const said = ms.findLast((m: any) => m?.role === "assistant" && typeof m.reasoning_content === "string" && m.reasoning_content.length > 40) as { reasoning_content: string } | undefined;
  return !!said && !mostlyChinese(said.reasoning_content);
}

export const withLead = <T extends Record<string, unknown>>(body: T, lead: string): T => ({
  ...body,
  messages: [...(body.messages as unknown[]), { role: "assistant", content: "", reasoning_content: lead, partial: true }],
});

const REASONING = /"reasoning_content"\s*:\s*"(?!")/;
const ANSWERED = /"(?:content|arguments)"\s*:\s*"(?!")|"tool_calls"\s*:\s*\[\s*\{/;

/** 把开头补在返回的第一段思考前面。先按行攒着找，找到（或模型没有思考、直接作答）之后原样转发。 */
export class LeadSplicer {
  private carry: Buffer = Buffer.alloc(0);
  private done = false;
  private readonly lead: string;
  constructor(lead: string) {
    this.lead = lead;
  }

  feed(chunk: Uint8Array): Buffer {
    if (this.done) return Buffer.from(chunk);
    const all = Buffer.concat([this.carry, chunk]);
    const at = all.lastIndexOf(0x0a) + 1;
    this.carry = Buffer.from(all.subarray(at));
    const lines = all.subarray(0, at).toString("utf8");
    const m = REASONING.exec(lines);
    const a = ANSWERED.exec(lines);
    if (!m && !a) return Buffer.from(lines);
    this.done = true;
    const rest = this.carry;
    this.carry = Buffer.alloc(0);
    if (!m || (a && a.index < m.index)) return Buffer.concat([all.subarray(0, at), rest]);
    const cut = m.index + m[0].length;
    return Buffer.concat([Buffer.from(lines.slice(0, cut) + this.lead + lines.slice(cut)), rest]);
  }

  /** 流结束时还攒着的半行。 */
  end(): Buffer {
    const rest = this.carry;
    this.carry = Buffer.alloc(0);
    return rest;
  }
}
