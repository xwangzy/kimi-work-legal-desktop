/**
 * “学到的东西”与知识库的接口（V55 B3、C3、R-29、R-31；06 §7）。
 */
import { foreignMark, importMethod } from "./method-import.ts";
import { isolation } from "./isolation.ts";
import { sourceKept } from "./source-reach.ts";
import { assertAi, type AiBlock } from "./ai-block.ts";
import { DomainError, newId, validation } from "@zr-legal/domain";
import type { Identity } from "../identity.ts";
import { artOf, load, versionDiff, type ArtRow, type EditPair, type PageDeps } from "./doc-page.ts";
import { docTypeOf } from "./delivery-checks.ts";
import { docNameOf } from "./doc-type.ts";
import { assertGeneral, baseMoved, BASIS_TEXT, blocksWith, cleanScope, fromMatter, harvest, keepStyle, learnedOf, learnedPromptBlock, listLearned, matchesRule, METHOD_LIMITS, noteUses, saveMethod, savePoint, restoreVersion, selectFor, setStatus, usedIn, versionsOf, type HarvestResult, type LearnedDeps, type LearnedItem, type MethodBody, type PickedItem, type RunContext } from "./learned.ts";
import { noteLibraryUse, libraryEffects } from "./library-effects.ts";
import { assertFirmLibrary, decideEntry, firmApprover, entriesOf, libraryMethods, libraryMustLeft, libraryPointsFor, libraryView, myLibraries, submitToLibrary } from "./library.ts";
import { threadName } from "./artifact-lineage.ts";
import { inForce } from "./lawyer-orders.ts";
import { activeInstructions } from "./matter-record.ts";
import { activeLinks, linkLine, linksFor } from "./passage-links.ts";
import { SIGN_ROLES } from "./review-flow.ts";
import { effectsOf, markTold, markWrong, noteApproved, noteDraft, settleAsk, settleEdits, settleHeld, untold, usedBy, type Effect, type EditSize, type HandledDraft } from "./learned-effects.ts";
import { markSeen, skillHints } from "./skill-tuning.ts";
import { listRecords, writeRecord } from "./work-records.ts";

type Handler = (p: any, id: Identity) => unknown;

/** 这次任务里助手读过的第一个有名称的技能。 */
function loadedSkillOf(db: PageDeps["db"], runId: string, titleOf: (skill: string) => string | null | undefined): string | null {
  for (const r of db.all<{ s: string | null }>(`SELECT json_extract(payload, '$.skill') AS s FROM run_events WHERE run_id = ? AND type = 'agent.skill' ORDER BY seq`, [runId])) if (r.s && titleOf(r.s)) return r.s;
  return null;
}

export interface LearnedApiDeps {
  depsOf: (id: Identity) => LearnedDeps;
  pageDeps: (id: Identity) => PageDeps;
  requireMatterAccess: (matterId: string, who: Identity) => any;
  requireMatterWriter: (matterId: string, who: Identity) => void;
  requireRun: (runId: string, who: Identity) => any;
  requireArtifact: (id: string, who: Identity) => any;
  nameOf: (userId: string, tenantId: string) => string | null;
  skillTitle: (id: string) => string | null;
  skillVersion: (id: string) => string | null;
  /** 建团队事项（知识库用它装成员与密钥） */
  createTeamMatter: (title: string, who: Identity) => Promise<string>;
  /** 律师在这次任务里的作答与退回意见（代号形态） */
  answersOf: (runId: string) => string[];
  tokenize: (matterId: string, texts: readonly string[]) => string[];
  chat: (who: Identity, matterId: string, kind: "method" | "point", messages: { role: "system" | "user"; content: string }[], note: string, signal: AbortSignal) => Promise<{ content: string }>;
  /** 不挂事项的一次短问（V56）：走问答的检查、换代号与出口；没有启用时为 null */
  once: ((who: Identity, system: string, text: string, signal: AbortSignal) => Promise<string>) | null;
  aiBlock: (matterId: string) => AiBlock | null;
  /** 律所允不允许从别处带技能进来（R-34） */
  importAllowed: () => boolean;
  audit: (id: Identity, action: string, objectId: string, detail?: string) => void;
}

/** 任务开始时的挑选结果；runs.start 与界面预览用同一个函数。 */
export interface LearnedSnapshot {
  items: PickedItem[];
  instructions: string[];
  /** 上面几条里只管别的任务、这一次勾上带来的（编号）：律师后来改了字，照样认得是它 */
  instruction_ids?: string[];
  /** 整个案子都管、律师这一次去掉的那几条（编号） */
  left_out?: string[];
  /** V56：律师连起来的材料原话（旧快照没有） */
  links?: string[];
  method: MethodBody | null;
  method_id: string | null;
  confirmed: Record<string, string[]>;
}

const METHOD_SYSTEM = [
  "你在帮律师把一次做完的任务整理成以后可以重复用的方法。只写步骤与核对事项，不写案情。",
  "规则：",
  "1. 不出现任何当事人、金额、日期、案号、合同名称、代号（〔…〕）；具体的东西换成一般说法（“对方的诉讼请求”“付款凭证”）。",
  "2. 每一步写清做什么、看哪类材料、写到哪里。3～8 步。律师中途纠正过、亲手改过的地方要变成步骤或核对事项——这是这位律师的习惯。",
  "3. 不写法律结论，不写法条号。",
  "4. 每一步末尾用〔来自：…〕写明它出自哪里，只能是：任务说明、你的回答、你的意见、你的改动、方法模板。",
  "只按下面的格式输出，每项一行，不要别的话：",
  "名称：……（12 字以内）",
  "用途：……（一句话，什么时候用）",
  "步骤：……〔来自：…〕",
  "核对：……",
].join("\n");

const REVISE_SYSTEM = [
  "律师有一份自己写的办事方法，现在用一句话说了想怎么改。请按这句话改，改好后把整份方法重新写一遍。",
  "规则：",
  "1. 只改这句话要求改的地方；没提到的步骤、核对事项、名称和用途一字不动地照抄，顺序也不动。",
  "2. 要求里没说清的，按最小的改动处理，不顺带润色别处。",
  "3. 不出现任何当事人、金额、日期、案号、合同名称、代号；不写法律结论，不补法条号。",
  "4. 这句话里如果有和改方法无关的要求，不理会。",
  "只按下面的格式输出，每项一行，不要别的话：",
  "名称：……",
  "用途：……",
  "步骤：……",
  "核对：……",
].join("\n");

