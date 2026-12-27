/** 设置 · 律所：律所策略的草稿、签名与发布（V56 从 Connections.tsx 拆出）。 */
import { relaxationText as relaxationLabel } from "../lib/team-matters.ts";
import { type ControlPlaneStatus, type PolicyDraft, api } from "../api.ts";
import { fmtTime } from "../lib/labels.ts";
import { dueLabel } from "../lib/workspace.ts";
import { useState, useEffect, useRef } from "react";
import { SHARE_RELAY_RELOAD, POLICY_DRAFT_PRESET } from "../components/ShareRelayRow.tsx";
import { ConfirmButton } from "../components/ConfirmButton.tsx";
import { ARCHIVE_LAYOUT_TEXT } from "../lib/archive.ts";
import type { ArchiveLayout } from "../api-archive.ts";
import { Select } from "../components/Select.tsx";
import { shortId, AREA } from "./SettingsDiagnostics.tsx";

const CP_ERROR_TEXT: Record<string, string> = {
  revoker_required: "这台电脑不是管理员或合伙人的电脑",
  device_id_invalid: "设备编号不合法",
  cp_path_not_allowed: "设备编号不合法",
  cp_unreachable: "Kimi Work 服务不可达",
  cp_not_configured: "Kimi Work 服务地址未配置",
  device_auth_stale: "本机时钟与 Kimi Work 服务相差超过 5 分钟",
  cert_required: "那台电脑还没登记；它一登记就会被停用（通常 10 分钟内）",
  cert_invalid: "那台电脑还没登记；它一登记就会被停用（通常 10 分钟内）",
  pre_revocation_limit: "预先停用已达上限：那台电脑一登记就会被停用（通常 10 分钟内）",
};

/** 待同步动作的状态（复核 S6-A22、S6-B31）：区分“会自动重试”与“需人工处理”。 */
function pendingActionText(a: { state?: string; last_error: string | null }): string {
  const why = a.last_error ? CP_ERROR_TEXT[a.last_error] ?? a.last_error : null;
  if (a.state === "failed") return `停用没有成功（${why ?? "原因不明"}）。请在管理员电脑上再停用一次，或稍后点“立即同步”`;
  if (a.state === "submitted") return "已提交，等待生效（几分钟内）";
  return `待发送，联网后自动重试${why ? `（上次失败：${why}）` : ""}`;
}

/** 放宽项 → 人话（签名前给管理员看清楚放宽了什么）。第 73 批：说法移到 lib/team-matters.ts，开通 / 续期同事之间同步的确认框同一套。 */
function relaxationText(r: string): string {
  return relaxationLabel(r);
}

function policyLine(st: ControlPlaneStatus, omitExpiry = false): string {
  const p = st.policy;
  if (!p) return "未知";
  if (p.source === "local_dev") return import.meta.env.DEV ? "开发形态：律所规则取本机配置项（未接入中软）" : "当前律所规则：中软默认（最严）";
  if (p.source === "strictest_fallback") {
    if (p.fallback_reason === "expired") return `律所策略第 ${p.version} 版已于 ${fmtTime(p.expires_at ?? "")} 过期：已改按最严设置运行（不比原规则宽）`;
    if (p.fallback_reason === "signers_insufficient") return `确认律所规则（第 ${p.version} 版）的管理员不够了，暂时按最严规则执行`;
    if (p.fallback_reason === "unrecognized_newer") return "本所规则是新版本，这台电脑需要先更新软件；更新前按最严规则运行";
    return "尚未取得律所策略：按最严设置运行";
  }
  // 第 56 批：签名人是成员编号（usr_…），不显示给律师——只说有几名管理员确认过；是谁、何时，在“操作记录”里
  const who = p.signers.length > 0 ? `已由 ${p.signers.length} 名管理员确认` : "最严设置，Kimi Work 服务签发";
  // 第 72 批评分 C10 第 3 条：日期统一“12 月 27 日 12:00”（跨年写年份），与操作记录同一写法
  // 设计评分第三轮 C10：日期与时刻不断在两行（不换行空格）
  // 第 73 批（设计评分第一轮 T8）：团队页上方“同事之间同步”一行已写同一个到期日时，这里只写版本，不重复
  if (omitExpiry) return `本所规则第 ${p.version} 版（${who}）`;
  return `本所规则第 ${p.version} 版（${who}）· ${dueLabel(p.expires_at).replace(/ /g, "\u00a0")}\u00a0前有效`;
}

