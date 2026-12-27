/**
 * 确定性工作流执行器（方案 v5.0 第 4 篇 §6.1：生产档场景由代码编排的工作流执行，
 * 直接调用本机工具与模型代理，不经过 Agent；由 v4.0 services/bff DBOS 编排平移）。
 *
 * 语义落点：
 * - 权威状态在事项账本（runs/attempts/run_events），本地持久任务队列只做执行持久化（§6.1）；
 * - 事件先落账本再推界面（§1.1 约束 3）；
 * - 取消：协作式——每步前检查权威状态；取消后不再批准新动作；
 * - 预算：入队预留、成功结算、失败/取消释放；
 * - 恢复：步骤检查点 + 幂等（事件 seq 唯一约束 INSERT OR IGNORE），崩溃后从最后检查点继续。
 */
import { DomainError, RunStatus, sha256Hex } from "@zr-legal/domain";
import { replaceDirectIdentifiers } from "@zr-legal/pseudonym";
import { RunInterrupted, WORKER_ID, type WorkflowContext } from "../queue.ts";
import { invokeTool } from "../tools/registry.ts";
import { buildS1Deliverables } from "./deliverables.ts";
import { buildS2Deliverables, extractFacts, fileDay, factSubmissions, persistAnchors } from "./casefile.ts";
import { FACT_LIMITS, submitFacts } from "../services/review-cards.ts";
import { createDocx, createXlsx } from "@zr-legal/docx-engine";
import { errFields, slog } from "@zr-legal/safe-log";
import { CLOUD_BUILD_TEXT, CLOUD_CERT_TEXT, cloudFailureKind } from "../services/cloud-connection.ts";
import { kernelRouteOf, inputSnapshot, getRun, ownsRun, appendEvent, recordToolOperation, assertNotCancelled, toolCtx, loadMatter, matterCtxOf, registerArtifact, RunCancelled, type Ctx, type ExecutorDeps } from "./run-context.ts";
import { type MaterialSlice, stepLoadMaterials } from "./materials.ts";
import { stepSettle, NeedsReconciliation, RunTerminal, markTerminal } from "./run-end.ts";
import { runAgentScenario } from "./agent-run.ts";
export { followUpChain, ledgerAnswers } from "../services/run-answers.ts";
export * from "./prompt-text.ts";
export * from "./review-material.ts";
export * from "./outcome-text.ts";
export type { MaterialSlice } from "./materials.ts";
export { AGENT_WALL_MS, AGENT_RESUME_LINE } from "./agent-run.ts";
export { AGENT_TOOL_STALL_MS } from "./agent-task.ts";
export { runModelId, isModelGone, kernelRouteOf, type ExecutorDeps } from "./run-context.ts";
export { againstConfirmedOutline } from "./review/first-review.ts";
export { REDLINE_LIMIT_MS, redlineClock, WRITE_BACK_LIMIT_MS, unwrittenRevisionLines, runUsedSkill } from "./agent-stages.ts";

/** 有界退避（§10.1 故障：429/超时有界退避）：仅对供应商不可用重试，最多 3 次。 */
async function withBoundedRetry<T>(fn: () => Promise<T>, label: string): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      const code = (err as DomainError)?.code;
      if (code !== "provider_unavailable") throw err;
      // 第 52 批（IP 部署）：证书校验未通过、安装包连接配置不完整——重试也一样，不重试；说明换成律师话（代码留在 detail.code，原文进诊断）
      const gateCode = (err as DomainError & { detail?: { code?: unknown } })?.detail?.code;
      const cloud = cloudFailureKind(typeof gateCode === "string" ? gateCode : (err as Error)?.message);
      if (cloud === "cert" || cloud === "build") {
        throw new DomainError("provider_unavailable", `这一步没有完成：${cloud === "cert" ? CLOUD_CERT_TEXT : CLOUD_BUILD_TEXT}`, 502, { ...((err as { detail?: Record<string, unknown> }).detail ?? {}), retryable: false });
      }
      const delay = 500 * 2 ** attempt;
      slog.event("EXECUTOR_PROVIDER_RETRY", { step: label, attempt: attempt + 1, delay_ms: delay });
      await new Promise((r) => setTimeout(r, delay));
    }
  }
  throw lastErr;
}

// ─── 步骤（ctx.step：崩溃恢复时已完成的步骤不重放；每步幂等） ───

/**
 * 起始步骤（不检查点、可重入）：断电恢复后任务被重新拉起时本步骤会再次执行——
 * 插入新尝试行、把 queued（恢复重置）或 running 推进为 running；事件按 seq 唯一约束不重复。
 * 注意：不得放进 ctx.step 检查点（否则恢复时状态迁移被跳过，任务停在 queued 无法结算——探针 11 回归项）。
 *
 * 引用核验覆盖（第 13 批起）：S1 默认路径在运行中核验材料（load_materials → verify_citations）；此外任何成果在复核与签发时
 * 按成果文件自身的文字再核验一次（services/artifact-citations.ts）——定性错误与离线案号不得签发，法规库未收录的须律师勾选人工核对。
 */
