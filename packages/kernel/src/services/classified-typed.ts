/**
 * 人打进来的字带不带国家秘密标志（V57 隐私复评第二轮 C1、C4）。
 *
 * 内核所有接口的入参在总分派处（index.ts 的 invoke）过这一道：问答、任务说明、插话、回答提问、稿子上的意见、知识、要点、技能……
 * 以后新加一个能写字的接口也自动在内。文件（导入材料、附件、改回来的 Word）各有自己的一道，口径更严（classified-marking.ts）。
 *
 * 打字与文件不同：律师会问标志本身、会抄保密期限。所以——
 *   · 带星形的标志（“机密★1年”）拒收；只是在说这个标志的，加上引号、写在句子里就能发，并记一笔审计；
 *     加了括号、引号却单独占一行，或放在一行的头上、尾上而下面还有正文的，是抬头和标题的写法，照拒（第四轮 E3）；
 *   · 没有星形的“机密 3年”，只在它单独占一行、又在开头三行之内、全文只有这一个密级时才算：分级表、期限说明不算；
 *   · “商业秘密★”“技术秘密★”不是国家秘密标志。
 */
import { DomainError } from "@zr-legal/domain";
import { type ClassifiedLevel, bareMarkLine, levelWithStar, normalizeMarks } from "./classified-marking.ts";

const QUOTED = /[“"‘'「『《【（(]([^“”"‘’'「」『』《》【】（）()\n]{2,40})[”"’'」』》】）)]/g;
const NOTHING_ELSE = /^[\s|·:：()（）\d一二两三四五六七八九十★☆*＊]*(?:(?:绝密|机密|秘密|长期|解密|启封|公布|年|个?月|日|天|前|时|至|内部|级)[\s|·:：()（）\d一二两三四五六七八九十★☆*＊]*)+$/;
export interface TypedMark {
  level: ClassifiedLevel;
  /** 加了引号：只是在说这个标志，放行，记一笔。 */
  mentioned: boolean;
}

