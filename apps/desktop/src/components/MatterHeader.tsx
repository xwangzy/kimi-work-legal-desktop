/**
 * 事项头（第 03 篇 §4.4，常显）：客户 / 相对方 / 立场 / 法域 / 关键日期；第二行只放一个“保护状态”胶囊（依据、密级、端点、化名合在一起说，
 * 点开四行；UIUX 增量评审 §3.2）与当事人名单。
 * 依据任一项“待确认”时，该事项只运行不出站的本机能力（第 02 篇 §8.1）。
 * 第 73 批（D-310）：团队共享事项在第二行末尾多一枚“团队共享 · n 人”胶囊（同一种可展开胶囊，展开列人、底部“事项成员 →”）；个人事项不出。
 */
import { useEffect, useState } from "react";
import { api } from "../api.ts";
import type { Matter, MatterBasis, MatterMembersView, RunPolicyView } from "../api.ts";
import { searchLine } from "../lib/trust.ts";
import { TeamPill } from "./TeamMatter.tsx";
import { BASIS_FIELDS, BASIS_VALUE_LABELS, ENDPOINT_LABELS } from "../lib/labels.ts";
import { jurisdictionLabel, stanceLabel } from "../lib/labels.ts";
import { HeadPop } from "./HeadPop.tsx";
import { Icon } from "./Icons.tsx";
import { AuthorizationTrail } from "./AuthorizationTrail.tsx";
import { STAGE_LABELS, type Stage } from "../lib/matter-stage.ts";
import { authorizationLineWithRecorder, authorizationPendingText } from "../lib/authorization.ts";

export function basisComplete(b: MatterBasis | undefined): boolean {
  if (!b) return false;
  return BASIS_FIELDS.every((f) => b[f.key] !== "pending");
}