async function stepStart(ctx: Ctx, runId: string): Promise<{ attemptId: string; fence: number }> {
  const { db } = ctx.deps;
  const run = getRun(db, runId);
  if (run.status === RunStatus.cancelled) throw new RunCancelled();
  const attemptId = ctx.attemptId;
  const leaseUntil = new Date(Date.now() + 10 * 60_000).toISOString();
  // fencing（v9 第 04 篇 §8；审查 R-06）：新尝试获得递增纪元；同一任务其余“执行中”的尝试一律中断——
  // 旧尝试的任务令牌在端点逐次复核时立即失效（tokenLiveness：尝试非 running / 纪元不符）。
  // 状态迁移：queued 或 recovering（崩溃恢复）→ running；running 为可重入（同一工作流内重试）。终态不受影响。
  const fence = db.tx(() => {
    const row = db.get<{ next: number }>(`SELECT COALESCE(MAX(seq), 0) + 1 AS next FROM attempts WHERE run_id = ?`, [runId])!;
    db.run(`UPDATE attempts SET status = 'interrupted', ended_at = ?, error = COALESCE(error, 'superseded_by_new_attempt') WHERE run_id = ? AND status = 'running'`, [
      new Date().toISOString(),
      runId,
    ]);
    db.run(
      `INSERT INTO attempts (attempt_id, run_id, seq, status, lease_owner, lease_until, fence_token)
       VALUES (?,?,?,'running',?,?,?)`,
      [attemptId, runId, row.next, WORKER_ID, leaseUntil, row.next],
    );
    const r = db.run(
      `UPDATE runs SET status = 'running', status_version = status_version + 1, updated_at = ? WHERE run_id = ? AND status IN ('queued','recovering','running')`,
      [new Date().toISOString(), runId],
    );
    if (r.changes === 0) throw new DomainError("conflict", `任务 ${runId} 当前状态 ${run.status} 不可启动`, 409);
    return row.next;
  });
  appendEvent(ctx.deps, runId, attemptId, 10, "run.started", {
    scenario: run.scenario,
    workflow_version: run.workflow_version,
    worker: WORKER_ID,
    where: "本机", // 执行位置常显（第 2 篇 §4.4）：G0 工作流都在本机内核执行
  });
  const planSteps =
    run.scenario === "a1.agent_task"
      ? ["载入材料", "启动 Agent 宿主（独立进程，非系统沙箱）", "执行并镜像事件", "产出草稿（仅草稿）", "结算"]
      : run.scenario === "s1b.draft_compare"
        ? ["整稿比对（含静默改动）", "生成比对报告与差异表", "结算"]
        : run.scenario === "s6.redaction"
          ? ["载入材料", "确定性脱敏", "生成脱敏件与报告", "结算"]
          : run.scenario === "s2.case_file"
            ? ["载入材料", "事实抽取（确定性，锚点入库）", "生成目录/时间轴/矩阵/补证/质量报告", "结算"]
            : ["载入材料", "引用核验", "模型审查", "生成交付件（修订稿/意见书/问题表）", "结算"];
  appendEvent(ctx.deps, runId, attemptId, 11, "plan.created", {
    steps: planSteps,
    note: "计划先行（第 2 篇 §4.4）；v0 为固定步骤",
  });
  return { attemptId, fence };
}

interface CitationSummary {
  total: number;
  intercepted: number;
  verdicts: unknown[];
  intercepted_items: unknown[];
}

async function stepVerifyCitations(ctx: Ctx, runId: string, attemptId: string, materials: MaterialSlice[]): Promise<CitationSummary> {
  const { db } = ctx.deps;
  assertNotCancelled(db, runId);
  const run = getRun(db, runId);
  const ctxM = matterCtxOf(loadMatter(db, run.matter_id));
  const asOf = ctxM.asOf;
  const topicHint = inputSnapshot(run)?.topic_hint as string | undefined;
  const combined = materials.map((m) => m.text).join("\n\n").slice(0, 80_000);
  const result = await withBoundedRetry(async () => {
    try {
      const params: Record<string, unknown> = { text: combined, as_of: asOf };
      if (topicHint) params.topic_hint = topicHint;
      const r = (await invokeTool("citations.verify", params, { ...toolCtx(run, runId, attemptId), db: ctx.deps.db, blobs: ctx.deps.blobs, lawdb: ctx.deps.lawdb })) as any;
      recordToolOperation(db, runId, attemptId, "citations.verify", "verify", { as_of: asOf, topic_hint: topicHint, chars: combined.length }, "succeeded");
      return r;
    } catch (err) {
      recordToolOperation(db, runId, attemptId, "citations.verify", "verify", { as_of: asOf }, "failed");
      throw err;
    }
  }, "citations.verify");
  const summary: CitationSummary = {
    total: result.summary?.total ?? 0,
    intercepted: result.summary?.intercepted ?? 0,
    verdicts: result.verdicts ?? [],
    intercepted_items: result.intercepted ?? [],
  };
  // 拦截可见（§5.3）：不静默删除；完整裁决随事件供工作台展示（含案号离线未核实数，签发门禁依此拦截）
  appendEvent(ctx.deps, runId, attemptId, 30, "citations.verified", {
    total: summary.total,
    intercepted: summary.intercepted,
    unverified_offline: result.summary?.unverified_offline ?? 0,
    verdicts: result.verdicts ?? [],
    intercepted_items: summary.intercepted_items,
    as_of: asOf,
    registry_coverage: result.registry_coverage ?? ctx.deps.lawdb.packageVersion,
    where: "本机（离线核验）",
  });
  return summary;
}

