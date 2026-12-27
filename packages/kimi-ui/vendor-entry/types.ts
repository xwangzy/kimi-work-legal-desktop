/** React 外壳与原厂输入框之间的契约（src/index.ts 原样转出；本文件不引用任何原厂模块）。 */
export interface ComposerModel {
  id: string;
  name: string;
  provider?: string;
  contextSize?: number;
  efforts?: string[];
  defaultEffort?: string;
  /** toggle＝可开关深度思考；always＝固定开着；不写＝没有这一项 */
  thinking?: 'toggle' | 'always';
}
/** 运行方式的一档（随本所策略增减） */
export interface ComposerRunMode {
  id: string;
  /** 原厂图标集里的名字 */
  icon: string;
  label: string;
  desc: string;
}
/** 模型菜单底部的附加行：暂时不能用的型号（带原因）、重试等 */
export interface ComposerModelOption {
  id: string;
  label: string;
  description?: string;
  disabled?: boolean;
}
/** 「/」菜单与正文里的方法引用：id 稳定、name 是给律师看的名字 */
export interface ComposerSkill {
  id: string;
  name: string;
  description: string;
  source?: 'builtin' | 'plugin' | 'user' | 'project';
}
/** 「@」菜单里的一项材料：path 写成 kwl-doc:<文档号>，提交时据此还原 */
export interface ComposerFile {
  path: string;
  name: string;
  kind?: 'file' | 'directory';
}
export interface ComposerAddItem {
  id: string;
  /** 原厂图标集里的名字（app-ui/src/icons） */
  icon: string;
  label: string;
  desc?: string;
}
export interface ComposerAttachment {
  fileId: string;
  kind: 'file' | 'image' | 'video';
  name: string;
  mediaType?: string;
  size?: number;
}
export interface ComposerSubmission {
  /** 交给模型的正文：附件与材料引用已改写成文件名 */
  text: string;
  /** 点过的方法（「/」菜单或「@」里选的），按出现顺序去重 */
  skillIds: string[];
  /** 「@」引用的材料（kwl-doc 前缀已去掉） */
  mentionedDocumentIds: string[];
  attachments: ComposerAttachment[];
  /** 交出去之后要收回时用 restore() 放回输入框 */
  draft: unknown;
}
export interface ComposerUploadHooks {
  onProgress?: (loaded: number, total: number) => void;
  signal?: AbortSignal;
}
export interface KimiComposerProps {
  /** 草稿归属：换事项 / 换会话时换一个值，各自的草稿互不串 */
  scopeKey: string;
  placeholder?: string;
  submitDisabled?: boolean;
  /** 正在把任务交出去（发送键转圈） */
  sending?: boolean;
  /** 正在执行（出现停止键） */
  running?: boolean;
  statusNote?: string;
  models?: ComposerModel[];
  recentModelIds?: string[];
  modelId?: string;
  effort?: string;
  /** 运行方式：modes 为可选档位，mode 为当前档；不给 mode 则不出现该按钮 */
  mode?: string;
  modes?: ComposerRunMode[];
  modelOptions?: ComposerModelOption[];
  context?: { used: number; max: number };
  skills?: ComposerSkill[];
  addItems?: ComposerAddItem[];
  upload?: (file: Blob, name: string, hooks: ComposerUploadHooks) => Promise<{ fileId: string; name: string; mediaType: string } | null>;
  /** 「＋」菜单里附件一行的名字与说明；不给时是“材料” */
  filesEntry?: { name: string; desc: string };
  /** 选文件：给了就走宿主的系统对话框，不给则用原厂的文件选择框 */
  pickFiles?: () => Promise<File[]>;
  searchFiles?: (query: string, signal?: AbortSignal) => Promise<ComposerFile[]>;
  /** 按 @ 什么都没找到时说的话；不给时是“没有找到” */
  mentionEmpty?: string;
  onSubmit: (s: ComposerSubmission) => void;
  onStop?: () => void;
  onModel?: (id: string) => void;
  onEffort?: (level: string) => void;
  onMode?: (mode: string) => void;
  onModelOption?: (id: string) => void;
  onAddItem?: (id: string) => void;
  onNotify?: (n: { severity: string; title: string; message?: string }) => void;
  /** 正文变化（不含附件），供「输入即匹配方法」使用 */
  onTextChange?: (text: string) => void;
  /** 输入框里还留着的附件（已读入的），增删时调用 */
  onAttachments?: (fileIds: string[]) => void;
}
export interface ComposerHandle {
  update(next: KimiComposerProps): void;
  focus(): void;
  /** 放进一段文字（方法示例、从别处带来的话），覆盖当前正文 */
  setText(text: string): void;
  getText(): string;
  /** 打开文件选择（同「＋ → 材料」） */
  openFilePicker(): void;
  addFiles(files: File[]): void;
  restore(draft: unknown): void;
  clear(): void;
  /** 输入框下方托盘的挂载点（React 用 portal 渲染事项 / 材料 / 立场等） */
  footer: HTMLElement;
  unmount(): void;
}

/** 活动组里的一步：名字、细节都是给律师看的话 */
export interface ActivityTool {
  id: string;
  name: string;
  arg: string;
  status: 'ok' | 'running' | 'error' | 'cancelled';
  /** 原厂图标集里的名字 */
  icon?: string;
  /** 合计时的单位（“9 条”），缺省“次” */
  unit?: string;
  /** 行尾的补充说明 */
  note?: string;
  /** 点开看的说明，按行分 */
  detail?: string;
  /** 一出现就展开（联网步骤：律师要直接看到实际发出了什么） */
  open?: boolean;
}
export type ActivityItem =
  | { kind: 'thinking'; thinking: string; startedAt?: string; durationMs?: number; sourceIndex: number }
  | { kind: 'tool'; tool: ActivityTool; sourceIndex: number };
/** 一段连续的思考与步骤（原厂 ActivityRun）：在做时展开，做完自动收成一行 */
export interface ActivityProps {
  items: ActivityItem[];
  /** 还在往下做 */
  live?: boolean;
  /** 最后一项是正在进行的思考 */
  streaming?: boolean;
  /** 一直展开、不出现收起按钮（放在别的折叠里时用） */
  forceOpen?: boolean;
}
/** 单独一段思考（原厂 ThinkingBlock） */
export interface ThinkingProps {
  text: string;
  streaming?: boolean;
  startedAt?: string;
  durationMs?: number;
}
/** 正在处理的动效（原厂 WorkingIndicator） */
export interface WorkingProps {
  label?: string;
  labelDetail?: string | null;
}
export interface VendorViews {
  activity: ActivityProps;
  thinking: ThinkingProps;
  working: WorkingProps;
}
export interface ViewHandle<P> {
  update(next: P): void;
  unmount(): void;
}
