/**
 * 全局搜索（Z3 评审 §8.2 #31）：匹配在内核里做（search.titles；余项续复核 RC-A-05、RC-B-06/07/09），这里只把结果排成三组。纯函数。
 * 任务用目标作标题（同一事项的几次任务分得清），成果标题后带“第 N 版”，副标题写所在事项与时刻。
 */
import type { api, Matter } from "../api.ts";
import { docHref } from "./doc-page.ts";
import { lawHref, shortLawLabel } from "./kb-href.ts";
import { ARTIFACT_LABELS, fileListName, fmtWhen, SCENARIO_LABELS } from "./labels.ts";
import { matterChoices } from "./matter-choices.ts";
import { SCENARIOS, scenarioOfRun } from "./scenarios.ts";
import { markPrefix, type MatterMark } from "./team-matters.ts";

const cut = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n)}…` : s);
export type SearchKind = "matter" | "run" | "deliverable" | "material" | "material_text" | "note" | "law";
export interface SearchItem {
  kind: SearchKind;
  title: string;
  sub: string;
  href: string;
  /** 材料（第 49 批）：打开事项后切到“材料”并用这个词筛选。 */
  focus?: { matterId: string; q: string };
}

/**
 * 从全局搜索跳到某事项材料页的交接（第 49 批）：只放在渲染进程内存里（同一页面上下文，换页不刷新），不用浏览器存储
 * （渲染存储门禁只许登记过的本机偏好键）。设下后 5 秒内有效：事项页首次载入时可能重挂载几次，同一事项都拿到同一个词。
 */
let held: { matterId: string; q: string; at: number } | null = null;
const HOLD_MS = 5000;
export function setMatterFocus(f: { matterId: string; q: string }, now = Date.now()): void {
  held = { matterId: f.matterId, q: f.q, at: now };
}
/** 事项页据此切到“材料”，材料搜索框据此初始化输入框；过期或别的事项为 null。 */
export function peekMatterFocus(matterId: string, now = Date.now()): string | null {
  return held && held.matterId === matterId && now - held.at < HOLD_MS ? held.q : null;
}
/** 与 peek 相同（保留名称给材料搜索框用，读的是同一份交接）。 */
export const takeMatterFocus = peekMatterFocus;

const LEGACY_SCENARIO_NAMES: Record<string, string> = { "s2.case_file": "材料整理" };

/** 给内核的标签：场景卡名（按方法模板与场景）与成果名（按种类），任务与成果也能按这些名称搜到。 */
export function searchLabels(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const c of SCENARIOS) {
    if (c.skill && !out[`skill:${c.skill}`]) out[`skill:${c.skill}`] = c.title;
    if (c.scenario !== "a1.agent_task" && !out[`scenario:${c.scenario}`]) out[`scenario:${c.scenario}`] = c.title;
  }
  // 同一流程在卡片与任务表里叫法不同（“整理案卷” / “材料整理”）：两个名字都能搜到（只用于匹配，显示由界面另算）
  for (const [k, v] of Object.entries(SCENARIO_LABELS)) {
    const cur = out[`scenario:${k}`];
    out[`scenario:${k}`] = cur && !cur.includes(v) ? `${cur} ${v}` : (cur ?? v);
  }
  // 旧叫法仍能搜到（v9.4 起任务表统一用卡片名“整理案卷”）
  for (const [k, v] of Object.entries(LEGACY_SCENARIO_NAMES)) if (!out[`scenario:${k}`]!.includes(v)) out[`scenario:${k}`] += ` ${v}`;
  for (const [k, v] of Object.entries(ARTIFACT_LABELS)) out[`kind:${k}`] = v;
  return out;
}

export function searchGroups(
  r: {
    matters: { matter_id: string; title: string; sub: string }[];
    runs: { run_id: string; matter_id: string; matter_title: string; scenario: string; skill: string | null; goal: string; title?: string | null; updated_at: string }[];
    deliverables: { artifact_version_id: string; matter_id: string; matter_title: string; kind: string; version: number; filename: string; title: string | null; created_at: string }[];
    /** 材料（第 49 批；旧内核没有）。 */
    materials?: { document_version_id: string; matter_id: string; matter_title: string; filename: string; rel_path: string | null; created_at: string }[];
    /** 材料正文（V56 P2-17）：另一次取回来的，还没到时不给。 */
    material_texts?: { document_version_id: string; matter_id: string; matter_title: string; filename: string; snippet: string; hits: number }[];
    /** 知识条目与法条（V57 D-741）：另一次取回来的 */
    notes?: { id: string; title: string; snippet: string; library?: string }[];
    laws?: { law: string; article: number; name: string; snippet: string }[];
  },
  now = Date.now(),
  /**
   * 第 73 批（D-310）：事项记号（界面按事项列表拼前缀，不改内核）。传集合 = 这些是团队共享事项（“团队共享 · ”）；
   * 传映射 = 事项编号 → 记号，负责人已把我移出的是“已移出 · ”（协调方口径）。个人空间传空集。
   */
  marks: ReadonlySet<string> | ReadonlyMap<string, MatterMark> = new Set(),
  /** 搜的词：点开正文命中时带进事项的材料搜索。 */
  q = "",
): { kind: SearchKind; items: SearchItem[] }[] {
  const markOf = (id: string): MatterMark => (marks instanceof Map ? (marks.get(id) ?? null) : (marks as ReadonlySet<string>).has(id) ? "shared" : null);
  const groups: { kind: SearchKind; items: SearchItem[] }[] = [
    { kind: "matter", items: r.matters.map((m) => ({ kind: "matter" as const, title: m.title, sub: markPrefix(m.sub, markOf(m.matter_id)), href: `/matter/${m.matter_id}` })) },
    {
      kind: "run",
      items: r.runs.map((x) => {
        const card = scenarioOfRun({ scenario: x.scenario, input_snapshot: { skill: x.skill } });
        const label = card?.title ?? SCENARIO_LABELS[x.scenario] ?? "任务";
        return { kind: "run" as const, title: x.title ? x.title : x.goal ? (card ? `${label}：${x.goal}` : x.goal) : label, sub: `${x.matter_title} · ${fmtWhen(x.updated_at, now)}`, href: `/run/${x.run_id}/${x.matter_id}` };
      }),
    },
    {
      kind: "deliverable",
      // UI 评审 19：答复摘要不拿 AI 的第一句话当标题（与成果列表同一口径 fileListName）
      items: r.deliverables.map((x) => ({ kind: "deliverable" as const, title: `${fileListName(x)} · 第 ${x.version} 版`, sub: `${x.matter_title} · ${fmtWhen(x.created_at, now)}`, href: docHref(x.artifact_version_id, x.filename) })),
    },
    {
      // 材料（第 49 批）：跨事项按文件名找，点开进该事项的“材料”并筛出这份；副标题写所在事项与在案卷文件夹里的位置
      kind: "material",
      items: (r.materials ?? []).map((x) => {
        const dir = x.rel_path && x.rel_path.includes("/") ? x.rel_path.slice(0, x.rel_path.lastIndexOf("/")) : "";
        return { kind: "material" as const, title: x.filename, sub: [x.matter_title, dir].filter(Boolean).join(" · "), href: `/matter/${x.matter_id}`, focus: { matterId: x.matter_id, q: x.filename } };
      }),
    },
    {
      // 材料正文（V56 P2-17）：点开进该事项的“材料”，用同一个词在正文里搜，片段高亮
      kind: "material_text",
      items: (r.material_texts ?? []).map((x) => ({ kind: "material_text" as const, title: x.filename, sub: `${x.matter_title} · ${x.snippet.replace(/\s+/g, " ").slice(0, 60)}`, href: `/matter/${x.matter_id}`, focus: { matterId: x.matter_id, q: q.trim() || x.filename } })),
    },
  ];
  groups.splice(
    3,
    0,
    { kind: "note", items: (r.notes ?? []).map((x) => ({ kind: "note" as const, title: x.title, sub: [x.library ? `〈${x.library}〉` : "", cut(x.snippet, 40)].filter(Boolean).join(" · "), href: `/kb/${x.id}` })) },
    { kind: "law", items: (r.laws ?? []).map((x) => ({ kind: "law" as const, title: shortLawLabel(x.name, 20), sub: cut(x.snippet, 40), href: lawHref(x.law, x.article) })) },
  );
  return groups.filter((g) => g.items.length > 0);
}

/** 还没输入时：最近动过的事项、任务各三件，点开就走（V57 界面评审 38）。 */
export function recentItems(matters: readonly RecentMatter[], runs: Awaited<ReturnType<typeof api.recentRuns>>["runs"], now = Date.now()): { kind: SearchKind; items: SearchItem[] }[] {
  const ms = matterChoices(matters, "").slice(0, 3).map((m) => ({ matter_id: m.matter_id, title: m.title, sub: [m.client_name, m.counterparty].filter(Boolean).join(" / ") }));
  return searchGroups({ matters: ms, runs: runs.slice(0, 3).map((r) => ({ ...r, skill: r.skill ?? null })), deliverables: [] }, now);
}
type RecentMatter = Pick<Matter, "matter_id" | "title" | "client_name" | "counterparty" | "created_at"> & { activity?: { last_at?: string } };

export const SEARCH_KIND_LABEL: Readonly<Record<SearchKind, string>> = { matter: "事项", run: "任务", deliverable: "成果", material: "材料", material_text: "材料正文", note: "知识条目", law: "法条" };
