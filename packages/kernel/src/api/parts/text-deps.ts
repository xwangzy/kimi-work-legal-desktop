/** 发给 AI 的几条短路径共用的依赖：成果页、事项里问一句、学习、整理（V56 从 createApi 里搬出，行为不变）。 */
import { servedFacts } from "../../services/served-dates.ts";
import { askUnsureNames } from "../../services/send-preview.ts";
import { markExternal } from "@zr-legal/docx-engine";
import { sha256Hex } from "@zr-legal/domain";
import { verifyBytes } from "@zr-legal/keys";
import { errFields, slog } from "@zr-legal/safe-log";
import { randomUUID } from "node:crypto";
import { runDocIssues } from "../../executor/doc-reconcile.ts";
import { reviewLawLines } from "../../executor/executor.ts";
import type { Identity } from "../../identity.ts";
import { usedAi } from "../../services/artifact-lineage.ts";
import { docTypeOf } from "../../services/delivery-checks.ts";
import { redlineAuthorOf } from "../../services/doc-style.ts";
import type { EditRunDeps } from "../../services/edit-run.ts";
import { recordLabel } from "../../services/firm-records.ts";
import { lawRefsIn } from "../../services/independent-review.ts";
import type { LearnedSnapshot } from "../../services/learned-api.ts";
import { type LearnedDeps, learnedPromptBlock, selectFor } from "../../services/learned.ts";
import { localToday } from "../../services/local-date.ts";
import { followUpChain } from "../../services/run-answers.ts";
import { materialTextOf } from "../../services/material-text.ts";
import type { MatterAskDeps } from "../../services/matter-ask.ts";
import { materialSnippets, searchMaterials } from "../../services/matter-folder.ts";
import { unwrittenCards } from "../../services/card-marks.ts";
import type { MatterPageDeps } from "../../services/matter-page-api.ts";
import { procDef } from "../../services/issues.ts";
import { listIssues, matterBrief } from "../../services/matter-record.ts";
import { type MetricsDeps, noteHits } from "../../services/metrics.ts";
import { selectedModelOf } from "../../services/model-prefs.ts";
import { beginShortTask, endShortTask, type ShortTaskKind } from "../../services/short-tasks.ts";
import { refuseMarkedDraft } from "../../services/classified-typed.ts";
import type { ApiContext } from "../handlers/context.ts";
import { audit, parseJson, requireMatterAccess } from "../model.ts";
import { outOfScope } from "../../services/run-materials.ts";

