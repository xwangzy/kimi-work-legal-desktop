/**
 * 任务输入框（V56：直接用 Kimi Code Desktop 的原厂输入框，@zr-legal/kimi-ui）。
 * 原厂部分：正文编辑、「＋」菜单、附件条与上传态、「/」选方法、「@」引用材料、运行方式菜单、模型菜单、发送与停止。
 * 本文件只做法律业务的接线：附件进哪个事项、方法与材料从哪来、没选事项时问一句归属；
 * 输入框下方的托盘（事项、材料、我方立场）由我们画，放在原厂“选择项目”的位置。
 */
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from "react";
import { forgetDrafts, type ComposerHandle, type ComposerSubmission } from "@zr-legal/kimi-ui";
import { api, type Matter, type MaterialFile, type MaterialImportResult, type RunPolicyView } from "../api.ts";
import { AskInput } from "./AskInput.tsx";
import { MaterialPicker } from "./MaterialPicker.tsx";
import { RolePills, type MaterialRole } from "./Select.tsx";
import type { ModelCatalogProblem, ModelChoice } from "./ModelPicker.tsx";
import { nav } from "../App.tsx";
import { Icon } from "./Icons.tsx";
import { AutoLimits, type ModeChoice } from "./ModeSelector.tsx";
import { BusyLabel } from "./Loading.tsx";
import { MatterMenu } from "./MatterMenu.tsx";
import { MatterPlace } from "./MatterPlace.tsx";
import { SourcesChip, SourcesPanel, useSources } from "./SourcesChip.tsx";
import { MatterMarkBadge } from "./TeamMatter.tsx";
import { useWorkspace } from "./WorkspaceSwitch.tsx";
import { attachToMatter, pickForComposer, realFile } from "../lib/attach.ts";
import { clipTitle, stanceLabel } from "../lib/labels.ts";
import { SCENARIOS, type ScenarioCard } from "../lib/scenarios.ts";
import { METHOD_SKILLS, withoutSkill } from "../lib/method-skills.ts";
import { modeKey, modeOptions } from "../lib/mode-options.ts";
import { composerModels } from "../lib/model-choices.ts";
import { matterMark, VIEW_ONLY_WHY, viewOnly } from "../lib/team-matters.ts";
import { bindDismiss } from "../lib/dismiss.ts";
import { handOver } from "../lib/handoff.ts";
import { COMPOSER_DONE } from "../lib/events.ts";
import "../styles-composer.css";

export interface ComposerValue {
  goal: string;
  scenario: string;
  documentIds: string[];
  choice: ModeChoice;
  /** 整理案卷的“已知争点”（B-5）：交给争点矩阵框架。 */
  issues?: string[];
  /** 任务说明里属于开始面板自带的固定话（卡片模板原文）：不算律师说的，写回事项时不收（V56）。 */
  cardText?: string;
}

const byId = new Map(SCENARIOS.map((c) => [c.id, c] as const));
const NO_DOCS: string[] = [];

/** 一份附件：原文件留着，换了事项要能重新存进新事项 */
interface Attached {
  file: MaterialFile;
  name: string;
  /** 已存进哪些事项 → 在那个事项里的材料编号（压缩包会有多份） */
  saved: Map<string, string[]>;
}

/** 草稿里的附件跟着草稿走：离开首页再回来，输入框里的附件还在，原文件也要还找得到。只在内存里。 */
const attached = new Map<string, Attached>();
/** 换账号、退出登录：草稿与附件一并忘掉 */
export function forgetComposer(): void {
  forgetDrafts();
  attached.clear();
}