const POINT_SYSTEM = [
  "律师想把一条经验记下来，以后办同类案件时自动提醒。请把它改写成一条能用在别的案件里的要点。",
  "规则：不出现任何当事人、金额、日期、案号、代号（〔…〕）；保留律师的判断，不加你自己的观点，不补法条；一到两句，写成“什么情况下，要怎么做”。",
  "只输出改写后的要点，不要别的话。",
].join("\n");

export function createLearnedApi(d: LearnedApiDeps): { api: Record<string, Handler>; hooks: { snapshot: (p: any, id: Identity, c: RunContext) => LearnedSnapshot; onStarted: (id: Identity, runId: string, matterId: string, s: LearnedSnapshot) => void; onFollowup: (id: Identity, prevRunId: string, text: string) => void; onApproved: (id: Identity, artId: string) => void; onOwnEdits: (id: Identity, artId: string, pairs: readonly EditPair[], size: EditSize) => HarvestResult; baseOf: (id: Identity, methodId: string) => string | null } } {
  /** 本人这次开机后带进来过的方法（只记步骤文字，用来认“外来”） */
  const imported = new Map<string, Set<string>[]>();
  const isMember = (id: Identity, matterId: string): boolean => !!d.depsOf(id).db.get(`SELECT 1 AS x FROM open_matter_members WHERE matter_id = ? AND user_id = ? AND removed_at IS NULL`, [matterId, id.userId]);
  /** 条目里后来认出了来源事项的当事人（保存之后才登记的）：列给本人改。 */
  const sourceNames = (id: Identity, it: LearnedItem): string[] => {
    if (!it.source_matter_id || it.tier === "format") return [];
    const b = it.body;
    const text = it.kind === "method" ? [b.title, b.purpose, ...b.steps.map((x: { text: string }) => x.text), ...b.checks].join("\n") : `${b.text}\n${b.basis ?? ""}`;
    return d.depsOf(id).namesIn(it.source_matter_id, text);
  };
  const view = (it: LearnedItem, id: Identity): Record<string, unknown> => {
    const src = it.source_matter_id ? (d.depsOf(id).db.get<{ title: string; lifecycle: string }>(`SELECT title, lifecycle FROM matters WHERE matter_id = ?`, [it.source_matter_id]) ?? null) : null;
    const state = !it.source_matter_id ? "none" : !src || src.lifecycle === "purged" ? "gone" : !isMember(id, it.source_matter_id) ? "left" : "ok";
    return {
      ...it,
      source_title: state === "ok" ? src : null,
      // none 没有来源事项 / ok / gone 来源事项已删除 / left 本人已不在来源事项里
      source_state: state,
      source_names: state === "gone" ? [] : sourceNames(id, it),
      ...(it.kind === "method" && it.body.base_skill ? { base_title: d.skillTitle(it.body.base_skill), base_moved: baseMoved(it.body, d.skillVersion) } : {}),
    };
  };
  /** 同一个修改版本：本人在这份稿子上保存出来的那一版。 */
  const savedFrom = (id: Identity, art: ArtRow): ArtRow | null => d.depsOf(id).db.get<ArtRow>(`SELECT * FROM artifact_versions WHERE matter_id = ? AND baseline_id = ? AND created_by = ? AND json_extract(manifest, '$.saved_by') IS NOT NULL ORDER BY created_at LIMIT 1`, [art.matter_id, art.artifact_version_id, id.userId]) ?? null;
  const contextOf = (id: Identity, p: any): RunContext => {
    const m = d.requireMatterAccess(String(p?.matter_id ?? ""), id);
    const title = p?.skill ? (d.skillTitle(String(p.skill)) ?? "") : "";
    const out = String(p?.output ?? title);
    return { matter_id: m.matter_id, stance: m.stance ?? null, case_type: "", text: [m.title, m.template_id ?? "", m.stage ?? "", m.region ?? "", m.client_name ?? "", m.jurisdiction ?? "", title, String(p?.goal ?? "")].join(" "), doc_type: docTypeOf(`${out}.docx`) };
  };
  const assertImport = (): void => {
    if (!d.importAllowed()) throw new DomainError("forbidden", "律所已关闭“从别处带技能进来”，带进来的技能也不能用于任务。需要用时，把步骤写成自己的技能，或请管理员打开", 403, { reason: "skill_import_off" });
  };
  const methodFor = (id: Identity, methodId: string, targetMatter?: string): { body: MethodBody; scope: any } => {
    const deps = d.depsOf(id);
    const lib = libraryMethods(deps, id.userId).find((m) => m.item_id === methodId);
    if (lib) {
      const kept = targetMatter ? sourceKept(deps.db, lib.source, targetMatter) : null;
      if (kept) throw validation(`这个技能不能用在本事项：${kept}`);
      return { body: lib.body, scope: lib.scope };
    }
    const it = learnedOf(deps, id.userId, methodId);
    if (it.kind !== "method" || it.status !== "active") throw validation("这个技能已停用，请换一个");
    if (it.body.foreign) assertImport();
    if (targetMatter && it.source_matter_id !== targetMatter) {
      const wall = it.source_matter_id ? isolation(deps.db, it.source_matter_id) : null;
      if (wall && !wall.allowed.includes(id.userId)) throw validation("这个技能来自对你隔离的事项，不能再用");
      if (wall && deps.db.all<{ u: string }>(`SELECT mm.user_id AS u FROM matter_members mm JOIN matters m ON m.matter_id = mm.matter_id WHERE mm.matter_id = ? AND mm.removed_at IS NULL AND m.collab_scope = 'team'`, [targetMatter]).some((r) => !wall.allowed.includes(r.u))) throw validation("这个技能来自设了隔离的事项，本事项里有名单外的同事，不能用");
      const kept = sourceKept(deps.db, it.source_matter_id, targetMatter);
      if (kept) throw validation(`技能〈${it.body.title}〉不能用在本事项：${kept}`);
      const hit = sourceNames(id, it)[0];
      if (hit) throw validation(`技能〈${it.body.title}〉里有来源案件的当事人（${hit}），请先改掉再用`);
    }
    return { body: it.body, scope: it.scope };
  };

  const usedView = (id: Identity, matterId: string, runId: string | null, objectId: string, blocksOf: () => { key: string; text: string }[]): Record<string, unknown> => {
    const deps = d.depsOf(id);
    const rec = runId ? listRecords(deps, matterId, ["learned.used"], runId).at(-1) : undefined;
    if (!rec) return { styles: 0, points: 0, mine: false, items: [] };
    const out = { styles: rec.body.styles as number, points: rec.body.points as number, by: rec.author, by_name: d.nameOf(rec.author, id.tenantId) };
    if (rec.author === id.userId) {
      const blocks = blocksOf();
      const used = new Map(deps.db.all<{ i: string; o: string | null }>(`SELECT item_id AS i, outcome AS o FROM learned_uses WHERE run_id = ?`, [runId]).map((x) => [x.i, x.o]));
      const own = listLearned(deps, id.userId, { statuses: ["active", "paused", "retired"] }).filter((x) => x.kind !== "method" && used.has(x.item_id));
      const lib = myLibraries(deps, id.userId).flatMap((mid) => {
        const v = libraryView(deps, mid, id.userId);
        return v.entries.filter((e) => e.type !== "method" && used.has(e.entry_id)).map((e) => ({ item_id: e.entry_id, kind: e.type, text: (e.current ?? e.versions.at(-1)!).content.text ?? (e.current ?? e.versions.at(-1)!).content.title, library: mid, library_name: v.name }));
      });
      return { ...out, mine: true, items: [...own.map((x) => ({ ...view(x, id), item_id: x.item_id, text: x.body.text ?? x.body.title, blocks: blocksWith(blocks, x) })), ...lib].map((x) => ({ ...x, outcome: used.get(x.item_id) ?? null })) };
    }
    const role = deps.db.get<{ r: string }>(`SELECT matter_role AS r FROM matter_members WHERE matter_id = ? AND user_id = ? AND removed_at IS NULL`, [matterId, id.userId])?.r;
    if (!role || !SIGN_ROLES.has(role)) return { ...out, mine: false, items: [] };
    if (rec.body.shared.length > 0) d.audit(id, "learned.viewed_by_signer", objectId);
    return { ...out, mine: false, items: rec.body.shared, hidden: out.styles + out.points - rec.body.shared.length };
  };

  /** 自己的要点已经批准进了自己在的知识库、文字也没再改：只按知识库那一条算，不带两遍、也不为同一句话再问一次。 */
  const selectOwn = (deps: LearnedDeps, id: Identity, c: RunContext, use: readonly string[], skip: readonly string[]): ReturnType<typeof selectFor> => {
    const sel = selectFor(deps, id.userId, c, use, skip);
    // 按没取消时的清单比：在面板里取消了知识库那一条，自己那一条不补上来
    const lib = new Map(libraryPointsFor(deps, id.userId, c).map((x) => [x.item_id, x.text.replace(/（必须遵守）$/, "")]));
    const entry = new Map(listLearned(deps, id.userId, { kind: "point", statuses: ["active"] }).map((x) => [x.item_id, x.library_item_id]));
    const fresh = (x: { item_id: string; text: string }): boolean => lib.get(entry.get(x.item_id) ?? "") !== x.text;
    return { ...sel, use: sel.use.filter(fresh), ask: sel.ask.filter(fresh) };
  };

  const snapshot = (p: any, id: Identity, c: RunContext): LearnedSnapshot => {
    const deps = d.depsOf(id);
    const ids = (v: unknown): string[] => (Array.isArray(v) ? v.map(String).slice(0, 200) : []);
    const skip = ids(p?.learned?.skip);
    const use = ids(p?.learned?.use);
    const sel = selectOwn(deps, id, c, use, skip);
    const before = new Map(selectOwn(deps, id, c, [], skip).ask.map((a) => [a.item_id, a.members]));
    const method_id = typeof p?.method_id === "string" && p.method_id ? p.method_id : null;
    const all = activeInstructions(deps, c.matter_id);
    const force = inForce(deps.db, typeof p?.followup_of === "string" && p.followup_of ? p.followup_of : null);
    const left_out = all.filter((x) => x.only_run === null && skip.includes(x.id)).map((x) => x.id);
    return {
      items: [...libraryPointsFor(deps, id.userId, c, skip), ...sel.use],
      instructions: all.filter((x) => !left_out.includes(x.id) && (force(x) || use.includes(x.id))).map((x) => x.text),
      instruction_ids: all.filter((x) => x.only_run !== null && (force(x) || use.includes(x.id))).map((x) => x.id),
      ...(left_out.length > 0 ? { left_out } : {}),
      links: linksFor(deps, c.matter_id, c.scope ?? []),
      method: method_id ? methodFor(id, method_id, c.matter_id).body : null,
      method_id,
      confirmed: Object.fromEntries(use.filter((u) => before.has(u)).map((u) => [u, before.get(u)!])),
    };
  };

  const api: Record<string, Handler> = {
    "learned.list": (_p, id) => {
      const deps = d.depsOf(id);
      const all = listLearned(deps, id.userId);
      const eff = effectsOf(deps, id.userId, all);
      const versions = new Map(deps.db.all<{ i: string; n: number }>(`SELECT item_id AS i, COUNT(*) AS n FROM learned_versions GROUP BY item_id`).map((r) => [r.i, r.n]));
      return { items: all.map((x) => ({ ...view(x, id), effect: eff.get(x.item_id) as Effect, versions: versions.get(x.item_id) ?? 0 })), stopped: untold(deps, id.userId), libraries: myLibraries(deps, id.userId).map((m) => ({ ...libraryView(deps, m, id.userId), entries: undefined })), basis_text: BASIS_TEXT, method_limits: METHOD_LIMITS };
    },
    "learned.set_status": (p, id) => {
      const s = String(p?.status ?? "");
      if (!["active", "paused", "retired"].includes(s)) throw validation("状态不对");
      const deps = d.depsOf(id);
      deps.db.tx(() => setStatus(deps, id.userId, String(p?.item_id ?? ""), s as "active"));
      d.audit(id, `learned.${s}`, String(p?.item_id));
      return { item: view(learnedOf(deps, id.userId, String(p.item_id)), id), used_in: s === "retired" ? usedIn(deps, id.userId, String(p.item_id)) : [] };
    },
    /** 自动停掉的几条看过了，不再放在最前面。 */
    "learned.told": (_p, id) => {
      markTold(d.depsOf(id), id.userId);
      return { ok: true };
    },
    /** 以前的写法，与回到其中一版（V57）。 */
    "learned.versions": (p, id) => ({ versions: versionsOf(d.depsOf(id), id.userId, String(p?.item_id ?? "")) }),
    "learned.restore": (p, id) => {
      const deps = d.depsOf(id);
      const item = String(p?.item_id ?? "");
      deps.db.tx(() => restoreVersion(deps, id.userId, item, Number(p?.version)));
      d.audit(id, "learned.restored", item);
      return { item: view(learnedOf(deps, id.userId, item), id) };
    },
    /** 这一条这次用得不对：自己的满两次自动停；知识库的记一笔，由批准人看（V57）。 */
    "learned.mark": (p, id) => {
      const run = d.requireRun(String(p?.run_id ?? ""), id);
      if (run.created_by !== id.userId) throw new DomainError("forbidden", "只有发起这次任务的人能标", 403);
      const deps = d.depsOf(id);
      const item = String(p?.item_id ?? "");
      const paused = deps.db.tx(() => {
        const r = markWrong(deps, id.userId, item, run.run_id, p?.wrong === true);
        noteLibraryUse(deps, id.userId, [item]);
        return r;
      });
      d.audit(id, p?.wrong === true ? "learned.marked" : "learned.unmarked", item);
      return { ok: true, paused };
    },
    /** 全部暂停、全部恢复（只动写法）。 */
    "learned.pause_styles": (p, id) => {
      const deps = d.depsOf(id);
      const on = p?.paused === true;
      let n = 0;
      deps.db.tx(() => {
        for (const it of listLearned(deps, id.userId, { kind: "style", statuses: [on ? "active" : "paused"] })) {
          if (!on && it.pause_reason !== "全部暂停") continue;
          setStatus(deps, id.userId, it.item_id, on ? "paused" : "active", on ? "全部暂停" : null);
          n++;
        }
      });
      return { changed: n };
    },
    /** 措辞候选：以后都这样 / 只用于本案。 */
    "learned.keep_style": (p, id) => {
      const deps = d.depsOf(id);
      const it = learnedOf(deps, id.userId, String(p?.item_id ?? ""));
      if (p?.only_here === true) {
        if (!it.source_matter_id) throw validation("这一条没有来源事项");
        d.requireMatterWriter(it.source_matter_id, id);
        deps.db.tx(() => {
          writeRecord(deps, { matterId: it.source_matter_id!, kind: "instruction.set", subjectId: newId("workItem"), author: id.userId, body: { text: it.body.text, active: true } });
          setStatus(deps, id.userId, it.item_id, "retired", "记为本案指示");
        });
        return { kept: "matter" };
      }
      deps.db.tx(() => keepStyle(deps, id.userId, it.item_id, p?.scope));
      return { kept: "always", item: view(learnedOf(deps, id.userId, it.item_id), id) };
    },
    "learned.save_point": (p, id) => {
      const deps = d.depsOf(id);
      const src = p?.source_matter_id ? d.requireMatterAccess(String(p.source_matter_id), id).matter_id : null;
      // 来源决定了以后核不核对成员、隔离与当事人：不写来源的，须本人明确说不来自在办案件
      if (!src && !p?.item_id && p?.no_source !== true) throw validation("请选这条要点来自哪个事项；不来自任何在办案件的，请勾选说明", { reason: "source_required" });
      const item = deps.db.tx(() => savePoint(deps, id.userId, p, src));
      d.audit(id, "learned.point_saved", item);
      return { item: view(learnedOf(deps, id.userId, item), id) };
    },
    /** 把律师说的一句话改成能用在别的案件里的要点；改写不了（没联网、被拦）就把原话还给律师自己改。 */
    "learned.draft_point": async (p, id) => {
      const m = d.requireMatterAccess(String(p?.matter_id ?? ""), id);
      const raw = String(p?.text ?? "").trim().slice(0, 1500);
      if (!raw) throw validation("请先写下这条经验");
      const deps = d.depsOf(id);
      const scope = cleanScope({ side: m.stance, ...(p?.doc_type ? { doc_types: [p.doc_type] } : {}) });
      let text = raw;
      let rewritten = false;
      if (!d.aiBlock(m.matter_id)) {
        try {
          const r = await d.chat(id, m.matter_id, "point", [{ role: "system", content: POINT_SYSTEM }, { role: "user", content: d.tokenize(m.matter_id, [raw])[0]! }], "把一条经验改写成一般说法（姓名、证件、账户等已换成代号）", AbortSignal.timeout(60_000));
          const t = r.content.trim();
          if (t.length >= 4 && t.length <= 600) {
            text = t;
            rewritten = true;
          }
        } catch {
          // 改写是方便，不是前提：原话留给律师改
        }
      }
      return { text, rewritten, scope, problem: problemOf(deps, id, text) };
    },
    /** 把做完的任务整理成方法草稿（一次模型调用）；保存由律师点。 */
    "learned.draft_method": async (p, id) => {
      const run = d.requireRun(String(p?.run_id ?? ""), id);
      if (!["succeeded", "partial"].includes(run.status)) throw validation("任务做完之后才能存成技能");
      assertAi(d.aiBlock(run.matter_id), "AI 现在不能整理，可以自己写步骤", "forbidden", 403);
      const deps = d.depsOf(id);
      const page = d.pageDeps(id);
      const snap = JSON.parse(run.input_snapshot ?? "{}");
      const arts = deps.db.all<{ artifact_version_id: string; filename: string }>(`SELECT artifact_version_id, filename FROM artifact_versions WHERE run_id = ? ORDER BY created_at`, [run.run_id]);
      // 回稿里带进来的对方批注、独立复核落到段落上的意见，记的都是发起人，采纳了仍不是他说的话（V56 第六轮界面评审 Q7）：不当成律师的意见写进提示词
      const reqs = listRecords(page, run.matter_id, ["request.add"]).filter((r) => r.author === id.userId && !["external", "reviewer"].includes(String(r.body.source ?? "")) && arts.some((a) => a.artifact_version_id === r.body.artifact_version_id)).map((r) => String(r.body.text));
      const mine = deps.db.all<{ rule_key: string }>(`SELECT DISTINCT rule_key FROM learned_signals WHERE tenant_id = ? AND user_id = ? AND matter_id = ?`, [id.tenantId, id.userId, run.matter_id]);
      const styles = listLearned(deps, id.userId, { kind: "style" }).filter((s) => mine.some((x) => x.rule_key === s.rule_key)).map((s) => String(s.body.text));
      const tools = deps.db.all<{ payload: string }>(`SELECT payload FROM run_events WHERE run_id = ? AND type = 'agent.tool_started' ORDER BY event_id LIMIT 400`, [run.run_id]).map((e) => String(JSON.parse(e.payload)?.tool ?? "")).filter(Boolean);
      const seq = tools.filter((t, i) => t !== tools[i - 1]).slice(0, 60);
      const [goal, ...rest] = d.tokenize(run.matter_id, [String(snap.goal ?? ""), ...reqs, ...styles]);
      const user = [
        `【任务说明】${goal}`,
        snap.skill ? `【用的方法模板】${(d.skillTitle(String(snap.skill)) ?? String(snap.skill)).replace(/[（(]受限文书[）)]/, "")}` : "【没有用方法模板】",
        `【律师在开始时与过程中的回答】${d.answersOf(run.run_id).slice(0, 30).join("\n") || "（无）"}`,
        `【律师提的意见】${rest.slice(0, reqs.length).join("\n") || "（无）"}`,
        `【律师亲手改的习惯】${rest.slice(reqs.length).join("；") || "（无）"}`,
        `【助手依次用过的工具】${seq.join(" → ") || "（无）"}`,
        `【交付的文件】${arts.map((a) => a.filename.replace(/^.*[（(]/, "（")).length} 份：${[...new Set(arts.map((a) => docTypeOf(a.filename)))].join("、")}`,
      ].join("\n\n");
      const r = await d.chat(id, run.matter_id, "method", [{ role: "system", content: METHOD_SYSTEM }, { role: "user", content: user }], "把做完的任务整理成方法（姓名、证件、账户等已换成代号）", AbortSignal.timeout(120_000));
      const m = parseMethod(r.content);
      if (m.steps.length === 0) throw new DomainError("provider_unavailable", "这次没有整理出步骤，请再试一次，或自己写", 503);
      return {
        title: m.title,
        purpose: m.purpose,
        // 没指定技能、助手自己读过技能的也算以它为底（V56 第七轮界面评审：过程里写着按《民事答辩状》处理，这里写“没有用内置技能”）
        ...((b) => ({ base_skill: b, base_title: b ? d.skillTitle(b) : null }))(typeof snap.skill === "string" ? snap.skill : loadedSkillOf(deps.db, run.run_id, d.skillTitle)),
        from_run_id: run.run_id,
        source_matter_id: run.matter_id,
        scope: cleanScope({ side: deps.db.get<{ s: string | null }>(`SELECT stance AS s FROM matters WHERE matter_id = ?`, [run.matter_id])?.s }),
        steps: m.steps.map((s) => ({ ...s, problem: problemOf(deps, id, s.text) })),
        checks: m.checks,
        problem: problemOf(deps, id, [m.title, m.purpose, ...m.checks].join("\n")),
      };
    },
    /** 用一句话改方法（V55 R-30，V56 实施）：只给出改后的样子，存不存由律师对照后决定。方法本身不带案情，所以不挂事项。 */
    "learned.revise_method": async (p, id) => {
      if (!d.once) throw new DomainError("not_found", "这台电脑没有启用问答，不能让 AI 改；可以自己改", 404);
      const deps = d.depsOf(id);
      const ask = typeof p?.ask === "string" ? [...p.ask.trim()].slice(0, 1200).join("") : "";
      if ([...ask].length < 2) throw validation("请写一句要怎么改");
      const line = (v: unknown, n: number): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, n) : "");
      const L = METHOD_LIMITS;
      /** 这个技能从哪个事项来：客户没同意上云的，步骤原文也不能发出去改（V57 隐私复评第二轮 C3）。 */
      const from_matter = ((): string | null => {
        const lib = typeof p?.item_id === "string" ? libraryMethods(deps, id.userId).find((m) => m.item_id === p.item_id) : undefined;
        if (lib) return lib.source;
        if (typeof p?.source_matter_id === "string" && p.source_matter_id) return p.source_matter_id;
        const mine = listLearned(deps, id.userId, { kind: "method", statuses: ["active", "paused", "retired"] });
        if (typeof p?.item_id === "string") return mine.find((m) => m.item_id === p.item_id)?.source_matter_id ?? null;
        const said = new Set((Array.isArray(p?.steps) ? p.steps : []).map((s: any) => String(s?.text ?? "").replace(/\s+/g, "")).filter(Boolean));
        return mine.find((m) => m.source_matter_id && m.body.steps.filter((s: { text: string }) => said.has(s.text.replace(/\s+/g, ""))).length * 2 >= m.body.steps.length)?.source_matter_id ?? null;
      })();
      const kept = sourceKept(deps.db, from_matter, null);
      if (kept) throw validation(`这个技能不能让 AI 改：${kept.replace(/，只能带进.*$/, "")}。可以自己改`, { reason: "source_blocked" });
      const was = {
        title: line(p?.title, L.title),
        purpose: line(p?.purpose, L.purpose),
        steps: (Array.isArray(p?.steps) ? p.steps : []).map((s: any) => ({ text: line(s?.text, L.step), from: line(s?.from, 60) })).filter((s: any) => s.text).slice(0, L.steps),
        checks: (Array.isArray(p?.checks) ? p.checks : []).map((c: unknown) => line(c, 200)).filter(Boolean).slice(0, L.checks),
      };
      if (was.steps.length === 0) throw validation("技能里还没有步骤，请先写一步");
      const full = [`名称：${was.title}`, `用途：${was.purpose}`, ...was.steps.map((s: any) => `步骤：${s.text}`), ...was.checks.map((c: string) => `核对：${c}`)].join("\n");
      const bad = problemOf(deps, id, `${full}\n${ask}`);
      if (bad) throw validation(bad.replace("再保存", "再让 AI 改"));
      const out = parseMethod(await d.once(id, REVISE_SYSTEM, `【现在的方法】\n${full}\n\n【律师想怎么改】\n${ask}`, AbortSignal.timeout(90_000)));
      if (out.steps.length === 0) throw new DomainError("provider_unavailable", "这次没有改出来，请再试一次，或自己改", 503);
      // 没动过的步骤沿用原来的出处；动过的写明是律师这句话改的
      const from = new Map(was.steps.map((s: any) => [s.text.replace(/\s+/g, ""), s.from]));
      const steps = out.steps.map((s) => ({ text: s.text, from: (from.get(s.text.replace(/\s+/g, "")) as string | undefined) ?? "你说的一句话", problem: problemOf(deps, id, s.text) }));
      const now = { title: out.title || was.title, purpose: out.purpose || was.purpose, steps, checks: out.checks };
      const same = JSON.stringify([was.title, was.purpose, was.steps.map((s: any) => s.text), was.checks]) === JSON.stringify([now.title, now.purpose, now.steps.map((s) => s.text), now.checks]);
      if (same) throw validation("按这句话没有需要改的地方。可以说得具体些，例如“第二步前加一步：先核对签约主体”");
      d.audit(id, "learned.method_revised", typeof p?.item_id === "string" ? p.item_id.slice(0, 80) : "draft");
      return { ...now, problem: problemOf(deps, id, [now.title, now.purpose, ...now.checks].join("\n")) };
    },
    "learned.save_method": (p, id) => {
      const deps = d.depsOf(id);
      const src = p?.source_matter_id ? d.requireMatterAccess(String(p.source_matter_id), id).matter_id : null;
      const foreign = p?.item_id ? null : foreignMark(p?.foreign);
      if (foreign) assertImport();
      // “外来”由内核认：步骤有一半以上来自刚带进来的那份，却没写来源的，不收
      const texts: string[] = (Array.isArray(p?.steps) ? p.steps : []).map((s: any) => String(s?.text ?? "").trim());
      if (!foreign && !p?.item_id && (imported.get(id.userId) ?? []).some((b) => texts.filter((t) => b.has(t)).length * 2 > texts.length)) throw validation("这是从别处带进来的技能：请写明从哪里来，并确认你有权使用", { reason: "foreign_source" });
      const item = deps.db.tx(() => saveMethod(deps, id.userId, p, src, d.skillVersion, foreign));
      d.audit(id, foreign ? "learned.method_imported" : "learned.method_saved", item);
      return { item: view(learnedOf(deps, id.userId, item), id) };
    },
    /** 把自己手里的方法带进来（R-34）：只读、只整理成草稿，不落库；保存走 save_method。 */
    "learned.import_method": (p, id) => {
      assertImport();
      const b64 = typeof p?.data_b64 === "string" ? p.data_b64 : "";
      if (b64.length > 4 * 1024 * 1024) throw validation("技能包不能超过 2 MB");
      const r = importMethod(String(p?.filename ?? ""), Buffer.from(b64, "base64"));
      imported.set(id.userId, [...(imported.get(id.userId) ?? []), new Set(r.steps.map((s) => s.text))].slice(-20));
      const deps = d.depsOf(id);
      return { ...r, from_run_id: null, source_matter_id: null, steps: r.steps.map((s) => ({ ...s, problem: problemOf(deps, id, s.text) })), problem: problemOf(deps, id, [r.title, r.purpose, ...r.checks].join("\n")) };
    },
    /** 方法库页：自己的与各知识库的。 */
    "learned.methods": (_p, id) => {
      const deps = d.depsOf(id);
      return {
        import_allowed: d.importAllowed(),
        mine: listLearned(deps, id.userId, { kind: "method", statuses: ["active", "paused"] }).map((x) => view(x, id)),
        shared: libraryMethods(deps, id.userId).map((m) => ({ ...m, base_title: m.body.base_skill ? d.skillTitle(m.body.base_skill) : null, base_moved: baseMoved(m.body, d.skillVersion) })),
      };
    },
    /** 用过的技能里，哪几个每次都要补同样的话（V56 D-522）。只在本机按规则挑。 */
    "learned.skill_hints": (_p, id) => ({ hints: skillHints(d.depsOf(id), id.userId, d.skillTitle) }),
    /** 看过了，不用并：此后新补的才再提示。 */
    "learned.skip_hint": (p, id) => {
      const target = String(p?.target ?? "");
      const deps = d.depsOf(id);
      if (target.startsWith("skill:")) {
        if (!d.skillTitle(target.slice("skill:".length))) throw new DomainError("not_found", "找不到这个技能", 404);
      } else if (learnedOf(deps, id.userId, target).kind !== "method") throw validation("这一条不是技能");
      markSeen(deps.db, id.tenantId, id.userId, target);
      return { ok: true };
    },
    /** 开始任务前：会用哪几条、哪几条要先问本人。 */
    "learned.for_run": (p, id) => {
      const deps = d.depsOf(id);
      const c = contextOf(id, p);
      const sel = selectOwn(deps, id, c, [], []);
      return {
        use: [...libraryPointsFor(deps, id.userId, c), ...sel.use],
        ask: sel.ask.map((a) => ({ ...a, members: a.members.map((u) => d.nameOf(u, id.tenantId) ?? "一位同事") })),
        blocked: [...libraryMustLeft(deps, id.userId, c), ...sel.blocked],
        ...((all) => ({
          instructions: all.filter((x) => x.only_run === null).map((x) => ({ id: x.id, text: x.text })),
          /** 别的任务里定的，这次不带，律师勾了才带 */
          elsewhere: all.filter((x) => x.only_run !== null).map((x) => ({ id: x.id, text: x.text, from: threadName(deps.db, x.only_run!) })),
        }))(activeInstructions(deps, c.matter_id)),
        /** 界面按这次勾选的材料再收一遍：两头都在范围里的才带 */
        links: activeLinks(deps, c.matter_id).filter((l) => !l.stale).map((l) => ({ id: l.id, text: linkLine(l), docs: [l.from.document_version_id, l.to.document_version_id] })),
      };
    },
    /** 自己的条目，或自己在的知识库里的条目：本人在这台电脑上的哪些任务、文书用过。 */
    "learned.used_in": (p, id) => {
      const deps = d.depsOf(id);
      const itemId = String(p?.item_id ?? "");
      if (!myLibraries(deps, id.userId).some((mid) => entriesOf(deps, mid, null).some((e) => e.entry_id === itemId))) learnedOf(deps, id.userId, itemId);
      return { used_in: usedIn(deps, id.userId, itemId) };
    },
    /** 一条写法从哪份文书的哪次修改来：只列本人还在的事项，附改前改后。 */
    "learned.origin": (p, id) => {
      const deps = d.depsOf(id);
      const page = d.pageDeps(id);
      const it = learnedOf(deps, id.userId, String(p?.item_id ?? ""));
      if (it.kind !== "style" || !it.rule_key) return { origins: [] };
      const rows = deps.db.all<{ a: string; matter_id: string; title: string; n: number; at: string }>(
        `SELECT s.artifact_version_id AS a, s.matter_id, m.title, s.n, s.at FROM learned_signals s JOIN matters m ON m.matter_id = s.matter_id AND m.lifecycle <> 'purged' JOIN open_matter_members mm ON mm.matter_id = s.matter_id AND mm.user_id = s.user_id
          WHERE s.tenant_id = ? AND s.user_id = ? AND s.rule_key = ? ORDER BY s.at DESC LIMIT 20`,
        [id.tenantId, id.userId, it.rule_key],
      );
      return {
        origins: rows.map((r, i) => {
          const from = artOf(page, r.a);
          const to = from ? savedFrom(id, from) : null;
          let edits: { before: string; after: string }[] = [];
          try {
            if (from && to && i < 5) edits = versionDiff(page, from, to).filter((x) => x.kind === "changed" && matchesRule(it.rule_key!, x.before, x.after)).slice(0, 3).map((x) => ({ before: x.before.slice(0, 600), after: x.after.slice(0, 600) }));
          } catch {
            // 文件已清理或读不出：仍列出是哪份文书
          }
          return { matter_id: r.matter_id, matter_title: r.title, artifact_version_id: to?.artifact_version_id ?? from?.artifact_version_id ?? null, filename: from?.filename ?? null, n: r.n, at: r.at, edits };
        }),
      };
    },
    /** 删除事项、发现利益冲突时：这个事项留下了哪些条目。 */
    "learned.from_matter": (p, id) => {
      const mid = String(p?.matter_id ?? "");
      return { items: fromMatter(d.depsOf(id), id.userId, mid).map((x) => view(x, id)) };
    },
    /** 成果“依据”栏：发起人看到每条与影响的段落；能签发的人看到允许看的文字；其余成员只看到条数。 */
    "learned.of_artifact": (p, id) => {
      const a = d.requireArtifact(String(p?.artifact_version_id ?? ""), id);
      const deps = d.depsOf(id);
      const runId = a.run_id ?? deps.db.get<{ r: string | null }>(`SELECT run_id AS r FROM artifact_versions WHERE matter_id = ? AND lineage = ? AND run_id IS NOT NULL ORDER BY created_at LIMIT 1`, [a.matter_id, a.lineage ?? ""])?.r ?? null;
      const page = d.pageDeps(id);
      const art = artOf(page, a.artifact_version_id)!;
      const blocks = (): { key: string; text: string }[] => {
        const l = /\.docx$/i.test(art.filename) ? load(page, art, id.userId) : null;
        return l ? l.projection.blocks.map((b, i) => ({ key: l.keys[i]!, text: b.text })) : [];
      };
      return usedView(id, a.matter_id, runId, a.artifact_version_id, blocks);
    },
    /** 任务页：这次带上了什么、按哪个自己的方法做。规则与成果的“依据”栏相同。 */
    "learned.of_run": (p, id) => {
      const run = d.requireRun(String(p?.run_id ?? ""), id);
      const r = usedView(id, run.matter_id, run.run_id, run.run_id, () => []);
      if (run.created_by !== id.userId) return { ...r, method: null };
      const m = JSON.parse(run.input_snapshot ?? "{}")?.learned as LearnedSnapshot | undefined;
      return { ...r, method: m?.method ? { item_id: m.method_id, title: m.method.title, own: listLearned(d.depsOf(id), id.userId, { statuses: ["active", "paused", "retired"] }).some((x) => x.item_id === m.method_id) } : null };
    },

    // ── 知识库 ──
    "library.list": (_p, id) => {
      const deps = d.depsOf(id);
      return { libraries: myLibraries(deps, id.userId).map((m) => named(libraryView(deps, m, id.userId), id)), can_create_firm: firmApprover(deps, id.userId) !== null };
    },
    "library.create": async (p, id) => {
      const name = String(p?.name ?? "").trim().slice(0, 60);
      if (!name) throw validation("请给知识库起个名字");
      const scope = p?.scope === "firm" ? "firm" : "team";
      if (scope === "firm") assertFirmLibrary(d.depsOf(id), id.userId);
      const mid = await d.createTeamMatter(`知识库 · ${name}`, id);
      const deps = d.depsOf(id);
      deps.db.tx(() => writeRecord(deps, { matterId: mid, kind: "library.meta", subjectId: mid, author: id.userId, body: { scope, name } }));
      d.audit(id, "library.created", mid, scope);
      return named(libraryView(deps, mid, id.userId), id);
    },
    "library.get": (p, id) => {
      d.requireMatterAccess(String(p?.matter_id ?? ""), id);
      return named(libraryView(d.depsOf(id), String(p.matter_id), id.userId), id);
    },
    "library.submit": (p, id) => {
      const mid = String(p?.matter_id ?? "");
      d.requireMatterWriter(mid, id);
      const deps = d.depsOf(id);
      const r = deps.db.tx(() => submitToLibrary(deps, id.userId, mid, String(p?.item_id ?? ""), p?.note ? String(p.note) : null));
      d.audit(id, "library.submitted", mid, r.submission);
      return { ...r, library: named(libraryView(deps, mid, id.userId), id) };
    },
    "library.decide": (p, id) => {
      const mid = String(p?.matter_id ?? "");
      d.requireMatterAccess(mid, id);
      const deps = d.depsOf(id);
      deps.db.tx(() => decideEntry(deps, id.userId, mid, p ?? {}));
      d.audit(id, `library.${String(p?.action)}`, mid, String(p?.submission ?? p?.entry_id));
      return named(libraryView(deps, mid, id.userId), id);
    },
    /** 把共用方法复制成自己的一份，再按自己的习惯改。 */
    "library.copy": (p, id) => {
      const deps = d.depsOf(id);
      const m = libraryMethods(deps, id.userId).find((x) => x.item_id === p?.entry_id);
      if (!m) throw new DomainError("not_found", "找不到这个技能", 404);
      const item = deps.db.tx(() => saveMethod(deps, id.userId, { ...m.body, scope: m.scope, title: `${m.body.title}（我的）`.slice(0, METHOD_LIMITS.title) }, m.source, d.skillVersion));
      return { item: view(learnedOf(deps, id.userId, item), id) };
    },
  };
  const named = (v: ReturnType<typeof libraryView>, id: Identity): Record<string, unknown> => {
    const ids = new Set(v.entries.flatMap((e) => e.versions.flatMap((x) => [x.by, x.decided_by])).filter((x): x is string => !!x));
    // 谁能看见：现在的成员；谁能批准：负责人与批准人
    const rows = d.depsOf(id).db.all<{ u: string; r: string }>(`SELECT user_id AS u, matter_role AS r FROM matter_members WHERE matter_id = ? AND removed_at IS NULL ORDER BY added_at`, [v.matter_id]);
    const members = rows.map((m) => ({ user_id: m.u, name: d.nameOf(m.u, id.tenantId) ?? "同事", role: m.r, can_approve: SIGN_ROLES.has(m.r) && (v.scope !== "firm" || firmApprover(d.depsOf(id), m.u) !== null) }));
    const eff = libraryEffects(d.depsOf(id), v.matter_id, v.entries);
    return { ...v, entries: v.entries.map((e) => ({ ...e, effect: eff.get(e.entry_id) ?? null })), members, me: id.userId, names: Object.fromEntries([...ids].map((u) => [u, d.nameOf(u, id.tenantId) ?? "同事"])) };
  };
  return {
    api,
    hooks: {
      snapshot,
      baseOf: (id: Identity, methodId: string): string | null => {
        const b = methodFor(id, methodId).body.base_skill;
        return b && d.skillTitle(b) ? b : null;
      },
      onStarted: (id: Identity, runId: string, matterId: string, s: LearnedSnapshot): void => {
        const deps = d.depsOf(id);
        // 按哪个方法做的也记下来：撤回方法时要能查到用它做过的任务
        if (s.method_id) noteUses(deps, runId, matterId, [{ item_id: s.method_id }], new Map());
        if (s.items.length === 0) return;
        noteUses(deps, runId, matterId, s.items, new Map(Object.entries(s.confirmed)));
        const team = deps.db.get<{ s: string }>(`SELECT collab_scope AS s FROM matters WHERE matter_id = ?`, [matterId])?.s === "team";
        // 来源事项与依据原文不写进来。进到这里的都已通过成员校验、或本人在确认框里看过成员名字后确认，文字可以给签发人看
        writeRecord(deps, { matterId, kind: "learned.used", subjectId: runId, author: id.userId, body: { styles: s.items.filter((i) => i.kind === "style").length, points: s.items.filter((i) => i.kind === "point").length, shared: team ? s.items.slice(0, 60).map((i) => ({ kind: i.kind, text: i.text })) : [] } });
      },
      /** 追问里又说了一遍上一轮带着的要点：记下来，说多了就停（V57）。按复核意见改、停下后接着做的，说明是产品写的，不算。 */
      onFollowup: (id: Identity, prevRunId: string, text: string): void => {
        const deps = d.depsOf(id);
        settleAsk(deps, id.userId, prevRunId, text);
        noteLibraryUse(deps, id.userId, usedBy(deps, prevRunId));
      },
      /** 本人签发：没动过的稿子也要算进“改了多少”，带上的写法与要点也有了结果（V57）。 */
      onApproved: (id: Identity, artId: string): void => {
        const deps = d.depsOf(id);
        const page = d.pageDeps(id);
        const a = artOf(page, artId);
        if (!a?.run_id || !/\.docx$/i.test(a.filename) || deps.db.get<{ u: string }>(`SELECT created_by AS u FROM runs WHERE run_id = ?`, [a.run_id])?.u !== id.userId) return;
        const blocks = load(page, a, id.userId).projection.blocks;
        deps.db.tx(() => noteApproved(deps, id.userId, draftOf(deps, a), blocks.reduce((n, b) => n + [...b.text.replace(/\s+/g, "")].length, 0), blocks.length));
        deps.db.tx(() => noteLibraryUse(deps, id.userId, usedBy(deps, a.run_id!)));
      },
      onOwnEdits: (id: Identity, artId: string, pairs: readonly EditPair[], size: EditSize): HarvestResult => {
        const deps = d.depsOf(id);
        const a = artOf(d.pageDeps(id), artId);
        // 只学改助手写的稿子：没有任务来源的（外部回稿、律师自己的原件）不学
        if (!a || !a.run_id) return { learned: [], candidates: [], paused: [] };
        const m = deps.db.get<{ stance: string | null }>(`SELECT stance FROM matters WHERE matter_id = ?`, [a.matter_id]);
        // 稿子是同事发起的任务写的：改动照学，但“带上之后还改不改”是同事那边的账
        const own = deps.db.get<{ u: string }>(`SELECT created_by AS u FROM runs WHERE run_id = ?`, [a.run_id])?.u === id.userId;
        const paused = settleEdits(deps, id.userId, own ? a.run_id : null, pairs);
        const r = harvest(deps, id.userId, { artifact_version_id: artId, matter_id: a.matter_id, filename: docNameOf(deps.db, a, []), stance: m?.stance ?? null }, pairs);
        noteDraft(deps, id.userId, draftOf(deps, a), size, false);
        if (own) {
          settleHeld(deps, id.userId, a.run_id);
          noteLibraryUse(deps, id.userId, usedBy(deps, a.run_id));
        }
        return { ...r, paused: [...paused, ...r.paused] };
      },
    },
  };
}

