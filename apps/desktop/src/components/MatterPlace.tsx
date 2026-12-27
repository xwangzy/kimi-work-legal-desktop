/**
 * “放进哪个事项？”（第 72 批，D-301 / A2 §2.4 方案 A）：首页没选事项时按发送，在托盘的事项芯片处弹出。
 * - 上面列事项（与首页选事项同一份列表，事项多了能搜），点一个即归属并接着发起这条任务；
 * - 下面“新建事项「<按描述预填的名称>」”，展开是精简表单（名称、我方立场、处理方式三项），“建好，接着办”；“更多设置”进完整弹窗；
 * - 零事项的新用户直接展开新建表单；
 * - Esc、点外面或“取消”关闭：任务描述原样留在输入框里，不发起。
 * 任务仍必须归属事项（材料、授权、处理方式、成果都挂在事项下，D-203 / D-216）——这里只是把“发送前的拦截提示”变成“发送时的一步确认”。
 * 第 73 批（D-307、D-310）：团队空间里精简表单在“怎么处理”之后多一行“谁能看到”（与完整弹窗同一组件）；近期事项里团队共享的副标题前缀“团队共享 · ”。
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from "react";
import type { Matter } from "../api.ts";
import { Icon } from "./Icons.tsx";
import { MatterList } from "./MatterMenu.tsx";
import { Select } from "./Select.tsx";
import { LEVELS, quickCreateMatter, STANCE_GROUPS, STANCE_OPTIONS, useMatterScope } from "./NewMatter.tsx";
import { ScopeField } from "./TeamMatter.tsx";
import { EscrowGo } from "./EscrowPanel.tsx";
import { isEscrowNotReady } from "../lib/trust.ts";
import { createErrorText, type CollabScope } from "../lib/team-matters.ts";
import { onListKey, useListFocus } from "../lib/list-keys.ts";
import { readUiZoom } from "../lib/ui-prefs.ts";
import { modalTab } from "../lib/modal-focus.ts";
import { mentions, suggestMatterTitle, suggestStance } from "../lib/matter-place.ts";
import type { ShareBasisDraft } from "../lib/share-basis.ts";

// 用时再取（第 79 批）：NewMatter → MatterSetup → App → Home → Composer → 本文件 → NewMatter 成环，
// 模块顶层读 STANCE_GROUPS 在先求值 NewMatter 的顺序下会在初始化前被读、整个界面白屏（开发服务器热更新后实测）
const stances = (): string[] => STANCE_GROUPS.flatMap(([, list]) => list);
/**
 * 第 72 批第二轮（设计评分 C2 必改 1、5）：浮层固定定位、完整显示在视口内——事项芯片下方放得下就放下方，放不下翻到上方，
 * 上下都放不下（如 1440×900 且上手清单展开、页面已滚动）改为窗口居中；表单区限高内滚，底部“取消 / 建好，接着办”吸底常驻；
 * 背后一层淡遮罩（点遮罩 = 取消），不露半截字。
 */
