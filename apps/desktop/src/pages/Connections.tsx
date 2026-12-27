/**
 * 设置（UIUX 增量评审 ST-1～ST-5、§3.5；v9 第 03 篇 §4.1、§8.5；第 02 篇 §12；第 04 篇 §5.1；V16 IA-1 重排）。
 * V56：目录、分组、页名见 lib/settings-nav.ts（侧栏在设置里换成它）；下面是各批的由来。
 * 律师版五页：通用（字号、外观、通知、示例事项、版本）/ 文书与写作（文书版式、写作偏好、本所范本入口）/
 * 账号与团队（本所、账号与电脑、团队共享、离所相关；第 44 批起账号为自有邮箱账号）/ 备份与安全（恢复包、自动备份、遇到问题、电脑环境）/
 * 数据去向（三栏 + 现场生成的示例请求，可打印给客户；页底“这台电脑能用的资料”，原“资料来源”页并入）。
 * 管理员另有“管理”：成员、律所策略、中软侧操作记录、技术支持（诊断、加密保存的局限、技术版数据去向）、替换准确度测试。
 * 第 68 批：团队用量与上限（本所额度、按成员、律所上限、个人额度）只在云端控制台管理，客户端“管理”不再有“用量与上限”。
 * 旧地址（#/connections/device、/sources、/data、/policy）由 App.tsx 的 settingsTabOf 落到新分区。
 * “管理”是否显示只是界面安排，授权一律由内核按角色逐个方法核验。
 * 第 72 批（V46，D-305 第 5 条，A3 D1）：按工作空间类型显示功能（useWorkspace：内核状态 workspace_kind，替换原来的 inFirm / isAdmin 推断）——
 * 个人空间没有“团队”“管理”，设置 · 账号里有“升级为团队”“加入团队”，技术支持收进“备份与安全”页底；团队空间多一个“团队”页签
 * （所有成员：团队名称、我的角色、名额与用量、团队共享、离所交接、退出团队；管理员另有成员、邀请、电脑待确认、新电脑策略），
 * “管理”只留团队策略、操作记录、技术支持、代号准确度（管理员与合伙人）。
 */
import { hostPlatform } from "../lib/platform.ts";
import { useEffect, useState, type ReactNode } from "react";
import "../styles-dataflow.css";
import "../styles-settings.css";
import { notifyDataChanged } from "../lib/events.ts";
import { api, type Capabilities, type ControlPlaneStatus } from "../api.ts";
import { nav, OPEN_GUIDE, type SettingsTab } from "../App.tsx";
import { SETTINGS_ENTRIES, settingsGroups } from "../lib/settings-nav.ts";
import { displayVersion, fmtDate, fmtTime, groupDigits } from "../lib/labels.ts";
import { deviceSafetyTile } from "../lib/device-status.ts";
import { applyUiTheme, applyUiZoom, readUiTheme, readUiZoom, UI_THEME_OPTIONS, UI_ZOOM_OPTIONS } from "../lib/ui-prefs.ts";
import { RecallEvalPanel } from "./RecallEval.tsx";
import { CpAuditPanel } from "./FirmUsage.tsx";
import { PersonalUsage } from "./PersonalUsage.tsx";
import { AccountSection } from "../components/AccountPanel.tsx";
import { SupportUpload } from "../components/SupportUpload.tsx";
import { DiagPackages } from "../components/DiagPackages.tsx";
import { TeamShare } from "../components/TeamShare.tsx";
import { SHARE_RELAY_CHANGED, ShareRelayExpiring, ShareRelayRow } from "../components/ShareRelayRow.tsx";
import { MembersAdmin } from "../components/MembersAdmin.tsx";
import { EscrowPanel } from "../components/EscrowPanel.tsx";
import { GovernancePanel } from "../components/GovernancePanel.tsx";
import { MemberDevicePolicy, TeamAdmin } from "../components/TeamAdmin.tsx";
import { LeaveTeam, TeamHeader, WorkspaceSection } from "../components/TeamSpace.tsx";
import { useWorkspace, type WorkspaceState } from "../components/WorkspaceSwitch.tsx";
import { shareIssuerNote } from "../lib/workspace.ts";
import { BackupTrack } from "../components/RecoveryBackup.tsx";
import { Offboarding } from "../components/Offboarding.tsx";
import { DepartedMembers } from "../components/DepartedMembers.tsx";
import { DocStyle } from "../components/DocStyle.tsx";
import { WritingPrefs } from "../components/WritingPrefs.tsx";
import { ArchiveSetting } from "../components/ArchiveCopy.tsx";
import { DictationSetting } from "../components/Dictate.tsx";
import { SettingRow } from "../components/SettingRow.tsx";
import { FirmRootBanner, FirmRootRow } from "../components/FirmRootBackup.tsx";
import { ConnectionCheck } from "../components/ConnectionCheck.tsx";
import { ProDatabases, type PlatformDbState } from "../components/ProDatabases.tsx";
import { PolicyTab, envLines } from "./SettingsPolicy.tsx";
import { DiagnosticsTab, DiagExportRow, UnsureSends } from "./SettingsDiagnostics.tsx";
import { VisibilityTab, AuthorizationSettings, SourcesTab } from "./SettingsVisibility.tsx";

