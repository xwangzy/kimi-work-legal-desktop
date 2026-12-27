/**
 * 内核 API（方案 v5.0 第 4 篇 §15.2：界面、加载项、节点共用的本机内核接口）。
 * 由 v4.0 BFF HTTP 路由平移为进程内方法；桌面（IPC）、Office 加载项（命名管道/本机端口）、
 * 所内节点都走这同一份方法表。签发已接入设备签名（§6.3）；审计事件入签名 hash 链（§6.4）；
 * 策略事件的签发人角色签名在同步阶段接入（当前经审计事件上链留痕）。
 */
import { SAID_METHODS, saidIn } from "./said-words.ts";
import { CollabScope, DomainError, forbidden, sha256Hex, validation } from "@zr-legal/domain";
import { type ConfirmedMatterAction, singleConfirmAllowed } from "@zr-legal/firm-trust";
import { type DeviceCertificate } from "@zr-legal/keys";
import { carryInto } from "../services/card-marks.ts";
import { recoverEditRuns } from "../services/edit-run.ts";
import { type DocPageApiDeps, createDocPageApi } from "../services/doc-page-api.ts";
import { createEditorApi, materialForEditor } from "../services/editor-api.ts";
import { OfficeRooms } from "../services/office-rooms.ts";
import { guardRooms } from "../services/office-rooms-api.ts";
import { quarantineText } from "../services/material-removal.ts";
import { type EnvProbeResult } from "../services/env-probe.ts";
import { type Identity } from "../identity.ts";
import { type KernelDb, nowIso } from "../db.ts";
import { type KernelKeyContext, getFirmRootPrivateKey } from "../devices.ts";
import { createLearnedApi } from "../services/learned-api.ts";
import { createKbApi } from "../services/kb-api.ts";
import { artifactText } from "../services/artifact-citations.ts";
import { originalBytes } from "../services/doc-page.ts";
import { assertGeneral } from "../services/learned.ts";
import { createImproveApi } from "../services/improve-api.ts";
import { createRecurringApi } from "../services/recurring.ts";
import { runIsLocal } from "../services/run-ownership.ts";
import { type LifecycleDeps, deletionReceiptOf, requireActiveMatter, verifyDeletionReceipt } from "../services/matter-lifecycle.ts";
import { createAskedNextApi } from "../services/asked-next.ts";
import { createMatterAskApi } from "../services/matter-ask.ts";
import { createMatterPageApi } from "../services/matter-page-api.ts";
import { ModelCatalogService, type ModelScope } from "../services/model-catalog.ts";
import { readRosterCache } from "../services/team-roster.ts";
import { type SyncDeps } from "../sync-engine.ts";
import { appDataRoot, createMatterFolderApi } from "../services/matter-folder.ts";
import { archivedCertsOf, verifyCertSignature } from "../ledger-signer.ts";
import { buildDiagnostics } from "../services/diagnostics.ts";
import { buildExternal, recordExport } from "../services/external-export.ts";
import { confirmationError, createFirmGovernanceApi, gateOf, relayRemovalOf, removalEventsOf } from "../services/firm-governance-api.ts";
import { createAnalysisApi } from "../services/analysis-api.ts";
import { createArchiveApi } from "../services/archive-copy.ts";
import { createBatchApi } from "../services/batch-docs-api.ts";
import { createBoardApi } from "../services/board-api.ts";
import { createNewDeviceConfirmApi } from "../services/new-device-confirm.ts";
import { createSupportPackagesApi } from "../services/support-packages.ts";
import { createW1Api } from "./w1.ts";
import { createWordImportApi } from "../services/word-import-api.ts";
import { importOf } from "../services/word-import.ts";
import { artOf } from "../services/doc-page.ts";
import { errFields, slog } from "@zr-legal/safe-log";
import { dataLevelOf } from "../egress/gate-host.ts";
import { firstLineTitle, isTitledFilename } from "../services/artifact-title.ts";
import { governanceBody } from "../services/firm-governance.ts";
import { join } from "node:path";
import { ledgerAnswers } from "../executor/executor.ts";
import { localToday } from "../services/local-date.ts";
import { randomUUID } from "node:crypto";
import { writeExportFile } from "../services/export-file.ts";
import { artifactFactsFor, type ApiDeps, HANDOVER_TRIGGERS, type Handler, audit, requireArtifact, requireMatterAccess, requireRunAccess } from "./model.ts";
import { aiAccessParts } from "./parts/ai-access.ts";
import { intakeParts } from "./parts/intake.ts";
import { readersParts } from "./parts/readers.ts";
import { restoreMeterParts } from "./parts/restore-meter.ts";
import { samplesParts } from "./parts/samples.ts";
import { reviewPeopleParts } from "./parts/review-people.ts";
import { exportsParts } from "./parts/exports.ts";
import { accountLoginParts } from "./parts/account-login.ts";
import { teamParts } from "./parts/team.ts";
import { shareRelayParts } from "./parts/share-relay.ts";
import { matterRemindersParts } from "./parts/matter-reminders.ts";
import { textDepsParts } from "./parts/text-deps.ts";
import { runGapsParts } from "./parts/run-gaps.ts";
import { handoverParts } from "./parts/handover.ts";
import type { ApiContext } from "./handlers/context.ts";
import { mattersHandlers } from "./handlers/matters.ts";
import { membersHandlers } from "./handlers/members.ts";
import { materialsHandlers } from "./handlers/materials.ts";
import { runsHandlers } from "./handlers/runs.ts";
import { reviewHandlers } from "./handlers/review.ts";
import { accountHandlers } from "./handlers/account.ts";
import { firmHandlers } from "./handlers/firm.ts";
import { diagnosticsHandlers } from "./handlers/diagnostics.ts";
import { createWorkspaceHandlers } from "./handlers/workspace.ts";


export { isResearchRecord } from "./model.ts";
export type { ApiDeps } from "./model.ts";


