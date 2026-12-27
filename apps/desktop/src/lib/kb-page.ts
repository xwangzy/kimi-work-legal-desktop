/** 知识条目页、开始面板、“存进知识库”共用的纯函数（V57 D-742～D-747）。 */
import type { ImportReport, KnowledgeChoice, LawRef, LawState, NoteKind, NoteSourceView, NoteStatus, NoteView, Reach, RunNote } from "../api-kb.ts";

export const KIND_TEXT: Readonly<Record<NoteKind, string>> = { rule: "规则与法条", case: "案例", practice: "办案经验", clause: "条款写法", other: "其他" };
export const KIND_OPTIONS = (Object.keys(KIND_TEXT) as NoteKind[]).map((value) => ({ value, label: KIND_TEXT[value] }));
export const STATUS_TEXT: Readonly<Record<NoteStatus, string>> = { active: "在用", doubt: "待核对", old: "不再用" };

/** 能带进哪些任务。client：来源事项的客户名；没写客户的不列这一项。 */
export function reachOptions(client: string | null, fromMatter: boolean): { value: Reach; label: string; hint: string }[] {
  if (!fromMatter) return [
    { value: "any", label: "哪个案件都能用", hint: "" },
    { value: "matter", label: "只供自己查", hint: "不带进任务" },
  ];
  return [
    ...(client ? [{ value: "client" as const, label: `只用在同一客户的事项`, hint: `${client}的案件之间` }] : []),
    { value: "matter", label: "只用在这个事项", hint: "" },
    { value: "any", label: "哪个案件都能用", hint: "里面不能有当事人名字、号码" },
  ];
}

/** 别名一行里写几个：顿号、逗号、分号隔开。 */
export const splitNames = (s: string): string[] => [...new Set(s.split(/[、，,；;\n]/).map((x) => x.trim()).filter(Boolean))].slice(0, 12);

export const lawTone = (s: LawState): "ok" | "bad" | "warn" | "none" => (s === "ok" ? "ok" : s === "changed" || s === "repealed" || s === "missing" ? "bad" : s === "newer" || s === "future" ? "warn" : "none");
export const LAW_STATE: Readonly<Record<LawState, string>> = { ok: "现行", changed: "条文变了", newer: "换过版", repealed: "已废止", future: "还没施行", missing: "没有这一条", unknown: "库里没有" };
/** 与内核 lawTrouble 同一口径 */
export const needsLook = (s: LawState): boolean => ["changed", "newer", "repealed", "missing"].includes(s);
/** 要不要重新核对，和原因。 */
export function checkWhy(v: Pick<NoteView, "note" | "laws">): string {
  const bad = v.laws.filter((l) => needsLook(l.state));
  if (bad.length > 0) return `${bad.length === 1 ? `${bad[0]!.raw}：${bad[0]!.note.replace(/。$/, "")}` : `引的 ${bad.length} 条法条有变化，点右边看各是怎么变的`}。`;
  return v.note.status === "doubt" ? "标着待核对。核过之后点“核过了”，或者直接改。" : "";
}

export interface BodyPart {
  text: string;
  /** note：双链；law：法条；case：案号 */
  to?: { kind: "note"; label: string } | { kind: "law"; law: LawRef } | { kind: "case"; key: string };
}
const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** 一段正文里哪几处点得动：双链、认得出来的法条与案号。 */
export function bodyParts(text: string, v: Pick<NoteView, "laws" | "links">): BodyPart[] {
  const laws = new Map(v.laws.flatMap((l) => [l.raw, ...(l.also ?? [])].map((r) => [r, l] as const)));
  const cases = new Map(v.links.cases.map((c) => [c.label, c.key]));
  const raws = [...laws.keys(), ...cases.keys()].filter(Boolean).sort((a, b) => b.length - a.length).map(esc);
  const re = new RegExp(["\\[\\[([^\\[\\]|#\\n]{1,120})(?:#[^\\[\\]|\\n]{0,120})?(?:\\|([^\\[\\]\\n]{1,120}))?\\]\\]", ...raws].join("|"), "g");
  const out: BodyPart[] = [];
  let at = 0;
  for (const m of text.matchAll(re)) {
    if (m.index > at) out.push({ text: text.slice(at, m.index) });
    at = m.index + m[0].length;
    const law = laws.get(m[0]);
    if (m[1] !== undefined) out.push({ text: (m[2] ?? m[1]).trim(), to: { kind: "note", label: m[1].trim() } });
    else if (law) out.push({ text: m[0], to: { kind: "law", law } });
    else out.push({ text: m[0], to: { kind: "case", key: cases.get(m[0]) ?? m[0] } });
  }
  if (at < text.length) out.push({ text: text.slice(at) });
  return out;
}

