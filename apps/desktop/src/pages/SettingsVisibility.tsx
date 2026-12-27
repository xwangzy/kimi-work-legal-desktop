/** 设置 · 数据去向：谁看得到什么、处理授权与各数据来源（V56 从 Connections.tsx 拆出）。 */
import { type ReactNode, useState, useEffect, useRef, Fragment } from "react";
import { useWorkspace } from "../components/WorkspaceSwitch.tsx";
import { api, updates, type AiAuthorization, type ContentStatus, type ContentCheckResult } from "../api.ts";
import { improveApi } from "../api-improve.ts";
import { residencySpaceOf, residencyPoint, relayPoint } from "../lib/ai-notice.ts";
import { Icon } from "../components/Icons.tsx";
import { RESEARCH_SOURCE_LABEL, ACTIVITY_STATS_TEXT, fmtDate, fmtTime } from "../lib/labels.ts";
import { TEAM_ROSTER_VISIBILITY_TEXT } from "../lib/team-matters.ts";
import { readDictation, DICTATION_NOTE } from "../lib/dictation.ts";
import { PersonalFlow } from "../components/DataFlow.tsx";
import { BusyLabel } from "../components/Loading.tsx";
import { AuthorizationOverview } from "../components/AuthorizationOverview.tsx";
import { contentCheckLine, CONTENT_PANEL_NOTE, contentSourceLine, CONTENT_CHECK_FAILED, contentStaleLine } from "../lib/content-labels.ts";

/**
 * “数据去向”（第 48 批重做；第 49 批对照表；第 51 批再重做信息架构）：回答“东西在哪、经过谁、留下什么”，可打印给客户。
 * 第 51 批（第 49 批的对照表有 21 格、12 格是“—”，读者要在表里横竖找；结论被埋在格子里）：
 * - 先三句要点（案卷只在这台电脑 / 发出前换成代号 / 中转不留内容；第 74 批起团队空间写“只有我的事项只在这台电脑”与团队共享事项的加密同步，
 *   lib/ai-notice.ts residencyPoint），读一行就知道结论；
 * - 再一张“去向图”：以“律所内 | 律所外（云端）”为边界，三站（这台电脑 → 中软云端服务 → Kimi 模型）各写“留下什么”，
 *   站与站之间写“经过的是什么”；同一件事只说一遍，没有空格子；示例请求（本机现场生成、代号高亮）挂在图下，说明“换成代号”长什么样；
 * - 替换规则、其他联网功能、需要知道的局限、未启用的功能收成可展开的行（打印时全部展开）；
 * - “客户授权”是律师本人的设置，不是给客户看的披露，移到页底（不打印），见 AuthorizationSettings。
 * 口径与第 48、49 批逐条对应（替换范围、中软保存的字段、待签署的书面确认、识别会遗漏），只改组织方式。
 */
