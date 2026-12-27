/**
 * 停掉的任务从头再来（V56 第五轮界面评审 P3）：停止时说“之后可以重新运行”，停掉后却没有按钮，刚写的要求、选的材料都要重填。
 * 已取消的那次不改回去（它的宿主可能还在收尾）：照它的快照另发起一次——同样的说明、材料、方法和参数，写到一半的文件不带过来。
 */
import type { StartRunBody } from "../api.ts";

const obj = (v: unknown): Record<string, any> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, any>) : {});

export const againDocs = (snap: unknown): string[] => (Array.isArray(obj(snap).document_version_ids) ? obj(snap).document_version_ids.map(String) : []);

/**
 * 收到日期后来更正过的：说明和参数里的旧收到日期换成现在登记的，不照旧日期再算一遍期限（V56 第六轮界面评审 Q3）。
 * 只换说收到、送达文书的那半句；碰巧同一天的签订、收货、收款日期不动（D-592）。几次更正一遍换完，换过的不再换第二次。
 */
const RECEIVED = /收到|送达|签收|收悉/;
const GOODS = /(?:签收|收到|收取|收悉)[^，。；]{0,6}(?:货|定金|订金|款|设备|样品|发票|租金|押金|费用|尾款|工资|钥匙)/;
/** 2026-12-14、2026/12/14、2026.12.14、2026年12月14日、12月14日 */
const ANY_DATE = /(?<!\d)(?:(\d{4})\s?([-/.年])\s?)?(\d{1,2})\s?([-/.月])\s?(\d{1,2})(\s?日)?(?!\d)/g;
function newDate(t: string, moved: readonly { was: string; now: string }[]): string {
  const swap = (s: string): string =>
    s.replace(ANY_DATE, (all, y: string | undefined, a: string | undefined, m: string, b: string, d: string, ri: string | undefined) => {
      const cn = b === "月";
      // 没有年份的只认“12月14日”；“3.14”这类不是日期
      if (cn ? (y !== undefined && a !== "年") : y === undefined || a !== b) return all;
      const md = `-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
      const hit = moved.find((x) => (y ? x.was === y + md : x.was.endsWith(md)));
      if (!hit) return all;
      const [ny, nm, nd] = hit.now.split("-") as [string, string, string];
      const year = y !== undefined || ny !== hit.was.slice(0, 4);
      const pad = (v: string, like: string): string => (like.length === 2 && like.startsWith("0") ? v : String(Number(v)));
      return cn ? `${year ? `${ny}年` : ""}${pad(nm, m)}月${pad(nd, d)}${ri ?? ""}` : `${ny}${b}${m.length === 2 ? nm : Number(nm)}${b}${d.length === 2 ? nd : Number(nd)}`;
    });
  return t.split(/(?<=[，。；！？,;\n])/).map((s) => (RECEIVED.test(s) && !GOODS.test(s) ? swap(s) : s)).join("");
}
const withNewDates = (v: unknown, moved: readonly { was: string; now: string }[], key = ""): unknown => {
  if (moved.length === 0) return v;
  if (typeof v === "string") return /^received|_received|served_on|收到|送达/.test(key) ? (moved.find((m) => m.was === v.trim())?.now ?? newDate(v, moved)) : newDate(v, moved);
  if (Array.isArray(v)) return v.map((x) => withNewDates(x, moved, key));
  return v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, withNewDates(x, moved, k)])) : v;
};

/** 照原来那次的快照组出发起参数（不含估价编号与幂等键）。纯函数。 */
export function againBody(run: { input_snapshot?: unknown; model?: string | null; title?: string | null } | null | undefined, moved: readonly { was: string; now: string }[] = []): Omit<StartRunBody, "estimate_id" | "idempotency_key"> {
  const s = obj(withNewDates(run?.input_snapshot, moved));
  const o = obj(s.run_options);
  return {
    ...(typeof s.goal === "string" && s.goal ? { goal: s.goal } : {}),
    ...(s.goal_card ? { goal_card: s.goal_card } : {}),
    ...(s.title ? { title: String(s.title) } : {}),
    ...(o.mode ? { mode: o.mode } : {}),
    plan_first: o.plan_first === true,
    ...(s.skill ? { skill: String(s.skill) } : {}),
    ...(s.skill && s.skill_args ? { skill_args: s.skill_args } : {}),
    ...(s.skill && s.skill_primary_output ? { primary_output: s.skill_primary_output } : {}),
    ...(s.learned?.method_id ? { method_id: s.learned.method_id } : {}),
    // 上次勾的知识条目：开始时内核重新核一遍能不能带
    ...(Array.isArray(s.knowledge?.items) && s.knowledge.items.length > 0 ? { knowledge: { use: s.knowledge.items.map((x: { id: unknown }) => String(x.id)), ok: Object.keys(obj(s.knowledge.confirmed)) } } : {}),
    ...(s.pace === "fast" ? { pace: "fast" as const } : {}),
    ...(s.length_target?.max ? { length_target: s.length_target } : {}),
    ...(run?.model ? { model: run.model } : {}),
  };
}