export function createApi(deps: ApiDeps): Record<string, Handler> {
  // 闭包里的状态与函数经这里给 handlers/ 下各模块用（惰性读取：声明顺序不影响）
  const cx: ApiContext = {
    get deps() { return deps; },
    get db() { return db; },
    get blobs() { return blobs; },
    get broker() { return broker; },
    get egress() { return egress; },
    get queue() { return queue; },
    get config() { return config; },
    get lawdb() { return lawdb; },
    get keyctx() { return keyctx; },
    get ocrModelPaths() { return ocrModelPaths; },
    get localStats() { return localStats; },
    get revokeRun() { return revokeRun; },
    get tokens() { return tokens; },
    get gate() { return gate; },
    get MODE_RANK() { return MODE_RANK; },
    get catalog() { return catalog; },
    get scopeOf() { return scopeOf; },
    get modelLabel() { return modelLabel; },
    get edition() { return edition; },
    get artifactTitle() { return artifactTitle; },
    get runPolicyView() { return runPolicyView; },
    get lifecycleDeps() { return lifecycleDeps; },
    get receiptView() { return receiptView; },
    get modelBlockReason() { return modelBlockReason; },
    get modelBlockKind() { return modelBlockKind; },
    get aiBlockFor() { return aiBlockFor; },
    get aiAuthorizationOf() { return aiAuthorizationOf; },
    get dataFlowsOf() { return dataFlowsOf; },
    get externalReach() { return externalReach; },
    get ownRun() { return ownRun; },
    get foreignByName() { return foreignByName; },
    get shareBasisOf() { return shareBasisOf; },
    get shareBasisParam() { return shareBasisParam; },
    get auditShareBasis() { return auditShareBasis; },
    get aiNoticeOf() { return aiNoticeOf; },
    get basisRecordFrom() { return basisRecordFrom; },
    get auditAuthorization() { return auditAuthorization; },
    get authorizationHistoryOf() { return authorizationHistoryOf; },
    get parseAny() { return parseAny; },
    get insertDocumentWithParse() { return insertDocumentWithParse; },
    get classifiedGate() { return classifiedGate; },
    get quarantineDocument() { return quarantineDocument; },
    get insertParsePages() { return insertParsePages; },
    get insertOcrUncertain() { return insertOcrUncertain; },
    get RESTORE_MAX_CALLS_PER_MIN() { return RESTORE_MAX_CALLS_PER_MIN; },
    get RESTORE_MAX_TOKENS_PER_MIN() { return RESTORE_MAX_TOKENS_PER_MIN; },
    get safeAudit() { return safeAudit; },
    get restoreWindow() { return restoreWindow; },
    get searchRestoreWindow() { return searchRestoreWindow; },
    get litigationSampleOffered() { return litigationSampleOffered; },
    get installLitigationSample() { return installLitigationSample; },
    get learned() { return learned; },
    get kb() { return kb; },
    get api() { return api; },
    get lawyerChecklistOf() { return lawyerChecklistOf; },
    get egressSummaryOf() { return egressSummaryOf; },
    get requireIssuerRole() { return requireIssuerRole; },
    get warmRoster() { return warmRoster; },
    get issuerNow() { return issuerNow; },
    get reviewFlowOut() { return reviewFlowOut; },
    get reviewAssignee() { return reviewAssignee; },
    get retentionDays() { return retentionDays; },
    get requireSecondPerson() { return requireSecondPerson; },
    get requireFirmAdmin() { return requireFirmAdmin; },
    get requireAdminDevice() { return requireAdminDevice; },
    get internalCopy() { return internalCopy; },
    get exportFileOf() { return exportFileOf; },
    get otherMatters() { return otherMatters; },
    get guardRecord() { return guardRecord; },
    get produceIdOf() { return produceIdOf; },
    get assertNotRevokedForExport() { return assertNotRevokedForExport; },
    get assertMayTakeOut() { return assertMayTakeOut; },
    get assertNotExitMode() { return assertNotExitMode; },
    get cpCall() { return cpCall; },
    get launchHintOf() { return launchHintOf; },
    get sameAccountLimit() { return sameAccountLimit; },
    get reverifyOrRecover() { return reverifyOrRecover; },
    get continueSameAccount() { return continueSameAccount; },
    get requireCpAccount() { return requireCpAccount; },
    get accountCp() { return accountCp; },
    get clientInfo() { return clientInfo; },
    get requireMatterOwner() { return requireMatterOwner; },
    get teamFault() { return teamFault; },
    get shareBasisRequired() { return shareBasisRequired; },
    get canReceiveOf() { return canReceiveOf; },
    get assertFolderSyncAllowed() { return assertFolderSyncAllowed; },
    get currentMembersOf() { return currentMembersOf; },
    get transferPendingOf() { return transferPendingOf; },
    get departedNow() { return departedNow; },
    get departedConfirmed() { return departedConfirmed; },
    get assertTeamScopeAllowed() { return assertTeamScopeAllowed; },
    get teamMembersParam() { return teamMembersParam; },
    get REMOTE_DELETE_WAIT_MS() { return REMOTE_DELETE_WAIT_MS; },
    get SHARE_REFRESH_MIN_MS() { return SHARE_REFRESH_MIN_MS; },
    get shareRefreshAt() { return shareRefreshAt; },
    set shareRefreshAt(v) { shareRefreshAt = v; },
    get rosterMem() { return rosterMem; },
    set rosterMem(v) { rosterMem = v; },
    get cachedRoster() { return cachedRoster; },
    get loadRoster() { return loadRoster; },
    get rosterForMutation() { return rosterForMutation; },
    get requireRosterActive() { return requireRosterActive; },
    get noteMemberUser() { return noteMemberUser; },
    get addMemberRows() { return addMemberRows; },
    get memberAddedText() { return memberAddedText; },
    get syncStateOf() { return syncStateOf; },
    get requireShareRelayManager() { return requireShareRelayManager; },
    get relayConfigured() { return relayConfigured; },
    get shareRelayBodies() { return shareRelayBodies; },
    get shareRelayReminderView() { return shareRelayReminderView; },
    get pendingSignatureView() { return pendingSignatureView; },
    get shareRelayStatusView() { return shareRelayStatusView; },
    get draftIdParam() { return draftIdParam; },
    get ttlDaysParam() { return ttlDaysParam; },
    get shareRelaySign() { return shareRelaySign; },
    get requireReminders() { return requireReminders; },
    get reminderMatterGate() { return reminderMatterGate; },
    get reminderOut() { return reminderOut; },
    get requireMatterWriter() { return requireMatterWriter; },
    get personNameOf() { return personNameOf; },
    get realNameOf() { return realNameOf; },
    get canWriteMatter() { return canWriteMatter; },
    get removedFromMatter() { return removedFromMatter; },
    get removalIds() { return removalIds; },
    get relayCopyMissing() { return relayCopyMissing; },
    get deletedByOwner() { return deletedByOwner; },
    get chainDeps() { return chainDeps; },
    get metricsDeps() { return metricsDeps; },
    get matterPageDeps() { return matterPageDeps; },
    get askDeps() { return askDeps; },
    get pageDeps() { return pageDeps; },
    get learnedForRun() { return learnedForRun; },
    get shortChat() { return shortChat; },
    get learnedDeps() { return learnedDeps; },
    get syncDepsOf() { return syncDepsOf; },
    get nextMemberLamport() { return nextMemberLamport; },
    get materialGapCount() { return materialGapCount; },
    get partialPages() { return partialPages; },
    get truncatedReads() { return truncatedReads; },
    get materialGaps() { return materialGaps; },
    get unverifiedOfflineCount() { return unverifiedOfflineCount; },
    get assertExportAllowed() { return assertExportAllowed; },
    get requireNoSyncAlert() { return requireNoSyncAlert; },
    get hasActiveDevice() { return hasActiveDevice; },
    get displayNameOf() { return displayNameOf; },
    get holdsFirmRoot() { return holdsFirmRoot; },
    get canRemoveMembers() { return canRemoveMembers; },
    get rosterForView() { return rosterForView; },
    get reportHandover() { return reportHandover; },
    get offboardingItem() { return offboardingItem; },
    get requireRelayController() { return requireRelayController; },
    get currentMatterEpoch() { return currentMatterEpoch; },
    get envProbeCache() { return envProbeCache; },
    set envProbeCache(v) { envProbeCache = v; },
    get buildDiag() { return buildDiag; },
    get pendingUploads() { return pendingUploads; },
    get UPLOAD_PREVIEW_TTL_MS() { return UPLOAD_PREVIEW_TTL_MS; },
    get accountMode() { return accountMode; },
    get myIssuer() { return myIssuer; },
    get readAhead() { return readAhead; },
    get styledForExport() { return styledForExport; },
  };
  const { workspaceHandlers } = createWorkspaceHandlers(cx);

  const { db, blobs, broker, egress, queue, config, lawdb, keyctx, ocrModelPaths, localStats, revokeRun, tokens, gate } = deps;
  let shareRefreshAt = 0;
  /** 同事名单（内存一份，按取回时刻判断新旧）。 */
  let rosterMem: ApiContext["rosterMem"] = null;
  // 按领域分开的内部函数（api/parts/）；彼此之间经 cx 取用，声明顺序不影响
  const { modelBlockReason, modelBlockKind, aiBlockFor, aiAuthorizationOf, externalReach, dataFlowsOf, ownRun, foreignByName, shareBasisOf, shareBasisParam, auditShareBasis, aiNoticeOf, basisRecordFrom, auditAuthorization, authorizationHistoryOf } = aiAccessParts(cx);
  const { parseAny, insertDocumentWithParse, classifiedGate, quarantineDocument, insertParsePages, insertOcrUncertain } = intakeParts(cx);
  const { otherMatters, guardRecord, analysisDeps, reader, batchPool, sensitiveMatter, readAhead } = readersParts(cx);
  const { RESTORE_MAX_CALLS_PER_MIN, RESTORE_MAX_TOKENS_PER_MIN, safeAudit, restoreWindow, searchRestoreWindow } = restoreMeterParts(cx);
  const { litigationSampleOffered, installLitigationSample } = samplesParts(cx);
  const { lawyerChecklistOf, egressSummaryOf, requireIssuerRole, warmRoster, issuerNow, reviewFlowOut, reviewAssignee } = reviewPeopleParts(cx);
  const { styledForExport, internalCopy, exportFileOf, produceIdOf, assertNotRevokedForExport, assertMayTakeOut, assertNotExitMode } = exportsParts(cx);
  const { cpCall, launchHintOf, sameAccountLimit, reverifyOrRecover, continueSameAccount, requireCpAccount, accountCp, clientInfo } = accountLoginParts(cx);
  const { teamFault, shareBasisRequired, accountMode, myIssuer, canReceiveOf, assertFolderSyncAllowed, currentMembersOf, transferPendingOf, departedNow, departedConfirmed, assertTeamScopeAllowed, teamMembersParam, REMOTE_DELETE_WAIT_MS, SHARE_REFRESH_MIN_MS, cachedRoster, loadRoster, rosterForMutation, requireRosterActive, noteMemberUser, addMemberRows, memberAddedText, syncStateOf } = teamParts(cx);
  const { requireShareRelayManager, relayConfigured, shareRelayBodies, shareRelayReminderView, pendingSignatureView, shareRelayStatusView, draftIdParam, ttlDaysParam, shareRelaySign } = shareRelayParts(cx);
  const { requireReminders, reminderMatterGate, remindForDeadline, reminderOut } = matterRemindersParts(cx);
  const { metricsDeps, matterPageDeps, askDeps, pageDeps, learnedForRun, shortChat, learnedDeps } = textDepsParts(cx);
  const { materialGapCount, partialPages, truncatedReads, materialGaps, unverifiedOfflineCount, assertExportAllowed } = runGapsParts(cx);
  const { rosterForView, reportHandover, noteHandoverChanged, offboardingItem, requireRelayController } = handoverParts(cx);
  const MODE_RANK: Record<string, number> = { chat: 0, manual: 1, default: 2, auto: 3 };
  /** 第 66 批：云端模型目录（没给 = 只有内置两项，开发形态与只建方法表的用例）。 */
  const catalog = deps.modelCatalog ?? new ModelCatalogService({ pull: null, open: () => null, tenantId: "", cacheFile: null });
  const scopeOf = (v: unknown): ModelScope => {
    if (v === undefined || v === null || v === "" || v === "task") return "task";
    if (v === "qa") return "qa";
    throw validation("scope 须为 task（首页任务）或 qa（问答）");
  };
  /** 模型的显示名（目录里的；不认识的原样）。 */
  const modelLabel = (id: string): string => catalog.labelOf(id) ?? id;
  /** 安装形态（第 46 批）：试用版安装包由主进程给 ZR_TRIAL_BUILD=1；正式安装包要求控制面；其余是开发形态。 */
  const edition: "trial" | "release" | "dev" = config.env.ZR_TRIAL_BUILD === "1" ? "trial" : config.env.ZR_REQUIRE_CONTROL_PLANE === "1" ? "release" : "dev";
  const titleCache = new Map<string, string | null>();
  /** Markdown/文本成果的第一行标题（去掉 # 与强调符号，至多 40 字）；读不到或不是文本返回 null。 */
  const artifactTitle = (id: string, filename: string, uri: string): string | null => {
    if (titleCache.has(id)) return titleCache.get(id)!;
    let title: string | null = null;
    if (isTitledFilename(filename)) {
      try {
        title = firstLineTitle(blobs.read(uri));
      } catch {
        title = null;
      }
    }
    if (titleCache.size > 2000) titleCache.clear();
    titleCache.set(id, title);
    return title;
  };
  /** 界面用的运行策略视图（模式选择器只显示允许的档位；第 03 篇 §8.1）。 */
  const runPolicyView = (matterId: string) => {
    if (!deps.matterPolicy) return null;
    const pol = deps.matterPolicy(matterId);
    const allowed = (["chat", "manual", "default", "auto"] as const).filter((m) => MODE_RANK[m]! <= MODE_RANK[pol.maxMode]!);
    return {
      allowed_modes: allowed,
      default_mode: allowed.includes("default") ? "default" : allowed[allowed.length - 1],
      plan_first_default: true,
      preauthorizations: pol.allowedPreauthorizations,
      budget: { max_tool_calls: pol.budget.maxToolCalls },
      data_level: pol.dataLevel,
      basis_complete: pol.basisComplete,
      execution_location: "本机",
    };
  };

  const lifecycleDeps = (): LifecycleDeps => ({
    db,
    purgeBlobs: (matterId) => {
      blobs.purgeMatter(matterId);
      // 本机中继收发件目录里该事项的段（第 11 批 S11）
      deps.shareRelay?.purgeMatter(matterId);
    },
    deviceId: keyctx.device.deviceId,
    signer: keyctx.device.signer,
    signPublicKeyPem: keyctx.device.cert.signPublicKeyPem,
    purgeAgentData: deps.purgeAgentData ?? (async () => {}),
    ...(deps.backupConfigured ? { backupConfigured: deps.backupConfigured } : {}),
    // 第 74 批 FX9（设计评分 P14-1）：没开律所共享文件夹时，回执不写“律所共享文件夹 待删除”
    shareFolderConfigured: () => !!config.syncShareDir,
  });
  /** 删除回执（含签名与签名设备证书，可离线验签：证书由律所根公钥签发）。 */
  const receiptView = (matterId: string) => {
    const r = deletionReceiptOf(db, matterId);
    if (!r) return null;
    const certJson = db.get<{ cert_json: string }>(`SELECT cert_json FROM devices WHERE device_id = ?`, [r.receipt.device_id])?.cert_json;
    const current = certJson ? (JSON.parse(certJson) as DeviceCertificate) : r.receipt.device_id === keyctx.device.deviceId ? keyctx.device.cert : null;
    // 当前证书验不过时再试同一设备编号的留档证书（复核 B4-A11）
    // 留档证书只对见证序号不晚于其上界的回执有效（复核 B4-R10）：回执由签名的 matter.purged 审计事件见证
    const witness = db.get<{ seq: number }>(
      `SELECT se.seq FROM signed_events se JOIN audit_events ae ON se.kind = 'audit_event' AND se.ref_id = CAST(ae.audit_event_id AS TEXT)
        WHERE ae.action = 'matter.purged' AND ae.object_id = ? ORDER BY se.seq DESC LIMIT 1`,
      [matterId],
    )?.seq ?? null;
    let cert = current;
    if (!(current && verifyDeletionReceipt(r.receipt, r.signature, current.signPublicKeyPem)) && witness !== null) {
      const archived = archivedCertsOf(db, r.receipt.device_id).find(
        (a) => witness <= a.supersededSeq && a.cert.deviceId === r.receipt.device_id && verifyCertSignature(a.cert, keyctx.firm.rootPublicKeyPem, keyctx.firm.accountCaPublicKeyPem ?? null) && verifyDeletionReceipt(r.receipt, r.signature, a.cert.signPublicKeyPem),
      );
      if (archived) cert = archived.cert;
    }
    return { ...r, signer_cert: cert, signature_valid: cert ? verifyDeletionReceipt(r.receipt, r.signature, cert.signPublicKeyPem) : false };
  };

  recoverEditRuns({ db });
  const docPageApiDeps: DocPageApiDeps = {
    depsOf: (id) => pageDeps(id),
    requireArtifact: (aid, id) => requireArtifact(db, aid, id),
    requireMatterWriter: (mid, id) => requireMatterWriter(db, mid, id),
    nameOf: (u, t) => personNameOf(u, t),
    isMember: (mid, u) => !!db.get(`SELECT 1 AS x FROM open_matter_members WHERE matter_id = ? AND user_id = ? AND removed_at IS NULL`, [mid, u]),
    aiBlock: aiBlockFor,
    audit: (id, action, objectId, detail) => audit(db, id, action, "artifact", objectId, detail === undefined ? undefined : sha256Hex(detail), keyctx),
    carry: (a, id) => (cx.tokens ? carryInto({ ...pageDeps(id), tokens: cx.tokens }, a, id.userId) : { done: 0, left: [] }),
  };
  const learned = createLearnedApi({
    depsOf: (id) => learnedDeps(id),
    pageDeps: (id) => pageDeps(id),
    requireMatterAccess: (mid, id) => requireMatterAccess(db, mid, id),
    requireMatterWriter: (mid, id) => requireMatterWriter(db, mid, id),
    requireRun: (rid, id) => requireRunAccess(db, rid, id),
    requireArtifact: (aid, id) => requireArtifact(db, aid, id),
    nameOf: (u, t) => personNameOf(u, t),
    skillVersion: (sid) => (deps.skills?.ok ? (deps.skills.skills.find((x) => x.id === sid)?.version ?? null) : null),
    skillTitle: (sid) => (deps.skills?.ok ? (deps.skills.skills.find((x) => x.id === sid)?.title ?? null) : null),
    createTeamMatter: async (title, id) => ((await api["matters.create"]!({ title, stance: "知识库", collab_scope: "team", share_basis: { basis: "other", note: "知识库：只放审过的通用要点与方法，不含案情" } }, id)) as { matter: { matter_id: string } }).matter.matter_id,
    answersOf: (rid) => ledgerAnswers(db, [rid]),
    tokenize: (mid, texts) => (tokens ? tokens.tokenizeAll(mid, [...texts]).map((r) => r.text) : [...texts]),
    chat: (id, mid, kind, messages, note, signal) => shortChat(id, mid, kind, messages, note, signal),
    once: deps.qa
      ? async (who, system, text, signal) => {
          try {
            return await deps.qa!.once(system, text, who.tenantId, who.userId, signal);
          } catch (e) {
            const c = (e as { code?: string }).code;
            throw c === "provider_unavailable" ? new DomainError("provider_unavailable", (e as Error).message, 503) : c === "validation" ? new DomainError("validation", (e as Error).message, 422) : e;
          }
        }
      : null,
    aiBlock: aiBlockFor,
    importAllowed: () => deps.governance?.skillImportAllowed() ?? true,
    audit: (id, action, objectId, detail) => audit(db, id, action, "learned", objectId, detail === undefined ? undefined : sha256Hex(detail), keyctx),
  });
  // V57：本地知识库（条目、双链、检索、关系图）
  const kb = createKbApi({
    depsOf: (id) => learnedDeps(id),
    lawdb,
    today: () => localToday(),
    requireMatterAccess: (mid, id) => requireMatterAccess(db, mid, id),
    requireMatterWriter: (mid, id) => requireMatterWriter(db, mid, id),
    requireArtifact: (aid, id) => requireArtifact(db, aid, id),
    requireRun: (rid, id) => requireRunAccess(db, rid, id),
    nameOf: (u, t) => personNameOf(u, t),
    others: (mid, text, id) => (otherMatters?.look(mid, text, id).hits ?? []).map((h) => ({ title: h.title, names: h.names.map((n) => n.value) })),
    restore: (mid, text) => (tokens ? tokens.restore(mid, text).text : text),
    artifactBytes: (row) => originalBytes(pageDeps({ tenantId: row.tenant_id, userId: row.created_by } as Identity), row),
    artifactText,
    skillTitle: (sid) => (deps.skills?.ok ? (deps.skills.skills.find((x) => x.id === sid)?.title ?? null) : null),
    workspaceDir: config.workspaceDir,
    saveTo: (path, bytes) => writeExportFile(path, bytes, config.workspaceDir),
    mayExport: (what) => assertNotRevokedForExport(what),
    removedFrom: (mid) => removedFromMatter(mid),
    audit: (id, action, objectId, detail) => audit(db, id, action, "knowledge", objectId, detail === undefined ? undefined : sha256Hex(detail), keyctx),
  });
  // V56：定时再做的任务；到点由内核每分钟巡检一次（index.ts 调 recurring.tick）
  const recurring = createRecurringApi({
    db,
    deviceId: keyctx.device.deviceId,
    requireMatterWriter: (mid, id) => requireMatterWriter(db, mid, id, { action: "add" }),
    runIsLocal: (rid) => runIsLocal(db, rid, keyctx.device.deviceId),
    call: (method, p, id) => api[method]!(p, id),
    maxMode: (mid) => deps.matterPolicy?.(mid).maxMode ?? "auto",
    modeRank: MODE_RANK,
    audit: (id, action, objectId) => audit(db, id, action, "recurring", objectId, undefined, keyctx),
  });
  const rooms = new OfficeRooms({
    host: () => deps.documentEngine.host(),
    live: (mid, room) => (db.get<{ s: string }>(`SELECT collab_scope AS s FROM matters WHERE matter_id = ?`, [mid])?.s === "team" ? (deps.liveDocs?.live(mid, room) ?? null) : null),
    keys: (mid) => deps.liveDocs!.keys(mid),
    deviceId: keyctx.device.deviceId,
    depsOf: (id) => pageDeps(id),
    canWrite: (mid, id) => {
      try {
        requireMatterWriter(db, mid, id);
        return true;
      } catch {
        return false;
      }
    },
    pull: () => deps.liveDocs?.pull(),
    push: () => deps.liveDocs?.push(),
    notify: (m) => deps.broadcast?.(m),
    audit: docPageApiDeps.audit,
    onError: (e) => slog.event("KERNEL_LIVE_DOC_FAILED", errFields(e)),
  });
  if (deps.roomsRef) deps.roomsRef.current = rooms;
  const api: Record<string, Handler> = {
    ...mattersHandlers(cx),
    ...recurring,
    ...firmHandlers(cx),
    ...materialsHandlers(cx),
    ...runsHandlers(cx),

    // 成果页（V55 B1a/B1b）：drafts.* / requests.* / suggestions.*
    ...createDocPageApi(docPageApiDeps),
    // V57：编辑器（ONLYOFFICE）
    ...createEditorApi({
      ...docPageApiDeps,
      rooms,
      engine: deps.documentEngine,
      material: (docId, who) => {
        const row = db.get<any>(`SELECT * FROM document_versions WHERE document_version_id = ? AND tenant_id = ?`, [docId, who.tenantId]);
        if (row) requireMatterAccess(db, row.matter_id, who);
        return materialForEditor(row, () => blobs.read(String(row.storage_uri)), () => quarantineText(row.quarantine_reason).preview);
      },
      // 导出前看的就是将要交出去的那份字节
      external: async (p, who) => {
        const r = (await api["external.preview"]!(p, who)) as { filename: string; data_base64: string };
        return { filename: r.filename, bytes: Buffer.from(r.data_base64, "base64") };
      },
      officeFile: (p, who) => {
        const f = deps.office?.()?.file(String(p.job_id ?? ""), Number(p.turn), String(p.output ?? ""), who.tenantId, who.userId);
        if (!f) throw new DomainError("not_found", "本机没有启用通用办公", 404);
        return { filename: f.name, bytes: f.bytes };
      },
      notify: (m) => deps.broadcast?.(m),
    }),
    // V55 C2、C4：Word 导回、两版合并
    ...createWordImportApi({ ...docPageApiDeps, requireMatterAccess: (mid, id) => requireMatterAccess(db, mid, id) }),

    // V55 恢复第 3 项：事项里随时说一句话、记录里合并对话与任务
    ...createMatterAskApi(askDeps()),
    ...createAskedNextApi({ db, deviceId: askDeps().deviceId, requireMatterAccess: (mid, id) => requireMatterAccess(db, mid, id) }),

    // V55 B2a/B2b/B1b 甲：争点、对方文书对照、签发两区、对外版导出
    ...createMatterPageApi({
      engine: deps.documentEngine,
      checkWords: (mid, id, texts) => otherMatters?.save(mid, texts, id),
      materialText: (docId, who) => (api["materials.text"]!({ document_version_id: docId }, who) as { paragraphs: string[] }).paragraphs.join("\n"),
      depsOf: (id) => matterPageDeps(id),
      requireArtifact: (aid, id) => requireArtifact(db, aid, id),
      requireMatterAccess: (mid, id) => requireMatterAccess(db, mid, id),
      requireMatterWriter: (mid, id) => requireMatterWriter(db, mid, id),
      requireIssuer: (mid, id) => requireIssuerRole(db, mid, id),
      canSign: (mid, id) => issuerNow(mid, id),
      nameOf: (u, t) => personNameOf(u, t),
      isMember: (mid, u) => !!db.get(`SELECT 1 AS x FROM open_matter_members WHERE matter_id = ? AND user_id = ? AND removed_at IS NULL`, [mid, u]),
      aiBlock: aiBlockFor,
      assertExportAllowed: (a) => {
        assertMayTakeOut(a.matter_id, "导出对外版");
        assertExportAllowed(lawdb, db, a.run_id);
      },
      saveTo: (path, bytes) => writeExportFile(path, bytes, config.workspaceDir),
      factMarks: (a) => artifactFactsFor(db, blobs, a).map((m) => ({ raw: m.raw, nth: m.nth, status: m.status, facts: m.facts.map((f) => ({ fact_id: f.fact_id, statement: f.statement, status: f.status, filename: null, quote: null })), ...(m.unmatched ? { unmatched: m.unmatched } : {}), ...(m.sourced ? { sourced: m.sourced } : {}) })),
      procEarly: (mid, id) => (api["deadlines.proposed"]!({ matter_id: mid }, id) as any).proc,
      procDue: (mid, id) => ((api["deadlines.board"]!({ matter_id: mid }, id) as any).deadlines as any[]).filter((x) => !x.blind && x.status === "open"),
      audit: (id, action, objectId, detail) => audit(db, id, action, "artifact", objectId, detail === undefined ? undefined : sha256Hex(detail), keyctx),
    }),

    // V55 恢复第 8 项：签发后另存到律所指定的文件夹
    ...createArchiveApi({
      db,
      appData: appDataRoot(config.workspaceDir),
      newId: () => `arc_${randomUUID()}`,
      now: nowIso,
      today: () => localToday(),
      firmLayout: () => deps.governance?.archiveLayout() ?? null,
      requireArtifact: (aid, id) => requireArtifact(db, aid, id),
      requireMatterWriter: (mid, id) => requireMatterWriter(db, mid, id),
      assertAllowed: (a) => {
        assertMayTakeOut(a.matter_id, "另存成果");
        assertExportAllowed(lawdb, db, a.run_id);
      },
      internal: (a, id) => internalCopy(a, id, exportFileOf(a, id, { restore: true, asDocx: true })),
      external: (a, id) => buildExternal(matterPageDeps(id), a, id.userId, { form: "clean" }),
      recordExternal: (a, id, f) => recordExport(matterPageDeps(id), a, id.userId, { ...f, form: "clean", baseline: null, visibleLabel: true }),
      audit: (id, action, kind, objectId, detail) => audit(db, id, action, kind, objectId, sha256Hex(detail), keyctx),
    }),

    // V55 恢复第 8 项：客服那边还留着这台电脑传的哪些诊断包，自己可以删
    ...createSupportPackagesApi({
      support: () => (gate?.supportConfigured && deps.controlPlane ? { token: () => deps.controlPlane!.supportToken(), send: (r) => gate!.support(r) } : null),
      audit: (id, action, objectId) => audit(db, id, action, "support_upload", objectId, undefined, keyctx),
    }),

    // V55 A5/A5b：期限总表、送达登记、第二人确认、待办指派、首页要处理的
    ...createBoardApi({
      depsOf: (id) => matterPageDeps(id),
      requireMatterAccess: (mid, id) => requireMatterAccess(db, mid, id),
      requireMatterWriter: (mid, id) => requireMatterWriter(db, mid, id),
      nameOf: (u, t) => personNameOf(u, t),
      today: () => localToday(),
      relaxed: (id, type) => singleConfirmAllowed(governanceBody(db, id.tenantId), type),
      remind: (id, mid, d) => remindForDeadline(id, mid, d),
      mayExport: (what) => assertNotRevokedForExport(what),
    removedFrom: (mid) => removedFromMatter(mid),
      saveTo: (path, bytes) => writeExportFile(path, bytes, config.workspaceDir),
      audit: (id, action, objectId, detail) => audit(db, id, action, "matter", objectId, detail === undefined ? undefined : sha256Hex(detail), keyctx),
    }),

    // V55 恢复范围第 2 项：分析台二期（后台读材料、证据、要件与证明、下一步、风险评估）
    ...createAnalysisApi({
      depsOf: analysisDeps,
      reader,
      requireMatterAccess: (mid, id) => requireMatterAccess(db, mid, id),
      requireMatterWriter: (mid, id) => requireMatterWriter(db, mid, id),
      aiBlock: aiBlockFor,
      sensitive: sensitiveMatter,
      readAheadDefault: () => deps.governance?.materialReadAhead() ?? false,
      // 整理与评估会带上争点与律师写的理由：先核一遍有没有另一位客户的名字
      chat: async (id, mid, system, user, note, signal, subject) => (guardRecord(mid, id), await shortChat(id, mid, "analysis", [{ role: "system", content: system }, { role: "user", content: user }], note, signal, subject, subject ? "low" : null)).content,
      nameOf: (u, t) => personNameOf(u, t),
      audit: (id, action, objectId, detail) => audit(db, id, action, "matter", objectId, detail === undefined ? undefined : sha256Hex(detail), keyctx),
    }),

    ...createBatchApi({
      depsOf: analysisDeps,
      pool: batchPool,
      requireMatterAccess: (mid, id) => requireMatterAccess(db, mid, id),
      requireMatterWriter: (mid, id) => requireMatterWriter(db, mid, id),
      aiBlock: aiBlockFor,
      nameOf: (u, t) => personNameOf(u, t),
      audit: (id, action, objectId, detail) => audit(db, id, action, "matter", objectId, detail === undefined ? undefined : sha256Hex(detail), keyctx),
    }),

    // V55 B3/C3/R-29/R-31：学到的东西与知识库
    ...learned.api,
    ...kb.api,
    // V57：共性问题反馈（平台一级）
    ...createImproveApi({
      service: deps.improve ?? null,
      requireRun: (rid, id) => requireRunAccess(db, rid, id),
      // 送模型时单位名称可以照原样；这句话要离开本所，本案各方的单位名称也换掉
      tokenize: (mid, text) => {
        if (!tokens) return text;
        const masked = tokens.spansIn(mid, text).sort((a, b) => b.start - a.start).reduce((t, h) => `${t.slice(0, h.start)}〔${h.category === "org" ? "公司" : "人"}〕${t.slice(h.end)}`, text);
        return tokens.tokenizeAll(mid, [masked])[0]!.text;
      },
      general: (id, text) => {
        try {
          assertGeneral(learnedDeps(id), id.userId, text, "这句话");
          return null;
        } catch (e) {
          if (e instanceof DomainError) return /[：:]([^。]+)。/.exec(e.message)?.[1] ?? e.message;
          throw e;
        }
      },
    }),

    // 案卷文件夹（第 48 批）：materials.link_folder / sync_folder / unlink_folder / search——每份文件照常走 materials.import
    ...createFirmGovernanceApi({
      db,
      service: deps.firmGov ?? null,
      call: deps.controlPlane ? (m, p, b) => deps.controlPlane!.request(m, p, b) : null,
      requireMatterAccess: (mid, who) => requireMatterAccess(db, mid, who),
      requireMatterOwner: (mid, who, why) => requireMatterOwner(db, mid, who, why),
      requireMatterWriter: (mid, who) => requireMatterWriter(db, mid, who),
      anonIdOf: (mid) => deps.governance?.anonIdOf(mid) ?? null,
      nameOf: (u, t) => personNameOf(u, t),
      chainDeps,
      audit: (who, action, kind, objectId, detail) => audit(db, who, action, kind, objectId, detail, keyctx),
      verifyLedger: async () => keyctx.signer.verifyChainAsync(),
      sign: (bytes) => keyctx.device.signer.signSync(bytes),
      deviceId: keyctx.device.deviceId,
      saveTo: (path, bytes) => writeExportFile(path, bytes, config.workspaceDir),
    }),
    ...createMatterFolderApi({
      db,
      workspaceDir: config.workspaceDir,
      ownDeviceId: keyctx.device.deviceId,
      requireMatterAccess: (mid, id) => requireMatterAccess(db, mid, id),
      requireMatterWriter: (mid, id, opts) => requireMatterWriter(db, mid, id, opts),
      importFile: async (a, id) => (await api["materials.import"]!({ matter_id: a.matterId, path: a.path, filename: a.filename, mime: a.mime, sha256: a.sha256, dedupe: false }, id)) as { document_version_id: string },
      audit: (id, action, kind, objectId, detailHash) => audit(db, id, action, kind, objectId, detailHash, keyctx),
    }),
    ...reviewHandlers(cx),
    ...accountHandlers(cx),
    ...workspaceHandlers(),
    // V55 恢复第 8 项：新电脑登录的二次确认（个人工作室；云端没有这项能力时回 supported: false）
    ...createNewDeviceConfirmApi({
      features: async () => (deps.controlPlane && deps.account ? ((await deps.account.features?.()) ?? null) : null),
      personal: () => deps.account?.meta?.()?.workspace_kind === "personal",
      account: async (m, path, body) => {
        const cp = requireCpAccount();
        return accountCp(() => cp.account(m, path, body));
      },
      audit: (id, action, objectId) => audit(db, id, action, "device", objectId, undefined, keyctx),
    }),
    ...membersHandlers(cx),
  };

  /** 律所管理员（成员角色）：告警确认、公钥变更核对。 */
  /** V55 G1a：本所给团队事项定的保留期（天）；没定、个人事项为 null。 */
  function retentionDays(collabScope: string, tenantId: string): number | null {
    return collabScope === CollabScope.team ? (governanceBody(db, tenantId)?.retention_default_days ?? null) : null;
  }

  /** V55 G0⑥：团队事项的删除、解除保全，没有本所风控的有效确认记录就拒绝（判断在内核；界面的按钮状态只是提示）。 */
  function requireSecondPerson(matter: { matter_id: string; collab_scope: string }, action: "delete" | "release_hold", id: Identity): ConfirmedMatterAction | null {
    if (!deps.needsSecondPerson?.(matter.collab_scope)) return null;
    const g = gateOf(chainDeps(id), { tenantId: id.tenantId, matterId: matter.matter_id, action, actor: id.userId });
    if (!g.ok) throw confirmationError(action, g.reason);
    audit(db, id, `matter.${action}_confirmed_by`, "matter", matter.matter_id, sha256Hex(`${g.confirmation.id}:${g.confirmation.confirmed_by}`), keyctx);
    return g.confirmation;
  }

  function requireFirmAdmin(id: Identity): void {
    const role = db.get<{ role: string }>(`SELECT role FROM memberships WHERE tenant_id = ? AND user_id = ?`, [id.tenantId, id.userId])?.role;
    if (role !== "firm_admin" && role !== "partner") throw forbidden("需要律所管理员或合伙人角色");
  }

  /**
   * 管理员设备（阶段 6；第 02 篇 §9.11：放宽类策略与连接器登记须管理员设备签名）：成员角色为律所管理员，且本机设备证书角色为 admin
   * （证书由律所根签发；控制面不能自造）。未配置控制面时这些操作不可用。
   */
  function requireAdminDevice(id: Identity): void {
    const role = db.get<{ role: string }>(`SELECT role FROM memberships WHERE tenant_id = ? AND user_id = ?`, [id.tenantId, id.userId])?.role;
    if (role !== "firm_admin") throw forbidden("需要律所管理员角色");
    if (keyctx.device.cert.role !== "admin") throw forbidden("本设备不是管理员设备（设备证书角色须为 admin）");
    if (!deps.controlPlane) throw new DomainError("provider_unavailable", edition === "trial" ? "试用版不提供律所策略的起草与发布" : "这台电脑没有连接中软服务：律所策略的起草、签名与发布不可用", 503);
  }

  function requireMatterOwner(db2: KernelDb, matterId: string, id: Identity, msg = "成员变更需要事项负责人角色"): void {
    const row = db2.get<{ matter_role: string }>(`SELECT matter_role FROM matter_members WHERE matter_id = ? AND user_id = ? AND removed_at IS NULL`, [matterId, id.userId]);
    if (row?.matter_role !== "owner") throw forbidden(msg);
  }

  // ─── 第 73 批（V47，D-307～D-309，契约 02 §2）：团队共享事项的前置条件、同事名单与成员视图 ───

  /** 成员写操作门禁（viewer 最小权限）：有效成员（墓碑过滤）且非 viewer；节点身份例外见下。 */
  function requireMatterWriter(db2: KernelDb, matterId: string, id: Identity, opts?: { allowClosed?: boolean; action?: "add" }): void {
    // 数据生命周期（迁移 0021）：已结案事项只读（取消、对账等收尾操作除外）；已删除事项不可写
    const lc = db2.get<{ lifecycle: string }>(`SELECT lifecycle FROM matters WHERE matter_id = ?`, [matterId])?.lifecycle;
    if (lc === "purged" || (lc === "closed" && !opts?.allowClosed)) requireActiveMatter(db2, matterId);
    // 节点执行权限来自 node_allowed 授权而非成员角色（§5.3 服务成员：节点行是 viewer 但被授权执行）
    const dev = db2.get<{ role: string }>(`SELECT role FROM devices WHERE device_id = ?`, [keyctx.device.deviceId]);
    if (dev?.role === "node") {
      const m = db2.get<{ node_allowed: number; confidentiality: string; consent_status: string }>(`SELECT node_allowed, confidentiality, consent_status FROM matters WHERE matter_id = ?`, [matterId]);
      if (m?.node_allowed === 1 && dataLevelOf(m.confidentiality, m.consent_status) !== "L3b") return;
    }
    // open_matter_members：被隔离的人虽还在成员名单里，也不能写
    const row = db2.get<{ matter_role: string }>(`SELECT matter_role FROM open_matter_members WHERE matter_id = ? AND user_id = ? AND removed_at IS NULL`, [matterId, id.userId]);
    if (!row) throw forbidden("你不是该事项成员（或已被移出）");
    // 第 73 批（P2-2）：负责人已把这台电脑的主人移出这个团队共享事项（本机还没收到移出、中继已不认它为读者）：转只读，已有内容保留
    if (removedFromMatter(matterId)) throw new DomainError("forbidden", "负责人已把你移出这个事项：之后的改动不会再同步给同事；已有内容留在你的电脑上，只能查看，不能再改、下载或导出", 403, { reason: "removed_from_matter" });
    // 第 74 批（D-320）：负责人已删除这个事项——不再和同事同步，转只读（已有内容保留，可以从这台电脑上删除）
    if (deletedByOwner(matterId)) throw new DomainError("forbidden", "负责人已删除这个事项：之后不会再和同事同步；你电脑上已有的内容保留，可以查看和下载，不能再改，也可以从你的电脑上删除", 403, { reason: "deleted_by_owner" });
    // 第 73 批（P3-3）：律师层的话（D-310 角色只说“只看”），带负责人姓名
    if (row.matter_role === "viewer") {
      const owner = db2.get<{ user_id: string }>(`SELECT user_id FROM matter_members WHERE matter_id = ? AND matter_role = 'owner' AND removed_at IS NULL ORDER BY added_at LIMIT 1`, [matterId])?.user_id ?? null;
      // 复测 P3-D：只写真实姓名（名单 / 本机记的姓名；账号代号不算），取不到就只说“负责人”；加材料、发起任务与其它修改分开说
      const ownerName = owner ? realNameOf(owner, id.tenantId) : null;
      const what = opts?.action === "add" ? "不能加材料或发起任务" : "不能修改这个事项";
      throw new DomainError("forbidden", `你在这个事项里是“只看”：${what}，请找负责人${ownerName ?? ""}`, 403, { reason: "viewer_read_only", owner_name: ownerName });
    }
  }

  /**
   * 复测 P3-D：给律师看的真实姓名——先看同事名单（现取或缓存），再看本机记的姓名（本人用激活记录）；
   * 本机记的是成员编号或账号代号（成员标识，例如 qa14a）时不算，返回 null（调用方只写“负责人”）。
   */
  /**
   * 第 74 批（D9）：界面上显示一个人（客户授权的记录人、共享依据的记录人、签发人、同事任务的发起人、事实的确认人）——
   * 同事名单里的姓名优先（同事电脑上的用户行常只有编号式名字，D6 实拍复核页“u00d9f7记录”），其次本机已知的姓名；
   * 都没有为 null（编号片段不给）。只读本机缓存的名单、不联网。
   */
  function personNameOf(userId: string | null | undefined, tenantId?: string): string | null {
    if (!userId) return null;
    const tid = tenantId ?? db.get<{ tenant_id: string }>(`SELECT tenant_id FROM users WHERE user_id = ?`, [userId])?.tenant_id ?? "";
    // 只登记了账号、没登记姓名的给 null，由各处写“你”“本所同事”：账号编号不拿给律师看（V57 界面评审 49）
    return realNameOf(userId, tid);
  }

  function realNameOf(userId: string, tenantId: string): string | null {
    const roster = rosterMem && rosterMem.tid === tenantId ? rosterMem.members : (readRosterCache(keyctx.keysDir, tenantId)?.members ?? []);
    const fromRoster = roster.find((m) => m.user_id === userId)?.name;
    if (fromRoster) return fromRoster;
    const n = displayNameOf(userId, null);
    if (!n) return null;
    const slug = userId.split("_").slice(2).join("_");
    return n === slug || n === userId ? null : n;
  }

  /** 第 73 批（P3-3）：这台电脑能不能写这个事项（与 requireMatterWriter 同一口径，不抛错）——界面据此收起写入口。 */
  function canWriteMatter(matterId: string, id: Identity): boolean {
    try {
      requireMatterWriter(db, matterId, id);
      return true;
    } catch {
      return false;
    }
  }

  /** 第 73 批（P2-2）：这台电脑的主人已被负责人移出这个团队共享事项（据中继：不再是读者；见 ShareRelaySync.removedFrom）。 */
  function removedFromMatter(matterId: string): boolean {
    return !!deps.shareRelay?.removedFrom(matterId);
  }
  /** 这台电脑报过、或会报的移出编号（成员链上的；经中继得知的另算一个）。 */
  function removalIds(matterId: string, id: Identity): string[] {
    const r = relayRemovalOf(chainDeps(id), matterId, id.userId);
    return [...removalEventsOf(chainDeps(id), matterId, id.userId), ...(r ? [r] : [])].map((x) => x.event_id);
  }
  /** 第 74 批（D-330）：中软上的副本被异常删除（中继 410、删除声明核验不过或没有；见 ShareRelaySync.relayCopyMissing）。 */
  function relayCopyMissing(matterId: string): boolean {
    return !!deps.shareRelay?.relayCopyMissing(matterId);
  }
  /** 第 74 批（D-320）：负责人已删除这个团队共享事项、删掉了中软上的副本（据中继 410 且删除声明核验通过；见 ShareRelaySync.deletedByOwner）。 */
  function deletedByOwner(matterId: string): boolean {
    return !!deps.shareRelay?.deletedByOwner(matterId);
  }

  /** 成员链与同步引擎的依赖（第 12 批：带中继上的控制成员，锚定者与自动轮换据此判断）。 */
  function chainDeps(id: Identity): { db: KernelDb; keyctx: KernelKeyContext; tenantId: string } {
    return { db, keyctx, tenantId: id.tenantId };
  }
  function syncDepsOf(id: Identity): SyncDeps {
    const sr = deps.shareRelay;
    return { db, blobs, keyctx, tenantId: id.tenantId, legacyMemberRows: config.legacyMemberRows, ...(sr ? { relayControl: { foreign: (mid: string) => sr.foreignController(mid), controller: (mid: string) => sr.controllerOf(mid) } } : {}) };
  }

  /** 本机 lamport 递增（墓碑/成员行的行级时钟，与签名链同源）。 */
  /**
   * 成员行的行序号：按事项合并的逻辑时钟（第六轮复核 S11A-49/S11B-48）——该事项已见过（本机写的与收到的）的最大成员行序号加一。
   * 原先取本机事件计数，各设备互不可比：写得少的共同负责人做的移出，在其他设备上被当作“不比本机新”丢掉。
   */
  function nextMemberLamport(db2: KernelDb, matterId: string): number {
    const seen = db2.get<{ l: number | null }>(`SELECT MAX(row_lamport) AS l FROM matter_members WHERE matter_id = ?`, [matterId])?.l ?? 0;
    return seen + 1;
  }

  /**
   * 经中软共享中继同步的事项：成员调整与密钥轮换须由中继上的控制成员（最先经中继同步该事项的负责人）操作（第二轮复核 S11B-19）——
   * 其他负责人的电脑做了，新纪元在中继上登记不上，控制成员不知道这次移出，被移出者会继续收到新内容。
   */
  /**
   * 本机无法确认该事项的负责人时不在本机调整成员（第七轮复核 S11B-52：这期间的调整只在本机生效、发不出去，被移出者仍收到其他成员的新内容）。
   * 纪元冲突不拦：负责人在本机重新轮换正是解除冲突的出路（轮换后本机的冲突告警即清除；非负责人设备的冲突只由冲突另一方的新纪元解除）。
   */
  function requireNoSyncAlert(matterId: string, what: string): void {
    if (!db.get(`SELECT 1 AS x FROM sync_alerts WHERE matter_id = ? AND kind = 'owner_unverifiable'`, [matterId])) return;
    // 第 73 批（D-310）：律师层的话——说清现在不能做什么、等什么会好、实在不行找谁
    throw new DomainError("forbidden", `这台电脑暂时确认不了这个事项的负责人是谁，现在不能${what}：负责人的电脑同步一次后会自动恢复；负责人都已离所的，请联系中软客服`, 403, { reason: "owner_unverifiable" });
  }

  function hasActiveDevice(tenantId: string, userId: string): boolean {
    return !!db.get(`SELECT 1 AS x FROM devices WHERE tenant_id = ? AND member_id = ? AND status = 'active' AND role <> 'node'`, [tenantId, userId]);
  }

  /** 本机记下的姓名（本机发出的邀请、事项成员、本人激活记录）；不认识时退回成员编号（fallback 传 null 则返回 null）。 */
  function displayNameOf(userId: string, fallback: string | null = userId): string | null {
    if (userId === keyctx.device.cert.memberId && config.activation?.member_name) return config.activation.member_name;
    const n = db.get<{ display_name: string }>(`SELECT display_name FROM users WHERE user_id = ?`, [userId])?.display_name;
    return n && n !== userId ? n : fallback;
  }

  function holdsFirmRoot(): boolean {
    try {
      getFirmRootPrivateKey(keyctx.keysDir);
      return true;
    } catch {
      return false;
    }
  }

  function canRemoveMembers(id: Identity): boolean {
    const role = db.get<{ role: string }>(`SELECT role FROM memberships WHERE tenant_id = ? AND user_id = ?`, [id.tenantId, id.userId])?.role;
    return role === "firm_admin" && keyctx.device.cert.role === "admin" && !!deps.controlPlane && holdsFirmRoot();
  }

  /**
   * 当前事项密钥纪元：本机持有面向自己包裹的最高纪元（无记录为 1）。不取全部包裹的最大值——同步送来的、没有本机包裹的纪元
   * 不改变本机用哪把密钥加密（第 11 批复核 S11A-02）。
   */
  function currentMatterEpoch(db2: KernelDb, matterId: string): number {
    const r = db2.get<{ e: number | null }>(`SELECT MAX(epoch) AS e FROM matter_keys WHERE matter_id = ? AND wrapped_for = ?`, [matterId, keyctx.device.deviceId]);
    return r?.e ?? 1;
  }

  const w1 = createW1Api({
      db,
      deviceId: keyctx.device.deviceId,
      tokens: tokens ?? null,
      others: otherMatters,
      approvals: deps.approvals ?? null,
      qa: deps.qa ?? null,
      kap: deps.kap ?? null,
      matterPolicy: (mid) => {
        if (!deps.matterPolicy) throw new DomainError("not_found", "当前引擎没有运行策略", 404);
        return deps.matterPolicy(mid);
      },
      ...(deps.lookupBlockOf ? { lookupBlockOf: deps.lookupBlockOf } : {}),
      requireRunAccess: (rid, id) => requireRunAccess(db, rid, id),
      assertLocalRun: (run, id) => ownRun(run, id),
      requireMatterWriter: (mid, id) => requireMatterWriter(db, mid, id),
      audit: (id, action, kind, objectId, detailHash) => audit(db, id, action, kind, objectId, detailHash, keyctx),
      deviceFacts: async () => {
        const ledger = (await deps.kap?.capabilities()) ?? null;
        return ledger ? { ledger } : null;
      },
      gateFacts: () => (gate ? { running: gate.running, routes: gate.routes(), search_configured: !!gate.upstreams.search, fetch: gate.upstreams.fetch ?? "disabled" } : null),
  });
  let envProbeCache: { at: number; result: EnvProbeResult } | null = null;
  /** 脱敏诊断包（导出与上传预览共用同一生成）。 */
  const buildDiag = (id: Identity) =>
    buildDiagnostics({
      db,
      tokens: tokens ?? null,
      tenantId: id.tenantId,
      deviceId: keyctx.device.deviceId,
      signer: keyctx.device.signer,
      status: async () => api["kernel.status"]!({}, id),
      capabilities: async () => w1["kernel.capabilities"]!({}, id),
      logsDir: join(config.workspaceDir, "logs"),
      envProbe: async () => all["device.env_probe"]!({}, id),
    });
  /** 待确认上传的诊断包（内容摘要 → 生成者与内容；只在内存，10 分钟；每人只留最近一份）。 */
  const pendingUploads = new Map<string, { at: number; userId: string; data_base64: string }>();
  const UPLOAD_PREVIEW_TTL_MS = 10 * 60_000;
  // 发送途中内核退出留下的“进行中”记录：结果不明（复核 S9B-02）
  db.run(`UPDATE support_uploads SET status = 'unknown', error_code = 'interrupted', updated_at = ? WHERE status = 'pending'`, [new Date().toISOString()]);
  const all: Record<string, Handler> = {
    ...api,
    ...w1,
    ...diagnosticsHandlers(cx),
  };
  // V56（D-561）：律师写下、之后会随任务发给 AI 的文字，存之前统一核一遍有没有另一位客户的名字（said-words.ts）
  for (const m of SAID_METHODS) {
    const h = all[m];
    if (!h) throw new Error(`said-words.ts 登记的方法不存在：${m}`);
    all[m] = (p, id) => {
      const mid = String(p?.matter_id ?? "");
      if (otherMatters && mid && db.get(`SELECT 1 AS x FROM open_matter_members WHERE matter_id = ? AND user_id = ? AND removed_at IS NULL`, [mid, id.userId])) otherMatters.save(mid, saidIn(p), id);
      return h(p, id);
    };
  }
  // V57（D-689）：有同事在一起编辑时，助手改稿、合并、写回 Word、准备签发先请大家停一下
  guardRooms(all, {
    rooms,
    depsOf: (id) => pageDeps(id),
    requireArtifact: docPageApiDeps.requireArtifact,
    requireMatterWriter: docPageApiDeps.requireMatterWriter,
    importArtifact: (iid, id) => {
      const x = pageDeps(id);
      return artOf(x, importOf(x, iid, id.userId).artifact_version_id);
    },
    onError: (e) => slog.event("KERNEL_LIVE_DOC_FAILED", errFields(e)),
  });
  // 第 74 批（D-316）：负责人 / 同步管理可能变了的方法成功之后，按需上报交接计数（防抖、单飞；计数没变不发）
  for (const m of HANDOVER_TRIGGERS) {
    const h = all[m];
    if (!h) continue;
    all[m] = async (p, id) => {
      const r = await h(p, id);
      noteHandoverChanged(id);
      return r;
    };
  }
  return all;
}
