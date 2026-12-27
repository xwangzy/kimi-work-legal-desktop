/**
 * 设置的目录（V56）：侧栏在设置里换成这份目录，页名、分组、一句说明只写在这里。
 * 分组按律师会怎么找：自己的用法、办案时用到的、数据与安全、团队。
 */
import type { SettingsTab } from "../App.tsx";

export interface SettingsEntry {
  key: SettingsTab;
  label: string;
  /** 页首一句：这一页能办什么。 */
  about: string;
  icon: "gear" | "users" | "chart" | "pen" | "book" | "fileCheck" | "lock" | "download" | "question" | "list" | "at";
}
export interface SettingsGroup {
  label: string;
  items: SettingsEntry[];
}

const ALL: SettingsGroup[] = [
  {
    label: "我的",
    items: [
      { key: "general", label: "通用", about: "字号、外观、通知和听写。", icon: "gear" },
      { key: "account", label: "账号", about: "工作空间、登录过的电脑和退出登录。", icon: "at" },
      { key: "usage", label: "套餐与用量", about: "本人的额度、用量和用时。", icon: "chart" },
    ],
  },
  {
    label: "办案",
    items: [
      { key: "writing", label: "文书与写作", about: "下载的文书怎么排版，AI 起草时按什么习惯写。", icon: "pen" },
      { key: "databases", label: "专业数据库", about: "连接本所订阅的库，看哪些资料能用。查资料在侧栏“数据库”。", icon: "book" },
      { key: "authorization", label: "客户授权", about: "客户同意用 AI 的依据怎么记，各事项记到哪一步。", icon: "fileCheck" },
    ],
  },
  {
    label: "数据与安全",
    items: [
      { key: "visibility", label: "数据去向", about: "哪些内容会离开这台电脑、发给谁、发之前换掉了什么。", icon: "lock" },
      { key: "backup", label: "备份与安全", about: "电脑坏了或丢了，靠什么把案卷找回来。", icon: "download" },
      { key: "support", label: "帮助与诊断", about: "连不上、打不开时先在这里查；需要时导出诊断信息给客服或 IT。", icon: "question" },
    ],
  },
  {
    label: "团队",
    items: [
      { key: "team", label: "团队", about: "", icon: "users" },
      { key: "admin", label: "管理", about: "谁在什么时候做了什么，以及技术支持。", icon: "list" },
    ],
  },
];

export const SETTINGS_ENTRIES: readonly SettingsEntry[] = ALL.flatMap((g) => g.items);

/** 按工作空间类型与角色给出目录：团队页只在团队空间；管理页只给管理员与合伙人（团队空间里它只剩记录与检测，叫“操作记录”）。 */
export function settingsGroups(f: { teamTab: boolean; adminTab: boolean }): SettingsGroup[] {
  return ALL.map((g) => ({
    ...g,
    items: g.items.filter((i) => (i.key === "team" ? f.teamTab : i.key === "admin" ? f.adminTab : true)).map((i) => (i.key === "admin" && f.teamTab ? { ...i, label: "操作记录" } : i)),
  })).filter((g) => g.items.length > 0);
}
