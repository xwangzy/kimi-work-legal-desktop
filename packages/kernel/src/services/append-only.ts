/**
 * 律师只叫在后面（前面）加几个字，原来的字却少了：当场退回去补上（V57 第十一轮界面评审该改 1）。
 *
 * 真实任务：“序号 2 的当前状态后面加上‘（12 月 25 日再次核过）’，只改这一格”，助手把那一格后半截的本金合计与违约金算法整段删了，
 * 答复里如实写了删掉什么，接着请律师决定要不要恢复；下一轮又说成“因为你说了别的不动，没有改”。两版一比就知道，不该问律师。
 *
 * 宁可不查，不能把律师叫改的改回去（架构第二十一轮 M2：“付款期限调整为十五日，末尾加上‘特此函告’”，助手改对了，系统又改回三十日，
 * 还记“已完成”）。所以三样都要有才列：整句话每一截都是加字、说位置、说别处不动，没有别的动作；丢字的就是加了那几个字的那一处；
 * 丢掉的不是待填的空。复核之后又改了什么，只看当初列出来的那几处补回来没有，复核自己叫改的字不算丢。纯函数。
 */
import type { CrossIssue } from "./cross-deliverable-check.ts";
import { piecesOf, type Place } from "./round-delta.ts";
import { onlyWhere } from "./small-round.ts";

export const APPEND_LOST = "append-lost|";
const flat = (t: string): string => t.replace(/[^一-龥A-Za-z0-9]/g, "");
/** “加上”“补一句”“写上”。 */
const ADDS = /(?:加|补|添|写|注)(?:上|进|到|在|明|个|一[个句段行条])/;
/** 说了哪里：没说位置的“加一句”可能是换着说。 */
const AT = /后面|后边|后头|之后|末尾|最后|结尾|段末|句尾|前面|前边|之前|开头|段首|句首|第[一二三四五六七八九十\d]+[段条项行格]/;
/** 同一截话里还有别的动作，原来的字少了可能正是要的。 */
const TAKES = /改|换|删|去掉|拿掉|去除|替|恢复|还原|精简|压缩|缩|简化|合并|移|挪|重|调整|更正|润色|统一|填|不要|按|算|用|成|为|错/;
/** 说别处不动，或者界面自动加的那一行。 */
const LEAVES = /^(?:其他|其余|别的|别处)?(?:地方|内容|几处|都|全|的)*(?:不[动变改]|别[动改]|保留|照旧|保持不变)|^只(?:改|动|加)(?:这|那)[一两]?[处格句段行个]|^要改的是…/;
/** 待填的空、“　年　月　日”：填上了，原来那几个字自然没了。 */
const BLANK = /【[^】]*】|待填|待补|以下空白|^[年月日_＿…\s]+$/;

