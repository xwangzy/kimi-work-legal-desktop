/** 任务没做完时说给律师听的话：为什么停、超时怎么算、交付物齐不齐（V56 从 executor.ts 拆出）。 */
import { cloudFailureKind, CLOUD_CERT_TEXT, CLOUD_BUILD_TEXT } from "../services/cloud-connection.ts";
import type { KernelDb } from "../db.ts";
import { LIVE_ARTIFACT } from "../services/attempt-supersede.ts";
import { unfinishedDraft } from "../services/draft-parts.ts";
import { outlineState } from "../services/argument-outlines.ts";
import { DomainError } from "@zr-legal/domain";
import { findExternalRefs, readZipEntries } from "@zr-legal/docx-engine";
import { WORD_OUTPUT, SHEET_OUTPUT } from "./prompt-text.ts";

/** 所选模型在任务进行中被停用 / 撤出套餐 / 目录已不认时给律师的话（第 72 批 D-299 第 4 条）。 */
export const MODEL_GONE_TEXT = "所选模型已停用，请重新发起";

/** 部分完成时必须列明未完成部分（审查 R-20）；按终态原因给出律师可读的说明。 */
export function remainingFor(status: string, reason: string | null): string[] {
  if (status !== "partial") return [];
  switch (reason) {
    case "length_truncated":
      return ["回答在模型输出长度上限处被截断：截断之后的内容没有生成，请缩小任务范围后补跑或人工补全"];
    case "finish_reason_unknown":
    case "finish_reason_unreported":
      return ["模型没有上报确定的结束原因：回答可能不完整，请逐段复核后再使用"];
    case "host_reported_partial":
      return ["Agent 宿主声明部分完成：未完成部分见任务事件"];
    default:
      return [`未完成原因：${reason ?? "未知"}`];
  }
}

const AI_BUSY = "AI 服务繁忙（请求太多被限流），任务没有完成";
const AI_UNREACHABLE = "AI 服务暂时连不上，任务没有完成";
/** 没做完是不是系统的原因（R-40 用量返还只认这几种）：服务连不上、太忙、超时。额度、登录、事项设置、内容拦截都不是。 */
export function systemFailureOf(status: string, reason: string | null): "upstream_failed" | "timed_out" | null {
  if (status === "timed_out") return "timed_out";
  return status === "failed" && reason && (reason.startsWith(AI_BUSY) || reason.startsWith(AI_UNREACHABLE)) ? "upstream_failed" : null;
}

/** 模型本身用不了（不是网络、额度或登录的事）：上游拒收、没有路由、已停用、套餐不含。 */
export const MODEL_UNUSABLE_RE = /^(?:upstream_40[04]|model_not_routed|model_disabled|model_not_allowed)$/;

/**
 * 任务失败时给律师看的一句话（第 28 批模型不可用演练：原来写“Agent 任务未成功：host_reported_failure”）。
 * 第 46 批（主文 §5-2）：不再把原始错误拼进括号——原文留在任务事件 agent.outcome 的 error 字段里（诊断信息可导出），这里只给原因与办法；
 * 网关的额度与登录拒绝按错误码匹配（出站闸门把网关错误体里的代码以“[kwl:代码]”附在说明末尾带给执行器），中文原文只作旧网关的兜底。纯函数。
 */