/** 从哪里来的。gone：来源事项删了或本人不在里面，不写名字。 */
export function sourceText(s: NoteSourceView | undefined): string {
  if (!s) return "";
  const at = s.matter_title ? `〈${s.matter_title}〉` : "";
  if (s.gone) return "从一个事项里存来的，那个事项你现在看不到";
  switch (s.kind) {
    case "artifact":
      return `${at}的成果${s.filename ? ` ${s.filename}` : ""}`;
    case "material":
      return `${at}的材料${s.filename ? ` ${s.filename}` : ""}`;
    case "answer":
      return at ? `${at}里 AI 的答复` : "问答里 AI 的回答";
    case "law":
      return s.law ? "本机法规库" : "法条";
    case "team":
      return `从〈${s.library ?? "知识库"}〉复制来的`;
    case "import":
      return `从文件夹导进来${s.path ? `：${s.path}` : ""}`;
    default:
      return at ? `在${at}里写的` : "自己写的";
  }
}

/** 问答、任务答复存进来时的缺省标题：取问题的第一句，太长截断。 */
export function titleFrom(s: string): string {
  const one = (s.replace(/[#*`>|[\]]/g, "").split(/[\n。？！?!；;]/).find((x) => x.trim()) ?? "").replace(/\s+/g, " ").trim();
  return [...one].length > 30 ? [...one].slice(0, 30).join("") : one;
}

export function importText(r: ImportReport): string {
  return [
    r.added > 0 ? `导进来 ${r.added} 条` : r.same > 0 ? "没有新的" : "一条也没有导进来",
    r.same > 0 ? `${r.same} 条和已有的一样，没有再存` : "",
    r.renamed.length > 0 ? `${r.renamed.length} 条重名，标题后面加了序号` : "",
    r.images > 0 ? `${r.images} 张图片没有带进来` : "",
    r.skipped.length > 0 ? `${r.skipped.length} 份没有导` : "",
  ].filter(Boolean).join("；") + "。";
}

// ── 开始面板：以前的相关知识 ──────────────────────────────────
export const NO_KNOWLEDGE: KnowledgeChoice = { use: [], ok: [] };
export const PICK_MAX = 6;
/** 勾、不勾一条。要先看过名字的（ask）勾上就算看过：名字写在同一行里。 */
export function pickNote(c: KnowledgeChoice, n: Pick<RunNote, "id" | "may">, on: boolean): KnowledgeChoice {
  const without = (l: readonly string[]): string[] => l.filter((x) => x !== n.id);
  if (!on || n.may.state === "no") return { use: without(c.use), ok: without(c.ok) };
  if (!c.use.includes(n.id) && c.use.length >= PICK_MAX) return c;
  return { use: [...without(c.use), n.id], ok: n.may.state === "ask" ? [...without(c.ok), n.id] : without(c.ok) };
}
/** 目标事项里有人不在来源事项里：写明是谁、那是哪个案件。 */
export function askWho(may: Extract<RunNote["may"], { state: "ask" }>): string {
  const who = may.members.length > 0 ? may.members.join("、") : "本事项的同事";
  return may.source_title ? `来自〈${may.source_title}〉，${who}不在那个事项里。勾上就是同意让他们看到` : `来自你现在看不到的事项。勾上，${who}会看到`;
}
/** 勾的条目写进发起请求；一条没勾就不写。 */
export const knowledgeArg = (c: KnowledgeChoice | undefined): { knowledge?: KnowledgeChoice } => (c && c.use.length > 0 ? { knowledge: c } : {});

// ── 团队与本所页：知识条目的一版 ──────────────────────────────
/** 按段列出来；给了上一版时标出新写的和去掉的。 */
export function noteRows(was: { body?: string } | null, now: { body?: string }): { text: string; mark: "same" | "new" | "gone" }[] {
  const paras = (c: { body?: string } | null): string[] => (c?.body ?? "").split(/\n+/).map((x) => x.trim()).filter(Boolean);
  const [x, y] = [paras(was), paras(now)];
  if (!was) return y.map((text) => ({ text, mark: "same" }));
  return [...y.map((text) => ({ text, mark: x.includes(text) ? ("same" as const) : ("new" as const) })), ...x.filter((t) => !y.includes(t)).map((text) => ({ text, mark: "gone" as const }))];
}