export function Composer(props: {
  /** 草稿归属：首页一份，每个事项一份，互不串。 */
  scopeKey: string;
  matters?: Matter[];
  matterId: string | null;
  onMatterChange?: (id: string | null) => void;
  /** 事项页内的输入框（没有 matters）：托盘显示“本事项”与我方立场。 */
  stance?: string | null;
  /** 新建事项（完整弹窗）。从“放进哪个事项”的“更多设置”进来时带已填的三项与 then：建好后把事项交回来，接着发起。 */
  onNewMatter?: (opts?: { initial?: { title: string; stance: string; confidentiality: string; scope?: "personal" | "team"; members?: string[] }; then?: (m: Matter) => void }) => void;
  /**
   * 没选事项也能按发送（D-301）：在事项芯片处问“放进哪个事项？”。选好后先调用它（让页面换到这个事项），再照常 onSubmit。
   * 不传时（事项页）必须已有事项。
   */
  onPlace?: (m: Matter, created: boolean) => void;
  documents: { document_version_id: string; filename: string }[];
  policy: RunPolicyView | null | undefined;
  value: ComposerValue;
  onChange: (v: ComposerValue) => void;
  /** 没选事项就发送时先问一声：用不着事项的（通用办公、随口一问）另走；其余调 go 选事项。 */
  onBeforePlace?: (text: string, go: () => void) => void;
  /** 材料弹层里逐份导入（与开始面板、事项页、追问同一个 MaterialPicker）。 */
  importOne?: (file: MaterialFile) => Promise<MaterialImportResult>;
  /** 一批导入完：刷新材料列表。 */
  onImported?: () => void;
  /** 勾选 / 取消一份材料（函数式更新，逐份自动勾上不丢）。 */
  onToggleDoc: (documentVersionId: string, on: boolean) => void;
  /** 附件被律师选作“某份成果的新版本”：去成果页。 */
  onGo?: (path: string) => void;
  /** 任务模型（云端模型目录；不传时只显示“K3”）。 */
  models?: ModelChoice[];
  model?: string | null;
  onModelChange?: (id: string) => void;
  /** 任务模型目录没有更新成功时的说明与重试。 */
  modelProblem?: ModelCatalogProblem | null;
  /** 交出去：正文、这次读哪些材料都已定好。placed = 这次发送时就地选定 / 新建的事项。 */
  onSubmit: (v: ComposerValue, placed?: Matter) => void;
  busy?: boolean;
  busyText?: string;
  placeholder?: string;
  /** 打开时把光标放进输入框（事项页点“发起任务”后展开）。 */
  autoFocus?: boolean;
  /** 在“/”或“＋ → 方法”里选了一个法律方法：发送时打开它的开始面板，带上已写的话。 */
  onPickScenario: (card: ScenarioCard, v: ComposerValue) => void;
  /** 输入框上方的提示条；没有要提示的事时不传。 */
  notice?: ReactNode;
}) {
  const { value, onChange } = props;
  const latest = useRef(props);
  latest.current = props;
  const [menu, setMenu] = useState<"material" | "matter" | "place" | "auto" | "sources" | null>(null);
  const sources = useSources();
  const [handle, setHandle] = useState<ComposerHandle | null>(null);
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null);
  const [saving, setSaving] = useState(false);
  /** 弹层里刚改过的用途（保存失败即撤回）。 */
  const [roles, setRoles] = useState<Record<string, MaterialRole | null>>({});
  const pickInPop = useRef<(() => void) | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const chip = useRef<HTMLButtonElement>(null);
  /** 还留在输入框里的附件 */
  const present = useRef<string[]>([]);
  /** 问归属、新建事项期间先收着的这次提交 */
  const waiting = useRef<ComposerSubmission | null>(null);

  useEffect(() => box.current?.querySelector(".composer-attach")?.setAttribute("data-tour", "composer-add"), [handle]);
  // ⌘ / Ctrl + N（新建任务）：把光标放进输入框
  useEffect(() => {
    const focus = () => handle?.focus();
    const done = () => latest.current.onChange({ ...latest.current.value, goal: "" });
    window.addEventListener("kwl:focus-composer", focus);
    window.addEventListener(COMPOSER_DONE, done);
    return () => {
      window.removeEventListener("kwl:focus-composer", focus);
      window.removeEventListener(COMPOSER_DONE, done);
    };
  }, [handle]);
  // 托盘弹层：点外面或按 Esc 收起
  useEffect(() => {
    if (!menu) return;
    return bindDismiss(document, (t) => !box.current || box.current.contains(t as Node), () => setMenu(null));
  }, [menu]);

  const matter = props.matters?.find((m) => m.matter_id === props.matterId) ?? null;
  const wsKind = useWorkspace().kind;
  const canPlace = !!props.onPlace && !!props.matters;
  const choice = value.choice;
  const modes = useMemo(() => modeOptions(props.policy?.allowed_modes ?? ["manual", "default"]), [props.policy]);
  const { models, options } = useMemo(() => composerModels(props.models, props.modelProblem), [props.models, props.modelProblem]);

  /** 把一份附件存进事项；返回它在这个事项里的材料编号。 */
  const save = useCallback(async (a: Attached, mid: string): Promise<string[]> => {
    const had = a.saved.get(mid);
    if (had) return had;
    const r = await attachToMatter(mid, a.file);
    if (r.go) latest.current.onGo?.(r.go);
    if (r.fails.length > 0) setNote({ text: r.fails.join("\n"), bad: true });
    else if (r.notes.length > 0) setNote({ text: r.notes.join("\n"), bad: false });
    if (r.documentIds.length === 0) throw new Error(r.fails[0] ?? "这份文件没有加进材料");
    a.saved.set(mid, r.documentIds);
    for (const id of r.documentIds) latest.current.onToggleDoc(id, true);
    latest.current.onImported?.();
    return r.documentIds;
  }, []);
  const upload = useCallback(
    async (blob: Blob, name: string) => {
      const a: Attached = { file: realFile(blob as File), name, saved: new Map() };
      const mid = latest.current.matterId;
      // 没选事项：先留在输入框里，发送时问放进哪个事项再存（材料必须有归属，D-203）
      if (mid) await save(a, mid);
      const fileId = `att-${crypto.randomUUID()}`;
      attached.set(fileId, a);
      return { fileId, name, mediaType: blob.type };
    },
    [save],
  );
  const tick = (ids: readonly string[]) => {
    const mid = latest.current.matterId;
    if (mid) for (const x of ids) for (const d of attached.get(x)?.saved.get(mid) ?? NO_DOCS) latest.current.onToggleDoc(d, true);
  };
  // 在输入框里删掉附件 = 这次不读它（文件仍留在事项材料里）
  const onAttachments = useCallback((ids: string[]) => {
    for (const gone of present.current.filter((x) => !ids.includes(x))) {
      const mid = latest.current.matterId;
      for (const d of (mid && attached.get(gone)?.saved.get(mid)) || NO_DOCS) latest.current.onToggleDoc(d, false);
    }
    const back = ids.filter((x) => !present.current.includes(x));
    present.current = ids;
    tick(back);
  }, []);
  // 离开再回来时附件由草稿恢复：已存进这个事项的那几份重新勾上，“只读几份”与输入框里看到的一致
  useEffect(() => tick(present.current), [props.matterId]);

  const settle = useCallback(
    async (s: ComposerSubmission, mid: string, placed?: Matter) => {
      const p = latest.current;
      const ids = new Set([...(placed ? NO_DOCS : p.value.documentIds), ...s.mentionedDocumentIds]);
      const files = s.attachments.map((a) => attached.get(a.fileId)).filter((a): a is Attached => !!a);
      if (files.length < s.attachments.length) return setNote({ text: "有附件已经读不到了，请在输入框里删掉它，重新选一次文件。", bad: true });
      setNote(null);
      if (files.some((a) => !a.saved.has(mid))) setSaving(true);
      try {
        for (const a of files) for (const d of await save(a, mid)) ids.add(d);
      } catch {
        // 原因已经写在输入框下面；正文和附件都还在，改好再发
        return;
      } finally {
        setSaving(false);
      }
      const v: ComposerValue = { ...p.value, goal: s.text, documentIds: [...ids] };
      const card = byId.get(s.skillIds[0] ?? "");
      if (card) p.onPickScenario(card, { ...v, goal: withoutSkill(s.text, card.title) });
      else p.onSubmit(v, placed);
    },
    [save],
  );
  const submit = useCallback(
    (s: ComposerSubmission) => {
      const p = latest.current;
      if (p.busy) return;
      if (p.matterId) return void settle(s, p.matterId);
      if (!p.onPlace || !p.matters) return;
      waiting.current = s;
      const go = () => setMenu("place");
      // 带了文件或点了方法的，一定是要在事项里办
      if (p.onBeforePlace && s.attachments.length === 0 && s.skillIds.length === 0) p.onBeforePlace(s.text.trim(), go);
      else go();
    },
    [settle],
  );
  const place = (m: Matter, created: boolean) => {
    const s = waiting.current;
    waiting.current = null;
    setMenu(null);
    latest.current.onPlace?.(m, created);
    if (s) void settle(s, m.matter_id, m);
  };

  const searchFiles = useCallback(async (q: string) => {
    const want = q.trim().toLowerCase();
    return latest.current.documents.filter((d) => !want || d.filename.toLowerCase().includes(want)).slice(0, 50).map((d) => ({ path: `kwl-doc:${d.document_version_id}`, name: d.filename, kind: "file" as const }));
  }, []);
  // 拖进来的文件夹：原厂会当成代码目录，这里改成整夹存进事项
  const onDropCapture = (e: DragEvent) => {
    const dirs = Array.from(e.dataTransfer.items).some((i) => i.webkitGetAsEntry?.()?.isDirectory);
    if (!dirs) return;
    e.preventDefault();
    e.stopPropagation();
    handle?.addFiles(Array.from(e.dataTransfer.files));
  };

  const busy = !!props.busy || saving;
  const picked = value.documentIds.length;
  const tray = (
    <>
      <div className="composer-context">
        {props.matters ? (
          <button ref={chip} type="button" className={`ctx-matter${matter ? "" : " ctx-empty"}`} onClick={() => setMenu(menu === "matter" || menu === "place" ? null : "matter")} title={matter ? matter.title : "选择事项"} aria-haspopup="listbox" aria-expanded={menu === "matter"}>
            <Icon.folder /> {matter ? <span className="ctx-title">{clipTitle(matter.title)}</span> : "选择事项"}
            <MatterMarkBadge mark={matterMark(matter, wsKind)} /> <Icon.down />
          </button>
        ) : (
          <span className="ctx-matter ctx-static"><Icon.folder /> 事项：{props.matterId ? "本事项" : "未选择事项"}</span>
        )}
        {props.matterId && (
          <button type="button" className={`tray-btn${picked > 0 ? " on" : ""}`} title="这次读哪些材料（也可以在输入框里打 @）" onClick={() => setMenu(menu === "material" ? null : "material")} aria-haspopup="dialog" aria-expanded={menu === "material"}>
            <Icon.file /> {picked > 0 ? `只读 ${picked} 份材料` : props.documents.length > 0 ? `可读全部 ${props.documents.length} 份材料` : "还没有材料"}
          </button>
        )}
        {choice.mode === "auto" && props.policy && (
          <button type="button" className="tray-btn" onClick={() => setMenu(menu === "auto" ? null : "auto")} aria-haspopup="dialog" aria-expanded={menu === "auto"}>
            放手做：最多 {props.policy.budget.max_tool_calls} 步{choice.preauth.length > 0 ? `，已同意 ${choice.preauth.length} 项` : ""}
          </button>
        )}
        {sources && <SourcesChip rows={sources} open={menu === "sources"} onToggle={() => setMenu(menu === "sources" ? null : "sources")} />}
        <span className="spacer" />
        {busy ? <BusyLabel busy busyText={saving ? "正在把附件存进事项…" : (props.busyText ?? "正在发起…")}>{null}</BusyLabel> : (matter?.stance ?? props.stance) ? <span className="ctx-stance">我方：{stanceLabel(matter?.stance ?? props.stance)}</span> : null}
      </div>
      {viewOnly(matter) && <p className="composer-note" role="status">{VIEW_ONLY_WHY}</p>}
      {note && <p className={`composer-note${note.bad ? " bad" : ""}`} role={note.bad ? "alert" : "status"}>{note.text}</p>}
    </>
  );

  return (
    <div className="composer-shell" ref={box} data-tour="composer" onDropCapture={onDropCapture}>
      {props.notice && <div className="composer-notice">{props.notice}</div>}
      <AskInput
        handle={setHandle}
        autoFocus={props.autoFocus === true}
        value={value.goal}
        onChange={(goal) => latest.current.onChange({ ...latest.current.value, goal })}
        scopeKey={props.scopeKey}
        placeholder={props.placeholder ?? "说说要办的事，例如：审查这份股权转让协议，我方为受让方。@ 引用材料，/ 用技能"}
        submitDisabled={busy || menu === "place" || (!props.matterId && !canPlace) || viewOnly(matter)}
        sending={busy}
        mode={modeKey(choice)}
        modes={modes.map((o) => ({ id: o.key, icon: o.icon, label: o.short, desc: o.hint }))}
        onMode={(k) => {
          const o = modes.find((x) => x.key === k);
          if (o) onChange({ ...latest.current.value, choice: { mode: o.mode, planFirst: o.planFirst, preauth: o.mode === "auto" ? choice.preauth : [], chosen: true } });
        }}
        models={models}
        modelOptions={options}
        {...(props.models?.length ? { modelId: props.model ?? models[0]?.id ?? "" } : { modelId: models[0]?.id ?? "" })}
        onModel={(id) => props.onModelChange?.(id)}
        onModelOption={(id) => id === "retry" && props.modelProblem?.onRetry?.()}
        skills={METHOD_SKILLS}
        searchFiles={searchFiles}
        {...(props.matterId ? {} : { mentionEmpty: "先选事项，再引用里面的材料" })}
        pickFiles={pickForComposer}
        upload={upload}
        onAttachments={onAttachments}
        onNotify={(n) => setNote({ text: [n.title, n.message].filter(Boolean).join("："), bad: n.severity === "error" })}
        onSubmit={submit}
        footer={tray}
      />

      {menu === "sources" && sources && <SourcesPanel rows={sources} onClose={() => setMenu(null)} />}
      {menu === "auto" && props.policy && (
        <div className="popover composer-menu auto-pop" role="dialog" aria-label="放手做的上限与提前同意">
          <AutoLimits policy={props.policy} value={choice} onChange={(c) => onChange({ ...value, choice: c })} />
        </div>
      )}
      {menu === "material" && props.matterId && (
        <div className="popover composer-menu mat-pop" role="dialog" aria-label="事项材料">
          <div className="mat-pop-head">
            <div className="mat-pop-title">
              <span className="mat-pop-name"><Icon.folder /> <span className="mat-pop-name-text">{clipTitle(matter?.title ?? "本事项")}</span></span>
              {props.importOne && (
                <button type="button" className="btn-ghost btn-sm mat-pop-upload" onClick={() => pickInPop.current?.()}>
                  <Icon.upload /> 选择文件
                </button>
              )}
            </div>
            <div className="mat-pop-sub">
              {props.documents.length === 0 ? "还没有材料" : picked > 0 ? <>只读勾选的 <b>{picked}</b> 份（共 {props.documents.length} 份{picked < props.documents.length ? "，没勾的只告诉它文件名" : ""}）</> : <>不勾选时，AI 可读全部 <b>{props.documents.length}</b> 份；勾选后只读勾选的</>}
            </div>
          </div>
          <div className="mat-pop-body">
            <MaterialPicker
              matterTitle={matter?.title ?? "本事项"}
              matterId={props.matterId}
              documents={props.documents}
              onToggleMany={(ids, on) => ids.forEach((id) => props.onToggleDoc(id, on))}
              selected={value.documentIds}
              onToggle={props.onToggleDoc}
              {...(props.importOne ? { onImport: props.importOne } : {})}
              {...(props.onImported ? { onImported: () => props.onImported?.() } : {})}
              // 用途（我方 / 对方 / 参考）在这里也能直接改，与开始面板、事项页同一份数据
              rowExtra={(d) => (
                <RolePills
                  name={d.filename}
                  value={d.document_version_id in roles ? roles[d.document_version_id] : ((d as { role?: MaterialRole | null }).role ?? null)}
                  onChange={(v) => {
                    setRoles((r) => ({ ...r, [d.document_version_id]: v }));
                    void api.setMaterialRole(d.document_version_id, v).catch(() =>
                      setRoles((r) => {
                        const { [d.document_version_id]: _drop, ...rest } = r;
                        return rest;
                      }),
                    );
                  }}
                />
              )}
              compact
              dropZone="root"
              openRef={pickInPop}
            />
          </div>
          <div className="mat-pop-foot">
            <span className="mat-pop-privacy"><Icon.lock /> 原件只读；发给 AI 前，姓名、证件号等先换成代号</span>
            {picked > 0 && (
              <button type="button" className="btn-link" onClick={() => onChange({ ...value, documentIds: [] })}>改为可读全部</button>
            )}
          </div>
        </div>
      )}
      {menu === "place" && props.matters && props.onPlace && (
        <MatterPlace
          matters={props.matters}
          goal={waiting.current?.text ?? value.goal}
          anchor={chip.current}
          onPlace={place}
          {...((waiting.current?.attachments.length ?? 0) === 0 && (waiting.current?.skillIds.length ?? 0) === 0 && (waiting.current?.text ?? value.goal).trim()
            ? {
                onAsk: () => {
                  handOver("chat", (waiting.current?.text ?? value.goal).trim());
                  waiting.current = null;
                  setMenu(null);
                  nav("/chat");
                },
              }
            : {})}
          onMore={(initial) => {
            const s = waiting.current;
            waiting.current = null;
            setMenu(null);
            props.onNewMatter?.({
              initial,
              then: (m) => {
                waiting.current = s;
                place(m, true);
              },
            });
          }}
          onCancel={() => {
            waiting.current = null;
            setMenu(null);
            handle?.focus();
          }}
        />
      )}
      {menu === "matter" && props.matters && (
        <MatterMenu
          matters={props.matters}
          chosen={props.matterId}
          onPick={(id) => {
            props.onMatterChange?.(id);
            setMenu(null);
          }}
          onNew={() => {
            props.onNewMatter?.();
            setMenu(null);
          }}
        />
      )}
    </div>
  );
}
