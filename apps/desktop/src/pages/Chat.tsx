/**
 * 问答（无事项）（第 03 篇 §4.1、第 02 篇 §9.3 Chat 模式与 §12、第 04 篇 §5.3）：
 * 不读任何事项；问题经出站闸门令牌化，并做本人可见事项的当事人词典检查——命中当事人限制（L3b）事项的当事人即拦截，
 * 命中其他事项的当事人同样拦截并给出“到事项中处理”的链接（方案为“提示”，偏离 D-22）；服务端不持久化问答内容，历史只在本机。
 * 回答流式显示：发送后问题先显示出来，回答按内核推送的部分内容（chat.delta）逐步显示；完成后换成保存下来的记录（含引用核对）。
 * 中途中断或被拦截时丢弃半截回答，只显示“未能取得回答”。
 */
import { scrollBehavior } from "../lib/ui-prefs.ts";
import { useEffect, useRef, useState } from "react";
import { takeOver } from "../lib/handoff.ts";
import { api, KernelError, onKernelEvent, type ChatMessage, type ChatModelChoice } from "../api.ts";
import type { ComposerSubmission } from "@zr-legal/kimi-ui";
import { nav } from "../App.tsx";
import { Icon } from "../components/Icons.tsx";
import { useModelCatalog } from "../components/ModelPicker.tsx";
import { AskInput, type AskHandle } from "../components/AskInput.tsx";
import { CloudDownNotice, useCloudDown } from "../components/CloudNotice.tsx";
import { composerModels, modelChoices } from "../lib/model-choices.ts";
import { handleOf, pickByExt, trimTail } from "../lib/attach.ts";
import { Markdown } from "../components/Markdown.tsx";
import { HomeWordmark } from "../components/Brand.tsx";
import "../styles-chat-home.css";
import { OFFICE_GETS, OFFICE_MODE_ORDER } from "../lib/office-modes.ts";
import { QA_CITATION_KIND, qaCitationLine, type QaCitationsView } from "../lib/qa-citations.ts";
import { fmtTime, fmtWhen } from "../lib/labels.ts";
import { notifyDataChanged } from "../lib/events.ts";
import { chatWaitView, type ChatPhase, type ThinkingControl } from "../lib/chat-wait.ts";
import { failedNotice, noticeText } from "../lib/chat-notice.ts";
import { ensureAiNotice } from "../lib/ai-notice.ts";
import { Thinking, Working } from "../components/Activity.tsx";
import { LoadError } from "../components/Loading.tsx";
import { scopedKey } from "../lib/profile-scope.ts";
import { titleFrom } from "../lib/kb-page.ts";
import { saveToKb } from "../components/KbSave.tsx";

/**
 * 问答输入框下的常驻提示（D-225）：问答用于一般法律问题；具体案件在事项里发起（事项里才有该案的客户授权与令牌化规则）。
 * 第 72 批（D-303）：移到输入框外、框下居中一行，压成一句；细节在“了解更多”浮层里。
 */
export const CHAT_SCOPE_NOTE = "一般法律问题在这里问；涉及具体案件的材料与当事人，请在事项里发起";

/** 空白页的示例问题：都是不带当事人的一般法律问题。 */
const CHAT_TRIES = ["未实缴出资的股东转让股权后，还要承担出资责任吗？", "违约金约定过高，法院一般怎么调整？", "劳动合同到期不续签，要付经济补偿吗？"];

