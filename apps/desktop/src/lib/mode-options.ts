import type { RunMode } from "../api.ts";
import { MODE_HINTS, MODE_LABELS } from "./labels.ts";

/**
 * 一个维度的选项（v9.4 第 20 批，U1 §1.2：原来“标准 · 先给我看计划”是两组概念叠在一个胶囊上）：
 * “先给我看计划”与“直接做”是标准档位的两种做法，和“每步问我 / 放手做 / 只问答”并列成一张单选表。
 */
export interface ModeOption {
  key: "plan" | "direct" | "manual" | "auto" | "chat";
  mode: RunMode;
  planFirst: boolean;
  label: string;
  /** 输入框按钮上的短名 */
  short: string;
  hint: string;
  /** 原厂图标集里的名字 */
  icon: string;
}
export function modeOptions(allowed: readonly RunMode[]): ModeOption[] {
  const all: ModeOption[] = [
    { key: "plan", mode: "default", planFirst: true, label: "先给我看计划（推荐）", short: "先看计划", icon: "check-list", hint: "先列出要做的步骤，你确认后再开始；要联网或用到当事人信息时先问你" },
    { key: "direct", mode: "default", planFirst: false, label: "直接做", short: "直接做", icon: "bolt", hint: MODE_HINTS.default },
    { key: "manual", mode: "manual", planFirst: true, label: MODE_LABELS.manual, short: MODE_LABELS.manual, icon: "hand", hint: MODE_HINTS.manual },
    { key: "auto", mode: "auto", planFirst: false, label: MODE_LABELS.auto, short: MODE_LABELS.auto, icon: "sparkles", hint: MODE_HINTS.auto },
    { key: "chat", mode: "chat", planFirst: false, label: MODE_LABELS.chat, short: MODE_LABELS.chat, icon: "message", hint: MODE_HINTS.chat },
  ];
  return all.filter((o) => allowed.includes(o.mode));
}
/** 胶囊上只写一个短语。 */
export function modeChipLabel(v: { mode: RunMode; planFirst: boolean }): string {
  if (v.mode === "default") return v.planFirst ? "先给我看计划" : "直接做";
  return MODE_LABELS[v.mode].replace("（推荐）", "");
}
/** 开始前确认的“做法”一行（第 27 批，评审 U3-03）：胶囊同名 + 说明的第一分句，如“先给我看计划：先列出要做的步骤，你确认后再开始”。 */
export function modeSheetText(v: { mode: RunMode; planFirst: boolean }): string {
  const o = modeOptions(["chat", "manual", "default", "auto"]).find((x) => isOn(x, v));
  const hint = (o?.hint ?? "").split(/[；;。]/)[0]?.trim();
  return hint ? `${modeChipLabel(v)}：${hint}` : modeChipLabel(v);
}
/** 当前选择落在哪一档。 */
export function modeKey(v: { mode: RunMode; planFirst: boolean }): ModeOption["key"] {
  return v.mode === "default" ? (v.planFirst ? "plan" : "direct") : v.mode;
}
export const isOn = (o: ModeOption, v: { mode: RunMode; planFirst: boolean }) => o.mode === v.mode && (o.mode !== "default" || o.planFirst === v.planFirst);