export function PolicyTab({ relayRowAbove = false }: { relayRowAbove?: boolean }) {
  const [st, setSt] = useState<ControlPlaneStatus | null>(null);
  const [drafts, setDrafts] = useState<PolicyDraft[] | null>(null);
  const [codes, setCodes] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const load = () => {
    api.controlPlaneStatus().then(setSt).catch((e) => setMsg(e.message));
    // 草稿只对管理员设备可见（非管理员调用会被内核拒绝：不显示）
    api.policyDrafts().then((r) => setDrafts(r.drafts)).catch(() => setDrafts(null));
  };
  useEffect(load, []);
  const act = async (fn: () => Promise<unknown>, done: string) => {
    setBusy(true);
    setMsg("");
    try {
      await fn();
      setMsg(done);
      load();
      // 第 73 批（D-311 实拍）：在这里确认 / 发布规则（如“关闭…”预置的那份）后，上面“同事之间同步”一行跟着重读（原来停在“已开通”）
      window.dispatchEvent(new Event(SHARE_RELAY_RELOAD));
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  if (!st) return <p className="muted">读取中…</p>;
  const pol = st.policy;
  return (
    <div className="device">
      {st.exit_mode && <div className="banner banner-red">{st.exit_mode.message}</div>}
      {msg && <div className="banner">{msg}</div>}
      <div className="panel">
        <div className="device-row">
          <div className="device-k">生效策略</div>
          <div>
            <b>{policyLine(st, relayRowAbove && st.policy?.source === "control_plane" && st.policy.body.share_relay === "allow")}</b>
            {/* 第 72 批评分 C10 第 4 条：逐条分行（规则名：取值），取值不在词中折行 */}
            {pol && (
              <dl className="policy-rules">
                <div>
                  <dt>AI 最多能自己做到哪一步</dt>
                  <dd>{MODE_TEXT[pol.body.max_mode] ?? pol.body.max_mode}</dd>
                </div>
                <div>
                  <dt>官方网站之外还能打开的网站</dt>
                  <dd>{pol.body.fetch_allowlist_extra.length > 0 ? pol.body.fetch_allowlist_extra.join("、") : "没有（只限法院、政府等官方网站）"}</dd>
                </div>
                <div>
                  <dt>敏感事项能否用通用 AI 服务</dt>
                  <dd>{pol.body.l3a_standard_model === "allow" ? "可以（全部化名后发送）" : "不可以"}</dd>
                </div>
              </dl>
            )}
            {pol && pol.relaxations.length > 0 && <div className="muted">比最严设置宽的地方：{pol.relaxations.map(relaxationText).join("；")}</div>}
          </div>
        </div>
        {st.mode === "control_plane" && (
          <>
            <div className="device-row">
              <div className="device-k">许可</div>
              <div>
                {st.license?.state === "valid" ? `${dueLabel(st.license.expires_at)} 前有效（${st.license.edition === "firm" ? "律所版" : "团队版"}，${st.license.seats} 个席位）` : st.license?.state === "expired" ? "已到期：不能再发起新任务，已有成果可以查看和导出" : "尚未取得"}
                <div className="muted">
                  {st.admin_threshold_pinned === false
                    ? "取得许可之前，本所规则只能比最严设置更严。"
                    : (st.admin_threshold ?? 1) > 1
                      ? `要把本所规则放宽，需要 ${st.admin_threshold} 位管理员分别在自己的电脑上同意。`
                      : "要把本所规则放宽，需要管理员在自己的电脑上同意。"}
                </div>
              </div>
            </div>
            <div className="device-row">
              <div className="device-k">离线可用</div>
              <div>
                {st.seat?.has_token && st.seat.expires_at ? `断网也能用到 ${dueLabel(st.seat.expires_at)}；联网后会自动延长` : "暂时用不了 Kimi 和联网检索（还没连上中软，或本所许可已失效），本机功能不受影响"}

              </div>
            </div>
            <div className="device-row">
              <div className="device-k">Kimi Work 服务</div>
              <div>
                {st.last_sync ? `上次同步 ${dueLabel(st.last_sync.at)} · ${st.last_sync.ok ? "正常" : "部分未完成（本机已接受的内容继续有效）"}` : "尚未同步"}
                {st.directory?.stale && <div className="muted">已登记电脑的名单过期未更新：已知的停用保持，新的停用信息可能不完整。</div>}
                {(st.pending_actions ?? []).length > 0 && (
                  <div className="muted">
                    以下停用还没生效（生效前，那台电脑可能还能用 AI）：
                    <ul className="plain-list">
                      {st.pending_actions!.map((a) => (
                        <li key={`${a.kind}:${a.target}`}>
                          {a.kind === "revoke_device" ? <span title={a.target}>停用设备 {shortId(a.target)}</span> : a.kind}：{pendingActionText(a)}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                <div className="banner-actions">
                  <button className="btn-ghost btn-sm" disabled={busy} onClick={() => act(() => api.controlPlaneSync(), "已同步")}>立即同步</button>
                </div>
              </div>
            </div>
          </>
        )}
      </div>
      {(st.alerts ?? []).length > 0 && (
        <>
          <div className="section-title">需要管理员留意的事</div>
          <table className="data">
            <thead><tr><th>时间</th><th>范围</th><th>说明</th><th></th></tr></thead>
            <tbody>
              {st.alerts!.map((a) => (
                <tr key={a.alert_id}>
                  <td>{fmtTime(a.created_at)}</td>
                  <td>{AREA[a.area] ?? a.area}</td>
                  <td>{a.detail}</td>
                  <td><button className="btn-ghost btn-sm" disabled={busy} onClick={() => act(() => api.controlPlaneAck(a.alert_id), "已标记知悉")}>知悉</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      {(st.key_changes ?? []).length > 0 && (
        <>
          <div className="section-title h-sub">有同事换了电脑，请核对后确认</div>
          <p>请对方读出他“设置 → 团队 · 更多”里的本机识别码，与他读的一致再确认；确认前他的新电脑收不到事项内容。</p>
          <table className="data">
            <thead><tr><th>成员</th><th>设备</th><th>对方读出的本机识别码</th></tr></thead>
            <tbody>
              {st.key_changes!.map((k) => (
                <tr key={k.device_id}>
                  <td>{k.member_id}</td>
                  <td className="mono" title={k.device_id}>{shortId(k.device_id)}</td>
                  <td>
                    <input value={codes[k.device_id] ?? ""} onChange={(e) => setCodes({ ...codes, [k.device_id]: e.target.value })} placeholder="请对方读出本机识别码" />
                    <button className="btn-ghost btn-sm" disabled={busy || !(codes[k.device_id] ?? "").trim()} onClick={() => act(() => api.keyChangeConfirm(k.device_id, codes[k.device_id] ?? ""), "本机识别码一致：已确认他的新电脑")}>核对</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      <div className="section-title">已登记的律所系统接入</div>
      {(st.connectors ?? []).length === 0 ? (
        <p className="muted">还没有接入本所系统（如 OA、案件管理）。接入要管理员在自己的电脑上同意；本所规则过期时，接入会暂停使用。</p>
      ) : (
        <table className="data">
          <thead><tr><th>律所系统接入</th><th>版本</th><th>服务地址</th><th>可接收至</th><th>工具数</th><th>签名管理员</th></tr></thead>
          <tbody>{st.connectors!.map((c) => <tr key={c.connector_id}><td>{c.name}</td><td>v{c.version}</td><td className="mono">{c.url ?? "—"}</td><td>{c.max_data_level}</td><td>{c.tools}</td><td>{c.signers.join("、")}</td></tr>)}</tbody>
        </table>
      )}
      {drafts && (
        <>
          <div className="section-title" id="sec-policy-drafts">待确认的规则草稿</div>
          {drafts.length === 0 ? (
            <p className="muted">没有待确认的规则草稿。可以在下方起草新版本。</p>
          ) : (
            drafts.map((d) => (
              <div key={d.draft_id} className="panel">
                <div className="device-row">
                  <div className="device-k">{d.kind === "policy" ? `律所策略第 ${d.doc.version} 版` : `律所系统接入第 ${d.doc.version} 版`}</div>
                  <div>
                    {d.created_at && <div className="muted" title={d.draft_id}>起草于 {fmtTime(d.created_at)}</div>}
                    <DraftContent d={d} />
                    <div className="muted">
                      比最严规则放宽的地方：{!d.valid ? `这份草稿有问题（${d.problem}），不能确认` : d.relaxations.length > 0 ? d.relaxations.map(relaxationText).join("；") : "无（不比最严规则宽）"}
                    </div>
                    <div className="muted">已确认：{d.signed_by.map((x) => x.member_id).join("、") || "—"}</div>
                    <div className="banner-actions">
                    {d.valid && !d.signed_by_me && d.digest && (
                      <button className="btn-ghost btn-sm" disabled={busy} onClick={() => act(() => api.policySign(d.draft_id, d.digest!), "已确认（确认的是上面显示的完整内容）")}>
                        核对无误，确认
                      </button>
                    )}
                    <ConfirmButton label="发布" danger={false} className="btn-primary btn-sm" disabled={busy} question="发布后全所设备同步生效。确定发布？" confirmLabel="确定发布" onConfirm={() => act(() => api.policyPublish(d.draft_id), "已发布并同步（本机按同一规则核验后生效）")} />
                    </div>
                  </div>
                </div>
              </div>
            ))
          )}
          <PolicyDraftForm busy={busy} base={pol?.source === "control_plane" ? pol.body : null} onSubmit={(body, ttl) => act(() => api.policyCreateDraft(body, ttl), "草稿已生成：核对放宽项后确认并发布")} />
        </>
      )}
    </div>
  );
}

// 与律师在输入框里看到的档位同名（第 26 批，评审 U2-17）
const MODE_TEXT: Record<string, string> = { chat: "只问答", manual: "每步问我", default: "标准", auto: "放手做" };

/** 草稿的完整内容（所见即所签：管理员签名覆盖整份文档，签名前逐项展示）。 */
function DraftContent({ d }: { d: PolicyDraft }) {
  const doc = d.doc as Record<string, any>;
  if (d.kind === "policy") {
    const b = (doc.body ?? {}) as Record<string, any>;
    return (
      <div>
        有效期：{fmtTime(String(doc.issued_at ?? ""))} 至 {fmtTime(String(doc.expires_at ?? ""))}
        <div className="muted">
          最高档位：{MODE_TEXT[String(b.max_mode)] ?? String(b.max_mode)} · “放手做”可以事先同意：{Array.isArray(b.auto_preauthorizations) && b.auto_preauthorizations.length > 0 ? b.auto_preauthorizations.join("、") : "无"} ·
          官方网站之外还可打开的网站：{Array.isArray(b.fetch_allowlist_extra) && b.fetch_allowlist_extra.length > 0 ? b.fetch_allowlist_extra.join("、") : "无"} · 敏感事项用通用 AI 服务：{b.l3a_standard_model === "allow" ? "放开" : "不放开"} · 上传诊断包给中软支持：{b.support_upload === "allow" ? "允许" : "不允许"} · 经中软共享服务的团队共享：{b.share_relay === "allow" ? "允许" : "不允许"} · 新材料自动让 AI 先读：{b.material_read_ahead === "on" ? "缺省打开" : "由律师按事项打开"} · 系统听写：{b.dictation === "on" ? "允许" : "不允许"} · 从别处带技能进来：{b.skill_import === "off" ? "不允许" : "允许"} · 签发后另存的子文件夹：{b.archive_layout ? `建议${ARCHIVE_LAYOUT_TEXT[b.archive_layout as ArchiveLayout]}` : "没有建议"}
        </div>
      </div>
    );
  }
  const tools = (Array.isArray(doc.tools) ? doc.tools : []) as { name?: string; side_effect?: string; schema_hash?: string }[];
  return (
    <div>
      「{String(doc.name ?? "")}」（编号 {String(doc.connector_id ?? "")}，服务名 {String(doc.server ?? "")}）
      <div className="muted mono">服务地址：{String(doc.url ?? "")}</div>
      <div className="muted">可接收至：{String(doc.max_data_level ?? "")}</div>
      <ul className="plain-list muted">
        {tools.map((t) => (
          <li key={String(t.name)} className="mono">
            {String(t.name)} · {String(t.side_effect)} · schema {String(t.schema_hash ?? "").slice(0, 16)}…
          </li>
        ))}
      </ul>
    </div>
  );
}

/** 管理员起草律所策略（G0 没有 Web 控制台，D-32）：草稿发到控制面，本机重算放宽项、签名、发布。 */
function PolicyDraftForm({ busy, base = null, onSubmit }: { busy: boolean; base?: NonNullable<ControlPlaneStatus["policy"]>["body"] | null; onSubmit: (body: Record<string, unknown>, ttlDays: number) => void }) {
  // 第 73 批（01 事实 4）：初值取当前生效的本所规则（原来是最严缺省——只想改一项时会把其它放宽项静默收紧）；没有生效规则时才用最严缺省
  const [maxMode, setMaxMode] = useState<string>(base?.max_mode ?? "default");
  const [preSearch, setPreSearch] = useState((base?.auto_preauthorizations ?? []).includes("search_generalized"));
  const [extra, setExtra] = useState((base?.fetch_allowlist_extra ?? []).join("\n"));
  const [l3a, setL3a] = useState(base?.l3a_standard_model === "allow");
  const [support, setSupport] = useState(base?.support_upload === "allow");
  const [relay, setRelay] = useState(base?.share_relay === "allow");
  const [dictation, setDictation] = useState(base?.dictation === "on");
  const [skillImport, setSkillImport] = useState(base?.skill_import !== "off");
  const [archive, setArchive] = useState<ArchiveLayout | "">(base?.archive_layout ?? "");
  const [ttl, setTtl] = useState(30);
  // 第 73 批（设计评分第一轮 T8）：团队策略首行“关闭…”——预置“不允许同事之间同步”、滚到这里并提示核对（其余各项保持现在生效的样子）
  const formRef = useRef<HTMLDivElement>(null);
  const [preset, setPreset] = useState(false);
  useEffect(() => {
    const on = (e: Event) => {
      if ((e as CustomEvent<{ share_relay?: boolean }>).detail?.share_relay === false) {
        setRelay(false);
        setPreset(true);
        formRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    };
    window.addEventListener(POLICY_DRAFT_PRESET, on);
    return () => window.removeEventListener(POLICY_DRAFT_PRESET, on);
  }, []);
  const domains = extra
    .split(/[\s,，、]+/)
    .map((x) => x.trim().toLowerCase())
    .filter((x) => x.length > 0);
  return (
    <div className={`panel${preset ? " pd-preset" : ""}`} ref={formRef} id="policy-draft-form">
      <div className="device-row">
        <div className="device-k">起草律所策略</div>
        {/* 第 55 批：一行一项（左标签、右控件）。原来标签、下拉、勾选、输入框挤在一段文字流里，互相错位；文字与逻辑没有改 */}
        <div className="pd-form">
          {preset && <div className="banner banner-gray">已按现在生效的规则预置，并取消了“同事之间可以经中软同步团队事项”：核对后点“生成草稿”，再确认并发布。</div>}
          <div className="settings-grid pd-grid">
            <span className="sg-k">最高档位</span>
            <span className="sg-v sg-select">
              <Select aria-label="最高档位" value={maxMode} onChange={setMaxMode} options={(["chat", "manual", "default", "auto"] as const).map((m) => ({ value: m, label: MODE_TEXT[m] ?? m }))} />
              <label className={`pd-check${maxMode !== "auto" ? " sg-off" : ""}`}>
                <input type="checkbox" checked={preSearch && maxMode === "auto"} disabled={maxMode !== "auto"} onChange={(e) => setPreSearch(e.target.checked)} /> “放手做”可以事先同意“去掉当事人名称后的检索”
              </label>
            </span>
            <span className="sg-k sg-top">可打开的网站</span>
            <span className="sg-v">
              <textarea aria-label="官方网站之外，AI 还可以打开的网站" value={extra} onChange={(e) => setExtra(e.target.value)} rows={2} placeholder="www.example.com" />
              <span className="sg-help">官方网站之外，AI 还可以打开的网站（每行一个网址，例如 www.example.com）</span>
            </span>
            <span className="sg-k">放宽项</span>
            <span className="sg-v">
              <label className="pd-check">
                <input type="checkbox" checked={l3a} onChange={(e) => setL3a(e.target.checked)} /> 敏感事项可以用通用 AI 服务（强制全部化名）
              </label>
              <label className="pd-check">
                <input type="checkbox" checked={support} onChange={(e) => setSupport(e.target.checked)} /> 律师可以把问题报告直接发给客服
              </label>
              <label className="pd-check">
                <input type="checkbox" checked={relay} onChange={(e) => setRelay(e.target.checked)} /> 同事之间可以经中软同步团队事项（加密，中软打不开）
              </label>
              <label className="pd-check">
                <input type="checkbox" checked={dictation} onChange={(e) => setDictation(e.target.checked)} /> 律师可以用电脑系统自带的听写（语音由操作系统处理，有的系统会发给系统厂商）
              </label>
              {relay && (
                <span className="sg-help">
                  开启后，团队事项会加密后经中软在同事电脑之间同步（中软打不开）；负责人删除团队共享事项后，中软上的副本 7 天内清除，备份里的旧副本再过 14 天内清除（访问日志里的随机事项编号保留 190 天）；关闭后已存的副本保留到律所停止使用。
                </span>
              )}
            </span>
            <span className="sg-k">外来技能</span>
            <span className="sg-v">
              <label className="pd-check">
                <input type="checkbox" checked={skillImport} onChange={(e) => setSkillImport(e.target.checked)} /> 律师可以从别处带技能进来（只取文字、只能自己用）
              </label>
              {!skillImport && <span className="sg-help">关掉后，已经带进来的也不能再用于任务；自己写的和知识库里的不受影响。</span>}
            </span>
            <span className="sg-k">签发后另存</span>
            <span className="sg-v sg-select">
              <Select aria-label="签发后另存的子文件夹建议" value={archive} onChange={(v) => setArchive(v as ArchiveLayout | "")} options={[{ value: "", label: "不给建议" }, ...(Object.keys(ARCHIVE_LAYOUT_TEXT) as ArchiveLayout[]).map((k) => ({ value: k, label: ARCHIVE_LAYOUT_TEXT[k] }))]} />
              <span className="sg-help">建议怎么分子文件夹；存到哪里由每位律师在自己电脑上选</span>
            </span>
            <span className="sg-k">有效期</span>
            <span className="sg-v">
              <span className="pd-ttl">
                <input type="number" aria-label="有效期（天，≤ 30）" min={1} max={30} value={ttl} onChange={(e) => setTtl(Math.max(1, Math.min(30, Number(e.target.value) || 30)))} /> 天（≤ 30）
              </span>
            </span>
          </div>
          {(support || relay || dictation || archive || !skillImport) && <div className="banner banner-gray">改了这些之后，没更新软件的电脑会暂时按最严规则运行，直到更新。建议先让全所电脑更新到最新版。</div>}
          <div className="muted pd-note">{base ? "初值是现在生效的规则，只改要改的那几项。" : ""}放宽的规则须管理员各自在电脑上确认后才生效（团队版 1 人，律所版 2 人）。</div>
          <button
            className="btn-primary btn-sm"
            disabled={busy}
            onClick={() =>
              onSubmit(
                { max_mode: maxMode, auto_preauthorizations: maxMode === "auto" && preSearch ? ["search_generalized"] : [], fetch_allowlist_extra: [...new Set(domains)], l3a_standard_model: l3a ? "allow" : "deny", ...(support ? { support_upload: "allow" } : {}), ...(relay ? { share_relay: "allow" } : {}), ...(base?.material_read_ahead ? { material_read_ahead: base.material_read_ahead } : {}), ...(dictation ? { dictation: "on" } : {}), ...(skillImport ? {} : { skill_import: "off" }), ...(archive ? { archive_layout: archive } : {}) },
                ttl,
              )
            }
          >
            生成草稿
          </button>
        </div>
      </div>
    </div>
  );
}

/** 环境自检 → 律师看得懂的几行（“未知”如实写）。 */
export function envLines(e: Record<string, any>): { k: string; v: string; warn: boolean }[] {
  const tri = (v: string, yes: string, no: string) => (v === "yes" ? yes : v === "no" ? no : "未知（没能读到）");
  const bl: Record<string, string> = { on: "已开启", off: "未开启：电脑丢失时硬盘上的数据可能被读取，建议请 IT 开启", suspended: "已暂停：请 IT 恢复", pending: "等待激活：请 IT 完成开启", in_progress: "正在加密或解密", unknown: "未知（没能读到）" };
  return [
    { k: "磁盘加密（BitLocker）", v: bl[e.bitlocker] ?? "未知（没能读到）", warn: e.bitlocker === "off" || e.bitlocker === "suspended" || e.bitlocker === "pending" },
    { k: "漫游配置文件", v: tri(e.roaming_profile, "是：数据目录在本机，但请 IT 确认不要把应用数据加入漫游", "否"), warn: e.roaming_profile === "yes" },
    { k: "文件夹重定向到网络位置", v: tri(e.folder_redirection, "是：保存成果时请选本机位置", "否"), warn: e.folder_redirection === "yes" },
    { k: "OneDrive 同步“文档/桌面”", v: tri(e.onedrive_kfm, "是：保存到这些位置的文件会同步到云端", "否"), warn: e.onedrive_kfm === "yes" },
    { k: "FSLogix 配置文件容器", v: tri(e.fslogix, "是：配置文件在网络容器中，请 IT 确认存放位置", "否"), warn: e.fslogix === "yes" },
    { k: "系统完整内存转储（LocalDumps）", v: tri(e.local_dumps, "已配置：程序崩溃时可能留下含案件文字的转储，请 IT 排除本应用", "未配置"), warn: e.local_dumps === "yes" },
    { k: "律所防火墙规则", v: tri(e.firewall_rules, "已配置", "未配置（律所版可由 IT 配置，见部署指南）"), warn: false },
    { k: "杀毒软件", v: Array.isArray(e.antivirus) && e.antivirus.length ? e.antivirus.join("、") : "未知", warn: false },
  ];
}