export function ConnectionsPage({ tab }: { tab: SettingsTab }) {
  const [status, setStatus] = useState<any>(null);
  const [caps, setCaps] = useState<Capabilities | null>(null);
  const [lawdb, setLawdb] = useState<any>(null);
  const [im, setIm] = useState<any[]>([]);
  const [devices, setDevices] = useState<any[]>([]);
  const [mySafety, setMySafety] = useState<string | null>(null);
  const [recovery, setRecovery] = useState<any>(null);
  const [unresolved, setUnresolved] = useState<any[]>([]);
  const [err, setErr] = useState("");
  const [platformDbs, setPlatformDbs] = useState<PlatformDbState>({ state: "loading" });
  const load = () => {
    api
      .quotaStatus()
      .then((q) => setPlatformDbs(q.mode === "control_plane" ? { state: "ready", sources: q.research?.sources ?? [] } : { state: "local" }))
      .catch(() => setPlatformDbs({ state: "unreachable" }));
    api.kernelStatus().then(setStatus).catch((e) => setErr(e.message));
    api.capabilities().then(setCaps).catch(() => setCaps(null));
    api.lawdbStatus().then(setLawdb).catch((e) => setLawdb({ error: e.message }));
    api.imList().then((r) => setIm(r.bindings ?? [])).catch(() => setIm([]));
    api
      .devices()
      .then((r) => {
        setDevices(r.devices);
        setMySafety(r.my_safety_code ?? null);
      })
      .catch(() => {});
    api.recoveryStatus().then(setRecovery).catch(() => {});
    api.egressUnresolved().then((r) => setUnresolved(r.records)).catch(() => {});
  };
  useEffect(load, []);
  const gate = status?.egress_gate ?? null;
  // 第 72 批（A3 D1）：按工作空间类型与角色显示，不再按证书角色推断（个人账号的证书角色也是管理员）
  const ws = useWorkspace();
  const f = ws.features;
  const isAdmin = f.adminTab;
  const entry = settingsGroups(f).flatMap((g) => g.items).find((i) => i.key === tab) ?? SETTINGS_ENTRIES.find((i) => i.key === tab)!;
  // V56：目录在侧栏（原厂设置窗口同款的左侧分组目录），这里只剩这一页自己的内容
  return (
    <main className="main">
      <div className={`main-wide set-page set-${tab}`}>
        <header className="set-head">
          <h1 className="page-title h-page">{entry.label}</h1>
          {entry.about && <p className="set-about">{entry.about}</p>}
        </header>
        {err && <div className="banner banner-red">{err}</div>}
        {tab === "general" && <GeneralTab version={displayVersion(status?.app_version, status?.version)} />}
        {tab === "writing" && <WritingTab />}
        {tab === "account" && <AccountTab ws={ws} />}
        {tab === "team" &&
          (!ws.ready ? null : f.teamTab ? (
            <TeamTab ws={ws} mySafety={mySafety} />
          ) : (
            <p className="muted">“团队”只在团队空间里有。个人工作室可以在“设置 · 账号”里升级为团队，或用邀请码加入团队。</p>
          ))}
        {/* 套餐与用量（第 66 批 V40 P0-5；第 68 批）：只给当前登录者本人的用量；团队用量与上限在云端控制台，管理员在页底看到一句提示 */}
        {tab === "usage" && <PersonalUsage admin={isAdmin} />}
        {/* 第 78 批（D-378）：专业数据库——本所订阅（北大法宝、威科先行）由律师本人授权连接；平台数据库（天眼查、华宇元典）看开通情况 */}
        {tab === "databases" && (
          <>
            {/* 这里只管连接和授权（V57 界面评审 47）：查资料在侧栏“数据库” */}
            <ProDatabases platform={platformDbs} />
            <SourcesTab gate={gate} lawdb={lawdb} im={im} onLawdbChanged={() => api.lawdbStatus().then(setLawdb).catch(() => {})} />
          </>
        )}
        {tab === "authorization" && <AuthorizationSettings />}
        {tab === "backup" && <BackupTab caps={caps} gate={gate} />}
        {tab === "support" && (
          <SupportTab gate={gate} support={f.supportInBackup || isAdmin ? <DiagnosticsTab caps={caps} gate={gate} devices={devices} im={im} recovery={recovery} /> : null} sends={<UnsureSends records={unresolved} onDone={() => { load(); notifyDataChanged(); }} />} />
        )}
        {tab === "visibility" && <VisibilityTab gate={gate} im={im} recovery={recovery} firm={status?.firm_name ?? null} syncOn={!!status?.sync_configured} />}
        {tab === "admin" &&
          (!ws.ready ? null : isAdmin ? (
            <AdminTab legacyMembers={ws.kind === null} withPolicy={!f.teamTab} />
          ) : (
            <div className="banner banner-gray">{ws.kind === "personal" ? "个人工作室没有“管理”：技术支持在“设置 · 帮助与诊断”。" : "“管理”只对团队管理员与合伙人开放。"}</div>
          ))}
      </div>
    </main>
  );
}

