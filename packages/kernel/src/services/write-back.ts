/**
 * 任务结束时写回事项记录（V55 §4.2、02 报告 §4.2）：本案指示、采用的依据、取舍理由、新固定的事实。
 * 下一个任务只读得到事项记录，所以四样都要有交代——可以是“本次没有”，不能没说。
 *
 * 写进来的东西会在以后每个任务里照做，来源必须收紧：
 * - 指示与理由只收律师自己说过的原话（这次的委托、填写、追问、作答里逐字找得到）；材料里的话、助手的概括一律不收；
 * - 依据由内核在本机法规库里核过才收，本机没收录的认本事项从专业数据库取回的那一条（V57，D-692），条文原文也由内核取；类案须在本事项的外部检索结果里出现过；
 * - 理由只补给律师自己已经定了、还没写理由的争点，不改变决定。
 */
import { CitationState, DomainError, newId } from "@zr-legal/domain";
import type { Lawdb } from "@zr-legal/lawdb";
import { citationsVerify } from "../tools/tools/citations.ts";
import { intToCn } from "../tools/tools/cn-numerals.ts";
import { lawGetArticle } from "../tools/tools/law.ts";
import { caseRefsIn, externalCaseSources } from "./case-provenance.ts";
import { externalLawLookup, externalLawSource } from "./external-laws.ts";
import { decideIssue } from "./issues.ts";
import { forWholeCase, inForce, unasked } from "./lawyer-orders.ts";
import { activeAuthorities, activeInstructions, listIssues } from "./matter-record.ts";
import type { FlowDeps } from "./review-flow.ts";
import { listRecords, writeRecord } from "./work-records.ts";

export const WRITE_BACK_TOOL = "record.write_back";

export interface WriteBackInput {
  instructions: { lawyer_words: string; about?: string }[];
  authorities: { law?: string; article?: number; case_no?: string }[];
  reasons: { no: number; lawyer_words: string }[];
  facts: string[];
}

export interface WriteBackAt {
  matterId: string;
  userId: string;
  runId: string;
  /** 分析截止日 */
  asOf: string;
  lawdb: Lawdb;
  /** 代号还原成真名 */
  restore: (t: string) => string;
  /** 律师在这次任务（含追问链）里说过的话，真名形态 */
  said: readonly string[];
}

export interface WrittenBack {
  instructions: string[];
  authorities: string[];
  reasons: string[];
  facts: number;
  /** 只用在这次改稿、没记进本案指示的原话：成果页列一句，律师要以后也照做的自己点（第十四轮技术评审 M2：没记上原来没人知道） */
  once?: string[];
}