export function agentFailureText(reason: string | null, error: string | null): string {
  const err = (error ?? "").replace(/\s+/g, " ").trim().slice(0, 300);
  const code = /\[kwl:([a-z0-9_]{1,60})\]/.exec(err)?.[1] ?? null;
  const has = (c: string, legacy?: RegExp) => code === c || new RegExp(`\\b${c}\\b`).test(err) || (!!legacy && legacy.test(err));
  // 第 52 批（第 50 批 IP 部署演练发现）：闸门的证书校验、钉住不符与安装包连接配置不完整（“[kwl:tls_*]”“[kwl:upstream_*]”）——原来落到“AI 服务暂时连不上”，IT 分不清
  const cloud = cloudFailureKind(code);
  if (cloud === "cert") return `任务没有完成：${CLOUD_CERT_TEXT}；已完成且可验证的部分保留，处理好后点“重新运行”`;
  if (cloud === "build") return `任务没有完成：${CLOUD_BUILD_TEXT}；已完成且可验证的部分保留`;
  // 第 44 批：本产品自己的额度规则（网关 402：频率窗口、本期额度、律所上限、个人额度、未定价）——不是连不上，说清原因与怎么办
  if (has("quota_burst", /频率窗口|5 小时内的用量/)) return "本所短时间内 AI 用量较多（5 小时频率窗口已满），任务暂停：几小时内窗口自动恢复后点“重新运行”即可，已完成的部分保留、不会重复计用量；常用这么多可请管理员调整套餐";
  if (has("quota_seat_limit", /个人额度|个人 AI 额度/)) return "你的个人 AI 额度已用完，任务暂停：请联系律所管理员调整你的个人上限；已完成的部分保留，处理好后点“重新运行”，不会重复计用量";
  if (has("quota_cap_reached", /律所设定的(本期用量)?上限|律所设定的本期用量上限/)) return "已到律所设定的本期 AI 用量上限，任务暂停：请律所管理员在“设置 → 套餐与用量”调整上限；已完成的部分保留，处理好后点“重新运行”";
  if (has("quota_exhausted", /本期 AI 额度(已用完|不足)|AI 额度暂时不足/)) return "本所本期 AI 额度已用完，任务暂停：下期自动重置，或请律所管理员联系中软加量；已完成的部分保留，处理好后点“重新运行”";
  if (has("price_unconfigured", /还没有定价/)) return "这个 AI 模型还没有定价，按金额计的套餐暂不可用：请联系律所管理员或中软客服；已完成的部分保留";
  // 第 54 批：其余额度拒绝（控制面不发额度租约时网关回 402 quota_denied 或透传控制面码）与问答同一口径——重新运行不会好，要管理员处理
  if ((code ?? "").startsWith("quota_")) return "本所暂时无法取得 AI 额度，任务暂停：请联系律所管理员（检查律所许可、套餐与你的席位）；已完成的部分保留，处理好后点“重新运行”，不会重复计用量";
  // 第 54 批：网关内容安全策略拦截（422 content_blocked_*）——同样的材料重新运行仍会被拦，说清原因
  if ((code ?? "").startsWith("content_blocked")) return "发给 AI 的内容被云端内容安全策略拦截，任务没有完成：同样的材料重新运行仍会被拦，请调整所选材料或联系律所管理员；已完成且可验证的部分保留";
  // 第 46 批：登录与 AI 使用授权（网关 401 seat_*、闸门 503 seat_unavailable）——单独说，不说成“连不上”
  if (has("seat_session_inactive", /登录已失效/)) return "登录已失效，任务没有完成：请重新登录，然后点“重新运行”；已完成且可验证的部分保留";
  if (has("seat_device_revoked") || has("seat_seat_revoked")) return "这台电脑的 AI 使用授权已被收回，任务没有完成：请联系律所管理员；已完成且可验证的部分保留";
  if (has("seat_token_missing") || has("seat_unavailable") || (code ?? "").startsWith("seat_") || /\bseat_[a-z_]+\b|AI 使用授权/.test(err)) {
    return "这台电脑暂时没有取得 AI 使用授权（还没登录，或联网续期还没完成），任务没有完成：请确认已登录并联网，稍等一两分钟后点“重新运行”；已完成且可验证的部分保留";
  }
  // 第 46 批真实验收：网关的二次检查拒绝（按事项匿名摘要）——是事项设置的问题，不是“连不上”
  if (has("basis_incomplete", /四项依据未齐备/)) return "这个事项的四项数据依据（委托与保密授权、个人信息处理依据、转委托与次处理者）还没确认，或刚确认还没同步到中软：请在事项“概览”里确认依据，稍等十几秒后点“重新运行”；已完成且可验证的部分保留";
  if (has("endpoint_not_permitted")) return "这个事项没有选用中软标准模型端点，AI 推理不经中软：请在事项设置里检查“模型端点”后点“重新运行”";
  if (has("data_level_not_allowed") || has("data_level_mismatch") || has("l3a_not_permitted")) return "这个事项的数据级别不允许经中软标准端点推理（或律所未放开敏感事项）：请按事项的数据级别改用律所私有端点，或请律所管理员调整律所策略";
  if (has("account_disabled", /账号已停用/)) return "你的账号已被停用，任务没有完成：请联系律所管理员或中软客服；已完成且可验证的部分保留";
  if (has("client_outdated", /客户端版本过旧/)) return "客户端版本过旧，任务没有完成：请升级到最新版本后点“重新运行”；已完成且可验证的部分保留";
  // 模型本身用不了（V55 真实回归：上游对标准档型号一律回 400，律师只看到“任务没有完成”）——重新运行多半还是这样，说清换哪条路
  if (MODEL_UNUSABLE_RE.test(code ?? "")) return "AI 服务没有接受这次请求，多半是所选模型暂时用不了，任务没有完成：请换一个模型重新发起；没有别的模型可选时请联系律所管理员或中软客服。已完成且可验证的部分保留";
  // 限流（第 29 批 429 演练）：服务是通的，只是请求太多——说“繁忙”，不说“连不上”
  if (/\b429\b|rate.?limit|queue_timeout|排队超时/i.test(err)) return `${AI_BUSY}；已完成且可验证的部分保留，可以过几分钟点“重新运行”`;
  if (/通道不可达|不可达|ECONNREFUSED|ECONNRESET|ETIMEDOUT|\b50[234]\b|provider/i.test(err)) return `${AI_UNREACHABLE}；已完成且可验证的部分保留，可以稍后点“重新运行”`;
  // AI 服务账户欠费或额度用完（V16 第 41 批真实走查：全量回归发起后上游返回“403 预扣费额度失败, 用户剩余额度: ¥0.95…, 需要预扣费额度: ¥1.38…（request id: …）”，
  // 这句话原样显示给了律师）：不是律师能处理的事，说清是谁的事、怎么办；金额与请求编号不显示（留在任务事件与诊断信息里）
  // 本产品自己的月度额度提示（“本所本月 AI 额度已用完……”）已经是律师话，照原样走下面的分支
  if (!/本所/.test(err) && /额度不足|预扣费|余额不足|insufficient[_ ]?(?:quota|balance|credit)|quota[_ ]?exceeded|billing|欠费/i.test(err)) {
    return "AI 服务账户的余额或额度不足，任务没有完成：这要由律所管理员或 Kimi Work 客服处理（充值或调整额度），不是你这边的问题；已完成且可验证的部分保留，处理好后点“重新运行”即可，不会重复计用量";
  }
  // 宿主给出的是一句中文说明（不含英文报错、状态码）时照写；其余不把原文给律师（原文在诊断信息里）
  const plain = err.replace(/\s*\[kwl:[a-z0-9_]{1,60}\]/g, "").trim();
  if (plain && /[\u4e00-\u9fff]/.test(plain) && !/[A-Za-z]{4,}|\b\d{3}\b/.test(plain)) return `任务没有完成：${plain.slice(0, 120)}；可以点“重新运行”`;
  void reason;
  return "任务没有完成；可以点“重新运行”。仍不行请在 设置 → 帮助与诊断 导出诊断信息交给客服";
}