/**
 * 示例事项（余项续复核 RC-B-13）：诉讼示例上线前已经放过非诉示例的电脑，在这里补放一次诉讼示例；放过（含已移除）就不再显示。
 * 2026-11：正式产品不放演示数据——内核没开演示开关（available === false）时整行不显示。
 */
function SampleRow() {
  const [offer, setOffer] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  useEffect(() => {
    api
      .sampleStatus()
      .then((st) => setOffer(st.available !== false && !st.litigation_offered && (st.installed || st.removed)))
      .catch(() => setOffer(false));
  }, []);
  if (!offer && !msg) return null;
  return (
    <SettingRow label="示例事项" hint={msg || "放入一件虚构的诉讼示例（买卖合同纠纷），可以试“整理案卷”等技能。"}>
      {offer && (
        <div>
          <button
            className="btn-ghost btn-sm"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              void api
                .installSample("litigation")
                .then((r) => {
                  setOffer(false);
                  setMsg(r.installed ? "已放入诉讼示例，可以在“事项”里找到它。" : "这台电脑已经放过诉讼示例。");
                  if (r.installed) notifyDataChanged();
                })
                .catch((e) => setMsg((e as Error).message))
                .finally(() => setBusy(false));
            }}
          >
            放入诉讼示例
          </button>
        </div>
      )}
    </SettingRow>
  );
}