interface ReviewResult {
  content: string;
  request_id: string;
  route: string;
  cost_microcny: number | null;
  provider: string;
  usage: Record<string, unknown>;
  egress_record_id: string;
}

async function stepModelReview(ctx: Ctx, runId: string, attemptId: string, materials: MaterialSlice[], citations: CitationSummary): Promise<ReviewResult> {
  const { db, broker } = ctx.deps;
  assertNotCancelled(db, runId);
  const run = getRun(db, runId);
  const matter = loadMatter(db, run.matter_id);
  const ctxM = matterCtxOf(matter);
  // 提示组装（§10.1 缓存友好）：系统提示 → 基础方法包 → 盐值块（按律所派生）→ 本所覆盖层 → 材料片段 → 任务
  const playbook = [
    "你是 Kimi Work 法律发行版的合同审查助手。按本所 Playbook 审查合同：",
    "1) 逐条识别对我方不利的条款、缺失条款与歧义表述；",
    "2) 每条发现给出：原文锚点、问题、影响、建议文本、触发规则、依据；",
    "3) 依据须可核验；无法核实的引用必须列出，不得编造。",
    "4) 立场以事项口径为准；不替律师做是否签约的决定。",
  ].join("\n");
  // 盐值块（§10.1：跨律所共享只到「系统提示 + 基础方法包」为止；其后插入按律所派生的盐值块，材料片段不可能跨律所命中）
  const salt = sha256Hex(`${run.tenant_id}:kwl-prefix-salt-v0`).slice(0, 16);
  const saltBlock = `【律所盐值块 ${salt}：前缀缓存按律所隔离】`;
  const matterCtx = `事项口径：立场=${ctxM.stance}；法域=${ctxM.jurisdiction}；分析截止日=${ctxM.asOf}${ctxM.facts}；场景=${run.scenario}`;
  // 全流程化名（第 3 篇 S6：发往模型前替换直接标识符；v0 规则第一遍，词典/NER 在 W7 接入；
  // 出站闸门仍会逐段复扫——双保险，不静默发送明文）
  const rawExcerpts = materials.map((m) => `【材料 ${m.filename}】\n${m.text.slice(0, 12_000)}`).join("\n\n");
  // 令牌化（v9 第 02 篇 §8.3：证件、账户、联系方式与自然人姓名 → 事项内稳定代号；出站闸门逐段复扫，幂等）；
  // 没有令牌存储时退回 v5 规则遮蔽
  // 先从材料学习当事人简称（“以下简称”定义进词典：出站检索与 URL 的实体检查据此识别简称）
  ctx.deps.tokens?.learnAliases(run.matter_id, materials.map((m) => m.text.slice(0, 12_000)), run.created_by);
  const tokenized = ctx.deps.tokens
    ? ctx.deps.tokens.tokenizeAll(run.matter_id, [rawExcerpts, matterCtx])
    : [replaceDirectIdentifiers(rawExcerpts), { text: matterCtx, replaced: 0, counts: {} }];
  const excerpts = tokenized[0]!.text;
  const matterCtxSent = tokenized[1]!.text;
  const replacedTotal = tokenized.reduce((n, r) => n + r.replaced, 0);
  const countsAll: Record<string, number> = {};
  for (const r of tokenized) for (const [k, v] of Object.entries(r.counts)) countsAll[k] = (countsAll[k] ?? 0) + (v ?? 0);
  const egressNote =
    replacedTotal > 0
      ? `令牌化：发送前已替换 ${replacedTotal} 处（${Object.entries(countsAll).map(([k, v]) => `${k}×${v}`).join("、")}）；代号表在本机事项账本，界面与交付件导出时还原`
      : null;
  const citationNote =
    citations.intercepted > 0
      ? `注意：引用核验已拦截 ${citations.intercepted} 条无法核实/需改引的引用，须在分析中如实标注，不得引用为有效依据。`
      : "引用核验未发现问题。";

  // 第 66 批：跟随任务所选模型（缺省 / 旧任务为 legal/k3）
  const s1Route = kernelRouteOf(ctx.deps, runId, attemptId, "review_analysis");
  const result = await withBoundedRetry(async () => {
    try {
      const r = await broker.chat({
        matter,
        task: { tid: run.tenant_id, uid: run.created_by, mid: run.matter_id, rid: runId, aid: attemptId },
        route: s1Route,
        messages: [
          { role: "system", content: `${playbook}\n\n${saltBlock}\n\n${matterCtxSent}` },
          { role: "user", content: `${citationNote}\n\n材料：\n${excerpts}\n\n任务：输出审查分析（JSON 或结构化文本）。` },
        ],
        clientIdempotencyId: `s1_review_${runId}`,
        note: egressNote ?? undefined,
      });
      recordToolOperation(db, runId, attemptId, "model", "chat", { route: s1Route }, "succeeded");
      return r;
    } catch (err) {
      recordToolOperation(db, runId, attemptId, "model", "chat", { route: s1Route }, "failed");
      throw err;
    }
  }, "model.review");

  appendEvent(ctx.deps, runId, attemptId, 40, "model.completed", {
    request_id: result.requestId,
    route: s1Route,
    provider: result.provider,
    endpoint: result.endpointKind,
    cost_microcny: result.costMicroCny,
    usage: { input: result.usage.uncached_input + result.usage.cached_input, output: result.usage.output, reasoning: result.usage.reasoning },
    egress_record_id: result.egressRecordId,
    where: result.endpointKind === "mock" ? "本机示例" : "模型推理中",
  });
  return {
    content: result.content ?? "",
    request_id: result.requestId,
    route: s1Route,
    cost_microcny: result.costMicroCny,
    provider: result.provider,
    usage: result.usage as unknown as Record<string, unknown>,
    egress_record_id: result.egressRecordId,
  };
}