/** 一句话在说标志本身的说法。“是否、不同、标识”公文标题里常见，不算（隐私第五轮 F3）。 */
const ABOUT = /有没有|要不要|能不能|是不是|该不该|用不用|标志|字样|符号|密级|写法|什么意思|怎么写|怎么标|区别|算不算|[？?]/;
/** 公文标题。 */
const TITLE_END = /(?:报告|请示|通知|意见|方案|纪要|函|决定|批复|通报|办法|规定|细则|总结|汇报|说明)$/;
/** 正在说“上面写着……”，不是标题。 */
const TALKING = /[写标印注盖着了][：:]?$|我|你|请问|帮|对方|收到|看到/;
const isTitle = (t: string): boolean => (TITLE_END.test(t) && !TALKING.test(t)) || (/^关于/.test(t) && !ABOUT.test(t));
/** 标题后面跟着的句号、日期。 */
const SOFT_TAIL = /^[。；;，,.、]?(?:[\d０-９零〇一二三四五六七八九十]+[年月日号.\-/]?)*[。；;]?$/;
/** 份号、页码、紧急程度：和标志印在同一行的，不改变它是抬头。 */
const CODE = /^(?:份号|编号|特急|特提|加急|平急|急件|[第共页份\d０-９零一二三四五六七八九十])*$/;
/** 引起来的标志是不是当抬头用：单独占一行；在一行头上或尾上、下面还有正文，而这一行是公文标题，或者不是在说标志。 */
function asHeading(t: string, from: number, to: number): boolean {
  const start = t.lastIndexOf("\n", from - 1) + 1;
  const end = t.indexOf("\n", to) < 0 ? t.length : t.indexOf("\n", to);
  const before = t.slice(start, from).replace(/[\s#*>|]/g, "");
  const after = t.slice(to, end).replace(/[\s#*|]/g, "");
  const [headed, tailed] = [CODE.test(before), CODE.test(after)];
  if (headed && tailed) return true;
  // 复制时丢了换行、标题后面多一个句号或日期的，照样是抬头（隐私第六轮）：前面整段就是公文标题
  if (!headed && !tailed && isTitle(before) && !/[？?]/.test(after) && (SOFT_TAIL.test(after) ? t.slice(end).trim() !== "" : after.length >= 30)) return true;
  if ((!headed && !tailed) || t.slice(end).trim() === "") return false;
  return isTitle(headed ? after : before) || !(ABOUT.test(before + after) || TALKING.test(before));
}

export function typedMark(text: string): TypedMark | null {
  if (!/密/.test(text)) return null;
  let mentioned: ClassifiedLevel | null = null;
  const norm = normalizeMarks(text);
  const rest = norm.replace(QUOTED, (all, inner: string, at: number) => {
    // 引号里除了标志、期限和几个量词还有别的字，就不是在说标志，是夹带正文（第三轮 D2）
    const l = NOTHING_ELSE.test(inner) && !asHeading(norm, at, at + all.length) ? levelWithStar(inner) : null;
    if (l) mentioned = mentioned ?? l;
    return l ? "" : all;
  });
  const star = levelWithStar(rest);
  if (star) return { level: star, mentioned: false };
  const lines = rest.split("\n").map((x) => x.trim()).filter(Boolean);
  const bare = lines.map(bareMarkLine);
  const levels = new Set(bare.filter(Boolean));
  const first = bare.findIndex(Boolean);
  if (levels.size === 1 && first >= 0 && first < 3) return { level: bare[first]!, mentioned: false };
  return mentioned ? { level: mentioned, mentioned: true } : null;
}

/**
 * 文件名、路径不在这里核：那几处按文件的口径核。搜索、查看不存也不发。
 * 在编辑器里改文书的自动保存不拦（拦了会丢正在写的稿子）；稿子里带标志的，让 AI 改、接着问时拦下（refuseMarkedDraft）。
 */
const NOT_WORDS = new Set(["filename", "path", "save_path"]);
/** 这一项是个文件：带着内容或路径。它的 name 是文件名，由按文件核的那一道管；别处的 name（期限名称、团队名称）是人写的字。 */
const isFile = (v: object): boolean => ["data_base64", "bytes", "path", "size"].some((k) => k in v);
const LOOK_ONLY = /\.(?:search|find|list|get|view|look|suggest|status)$|^(?:drafts|editor)\./;

function* strings(v: unknown, depth = 0): Generator<string> {
  if (typeof v === "string") yield v;
  else if (v && typeof v === "object" && depth < 8 && !ArrayBuffer.isView(v)) for (const [k, x] of Object.entries(v)) if (!NOT_WORDS.has(k) && !(k === "name" && isFile(v))) yield* strings(x, depth + 1);
}

export function refuseTypedMarks(method: string, params: unknown, note: (level: ClassifiedLevel, mentioned: boolean) => void): void {
  if (LOOK_ONLY.test(method)) return;
  let said: ClassifiedLevel | null = null;
  for (const s of strings(params)) {
    const hit = typedMark(s);
    if (!hit) continue;
    if (hit.mentioned) {
      said = said ?? hit.level;
      continue;
    }
    note(hit.level, false);
    throw new DomainError(
      "classified_material",
      `这段文字带有国家秘密标志（${hit.level}★），没有保存，也没有发出。涉密内容按规定不能放进本产品或交给 AI，请线下处理。如果只是在问这个标志、里面没有涉密内容，请给标志加上引号、写在句子里再发，标志后面不要直接换行，例如：“${hit.level}★1年”是什么意思`,
      422,
      { level: hit.level, where: "text", typed: true },
    );
  }
  if (said) note(said, true);
}

/** 要送给 AI 的稿子里带着标志：不送，稿子一个字不动。texts 是稿子里的各段。 */
export function refuseMarkedDraft(texts: readonly string[], name: string, note: (level: ClassifiedLevel) => void): void {
  // 整份当一篇看：没有星形的那种只在最前面几行算
  const hit = /密/.test(texts.join("")) ? typedMark(texts.join("\n")) : null;
  if (!hit || hit.mentioned) return;
  note(hit.level);
  const at = texts.find((t) => typedMark(t)?.mentioned === false) ?? "";
  throw new DomainError(
    "classified_material",
    `《${name.replace(/\.[A-Za-z0-9]{2,5}$/, "")}》里有一段带国家秘密标志（${hit.level}${at ? `：“${at.trim().slice(0, 20)}${at.trim().length > 20 ? "…" : ""}”` : ""}），没有发给 AI，稿子没有动。请先删掉那一段，涉密内容线下处理。只是在说这个标志的，给它加上引号`,
    422,
    { level: hit.level, where: "draft" },
  );
}