type Station = { kind: "local" | "relay" | "model"; icon: () => ReactNode; title: string; sub: string; groups: { label: string; tone: "keep" | "pass" | "meta" | "plain" | "warn"; items: { text: string; note?: string }[] }[] };
export function VisibilityTab({ gate, im, recovery, firm, syncOn }: { gate: any; im: any[]; recovery: any; firm: string | null; syncOn: boolean }) {
  const [example, setExample] = useState<{ sent: string; replaced: number } | null>(null);
  const [relayUsed, setRelayUsed] = useState(false);
  const [updatesOn, setUpdatesOn] = useState(false);
  const [contentOn, setContentOn] = useState(false);
  // 产品评分第二轮（13b）：团队空间里同事名单彼此可见的范围如实写（姓名、角色、是否已分配 AI 使用名额；不含邮箱、手机号）
  const ws = useWorkspace();
  const inTeam = ws.kind === "team";
  // 第 78 批（12-09 走查）：去向说明补上专业数据库与通用办公——授权条款已把它们列为次处理者，这一页原先只画了“这台电脑 → 中软 → Kimi 模型”
  const [platformDbs, setPlatformDbs] = useState<string[]>([]);
  // 使用统计随中软账号同步发出；没连中软账号的工作区不发
  const [viaCloud, setViaCloud] = useState(false);
  // 问题反馈（V57）：关掉以后，发过的仍在云端，直到本人要求删除——照样列出
  const [feedback, setFeedback] = useState(false);
  useEffect(() => {
    api.quotaStatus().then((q) => { setViaCloud(q.mode === "control_plane"); setPlatformDbs(q.mode === "control_plane" ? (q.research?.sources ?? []) : []); }).catch(() => setPlatformDbs([]));
  }, []);
  useEffect(() => {
    api.exampleRequest().then(setExample).catch(() => setExample(null));
    // 本机经中继收发过：律所关闭开关后，已保存在中软的密文仍在（复核 S11B-10）
    api.relayStatus().then((r) => setRelayUsed((r.matters ?? 0) > 0)).catch(() => setRelayUsed(false));
    updates.status().then((u) => setUpdatesOn(!!u?.enabled)).catch(() => setUpdatesOn(false));
    improveApi.state().then((s) => setFeedback(s.available && (s.active || s.sent + s.notes > 0))).catch(() => setFeedback(false));
    api.contentStatus().then((c) => setContentOn(!!c?.configured)).catch(() => setContentOn(false));
  }, []);
  // 打印给客户时，收起的说明全部展开（打印完恢复原样）
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let opened: HTMLDetailsElement[] = [];
    const before = () => {
      opened = [...(rootRef.current?.querySelectorAll("details.dfx-fold:not([open])") ?? [])] as HTMLDetailsElement[];
      opened.forEach((d) => (d.open = true));
    };
    const after = () => {
      opened.forEach((d) => (d.open = false));
      opened = [];
    };
    window.addEventListener("beforeprint", before);
    window.addEventListener("afterprint", after);
    return () => {
      window.removeEventListener("beforeprint", before);
      window.removeEventListener("afterprint", after);
    };
  }, []);
  // 第 11 批 S11：团队共享经中软共享中继（本所策略开启且已配置）
  const relayOn = !!gate?.relay_configured && !!gate?.share_relay_allowed;
  const relayStored = relayOn || (!!gate?.relay_configured && relayUsed);
  // 第 74 批（FX5，A·P1-2）：页首总述按空间如实写——团队空间（或本所开过团队共享）里团队共享事项会到同事电脑、中软保存加密副本
  const space = residencySpaceOf(ws.kind, ws.issuer, relayStored || syncOn);
  const keep = residencyPoint(space, "page", !relayStored && syncOn ? "folder" : "relay");
  const relayLine = relayPoint(space);
  // 去向图三站（口径同第 49 批对照表：替换了什么、哪些按原文、中软保存哪些字段、待签署的书面确认）
  const stations: Station[] = [
    {
      kind: "local",
      icon: Icon.device,
      title: "这台电脑",
      sub: "律所内 · 只有你能打开",
      groups: [{ label: "加密保存", tone: "keep", items: [{ text: "案卷原件与全部成果" }, { text: "代号与真实姓名的对照表" }, { text: "对话、问答与任务记录" }] }],
    },
    {
      kind: "relay",
      icon: Icon.shield,
      title: "中软云端服务",
      sub: "中软国际运营",
      groups: [
        { label: "只转发，不保存", tone: "pass", items: [{ text: "发给 AI 的任务内容与问答的问题", note: "已把姓名、证件号等换成代号" }, ...(gate?.search_configured ? [{ text: "联网检索的查询", note: "默认去掉当事人名称，转发给检索服务" }] : [])] },
        // 原句保留（第 44 批口径：用量单位就是 token，如实写出中软看得到的字段）
        { label: "保存（不含内容）", tone: "meta", items: [{ text: "账号与用量记录", note: "你的登录邮箱、姓名和登记的电脑，以及每次 AI 调用的用量（请求编号、模型、token 数、金额）；看不到内容" }, { text: "匿名事项编号、调用记录与律所规则" }] },
        { label: "待书面确认", tone: "warn", items: [{ text: "中软 MaaS 平台（向 Kimi 发起模型调用）是否留存内容、留多久" }] },
      ],
    },
    {
      kind: "model",
      icon: Icon.sparkle,
      title: "Kimi 模型",
      sub: "月之暗面",
      groups: [
        { label: "处理", tone: "plain", items: [{ text: "换成代号后的任务内容与问题", note: "生成回答后返回这台电脑" }] },
        { label: "书面确认", tone: "warn", items: [{ text: "与月之暗面“不用于训练、不保留”的书面确认：待签署" }, { text: "通用办公与平台数据库用到的托管智能体在哪里处理、是否出境：待书面确认。涉外或不许出境的材料，请先不要用这两项" }] },
      ],
    },
  ];
  // 其他会联网的功能（只列已启用的）：不经中软的直连，与经中软保存少量记录的
  const others: { name: string; line: string }[] = [
    { name: "本所订阅的专业数据库", line: "北大法宝、威科先行由你本人授权连接后，检索词由这台电脑直接发往该数据库，不经中软；只写一般性法律问题，不带当事人名称" },
    ...(platformDbs.length > 0 ? [{ name: "平台数据库", line: `${platformDbs.map((s) => RESEARCH_SOURCE_LABEL[s] ?? s).join("、")}：AI 要查时先出确认卡，你同意才发；只取法条原文的，可以选“本次任务都允许”；你在“数据库”页自己点“查询”，当场就发。查询经中软转给月之暗面托管的检索助手，再由它查对应数据库；发出的是企业名称、检索词、法条的名称条号，或你要核对的案号，不带事项编号与案卷文件，结果取回后删除托管会话` }] : []),
    { name: "通用办公（PPT、文档、表格等）", line: "不挂事项：要求与附件经中软转给月之暗面托管智能体，姓名不换成代号，请不要写入案件信息；云端会话在你结束或空闲 2 小时后删除，做好的文件加密存在这台电脑" },
    ...(gate?.fetch === "local" ? [{ name: "打开公开网页", line: "网址由这台电脑直接发往该网站，不经中软" }] : []),
    ...(im.length > 0 ? [{ name: "从聊天工具转文件", line: "文字与文件经所用的聊天平台（如企业微信）传递" }] : []),
    ...(syncOn ? [{ name: "团队共享", line: "经律所指定的共享文件夹同步（加密）" }] : []),
    ...(inTeam ? [{ name: "团队同事名单", line: TEAM_ROSTER_VISIBILITY_TEXT }] : []),
    // 第 74 批（D-320 / D-330）：负责人删除团队共享事项后 7 天内清除（原来写“保存到律所停止使用”）
    ...(relayStored ? [{ name: "团队事项的加密副本", line: `中软打不开，只看得到大小、时间和哪几台电脑参与；几个人一起改同一份文书时，还看得到谁在什么时候改过，这部分 14 天没人用就清。负责人删除事项后 7 天内清除，备份里的旧副本再过 14 天内清除${relayOn ? "" : "；本所已关闭这一项，已存的仍在"}` }] : []),
    // 第 10 批 S9：期限提醒交中软通知服务——中软只保存提醒时间与接收设备，内容加密
    ...(gate?.notify_configured ? [{ name: "电脑关机时的期限提醒", line: "中软只保存响铃时间和接收电脑，提醒内容加密；响过 7 天后删除" }] : []),
    ...(!viaCloud ? [] : [{ name: "使用统计", line: `${ACTIVITY_STATS_TEXT}${inTeam ? "；本所管理员只看得到全所合计，可以在控制台整体关闭" : ""}` }]),
    ...(feedback ? [{ name: "问题反馈", line: "你打开之后，每件做完的任务发一条：哪个技能、哪一版、哪一周、你把稿子改了多少（分五档）、哪一步出了哪类问题和次数（没出问题的也发）；不含案情、文件名、当事人和金额。另外补的一句话，由你看过将要发出的每个字再发。中软把姓名和律所名换成编号，不直接记名，但必要时能对回本人（要求删除时就靠它）；保存 13 个月，可以随时关掉、要求删除" }] : []),
    { name: "导出对外版时不带末页标识", line: "中软留一条记录：成员编号、电脑编号、时间、文件大小与文件的校验值；不含文件名、事项和正文，保存 400 天" },
    ...(readDictation() ? [{ name: "听写", line: DICTATION_NOTE }] : []),
    { name: "登录短信", line: "用手机号登录时，中软经短信服务商向这个号码发验证码" },
    ...(updatesOn ? [{ name: "检查更新", line: "中软保存访问记录（IP 与版本）" }] : []),
    // 复核 S8A-05：法规库与方法模板的在线更新也是一条出网（服务端看得到账号与设备）
    ...(contentOn ? [{ name: "法规库与技能更新", line: "中软保存下载记录（账号、设备、版本与时间；不含案件信息）" }] : []),
    // 开关关闭后已上传的包仍保存至 7 天：只要配置了支持服务就列出（复核 S9B-04⑤）
    ...(gate?.support_configured ? [{ name: "问题报告", line: "只在你主动发送时上传，不含案件内容，保存 7 天" }] : []),
  ];
  const limits: { name: string; line: string }[] = [
    { name: "识别会遗漏", line: "识别依靠规则与当事人名单，可能遗漏：没有识别出的姓名会按原文发出。每个任务的“数据去向”里可以逐条查看实际发出的内容。" },
    ...(gate?.search_configured ? [{ name: "联网检索", line: "默认去掉当事人名称再发出；含当事人名称的查询须经办律师逐条确认，确认后可按原文发出（保留机构当事人名称；已识别的自然人姓名与证件、账号不发出）。" }] : []),
    { name: "客户可以拒绝", line: "客户不希望使用云端 AI 的事项，律师可设为“客户要求不上云”：只在这台电脑上处理，不用云端 AI，也不联网查询。" },
    { name: "不经中软的情形", line: "使用律所自己的 Kimi 账号或律所自建 AI 的事项，不经过中软。" },
    // V16（审计第 24 条）：“加密保存的局限”整段在 管理 · 技术支持（给 IT）；律师版只留一句
    { name: "电脑账户", line: "加密的钥匙跟你这台电脑的登录账户绑定，请不要和别人共用电脑账户。" },
  ];
  const notEnabled = [
    ...(gate?.search_configured ? [] : ["联网检索"]),
    ...(platformDbs.length > 0 ? [] : ["平台数据库（企业、法条、类案、案号）"]),
    ...(im.length > 0 ? [] : ["从聊天工具转文件"]),
    ...(syncOn || relayOn ? [] : ["团队共享"]),
    ...(relayOn ? [] : ["同事之间同步（中软看不到内容）"]),
    ...(gate?.notify_configured ? [] : ["电脑关机时的期限提醒（现在只在这台电脑上提醒）"]),
    "云端事项",
    ...(recovery?.escrow ? [] : ["中软托管恢复"]),
  ];
  return (
    <div className="dfx dfm-page" ref={rootRef}>
      <div className="dfx-head">
        <div>
          <h2 className="h-section dfx-title">数据去向说明</h2>
          <div className="dfx-sub">
            {firm ? `${firm} · ` : ""}按本所当前设置生成 · {fmtDate(Date.now())}
          </div>
        </div>
        <button className="btn-ghost btn-sm no-print" onClick={() => window.print()}>
          打印或另存为 PDF
        </button>
      </div>

      {/* 三句要点：读一行就知道结论 */}
      <ul className="dfm-points" aria-label="要点">
        <li>
          <span className="dfm-point-ico dfm-tone-keep" aria-hidden="true">{Icon.lock()}</span>
          <b>{keep.title}</b>
          <span>{keep.body}</span>
        </li>
        <li>
          <span className="dfm-point-ico" aria-hidden="true">{Icon.eye()}</span>
          <b>发出前换成代号</b>
          <span>需要 AI 时，先把姓名、证件号、电话等换成代号，再发出去。</span>
        </li>
        <li>
          <span className="dfm-point-ico" aria-hidden="true">{Icon.shield()}</span>
          <b>{relayLine.title}</b>
          <span>{relayLine.body}</span>
        </li>
      </ul>

      <div className="dfx-folds">
      <details className="dfx-fold dfm-fold">
        <summary>
          <span className="dfx-fold-title">一次 AI 请求经过哪里</span>
          <span className="dfx-fold-sum">这台电脑 → 中软云端服务 → Kimi 模型，各处看得到什么、留下什么</span>
        </summary>
      {/* 去向图（律所内 | 律所外）。律师层其他地方统一说“Kimi Work 服务 / 客服”；这一页是给客户看的披露，按实际运营方写（v9.4 U1 #6） */}
      <section className="dfm" aria-label="一次 AI 请求经过哪里、各处留下什么">
        <div className="dfm-zones" aria-hidden="true">
          <span className="dfm-zone dfm-zone-in">律所内</span>
          <span className="dfm-zone dfm-zone-out">律所外 · 云端</span>
        </div>
        <ol className="dfm-map">
          {stations.map((st, i) => (
            <Fragment key={st.kind}>
              {i > 0 && (
                <li className="dfm-link" aria-hidden="true">
                  <span className="dfm-link-label">{i === 1 ? "换成代号后发出" : "只转发"}</span>
                  <span className="dfm-link-line" />
                </li>
              )}
              <li className={`dfm-station dfm-${st.kind}`}>
                <div className="dfm-station-head">
                  <span className="dfm-station-ico" aria-hidden="true">{st.icon()}</span>
                  <span>
                    <b className="dfm-station-title">{st.title}</b>
                    <small className="dfm-station-sub">{st.sub}</small>
                  </span>
                </div>
                {st.groups.map((g) => (
                  <div key={g.label} className={`dfm-group dfm-tone-${g.tone}`}>
                    <div className="dfm-group-label">{g.label}</div>
                    <ul>
                      {g.items.map((it) => (
                        <li key={it.text}>
                          {it.text}
                          {it.note && <small>{it.note}</small>}
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </li>
            </Fragment>
          ))}
        </ol>
        {/* 示例请求：本机现场生成（示例句子与人物均为虚构），代号高亮——“换成代号”长什么样 */}
        <div className="dfm-sample">
          <div className="dfm-sample-cap">
            一次 AI 请求实际发出的样子<span>（示例句子与人物均为虚构，由这台电脑现场生成）</span>
          </div>
          <div className="dfx-sample-text">{example ? sampleParts(example.sent).map((p, i) => (p.token ? <span key={i} className="dfx-token">{p.text}</span> : <span key={i}>{p.text}</span>)) : "—"}</div>
        </div>
      </section>
      </details>
        <PersonalFlow />
        <details className="dfx-fold">
          <summary>
            <span className="dfx-fold-title">发出前替换了什么</span>
            <span className="dfx-fold-sum">姓名、证件号、手机号、账号、住址换成代号；机构名称、案情、金额、日期按原文</span>
          </summary>
          <div className="dfx-fold-body">
            <dl className="dfx-rules">
              <div>
                <dt>换成代号</dt>
                <dd>自然人姓名、证件号、手机号、账号、住址</dd>
              </div>
              <div>
                <dt>按原文发送</dt>
                <dd>机构名称（含客户名称）、案情、金额、日期；可按事项开启“全部化名”，公司名称也换成代号</dd>
              </div>
            </dl>
          </div>
        </details>
        {others.length > 0 && (
          <details className="dfx-fold">
            <summary>
              <span className="dfx-fold-title">其他会联网的功能</span>
              <span className="dfx-fold-sum">{others.map((o) => o.name).join("、")}</span>
            </summary>
            <ul className="dfx-list dfx-fold-body">
              {others.map((o) => (
                <li key={o.name}>
                  <b>{o.name}</b>
                  <span>{o.line}</span>
                </li>
              ))}
            </ul>
          </details>
        )}
        <details className="dfx-fold">
          <summary>
            <span className="dfx-fold-title">需要知道的</span>
            <span className="dfx-fold-sum">{limits.map((o) => o.name).join("、")}</span>
          </summary>
          <ul className="dfx-list dfx-limits dfx-fold-body">
            {limits.map((o) => (
              <li key={o.name}>
                <b>{o.name}</b>
                <span>{o.line}</span>
              </li>
            ))}
          </ul>
        </details>
        <details className="dfx-fold">
          <summary>
            <span className="dfx-fold-title">未启用的功能</span>
            <span className="dfx-fold-sum">{notEnabled.length} 项</span>
          </summary>
          <ul className="plain-list muted dfx-fold-body">{notEnabled.map((x) => <li key={x}>{x}：未启用</li>)}</ul>
        </details>
      </div>
    </div>
  );
}

/** 示例请求按代号切段（〔类别 · 编号〕高亮）。 */
function sampleParts(text: string): { text: string; token: boolean }[] {
  return text.split(/(〔[^〕]{1,40}〕)/).filter(Boolean).map((t) => ({ text: t, token: /^〔[^〕]+〕$/.test(t) }));
}

/**
 * 客户授权的记录方式（第 51 批，D-216；取代第 48 批“开关一开，新建事项默认按委托合同条款记录”）。
 * 合规核验：律师点确认不等于客户授权；授权依据是每一份委托合同，不是律师的一次声明。所以：
 * - 每个事项第一次用 AI 时，在“开始前确认”里逐案记录依据类型与出处（委托合同条款 / 客户书面同意），并留下当时告知的次处理者清单版本；
 * - 这里只保存“常用的委托合同 AI 条款出处”，用来预填（一键确认），不会替任何事项自动记录。
 * 律师本人的设置，不打印给客户；修改记入审计。
 */
export function AuthorizationSettings() {
  const [state, setState] = useState<AiAuthorization | null>(null);
  const [ref, setRef] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    api
      .aiAuthorization()
      .then((a) => {
        setState(a);
        setRef(a.default_ref ?? "");
      })
      .catch(() => setState(null));
  }, []);
  if (!state) return null;
  const on = state.engagement_terms;
  const save = async (next: { engagement_terms?: boolean; default_ref?: string | null }) => {
    setBusy(true);
    setErr("");
    setSaved(false);
    try {
      const r = await api.setAiAuthorization(next);
      setState(r);
      setRef(r.default_ref ?? "");
      setSaved(true);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const dirty = ref.trim() !== (state.default_ref ?? "");
  const processors = state.subprocessors?.items ?? [];
  return (
    <section className="dfm-authz" aria-label="客户授权">
      <p className="dfm-authz-lead">
        每个事项第一次用 AI 时，“开始前确认”会请你记录这个案子的授权依据——委托合同里的 AI 条款，或客户的书面同意——并写明出处。记录随事项保存、写进事项日志；它是你核实过的依据，不代替客户本人的授权。
      </p>
      <div className="dfm-authz-card">
        <div className="dfm-authz-row">
          <div className="dfm-authz-main">
            <b>用常用条款预填</b>
            <span>你的委托合同模板已含 AI 辅助条款时打开：记录时预先选好“委托合同中的 AI 条款”并填好出处。只是预填——每个事项仍需你确认一次，不会替任何事项自动记录。</span>
          </div>
          <button role="switch" aria-checked={on} aria-label="用常用条款预填"className="switch" disabled={busy} onClick={() => void save({ engagement_terms: !on })} />
        </div>
        {on && (
          <label className="dfm-authz-ref">
            <span>常用的条款出处</span>
            <input value={ref} maxLength={200} placeholder="例如：委托代理合同（本所 2026 版）第 9 条“AI 辅助与次处理者”" onChange={(e) => setRef(e.target.value)} aria-label="常用的条款出处" />
            <button className="btn-ghost btn-sm" disabled={busy || !dirty} aria-busy={busy} onClick={() => void save({ default_ref: ref.trim() || null })}>
              <BusyLabel busy={busy} busyText="正在保存…">
                保存
              </BusyLabel>
            </button>
          </label>
        )}
        {processors.length > 0 && (
          <details className="dfx-fold">
            <summary>条款里要告诉客户的 {processors.length} 家接收方</summary>
            <ul className="dfm-authz-list">
              {processors.map((p) => <li key={p.name + p.role}><b>{p.name}</b> {p.role}</li>)}
            </ul>
            <p className="dfm-authz-meta">清单有变化时，已记录的事项会在下次用 AI 前请你重新确认。</p>
          </details>
        )}
        {state.updated_at && <div className="dfm-authz-meta">上次修改：{fmtTime(state.updated_at)}（已记入审计）{saved ? " · 已保存" : ""}</div>}
        {err && <div className="banner banner-red">{err}</div>}
      </div>
      {/* D-225：各事项授权记录的只读总览（律所合规检查用），可导出 */}
      <AuthorizationOverview />
    </section>
  );
}

/** 这台电脑能用的资料（ST-2；V16 IA-2：原“资料来源”页并入数据去向页底，不列“即将推出”；第 48 批改为一行一项的清单）。 */
export function SourcesTab({ gate, lawdb, im, onLawdbChanged }: { gate: any; lawdb: any; im: any[]; onLawdbChanged: () => void }) {
  const [content, setContent] = useState<ContentStatus | null>(null);
  const [checking, setChecking] = useState(false);
  const [results, setResults] = useState<ContentCheckResult[] | null>(null);
  const [checkFailed, setCheckFailed] = useState(false);
  // 第 77 批（D-377）：本所在云端开通的专业数据库（额度视图里带；取不到 = 不知道，不显示成“未开通”）
  const [research, setResearch] = useState<string[] | null>(null);
  useEffect(() => {
    api.contentStatus().then(setContent).catch(() => setContent(null));
    api
      .quotaStatus()
      .then((q) => setResearch(q.mode === "control_plane" && q.research ? q.research.sources : null))
      .catch(() => setResearch(null));
  }, []);
  const check = () => {
    setChecking(true);
    setCheckFailed(false);
    api
      .contentCheck()
      .then((r) => {
        setResults(r.results);
        setContent(r.status);
        if (r.results.some((x) => x.kind === "lawdb" && (x.outcome === "installed" || x.outcome === "reverted"))) onLawdbChanged();
      })
      // 失败时保留上次结果，另给一句提示（复核 S8B-03）
      .catch(() => setCheckFailed(true))
      .finally(() => setChecking(false));
  };
  const shown = (results ?? [content?.lawdb?.last_check, content?.skills?.last_check].filter(Boolean)) as ContentCheckResult[];
  const lines = shown.map((r) => contentCheckLine(r)).filter(Boolean) as string[];
  const lastAt = shown.map((r) => r.at).sort().at(-1) ?? null;
  const rows: { name: string; state: "可用" | "部分可用" | "未开通" | "不可用"; note: string; detail?: string; more?: string }[] = [
    {
      name: "离线法规库",
      state: lawdb?.error ? "不可用" : lawdb?.coverage?.level && lawdb.coverage.level !== "standard" ? "部分可用" : "可用",
      // 第 27 批（评审 U3-21）：“部分可用”首句直接写收录了多少、缺什么，不让律师去“版本”折叠里找
      note: lawdb?.error
        ? "法规库文件没有通过核对，已停用"
        : `${lawdb?.coverage?.level && lawdb.coverage.level !== "standard" ? `只收录 ${lawdb.coverage.laws ?? 0} 部法律法规、${lawdb.coverage.articles ?? 0} 条正文，不在库里的引用核对不了；` : ""}${content?.configured ? "法条核验在本机完成；法规库可在线更新（见下方）" : "法条核验在本机完成，不联网"}`,
      detail: lawdb?.error ? undefined : lawdb?.display,
    },
    { name: "Kimi AI", state: gate?.routes ? "可用" : "未开通", note: "一般事项可用；敏感事项须管理员放开并全部化名；客户要求不上云的事项不用" },
    // 第 26 批（评审 U2-39）：首层一句结论，完整规则放“了解更多”（口径不删）
    { name: "联网检索", state: gate?.search_configured ? "可用" : "未开通", note: "默认去掉当事人名称再查；要带名称查时逐条问你", more: "含当事人名称的查询须经办律师逐条确认，确认后可按原文发出（保留机构当事人名称；已识别的自然人姓名与证件、账号不发出）。" },
    { name: "公开网页", state: gate?.fetch === "local" ? "可用" : "未开通", note: `只打开公开官方站点与律所允许的网站（${gate?.fetch_allowlist_size ?? 0} 个），新网站要你确认` },
    // 第 77 批（D-374～D-377）：专业数据库（对应 Kimi Work 插件页的连接状态）——开通与数据源以云端控制台为准，云端没给这一段时不显示
    ...(research !== null
      ? [
          {
            name: "专业数据库（企业信息、法规与案例）",
            state: (research.length > 0 && gate?.search_configured ? "可用" : "未开通") as "可用" | "未开通",
            note:
              research.length > 0
                ? `本所已开通：${research.map((s) => RESEARCH_SOURCE_LABEL[s] ?? s).join("、")}。AI 要查时先出确认卡，由你同意（只取法条原文可以选本次任务都允许）；你自己在“数据库”页点“查询”就直接查。按次计入本所用量；结果只存在这台电脑的事项里`
                : "本所还没有开通：管理员可在云端控制台开通天眼查、华宇元典",
            more: "只查企业与机构（自然人不作为查询主体）；法规、案例检索词只写一般性法律问题，不带当事人名称；按案号查的，案号原样发出（凭案号能查到公开的当事人），要求隐去案号的事项不让查。查询经中软检索服务转给月之暗面托管智能体，由它调用官方数据库，不带事项编号、不带案卷文件，云端在你取回结果后即删除。结果是“待核实的外部记录”，不会自动成为已确认事实；“未检出”不等于没有风险。",
          },
        ]
      : []),
    // V16 IA-2：“案例与工商查询”“律所自有系统”两行“即将推出”不进设置；聊天工具未开通时整行不显示
    ...(im.length > 0 ? [{ name: "从聊天工具转文件（如企业微信）", state: "可用" as const, note: "所内试用版" }] : []),
  ];
  const tone = (s: string) => (s === "可用" ? "ok" : s === "不可用" ? "bad" : s === "部分可用" ? "warn" : "off");
  return (
    <section className="sources-sec no-print" id="sources" aria-labelledby="sec-sources">
      <h2 className="h-sub" id="sec-sources">这台电脑能用的资料</h2>
      <ul className="src-list">
        {rows.map((r) => (
          <li key={r.name} className="src-row">
            <span className={`src-dot src-${tone(r.state)}`} aria-hidden="true" />
            <div className="src-main">
              <div className="src-name">
                <b>{r.name}</b>
                <span className="src-state">{r.state}</span>
              </div>
              <div className="src-note">{r.note}</div>
              {r.more && (
                <details className="quiet-details">
                  <summary>了解更多</summary>
                  {r.more}
                </details>
              )}
              {r.detail && (
                <details className="quiet-details">
                  <summary>收录范围与更新</summary>
                  {r.detail}
                </details>
              )}
            </div>
          </li>
        ))}
      </ul>
      {content?.configured && (
        <div className="panel content-updates">
          <div className="content-updates-head">
            <b>在线更新</b>
            <span className="muted">{CONTENT_PANEL_NOTE}</span>
            <span className="spacer" />
            <button className="btn-ghost btn-sm" disabled={checking} onClick={check}>
              {checking ? "正在检查…" : "检查更新"}
            </button>
          </div>
          {[contentSourceLine("lawdb", content), contentSourceLine("skills", content)].filter(Boolean).map((l) => (
            <div key={l} className="content-line">
              {l}
            </div>
          ))}
          {lines.map((l) => (
            <div key={l} className="content-line muted">
              {l}
            </div>
          ))}
          {checkFailed && <div className="content-line muted">{CONTENT_CHECK_FAILED}</div>}
          {[contentStaleLine("lawdb", content, Date.now()), contentStaleLine("skills", content, Date.now())].filter(Boolean).map((l) => (
            <div key={l} className="content-line content-warn">
              {l}
            </div>
          ))}
          {lastAt && <div className="content-line muted">最近检查：{fmtTime(lastAt)}</div>}
        </div>
      )}
    </section>
  );
}