async function stepStoreDraft(ctx: Ctx, runId: string, attemptId: string, materials: MaterialSlice[], citations: CitationSummary, review: ReviewResult): Promise<{ artifactId: string }> {
  const { db, blobs } = ctx.deps;
  assertNotCancelled(db, runId);
  const run = getRun(db, runId);
  const primary = materials[0];
  if (!primary) throw new DomainError("validation", "无材料可交付", 422);

  const restoredReview = ctx.deps.tokens ? ctx.deps.tokens.restore(run.matter_id, review.content) : { text: review.content, restored: 0, unknown: [] as string[] };
  const built = buildS1Deliverables(db, blobs, { tid: run.tenant_id, uid: run.created_by, mid: run.matter_id, rid: runId, aid: attemptId }, {
    runId,
    matterId: run.matter_id,
    tenantId: run.tenant_id,
    createdBy: run.created_by,
    primaryDoc: { document_version_id: primary.document_version_id, filename: primary.filename, sha256: primary.sha256 },
    citations: {
      total: citations.total,
      intercepted: citations.intercepted,
      verdicts: citations.verdicts,
      intercepted_items: citations.intercepted_items as any,
    },
    // 交付件导出时由文书引擎按事项令牌表还原代号（第 02 篇 §8.4：令牌只在界面渲染与文书引擎导出时还原）
    reviewText: restoredReview.text,
  });
  if (restoredReview.unknown.length > 0) {
    // 模型输出里有令牌表之外的代号（不猜、不替换）：如实列入降级说明，由律师核对
    built.degraded.push(`审查意见中有 ${restoredReview.unknown.length} 个无法还原的代号（${restoredReview.unknown.slice(0, 5).join("、")}），已原样保留，请人工核对`);
  }

  let firstArtifactId = "";
  let artSeq = 50;
  for (const art of built.artifacts) {
    const artifactId = registerArtifact(ctx, getRun(db, runId), runId, attemptId, art, artSeq++);
    if (!firstArtifactId) firstArtifactId = artifactId;
  }
  if (built.degraded.length > 0) {
    appendEvent(ctx.deps, runId, attemptId, 58, "run.degraded", { notes: built.degraded });
  }
  return { artifactId: firstArtifactId };
}