/**
 * 超时给律师看的话（第 29 批上游不回应演练：25 分钟后界面只显示“已超时”，存的原因是“Agent 任务超时（run_deadline_exceeded）”）。
 * 写清超了哪个时限、已完成的部分怎么处理、下一步可以做什么。limitMs 是本次运行实际下发的工作时限（本机配置可调，不写死缺省值）。
 */
export function agentTimeoutText(reason: string | null, o: { limitMs?: number | null; stallMs?: number | null } = {}): string {
  if (reason === "run_deadline_exceeded") {
    const head = o.limitMs ? `任务工作了 ${Math.round(o.limitMs / 60_000)} 分钟（本机设置的工作时限）仍没有完成` : "任务到了本机设置的工作时限仍没有完成";
    return `${head}，已停止；已完成且可验证的部分保留。可以点“接着做”从停下的地方继续；如果这段时间一直提示“AI 服务暂时没有回应”，是 AI 服务暂时不可用，稍后再点`;
  }
  if (reason === "run_stalled") {
    const mins = Math.round((o.stallMs ?? AGENT_STALL_MS) / 60_000);
    return `助手连续 ${mins} 分钟以上没有任何进展（不是在等你确认），判定为卡住，已停止，避免空耗额度；已完成且可验证的部分保留。可以点“接着做”从停下的地方继续；多次出现时多半是 AI 服务暂时不可用，稍后再试`;
  }
  if (reason === "run_wall_deadline_exceeded") return "任务从发起起已超过 8 小时（含等待你确认的时间）仍没有完成，已停止；已完成且可验证的部分保留，可以重新发起";
  return `任务超时没有完成（${reason ?? "原因未知"}）；已完成且可验证的部分保留，可以点“重新运行”`;
}

