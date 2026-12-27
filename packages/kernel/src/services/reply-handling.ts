/**
 * 最终答复末尾那一节“独立复核处理情况”搬到《独立复核意见》里（V57 律师评审）。
 *
 * 十件成果里这份流水账占最终答复的三到五成，律师要看的结论、今天要做的事反而被压在后面。
 * 答复里只留一句：提了几条、改了几条、没照改的是哪几条和为什么；逐条说明接在《独立复核意见》后面。纯函数。
 */
const HEAD = /^\s*(?:#{1,5}\s*)?(?:\*\*)?(?:[一二三四五六七八九十\d]+[、.．]\s*)?独立复核处理情况(?:\*\*)?\s*[：:]?\s*(?:\*\*)?\s*$/;
const ITEM = /^\s*(?:[-*]\s*)?(?:\*\*)?(?:第\s*)?(\d{1,2})\s*(?:条)?(?:\*\*)?\s*[.．、｜|:：)）]/;
/** 照改了的说法；“已改一半”“暂未改，等律师定”“经核对，不采纳”都不算。只看第一层意思。 */
const DONE = /^(?:已(?:经)?|都已|均已|按[^，。；]{0,10}|照[^，。；]{0,10}|采纳|同意|确有[^，。；]{0,10}|)[^，。；（(]{0,12}(?:改|补|删|加|更正|统一|调整|写明|修正|处理|落实|替换|压缩|合并|移到|采纳)/;
const NOT_DONE = /未|不(?!再|一致|符|清|准|全)|部分|保留|没(?!收)|维持|一半|暂|无需|无须|拒绝|待|(?:只|仅)(?:改|补|删|调|处理)|难以|等律师|请律师|(?:建议)?由(?:律师|客户)/;

export interface HandlingSplit {
  reply: string;
  /** 逐条说明（每条一行），没有这一节时是空的 */
  items: string[];
}

/** 复核意见与回看的结论：条数以意见为准，改没改以回看为准，助手的自述只作说明。 */
export interface ReviewOutcome {
  /** 复核意见的条号；没有记录的不写，按助手列出来的数 */
  asked?: readonly number[];
  /** 回看认定还没改好的 */
  open?: readonly number[];
  /** 回看没有核对出结论的 */
  unknown?: readonly number[];
  /** 回看认定已经落实、或不改理由成立的 */
  settled?: readonly number[];
  /** 其中回看认定“不改有道理”的条数 */
  justified?: number;
  /** 改稿的几轮下来，文书、表格一个字没动 */
  untouched?: boolean;
  /** 《独立复核意见》里一共列了几条（改稿以后系统又补列的也算）：答复里写的条数要和那份文件一致。 */
  total?: number;
  /** 《独立复核意见》里列着的条号。助手接着编的号（改稿时少了的那几句）律师在那份文件里翻不到，不算一条意见。 */
  listed?: readonly number[];
  /** 提了、但一次放不下没有交回修改的条数 */
  dropped?: number;
}
/** 《独立复核意见》里写着“还有 N 条这次放不下、没有交回修改”的 N。 */
export const droppedIn = (note: string): number => Number(/还有 (\d+) 条这次放不下、没有交回修改/.exec(note)?.[1] ?? 0);

/** “第 11 条助手没有说明怎么处理；第 12 条助手没有说明……”：说的是同一句话的，条号并在一起写。 */
function together(lines: readonly string[]): string[] {
  const by = new Map<string, string[]>();
  for (const l of lines) {
    const m = /^第 (\d+) 条((?:助手没有说明怎么处理|没有核对出改没改好))$/.exec(l);
    const key = m ? m[2]! : l;
    by.set(key, [...(by.get(key) ?? []), ...(m ? [m[1]!] : [])]);
  }
  return [...by].map(([k, nos]) => (nos.length > 0 ? `第 ${nos.join("、")} 条${k}` : k));
}

export function splitHandling(text: string, seen: ReviewOutcome = {}): HandlingSplit {
  const lines = text.split("\n");
  const at = lines.findIndex((l) => HEAD.test(l));
  if (at < 0) return { reply: text, items: [] };
  const items: string[] = [];
  let end = at + 1;
  let blank = false;
  for (let i = at + 1; i < lines.length; i++) {
    const l = lines[i]!;
    if (l.trim() === "") {
      blank = true;
      continue;
    }
    if (ITEM.test(l)) items.push(l.trim());
    // 一条里换了行、缩进的下一层
    else if (items.length > 0 && (!blank || /^\s{2,}\S/.test(l))) items[items.length - 1] += ` ${l.trim()}`;
    else break;
    blank = false;
    end = i + 1;
  }
  if (items.length === 0) return { reply: text, items: [] };
  const bare = (x: string): string => x.replace(/\*\*/g, "").replace(ITEM, "").replace(/^[\s：:｜|、.．]+/, "").trim();
  const no = (x: string): number => Number(ITEM.exec(x.replace(/\*\*/g, ""))?.[1] ?? 0);
  /** 只留第一层意思 */
  const clip = (s: string): string => {
    const t = s.split(/(?<=[。；])/)[0]!.replace(/[。；]$/, "").replace(/[｜|]/g, "：");
    return t.length > 80 ? `${t.slice(0, 80)}…` : t;
  };
  const said = new Map(items.map((x) => [no(x), bare(x)] as const));
  // 律师第十六轮两件都差一条：“第 22 条，不加回”说的是改稿时少了的一句话，意见只有 21 条——既多列了一条没改的，又从“改了”里少算一条
  const beyond = (n: number): boolean => seen.listed !== undefined && !seen.listed.includes(n) && !(seen.asked ?? []).includes(n);
  for (const n of [...said.keys()]) if (beyond(n)) said.delete(n);
  const asked = seen.asked?.length ? [...seen.asked] : [...said.keys()];
  const open = asked.filter((n) => seen.open?.includes(n));
  /** 不能算进“改了”的几条，连同怎么写给律师看。 */
  const unsettled = (ns: readonly number[]): string[] => ns.flatMap((n) => {
    if (seen.open?.includes(n)) return [];
    if (seen.unknown?.includes(n)) return [`第 ${n} 条没有核对出改没改好`];
    const t = said.get(n);
    if (t === undefined) return seen.settled?.includes(n) ? [] : [`第 ${n} 条助手没有说明怎么处理`];
    // 回看已经说落实了的，不再看助手用的是哪个词（“已注明来源”）
    // “经核对，不采纳”“核对后认为……”：核对只是经过，看后面怎么定的
    const first = t.replace(/^(?:经|已)?(?:核对|核实|复核|核查)(?:过|后|了)*[，：:]\s*/, "").split(/[，。；：:（(｜|]/)[0]!;
    return (DONE.test(first) || seen.settled?.includes(n)) && !NOT_DONE.test(first) ? [] : [`第 ${n} 条，${clip(t)}`];
  });
  const rest = unsettled(asked);
  const done = asked.length - open.length - rest.length;
  // 改稿以后系统补列的那几条也看回看结论：没改好的不能写成“都处理了”（架构第七轮 D2）
  const extra = (ns: readonly number[] | undefined): number[] => (ns ?? []).filter((n) => !asked.includes(n));
  const lateOpen = extra(seen.open);
  const lateUnknown = extra(seen.unknown);
  const late = Math.max(0, (seen.total ?? 0) - asked.length, lateOpen.length + lateUnknown.length);
  // 补列的几条助手自己写着没改、回看也没有说改好了的，不能算进“改了”（V57 第十四轮律师评审：三条写着“未改”，答复里仍说都处理了）
  // 补改时带去的建议没有人再核：助手一个字没提的，也不能算（架构第二十五轮 M2：没写测算日、也没说明，答复仍写“助手都改过了”）
  const lateLeft = unsettled(extra(seen.listed ?? [...said.keys()]).filter((n) => !lateUnknown.includes(n)));
  // 补列的里头改好了的也要交代，条数才对得上（架构第八轮小项）
  const allDone = done + late - lateOpen.length - lateUnknown.length - lateLeft.length;
  const allOpen = [...open, ...lateOpen];
  const others = together([...rest, ...lateUnknown.map((n) => `第 ${n} 条没有核对出改没改好`), ...lateLeft]);
  // 开头已经有“系统核对”那一段的，哪几条没改好、为什么都写在那里，这里不再说一遍
  const told = allOpen.length > 0 && /^>\s*\*\*系统核对\*\*/m.test(text);
  const parts = [
    ...(allDone > 0 && allOpen.length + others.length > 0 ? [`改了 ${allDone} 条`] : []),
    ...(allOpen.length === 0 ? [] : told ? [`${allOpen.length} 条还没改好（见上面“系统核对”）`] : [`第 ${allOpen.join("、")} 条核对下来还没改好`]),
    ...(others.length === 0 ? [] : [`${others.slice(0, 4).join("；")}${others.length > 4 ? `；另有 ${others.length - 4} 条` : ""}`]),
  ];
  const line = `**独立复核**：提了 ${asked.length + late} 条意见${late > 0 ? `（其中 ${late} 条是改稿以后系统补列的，见那份文件）` : ""}，${parts.length === 0 ? (seen.untouched ? "助手逐条核过，文件没有再改，" : seen.justified ? `${allDone > seen.justified ? `改了 ${allDone - seen.justified} 条，` : ""}${seen.justified} 条核过不用改，` : "助手都改过了，") : `${parts.join("；")}。`}逐条说明在成果《独立复核意见》末尾。${seen.dropped ? `另有 ${seen.dropped} 条一次放不下、没有交回修改，也列在那份文件里，请看一眼。` : ""}`;
  return { reply: [...lines.slice(0, at), line, ...(end < lines.length && lines[end]?.trim() !== "" ? [""] : []), ...lines.slice(end)].join("\n"), items: items.map((x) => (beyond(no(x)) ? `- 改稿时少了的那几句｜${bare(x)}` : x)) };
}
/** 助手逐条写的处理情况里，自己说改了的那几条。 */
export function saidDone(handling: string): Set<number> {
  const strip = (x: string): string => x.replace(/\*\*/g, "");
  return new Set(splitHandling(handling).items.flatMap((l) => {
    const m = ITEM.exec(strip(l));
    const said = strip(l).replace(ITEM, "").replace(/^[\s：:｜|、.．]+/, "");
    const [first = "", second = ""] = said.split(/[，。；：:（(｜|]/);
    // “已处理：保留原来的写法”“改动会与合同相反，故不改”：头几个字像改了，后半句说的是没动（架构第二十五轮）
    return m && DONE.test(first) && !NOT_DONE.test(first) && !/^(?:建议|改动|修改|处理意见)/.test(first) && !/^(?:保留|维持|不(?:动|改|采纳|再改)|故不|所以不|未改|原文(?:正确|没有?错)|没有(?:动|改))/.test(second.trim()) ? [Number(m[1])] : [];
  }));
}

/**
 * 回看的核对结论放在第一段（写成了什么、结论是什么）之后（V57 律师评审：放在最前面，律师点开先看到一整段系统的话，其中两条还是误报；
 * 结论本身反而要往下翻）。第一段是标题的，连着它下面那一段一起算。
 */
export function withCheckNote(reply: string, note: string): string {
  const blocks = reply.replace(/^\s+/, "").split(/\n{2,}/);
  let at = 1;
  while (at < blocks.length && /^#{1,6}\s[^\n]*$/.test(blocks[at - 1]!.trim())) at += 1;
  return [...blocks.slice(0, at), note.trim(), ...blocks.slice(at)].join("\n\n");
}

/**
 * 开头那一段只在说“意见都改好了、检查通过”的，是写给复核人看的过程话（V57 自查两件：商标来函、催款函），律师点开要先看到结论。
 * 从答复里拿出来，放进《独立复核意见》。带文书名、金额、日期、加粗的有内容，不动；后面没有正文的也不动。纯函数。
 */
export function splitPreamble(text: string): { reply: string; aside: string | null } {
  const blocks = text.split(/\n{2,}/);
  const at = blocks.findIndex((b) => b.trim() !== "" && !/^\s*>/.test(b));
  const b = blocks[at]?.trim() ?? "";
  const process = /意见/.test(b) && /(?:改好|改完|处理完|处理好|都已处理|均已处理|已落实|都已落实|修改完成)/.test(b) && b.length <= 240;
  if (!process || /《|\*\*|^#|\d[\d,.]*\s*万?元|\d+\s*月\s*\d+\s*日|请(?:你|您|律师)|尚|未|没|还(?:缺|差|有)|先(?:不要|别)|待|但/m.test(b)) return { reply: text, aside: null };
  const rest = blocks.slice(at + 1);
  if (rest.every((x) => x.trim() === "")) return { reply: text, aside: null };
  return { reply: [...blocks.slice(0, at), ...rest].join("\n\n"), aside: b.replace(/\s*\n\s*/g, " ") };
}

/**
 * 开头写“已按复核意见完善”“已按复核意见修订，检查均通过”的，换成“已写好”：律师没有看过复核意见，那是写给复核人的话（第八轮律师评审，26 件里 6 件这样开头）。
 * 只动第一段的第一句，其余一个字不动。纯函数。
 */
export function plainOpening(text: string): string {
  const blocks = text.split(/\n{2,}/);
  const at = blocks.findIndex((b) => b.trim() !== "" && !/^\s*[>#]/.test(b));
  if (at < 0) return text;
  // “检查通过（‘不建议接受……’在第 4、5 两项各出现一次，属有意句式，保留）”：交稿前自查的话，律师点开第一眼不该看到它（V57 产品负责人第二轮）
  const checked = /^(?:交(?:付|稿)前|提交前|文书|文件)?(?:检查|自查|核对)(?:均|都|全部)?已?通过(?:[（(](?:[^（）()]|[（(][^（）()]*[）)])*[）)])?\s*(?:[，。；：,;:]\s*|$)/.exec(blocks[at]!);
  if (checked) {
    const left = blocks[at]!.slice(checked[0].length).trim();
    const rest = [...blocks.slice(0, at), ...(left ? [left] : []), ...blocks.slice(at + 1)];
    return rest.some((x) => x.trim() !== "" && !/^\s*[>#]/.test(x)) ? plainOpening(rest.join("\n\n")) : text;
  }
  const b = blocks[at]!;
  const end = b.search(/[。\n]/);
  const head = end < 0 ? b : b.slice(0, end);
  const plain = head
    // “已写好并按复核意见完善”“修订稿及修改对照表已补齐”：前半句是真话，只去掉写给复核人的那一截
    .replace(/(已(?:经)?(?:写好|完成|起草好|出好|做好))[，,]?(?:并|且)?(?:已)?(?:按|根据|依|照)(?:照|据)?(?:独立)?复核意见(?:全部|逐条)?(?:完善|修订|修改|更正|更新|调整|处理)(?:完成|完毕|好|完)?/, "$1")
    .replace(/((?:修订稿|对照表|清单|目录|文书|文件|说明|意见书)[^，。；]{0,12}?)(?:均|都)?已(?:经)?(?:补齐|补全)(?=$|[，,；;：:])/, (whole: string, what: string, i: number) => (/(?:对方|客户|当事人|委托人|贵方|公司|我方|原告|被告)[^，。；]{0,10}$/.test(head.slice(0, i)) ? whole : `${what}已写好`))
    .replace(/(?:均|都)?已(?:经)?(?:按|根据|依|照)(?:照|据)?(?:独立)?复核意见(?:全部|逐条)?(?:完善|修订|修改|更正|更新|调整|处理)(?:完成|完毕|好|完)?|(?:均|都)?已完成复核(?:后的?)?修改/, "已写好")
    .replace(/[，,](?:交付前)?检查(?:均|都|全部)?(?:已)?通过(?=$|[，,；;：:])/, "");
  return plain === head ? text : [...blocks.slice(0, at), plain + (end < 0 ? "" : b.slice(end)), ...blocks.slice(at + 1)].join("\n\n");
}

/**
 * 只说“自己都检查过了”的句子去掉（“引用依据均已核验”“互引及修改后的最新版定位均已检查”）：核没核过，页面上逐条写着；
 * 答复这么写而页面写着“2 处没核到来源”，律师两边都不敢信。写明读了哪些、哪些没核到的留着。纯函数。
 */
const SELF_PRAISE = /^(?:(?!未|没有|除|其余|尚|往来|对账|双方|货款|付款|账)[^，。；\d])*(?:(?:均|都|全部)已(?:逐项|逐条)?(?:检查|自查|核对)(?:完毕|完成|通过|过)?|(?:检查|自查)(?:均|都|全部)?已?通过)$|^(?:全部)?(?:引用|依据|法条|条文)[^，。；\d]{0,8}(?:均|都)已(?:经)?核(?:验|对)(?:通过|完毕)?$/;
export const withoutSelfPraise = (text: string): string =>
  text
    .split("\n")
    .map((line) => {
      if (/^\s*[>#|]/.test(line)) return line;
      const parts = line.split(/(?<=[，。；])/);
      const kept = parts.filter((x) => !SELF_PRAISE.test(x.replace(/[，。；]$/, "").trim()));
      if (kept.length === parts.length) return line;
      // 去掉的是句尾那一截：前面剩下的逗号、分号改成句号
      return kept.map((x, i) => (/[，；]$/.test(x) && /。$/.test(parts[parts.indexOf(x) + 1] ?? "") && kept[i + 1] !== parts[parts.indexOf(x) + 1] ? `${x.slice(0, -1)}。` : x)).join("");
    })
    .join("\n")
    .replace(/\n{3,}/g, "\n\n");

/** 接在《独立复核意见》后面的一节。 */
export const handlingSection = (items: readonly string[]): string => (items.length > 0 ? `\n## 起草的助手逐条怎么处理的\n\n这是助手自己的说明；有没有真的改到文件里，以上面“回看”一节为准。\n\n${items.map((x) => `- ${x.replace(/^[-*]\s*/, "")}`).join("\n")}\n` : "");

/** 从《独立复核意见》那一节读回来：第几条 → 助手的说明。没有这一节时是空的。 */
export function handlingOf(note: string): Map<number, string> {
  const at = note.indexOf("## 起草的助手逐条怎么处理的");
  if (at < 0) return new Map();
  return new Map(
    note.slice(at).split("\n").flatMap((l) => {
      const m = ITEM.exec(l.replace(/\*\*/g, ""));
      return m ? [[Number(m[1]), l.replace(/\*\*/g, "").replace(ITEM, "").replace(/^[｜|\s]+/, "").replace(/\s*[｜|]\s*/g, "：").trim()] as const] : [];
    }),
  );
}

/**
 * 助手不改的理由里引的材料原话，由程序到材料里找一遍（V57 第十五轮律师评审）。
 * 回看的人手里只有成果没有材料：错汇款案里助手写明“《付款与账户情况》记载‘12月8日18:05……发现付错，打电话给开户行’”，说得对，
 * 仍被判“未落实”，整件任务记成“部分完成”。引文断开的（……）逐段找，都在同一份材料里才算有。纯函数。
 */
export function reasonGrounds(handling: string, nos: readonly number[], materials: readonly { filename: string; text: string }[]): string[] {
  const flat = (t: string): string => t.replace(/[\s“”"'‘’，,。；;：:、（）()]/g, "");
  const pool = materials.map((m) => ({ filename: m.filename, text: flat(m.text) }));
  return splitHandling(handling).items.flatMap((l) => {
    const no = Number(ITEM.exec(l.replace(/\*\*/g, ""))?.[1] ?? 0);
    const said = l.replace(/\*\*/g, "").replace(ITEM, "").replace(/^[\s｜|]+/, "");
    if (!nos.includes(no) || !NOT_DONE.test(said.split(/[，。；：:（(｜|]/)[0]!)) return [];
    return [...said.matchAll(/“([^”]{6,200})”/g)].slice(0, 4).flatMap((m) => {
      const parts = m[1]!.split(/…+|\.{3,}/).map(flat).filter((x) => x.length >= 4);
      if (parts.length === 0) return [];
      const hit = pool.find((d) => parts.every((x) => d.text.includes(x)));
      return hit ? [`第 ${no} 条：不改的理由里引的“${m[1]!.slice(0, 120)}”，《${hit.filename}》里确有这句。`] : [];
    });
  });
}
