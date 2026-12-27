/**
 * 答复里“这一轮改了什么”由系统说了算（V57 第九轮界面评审必改 2）。
 *
 * 真实任务：复核改稿那一轮又动了两段正文、两格表格，助手重写的答复照旧写“超出要求的改动：无”；另一轮律师叫改的已经改了，改稿轮没再动，
 * 答复却写成“本轮未改动文书”。改没改、改了哪几处，拿改前改后两版一比就知道，不靠助手自己说。纯函数。
 */
import { placesText, type Place } from "./round-delta.ts";

const BEYOND = /^[ \t]*(?:[-*][ \t]*)?(?:\*\*)?超出(?:律师)?要求的改动(?:\*\*)?[ \t]*[：:](?:\*\*)?[ \t]*(.*)$/m;
/** 写成小标题、底下另起一行的（“## 超出要求的改动”“无”）：并成一行，不然系统会再加一段。 */
const HEADED = /^[ \t]*#{1,6}[ \t]*(?:\*\*)?超出(?:律师)?要求的改动(?:\*\*)?[ \t]*[：:]?[ \t]*\n+[ \t]*(?:[-*][ \t]*)?(无|没有)[。；]?[ \t]*$/m;
const NONE = /^(?:无|没有|未有?|不涉及)[。；]?$/;
/** “本轮未改动文书”“这次没有再修改文件”。说的得是文件本身：“本次价款没有调整”“这次诉讼请求没有变更”是真话，不能删（架构第十八轮 S3）。 */
const OWN = "(?:这份|该|上述|全部|任何|本案)?(?:文书|文件|正文|文稿|稿子|成果|交付件|表格|原文|全文)(?:的)?(?:正文|内容|文字|本身)?";
const CLAIMS_NONE = new RegExp(`^(?:本轮|本次|这一轮|这次|此次|这一版)(?:追问|任务)?(?:里|中)?(?:对)?(?:${OWN})?(?:都|均|也|还)?(?:未|没有|没)(?:再|作|做|进行)*(?:对${OWN})?(?:再|作|做|进行)*(?:任何|实质)?(?:改动|修改|变更|调整)(?:过)?(?:${OWN})?[。；]?$`);
/** 讲复核带来的那几句不留（系统自己列），同一段里别的话照留。 */
const withoutReview = (own: string): string => own.split(/[；;。]/).map((x) => x.trim()).filter((x) => x && !/复核/.test(x)).join("；");

/**
 * later：复核之后又改的几处；changed：这一轮一共改了几处（含律师叫改的）；beyond：律师说了别的不动、助手第一遍就多改了的几处
 * （V57 第十轮界面评审必改 2：只叫改函，表格也改了两格，答复照写“无”）。
 * 助手自己交代的留着；它说“无”而其实有的，换成系统列的。
 */
export function withRealChanges(reply: string, d: { later: readonly Place[]; changed: number; beyond?: readonly Place[]; unclear?: boolean }): string {
  let out = reply.replace(HEADED, "超出要求的改动：$1");
  if (d.changed > 0) {
    out = out
      .split("\n")
      .map((line) => {
        if (/^\s*[>#|]/.test(line)) return line;
        const parts = line.split(/(?<=[。；])/);
        const kept = parts.filter((x) => !CLAIMS_NONE.test(x.trim()));
        return kept.length === parts.length ? line : kept.join("");
      })
      .join("\n")
      .replace(/\n{3,}/g, "\n\n");
  }
  const beyond = d.beyond ?? [];
  const vague = d.unclear === true && beyond.length === 0 ? "复核人说有你没有叫改、这次也改了的地方，没有写清是哪一处，请对着改动看一遍" : "";
  if (d.later.length + beyond.length === 0 && !vague) return out;
  const laterSaid = d.later.length > 0 ? `复核以后又改了 ${d.later.length} 处（系统比对前后两版得出）：${placesText(d.later)}` : "";
  const said = `${[beyond.length > 0 ? `你没有叫改、这次也改了的有 ${beyond.length} 处（系统比对前后两版得出）：${placesText(beyond)}` : vague, laterSaid].filter(Boolean).join("；")}。`;
  const m = BEYOND.exec(out);
  if (m) {
    // 助手自己交代的也是复核带来的那些，和系统列的重复：用系统列的
    const own = withoutReview(m[1]!.replace(/\*\*/g, ""));
    // 助手已经交代过多改了哪里的，留它写的（带原因），不再列一遍
    const told = (beyond.length > 0 || vague !== "") && own !== "" && !NONE.test(own);
    if (told && d.later.length === 0) return out;
    const keep = own && !NONE.test(own) ? `${own}；` : "";
    const list = told ? `${laterSaid}。` : said;
    return `${out.slice(0, m.index)}超出要求的改动：${keep}${list}${out.slice(m.index + m[0].length)}`;
  }
  const blocks = out.replace(/^\s+/, "").split(/\n{2,}/);
  let at = 1;
  while (at < blocks.length && /^(?:#{1,6}\s[^\n]*|>[\s\S]*)$/.test(blocks[at - 1]!.trim())) at += 1;
  return [...blocks.slice(0, at), `超出要求的改动：${said}`, ...blocks.slice(at)].join("\n\n");
}