/** 第 74 批 FX9（M6）：“同事交给你复核、退回你提交的成果时通知我”开关（内核 notify_prefs，只在本机；缺省开）。 */
function ReviewNoticeSwitch() {
  const [on, setOn] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  useEffect(() => {
    api
      .notifyPrefs()
      .then((r) => setOn(r.review))
      .catch(() => setOn(null));
  }, []);
  if (on === null) return null;
  const flip = async () => {
    setBusy(true);
    setErr("");
    try {
      setOn((await api.setNotifyPrefs({ review: !on })).review);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <SettingRow side label="同事送我签发、退回我提交的成果时通知我" hint={err ? <span className="activate-error">{err}</span> : "只写“有成果等你签发”“有成果被退回”，不写同事姓名、事项名称和内容。"}>
      <button role="switch" aria-checked={on} aria-label="同事送你签发、退回你提交的成果时通知我" className="switch" disabled={busy} onClick={() => void flip()} />
    </SettingRow>
  );
}

function GeneralTab({ version }: { version: string }) {
  const [zoom, setZoom] = useState(readUiZoom());
  const [theme, setTheme] = useState(readUiTheme());
  return (
    <div className="device">
      <h2 className="set-h">显示</h2>
      <div className="panel">
        <SettingRow side label="字号">
          {/* 第 26 批（评审 U2 §1.4）：与文书版式同一种分段控件 */}
          <div className="seg seg-lg" role="radiogroup" aria-label="字号">
            {UI_ZOOM_OPTIONS.map((o) => (
              <button
                key={o.value}
                role="radio"
                aria-checked={zoom === o.value}
                className={`seg-btn${zoom === o.value ? " on" : ""}`}
                onClick={() => {
                  applyUiZoom(o.value, true);
                  setZoom(o.value);
                }}
              >
                {o.label}
              </button>
            ))}
          </div>
        </SettingRow>
        <SettingRow side label="外观" hint="深色模式下，文书预览仍是白纸，便于对照打印稿。">
          <div className="seg seg-lg" role="radiogroup" aria-label="外观">
            {UI_THEME_OPTIONS.map((o) => (
              <button
                key={o.value}
                role="radio"
                aria-checked={theme === o.value}
                className={`seg-btn${theme === o.value ? " on" : ""}`}
                onClick={() => {
                  applyUiTheme(o.value, true);
                  setTheme(o.value);
                }}
              >
                {o.value === "system" ? `${o.label}（现在是${document.documentElement.dataset.theme === "dark" ? "深色" : "浅色"}）` : o.label}
              </button>
            ))}
          </div>
        </SettingRow>
      </div>
      <h2 className="set-h">通知与输入</h2>
      <div className="panel">
        {/* 任务等你确认的系统通知总是开着；关掉全部要到系统里关 */}
        <SettingRow side label="任务等你确认时通知我" hint={hostPlatform() === "win32" ? "通知里不写事项内容。要全部关掉，到 Windows“设置 → 系统 → 通知”里关闭 Kimi Work。" : hostPlatform() === "darwin" ? "通知里不写事项内容。要全部关掉，到“系统设置 → 通知”里关闭 Kimi Work。" : "通知里不写事项内容。要全部关掉，到系统的通知设置里关闭 Kimi Work。"}>
          <span className="muted">已开启</span>
        </SettingRow>
        {/* 第 74 批 FX9（M6）：同事交给你复核、退回你提交的成果时的系统通知（可关） */}
        <ReviewNoticeSwitch />
        {/* V55 恢复第 9 项：系统听写，缺省不出现 */}
        <DictationSetting />
      </div>
      <h2 className="set-h">关于</h2>
      <div className="panel">
        {/* 首次上手指南（2026-11）：五步认识事项、发起任务、复核成果、期限与问答 */}
        <SettingRow side label="上手指南" hint="用一分钟认识事项、发起任务、核对成果和期限提醒。">
          <button className="btn-ghost btn-sm" onClick={() => window.dispatchEvent(new Event(OPEN_GUIDE))}>
            再看一遍
          </button>
        </SettingRow>
        <SampleRow />
        <SettingRow side label="版本"><span className="muted">{version}</span></SettingRow>
      </div>
    </div>
  );
}

/** 文书与写作（V16 IA-1）：下载的文书怎么排版、AI 起草时按什么习惯写；本所范本在“方法与模板”里放。 */
function WritingTab() {
  return (
    <div className="device">
      <div className="panel">
        <DocStyle />
        <WritingPrefs />
        <ArchiveSetting />
        <SettingRow label="本所范本" hint="本所常用的合同范本，审合同时每条意见旁会列出范本的写法。">
          <button className="btn-ghost btn-sm" onClick={() => nav("/methods")}>
            去“技能”管理范本 →
          </button>
        </SettingRow>
      </div>
    </div>
  );
}

/**
 * 账号（V16 IA-1、IA-8；第 72 批起团队的事移到“团队”页签）：工作空间（升级为团队、加入团队）、账号与电脑（用量在“套餐与用量”）。
 * “使用许可”正常时不显示，到期或尚未取得时才出一行；本机核对码收进底部“更多”。
 */
function AccountTab({ ws }: { ws: WorkspaceState }) {
  const [cp, setCp] = useState<ControlPlaneStatus | null>(null);
  const [firm, setFirm] = useState<any | null>(null);
  useEffect(() => {
    api.kernelStatus().then((st: any) => setFirm(st?.activation ?? null)).catch(() => setFirm(null));
    api
      .controlPlaneStatus()
      .then(setCp)
      .catch(() => setCp(null));
  }, []);
  const licenseProblem = cp && cp.mode === "control_plane" && (cp.exit_mode || cp.license?.state !== "valid" || cp.policy?.source !== "control_plane");
  // 第 72 批：云端支持工作空间时“所属”由上面的“工作空间”一节说清（本所识别码移到“团队”页签）；旧云端照旧显示
  const legacyFirm = !ws.list?.supported && firm;
  return (
    <div className="device">
      <WorkspaceSection ws={ws} />
      {(firm || cp?.mode === "control_plane") && (
      <section className="panel device-section" aria-labelledby="sec-team">
        <h2 className="section-h h-section" id="sec-team">账号</h2>
        {legacyFirm && (
          <SettingRow label="所属">
            {/* 第 55 批：名称与姓名放进同一个 span——右栏是纵向排列，原来“ · 姓名”这段文字单独落成一行，开头是一个孤零零的“·” */}
            <span>
              <b>{firm.firm?.name}</b>
              {firm.member?.name ? ` · ${firm.member.name}` : ""}
            </span>
            {ws.kind !== "personal" && (
              <details className="quiet-details">
                {/* 第 26 批（评审 U2-06）：“核对码”原来指三样东西——本所的这串改叫“本所识别码” */}
                <summary>团队识别码（入组时核对团队用）</summary>
                <span className="mono">{firm.firm_check_code}</span>：与管理员“设置 → 团队”页里的数字一致，说明你加入的是这个团队。
              </details>
            )}
          </SettingRow>
        )}
        {licenseProblem && (
          <SettingRow label="使用许可">
            {cp!.exit_mode ? (
              <span className="pill pill-red">{cp!.exit_mode.message}</span>
            ) : (
              <>
                {cp!.license?.state === "valid" ? `有效${cp!.license.expires_at ? `，至 ${fmtDate(cp!.license.expires_at)}` : ""}` : cp!.license?.state === "expired" ? "已到期" : "尚未取得"}
                {cp!.policy?.source === "control_plane" ? "" : <div className="muted">还没有取得本所规则，暂按最严的设置运行。</div>}
              </>
            )}
          </SettingRow>
        )}
        {cp && cp.mode === "control_plane" && <AccountSection firm={firm?.firm?.name ?? null} />}
      </section>
      )}
      {cp && cp.mode !== "control_plane" && (
        <section className="panel device-section" aria-label={firm ? "登录" : "账号"}>
          <p className="muted">这个工作区没有连接中软账号：事项、材料和设置都只在这台电脑上，没有要登录或退出的账号。</p>
        </section>
      )}
    </div>
  );
}

/**
 * 团队（第 72 批，D-305 第 5 条）：只在团队空间显示。页首（团队名称、我的角色、名额与用量、本所识别码）→ 成员与邀请（管理员可改、合伙人只读）→
 * 协作与离开（团队共享、离所同事、离所交接、退出团队、本机核对码）。单机使用（个人空间、开发形态）时整页不出现（第 26 批 U2-08 的意图不变）。
 */
function TeamTab({ ws, mySafety }: { ws: WorkspaceState; mySafety: string | null }) {
  const [firm, setFirm] = useState<any | null>(null);
  useEffect(() => {
    api.kernelStatus().then((st: any) => setFirm(st?.activation ?? null)).catch(() => setFirm(null));
  }, []);
  const f = ws.features;
  const note = shareIssuerNote(ws.issuer, ws.kind, f.teamAdmin);
  // 第 73 批（D-309）：开通 / 续期同事之间同步后，下面的“生效策略 / 待确认的规则草稿”重读
  const [policyKey, setPolicyKey] = useState(0);
  useEffect(() => {
    const on = () => setPolicyKey((k) => k + 1);
    window.addEventListener(SHARE_RELAY_CHANGED, on);
    return () => window.removeEventListener(SHARE_RELAY_CHANGED, on);
  }, []);
  return (
    <div className="device team-page">
      {/* 第 73 批：同事之间同步 7 天内到期时管理员页顶一行提醒（续期在下面“团队策略”首行） */}
      {f.adminTab && <ShareRelayExpiring />}
      {/* 第 74 批 FX9（M2，设计评分第二轮）：持有律所根、还没备份——页顶置顶条（下面“团队策略”里另有常显的一行） */}
      <FirmRootBanner />
      <TeamHeader ws={ws}>
        {firm?.firm_check_code && (
          <details className="quiet-details team-check">
            {/* 设计评分第四轮：与页底“本机识别码”只差一字——改叫“团队识别码”并写明用途 */}
            <summary>团队识别码（入组时核对团队用）</summary>
            <span className="mono">{firm.firm_check_code}</span>：同事加入后，他的这一页应显示同一串数字，说明加入的是同一个团队。
          </details>
        )}
      </TeamHeader>
      {f.teamRead && <TeamAdmin canEdit={f.teamAdmin} myAid={ws.list?.current?.aid ?? null} />}
      {/* 第 72 批评分 C10 第 3 条：团队策略（成员新电脑、本所规则）并进“团队”，管理员要改的都从这一个页签进 */}
      {f.adminTab && (
        <section className="team-policy-sec" aria-labelledby="sec-policy">
          <h2 className="h-section team-sec-title" id="sec-policy">团队策略</h2>
          <div className="panel device-section">
            {/* 第 73 批（D-309）：首行“同事之间同步”——未开通 / 已开通至某日 / 需中软开通；管理员两步开通，到期前 7 天续期 */}
            <ShareRelayRow />
            {f.teamAdmin && (
              <SettingRow label="成员新电脑">
                <MemberDevicePolicy />
              </SettingRow>
            )}
            {/* 第 74 批 FX9（M2）：持有律所根的电脑上常显“律所根未备份 / 已于 x 备份” */}
            <FirmRootRow />
          </div>
          <PolicyTab key={policyKey} relayRowAbove />
        </section>
      )}
      {/* V55：恢复份额（G0⑤）与本所治理（G0⑦、G1a）——所内每个人都看得到，能做什么按角色；普通律师那里收成一行（V56） */}
      {f.adminTab && <EscrowPanel admin />}
      <GovernancePanel canExport={f.teamRead} brief={!f.adminTab} />
      <section className="panel device-section" aria-labelledby="sec-share">
        <h2 className="section-h h-section" id="sec-share">协作与离开</h2>
        <TeamShare admin={f.teamRead} note={note} canEnable={f.teamAdmin} relayRowAbove={f.adminTab} />
        <DepartedMembers />
        <Offboarding />
        <LeaveTeam ws={ws} />
        <details className="quiet-details account-more">
          {/* 第 72 批（复测 N7）：这是这台电脑密钥的识别码（同事核对公钥变更时用），与申请接收团队共享事项时读的 12 位入组核对码无关——改名“本机识别码”，避免念错 */}
          <summary>更多：本机识别码（管理员来电核对这台电脑时用）</summary>
          <div>这台电脑重装或重新登记后，管理员会请你在电话里读这串数字。申请接收团队共享事项时要读的是上面的 12 位入组核对码，不是这一串。</div>
          <SafetyCode code={mySafety} />
          <div className="muted">请在电话里或当面逐组读给对方；对方屏幕上的一致才确认。不要截图转发。</div>
        </details>
      </section>
    </div>
  );
}

/**
 * 备份与安全（V16 IA-1；原“本机与安全”）：先给两句结论（案卷安全、备份），再是“备份与恢复 / 遇到问题”两块；
 * 只给 IT 看的内容（电脑环境自检、诊断包里有什么）一律折叠。律师层不出现研发用语。
 */
function BackupTab({ caps, gate }: { caps: Capabilities | null; gate: any }) {
  const [env, setEnv] = useState<Record<string, any> | null>(null);
  const [cp, setCp] = useState<ControlPlaneStatus | null>(null);
  useEffect(() => {
    api.envProbe().then(setEnv).catch(() => setEnv(null));
    api.controlPlaneStatus().then(setCp).catch(() => setCp(null));
  }, []);
  const domainOk = !!caps && !/不可用|未启用|失败/.test(String(caps.execution_domain.status ?? ""));
  const envWarn = env && env.platform === "win32" ? envLines(env).filter((l) => l.warn).length : 0;
  const safe = deviceSafetyTile(domainOk, !!gate, { envWarn, exitMessage: cp?.exit_mode?.message ?? null });
  return (
    <div className="bk-page">
      {/* 第 56 批：页首一条状态（结论 + 后果 | 唯一的下一步）+ 一行案卷保护说明 + 纵向三步；原来两张状态卡与三张步骤卡重复 */}
      <BackupTrack safe={safe} />

    </div>
  );
}

/** 帮助与诊断（V56 从“备份与安全”页底独立出来）：检测连接、导出诊断信息、电脑环境、技术信息。 */
function SupportTab({ gate, support, sends }: { gate: any; support: ReactNode; sends: ReactNode }) {
  const [envMsg, setEnvMsg] = useState("");
  const [env, setEnv] = useState<Record<string, any> | null>(null);
  useEffect(() => {
    api.envProbe().then(setEnv).catch(() => setEnv(null));
  }, []);
  const envWarn = env && env.platform === "win32" ? envLines(env).filter((l) => l.warn).length : 0;
  return (
    <div className="bk-page">
      {sends}
      <section className="help-sec" aria-label="帮助与诊断">
        {/* 检测连接（IP 部署第 50 批）：逐项连一次云端服务，分清加密核对没通过与断网；文字由内核给出 */}
        <ConnectionCheck />
        {/* 脱敏诊断包（v9.2 §3.6）：律师主动导出交给支持团队；内容白名单 + 导出前自证 + 设备签名 */}
        <DiagExportRow>
          <SupportUpload allowed={gate ? !!gate.support_upload_allowed : null} configured={gate ? !!gate.support_configured : null} />
        </DiagExportRow>
        <DiagPackages />
        {/* Windows 环境自检（v9.2 §3.7；Y5 P1-6）：只提示会让“本机加密保存”打折扣的系统设置，读不到的写“未知”；给 IT 看，默认折叠 */}
        {env && env.platform === "win32" && (
          // 不自动展开（第 26 批，评审 U2-11）：律师只需知道要不要找 IT；明细给 IT，可一键复制
          <details className="quiet-details help-env">
            <summary>
              电脑环境（给 IT 看）{envWarn > 0 ? <span className="pill pill-orange">{envWarn} 项需要 IT 处理</span> : null}
              {env.checked_at ? <span className="muted"> · 最近检查 {fmtTime(env.checked_at)}</span> : null}
            </summary>
            <ul className="plain-list">
              {envLines(env).map((l) => (
                <li key={l.k} className={l.warn ? "env-warn" : undefined}>
                  {l.k}：{l.v}
                </li>
              ))}
            </ul>
            <div className="banner-actions">
              <button
                className="btn-ghost btn-sm"
                onClick={() => {
                  const text = [`Kimi Work 法律版 电脑环境检查${env.checked_at ? `（${fmtTime(env.checked_at)}）` : ""}`, ...envLines(env).map((l) => `${l.warn ? "【需处理】" : ""}${l.k}：${l.v}`)].join("\n");
                  void navigator.clipboard?.writeText(text).then(() => setEnvMsg("已复制，可以直接发给所内 IT。"), () => setEnvMsg("复制没有成功，请截图这一段发给 IT。"));
                }}
              >
                复制给 IT 的说明
              </button>
              <button className="btn-ghost btn-sm" onClick={() => void api.envProbe(true).then(setEnv).catch(() => {})}>
                重新检查
              </button>
            </div>
            {envMsg && <div className="muted">{envMsg}</div>}
          </details>
        )}
        {/* 运行状态与诊断：个人空间本人、团队空间的管理员与合伙人可见 */}
        {support && (
          <details className="quiet-details help-support">
            <summary>更多技术信息（运行状态、版本信息，给 IT 与客服看）</summary>
            {support}
          </details>
        )}
      </section>
    </div>
  );
}

/**
 * 本机核对码（第 26 批，评审 U2-07）：34 位按 4 位一组、分两行显示，每组下面标组序号，电话里读到第几组不会串行；
 * 长度按 10-23 拍板不变，只改呈现。不给“复制”——核对要读出来。
 */
function SafetyCode({ code }: { code: string | null }) {
  if (!code) return <b className="mono safety-code">—</b>;
  const groups = groupDigits(code).split(" ");
  return (
    <div className="safety-groups" role="group" aria-label="本机识别码">
      {groups.map((g, i) => (
        <span key={i} className="safety-group">
          <b className="mono">{g}</b>
          <small>{i + 1}</small>
        </span>
      ))}
    </div>
  );
}

/** 本机与安全顶部的三块结论（v9.4）。tone：ok 绿 / warn 橙 / info 灰。 */
function StatusTile({ tone, title, line, action }: { tone: "ok" | "warn" | "info"; title: string; line: string; action?: { label: string; href: string } }) {
  return (
    <div className={`status-tile status-tile-${tone}`} role="listitem">
      <div className="status-tile-title">
        <span className="status-tile-dot" aria-hidden="true">{tone === "ok" ? "✓" : tone === "warn" ? "!" : "·"}</span>
        {title}
      </div>
      <div className="status-tile-line">{line}</div>
      {action && (
        <button className="btn-link" onClick={() => document.getElementById(action.href)?.scrollIntoView({ behavior: "smooth", block: "start" })}>
          {action.label} →
        </button>
      )}
    </div>
  );
}

/** 管理（ST-1、ST-4）：成员、律所策略、中软侧操作记录、诊断（工程细节）、召回评测（律所内）。 */
function AdminTab({ legacyMembers = false, withPolicy = true }: { legacyMembers?: boolean; withPolicy?: boolean }) {
  // 第 72 批：“成员”与团队策略在团队空间归“团队”页；取不到工作空间类型（开发形态、没有账号）时这里保留原来的成员页与策略页。
  // V56：技术支持归“帮助与诊断”，这里只剩操作记录与化名效果检测
  const [sub, setSub] = useState<"members" | "policy" | "cp_audit" | "recall">(legacyMembers ? "members" : withPolicy ? "policy" : "cp_audit");
  return (
    <div>
      <div className="tabs" role="tablist" aria-label="管理">
        {(
          [
            ...(legacyMembers ? ([["members", "成员"]] as const) : []),
            ...(withPolicy ? ([["policy", "团队策略"]] as const) : []),
            ["cp_audit", "操作记录"],
            // 第 72 批评分 C10 第 4 条：“代号准确度”是内部说法——测的是姓名、机构等能不能都被换成化名
            ["recall", "化名效果检测"],
          ] as const
        ).map(([k, label]) => (
          <button key={k} role="tab" aria-selected={sub === k} className={`tab${sub === k ? " active" : ""}`} onClick={() => setSub(k)}>
            {label}
          </button>
        ))}
      </div>
      {sub === "members" && <MembersAdmin />}
      {sub === "policy" && <PolicyTab />}
      {sub === "cp_audit" && <CpAuditPanel />}
      {sub === "recall" && <RecallEvalPanel />}
    </div>
  );
}

