/**
 * 运行方式（第 03 篇 §8.1、第 02 篇 §9.3）：缺省档与“放手做”的上限。档位菜单用原厂输入框自带的（V56），档位清单见 lib/mode-options.ts。
 * 选择只是请求：实际模式由宿主按律所策略与渠道上限钳制（界面送来的模式参数不能越过上限）。
 */
import type { Preauthorization, RunMode, RunPolicyView } from "../api.ts";
import { PREAUTH_LABELS } from "../lib/labels.ts";

export interface ModeChoice {
  mode: RunMode;
  planFirst: boolean;
  preauth: Preauthorization[];
  /** 律师在输入框里自己选过（不是缺省）：技能卡照这个做 */
  chosen?: boolean;
}

export function defaultChoice(policy: RunPolicyView | null | undefined): ModeChoice {
  const allowed = policy?.allowed_modes ?? ["manual", "default"];
  const mode = policy && allowed.includes(policy.default_mode) ? policy.default_mode : allowed.includes("default") ? "default" : allowed[0] ?? "manual";
  return { mode, planFirst: policy?.plan_first_default ?? true, preauth: [] };
}

/**
 * 从场景卡开始面板发起的任务的缺省做法（V18 首轮 A3）：直接开始，不先出计划——场景卡已经选定了方法与交付物，
 * 计划卡只是把方法步骤复述一遍再等律师点（真实走查：每单动笔前多停一次，3～12 分钟后才弹出）。
 * 档位仍按律所策略取；首页自由描述的任务照旧用 defaultChoice（先看计划）。
 */
export function scenarioChoice(policy: RunPolicyView | null | undefined): ModeChoice {
  return { ...defaultChoice(policy), planFirst: false };
}
/** 技能卡一打开“先看计划”勾没勾：从输入框说一句话来的，照输入框上显示的那样（V56 第六轮界面评审 P6：首页写着“先看计划”，卡片却没勾上）；从技能目录点进来的，没亲手选过就直接开始。 */
export const cardPlanFirst = (picked: ModeChoice | null | undefined, typed = false): boolean => !!picked && (typed || picked.chosen === true) && picked.planFirst;

/** 只要一个回答：读材料、不写文件（宿主按“只问答”档拦住写入）。本所不许这一档的返回 null，不给入口。 */
export const answerChoice = (policy: RunPolicyView | null | undefined): ModeChoice | null => ((policy?.allowed_modes ?? []).includes("chat") ? { mode: "chat", planFirst: false, preauth: [] } : null);

/** “放手做”的用量上限与提前同意项（原厂运行方式菜单里放不下，从输入框下方的托盘打开）。 */
export function AutoLimits({ policy, value, onChange }: { policy: RunPolicyView; value: ModeChoice; onChange: (v: ModeChoice) => void }) {
  return (
    <div className="mode-auto">
      <div className="mode-auto-title">本任务的用量上限</div>
      <div className="muted">最多 {policy.budget.max_tool_calls} 步操作；用完就停下，不再问你。结果是草稿。</div>
      <div className="mode-auto-title">开始时就同意、之后不再逐条问的操作</div>
      {policy.preauthorizations.length === 0 && <div className="muted">本事项不能提前同意：联网和用到当事人信息的操作仍逐条问你。</div>}
      {policy.preauthorizations.map((p) => (
        <label key={p} className="mode-toggle">
          <input
            type="checkbox"
            checked={value.preauth.includes(p)}
            onChange={(e) => onChange({ ...value, preauth: e.target.checked ? [...value.preauth, p] : value.preauth.filter((x) => x !== p) })}
          />
          {PREAUTH_LABELS[p] ?? p}
        </label>
      ))}
      <div className="muted">打开官方网站不用问；打开其他网站、把图片原样发给 AI、带当事人名称检索，仍会先问你。任何运行方式下，AI 联网都要经过本应用的检查，也不能读本事项以外的文件。</div>
    </div>
  );
}