function usePlacement(anchor: HTMLElement | null | undefined, deps: unknown[], lockKey: unknown): [RefObject<HTMLDivElement | null>, CSSProperties] {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<CSSProperties>({ visibility: "hidden" });
  // 第 73 批（设计评分第一轮 T2）：同一个表单里内容变高（切“谁能看到”、展开选同事）时上沿与左缘不动、只向下长，放不下就限高内滚；
  // 换了内容（列表 ↔ 新建表单，lockKey 变）或窗口尺寸变了才重新放
  const locked = useRef<{ key: unknown; top: number; left: number } | null>(null);
  useLayoutEffect(() => {
    const place = () => {
      const el = ref.current;
      if (!el) return;
      // 字号调大时整个界面按比例放大（zoom）：窗口与锚点的尺寸先换算成放大前的，再写进 top / left
      const z = readUiZoom();
      const vw = window.innerWidth / z;
      const vh = window.innerHeight / z;
      const m = 16;
      const w = Math.min(440, vw - 2 * m);
      const h = Math.min(el.scrollHeight, vh - 2 * m);
      const box = anchor?.getBoundingClientRect() ?? null;
      const r = box && { left: box.left / z, top: box.top / z, bottom: box.bottom / z };
      let left = r ? Math.min(Math.max(m, r.left), vw - w - m) : (vw - w) / 2;
      let top: number;
      if (r && vh - r.bottom - 8 - m >= h) top = r.bottom + 8;
      else if (r && r.top - 8 - m >= h) top = r.top - 8 - h;
      else {
        top = Math.max(m, (vh - h) / 2);
        left = (vw - w) / 2;
      }
      const lk = locked.current;
      if (lk && lk.key === lockKey) {
        top = lk.top;
        left = lk.left;
      } else locked.current = { key: lockKey, top, left };
      setPos({ top: Math.round(top), left: Math.round(left), width: w, maxHeight: Math.max(240, vh - top - m) });
    };
    const onResize = () => {
      locked.current = null;
      place();
    };
    place();
    window.addEventListener("resize", onResize);
    // 第 73 批：浮层里展开“选同事”等内容变高时重新放（仍完整显示在视口内）
    const ro = typeof ResizeObserver === "function" && ref.current ? new ResizeObserver(() => place()) : null;
    if (ro && ref.current) ro.observe(ref.current);
    return () => {
      window.removeEventListener("resize", onResize);
      ro?.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anchor, ...deps]);
  return [ref, pos];
}

export function MatterPlace({ matters, goal, onPlace, onMore, onCancel, onAsk, anchor }: {
  matters: Matter[];
  goal: string;
  /** 事项芯片（浮层锚点）。 */
  anchor?: HTMLElement | null;
  /** 选了已有事项或建好了新事项：归属并接着发起。 */
  onPlace: (m: Matter, created: boolean) => void;
  /** “更多设置”：带着已填的三项（第 73 批：连同“谁能看到”与选的同事）打开完整的新建事项弹窗（建好后同样接着发起）。 */
  onMore: (initial: { title: string; stance: string; confidentiality: string; scope?: CollabScope; members?: string[]; basis?: ShareBasisDraft }) => void;
  onCancel: () => void;
  /** “不放进事项，直接问”：带着这句话去问答（没带文件时才给）。 */
  onAsk?: () => void;
}) {
  const [creating, setCreating] = useState(matters.length === 0);
  const [title, setTitle] = useState(() => suggestMatterTitle(goal, stances()));
  const [guess] = useState(() => suggestStance(goal, stances()) ?? "");
  const [stance, setStance] = useState(guess);
  const [level, setLevel] = useState("normal");
  const sc = useMatterScope(level);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [escrowBlocked, setEscrowBlocked] = useState(false);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && !busy && onCancel();
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [busy, onCancel]);
  const create = async () => {
    if (!title.trim()) return setErr("请填写事项名称");
    if (!stance) return setErr("请选择我方立场");
    if (sc.basisNeed) return setErr(sc.basisNeed);
    setBusy(true);
    setErr("");
    try {
      onPlace(await quickCreateMatter({ title, stance, confidentiality: level }, sc.submit), true);
    } catch (e) {
      setErr(sc.submit.collab_scope ? createErrorText(e, sc.nameOf) : (e as Error).message);
      setEscrowBlocked(isEscrowNotReady(e));
      setBusy(false);
    }
  };
  const levelHint = LEVELS.find((l) => l.v === level)?.hint;
  // 话里没点到手头任何一件的当事人：多半是新案子，新建排第一，免得按一下回车就放进别的客户的事项
  const hit = useMemo(() => matters.filter((m) => mentions(goal, m)), [matters, goal]);
  const newFirst = hit.length === 0;
  const [ref, pos] = usePlacement(anchor, [creating, !!err, sc.scope, sc.picked.length, sc.avail.show], creating);
  const newRow = (
    <div className={`place-foot${newFirst ? " place-first" : ""}`}>
      <button type="button" className="menu-item menu-new place-new" onClick={() => setCreating(true)}>
        <span className="menu-label"><Icon.plus /> 新建事项{title ? <span className="place-new-name">「{title}」</span> : null}</span>
      </button>
    </div>
  );
  useListFocus(!creating, ref);
  // 定位好之前浮层是隐藏的，autoFocus 不生效（V56 第六轮界面评审 Q10：光标留在被盖住的输入框里）：放好了再把光标放进第一格
  const placed = pos.visibility !== "hidden";
  const nameBox = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    if (placed && creating) nameBox.current?.focus();
  }, [placed, creating]);
  return (
    <>
      <div className="place-mask" aria-hidden="true" onMouseDown={() => !busy && onCancel()} />
      <div ref={ref} style={pos} className="popover composer-menu place-pop" role="dialog" aria-modal="true" aria-label="放进哪个事项" data-place={creating ? "create" : "pick"} onKeyDown={(e) => (creating ? undefined : onListKey(e), modalTab(e, true, ref.current, document.activeElement))}>
        <div className="place-head">
          <div className="place-title">{creating && matters.length === 0 ? "先建一个事项" : "放进哪个事项？"}</div>
          <div className="place-sub">材料、客户授权与成果都放在事项里{creating ? "；建好就接着办刚才这件事" : "；选好就接着办"}</div>
          {onAsk && (
            <button type="button" className="btn-link place-ask" onClick={onAsk}>
              只是问一句、算个数？不放进事项，直接问
            </button>
          )}
        </div>
        {!creating ? (
          <>
            {newFirst && newRow}
            <MatterList matters={matters} first={hit} focusSearch={false} onPick={(id) => onPlace(matters.find((m) => m.matter_id === id)!, false)} />
            {!newFirst && newRow}
          </>
        ) : (
          <form
            className="place-form"
            onSubmit={(e) => {
              e.preventDefault();
              void create();
            }}
          >
            <div className="place-scroll place-fields">
              <label className="place-field">
                <span className="place-k">事项名称</span>
                <input ref={nameBox} className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="案件或项目名，例如：某某买卖合同纠纷" maxLength={80} onKeyDown={(e) => {
                  // 还差立场时回车跳到那一栏，不是没反应
                  if (e.key !== "Enter" || e.nativeEvent.isComposing || stance || !title.trim()) return;
                  e.preventDefault();
                  e.currentTarget.form?.querySelector<HTMLElement>('[aria-haspopup="listbox"]')?.focus();
                }} />
              </label>
              <div className="place-field">
                <span className="place-k">
                  我方立场<span className="ss-req" aria-label="必填">*</span>
                </span>
                <Select aria-label="我方立场（必填）" value={stance} placeholder="选择我方立场" onChange={setStance} options={STANCE_OPTIONS} />
                {/* 替他猜的要说是猜的：立场管着起草方向和复核口径，填反了比空着更糟 */}
                {guess !== "" && stance === guess && <span className="place-hint">从你的话里看出来的，不对就改</span>}
              </div>
              <div className="place-field" role="group" aria-label="怎么处理">
                <span className="place-k">怎么处理</span>
                <div className="seg place-seg" role="radiogroup" aria-label="怎么处理">
                  {LEVELS.map((l) => (
                    <button key={l.v} type="button" role="radio" aria-checked={level === l.v} className={`seg-btn${level === l.v ? " on" : ""}`} onClick={() => setLevel(l.v)}>
                      {l.label}
                    </button>
                  ))}
                </div>
                {levelHint && <span className="place-hint">{levelHint}</span>}
              </div>
              <ScopeField variant="place" scope={sc.scope} onScope={sc.setScope} picked={sc.picked} onPicked={sc.setPicked} avail={sc.avail} relay={sc.relay} basis={sc.basis} onBasis={sc.setBasis} />
              {err && <div className="banner banner-red place-err" role="alert">{err}{escrowBlocked && <EscrowGo onGo={onCancel} />}</div>}
            </div>
            <div className="place-actions">
              <button type="button" className="btn-link" onClick={() => onMore({ title, stance, confidentiality: level, scope: sc.scope, members: sc.picked, basis: sc.basis })}>更多设置</button>
              <span className="spacer" />
              {/* 第三轮：主按钮为什么不能点，就在按钮旁说一句 */}
              {!busy && (!title.trim() || !stance) && <span className="place-need">{!title.trim() ? "先写事项名称" : "还差我方立场"}</span>}
              {/* 第 74 批（D-324）：选了团队共享、还没选共享依据 */}
              {title.trim() && stance && !busy && sc.basisNeed && <span className="place-need">{sc.basisNeed}</span>}
              <button type="button" className="btn-ghost btn-sm" onClick={() => (matters.length > 0 ? setCreating(false) : onCancel())}>{matters.length > 0 ? "返回" : "取消"}</button>
              <button type="submit" className="btn-primary btn-sm" disabled={busy || !title.trim() || !stance || !!sc.basisNeed}>{busy ? "正在建…" : "建好，接着办"}</button>
            </div>
          </form>
        )}
      </div>
    </>
  );
}