export function ChatPage({ conversationId }: { conversationId?: string | undefined }) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  /**
   * messages 属于哪个会话（第 51 批）：从侧栏点开旧对话时，在它的记录读回来之前不闪“新对话”欢迎页，
   * 也不把上一个对话的消息留在新地址下——显示对话骨架（延迟 160ms 出现，快的话一闪都没有）。
   */
  const [msgConv, setMsgConv] = useState<string | undefined>(conversationId === undefined ? undefined : "");
  /** 打开旧对话没读到：说清楚没读到并给重试（不显示成空对话）。 */
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [text, setText] = useState(() => (conversationId === undefined ? takeOver("chat") : ""));
  const [busy, setBusy] = useState(false);
  const [blocked, setBlocked] = useState<{ reason: string; message: string; matters?: { matter_id: string; title: string }[] } | null>(null);
  const [err, setErr] = useState("");
  /** 云端开了通用办公才给入口（与侧栏同一口径） */
  const [offices, setOffices] = useState(false);
  useEffect(() => void api.officeList().then((r) => setOffices(r.configured)).catch(() => undefined), []);
  /** 删除这个问答：先问一句再删（删除后找不回来）。 */
  const [askDelete, setAskDelete] = useState(false);
  // 第 71 批（区域 2）：删除挪进标题行右侧的“…”菜单（原先是正文上方一条黑色文字链，像提示条的一部分）
  const [menuOpen, setMenuOpen] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  /** 正在回答的问题与到目前为止的回答（流式）；conv 是发问时所在的会话（新问答为 undefined）。 */
  const [pending, setPending] = useState<{ question: string; draft: string; conv: string | undefined; startedAt: number; deep: boolean; control?: ThinkingControl | undefined; phase: ChatPhase; thoughtChars: number; thought: string; thoughtMs?: number } | null>(null);
  const streamRef = useRef<string | null>(null);
  // 评分第一轮 8-1：点示例问题后焦点进输入框（光标在末尾），回车即可发送或接着改
  const inputRef = useRef<AskHandle | null>(null);
  // 第 71 批第三轮：新问答在回答生成中就切到它的会话（侧栏选中）；每次发送只切一次
  const adoptedRef = useRef<string | null>(null);
  // 深度思考开关（第 48 批）：关＝快速回答（通常十几秒），开＝先充分思考再答（常要 1～3 分钟）；记在本机偏好，没记过按内核缺省
  const [deep, setDeep] = useState<boolean>(() => {
    try {
      const v = localStorage.getItem(scopedKey(DEEP_KEY));
      return v === "1";
    } catch {
      return false;
    }
  });
  const deepChosen = useRef<boolean>(false);
  useEffect(() => {
    try {
      deepChosen.current = localStorage.getItem(scopedKey(DEEP_KEY)) !== null;
    } catch {
      deepChosen.current = false;
    }
  }, []);
  const toggleDeep = () => {
    const next = !deep;
    deepChosen.current = true;
    setDeep(next);
    try {
      localStorage.setItem(scopedKey(DEEP_KEY), next ? "1" : "0");
    } catch {
      // 记不住只影响下次打开
    }
  };
  // 等待回答时每秒刷新一次已用时间
  const [now, setNow] = useState(() => Date.now());
  const waiting = pending !== null;
  useEffect(() => {
    if (!waiting) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [waiting]);
  // 问答模型（第 47 批，Kimi 输入框右下的模型选择）。第 72 批（D-299）：选项改读云端模型目录 models.list("qa")（与首页任务同一来源、
  // 不可用的置灰写原因），所选走 models.select("qa")——与内核 model_prefs 统一；本机旧的 kwl.chat.model 只作一次性迁移。
  // 旧内核没有目录时退回 chat.models（只为取“深度思考”缺省与兜底选项）。
  const [qaCatalog, setQaCatalog, retryQaCatalog] = useModelCatalog("qa");
  // 第 72 批第三轮：连不上云端时与首页同口径的一行提示（输入框上沿）
  const cloudDown = useCloudDown();
  const [legacyModels, setLegacyModels] = useState<ChatModelChoice[]>([]);
  useEffect(() => {
    void api
      .chatModels()
      .then((r) => {
        setLegacyModels(r.choices);
        // 律师没自己选过：开关跟内核缺省走
        if (!deepChosen.current && typeof r.default_deep === "boolean") setDeep(r.default_deep);
      })
      .catch(() => setLegacyModels([]));
  }, []);
  const migrated = useRef(false);
  useEffect(() => {
    if (!qaCatalog || migrated.current) return;
    migrated.current = true;
    let saved: string | null = null;
    try {
      saved = localStorage.getItem(scopedKey(MODEL_KEY));
      localStorage.removeItem(scopedKey(MODEL_KEY));
    } catch {
      saved = null;
    }
    if (saved && saved !== qaCatalog.selected && qaCatalog.models.some((m) => m.id === saved && m.available))
      void api.modelsSelect("qa", saved).then(() => setQaCatalog((v) => (v ? { ...v, selected: saved! } : v))).catch(() => {});
  }, [qaCatalog, setQaCatalog]);
  const models: { alias: string; label: string; thinking?: ChatModelChoice["thinking"] }[] = qaCatalog ? qaCatalog.models.map((m) => ({ alias: m.id, label: m.label, thinking: m.thinking })) : legacyModels;
  const route: string | null = qaCatalog ? qaCatalog.selected : (legacyModels.find((c) => c.default)?.alias ?? null);
  const [modelErr, setModelErr] = useState("");
  const chooseModel = (alias: string) => {
    setModelErr("");
    if (!qaCatalog) return;
    void api
      .modelsSelect("qa", alias)
      .then(() => setQaCatalog((v) => (v ? { ...v, selected: alias } : v)))
      .catch((e) => setModelErr((e as Error).message));
  };
  const convRef = useRef(conversationId);
  convRef.current = conversationId;
  const endRef = useRef<HTMLDivElement>(null);
  // 问答记录在侧栏 Chat 模式里（第 47 批，Kimi Work 同款）：发送、删除后通知侧栏刷新
  const loadList = async () => notifyDataChanged();
  useEffect(
    () =>
      onKernelEvent((m) => {
        // 第 71 批第三轮：推送带会话编号——新问答在生成中就进入自己的会话（侧栏选中、问题气泡写“刚刚”），回答到了照常接上
        const sid = streamRef.current;
        if ((m?.type === "chat.delta" || m?.type === "chat.progress") && sid && m.stream_id === sid && typeof m.conversation_id === "string" && adoptedRef.current !== sid) {
          adoptedRef.current = sid;
          const cid: string = m.conversation_id;
          setPending((p) => (p && !p.conv ? { ...p, conv: cid } : p));
          if (!convRef.current) {
            nav(`/chat/${cid}`);
            void loadList();
          }
        }
        if (m?.type === "chat.delta" && m.stream_id === streamRef.current && typeof m.text === "string") setPending((p) => (p ? { ...p, draft: m.text, phase: "writing", ...thoughtDone(p) } : p));
        // 回答进度（第 48 批）：思考中（带思考字数）/ 撰写中
        if (m?.type === "chat.progress" && m.stream_id === streamRef.current && (m.phase === "thinking" || m.phase === "writing")) {
          setPending((p) => (p ? { ...p, phase: m.phase, thoughtChars: Number.isSafeInteger(m.thought_chars) ? m.thought_chars : p.thoughtChars, ...(typeof m.thought === "string" ? { thought: m.thought } : {}), ...(m.phase === "writing" ? thoughtDone(p) : {}) } : p));
        }
      }),
    [],
  );
  useEffect(() => {
    setBlocked(null);
    setAskDelete(false);
    setLoadErr(null);
    // 换了会话：正在回答的那条只在它自己的会话里显示；切回来时接着显示（复核 Q5-06：原来清掉了，回答到了也不刷新）
    if (!conversationId) {
      setMessages([]);
      setMsgConv(undefined);
      return;
    }
    let live = true;
    api
      .chatGet(conversationId)
      .then((r) => {
        if (!live) return;
        setMessages(r.messages);
        setMsgConv(conversationId);
      })
      .catch((e) => live && setLoadErr((e as Error).message ?? ""));
    return () => {
      live = false;
    };
  }, [conversationId, reloadKey]);
  // 正在打开旧对话（记录还没读回来）：不显示欢迎页，也不显示别的对话的消息
  const opening = !!conversationId && msgConv !== conversationId && loadErr === null;
  useEffect(() => {
    // 新版 Chromium 的 scrollIntoView 返回 Promise：不能作为 effect 的返回值
    void endRef.current?.scrollIntoView({ behavior: scrollBehavior() });
  }, [messages, pending]);

  /** 话里有像人名、又没换成代号的词：没有发出，等律师说一句（V56 D-541） */
  const [namesAsk, setNamesAsk] = useState<{ values: string[]; again: string | ComposerSubmission } | null>(null);
  const send = async (again: string | ComposerSubmission, names?: { replace?: string[]; keep?: string[] }) => {
    const files = typeof again === "string" ? [] : again.attachments;
    const t = typeof again === "string" ? again.trim() : trimTail(again.text, files.map((f) => f.name));
    // 一次只问一个问题（复核 Q5-01：回车不看按钮是否灰着，回答生成中再回车会并发两问）
    if (!t || streamRef.current) return;
    // 第一次用 AI 时先给律师本人看数据去向告知（第 51 批；看过一次即不再出现）
    if (!(await ensureAiNotice(api.aiNotice, api.ackAiNotice))) return;
    /** 没发出去时正文与附件原样放回输入框 */
    const putBack = () => (typeof again === "string" ? setText(t) : inputRef.current?.restore(again.draft));
    const from = conversationId;
    const streamId = `qs_${crypto.randomUUID().replace(/-/g, "")}`;
    streamRef.current = streamId;
    setBusy(true);
    setErr("");
    setBlocked(null);
    setNamesAsk(null);
    setText("");
    setPending({ question: t, draft: "", conv: from, startedAt: Date.now(), deep, control: selectedModel?.thinking, phase: "waiting", thoughtChars: 0, thought: "" });
    const settle = () => {
      if (streamRef.current !== streamId) return false;
      streamRef.current = null;
      setPending(null);
      return true;
    };
    try {
      const r = await api.chatSendWithModel({ ...(from ? { conversation_id: from } : {}), text: t, stream_id: streamId, ...(names ? { names } : {}), ...(route ? { route } : {}), deep, ...(files.length > 0 ? { stage_ids: files.map((f) => f.fileId) } : {}) });
      // 等回答期间换了会话：不把结果放进别的会话；切回了这个会话的照常显示
      if (!settle() || (convRef.current !== from && convRef.current !== r.conversation_id)) {
        if (!r.blocked) void loadList();
        return;
      }
      if (r.names_ask?.length) {
        setNamesAsk({ values: r.names_ask, again });
        putBack();
      } else if (r.blocked) {
        setBlocked(r.blocked);
        putBack();
      } else {
        setMessages(r.messages);
        setMsgConv(r.conversation_id);
        if (r.conversation_id !== from) nav(`/chat/${r.conversation_id}`);
        void loadList();
      }
    } catch (e) {
      if (settle() && convRef.current === from) {
        setErr((e as Error).message);
        putBack();
      }
    } finally {
      setBusy(false);
    }
  };

  /** 说了怎么办之后，把刚才那句原样再发一次 */
  const resend = async (names: { replace?: string[]; keep?: string[] }) => {
    if (!namesAsk) return;
    if (typeof namesAsk.again !== "string") inputRef.current?.clear();
    await send(namesAsk.again, names);
  };

  /** 附件先在本机读一遍、核对当事人；是案件材料就不收，并指到那个事项 */
  const stage = async (blob: Blob, name: string) => {
    setErr("");
    setBlocked(null);
    try {
      const r = await api.chatStage(blob as File, await handleOf(blob), name);
      setFileNote([r.unread_pages > 0 ? `《${r.name}》有 ${r.unread_pages} 页没认出文字` : "", r.images > 0 ? `《${r.name}》里的 ${r.images} 张图片不会发出` : "", r.cut ? `《${r.name}》太长，只读了前 ${Math.round(r.chars / 10_000)} 万字` : ""].filter(Boolean).join("；"));
      return { fileId: r.stage_id, name: r.name, mediaType: "" };
    } catch (e) {
      const d = e instanceof KernelError ? (e.detail as { matters?: { matter_id: string; title: string }[] } | undefined) : undefined;
      if (d?.matters?.length) setBlocked({ reason: "matter_party", message: (e as Error).message, matters: d.matters });
      else setErr((e as Error).message);
      throw e;
    }
  };
  const [fileNote, setFileNote] = useState("");

  const remove = async () => {
    if (!conversationId) return;
    try {
      await api.chatDelete(conversationId);
      setAskDelete(false);
      await loadList();
      nav("/chat");
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const answeringHere = !!pending && pending.conv === conversationId;
  /** 停止生成（第 71 批第三轮）：内核中止上游并保存已生成的部分（标“已停止”），chat.send 随即返回。 */
  const stop = () => {
    const id = streamRef.current;
    if (id) void api.chatStop(id).catch(() => {});
  };
  // 生成中按 Esc 停止（输入框外也行）
  useEffect(() => {
    if (!busy) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.isComposing) stop();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy]);

  // 当前所选（或缺省）模型：深度思考开关的说明与显示取决于它（第 49 批）
  const selectedModel = models.find((c) => c.alias === route) ?? null;
  const kimi = composerModels(qaCatalog ? modelChoices(qaCatalog) : legacyModels.map((c) => ({ id: c.alias, label: c.label, description: c.note, available: true, isDefault: c.default })), qaCatalog?.problem ? { text: qaCatalog.problem.text, onRetry: retryQaCatalog } : null);
  const thinkingOf = (id: string) => models.find((m) => m.alias === id)?.thinking ?? "none";
  const blank = messages.length === 0 && !pending && !opening && loadErr === null;
  return (
    <div className={`chat${blank ? " chat-blank" : ""}`}>
      <main className="chat-main">
        {/* 问答记录只在这台电脑上，留存到你删除（驻留面第 27 类）。第 71 批（区域 2）：删除收进右上角“…”菜单、红字、二次确认 */}
        {conversationId && !answeringHere && (
          <div className="chat-tools">
            {askDelete ? (
              <span className="chat-del-confirm" role="alertdialog" aria-label="确认删除这个问答">
                删除后找不回来。
                <button className="btn-ghost btn-sm btn-danger-text" onClick={() => void remove()}>删除</button>
                <button className="btn-ghost btn-sm" onClick={() => setAskDelete(false)}>取消</button>
              </span>
            ) : (
              <span className="chat-menu-wrap">
                <button className="icon-btn chat-menu-btn" aria-label="更多操作" aria-expanded={menuOpen} title="更多操作" onClick={() => setMenuOpen((v) => !v)}>
                  <Icon.more />
                </button>
                {menuOpen && (
                  <span className="chat-menu" role="menu">
                    <button role="menuitem" className="chat-menu-danger" onClick={() => { setMenuOpen(false); setAskDelete(true); }}>
                      删除这个问答…
                    </button>
                  </span>
                )}
              </span>
            )}
          </div>
        )}
        <div className="chat-messages">
          {opening && <ChatSkeleton />}
          {loadErr !== null && <LoadError what="这个对话的记录" message={loadErr} onRetry={() => setReloadKey((k) => k + 1)} />}
          {!opening && loadErr === null && messages.length === 0 && !blocked && !(pending && pending.conv === conversationId) && (
            <HomeWordmark chat />
          )}
          {!opening && messages.map((m, i) => {
            // 第 71 批（区域 2）：回答下方常驻“复制 / 重新回答”（重新回答 = 把上一问再问一次，新回答接在后面；只在最后一条回答上）
            const isLast = i === messages.length - 1;
            const prevQ = m.role === "assistant" || m.role === "notice" ? [...messages.slice(0, i)].reverse().find((x) => x.role === "user")?.text : undefined;
            // 没取得回答：给“再试一次”，不用律师重打一遍问题（UI 评审第 13 条）
            const failed = m.role === "notice" && failedNotice(m.text);
            return (
              <div key={m.message_id} className={`msg msg-${m.role}`}>
                {m.thinking && <Thinking text={m.thinking.text} durationMs={m.thinking.ms} />}
                {m.role === "assistant" ? <Markdown text={m.text} /> : <div className="msg-text">{m.role === "notice" ? noticeText(m.text) : m.text}</div>}
                {m.attachments && m.attachments.length > 0 && (
                  <div className="office-turn-atts">
                    {m.attachments.map((a) => (
                      <span key={a.name} className="office-att office-att-static" title={`读了约 ${a.chars.toLocaleString()} 字`}>
                        <Icon.file />
                        <span className="office-att-name">{a.name}</span>
                      </span>
                    ))}
                  </div>
                )}
                {m.citations && <CitationCheck c={m.citations} />}
                <div className="msg-meta">
                  <span title={fmtTime(m.created_at)}>
                    {m.role === "assistant" && m.route_label ? `${m.route_label} · ` : ""}
                    {fmtWhen(m.created_at)}
                  </span>
                  {m.stopped && <span className="msg-stopped">已停止</span>}
                  {failed && isLast && prevQ && (
                    <span className="msg-actions">
                      <button type="button" className="msg-act" disabled={busy} onClick={() => void send(prevQ)}>
                        再试一次
                      </button>
                    </span>
                  )}
                  {m.role === "assistant" && (
                    <span className="msg-actions">
                      <button
                        type="button"
                        className="msg-act"
                        onClick={() => {
                          void navigator.clipboard?.writeText(m.text).then(() => {
                            setCopied(m.message_id);
                            setTimeout(() => setCopied((c) => (c === m.message_id ? null : c)), 1500);
                          });
                        }}
                      >
                        {copied === m.message_id ? "已复制" : "复制"}
                      </button>
                      <button type="button" className="msg-act" title="删改后存成一条知识，以后查、以后带进任务" onClick={() => saveToKb({ source: { answer: true }, title: titleFrom(prevQ ?? ""), body: m.text })}>
                        存进知识库
                      </button>
                      {isLast && prevQ && (
                        <button type="button" className="msg-act" disabled={busy} title="把上一问再问一次，新回答接在后面" onClick={() => void send(prevQ)}>
                          重新回答
                        </button>
                      )}
                    </span>
                  )}
                </div>
              </div>
            );
          })}
          {pending && pending.conv === conversationId && (
            <>
              {/* 切走再切回来时问题已从本机记录载入：不再重复显示 */}
              {(opening || messages.at(-1)?.role !== "user") && (
                <div className="msg msg-user">
                  <div className="msg-text">{pending.question}</div>
                  <div className="msg-meta">刚刚</div>
                </div>
              )}
              {/* 逐字出现时最后一个字后面一根闪动的光标（第 71 批第三轮：跟在字后，不另起一行；样式表 .is-streaming） */}
              <div className={`msg msg-assistant${pending.draft ? " is-streaming" : ""}`} aria-live="polite" aria-busy="true">
                <Thinking text={pending.thought} streaming={!pending.draft && pending.phase === "thinking"} startedAt={new Date(pending.startedAt).toISOString()} {...(pending.thoughtMs === undefined ? {} : { durationMs: pending.thoughtMs })} />
                {pending.draft && <Markdown text={pending.draft} />}
                <ChatWait pending={pending} now={now} />
              </div>
            </>
          )}
          {blocked && (
            <div className={`banner ${blocked.reason === "l3b_party" ? "banner-red" : "banner-orange"}`}>
              {blocked.message}
              {blocked.matters && blocked.matters.length > 0 && (
                <div className="banner-actions">
                  {blocked.matters.map((m) => (
                    <button key={m.matter_id} className="btn-link" onClick={() => nav(`/matter/${m.matter_id}`)}>到事项「{m.title}」中处理</button>
                  ))}
                </div>
              )}
            </div>
          )}
          {namesAsk && (
            <div className="banner banner-orange" role="alert">
              {namesAsk.values.map((v) => `“${v}”`).join("、")}像是人名，还没换成代号，这句话没有发出。
              <div className="banner-actions">
                <button className="btn-primary btn-sm" onClick={() => void resend({ replace: namesAsk.values })}>换成代号再发</button>
                <button className="btn-ghost btn-sm" onClick={() => void resend({ keep: namesAsk.values })}>不是人名，照原文发</button>
              </div>
            </div>
          )}
          {err && <div className="banner banner-red">{err}</div>}
          <div ref={endRef} />
        </div>
        <div className="chat-composer-wrap">
          {cloudDown && (
            <div className="composer-notice">
              <CloudDownNotice what="问答记录照常可看" />
            </div>
          )}
          <AskInput
            key={conversationId ?? "new"}
            scopeKey={`chat:${conversationId ?? "new"}`}
            handle={inputRef}
            autoFocus
            value={text}
            onChange={setText}
            placeholder="输入法律问题，例如：股东未经其他股东同意对外转让股权，合同是否有效？"
            running={busy}
            onStop={stop}
            models={kimi.models.map((m) => ({ ...m, ...(thinkingOf(m.id) === "none" ? {} : { thinking: "toggle" as const }) }))}
            modelOptions={kimi.options}
            onModelOption={(id) => id === "retry" && retryQaCatalog()}
            modelId={route ?? kimi.models[0]?.id ?? ""}
            onModel={chooseModel}
            effort={deep ? "on" : "off"}
            onEffort={(v) => (v !== "off") !== deep && toggleDeep()}
            filesEntry={{ name: "文件", desc: "Word、PDF、Excel、PPT、文本，不放案件材料" }}
            pickFiles={() => pickByExt(CHAT_FILES)}
            upload={stage}
            onAttachments={(ids) => ids.length === 0 && setFileNote("")}
            onNotify={(n) => n.severity === "error" && setErr([n.title, n.message].filter(Boolean).join("："))}
            onSubmit={(s) => {
              if (busy) return;
              setText("");
              void send(s);
            }}
            footer={fileNote ? <p className="composer-note">{fileNote}</p> : null}
          />
          {modelErr && <p className="composer-foot" role="alert">{modelErr}</p>}
          {blank && (
            <div className="chat-starters">
              {offices && (
                <div className="chat-modes" role="group" aria-label="做一份办公材料">
                  {OFFICE_MODE_ORDER.map((m) => (
                    <button key={m} type="button" className="chat-mode" title={`${OFFICE_GETS[m].gets}（不挂事项）`} onClick={() => nav(`/office/new/${m}`)}>
                      <span aria-hidden="true">{Icon[OFFICE_GETS[m].icon]()}</span>
                      {OFFICE_GETS[m].label}
                    </button>
                  ))}
                </div>
              )}
              <div className="chat-tries">
                <span>试试：</span>
                {CHAT_TRIES.map((q) => (
                  <button
                    key={q}
                    type="button"
                    className="chat-try"
                    onClick={() => {
                      setText(q);
                      requestAnimationFrame(() => inputRef.current?.focus());
                    }}
                  >
                    {q}
                  </button>
                ))}
              </div>
            </div>
          )}
          {/* D-225：问答不绑定事项、不查客户授权——常驻说明适用范围（框外一行），细节在“了解更多”浮层 */}
          <ChatScopeNote />
        </div>
      </main>
    </div>
  );
}

/** 适用范围一行 + “了解更多”浮层（第 72 批，D-303）：浮层点外面或 Esc 关闭。 */
function ChatScopeNote() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  return (
    <p className="composer-foot chat-scope-note" ref={ref}>
      <span>{CHAT_SCOPE_NOTE}</span>
      <button type="button" className="btn-link" aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen((o) => !o)}>
        了解更多
      </button>
      {open && (
        <span className="popover scope-pop" role="dialog" aria-label="问答怎么处理你的问题">
          <span className="scope-p">发送前，问题里能识别的姓名、证件号、账号、联系方式会换成代号（识别依靠规则与名单，可能有遗漏），并与你的事项当事人名单比对：涉及“客户要求不上云”事项的当事人会被拦下。问答不读取事项材料。问题经 Kimi Work 的安全通道发给 Kimi 模型；问答记录只保存在这台电脑上。</span>
          {/* 内容安全说明（D-142，10-23 拍板接受“先显示后撤回”） */}
          <span className="scope-p">回答边生成边显示；如果被内容安全规则拦下，已经显示的部分会撤回，改为“未能取得回答”，这次回答不保存。</span>
        </span>
      )}
    </p>
  );
}