export function textDepsParts(cx: ApiContext) {
  const { db, blobs, broker, config, lawdb, keyctx, tokens, deps } = cx;
  /** 争点、签发、导出另要的几样：当事人与我方地位、材料文字、文书版式、标识。 */
  function metricsDeps(): MetricsDeps {
    return { db, selfDevice: keyctx.device.deviceId };
  }
  function matterPageDeps(id: Identity): MatterPageDeps {
    const firmName = config.activation?.firm_name ?? null;
    return {
      ...pageDeps(id),
      lawdb,
      materialText: (mid, doc) => materialTextOf(db, mid, doc),
      matterFacts: (mid) => {
        const m = db.get<{ stance: string | null; client_name: string | null; counterparty: string | null; title: string | null }>(`SELECT stance, client_name, counterparty, title FROM matters WHERE matter_id = ?`, [mid]);
        return { stance: m?.stance ?? "", client: m?.client_name ?? null, counterparty: m?.counterparty ?? null, title: m?.title ?? null };
      },
      procDues: (mid) => {
        const board = ((cx.api["deadlines.board"]!({ matter_id: mid }, id) as any).deadlines as any[]).filter((x) => !x.blind && x.status === "open" && x.due);
        const done = board.filter((x) => x.proc_key).map((x) => ({ proc_key: String(x.proc_key), due: String(x.due), registered: true }));
        const early = ((cx.api["deadlines.proposed"]!({ matter_id: mid }, id) as any).proc as any[]).filter((x) => !done.some((y) => y.proc_key === x.proc_key));
        const out: { proc_key: string; due: string; registered: boolean; hearing?: boolean }[] = [...done, ...early.map((x) => ({ proc_key: String(x.proc_key), due: String(x.due), registered: false }))];
        // 最晚到开庭、到辩论终结的几项（时效、仲裁协议异议、反诉）：写登记的开庭那天，与争点页同一个日子（V56 界面评审 N10）
        const hearing = board.find((x) => /开庭/.test(String(x.name)));
        if (hearing)
          for (const i of listIssues(cx.chainDeps(id), mid)) {
            if (i.type !== "procedural" || !i.proc_key || procDef(i.track, i.proc_key)?.due !== "hearing" || out.some((x) => x.proc_key === i.proc_key)) continue;
            out.push({ proc_key: i.proc_key, due: String(hearing.due), registered: true, hearing: true });
          }
        return out;
      },
      style: (filename, docx) => cx.styledForExport(id.tenantId, filename, docx).bytes,
      mark: (filename, docx, aid, visible) => markExternal(filename, docx, { produceId: cx.produceIdOf(aid), visibleNote: visible, ai: usedAi(db, aid) }),
      // 标识日志（G1a）：云端有这项能力才许不带看得见的标识——没有日志可查的，一律带
      labelLog: deps.firmGov && deps.controlPlane && deps.firmGov.supported === true ? (f) => recordLabel(db, id.tenantId, f) : null,
      redlineAuthor: () => redlineAuthorOf(db, id.tenantId, "external", firmName),
      today: () => localToday(),
      onFindings: (art, findings) => noteHits(db, art, findings),
      ...(tokens ? { unwritten: (art, uid) => unwrittenCards({ ...pageDeps(id), tokens }, art, uid) } : {}),
    };
  }
  /** 成果页与 AI 修改任务（V55 B1b）共用的依赖。 */
  function askDeps(): MatterAskDeps {
    return {
      flowOf: (id) => cx.chainDeps(id),
      blobs,
      deviceId: keyctx.device.deviceId,
      restore: tokens ? (mid, text) => tokens!.restore(mid, text) : null,
      requireMatterAccess: (mid, id) => requireMatterAccess(db, mid, id),
      nameOf: (u, t) => cx.realNameOf(u, t),
      aiBlock: cx.aiBlockFor,
      deadlines: (mid, id) => ((cx.api["deadlines.board"]!({ matter_id: mid }, id) as any).deadlines as any[]).filter((x) => !x.blind),
    };
  }
  function pageDeps(id: Identity): EditRunDeps {
    return {
      ...cx.chainDeps(id),
      blobs,
      restore: tokens ? (mid, text) => tokens!.restore(mid, text) : null,
      // 只有编号、没有姓名的按“不知道叫什么”：文书署名写“本所律师”，不写编号（V57）
      memberName: (u) => cx.realNameOf(u, id.tenantId),
      broker,
      ...(tokens ? { learn: (mid: string, texts: readonly string[]) => void tokens!.tokenizeAll(mid, [...texts]) } : {}),
      tokenize: (mid, texts, knownOnly) => (tokens ? tokens.tokenizeAll(mid, [...texts], { knownOnly: knownOnly === true }).map((r) => r.text) : [...texts]),
      others: (mid, texts) => {
        cx.otherMatters?.send(mid, texts, id);
        if (tokens) askUnsureNames(db, tokens, mid, texts);
      },
      marked: (art, texts) => refuseMarkedDraft(texts, art.filename, (level) => audit(db, id, "ai.classified_refused", "artifact", art.artifact_version_id, sha256Hex(JSON.stringify({ level, where: "draft" })), keyctx)),
      brief: (mid, runId) => {
        const styles = stylesBlock(id, mid);
        cx.guardRecord(mid, id, [{ where: "写法与办案要点", text: styles }]);
        return `${matterBrief(cx.chainDeps(id), mid, runId)}${styles}`;
      },
      onOwnEdits: (artId, _u, pairs, size) => cx.learned.hooks.onOwnEdits(id, artId, pairs, size),
      searchMaterials: (art, q) => {
        // 没勾给这次任务的、敏感事项里还没核对姓名的，都不给改稿的 AI 看
        const out = outOfScope(db, art.matter_id, art.run_id, tokens);
        return searchMaterials(db, art.matter_id, q)
          .hits.filter((h) => !out.has(h.document_version_id))
          .slice(0, 8)
          .flatMap((h) => materialSnippets(db, h.document_version_id, q).map((snippet) => ({ filename: h.filename, snippet })))
          .slice(0, 12);
      },
      docIssues: (runId, mid) => runDocIssues({ db, blobs: deps.blobs, tokens, lawdb, servedFacts: (m, t) => servedFacts({ db, keyctx: deps.keyctx, tenantId: t }, m) }, runId, mid),
      lawText: (texts, mid) => reviewLawLines(lawdb, lawRefsIn(texts), asOfOf(mid)),
      matterRow: (mid) => db.get(`SELECT * FROM matters WHERE matter_id = ?`, [mid]),
      route: (t, u) => {
        const saved = selectedModelOf(db, t, u, "task");
        return saved && cx.catalog.check(saved, "task").ok ? saved : cx.catalog.defaultFor("task");
      },
      audit: (_u, action, objectId, detail) => audit(db, id, action, "artifact", objectId, sha256Hex(detail), keyctx),
      onError: (e) => slog.event("KERNEL_EDIT_RUN_FAILED", errFields(e)),
    };
  }
  function learnedForRun(p: any, id: Identity, m: any, skill: string | null, followupOf: string | null, scope: readonly string[]): LearnedSnapshot | null {
    const title = skill && deps.skills?.ok ? (deps.skills.skills.find((x) => x.id === skill)?.title ?? "") : "";
    const s = cx.learned.hooks.snapshot(p, id, {
      scope,
      matter_id: m.matter_id,
      stance: m.stance ?? null,
      case_type: "",
      text: [m.title, m.template_id, m.stage, m.region, m.client_name, m.jurisdiction, title, String(p?.goal ?? "")].filter(Boolean).join(" "),
      doc_type: docTypeOf(`${title}.docx`),
    });
    if (followupOf) {
      // 对话是接着来的，前面哪一轮带过都算带过。只和上一轮比，会一轮带四条、下一轮带另外两条，来回换（V57 第十一轮界面评审该改 2）
      const before = followUpChain(db, followupOf).map((r) => parseJson<{ learned?: LearnedSnapshot }>(db.get<{ s: string | null }>(`SELECT input_snapshot AS s FROM runs WHERE run_id = ?`, [r])?.s ?? null, {}).learned);
      // 最后一次带过它以后，又带过一条现在已经不管用的：助手手上最近的是旧的那条，要重新带（架构第二十一轮 S1：三十日改十五日、又改回三十日）
      const rounds = before.map((b) => b?.instructions ?? []);
      const force = new Set(s.instructions);
      const had = new Set(s.instructions.filter((x) => { const last = rounds.findLastIndex((r) => r.includes(x)); return last >= 0 && !rounds.slice(last + 1).some((r) => r.some((y) => !force.has(y))); }));
      const linked = new Set(before.flatMap((b) => b?.links ?? []));
      const added = s.instructions.filter((x) => !had.has(x));
      const links = (s.links ?? []).filter((x) => !linked.has(x));
      return added.length + links.length > 0 ? { items: [], instructions: added, links, method: null, method_id: null, confirmed: {} } : null;
    }
    return s.items.length + s.instructions.length + (s.links ?? []).length > 0 || s.method ? s : null;
  }
  /** 一次有界的模型调用（整理方法、改写要点、认方法、分析台）：文字由调用方先换好代号；登记成短任务，闸门按登记核对。 */
  async function shortChat(id: Identity, mid: string, kind: ShortTaskKind, messages: { role: "system" | "user"; content: string }[], note: string, signal: AbortSignal, subject: string | null = null, effort: "low" | null = "low"): Promise<{ content: string; task_id: string }> {
    const pd = pageDeps(id);
    const task_id = `stk_${randomUUID().replace(/-/g, "")}`;
    const route = pd.route(id.tenantId, id.userId);
    beginShortTask(db, { task_id, tenant_id: id.tenantId, user_id: id.userId, matter_id: mid, kind, subject_id: subject });
    try {
      const r = await pd.broker.chat({ matter: pd.matterRow(mid), task: { tid: id.tenantId, uid: id.userId, mid, rid: task_id }, route, messages, ...(effort && pd.broker.resolveRoute(route).allowedEfforts.includes(effort) ? { effort: "low" as const } : {}), clientIdempotencyId: `${task_id}_1`, signal, note });
      endShortTask(db, task_id, "done");
      return { content: r.content ?? "", task_id };
    } catch (e) {
      endShortTask(db, task_id, signal.aborted ? "stopped" : "failed");
      throw e;
    }
  }
  function learnedDeps(id: Identity): LearnedDeps {
    return {
      ...cx.chainDeps(id),
      namesIn: (mid, text) => {
        // 从团队复制来的，来源事项在同事那里：这台电脑上没有名单可核，提交与批准时已经核过
        if (!tokens || !db.get(`SELECT 1 AS x FROM matters WHERE matter_id = ?`, [mid])) return [];
        // 名单里的（含简称、别名写法）与材料里认出来过的人名、单位名都算
        const seen = tokens.table(mid).filter((e) => (e.category === "person" || e.category === "org") && [...e.value].length >= 2 && text.includes(e.value)).map((e) => e.value);
        return [...new Set([...tokens.partiesIn(mid, text), ...seen])];
      },
      sign: (digest) => keyctx.device.signer.signSync(Buffer.from(digest, "utf8")),
      verify: (digest, signature) => verifyBytes(keyctx.device.cert.signPublicKeyPem, Buffer.from(digest, "utf8"), signature),
    };
  }
  /** 按意见修改、解释一处时也用律师的写法与适用的要点（要逐次确认的不在这里用）。 */
  function stylesBlock(id: Identity, mid: string): string {
    const m = db.get<{ title: string; stance: string | null }>(`SELECT title, stance FROM matters WHERE matter_id = ?`, [mid]);
    if (!m) return "";
    const sel = selectFor(learnedDeps(id), id.userId, { matter_id: mid, stance: m.stance, case_type: "", text: m.title, doc_type: "other" });
    return sel.use.length > 0 ? `\n${learnedPromptBlock(sel.use, [], null)}` : "";
  }
  const asOfOf = (mid: string): string => {
    const k = parseJson<{ analysis_as_of?: unknown }>(db.get<{ key_dates: string | null }>(`SELECT key_dates FROM matters WHERE matter_id = ?`, [mid])?.key_dates ?? null, {});
    return typeof k.analysis_as_of === "string" && /^\d{4}-\d{2}-\d{2}$/.test(k.analysis_as_of) ? k.analysis_as_of : localToday();
  };

  return { metricsDeps, matterPageDeps, askDeps, pageDeps, learnedForRun, shortChat, learnedDeps };
}