/** S1b 回稿比对与受影响条款重审（§S1b：含静默改动检出；无回稿不制造差异表；本机完成，不调用模型）。 */
async function runS1bScenario(ctx: Ctx, runId: string, attemptId: string): Promise<void> {
  const { db, blobs } = ctx.deps;
  const run = getRun(db, runId);
  const snap = inputSnapshot(run);
  const baselineId = String(snap?.baseline_document_version_id ?? "");
  const currentId = String(snap?.current_document_version_id ?? "");
  if (!baselineId || !currentId) throw new DomainError("validation", "S1b 需要 baseline_document_version_id 与 current_document_version_id（无回稿不制造差异表）", 422);

  const cmp = await ctx.step("compare", async () => {
    assertNotCancelled(db, runId);
    const r = (await invokeTool("docx.compare", { baseline_document_version_id: baselineId, current_document_version_id: currentId }, { ...toolCtx(run, runId, attemptId), db, blobs, lawdb: ctx.deps.lawdb })) as any;
    recordToolOperation(db, runId, attemptId, "docx.compare", "compare", { baselineId, currentId }, "succeeded");
    return r;
  });

  await ctx.step("s1b_report", async () => {
    const tracked = cmp.changes.length - cmp.stats.silent;
    appendEvent(ctx.deps, runId, attemptId, 30, "compare.completed", {
      added: cmp.stats.added,
      deleted: cmp.stats.deleted,
      modified: cmp.stats.modified,
      silent: cmp.stats.silent,
      tracked,
      header_footer_changed: (cmp.headerFooter ?? []).length,
      curHasTrackedChanges: cmp.curHasTrackedChanges,
      where: "本机",
    });
    // V14 第 39 批（真实走查 T1 回稿比对·不用 AI，独立评分）：报告没写比的是哪两份文件、只有段落序号没有条款号、新增段落没有位置、
    // 留着“（§4.4）”这类内部编号、差异表类型是英文，也没告诉律师要实质重审该用哪张卡。
    const nameOf = (id: string) => db.get<{ filename: string }>(`SELECT filename FROM document_versions WHERE document_version_id = ?`, [id])?.filename ?? "（未知文件）";
    const kindText = (t: string) => (t === "added" ? "新增" : t === "deleted" ? "删除" : "修改");
    const markText = (c: any) => (c.silent ? "未标修订（静默）" : "已标修订");
    const cut = (t: string, n = 24) => (t.length > n ? `${t.slice(0, n)}…` : t);
    const basePos = (c: any) => (c.baseIndex === null ? "" : c.baseClause ? `旧稿 ${c.baseClause}` : `旧稿第 ${c.baseIndex + 1} 段`);
    const curPos = (c: any) => {
      if (c.curIndex === null) return "";
      const at = c.curClause ? `新稿 ${c.curClause}` : `新稿第 ${c.curIndex + 1} 段`;
      if (c.type !== "added") return at;
      return `${at}（${(c.afterBaseIndex ?? -1) < 0 ? "插在最前" : `插在旧稿${c.afterBaseClause ? ` ${c.afterBaseClause}` : ""}“${cut(c.afterBaseText ?? "")}”之后`}）`;
    };
    const changedLines = cmp.changes.slice(0, 200).map((c: any, i: number) => {
      const where = [basePos(c), curPos(c)].filter(Boolean).join(" → ");
      return `${i + 1}. 【${kindText(c.type)}·${markText(c)}】${where}　旧：${c.baseText || "（无）"} ／ 新：${c.curText || "（无）"}`;
    });
    const hf: any[] = cmp.headerFooter ?? [];
    const overview = [
      `比对文件：旧稿《${nameOf(baselineId)}》；新稿（回稿）《${nameOf(currentId)}》。`,
      `新增 ${cmp.stats.added} 段、删除 ${cmp.stats.deleted} 段、修改 ${cmp.stats.modified} 段，共 ${cmp.changes.length} 处；其中未标修订（静默）${cmp.stats.silent} 处，已标修订 ${tracked} 处。`,
      cmp.curHasTrackedChanges
        ? "回稿带修订标记。“已标修订”指拒绝回稿的全部修订后能回到旧稿原文的改动；拒绝修订后仍与旧稿不同的，是没有标修订的静默改动。"
        : "回稿不含任何修订标记（对方未开修订），全部改动均为静默改动。",
      ...(cmp.curHasTrackedChanges && cmp.stats.silent > 0 ? [`注意：回稿带修订痕迹，但仍有 ${cmp.stats.silent} 处改动没有标修订；对方如称“修改均已在修订模式下标出”，与实际不符。`] : []),
      ...(hf.length > 0 ? [`页眉页脚也有改动 ${hf.length} 处，见第三部分。`] : []),
      "比对范围：正文段落（含表格内文字）与页眉页脚文字；批注、文本框、图片以及字体、加粗等格式改动不在比对范围，以两份原件为准。条款号按文件的自动编号推算，手打编号的条款号见原文。",
      "本报告只逐处列出两稿的文字差异，不含对改动影响的判断。",
    ];
    const report = localReport(ctx, run.matter_id, {
        title: "回稿比对报告",
        sections: [
          { heading: "一、比对概况", paragraphs: overview },
          { heading: "二、改动清单", paragraphs: changedLines.length > 0 ? changedLines : ["（无差异）"] },
          ...(hf.length > 0 ? [{ heading: "三、页眉页脚", paragraphs: hf.map((h, i) => `${i + 1}. 【${h.part}·${markText(h)}】旧：${h.baseText || "（无）"} ／ 新：${h.curText || "（无）"}`) }] : []),
        ],
    });
    registerArtifact(ctx, run, runId, attemptId, {
      kind: "s1b_report",
      filename: `回稿比对报告-${fileDay()}.docx`,
      sha256: report.sha256,
      storage_uri: report.storage_uri,
      manifest: { baseline: cmp.baseline_sha256, current: cmp.current_sha256, stats: cmp.stats },
    }, 40);
    const { createXlsx } = await import("@zr-legal/docx-engine");
    const rows: (string | number | null)[][] = [
      ["序号", "类型", "是否标了修订", "旧稿位置", "新稿位置", "旧文", "新文", "原建议状态", "重新复核人"],
      ...cmp.changes.map((c: any, i: number) => [i + 1, kindText(c.type), c.silent ? "未标修订（静默）" : "已标修订", basePos(c), curPos(c), c.baseText, c.curText, "", ""] as (string | number | null)[]),
      ...hf.map((h: any, i: number) => [cmp.changes.length + i + 1, h.part, h.silent ? "未标修订（静默）" : "已标修订", h.part, h.part, h.baseText, h.curText, "", ""] as (string | number | null)[]),
    ];
    const stored = blobs.put(createXlsx([{ name: "回稿差异表", rows }]), run.matter_id);
    registerArtifact(ctx, run, runId, attemptId, {
      kind: "s1b_diff_table",
      filename: `回稿差异表-${fileDay()}.xlsx`,
      sha256: stored.sha256,
      storage_uri: stored.storage_uri,
      manifest: { rows: rows.length - 1 },
    }, 41);
  });

  await ctx.step("settle", () => stepSettle(ctx, runId, attemptId));
}

