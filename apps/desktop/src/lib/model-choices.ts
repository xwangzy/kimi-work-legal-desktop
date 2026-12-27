/**
 * 云端模型目录 → 选择器选项（第 66 批 V40 P0-4）。纯函数，首页、开始面板共用。
 * 不可用的（套餐不含、已停用、未定价、无线路、不支持工具调用）照样列出、置灰并写原因，律师知道“有这个模型、为什么不能选”。
 */
import type { ModelCatalogView } from "../api.ts";
import type { ModelCatalogProblem, ModelChoice } from "../components/ModelPicker.tsx";
import type { ComposerModel, ComposerModelOption } from "@zr-legal/kimi-ui";

export function modelChoices(v: Pick<ModelCatalogView, "models" | "default">): ModelChoice[] {
  return v.models.map((m) => ({ id: m.id, label: m.label, description: m.description, available: m.available, reasonText: m.reason_text, isDefault: m.id === v.default }));
}

/** 当前所选模型的显示名（找不到时回到缺省；都没有为 null）。 */
export function modelLabelOf(v: Pick<ModelCatalogView, "models" | "default" | "selected"> | null | undefined): string | null {
  if (!v) return null;
  return (v.models.find((m) => m.id === v.selected) ?? v.models.find((m) => m.id === v.default))?.label ?? null;
}

/**
 * 选项 → 原厂输入框的模型菜单（V56）：能用的进清单；暂时不能用的排在下面、置灰写原因；目录没更新成功时多一行“重试”。
 * 一个都不能用（目录还没与云端核对）时照样显示清单，免得律师以为没有模型。
 */
export function composerModels(choices: readonly ModelChoice[] | undefined, problem?: ModelCatalogProblem | null): { models: ComposerModel[]; options: ComposerModelOption[] } {
  if (!choices?.length) return { models: [{ id: "k3", name: "K3" }], options: problem ? [retryOption(problem)] : [] };
  const usable = choices.filter((c) => c.available);
  const off = usable.length > 0 ? choices.filter((c) => !c.available) : [];
  return {
    models: (usable.length > 0 ? usable : choices).map((c) => ({ id: c.id, name: c.label })),
    options: [...off.map((c) => ({ id: `off:${c.id}`, label: c.label, disabled: true, ...(c.reasonText ? { description: c.reasonText } : {}) })), ...(problem ? [retryOption(problem)] : [])],
  };
}
const retryOption = (p: ModelCatalogProblem): ComposerModelOption => ({ id: "retry", label: p.onRetry ? "重新取模型列表" : "模型列表没有更新", description: p.text, disabled: !p.onRetry });