export function MatterHeader({ matter, policy, onEditBasis, onToggleFullPseudonym, onParties, onConsentNotice, onClearRefusal, onSearchBlock, onPartiesPicked, team, onMembers, removed = false, viewer = false }: {
  matter: Matter;
  /** 产品评分第二轮（13b）：只看成员——客户授权由负责人记录，不出“待记录 / 待重新确认”这类他自己处理不了的提示。 */
  viewer?: boolean;
  /** 第 73 批收尾：负责人已把我移出——他已不能发起任务、记录授权，页头不再给“客户授权待记录”这类要行动的提示（保护状态胶囊、授权一行、待记录说明都不出）。 */
  removed?: boolean;
  policy?: RunPolicyView | null;
  /** 团队共享事项（第 73 批）：事项成员（还没取到为 null）；不是团队共享事项时不传。 */
  team?: { view: MatterMembersView | null; error?: string | null } | null;
  onMembers?: () => void;
  onEditBasis?: () => void;
  onToggleFullPseudonym?: (on: boolean) => void;
  onParties?: () => void;
  /** 客户与相对方都没填：按材料里写明的双方记下（V56） */
  onPartiesPicked?: (client: string, counterparty: string) => void;
  /** 一键生成告知函（第 05 篇“四项依据”：任一项待确认时可用；生成物为草稿，发出前须律师复核）。 */
  onConsentNotice?: () => void;
  /** 清除“当事人拒绝云端处理”的记录（律师核实新的书面同意后；留痕）。 */
  onClearRefusal?: () => void;
  /** 关闭 / 恢复本事项的外部检索（V55 恢复第 8 项）。 */
  onSearchBlock?: (blocked: boolean) => void;
}) {
  const level = matter.data_level ?? "L2";
  const basis = matter.basis;
  const refused = matter.consent_status === "refused";
  const complete = matter.basis_complete ?? (!refused && basisComplete(basis));
  // 法条按哪天核在“更多 → 事项资料”里，不在事项头上常摆
  const dates = Object.entries(matter.key_dates ?? {}).filter(([k, v]) => !!v && k !== "analysis_as_of");
  const fullPseudonym = !!matter.full_pseudonym || level === "L3a";
  // 只看成员：授权没齐 / 待重新确认 / 待补记时不催他，写“由负责人记录客户授权”
  const authzPending = !complete || matter.basis_state === "needs_ref" || matter.basis_state === "reconfirm";
  // 第 74 批（FX5，A·P2-1）：团队共享事项的客户授权按事项记录、随同步，事项成员记录一次即可
  const pendingText = authorizationPendingText({ viewer, team: matter.collab_scope === "team" });
  const protect =
    viewer && !refused && level !== "L3b" && authzPending
      ? { icon: Icon.lock, label: pendingText.pill, tone: "pill-gray" }
      : refused || level === "L3b"
      ? { icon: Icon.lock, label: "客户要求不上云 · 只用本机功能", tone: "pill-red" }
      : !complete
        ? // 第 56 批：新事项没有授权记录是常态，不写成“AI 暂不可用”的告警口吻——一句话说清状态和什么时候记
          { icon: Icon.question, label: pendingText.pill, tone: "pill-orange" }
        : matter.basis_state === "needs_ref" || matter.basis_state === "reconfirm"
          ? // D-225：早期记录缺出处、次处理者清单更新——下次用 AI 时在开始前确认里补记 / 重新确认
            { icon: Icon.question, label: matter.basis_state === "needs_ref" ? "AI 暂不可用：客户授权待补记出处" : "AI 暂不可用：客户授权待重新确认", tone: "pill-orange" }
        : level === "L3a"
          ? { icon: Icon.shield, label: "敏感事项 · 全部化名 · 每条检索都要你确认", tone: "pill-blue" }
          : { icon: Icon.shield, label: `可用 AI · 姓名证件${fullPseudonym ? "、公司名" : ""}换代号`, tone: "pill-green" };
  const recorded = !removed && !(viewer && authzPending) && matter.authorization_history !== undefined && !refused && (complete || matter.authorization_history.length > 0);
  return (
    <div className="matter-head">
      {onPartiesPicked && <WhoIsClient matter={matter} onPick={onPartiesPicked} />}
      <div className="mh-row mh-facts">
        {matter.client_name && <Field k="客户" v={matter.client_name} />}
        {matter.counterparty && <Field k="相对方" v={matter.counterparty} />}
        <Field k="立场" v={stanceLabel(matter.stance)} />
        {/* 中国大陆是绝大多数，不逐件写；别的法域才写出来 */}
        {!["中国大陆", "内地民商事"].includes(jurisdictionLabel(matter.jurisdiction)) && <Field k="法域" v={jurisdictionLabel(matter.jurisdiction)} />}
        {matter.stage && matter.stage in STAGE_LABELS && <Field k="阶段" v={STAGE_LABELS[matter.stage as Stage]} />}
        {dates.slice(0, 2).map(([k, v]) => (
          <Field key={k} k={k} v={v} />
        ))}
      </div>
      {/* 能不能用 AI、发出去前换了什么、谁授权的、名单里有谁：并成标题下右侧一个胶囊，点开看（V57 界面评审 5、10） */}
      <div className="mh-row mh-side">
        {!removed && <HeadPop
          pill={protect.tone}
          aria={`保护与授权：${protect.label}`}
          popLabel="本事项的保护与授权"
          label={<><protect.icon /> {protect.label}</>}
        >
          {(close) => <>
            <div className="protect-line">
              <span className="protect-k">客户授权</span>
              {recorded ? <AuthorizationTrail matter={matter} bare /> : <span title={complete && matter.basis_ref ? `授权依据出处：${matter.basis_ref}` : undefined}>{refused ? "客户要求不上云（已记录）" : complete ? authorizationLineWithRecorder(matter) : pendingText.line}</span>}
              {onEditBasis && !refused && (
                <button className="btn-link" onClick={() => { close(); onEditBasis(); }}>
                  {complete ? "调整" : "记录授权"}
                </button>
              )}
            </div>
            <div className="protect-line">
              <span className="protect-k">发给 AI 前替换</span>
              <span>证件号、手机号、账号、住址、自然人姓名 ✓ · 公司名称：{fullPseudonym ? "也替换" : "保留"}</span>
              {level !== "L3a" && onToggleFullPseudonym && (
                <button className="btn-link" onClick={() => onToggleFullPseudonym(!matter.full_pseudonym)}>
                  {matter.full_pseudonym ? "改为保留公司名称" : "改为也替换"}
                </button>
              )}
              {level === "L3a" && <span className="muted">（敏感事项必须）</span>}
            </div>
            <div className="protect-line">
              <span className="protect-k">联网检索</span>
              <span>{searchLine({ level, refused, blocked: matter.search_blocked })}</span>
              {onSearchBlock && typeof matter.search_blocked === "boolean" && level !== "L3b" && !refused && (
                <button className="btn-link" onClick={() => onSearchBlock(!matter.search_blocked)}>
                  {matter.search_blocked ? "恢复" : "关闭"}
                </button>
              )}
            </div>
            <div className="protect-line">
              <span className="protect-k">案卷保存</span>
              {/* 第 74 批（修复 FX5，A·P1-2 同一口径）：团队共享事项不只在这台电脑 */}
              <span>{matter.collab_scope === "team" ? "这台电脑与事项成员的电脑，已加密（中软只保存打不开的加密副本）" : "存在这台电脑，已加密"} · 使用 {ENDPOINT_LABELS[matter.model_endpoint] ?? matter.model_endpoint}</span>
            </div>
            {(level === "L3a" || level === "L3b") && (
              <div className="protect-line">
                <span className="protect-k">截屏与共享</span>
                <span>已遮挡：截图、录屏和远程会议共享屏幕时，看不到本事项的页面</span>
              </div>
            )}
            {onParties && (
              <div className="protect-line">
                <span className="protect-k">当事人名单</span>
                <span>换代号按这份名单认人：当事人、代理人、证人和关联公司</span>
                <button className="btn-link" onClick={() => { close(); onParties(); }}>打开</button>
              </div>
            )}
          </>}
        </HeadPop>}
        {team && onMembers && <TeamPill view={team.view} failed={!!team.error} onMembers={onMembers} />}
        {/* 要重新确认、要补出处的是待办，留在外面；记过的历史在胶囊里看 */}
        {recorded && authzPending && <AuthorizationTrail matter={matter} onReconfirm={onEditBasis} />}
      </div>
      {/* D-225：客户授权一行只读，点开看每一次记录（只有 matters.get 带历史时显示） */}
      {/* 还没有任何记录时不再单列一行“尚未记录”（上面的胶囊已经说了；第 56 批走查：同一件事在事项头说了三遍） */}
      {refused && (
        <div className="mh-note mh-red">
          客户拒绝云端处理（已记录）：不用云端 AI，也不联网检索，只能用律所私有模型（如已部署）或本机能力；补填客户授权情况也不改变这一点。如已取得新的书面同意，核实后再清除这条记录。
          {onClearRefusal && (
            <button className="btn-link" onClick={onClearRefusal}>
              清除拒绝记录
            </button>
          )}
        </div>
      )}
      {!removed && !viewer && basis && !complete && !refused && level !== "L3b" && (
        // 第 48 批：一句话说结果，待确认的具体项放悬停提示；入口是“记录授权”（与开始任务时同一种确认），告知函为辅
        <div className={`mh-note${basis.engagement === "pending" ? " mh-quiet" : ""}`} title={`待确认：${BASIS_FIELDS.filter((f) => basis[f.key] === "pending").map((f) => f.label).join("、")}`}>
          {/* 第 51 批（D-216）：新事项没有授权记录是常态——第一次用 AI 时“开始前确认”会请律师记录依据与出处；这里说清楚，也可以现在就记 */}
          {basis.engagement === "pending"
            ? "记录之前只用本机功能（读材料、比对、核对法条），不发给 AI、不联网。"
            : "这一项确认之前，不会把材料发给 AI，也不会联网查询，只能用本机功能（读材料、比对、核对法条）。"}
          {onEditBasis && (
            <button className="btn-link" onClick={onEditBasis}>
              {basis.engagement === "pending" ? "现在记录" : "记录授权"}
            </button>
          )}
          {onConsentNotice && (
            <button className="btn-link" onClick={onConsentNotice}>
              生成告知函（草稿）
            </button>
          )}
        </div>
      )}
      {level === "L3b" && !refused && <div className="mh-note mh-red">客户要求不上云：不用云端 AI，也不联网检索；任何人都不能放开。</div>}
    </div>
  );
}