/** S6 对外脱敏件与脱敏报告（§S6：脱敏不可还原、不留修订痕迹；本机完成，不调用模型）。 */
async function runS6Scenario(ctx: Ctx, runId: string, attemptId: string): Promise<void> {
  const { db, blobs } = ctx.deps;
  const run = getRun(db, runId);
  const materials = await ctx.step("load_materials", () => stepLoadMaterials(ctx, runId, attemptId));
  if (materials.length === 0) throw new DomainError("validation", "S6 需要至少一份材料", 422);

  await ctx.step("s6_apply", async () => {
    assertNotCancelled(db, runId);
    const reportParas: string[] = [];
    let seq = 40;
    for (const m of materials) {
      const r = (await invokeTool("redact.apply", { document_version_id: m.document_version_id }, { ...toolCtx(run, runId, attemptId), db, blobs, lawdb: ctx.deps.lawdb })) as any;
      recordToolOperation(db, runId, attemptId, "redact.apply", "apply", { doc: m.document_version_id }, "succeeded");
      registerArtifact(ctx, run, runId, attemptId, {
        kind: "s6_redacted",
        filename: `脱敏件-${m.filename}`,
        sha256: r.sha256,
        storage_uri: r.storage_uri,
        manifest: { source: m.sha256, report: r.report, note: "不可还原；对照表单独限权（v0 未产出对照表，见报告）" },
      }, seq++);
      const KIND: Record<string, string> = { id_card: "身份证号", mobile: "手机号", bank_card: "银行账号", uscc: "统一社会信用代码", email: "电子邮箱", plate: "车牌号" };
      reportParas.push(
        `《${m.filename}》：发现 ${r.report.findings} 处直接标识符（${Object.entries(r.report.counts ?? {}).map(([k, v]) => `${KIND[k] ?? k} ${v} 处`).join("、") || "无"}），${r.report.notFound?.length ? `${r.report.findings - r.report.notFound.length} 处已遮盖，${r.report.notFound.length} 处定位失败、需人工处理` : "已全部遮盖（保留前几位与末四位，便于核对）"}。`,
      );
      // V14 第 39 批：写明修订、批注与扫描范围（原先只遮正文，删除痕迹里的旧账号、页脚手机号原样留下，报告却写“全部遮盖”）
      if (r.report.parts_scanned) reportParas.push(`  处理范围：${r.report.parts_scanned}${r.report.revisions_accepted ? `；接受修订 ${r.report.revisions_accepted} 处（被删除的文字随之去掉，不会恢复成正文）` : ""}${r.report.comments_removed ? `；清除批注 ${r.report.comments_removed} 条` : ""}。`);
      if (r.report.findings === 0) reportParas.push("  未发现需遮盖的直接标识符。");
    }
    const report = localReport(ctx, run.matter_id, {
        title: "脱敏报告",
        sections: [
          { heading: "一、覆盖范围与替换统计", paragraphs: reportParas },
          {
            heading: "二、未能处理的对象与残余风险",
            paragraphs: [
              "自然人姓名、详细地址、图片与扫描件内文字不在本机脱敏的处理范围内，发出前请律师逐页核对；修订、批注与文档属性作者已在脱敏前清除。",
              "脱敏不可还原；化名对照表（如需）应单独限权加密保存，不随对外文件打包。",
            ],
          },
          { heading: "三、复核", paragraphs: ["复核人：____（脱敏件签发前须经律师复核）"] },
        ],
    });
    registerArtifact(ctx, run, runId, attemptId, {
      kind: "s6_report",
      filename: `脱敏报告-${fileDay()}.docx`,
      sha256: report.sha256,
      storage_uri: report.storage_uri,
      manifest: { note: "脱敏报告（内部稿）" },
    }, 68);
  });

  await ctx.step("settle", () => stepSettle(ctx, runId, attemptId));
}

