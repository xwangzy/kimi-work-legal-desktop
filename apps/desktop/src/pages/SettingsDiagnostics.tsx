/** 设置 · 帮助：诊断与技术支持要看的明细（V56 从 Connections.tsx 拆出）。 */
import { type ReactNode, useState, useEffect } from "react";
import { improveApi } from "../api-improve.ts";
import { api, type Capabilities, type ConnectionDiagnosis, updates } from "../api.ts";
import { BusyLabel, KimiPulse } from "../components/Loading.tsx";
import { displayVersion, fmtTime } from "../lib/labels.ts";
import { supportChecks, supportSummary } from "../lib/support-status.ts";
import { ConnectionResult } from "../components/ConnectionCheck.tsx";
import { connectionReport } from "../lib/connection-check.ts";
import { SupportUpload } from "../components/SupportUpload.tsx";

/**
 * 导出诊断信息（一行：说明 + 右侧按钮；点了先就地确认）。备份与安全、技术支持两处共用。
 * 诊断包内容白名单 + 导出前自证 + 设备签名（v9.2 §3.6）；不含任何事项名称、当事人、材料和成果。
 */
export function DiagExportRow({ children, detail = false }: { children?: ReactNode; detail?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [diag, setDiag] = useState<{ open: boolean; msg: string }>({ open: false, msg: "" });
  const doExport = async () => {
    setBusy(true);
    try {
      const r = await api.exportDiagnostics();
      if (!r) {
        setDiag({ open: false, msg: "" });
        return;
      }
      setDiag({ open: false, msg: `已保存 ${r.filename}（${Math.ceil(r.bytes / 1024)} KB）。请按所内要求发给 IT 或客服。` });
    } catch (e) {
      setDiag({ open: false, msg: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="help-row">
      <div className="help-row-main">
        <div className="help-row-text">
          <div className="help-row-title">导出诊断信息</div>
          <p className="help-row-desc">
            {detail
              ? "包含软件版本、电脑环境、最近的出错记录（只有代码、时间与次数）；"
              : "交给所内 IT 或客服排查问题；"}
            <b>不含任何事项名称、当事人、材料和成果。</b>
            {detail ? "导出前会自动检查，发现当事人信息就不导出。" : ""}
          </p>
        </div>
        <div className="help-row-actions">
          {!diag.open ? (
            <button className="btn-ghost btn-sm" onClick={() => setDiag({ open: true, msg: "" })}>
              导出诊断信息
            </button>
          ) : (
            <>
              <button className="btn-ghost btn-sm" onClick={() => setDiag({ open: false, msg: "" })}>
                取消
              </button>
              <button className="btn-primary btn-sm" disabled={busy} aria-busy={busy} onClick={() => void doExport()}>
                <BusyLabel busy={busy} busyText="正在导出…">确认导出</BusyLabel>
              </button>
            </>
          )}
        </div>
      </div>
      {diag.msg && <div className="help-row-msg">{diag.msg}</div>}
      {!detail && (
        <details className="quiet-details">
          <summary>诊断信息里有什么</summary>
          软件版本、电脑环境和最近的出错记录（只有代码、时间与次数）。导出前会自动检查，发现当事人信息就不导出。
        </details>
      )}
      {children}
    </div>
  );
}

const SENT: readonly (readonly ["confirmed_sent" | "not_sent" | "unknown", string])[] = [["confirmed_sent", "已发出"], ["not_sent", "没发出"], ["unknown", "说不准"]];
/**
 * 没能确认有没有发出的内容：谁的事项谁核对，放在“帮助与诊断”最上面，首页与左下角的提醒都到这里（V57 界面评审第二轮第 11 条：
 * 原来压在“更多技术信息（给 IT 与客服看）”里，提醒却指到备份页）。
 */
export function UnsureSends({ records, onDone }: { records: any[]; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const open = records.filter((r) => r.reconcile !== "done");
  if (open.length === 0) return null;
  return (
    <section className="help-sec" aria-labelledby="sec-sends">
      <h2 className="help-sec-h" id="sec-sends">有 {open.length} 条发送不确定有没有发出</h2>
      <p className="muted">发到一半软件中断了。你记得结果就记一下，说不准也可以；只是登记，不会重发，也不改原来的记录。</p>
      <table className="data">
        <thead><tr><th>时间</th><th>事项</th><th>用途</th><th>发给</th><th>发出去了吗</th></tr></thead>
        <tbody>
          {open.map((r) => (
            <tr key={r.record_id}>
              <td>{fmtTime(r.created_at)}</td>
              <td>{r.matter_title ?? "—"}</td>
              <td>{PURPOSE_TEXT[String(r.purpose)] ?? r.purpose}</td>
              <td title={String(r.destination_host ?? "")}>{destinationLabel(String(r.destination_host ?? ""), String(r.purpose ?? ""))}</td>
              <td className="help-acts">
                {SENT.map(([k, label]) => (
                  <button
                    key={k}
                    className="btn-link"
                    disabled={busy}
                    onClick={() => {
                      setBusy(true);
                      setErr("");
                      void api
                        .egressReconcile(r.record_id, k)
                        .then(onDone, (e: Error) => setErr(e.message))
                        .finally(() => setBusy(false));
                    }}
                  >
                    {label}
                  </button>
                ))}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {err && <p className="field-warn" role="alert">{err}</p>}
    </section>
  );
}

export function DiagnosticsTab({ caps, gate, devices, im, recovery }: { caps: Capabilities | null; gate: any; devices: any[]; im: any[]; recovery: any }) {
  const [logLevel, setLogLevel] = useState<string | null>(null);
  const [build, setBuild] = useState("");
  const [appVersion, setAppVersion] = useState("");
  const [msg, setMsg] = useState("");
  const [ident, setIdent] = useState<{ firm: string | null; tid: string | null; device: string | null; edition: string | null }>({ firm: null, tid: null, device: null, edition: null });
  // 运行状态（第 56 批）：本机功能一览与联网程序状态先读一次；“立即检测”跑真实的连接检测并重读能力，逐行更新
  const [liveCaps, setLiveCaps] = useState<Capabilities | null>(caps);
  const [liveGate, setLiveGate] = useState<any>(gate);
  const [diag, setDiag] = useState<ConnectionDiagnosis | null>(null);
  const [checking, setChecking] = useState(false);
  const [checkErr, setCheckErr] = useState("");
  const [copyMsg, setCopyMsg] = useState("");
  useEffect(() => setLiveCaps(caps), [caps]);
  useEffect(() => setLiveGate(gate), [gate]);
  useEffect(() => {
    api
      .kernelStatus()
      .then((st: any) => {
        setLogLevel(typeof st?.log_level === "string" ? st.log_level : null);
        setBuild([st?.app_version ? `${st?.edition === "trial" ? "试用版" : "安装包"} ${st.app_version}` : st?.edition === "trial" ? "试用版" : "开发形态", st?.version ? `内核 ${st.version}` : ""].filter(Boolean).join(" · "));
        setAppVersion(displayVersion(st?.app_version, st?.version));
        setIdent((x) => ({ ...x, firm: st?.firm_name ?? null, tid: st?.tenant_id ?? null, edition: st?.edition ?? null }));
      })
      .catch(() => setLogLevel(null));
    api
      .devices()
      .then((r) => setIdent((x) => ({ ...x, device: r.my_device_id ?? null })))
      .catch(() => {});
  }, []);
  const runChecks = async () => {
    setChecking(true);
    setCheckErr("");
    try {
      const [d, c, st] = await Promise.all([api.connectionDiagnose(), api.capabilities().catch(() => null), api.kernelStatus().catch(() => null)]);
      setDiag(d);
      if (c) setLiveCaps(c);
      if (st) setLiveGate(st.egress_gate ?? null);
    } catch (e) {
      setCheckErr((e as Error).message);
    } finally {
      setChecking(false);
    }
  };
  const checks = supportChecks({ caps: liveCaps, gate: liveGate, diag });
  const versionText = [
    `Kimi Work 法律版 ${appVersion || "—"}`,
    build ? `版本标记：${build}` : "",
    ident.firm || ident.tid ? `律所：${ident.firm ?? "—"}（识别码 ${ident.tid ?? "—"}）` : "",
    ident.device ? `这台电脑：${ident.device}` : "",
    `系统：${navigator.platform || "—"}`,
    `复制时间：${fmtTime(new Date().toISOString())}`,
  ]
    .filter(Boolean)
    .join("\n");
  return (
    <div className="sup-page">
      {/* 一、运行状态：哪里坏了（状态来自真实数据；没检测过写“尚未检测”） */}
      <section className="help-sec" aria-labelledby="sec-run">
        <div className="help-sec-head">
          <h2 className="help-sec-h" id="sec-run">
            运行状态<span className="sup-sum">{diag || !checking ? ` · ${supportSummary(checks)}` : ""}</span>
          </h2>
          <button className="btn-ghost btn-sm" disabled={checking} aria-busy={checking} onClick={() => void runChecks()}>
            <BusyLabel busy={checking} busyText="正在检测…">{diag ? "重新检测" : "立即检测"}</BusyLabel>
          </button>
        </div>
        <ul className="sup-checks">
          {checks.map((c) => (
            <li key={c.key} className={`sup-check${c.key === "computer_use" ? " is-absent" : ""}`}>
              <div className="sup-check-main">
                {checking && c.probed ? <KimiPulse size="sm" label="检测中" /> : <span className={`sdot sdot-${c.tone}`} aria-hidden="true" />}
                <span className="sup-check-name">{c.name}</span>
                <span className="sup-check-desc">{c.desc}</span>
                <span className={`sup-check-state sup-${c.tone}`}>{checking && c.probed ? "检测中…" : c.state}</span>
              </div>
              {c.fix && !checking && <p className="sup-fix">怎么办：{c.fix}</p>}
            </li>
          ))}
        </ul>
        {checkErr && <div className="banner banner-red">没能检测：{checkErr}</div>}
        {diag && (
          <details className="quiet-details sup-diag">
            <summary>逐项连接结果（{fmtTime(diag.checked_at)}）</summary>
            <ConnectionResult result={diag} />
            <button className="btn-link" onClick={() => void navigator.clipboard?.writeText(connectionReport(diag)).then(() => setCopyMsg("已复制检测结果，可以直接发给所内 IT。"), () => setCopyMsg("复制没有成功，请截图这一段发给 IT。"))}>
              复制给 IT 的说明
            </button>
          </details>
        )}
      </section>

      {/* 二、联系支持前：详细运行记录、复制版本信息（“导出诊断信息”在这一页上面，不放两份） */}
      <section className="help-sec" aria-labelledby="sec-support">
        <h2 className="help-sec-h" id="sec-support">联系支持前</h2>
        {logLevel && (
          <div className="help-row">
            <div className="help-row-main">
              <div className="help-row-text">
                <div className="help-row-title">
                  详细运行记录
                  {logLevel === "debug" && (
                    <span className="sup-on">
                      <span className="sdot sdot-ok" aria-hidden="true" />
                      已开启
                    </span>
                  )}
                </div>
                <p className="help-row-desc">{logLevel === "debug" ? "已开启，24 小时后自动关闭；同样不含任何事项内容。" : "排查偶发问题时，可临时记录更详细的运行事件（同样不含任何事项内容）。"}</p>
              </div>
              <div className="help-row-actions">
                <button
                  className="btn-ghost btn-sm"
                  onClick={async () => {
                    try {
                      const r = await api.setLogLevel(logLevel === "debug" ? "info" : "debug");
                      setLogLevel(r.level);
                    } catch (e) {
                      setMsg((e as Error).message);
                    }
                  }}
                >
                  {logLevel === "debug" ? "关闭详细记录" : "开启 24 小时"}
                </button>
              </div>
            </div>
            {msg && <div className="help-row-msg">{msg}</div>}
          </div>
        )}
        <div className="help-row">
          <div className="help-row-main">
            <div className="help-row-text">
              <div className="help-row-title">
                版本信息<span className="sup-ver">Kimi Work 法律版 {appVersion || "—"}</span>
              </div>
              <p className="help-row-desc">客服会问版本号、团队识别码与这台电脑的编号：一键复制，直接粘贴给客服。</p>
              <p className="sup-ident mono">
                {ident.tid && <span>团队识别码 {ident.tid}</span>}
                {ident.device && <span>这台电脑 {ident.device}</span>}
                {build && <span>{build}</span>}
              </p>
            </div>
            <div className="help-row-actions">
              <button className="btn-ghost btn-sm" onClick={() => void navigator.clipboard?.writeText(versionText).then(() => setCopyMsg("已复制版本信息。"), () => setCopyMsg("复制没有成功，请截图这一段发给客服。"))}>
                复制版本信息
              </button>
            </div>
          </div>
          {copyMsg && <div className="help-row-msg" role="status">{copyMsg}</div>}
        </div>
      </section>

      {/* 三、给 IT 的技术信息（原样保留在最后） */}
      <section className="help-sec sup-it" aria-labelledby="sec-it">
        <h2 className="help-sec-h" id="sec-it">给 IT 的技术信息</h2>
      <details className="quiet-details tech-info">
        <summary>技术信息（给 IT）</summary>
        <ul className="plain-list">
          {build && <li>版本标记：<span className="mono">{build}</span></li>}
          <li>
            表格计算：在隔离环境中运行（不联网、只见本事项）；状态：{caps?.execution_domain.status ?? "未知"}
          </li>
          <li>更强的系统级隔离：本版本未提供。</li>
          <li>联网：AI、检索、打开网页都只经一个独立的联网程序（{gate?.sole_exit ?? caps?.sole_exit ?? "应用层约束"}）；表格计算环境不联网。</li>
          <li>联网程序：{gate ? `${gate.running ? "运行中" : "待用"}，已启动 ${gate.stats?.starts ?? 0} 次` : "未启用"}</li>
        </ul>
        <div className="section-title">已登记的电脑</div>
        <table className="data">
          <thead><tr><th>电脑</th><th>角色</th><th>状态</th><th>登记</th></tr></thead>
          <tbody>
            {devices.map((d) => (
              <tr key={d.device_id}><td className="mono" title={String(d.device_id)}>{shortId(String(d.device_id))}</td><td>{DEVICE_ROLE_LABELS[String(d.role)] ?? "成员"}</td><td>{d.status === "revoked" ? "已停用" : "有效"}</td><td>{fmtTime(d.created_at)}</td></tr>
            ))}
          </tbody>
        </table>
        {import.meta.env.DEV && caps && caps.rows.length > 0 && (
          <>
            <div className="section-title">能力账本（仅开发形态显示）</div>
            <table className="data">
              <thead><tr><th>能力</th><th>状态</th><th>说明</th></tr></thead>
              <tbody>{caps.rows.map((r) => <tr key={r.capability}><td>{r.capability}</td><td>{r.status}</td><td className="muted">{r.note}</td></tr>)}</tbody>
            </table>
          </>
        )}
        <div className="section-title">数据去向（技术版）</div>
        <TechnicalVisibility gate={gate} im={im} recovery={recovery} />
      </details>
      {/* 本机密钥保护的如实说明（调研 Y5 §7.3 建议原文）：V16（审计第 24 条）从律师版“数据去向”移到这里，律师版只留一句 */}
      <details className="quiet-details">
        <summary>加密保存的局限（给 IT）</summary>
        <ol className="plain-list">
          <li>案件数据在本机加密保存，解密密钥受 Windows 数据保护（DPAPI）保护、与你的 Windows 账户绑定；以同一账户运行的其他程序（包括恶意软件）技术上可以调用同一保护机制，使用域账户的律所，域管理员按 Windows 的设计也具备恢复能力。</li>
          <li>这台电脑的身份凭证与解密密钥目前由软件保存，尚未存放在电脑的安全芯片（TPM）中。</li>
          <li>恢复团队事项用的私钥拆成 5 份，由本所指定的保管人分别保管，凑齐 3 份才能用；没有分发之前，它在开通本所的那台电脑上（见“设置 → 团队 → 恢复份额”）。</li>
          <li>删除事项会销毁本机密钥并删除数据；Windows 还原点、文件历史和备份软件中的旧副本不在删除范围内。</li>
          <li>建议开启 BitLocker，并使用本机（非漫游、非重定向）的用户目录。</li>
        </ol>
      </details>
      </section>
    </div>
  );
}

/** 原“中软看得到什么”逐情形明细（技术版，供管理员与客户 IT 核对；律师版见“数据去向说明”）。 */
function TechnicalVisibility({ gate, im, recovery }: { gate: any; im: any[]; recovery: any }) {
  const [updatesOn, setUpdatesOn] = useState(false);
  const [relayUsed, setRelayUsed] = useState(false);
  const [contentOn, setContentOn] = useState(false);
  const [databases, setDatabases] = useState(false);
  const [feedback, setFeedback] = useState(false);
  useEffect(() => {
    api.quotaStatus().then((q) => setDatabases(q.mode === "control_plane" && (q.research?.sources ?? []).length > 0)).catch(() => setDatabases(false));
    improveApi.state().then((s) => setFeedback(s.available && (s.active || s.sent + s.notes > 0))).catch(() => setFeedback(false));
    updates.status().then((u) => setUpdatesOn(!!u?.enabled)).catch(() => setUpdatesOn(false));
    api.relayStatus().then((r) => setRelayUsed((r.matters ?? 0) > 0)).catch(() => setRelayUsed(false));
    api.contentStatus().then((c) => setContentOn(!!c?.configured)).catch(() => setContentOn(false));
  }, []);
  const rows: { situation: string; enabled: boolean; sees: string; notSees: string }[] = [
    {
      situation: "法规库与技能的在线更新",
      enabled: contentOn,
      sees: "每天一次（及手动“检查更新”）经联网出口的检查与下载：席位令牌所含的租户、成员、席位与设备编号，本机 IP，检查时刻，所请求的通道清单与包文件名（文件名含版本；增量包还反映本机当前法规库版本）；分发服务保存下载记录（租户、设备编号的密钥摘要、类别、通道、文件名、时间）",
      notSees: "事项与案卷的任何内容、事项编号、查询与对话",
    },
    {
      situation: "上传诊断包给中软支持",
      enabled: !!gate?.support_configured && !!gate?.support_upload_allowed,
      sees: "律师逐次预览并确认后上传的脱敏诊断包，保存 7 天，运营查看记入支持服务的访问审计：设备编号原文与本机签名；软件版本与运行环境（操作系统、处理器、内存）；电脑环境自检（BitLocker、漫游/重定向目录、同步盘、本地转储、防火墙规则、杀毒软件产品名）；后台服务状态；近 30 天任务按场景与状态计数、最近 20 个任务的状态、错误代码、开始时刻与时长；出站与审计按类别计数；各数据表条数（反映业务量）；近 7 天运行记录（事件代码、时间与封闭字段，最多 200 条）。另有本机网络地址、只限支持服务的短期凭据所含的租户、成员、席位与设备编号、上传时刻",
      notSees: "事项名称、当事人、材料、成果、任务内容、文件名、检索式（上传前本机按全部当事人与代号对应的原文自证）",
    },
    {
      situation: "期限提醒（电脑关机也提醒）",
      enabled: !!gate?.notify_configured,
      sees: "每条提醒的触发时刻（到分钟；按“提前几天、几点”可大致推出期限日）、接收设备编号（本人在用的设备；选“事项成员”时含事项成员的设备）、每台设备一份密文（明文补齐到固定长度后加密）、是否已送达或暂缓；建立者的成员编号、版本号（反映改动次数）与最后修改时刻、每名成员每天的写入次数；撤销后的墓碑（编号、版本、建立者）保存到触发后 7 天；领取凭据与取提醒时：只限通知服务的短期凭据所含的租户、成员、席位与设备编号，本机 IP，客户端在线时约每分钟一次的取提醒请求时刻（反映电脑何时开机）；签发通知凭据记入中软侧操作记录。触发后 7 天删除；撤销、改期、删除事项后在这台电脑下次联网巡检成功时删除",
      notSees: "期限类型、期限日本身、事项名称与编号、当事人、备注（在律师电脑上用接收设备的公钥加密、补齐长度、并由发出设备签名；中软解不开，也不能把一份密文挪给别的提醒或别的设备；撤销后迟到的旧版本登记会被云端拒收，但被攻破的云端仍可能重放一次已撤销的提醒）",
    },
    {
      situation: "团队事项经中软共享服务同步",
      enabled: !!gate?.relay_configured && (!!gate?.share_relay_allowed || relayUsed),
      sees: "每个团队事项的匿名编号（随机生成）；每次改动的同步记录与引用的材料块，均为按事项密钥加密的密文，切成不超过 4 MiB 的块、按密文的摘要存放，材料的确切字节数可见（负责人删除团队共享事项时由最先同步它的负责人的电脑删掉该事项在共享服务上的密文与登记记录，只留一条删除记录（匿名编号、时刻、删除人），中软每日备份里的旧副本 14 天内随备份轮换删除；其余保存到律所退约整体删除；关闭开关后已保存的仍在；共享服务上的事项状态异常时中软运营可按事项重置——删除该事项在共享服务上的密文，各成员的电脑随后（至多 6 小时，点“立即同步”即时）重新上传本机写入的内容，已不再使用的电脑写过的不再上传）；每条同步记录的编号、写入设备与写入成员编号、条数（行数）、事件序号区间、大小、时间与密钥纪元；能读取该事项的设备编号；同步记录明文部分里的写入设备证书（成员编号、角色、公钥——成员编号由律所设定，可能含姓名拼音）与面向各设备的密钥包裹（密文，含各纪元、已移出成员的设备与是否启用恢复托管，反映团队加入、移出的时间线）；取新改动的请求时刻（客户端在线时长轮询，反映电脑何时开机）；几个人同时改一份文书时，另存加密的底稿、插图与每次改动，每条带写入的成员编号、设备编号、时刻与大小（看得出哪几个人在同时改同一份，14 天没人用就清）；只限共享服务的短期凭据所含的租户、成员、席位与设备编号，本机 IP；签发共享服务凭据记入中软侧操作记录。设备被停用后，在共享服务刷新停用名单之前（通常 30 秒内、至多约 10 分钟）该设备仍可能取到新的密文",
      notSees: "事项名称、当事人、材料原文与文件名、成果、任务内容（都在律师电脑上按事项密钥加密，中软没有事项密钥）；材料明文的摘要（共享服务只按密文摘要寻址）。成员电脑先核验同步记录的设备签名与证书链再取材料，材料按“解开后的摘要 = 名称”核对后才放进本机：被攻破的共享服务换掉的内容会被拒收，但它可以扣留、延迟或丢弃改动",
    },
    {
      situation: "自动更新",
      enabled: updatesOn,
      sees: "每 6 小时一次的更新检查与安装包下载：本机 IP、操作系统与应用版本（请求的 User-Agent）、更新渠道（保存在更新服务器的访问日志里）",
      notSees: "账号、设备编号、任何持久的本机标识（更新编号固定为全零）、事项与案卷的任何内容",
    },
    {
      situation: "日常使用 AI",
      enabled: true,
      sees: "账号、设备与执行域等级、席位、用量；匿名事项编号与AI 调用记录（不含内容）（保存）；匿名事项编号对应的数据级别、模型端点、依据是否齐备、事项策略版本计数与更新时间（保存，供网关二次检查）；律所策略与律所系统接入登记（含抓取允许访问的网站追加的域名、律所系统接入服务地址与工具清单）、设备证书（成员编号、角色、公钥）与管理员签名记录、设备与席位的停用记录（含预先停用的设备编号）（保存）；推理时任务涉及的文档内容（证件、账户、联系方式与自然人姓名替换为代号后过境，不落盘）；网关内容安全检查命中的类别编号与次数（随该次调用的元数据保存，含匿名事项编号与席位；不含命中的文字）",
      notSees: "落盘的案卷、成果、对话记录、代号对照表、事项名称",
    },
    {
      // 第 75 批（V49，D-336）：律师端使用统计（内核 services/activity-outbox.ts；口径同 docs/privacy/residency.json 的 activity 一条）
      situation: "使用统计（平台运营）",
      enabled: true,
      sees: "任务开始、任务结束、成果确认、成果导出或登记外发四类事件：类型、时刻（只到分钟）与按类型限定的结果类别和小计数（是否该事项的第一个任务、成败、成果份数、第几次尝试、导出方式）；事件编号由这台电脑上的随机钥生成，云端反推不出本机的事项与成果、不同电脑之间不能关联；随设备签名，对应到账号与这台电脑；保存 13 个月，用于服务跟进与产品改进",
      notSees: "事项、任务、成果的编号与名称，文件名、当事人、对话与文书内容、所用的法律技能",
    },
    {
      situation: "问题反馈（本所与本人都打开才有）",
      enabled: feedback,
      sees: "每件做完的任务一条：换过的编号、周次、技能编号与版本、稿子改动档位、（环节, 原因, 次数）；本人看过再发的一句说明；要求删除。存的是按律所与成员换过的编号，盐在中软手里，必要时能对回本人；保存 13 个月，每天清一次",
      notSees: "事项、任务、文件的编号与名称，当事人、金额、案情与文书内容",
    },
    {
      situation: "启用联网检索",
      enabled: !!gate?.search_configured,
      sees: "换成代号并去掉已知当事人名称的查询文字与发起席位（经过，不保存查询文字），可能含案情要素；含当事人名称的查询须经办律师逐条确认，确认后可按原文发出（保留机构当事人名称；已识别的自然人姓名与证件、账号不发出）",
      notSees: "查询属于哪个事项（检索调用不携带事项编号）",
    },
    {
      situation: "用平台数据库查企业、法条、类案、案号",
      enabled: databases,
      sees: "查询项：企业或机构名称、检查项、检索词、法规名称与条号、案号；经中软检索代理转给月之暗面托管智能体，再由它查天眼查、华宇元典。结果在云端暂存到这台电脑取走（至多 24 小时）；按次记用量",
      notSees: "查询属于哪个事项、案卷文件与任务内容；自然人姓名不作为查询主体，也不许写进检索词",
    },
    {
      situation: "从聊天工具转文件",
      enabled: false,
      sees: "律师发给机器人的文字指令与文件名（经过，不保存）；电脑离线时后端在内存取得文件后立即加密暂存",
      notSees: "落盘的文件明文",
    },
    {
      situation: "使用无事项问答",
      enabled: !!gate,
      sees: "问题文字（按当事人名单检查、换成代号后经过，不保存）与发起席位",
      notSees: "问答历史（只在本人设备）",
    },
    {
      situation: "选择中软托管恢复",
      enabled: !!recovery?.escrow,
      sees: "保存在专用加密机里的恢复材料；两名管理员签名请求 + 72 小时冷静期后可协助恢复——此时“中软无密钥”对本所不成立",
      notSees: "平时仍看不到事项内容",
    },
  ];
  const on = rows.filter((r) => r.enabled);
  return (
    <>
      <table className="data visibility-table">
        <thead><tr><th>本所已启用的情形</th><th>中软看得到（转发或保存）</th><th>中软看不到</th></tr></thead>
        <tbody>{on.map((r) => <tr key={r.situation}><td><b>{r.situation}</b></td><td>{r.sees}</td><td>{r.notSees}</td></tr>)}</tbody>
      </table>
      {im.length > 0 && <p className="muted">当前的聊天工具接入是所内试用版，不经中软。</p>}
    </>
  );
}

export const AREA: Record<string, string> = {
  policy: "律所策略",
  directory: "已登记的电脑",
  connectors: "律所系统接入",
  license: "许可",
  salt: "代号规则",
  seat: "席位",
  drafts: "草稿",
  revocation: "停用",
  clock: "时钟",
};

/** 设备的证书角色 → 中文（第 26 批，评审 U2-15：原来直接显示 admin）；与成员页同一套说法。 */
const DEVICE_ROLE_LABELS: Record<string, string> = { firm_admin: "管理员", admin: "管理员", partner: "合伙人", lawyer: "律师", assistant: "助理", member: "成员" };

/** 去向的人话（审计 1.2：原来直接显示主机名；主机名放悬停）。 */
function destinationLabel(host: string, purpose: string): string {
  if (purpose === "search") return "联网检索";
  if (purpose === "fetch") return host ? `网站 ${host}` : "打开网页";
  if (purpose === "model" || /kimi|moonshot/i.test(host)) return "Kimi AI";
  return host || "—";
}
const PURPOSE_TEXT: Record<string, string> = { model: "发给 AI", search: "联网检索", fetch: "打开网页", chat: "问答" };

/** 设备编号过长时截断并加省略号（悬停显示全称）。 */
export function shortId(id: string): string {
  return id.length > 24 ? `${id.slice(0, 23)}…` : id;
}