/** 问答能读的文件；图片里的字核对不了当事人，先不收 */
const CHAT_FILES = ["docx", "pdf", "xlsx", "pptx", "txt", "md", "csv"];
const MODEL_KEY = "kwl.chat.model";
const DEEP_KEY = "kwl.chat.deep";

/** 开始写正文了：思考到此为止，记下想了多久（只记第一次）。 */
const thoughtDone = (p: { startedAt: number; thought: string; thoughtMs?: number }): { thoughtMs?: number } => (p.thought && p.thoughtMs === undefined ? { thoughtMs: Date.now() - p.startedAt } : {});

/** 等回答时的状态：原厂的处理中动效 + 现在在做什么 + 已用时间；想得久了补一句说明。停止在输入框右侧（第 71 批）。 */
function ChatWait({ pending, now }: { pending: { draft: string; startedAt: number; deep: boolean; control?: ThinkingControl | undefined; phase: ChatPhase; thoughtChars: number }; now: number }) {
  const phase: ChatPhase = pending.draft ? "writing" : pending.phase;
  const v = chatWaitView({ deep: pending.deep, phase, elapsedMs: Math.max(0, now - pending.startedAt), thoughtChars: pending.thoughtChars, control: pending.control });
  return <Working label={v.title} since={pending.startedAt} hint={v.hint} />;
}