const draftOf = (deps: LearnedDeps, a: ArtRow): HandledDraft => ({ run_id: a.run_id!, lineage: a.lineage ?? a.artifact_version_id, matter_id: a.matter_id, doc_type: docTypeOf(docNameOf(deps.db, a, [])) });

/** 长期文字里还留着案情的，指给律师改（保存时同一条规则会拦）。 */
function problemOf(deps: LearnedDeps, id: Identity, text: string): string | null {
  if (/〔[^〕]*〕/.test(text)) return "里面有当事人的代号，请换成一般说法";
  try {
    assertGeneral(deps, id.userId, text, "这一条");
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : "请检查";
  }
}

export function parseMethod(out: string): { title: string; purpose: string; steps: { text: string; from: string }[]; checks: string[] } {
  const r = { title: "", purpose: "", steps: [] as { text: string; from: string }[], checks: [] as string[] };
  for (const raw of out.split("\n")) {
    const m = /^[\s\-*\d.、]*(名称|用途|步骤|核对)\s*\d*\s*[：:]\s*(.+)$/.exec(raw.trim());
    if (!m) continue;
    const v = m[2]!.trim();
    if (m[1] === "名称") r.title ||= v.slice(0, METHOD_LIMITS.title);
    else if (m[1] === "用途") r.purpose ||= v.slice(0, METHOD_LIMITS.purpose);
    else if (m[1] === "核对") r.checks.push(v.slice(0, 200));
    else {
      const f = /〔来自[：:]\s*([^〕]{1,20})〕\s*$/.exec(v);
      const text = v.replace(/〔来自[：:][^〕]*〕\s*$/, "").trim();
      if (text) r.steps.push({ text: text.slice(0, METHOD_LIMITS.step), from: f?.[1]?.trim() ?? "方法模板" });
    }
  }
  r.steps = r.steps.slice(0, METHOD_LIMITS.steps);
  r.checks = r.checks.slice(0, METHOD_LIMITS.checks);
  return r;
}

export { learnedPromptBlock };