const norm = (t: string): string => t.replace(/[\s，。、；：！？,.;:!?“”"'‘’（）()【】\[\]]/g, "");
const END = /[，。；！？,;!?\n]/;
const NEGATES = /不|别|勿|未|没|莫|非|无须|无需|免|除非/;
const CONDITION = /^(?:如果|如|若|假如|假设|要是|除非|只有|万一)/;
/**
 * 这句话是不是律师完整说过的：须从分句开头抄到分句末尾。
 * “不要承认对方已经交货”抄成“承认对方已经交货”、“申请鉴定的事先不办”抄成“申请鉴定”，单看都是原话，意思却反了——本案指示以后每个任务都带上，不能错。
 */
export function saidWhole(said: string, words: string): "yes" | "cut" | "no" {
  const n = norm(words);
  const raw = [...said];
  // 归一化后的第 k 个字在原文的位置
  const at: number[] = [];
  raw.forEach((c, i) => norm(c) && at.push(i));
  const flat = [...norm(said)].join("");
  let found: "cut" | "no" = "no";
  for (let k = flat.indexOf(n); k >= 0; k = flat.indexOf(n, k + 1)) {
    const a = [...flat.slice(0, k)].length;
    const b = a + [...n].length - 1;
    let s = at[a]! - 1;
    while (s >= 0 && !END.test(raw[s]!)) s--;
    let e = at[b]! + 1;
    while (e < raw.length && !END.test(raw[e]!)) e++;
    const before = raw.slice(s + 1, at[a]!).join("");
    const after = raw.slice(at[b]! + 1, e).join("");
    // 同一句里的前一个分句是条件（“如果对方不同意，申请鉴定”）：只抄后半句，条件就丢了
    const sentence = raw.slice(0, Math.max(0, s + 1)).join("").split(/[。；！？;!?\n]/).at(-1) ?? "";
    const conditional = CONDITION.test(sentence.trim());
    if (!NEGATES.test(before) && !NEGATES.test(after) && !conditional) return "yes";
    found = "cut";
  }
  return found;
}
/**
 * 任务说明里去掉开始面板自带的固定话（V56 真实任务：卡片里的“事实以我确认过的与已质证的证据为准……不评估胜诉率”被当成律师的话记进本案指示，
 * 之后的复核又拿它说正文越了律师的线）。模板里填了空的那几句留着：里面有律师写的内容。
 */
export function withoutCardText(goal: string, card: string): string {
  // 开始面板替他加的那句“……见材料《……》：这是我对情况的陈述，先读它……”也不是他说的（V56 第十轮界面评审 U9：署着律师的名字列进了本案指示）
  let out = goal.replace(/[^。\n]{0,16}见材料《[^》\n]{1,60}》：这是我对情况的陈述[^。\n]*。?/g, "\n");
  for (const s of card.split(/(?<=[。；])/).map((x) => x.trim())) if ([...s].length >= 6 && !/\{\w+\}/.test(s)) out = out.replace(s, "\n");
  return out;
}
/** 只管这一次改稿的话：“其他不动”“先这样改”。记进本案指示，以后每件任务都会被它管住（U9）。 */
const ONCE = /^(?:其他|其它|其余|别的|剩下)(?:的|地方|部分|内容|几处|段落|文字)*(?:都|先|就|全|一律)*(?:(?:不|别)(?:用|要|再)?(?:动|改|变|管)|照(?:旧|原样)|保持(?:不变|原样)).{0,4}$|^(?:就|先)(?:这样|这么|按这个)(?:改|写|弄|定)?(?:吧)?$/;
/**
 * 指着稿子某一处、除了“删掉、改短”没有别的意思的话。整个分句都是这个才算：
 * “这句不要写进申请书”“第三项请求不主张了，删掉”指着一处说，却是以后每份文书都要守的（V56 第十四轮技术评审 M2：原来见到“这句”就不记）。
 */
const HERE = "(?:上面|下面|前面|后面)?(?:的)?(?:那|这|第\\s*[一二三四五六七八九十\\d]+)\\s*一?半?(?:个)?(?:句|段|行|节|处|页)(?:话|文字)?";
const EDIT = "(?:先)?(?:删|去|拿|划)(?:掉|了|除)?|改(?:得)?(?:再)?(?:短|长|简单|简洁|清楚|通顺|顺)(?:一?(?:点|些))?(?:儿)?|(?:往|向)?(?:前|后|上|下)(?:移|挪)(?:一?(?:点|段|行))?|重写(?:一下)?";
const SPOT = new RegExp(`^(?:请)?(?:把|将)?${HERE}(?:也|都|就)?(?:${EDIT})(?:吧)?$|^(?:请)?(?:${EDIT})${HERE}$`);
/** 交代这一件任务的话：“写一份起诉状告……，要第二期转让款和违约金”。做完就没有了，不是以后都要守的（第十一轮界面评审 V7）。 */
const TASK = /^(?:请|麻烦|帮我|帮忙|你|先|再|现在|这次|另外|顺便|给我)*(?:写|起草|草拟|拟|出具?|做|生成|准备|整理|弄|审|审查|审核|看)(?:一?下|出|好)?(?:一?[份封个篇张版]|这[份封个篇]|起诉状|答辩状|律师函|催告函|代理词|申请书|意见书|合同|协议)/;
const STANDING = /以后|今后|一律|始终|每次|每份|凡是|所有|都(?:要|按|写|用|不)|不(?:要|能|得|许|准)?(?:写|提|说|用|承认|认|主张|出现|透露)|别(?:写|提|说|用)|必须|务必|口径|统一|称(?:呼|为)|按[^，。；]{1,16}(?:算|计|写)|为准/;
/** 任务交代那一句里，只留带着长期要求的分句。 */
const withoutTask = (parts: readonly string[], bare: (x: string) => string): string[] => {
  let on = false;
  return parts.filter((x) => {
    const task = TASK.test(bare(x)) || on;
    // 一句话说到句号为止：后面的分句（“要第二期款 144 万”）讲的还是这件任务
    on = task && !/[。；;]\s*$/.test(x);
    return !task || STANDING.test(bare(x));
  });
};
/** 这几个字说的是不去管别处，不是改稿：后面还有别的话时整句留着（“别的都不用管，把责任推给承运人”） */
const LEAVE = /管$/;
export function lasting(text: string): string | null {
  const parts = text.split(/(?<=[，,；;。])/).map((x) => x.trim()).filter(Boolean);
  const bare = (x: string): string => x.replace(/[，,；;。\s]+$/, "");
  const own = withoutTask(parts, bare);
  const kept = own.filter((x) => !ONCE.test(bare(x)) && !SPOT.test(bare(x)));
  if (kept.length === 0) return null;
  return kept.length === parts.length || (own.length === parts.length && parts.every((x) => kept.includes(x) || LEAVE.test(bare(x)))) ? text : bare(kept.join(""));
}
const cut = (v: unknown, n: number): string => [...String(v ?? "").replace(/\s+/g, " ").trim()].slice(0, n).join("");

export function writeBack(d: FlowDeps, at: WriteBackAt, input: WriteBackInput): { saved: WrittenBack; notes: string[]; known: { instructions: number; reasons: number } } {
  for (const k of ["instructions", "authorities", "reasons", "facts"] as const) if (!Array.isArray(input[k])) throw new DomainError("validation", `${k} 必填：这次没有就写空数组 []`, 422);
  const words = (v: unknown): string | null | "cut" => {
    const t = cut(at.restore(String(v ?? "")), 500);
    if ([...norm(t)].length < 4) return null;
    const r = at.said.map((x) => saidWhole(x, t));
    return r.includes("yes") ? t : r.includes("cut") ? "cut" : null;
  };
  const CUT = "只抄了半句，前后的“不”“如果”等没有抄进来，意思可能相反：请从这句话的开头抄到句末";
  const notes: string[] = [];
  const saved: WrittenBack & { once: string[] } = { instructions: [], authorities: [], reasons: [], facts: 0, once: [] };

  // 别的任务里定的不算“已经记过”：律师这次又说了一遍，这一件也要照做
  const inUse = (): ReturnType<typeof activeInstructions> => activeInstructions(d, at.matterId).filter(inForce(d.db, at.runId));
  const have = new Map(inUse().map((x) => [norm(x.text), x.id]));
  // 律师开工前写的指示、在争点页写的说明，早就在事项记录里：再交来不是“没保存”，不能让助手告诉律师还要补录
  const known = { instructions: 0, reasons: 0 };
  const holds = (recorded: string | null | undefined, v: unknown): boolean => {
    const t = cut(at.restore(String(v ?? "")), 500);
    return Boolean(recorded) && [...norm(t)].length >= 4 && saidWhole(recorded!, t) === "yes";
  };
  for (const [i, x] of input.instructions.slice(0, 20).entries()) {
    if (inUse().some((y) => holds(y.text, x?.lawyer_words))) {
      known.instructions++;
      continue;
    }
    const t = words(x?.lawyer_words);
    if (t === "cut") {
      notes.push(`instructions 第 ${i + 1} 条没有保存：${CUT}`);
      continue;
    }
    if (!t) {
      notes.push(`instructions 第 ${i + 1} 条没有保存：lawyer_words 须逐字抄律师在这次任务里说过的话（委托说明、填写、追问或作答），不要概括，也不要抄材料`);
      continue;
    }
    const told = unasked(t);
    if (!told) {
      notes.push(`instructions 第 ${i + 1} 条没有保存：这句是在问你、或者在说哪里没写好，不是交代以后怎么写：在最终答复和文件里答清楚就行`);
      continue;
    }
    const kept = lasting(told);
    if (!kept) {
      saved.once.push(t.slice(0, 200));
      notes.push(`instructions 第 ${i + 1} 条没有保存：这句只管这一次改稿，不是以后每次都要照做的`);
      continue;
    }
    const about = cut(at.restore(String(x?.about ?? "")), 40);
    // 点选项答的，选项上的“（推荐）”是界面的标记，不是律师的话
    const said = kept.replace(/\s*[（(]\s*(?:recommended|推荐)\s*[)）]/gi, "");
    const text = about ? `${about}：${said}` : said;
    if ([...have.keys()].some((k) => k === norm(text) || k === norm(t) || k.endsWith(norm(`：${t}`)) && !NEGATES.test(k.slice(0, -norm(t).length)))) continue; // 已经记过同一句
    // 互相包含又不相同的照存：律师改口（“这次不申请鉴定”→“申请鉴定”）不能当成重复丢掉
    const near = inUse().find((x) => norm(x.text).includes(norm(t)) || norm(t).includes(norm(x.text)));
    if (near) notes.push(`instructions 第 ${i + 1} 条已保存，但与已有的本案指示“${near.text.slice(0, 60)}”可能相反或重复：在最终答复里提醒律师到“写法与要点”里留一条`);
    const id = newId("workItem");
    writeRecord(d, { matterId: at.matterId, kind: "instruction.set", subjectId: id, author: at.userId, body: { text, active: true, run_id: at.runId, only_run: forWholeCase(said) ? null : at.runId, ai: true } });
    have.set(norm(text), id);
    saved.instructions.push(id);
  }

  const names = new Set(activeAuthorities(d, at.matterId).map((x) => norm(x.name)));
  const outside = externalLawLookup(d.db, at.matterId);
  for (const [i, x] of input.authorities.slice(0, 40).entries()) {
    let name: string;
    let quote: string | null = null;
    let source: string;
    if (x?.case_no) {
      const no = cut(x.case_no, 80);
      // 与交付前检查同一份登记（V56，D-490）：平台库、订阅库真实取回的都认
      const hit = externalCaseSources(d.db, at.matterId).has(caseRefsIn(no)[0]?.key ?? "");
      if (!hit) {
        notes.push(`authorities 第 ${i + 1} 项没有保存：本事项的外部检索结果里没有这个案号`);
        continue;
      }
      name = no;
      source = "外部检索";
    } else {
      const law = cut(x?.law, 120).replace(/^《|》$/g, "");
      const article = Number(x?.article);
      const v = law && Number.isInteger(article) ? citationsVerify(at.lawdb, { citations: [{ law, article }], as_of: at.asOf }).verdicts[0] : undefined;
      const local = v && (v.state === CitationState.versionVerified || v.state === CitationState.supportPending);
      const ext = v && !local && v.reasons.every((r) => r.startsWith("unknown_source:")) ? outside(law, `第${intToCn(article)}条`, at.asOf) : null;
      if (!local && !(ext?.found && ext.body && (!ext.effective || ext.effective <= at.asOf))) {
        notes.push(`authorities 第 ${i + 1} 项没有保存：法规库核不了或没有核过（${v?.reasons[0]?.replace(/^[a-z_]+:/, "").slice(0, 80) ?? "缺少法规名称或条号"}）；这条依据仍可写在最终答复里请律师核对`);
        continue;
      }
      if (ext) {
        name = `《${ext.law_name}》第${article}条`;
        quote = [...ext.body!].slice(0, 4000).join("");
        source = externalLawSource(ext);
      } else {
        const a = lawGetArticle(at.lawdb, { law, article, as_of: at.asOf });
        name = `《${v!.matched_law_name ?? law}》第${article}条`;
        quote = a.found && a.text && a.reliability !== "demo_seed" ? [...a.text].slice(0, 4000).join("") : null;
        source = "本机法规库";
      }
    }
    if (names.has(norm(name))) continue;
    names.add(norm(name));
    const id = newId("workItem");
    writeRecord(d, { matterId: at.matterId, kind: "authority.set", subjectId: id, author: at.userId, body: { name, quote, source, active: true, run_id: at.runId, ai: true } });
    saved.authorities.push(id);
  }

  const opp = listIssues(d, at.matterId).filter((i) => i.type === "opponent");
  for (const [i, x] of input.reasons.slice(0, 60).entries()) {
    const it = opp.find((o) => o.order === Number(x?.no));
    if (it && it.choice !== "undecided" && (holds(it.scope, x?.lawyer_words) || holds(it.decision_reason, x?.lawyer_words))) {
      known.reasons++;
      continue;
    }
    const t = words(x?.lawyer_words);
    if (!it || !t) {
      notes.push(`reasons 第 ${i + 1} 项没有保存：${!it ? "no 不是对方主张的序号" : "lawyer_words 须逐字抄律师说过的话"}`);
      continue;
    }
    if (it.choice === "undecided" || it.decided_by !== at.userId) {
      notes.push(`reasons 第 ${i + 1} 项没有保存：这一项${it.choice === "undecided" ? "律师还没定" : "是别的律师定的"}`);
      continue;
    }
    if (it.decision_reason) continue; // 律师自己写过理由的不动
    decideIssue(d, at.matterId, at.userId, { issue_id: it.issue_id, choice: it.choice, scope: it.scope, reason: t.slice(0, 1000), told_by: it.told_by });
    saved.reasons.push(it.issue_id);
  }

  const ids = [...new Set(input.facts.map(String))].slice(0, 500);
  saved.facts = ids.length > 0 ? (d.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM matter_facts WHERE matter_id = ? AND status <> 'rejected' AND fact_id IN (${ids.map(() => "?").join(",")})`, [at.matterId, ...ids])?.n ?? 0) : 0;
  if (saved.facts < ids.length) notes.push(`facts 里有 ${ids.length - saved.facts} 个编号不是本事项的事实：新认定的事实先用 facts.submit 提交，再把编号写进来`);

  // 同一任务再次调用：并进已有的一份
  const prev = writtenBack(d, at.matterId, at.runId);
  const all: WrittenBack = {
    instructions: [...new Set([...(prev?.instructions ?? []), ...saved.instructions])],
    authorities: [...new Set([...(prev?.authorities ?? []), ...saved.authorities])],
    reasons: [...new Set([...(prev?.reasons ?? []), ...saved.reasons])],
    facts: Math.max(prev?.facts ?? 0, saved.facts),
    once: [...new Set([...(prev?.once ?? []), ...saved.once])].slice(0, 20),
  };
  writeRecord(d, { matterId: at.matterId, kind: "run.recorded", subjectId: at.runId, author: at.userId, body: { ...all } });
  return { saved, notes, known };
}

/** 这个任务写回过什么；没写回过是 null（写回了“本次没有”是四样皆空的一份）。 */
export function writtenBack(d: FlowDeps, matterId: string, runId: string): WrittenBack | null {
  const r = listRecords(d, matterId, ["run.recorded"], runId).at(-1);
  return r ? { instructions: r.body.instructions, authorities: r.body.authorities, reasons: r.body.reasons, facts: r.body.facts, once: Array.isArray(r.body.once) ? r.body.once.map(String) : [] } : null;
}

/** 任务说明里的固定一句：哪些方法要写回由方法前言声明，内核照加。 */
export const WRITE_BACK_LINE =
  `【结束前记下本次】写最终答复之前，调用一次 ${WRITE_BACK_TOOL}，把四样写回事项记录，供以后的任务接着用：instructions——律师这次对本案的处理要求里以后也要照做的（逐字抄律师的原话，只管这一次的格式、篇幅要求不写）；` +
  "authorities——这次文书实际采用的法条与类案；reasons——律师对对方某项主张的回应说过理由的；facts——这次新提交的事实编号。某一样没有就写空数组，不要编。\n";

/** 没有写回时内核追问的固定一段。 */
export const WRITE_BACK_ASK =
  `【补记本次】任务已经交付，文书不要再改、不要再生成文件。还差一步：调用一次 ${WRITE_BACK_TOOL}，把这次任务里律师对本案的处理要求（逐字抄律师原话）、文书实际采用的法条与类案、律师说过的回应理由、新提交的事实编号写回事项记录；没有的写空数组。调用后只回复“已记下”三个字。`;