/** 打开旧对话时的占位：一问一答两组气泡形状（第 51 批），读屏念“正在载入对话”。 */
function ChatSkeleton() {
  return (
    <div className="kwl-skel chat-skel" role="status" aria-label="正在载入对话">
      <span className="kwl-skel-line chat-skel-q" />
      <span className="kwl-skel-line chat-skel-a" />
      <span className="kwl-skel-line chat-skel-a2" />
      <span className="kwl-skel-line chat-skel-q chat-skel-q2" />
      <span className="kwl-skel-line chat-skel-a" />
    </div>
  );
}

/** 问答模型选择（真实可用：选项与校验都在内核，所选别名随问题发给网关计量）。 */
/** 回答下面的引用核对（B-6）：一行结论，点开逐条看。 */
function CitationCheck({ c }: { c: QaCitationsView }) {
  const line = qaCitationLine(c);
  return (
    <details className={`msg-cite msg-cite-${line.tone}`}>
      <summary>{line.text}</summary>
      <ul>
        {c.items.map((i, n) => (
          <li key={n}>
            <span className="mono">{i.raw}</span> · {i.partial ? "核到（只核到条号）" : QA_CITATION_KIND[i.kind]}
            {i.reason && (i.kind !== "ok" || i.partial) ? `：${i.reason}` : ""}
          </li>
        ))}
      </ul>
    </details>
  );
}