export function deliveredBeforeDeadline(db: KernelDb, runId: string, primaryOutput: string | null, limitMs: number | null = null, reason: string | null = null): { files: string[]; note: string } | null {
  if (primaryOutput && (WORD_OUTPUT.test(primaryOutput) || SHEET_OUTPUT.test(primaryOutput)) && primaryDeliverableMissing(db, runId, primaryOutput)) return null;
  const rows = db.all<{ filename: string }>(
    `SELECT filename FROM artifact_versions WHERE run_id = ? AND ((${WORD_ARTIFACT_SQL}) OR (${SHEET_ARTIFACT_SQL})) AND ${LIVE_ARTIFACT} ORDER BY created_at`,
    [runId],
  );
  if (rows.length === 0) return null;
  const files = [...new Set(rows.map((r) => r.filename))];
  const why = limitMs && reason !== "run_stalled" ? `在 ${Math.round(limitMs / 60_000)} 分钟工作时限内没有收尾` : "收尾前停了下来";
  return {
    files,
    note: `已交出${files.slice(0, 4).map((f) => `《${f.replace(/\.(docx|xlsx)$/i, "")}》`).join("")}${files.length > 4 ? `等 ${files.length} 份` : ""}，但助手${why}（最终答复、附件或交付前自查可能未完成）：请以交出的文件为准核对；要补的内容可以在本任务里“追问”`,
  };
}

/**
 * 自由描述的任务里助手加载过的方法的主交付物（第 34 批）：按加载顺序，先取第一个主交付物是 Word 文书的方法，没有再取第一个是 Excel 表的；
 * 都没有返回 null（只回答问题、没加载方法的任务不核对）。起诉状任务里助手常先后加载“民事起诉状”“金额测算”——应交的是起诉状。纯查询。
 */
export function loadedPrimaryOutput(db: KernelDb, runId: string, primaryOf: (skill: string) => string | null | undefined): string | null {
  const outs: string[] = [];
  for (const row of db.all<{ payload: string }>(`SELECT payload FROM run_events WHERE run_id = ? AND type = 'agent.skill' ORDER BY seq`, [runId])) {
    let skill: unknown = null;
    try {
      skill = JSON.parse(row.payload)?.skill;
    } catch {}
    const out = typeof skill === "string" ? primaryOf(skill) : null;
    if (out) outs.push(out);
  }
  return outs.find((o) => WORD_OUTPUT.test(o)) ?? outs.find((o) => SHEET_OUTPUT.test(o)) ?? null;
}

/** 算作“交出了 Word 文书”的成果：文书工具、在原件上修订、工作区里的 .docx（最终答复转出的 Word 不算）。 */
const WORD_ARTIFACT_SQL = `kind IN ('agent_report', 'revision_draft', 'revision_clean') OR (kind = 'a1_workspace_file' AND lower(filename) LIKE '%.docx')`;
// 系统按已提交事实生成的《事实时间线》（V14 第 39 批）不算助手交出的表：否则助手没交《案卷总目录》也会被它“顶替”
const SHEET_ARTIFACT_SQL = `(kind = 'agent_table' AND manifest NOT LIKE '%"system_generated":true%') OR (kind = 'a1_workspace_file' AND lower(filename) LIKE '%.xlsx')`;

/** 附件类 Word 的名称（主交付物的配套件）：只交了这些不算交出主文书。 */
const AUX_WORD = /起草说明|待定事项|待确认事项|核对清单|核对表|对照表|修改说明|签署页|访谈提纲|证据目录|材料清单|来源目录|独立复核意见|交付说明/;

/**
 * 方法的主交付物是 Word 文书（前言 outputs 第一项以 .docx 结尾）而本任务一份 Word 文书都没登记时，返回缺失说明；否则 null。
 * 原因按论点提纲状态给出（还在等律师确认 / 没提交），其余情形统一写“只交了表格或说明”。纯查询，重放结果相同。
 */
