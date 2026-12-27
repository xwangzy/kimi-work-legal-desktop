/**
 * 原话和选中的事项对不对得上（V56 评审 P0-1）：立场相反、说的是别的案子的当事人时，先问一句，不让律师连按两下回车就在别的客户的事项里开跑。
 * 只挑说得准的矛盾，说不准的不提醒。纯函数。
 */
import { suggestStance } from "./matter-place.ts";

const OPPOSITE: readonly (readonly [readonly string[], readonly string[]])[] = [
  [["原告", "申请人"], ["被告", "被申请人"]],
  [["上诉人"], ["被上诉人"]],
  [["劳动者"], ["用人单位"]],
  [["买方"], ["卖方"]],
  [["受让方", "投资方"], ["转让方", "创始股东"]],
  [["出租人"], ["承租人"]],
  [["出借人"], ["借款人", "保证人"]],
  [["委托方", "发包人"], ["服务方", "承包人"]],
];
const LABOR = ["劳动者", "用人单位"];
const DEAL = ["买方", "卖方", "受让方", "转让方", "出租人", "承租人", "出借人", "借款人", "保证人", "委托方", "服务方", "发包人", "承包人", "投资方", "目标公司", "创始股东"];
const ALL = [...new Set([...OPPOSITE.flat(2), ...DEAL, "第三人"])];

/** 原话里写明的我方立场：“我方为受让方”“代理被告”“帮原告写一份起诉状”。 */
export function saidStance(text: string): string | null {
  const t = text.replace(/\s+/g, "");
  const direct = suggestStance(t, ALL);
  if (direct) return direct;
  return [...ALL].sort((a, b) => b.length - a.length).find((x) => new RegExp(`(?:帮|替|给|为|代表|站在)${x}(?:一?方|这边|的?立场|起草|写|拟|准备|做|出|审|看|分析|整理|打|申请|提)`).test(t)) ?? null;
}

function clash(said: string, has: string): boolean {
  if (OPPOSITE.some(([a, b]) => (a.includes(said) && b.includes(has)) || (b.includes(said) && a.includes(has)))) return true;
  return (LABOR.includes(said) && DEAL.includes(has)) || (DEAL.includes(said) && LABOR.includes(has));
}

/** 选“就在这里做”会怎么发：普通客户的公司名本来就按原文发，要如实说。 */
const hereMeans = (xs: readonly { alias?: boolean }[]): string =>
  xs.every((x) => x.alias) ? "就在这里做的话，他们的名字（包括公司名）会先换成代号再发给 AI。" : "就在这里做的话，姓名会先换成代号再发给 AI，公司名按原文发。";

/** 有疑问时的一句话；没有返回 null。 */
export function matterDoubt(text: string, matter: { title: string; stance?: string | null } | null | undefined, elsewhere: readonly { title: string; no_cloud?: boolean; alias?: boolean }[] = []): string | null {
  if (!matter) return null;
  const closed = elsewhere.find((e) => e.no_cloud);
  if (closed) return `你提到了〈${closed.title}〉的当事人，那个客户要求不用云端 AI。请去掉相关的名字再开始。`;
  if (elsewhere.length > 0) return `你提到的当事人在〈${elsewhere[0]!.title}〉里，不在〈${matter.title}〉里。这件事要放在哪个事项？${hereMeans(elsewhere)}`;
  const said = saidStance(text);
  const has = matter.stance ?? "";
  return said && has && clash(said, has) ? `看你写的，我方是“${said}”，〈${matter.title}〉里我方是“${has}”。是这个事项吗？` : null;
}

/** 内核拒绝发起、要律师确认放在哪个事项时（D-524），给出那几个事项；其他错误返回 null。纯函数。 */
export function otherMatterOf(e: unknown): { title: string; alias?: boolean }[] | null {
  const d = (e as { detail?: { reason?: unknown; other_matters?: unknown } | null } | null)?.detail;
  return d?.reason === "other_matter" && Array.isArray(d.other_matters) && d.other_matters.length > 0 ? (d.other_matters as { title: string; alias?: boolean }[]) : null;
}

/**
 * 发起任务：说明里提到了别的事项的当事人时先问一句，律师说就在这里做才带着确认再发一次；不要的按“没有开始”处理。
 * start / ask 由调用方传入（便于单测）。
 */
export async function startAsking<T>(start: (confirmed: boolean) => Promise<T>, ask: (q: { title: string; body: string; yes: string; no: string }) => Promise<boolean>, here: string | null = null): Promise<T> {
  try {
    return await start(false);
  } catch (e) {
    const other = otherMatterOf(e);
    if (!other) throw e;
    const ok = await ask({
      title: "这件事放在这个事项里做吗？",
      body: `你提到的当事人在〈${other[0]!.title}〉里，不在${here ? `〈${here}〉` : "这个事项"}里。${hereMeans(other)}`,
      yes: "就在这里做",
      no: "先不开始",
    });
    if (!ok) throw new Error("没有开始：请到对应的事项里发起，或去掉那几个名字");
    return await start(true);
  }
}