/** S2 案卷整理（§S2：入库/事实抽取带锚点/时间轴/目录/矩阵骨架/补证/质量报告；本机完成）。 */
async function runS2Scenario(ctx: Ctx, runId: string, attemptId: string): Promise<void> {
  const { db, blobs } = ctx.deps;
  const run = getRun(db, runId);
  const materials = await ctx.step("load_materials", () => stepLoadMaterials(ctx, runId, attemptId));
  if (materials.length === 0) throw new DomainError("validation", "S2 需要至少一份材料", 422);

  await ctx.step("extract_facts", async () => {
    assertNotCancelled(db, runId);
    // 事实抽取（确定性）+ 锚点入库（关键事实定位正确率的验收基础）
    const facts = materials.flatMap((m) =>
      extractFacts({
        document_version_id: m.document_version_id,
        parse_version_id: m.parse_version_id,
        filename: m.filename,
        text: m.text,
      }),
    );
    const n = persistAnchors(db, facts);
    // 抽出的事实以“材料记载、待律师确认”写进事实表（复核 R15B-01）：第二段“争点与证据分析”只用律师在事实表里确认过的
    const subs = factSubmissions(materials, facts).slice(0, FACT_LIMITS.perRun);
    for (let i = 0; i < subs.length; i += FACT_LIMITS.perCall) {
      submitFacts({ db, blobs: ctx.deps.blobs }, { tenantId: run.tenant_id, matterId: run.matter_id, runId }, { facts: subs.slice(i, i + FACT_LIMITS.perCall) });
    }
    recordToolOperation(db, runId, attemptId, "facts.extract", "deterministic", { docs: materials.length, facts: facts.length, submitted: subs.length }, "succeeded");
    appendEvent(ctx.deps, runId, attemptId, 30, "facts.extracted", {
      dates: facts.filter((f) => f.kind === "date").length,
      amounts: facts.filter((f) => f.kind === "amount").length,
      parties: facts.filter((f) => f.kind === "party").length,
      anchors_persisted: n,
      facts_submitted: subs.length,
      note: "类型标签均为材料记载，已放进事实表待你确认；推断与证明力由律师完成",
      where: "本机",
    });
    return facts.length;
  });

  await ctx.step("build_s2_deliverables", async () => {
    assertNotCancelled(db, runId);
    const matter = db.get(`SELECT title, client_name, counterparty, stance FROM matters WHERE matter_id = ?`, [run.matter_id]);
    const built = buildS2Deliverables({
      runId,
      matter: matter as any,
      materials: materials.map((m) => ({
        document_version_id: m.document_version_id,
        parse_version_id: m.parse_version_id,
        filename: m.filename,
        sha256: m.sha256,
        chars: m.chars,
        quality_flags: m.quality_flags,
        text: m.text,
        // 第 58 批：页数与逐页读取质量（证据目录“页数”、补证清单与质量报告里的读不出页）——此前没有传，PDF 页数只能靠换页符估
        page_count: m.page_count,
        pages: m.pages,
      })),
      issues: Array.isArray(inputSnapshot(run)?.issues) ? inputSnapshot(run).issues : [],
    });
    let seq = 40;
    for (const f of built.files) {
      const stored = blobs.put(f.bytes, run.matter_id);
      registerArtifact(
        ctx,
        run,
        runId,
        attemptId,
        { kind: f.kind, filename: f.filename, sha256: stored.sha256, storage_uri: stored.storage_uri, manifest: { ...f.manifest, facts: built.factsCount } },
        seq++,
      );
    }
  });

  await ctx.step("settle", () => stepSettle(ctx, runId, attemptId));
}

/**
 * 本机流程（回稿比对 S1b、对外脱敏 S6）的报告直接由文书引擎生成（V14 第 39 批真实走查 T1“回稿比对（不用 AI）”：原先经 docx.render_report 工具生成，
 * 工具自己会把它登记成一份 agent_report 成果，执行器再登记一次 s1b_report，交付件里同一份报告出现两次）。
 */
function localReport(ctx: Ctx, matterId: string, p: { title: string; sections: { heading: string; paragraphs: string[] }[] }): { sha256: string; storage_uri: string } {
  return ctx.deps.blobs.put(createDocx(p.title, p.sections), matterId);
}

/**
 * 内核重启时停在“等待律师”的开放任务（复核 S5-B03）：待决的确认卡与提问只在 Agent 宿主内存中，重启后无法恢复——
 * 按“过期”收尾（预留点数释放、终态事件留痕），可重新发起；不静默拉起（人的决策点不得自动越过）。
 */