/** 客户、相对方都空着：把材料里写明的双方列出来，点一下就记；立场对得上的直接写明，对不上的问哪一方是客户。 */
function WhoIsClient({ matter, onPick }: { matter: Matter; onPick: (client: string, counterparty: string) => void }) {
  const empty = !matter.client_name && !matter.counterparty;
  const [g, setG] = useState<{ a: string; b: string; ours: "a" | "b" | null } | null>(null);
  useEffect(() => {
    let on = true;
    setG(null);
    if (empty) api.partyGuess(matter.matter_id).then((r) => on && setG(r.guess)).catch(() => {});
    return () => void (on = false);
  }, [matter.matter_id, matter.stance, empty]);
  if (!empty || !g) return null;
  const pick = (x: "a" | "b") => onPick(x === "a" ? g.a : g.b, x === "a" ? g.b : g.a);
  return (
    <div className="mh-who">
      {g.ours ? (
        <>
          <span>材料里写的：客户 <b>{g.ours === "a" ? g.a : g.b}</b>，相对方 <b>{g.ours === "a" ? g.b : g.a}</b>。</span>
          <button type="button" className="btn-ghost btn-sm" onClick={() => pick(g.ours!)}>对，记下</button>
          <button type="button" className="btn-link" onClick={() => pick(g.ours === "a" ? "b" : "a")}>反了</button>
        </>
      ) : (
        <>
          <span>材料里的双方，哪一方是客户？</span>
          <button type="button" className="btn-ghost btn-sm" onClick={() => pick("a")}>{g.a}</button>
          <button type="button" className="btn-ghost btn-sm" onClick={() => pick("b")}>{g.b}</button>
        </>
      )}
    </div>
  );
}

