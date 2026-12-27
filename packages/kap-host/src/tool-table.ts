/**
 * Kimi Code 内置工具分级（v9 第 02 篇 §9.4，与锁版 2.11.0 的内置工具一一对应；embed-drift 测试核对没有漏登记的工具）。
 *
 * 2.2.0 → 2.10.1 的变化：
 * - EnterPlanMode 已由上游取消（模型不能自己进入计划模式，只有宿主能开“先出计划”），本表随之去掉；
 * - 新增 TowerExec（在多 Agent 工作树的沙箱里跑命令）：锁关——法律任务没有代码仓库与工作树，命令只在本机执行域运行；
 * - Skill 增加 path（只在可信目录已加载的同名方法之间选择，不是任意路径）；
 * - Read 单次返回上限由 50 万字降到 10 万字（长合同要分段读）。
 *
 * 2.10.2 → 2.11.0 的变化：
 * - WaitFor 退役：等后台任务改用 TaskOutput 的 timeout（0～1500 秒，等到做完或到时）。上游只在会话恢复出来的工具清单里有它时才让用，
 *   而我们重新打开会话时按现有工具重立清单（ZP-31），所以新旧会话里都没有它；模型照旧例去调，引擎回“未启用”。上游还登记着它，本表就留着这一行。
 *   两者都只是等，不产生副作用，取消任务时立刻结束；
 * - 没写 timeout 的后台 Bash 上游不再缺省 10 分钟：我们在配置里写着 10 分钟（engine-config.ts），宿主策略照旧拒绝 disable_timeout 与超过 60 分钟的。
 *
 * 级别决定“默认”模式下是自动、询问还是拒绝；跨边界动作（§9.5）另行判定。
 * 表外的工具（含上游新增工具、实验开关锁死的 Tower*、select_tools）一律拒绝——上游新增能力默认不可用，
 * 由能力账本评审后再登记（第 04 篇 §2）。
 */

export type ToolGrade =
  | "T0" // 读：读工作区（令牌化视图）、法规库、本所知识；任务状态
  | "T0'" // 图像原样送模型（跨边界）
  | "T1" // 写工作区草稿（可回滚）
  | "T2" // 执行域内 Shell / Python
  | "T2-stop" // 停止后台任务（能力账本：须确认）
  | "T3" // 编排：目标
  | "T4" // 联网检索（经闸门）
  | "T5" // 抓取公开网页（经闸门）
  | "T6" // 数据源与律所连接器（MCP）
  | "T7" // 跨事项
  | "T8" // 定时
  | "plan" // 计划审批（ExitPlanMode：计划审批走业务审批卡，能力账本“计划模式”行）
  | "UI"; // 交互：提问、进度通知、待办（无副作用）

export interface BuiltinToolSpec {
  grade: ToolGrade;
  /** 参数中携带路径的字段名（用于区域检查）。 */
  pathArgs?: readonly string[];
  /** 写入类：路径必须落在工作区。 */
  writes?: boolean;
}

export const BUILTIN_TOOLS: Readonly<Record<string, BuiltinToolSpec>> = Object.freeze({
  Read: { grade: "T0", pathArgs: ["path", "file_path"] },
  Glob: { grade: "T0", pathArgs: ["path", "directory"] },
  Grep: { grade: "T0", pathArgs: ["path", "directory"] },
  Skill: { grade: "T0" },
  TaskList: { grade: "T0" },
  TaskOutput: { grade: "T0" },
  WaitFor: { grade: "T0" }, // 2.11.0 起退役（见上）
  CronList: { grade: "T0" },
  ReadMediaFile: { grade: "T0'", pathArgs: ["path", "file_path"] },
  Write: { grade: "T1", pathArgs: ["path", "file_path"], writes: true },
  Edit: { grade: "T1", pathArgs: ["path", "file_path"], writes: true },
  Bash: { grade: "T2", pathArgs: ["cwd"] },
  TaskStop: { grade: "T2-stop" },
  CreateGoal: { grade: "T3" },
  GetGoal: { grade: "T3" },
  SetGoalBudget: { grade: "T3" },
  UpdateGoal: { grade: "T3" },
  ExitPlanMode: { grade: "plan" },
  TodoList: { grade: "UI" },
  AskUserQuestion: { grade: "UI" },
  NotifyUser: { grade: "UI" },
  WebSearch: { grade: "T4" },
  FetchURL: { grade: "T5" },
  CronCreate: { grade: "T8" },
  CronDelete: { grade: "T8" },
});

/**
 * 锁死的工具（ZP-13）：即使上游注册也拒绝。
 * - Agent、AgentSwarm：派子任务（V55 A3 起不派；拒绝的话在 policy.ts，告诉助手材料多时用 materials.digest）；
 * - TowerExec：多 Agent 工作树编排的沙箱命令；实验开关关闭，功能本身也不进制品（ZP-19）；
 * - select_tools：按需加载工具说明；只在模型声明该能力时出现，我们不声明。
 */
export const LOCKED_OFF_TOOLS: ReadonlySet<string> = new Set(["Agent", "AgentSwarm", "TowerExec", "select_tools"]);

/** 第 02 篇 §9.5 跨边界动作编号（确认卡上的“为什么要确认”）。 */
export const CROSS_BOUNDARY = {
  searchEntity: "①检索查询可能含当事人实体（未经闸门泛化）",
  fetchNewDomain: "②抓取新域名",
  connectorWrite: "③连接器写入或按次计费",
  crossMatter: "④跨事项读取",
  schedule: "⑤创建定时任务",
  budget: "⑥超出任务预算",
  imageToModel: "⑦图像原样送模型",
  lowerTrustDestination: "⑧交给可接收级别更低的去向",
  migrateToCloud: "⑨迁移为云端事项",
  widenMaterials: "⑩扩大材料范围",
  stopTask: "停止后台任务（能力账本：须确认）",
} as const;

/** Agent 的工具（文件工具、可信 rg、执行域）可寻址的 broker 区域；其余区域（如引擎内部状态 engine）只供引擎自身使用。 */
export const TOOL_ZONES: ReadonlySet<string> = new Set(["materials", "work", "trusted"]);