export async function expireOrphanedAgentWaits(deps: ExecutorDeps): Promise<string[]> {
  // 第 74 批 FX4：只收尾这台电脑发起的任务——同事电脑上发起的任务等的是他电脑上的确认与提问，这台电脑重启与它无关
  const rows = deps.db
    .all<{ run_id: string }>(`SELECT run_id FROM runs WHERE status IN ('waiting_approval','waiting_input') AND scenario = 'a1.agent_task'`, [])
    .filter((r) => ownsRun(deps, r.run_id));
  for (const r of rows) {
    await markTerminal(deps, r.run_id, "expired", new Error("内核重启：等待中的确认与提问只在 Agent 宿主内存中，无法恢复；任务已过期，可重新发起"));
  }
  return rows.map((r) => r.run_id);
}

/** F6：副作用结果不明 → reconciling（人工对账；不重跑、不结算、保留预留点数直至对账结论）。 */
function markReconciling(deps: ExecutorDeps, runId: string, err: Error): void {
  const db = deps.db;
  if (!ownsRun(deps, runId)) {
    slog.event("QUEUE_FOREIGN_RUN_SKIPPED", { run: runId, at: "terminal" });
    return;
  }
  try {
    // CAS：只从 running / recovering 迁入（状态机允许的源），已在终态的任务不改写
    db.run(`UPDATE runs SET status = 'reconciling', status_version = status_version + 1, updated_at = ?, terminal_reason = ? WHERE run_id = ? AND status IN ('running','recovering')`, [
      new Date().toISOString(),
      err.message.slice(0, 500),
      runId,
    ]);
    db.run(`UPDATE attempts SET status = 'interrupted', ended_at = ?, error = ? WHERE run_id = ? AND status = 'running'`, [new Date().toISOString(), err.message.slice(0, 500), runId]);
    appendEvent(deps, runId, null, 91, "run.reconciling", { reason: err.message, note: "副作用结果不明：不盲目重发，等待人工对账" });
  } catch (e) {
    slog.event("EXECUTOR_MARK_RECONCILING_FAILED", { run: runId, ...errFields(e) });
  }
}

/** 注册 legalRun 工作流（场景分发；步骤检查点由本地持久任务队列提供）。 */
export function createLegalWorkflow(deps: ExecutorDeps) {
  return async function legalRun(ctx: WorkflowContext): Promise<void> {
    const c: Ctx = { ...ctx, deps };
    const runId = ctx.runId;
    let attemptId: string | null = null;
    // 第 74 批 FX4（P0-1）：同事电脑上发起的任务不在这里执行——不起尝试、不发模型请求、不写事件（纵深防御：队列已不拉起它们）
    if (!ownsRun(deps, runId)) {
      slog.event("QUEUE_FOREIGN_RUN_SKIPPED", { run: runId, at: "executor" });
      return;
    }
    try {
      // start 不检查点（可重入：断电恢复后须重新插入尝试并推进状态）
      const started = await stepStart(c, runId);
      attemptId = started.attemptId;
      const run = getRun(deps.db, runId);
      if (run.scenario === "a1.agent_task") return await runAgentScenario(c, runId, attemptId, started.fence);
      if (run.scenario === "s1b.draft_compare") return await runS1bScenario(c, runId, attemptId);
      if (run.scenario === "s6.redaction") return await runS6Scenario(c, runId, attemptId);
      if (run.scenario === "s2.case_file") return await runS2Scenario(c, runId, attemptId);
      const materials = await ctx.step("load_materials", () => stepLoadMaterials(c, runId, attemptId!));
      const citations = await ctx.step("verify_citations", () => stepVerifyCitations(c, runId, attemptId!, materials));
      const review = await ctx.step("model_review", () => stepModelReview(c, runId, attemptId!, materials, citations));
      await ctx.step("store_draft", () => stepStoreDraft(c, runId, attemptId!, materials, citations, review));
      await ctx.step("settle", () => stepSettle(c, runId, attemptId!));
    } catch (err) {
      // 应用正在退出：任务停在检查点，状态不改，下次打开接着做
      if (err instanceof RunInterrupted) return;
      // 复核 M-03：失去租约的执行者（本尝试已被新尝试取代或已被收尾）不得改写任务与新尝试——只记日志，交给持有租约的执行者
      if (attemptId) {
        const a = deps.db.get<{ status: string }>(`SELECT status FROM attempts WHERE attempt_id = ?`, [attemptId]);
        if (a && a.status !== "running") {
          slog.event("EXECUTOR_LEASE_LOST", { attempt: attemptId, status: a.status, ...errFields(err) });
          return;
        }
      }
      if (err instanceof RunCancelled) {
        await markTerminal(deps, runId, "cancelled", err);
        return;
      }
      if (err instanceof RunTerminal) {
        await markTerminal(deps, runId, err.status, err);
        return;
      }
      if (err instanceof NeedsReconciliation) {
        markReconciling(deps, runId, err);
        return;
      }
      await markTerminal(deps, runId, "failed", err);
      throw err; // 让队列记录失败（恢复/对账）
    }
  };
}