export function primaryDeliverableMissing(db: KernelDb, runId: string, primaryOutput: string | null): { primary: string; cause: string; note: string } | null {
  // Excel 主交付物（第 31 批）：一张表都没登记时同样不记“完成”
  if (primaryOutput && SHEET_OUTPUT.test(primaryOutput)) {
    const t = db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM artifact_versions WHERE run_id = ? AND (${SHEET_ARTIFACT_SQL}) AND ${LIVE_ARTIFACT}`, [runId])?.n ?? 0;
    if (t > 0) return null;
    const primary = primaryOutput.replace(SHEET_OUTPUT, "");
    return { primary, cause: "no_sheet_output", note: `没有交出《${primary}》：助手只交了文字说明。可以在本任务里“追问”，让助手用表格工具补出` };
  }
  if (!primaryOutput || !WORD_OUTPUT.test(primaryOutput)) return null;
  const words = db.all<{ filename: string }>(`SELECT filename FROM artifact_versions WHERE run_id = ? AND (${WORD_ARTIFACT_SQL}) AND ${LIVE_ARTIFACT}`, [runId]).map((r) => r.filename);
  const primary = primaryOutput.replace(WORD_OUTPUT, "");
  if (words.length > 0) {
    // V16 第 41 批（卡片—方法盘点 3.3）：原先“有任何一份 Word 就算交了主交付物”——合同起草只交《起草说明与待定事项》、
    // 股东会文件只交《签署页》也记“完成”。主交付物本身不是附件类名称时，交出的 Word 全是附件类（说明、清单、对照表、目录、签署页、提纲）的不算
    if (AUX_WORD.test(primary) || words.some((f) => !AUX_WORD.test(f))) return null;
    const got = [...new Set(words)].slice(0, 3).map((f) => `《${f.replace(/\.docx$/i, "")}》`).join("");
    return { primary, cause: "only_attachments", note: `没有交出《${primary}》：助手只交了附件（${got}）。可以在本任务里“追问”，让助手补出文书` };
  }
  const half = unfinishedDraft(db, runId);
  if (half) return { primary, cause: "draft_unfinished", note: `《${primary}》没有写完：只写出了前 ${half.sections.length} 节。可以在本任务里“追问”，让助手接着写完，也可以把已写好的先存成草稿` };
  const state = outlineState(db, runId);
  const cause = state === "pending" ? "outline_pending" : state === "missing" ? "outline_missing" : "no_word_output";
  const why =
    cause === "outline_pending"
      ? "论点与依据还在等你确认，文书工具不出文书"
      : cause === "outline_missing"
        ? "助手没有先把论点与依据交你确认，文书工具不出文书"
        : "助手只交了表格或文字说明";
  return { primary, cause, note: `没有交出《${primary}》：${why}。可以在本任务里“追问”，让助手按确认的内容补出文书` };
}

/** 工作区相对路径 → 成果文件名：目录层级以“-”连接，去掉不可用字符，保留扩展名。 */
export function workspaceArtifactName(path: string): string {
  const flat = path.split("/").filter(Boolean).join("-").replace(/[\\:*?"<>|\u0000-\u001f]/g, "_");
  return flat.length > 120 ? `${flat.slice(0, 80)}…${flat.slice(-39)}` : flat || "工作区文件";
}
/** 停滞判定缺省值（与宿主 DEFAULT_STALL_MS 同值）：不在等律师、引擎与执行域连续 20 分钟没有任何事件即判“卡住”。 */
export const AGENT_STALL_MS = 20 * 60_000;

/**
 * Office 打开产物零外部请求（v9 第 04 篇 §1.2 第 3 条；复核 S5-B04）：登记成果前独立复核——
 * OOXML（Word/Excel/PowerPoint 的 x 系列）仍含打开时会外取的引用即拒绝；无法核验的旧版 Office、RTF、二进制工作簿、ODF、WPS 与 MHT 格式一律拒绝
 * （文书引擎 writeZip 已在写出时去除；这一道防住不经 writeZip 的旁路。产品不写出这些格式）。
 */
export function verifyOfficeArtifact(filename: string, read: () => Buffer): void {
  if (/\.(doc|dot|rtf|xls|xlt|xlsb|ppt|pot|pps|wps|et|dps|odt|ods|odp|mht|mhtml)$/i.test(filename)) {
    throw new DomainError("internal", `成果 ${filename} 是无法核验外取引用的格式：拒绝登记`, 500);
  }
  if (/\.(docx|docm|dotx|dotm|xlsx|xlsm|xltx|xltm|pptx|pptm|potx|ppsx|ppsm)$/i.test(filename)) {
    const found = findExternalRefs(readZipEntries(read()));
    if (found.length > 0) throw new DomainError("internal", `成果 ${filename} 仍含打开时会外取的引用（${[...new Set(found.map((f) => f.kind))].join("、")}）：拒绝登记`, 500);
  }
}