/** 引号里的是要加的原话，不看。 */
const maskQuotes = (said: string): string => said.replace(/[“"「《][^”"」》]*[”"」》]/g, "…");
/** 这一次只叫加字。 */
export const onlyAdds = (said: string): boolean => {
  const parts = maskQuotes(said).split(/[，。；;,\n]/).map((x) => x.trim()).filter(Boolean);
  const adds = parts.filter((x) => ADDS.test(x) && !TAKES.test(x));
  return adds.length > 0 && parts.some((x) => AT.test(x)) && parts.every((x) => adds.includes(x) || LEAVES.test(x) || onlyWhere(x.replace(/^[把在将]/, "")));
};
/** 要加的那几个字：引号里的，两个字以上。 */
const wanted = (said: string): string[] => [...said.replace(/《[^》]*》/g, "").matchAll(/[“"「]([^”"」]+)[”"」]/g)].map((m) => flat(m[1]!)).filter((x) => x.length >= 2);
const goneFrom = (p: Place): string[] => {
  const now = flat(p.after);
  return piecesOf(p).map((h) => h.was).filter((w) => flat(w).length >= 2 && !BLANK.test(w) && !BLANK.test(flat(w)) && !now.includes(flat(w)));
};
interface Lost {
  place: Place;
  gone: string[];
}
function lostIn(places: readonly Place[], said: string): Lost[] {
  if (!onlyAdds(said)) return [];
  const live = places.filter((p) => p.kind === "changed" && !p.computed && p.before);
  const put = wanted(said);
  // 加了那几个字的那一处；没引原话的，只改了一处才知道说的是哪一处
  const spot = put.length > 0 ? live.filter((p) => put.some((w) => flat(p.after).includes(w) && !flat(p.before).includes(w))) : live.length === 1 ? live : [];
  const cut = spot.map((place) => ({ place, gone: goneFrom(place) })).filter((x) => x.gone.length > 0);
  return [...cut, ...rowsLost(places, said)];
}
/** 一行里写名目的那一格：不是纯数字的里面最长的。 */
const titleOf = (row: string): string => row.split(/[｜|]/).map(flat).filter((c) => /[一-龥]/.test(c)).sort((a, b) => b.length - a.length)[0] ?? "";
const marksIn = (t: string): string => (t.match(/\d+(?:\.\d+)?|第[一二三四五六七八九十百]+/g) ?? []).join();
/**
 * 差几个字又写在别处的同一行，或者往下挪、数跟着变的合计行。名目那一格一样的就是同一行（余额、序号会跟着变）；
 * 名目不一样的，字差不多、数也一样才算——“第二批送货单”“9 月付款回单”没了，别的批次、别的月份不是它（架构第二十四轮 M3）。
 */
const movedTo = (was: string, now: string): boolean => {
  const [b, n] = [flat(was), flat(now)];
  if (/^(?:合计|总计|小计|共计)/.test(b)) return n.startsWith(b.slice(0, 2));
  const title = titleOf(was);
  if (title.length >= 4 && now.split(/[｜|]/).some((c) => flat(c) === title)) return true;
  const pairs = [...b].slice(1).map((c, i) => b[i]! + c);
  return marksIn(was) === marksIn(now) && pairs.filter((x) => n.includes(x)).length / Math.max(1, pairs.length) >= 0.75;
};
/**
 * 只叫加一行，别的某一行整行不见了（第二十一、二十二轮架构评审）：后面几行只是序号往后挪的不算。
 * 按“序号 2”说位置的表也看——证据目录、核对表大多有序号列；律师叫加的那一行不拿来当“挪到这里了”（第二十四轮 M3）。
 */
function rowsLost(places: readonly Place[], said: string): Lost[] {
  if (!/一行/.test(maskQuotes(said))) return [];
  const body = (t: string): string => t.replace(/^\s*\d{1,4}\s*[｜|、.．]\s*/, "");
  const put = wanted(said);
  const now = places.filter((p) => p.kind !== "removed" && !put.some((w) => flat(p.after).includes(w))).map((p) => ({ f: p.filename, t: flat(p.after), b: body(p.after) }));
  return places.filter((p) => p.kind === "removed" && /行|序号/.test(p.at) && flat(body(p.before)).length >= 4 && !BLANK.test(p.before) && !now.some((x) => x.f === p.filename && (x.t.includes(flat(body(p.before))) || movedTo(body(p.before), x.b)))).slice(0, 3).map((place) => ({ place, gone: [place.before] }));
}
const issueOf = ({ place: p, gone }: Lost): CrossIssue => ({
  key: `${APPEND_LOST}${p.filename}|${p.at}`,
  filename: p.filename,
  where: p.at,
  text: (p.after || p.before).slice(0, 160),
  problem: p.kind === "removed" ? `律师只叫加一行，原来的这一行却不见了：“${p.before.slice(0, 120)}”` : `律师只叫在这里加几个字，原来的“${gone[0]!.replace(/[“”]/g, "").trim().slice(0, 80)}”${gone.length > 1 ? `等 ${gone.length} 处` : ""}却不见了`,
  fix: p.kind === "removed" ? "把这一行照原样放回去，新加的那一行留着" : "把原来的字一个不少地放回去，只加上律师叫加的那几个字",
  how: `这一处改动前的全文是：“${p.before.slice(0, 1200)}”。照它恢复，再加上律师叫加的字`,
  must: true,
});
/** 复核之前那一版里丢了的。 */
export const appendLost = (places: readonly Place[], said: string): CrossIssue[] => lostIn(places, said).map(issueOf);
/** 改稿之后：当初丢的那几处补回来没有。asked 是复核之前比出来的几处，now 是到这一刻为止的。 */
export function appendStillLost(asked: readonly Place[], now: readonly Place[], said: string): CrossIssue[] {
  return lostIn(asked, said).flatMap((x) => {
    const at = now.find((p) => p.filename === x.place.filename && p.before === x.place.before);
    const gone = at ? goneFrom(at).filter((w) => x.gone.some((g) => flat(g).includes(flat(w)) || flat(w).includes(flat(g)))) : [];
    return gone.length > 0 ? [issueOf({ place: at!, gone })] : [];
  });
}