function Field({ k, v }: { k: string; v: string }) {
  return (
    <span className="mh-field">
      <span className="mh-k">{k}</span>
      <span className="mh-v">{v}</span>
    </span>
  );
}

/**
 * 四项依据编辑（复核 S5-A09）：委托/保密授权不能“不适用”；转委托与次处理者只在律所私有模型或不使用模型时可“不适用”。
 */
export function BasisEditor({ basis, endpoint, onChange }: { basis: MatterBasis; endpoint: string; onChange: (b: MatterBasis) => void }) {
  const naAllowed = (key: string) => key !== "engagement" && (key !== "subprocessor" || endpoint === "private" || endpoint === "none");
  return (
    <div className="basis-editor">
      {BASIS_FIELDS.map((f) => (
        <div key={f.key} className="basis-row">
          <div>
            <div className="basis-label">{f.label}</div>
            <div className="muted">{f.hint}</div>
          </div>
          <div className="seg">
            {(["confirmed", "pending", "not_applicable"] as const).filter((v) => v !== "not_applicable" || naAllowed(f.key)).map((v) => (
              <button key={v} className={`seg-btn${basis[f.key] === v ? " on" : ""}`} onClick={() => onChange({ ...basis, [f.key]: v })}>
                {BASIS_VALUE_LABELS[v]}
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
