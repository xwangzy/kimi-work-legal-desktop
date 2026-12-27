/**
 * 开始面板里，事项已经知道的先填上（V56 产品评审）：处在哪个程序、哪天开庭、我方在这个程序里是什么地位、争点有哪些。
 * 只填空着的栏，律师改过的不动；看不准的不填。纯函数。
 */
import type { BoardView, IssueRow, ProposedDeadline } from "../api-casework.ts";
import type { ScenarioField } from "./scenarios.ts";

export interface Known {
  stage: string | null | undefined;
  stance: string | null | undefined;
  board: Pick<BoardView, "services" | "deadlines" | "today"> | null;
  proposed: readonly Pick<ProposedDeadline, "name" | "due">[];
  issues: readonly Pick<IssueRow, "type" | "order" | "text" | "choice">[];
}
const PROCEDURE: Readonly<Record<string, string>> = { arbitration: "仲裁开庭", first_instance: "一审开庭", second_instance: "二审开庭" };
/** 收到过这类文书，就是应诉的一方 */
const DEFENDS: ReadonlySet<string> = new Set(["complaint", "labor_application", "arb_notice"]);

/** 选项里没有“用人单位、劳动者”的卡：看收到过什么文书，定在这个程序里是哪一方。 */
export function roleFromServed(options: readonly string[] | undefined, k: Pick<Known, "stance" | "board" | "stage">): string | null {
  if (!options || !/^(用人单位|劳动者)/.test(String(k.stance ?? ""))) return null;
  const got = new Set((k.board?.services ?? []).map((s) => s.doc_type));
  if (got.has("appeal")) return options.find((o) => o.includes("被上诉人")) ?? null;
  const served = [...got].some((t) => DEFENDS.has(t));
  // 劳动仲裁里由劳动者提出的占绝大多数：单位一方在仲裁阶段按被申请人预选，律师可改
  if (served || (k.stage === "arbitration" && String(k.stance).startsWith("用人单位"))) return options.find((o) => o.includes("被申请人")) ?? options.find((o) => o === "被告") ?? null;
  return null;
}

export function hearingOn(k: Pick<Known, "board" | "proposed">): string | null {
  const today = k.board?.today ?? "";
  const days = [...(k.board?.deadlines ?? []).filter((d) => d.status === "open").map((d) => ({ name: d.name, due: d.due })), ...k.proposed]
    .filter((d): d is { name: string; due: string } => !!d.due && d.due >= today && /开庭/.test(d.name))
    .map((d) => d.due)
    .sort();
  return days[0] ?? null;
}

/** 争点：法庭归纳过的用法庭的；没有就用还有争议的几项主张（承认的不算争议）。最多五项。 */
export function focusText(issues: Known["issues"]): string {
  const court = issues.filter((i) => i.type === "court");
  const list = court.length > 0 ? court : issues.filter((i) => i.type === "opponent" && i.choice !== "admit" && /请求|要求|诉请/.test(i.text));
  const short = (t: string): string => t.replace(/^(?:申请人|原告|对方|上诉人)(?:备位)?(?:主张|请求|要求)?(?:公司|被告|被申请人)?/, "").replace(/，按.*$/, "").replace(/[。；;]+$/, "").slice(0, 40);
  return [...list].sort((a, b) => a.order - b.order).slice(0, 5).map((i) => short(i.text)).filter(Boolean).join("；");
}

export function knownValues(fields: readonly ScenarioField[], k: Known): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of fields) {
    if (f.key === "procedure" && f.options) {
      const v = PROCEDURE[k.stage ?? ""];
      if (v && f.options.includes(v)) out[f.key] = v;
    } else if (f.key === "hearing_on" && f.kind === "date") {
      const v = hearingOn(k);
      if (v) out[f.key] = v;
    } else if (f.key === "focus_points") {
      const v = focusText(k.issues);
      if (v) out[f.key] = v;
    } else if (f.key === "side" && f.kind === "select") {
      const v = roleFromServed(f.options, k);
      if (v) out[f.key] = v;
    }
  }
  return out;
}
