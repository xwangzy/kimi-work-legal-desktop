/** 成果里一处引用或事实的核对结果：文书、表格收在预览上方那一行（OfficeView），Markdown 草稿写成正文里的上标。 */

/** 成果预览里的引用角标（v9.4 第 20 批 C-03）：raw 第 n 次出现处加角标，颜色取三层里最弱的一层，悬停（title）看三层状态与原文。 */
export interface PreviewCite {
  raw: string;
  /** 本处引用在成果里第几次出现（与内核 key 的 #n 一致）。 */
  nth: number;
  mark: string;
  tone: "red" | "gray" | "orange" | "confirmed" | "ack";
  title: string;
  /** 下拉里这一项写什么：引用补上法名，事实写整句（V57 界面评审 23）；没有就写 raw */
  label?: string;
  /** 一处写到好几条还没确认的事实：下拉里各列一行，几处写的条数都照这个数 */
  labels?: string[];
  /** 点这一行停在哪几个字上；没有就停在 raw 上 */
  go?: { raw: string; nth: number };
  /** 写了“第几条”、没写明是哪部法规的：不算进“引用几处”，另写一句（V57 第五轮界面评审必改 1） */
  lost?: true;
  /**
   * 第 75 批（D-332）：事实（不是法条引用）。不在日期后加上标，而是给日期所在段落（内容区域）右上角加一枚
   * “已确认事实 / 未确认事实”角标（段内有一处未确认即为未确认），日期本身只加一条细虚下划线表示对上的位置。
   */
  fact?: FactState;
  /** 写了事实清单里没有的日期、金额，材料里也找不到原样的 */
  unsourced?: true;
}

/** unlisted（V57 界面评审）：对上的事实都确认过，只是这一句还写了事实清单里没有的日期、金额——去事实页没有东西可确认，要回稿子里看。 */
/** wider（V57 第六轮界面评审必改 2）：对上的都确认过、也没有清单外的数，只是这一句还写了别的，或同一天、同一个数说的可能是另一件事。 */
export type FactState = "confirmed" | "proposed" | "unlisted" | "wider";

/** 事实角标的文字与悬停开头（第 75 批 D-332）：说明确认状态的含义，与证据是否充分、法律判断分开。 */
export const FACT_BADGE: Readonly<Record<FactState, { label: string; meaning: string }>> = {
  confirmed: { label: "已确认事实", meaning: "已确认事实：律师在事项“事实”里核对过、确认属实。不代表证据已经充分，也不是法律判断。" },
  proposed: { label: "未确认事实", meaning: "未确认事实：助手从材料里读到、律师还没核对。签发前请到事项“事实”里确认或改正。" },
  unlisted: { label: "事实清单里没有", meaning: "事实清单里没有：这一句写的某个日期、金额或说法不在清单里，常是算出来的。" },
  wider: { label: "和清单不全一样", meaning: "和清单不全一样：这处对上的事实你都确认过了，这一句还写了别的。" },
};

/**
 * 第 77 批（恢复事实上标）：单处事实的上标——紧跟事实右上角的彩色文字“已确认 / 未确认”（无边框、无底色、不拆段落）。
 * 悬停先写这一处的含义（已确认不代表证据充分、也不是法律判断；未确认含“写了已确认事实里没有的内容”），再写对上的事实。纯函数。
 */
export const FACT_SUP_LABEL: Readonly<Record<FactState, string>> = { confirmed: "已确认", proposed: "未确认", unlisted: "清单里没有", wider: "和清单不全一样" };
export const FACT_SUP_MEANING: Readonly<Record<FactState, string>> = {
  confirmed: "已确认：这处写到的事实，律师已在事项“事实”里核对、确认属实。不代表证据已经充分，也不是法律判断。",
  proposed: "未确认：这处写到的事实律师还没确认。签发前请到事项“事实”里确认或改正。",
  unlisted: "清单里没有：对上的事实你都确认过了，但这一句还写了事实清单里没有的日期、金额或说法，常是算出来的。对照原件看一眼。",
  wider: "和清单不全一样：对上的事实你都确认过了，这一句还写了别的，或同一天、同一个数说的可能是另一件事。",
};
export function factSupOf(fact: FactState, title: string): { label: string; title: string; aria: string } {
  return { label: FACT_SUP_LABEL[fact], title: [FACT_SUP_MEANING[fact], title].filter(Boolean).join("\n"), aria: FACT_BADGE[fact].label };
}

/** 识别出的文字里，认不准的那几处后面标一个“？”，悬停看为什么。 */
export function unclearCites(text: string, list: readonly { text: string; context: string; issue: string | null; page_no: number }[]): PreviewCite[] {
  const seen = new Map<string, number>();
  return list.flatMap((u) => {
    const at = u.context.indexOf(u.text);
    const long = at >= 0 ? u.context.slice(0, at + u.text.length).trim() : "";
    const raw = long && text.includes(long) ? long : u.text.trim();
    if (!raw || !text.includes(raw)) return [];
    const nth = (seen.get(raw) ?? 0) + 1;
    seen.set(raw, nth);
    return [{ raw, nth, mark: "？", tone: "orange" as const, title: `“${u.text.trim()}”${u.issue ?? "认得不准"}，请对照原件第 ${u.page_no} 页` }];
  });
}
