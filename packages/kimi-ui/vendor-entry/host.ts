/**
 * 宿主适配层：代替原厂 `app-client/src/client/useKimiWebClient.ts`（该模块直连 kap-server 的会话与事件流，
 * 我方界面只经业务运行时 API 取数）。原厂 Composer.vue 只用到其中约 45 个成员，这里按同名同型给出，
 * 编程专用的几项（Tower、Swarm、Goal、提示预测、会话引用）固定为关闭。
 * 每个输入框一个宿主实例：经 Vue provide / inject 传入，不做全局单例。
 */
import { computed, inject, shallowReactive, type InjectionKey } from 'vue';
import type { AppModel, AppSkill } from '@moonshot-ai/app-core/api';
import type { KimiComposerProps } from './types';

export interface ComposerHost {
  props: KimiComposerProps;
}

export const ComposerHostKey: InjectionKey<ComposerHost> = Symbol('kwlComposerHost');

export function createHost(initial: KimiComposerProps): ComposerHost {
  return shallowReactive({ props: initial });
}

const off = computed(() => false);
const none = computed(() => null);

export function useKimiWebClient() {
  const host = inject(ComposerHostKey);
  if (!host) throw new Error('输入框没有接到宿主：请经 mountKimiComposer 挂载');
  const p = () => host.props;

  const models = computed<AppModel[]>(() =>
    (p().models ?? []).map((m) => ({
      id: m.id,
      provider: m.provider ?? 'Kimi',
      model: m.id,
      displayName: m.name,
      maxContextSize: m.contextSize ?? 0,
      ...(m.efforts?.length ? { supportEfforts: m.efforts, defaultEffort: m.defaultEffort ?? m.efforts[0] } : {}),
      ...(m.thinking ? { capabilities: [m.thinking === 'toggle' ? 'thinking' : 'always_thinking'] } : {}),
    })),
  );
  const status = computed(() => {
    const m = models.value.find((x) => x.id === p().modelId);
    return {
      model: m?.displayName ?? '',
      modelId: p().modelId ?? '',
      ctxUsed: p().context?.used ?? 0,
      ctxMax: p().context?.max ?? 0,
      permission: p().mode,
      branch: '',
      cwd: '',
      isGitRepo: false,
    };
  });
  const skills = computed<AppSkill[]>(() =>
    (p().skills ?? []).map((s) => ({ name: s.name, description: s.description, path: s.id, source: s.source ?? 'plugin' })),
  );

  return {
    activeSessionId: computed(() => p().scopeKey),
    activeWorkspaceId: computed(() => undefined),
    activeSessionEnvironment: none,
    visibleWorkspace: computed(() => undefined),
    activity: computed(() => (p().running ? 'running' : 'idle')),
    working: computed(() => p().running === true),
    isStartingFirstPrompt: computed(() => p().sending === true),
    inFlight: computed(() => p().sending === true),
    queued: computed(() => []),
    compaction: none,
    pendingCompaction: none,
    searchFiles: async (query: string, opts?: { signal?: AbortSignal }) =>
      (await p().searchFiles?.(query, opts?.signal)) ?? [],
    uploadImage: async (file: Blob, name?: string, onProgress?: (loaded: number, total: number) => void, signal?: AbortSignal) =>
      (await p().upload?.(file, name ?? (file instanceof File ? file.name : '未命名文件'), { onProgress, signal })) ?? null,
    canMention: computed(() => p().searchFiles !== undefined),
    filesEntry: computed(() => p().filesEntry ?? { name: 'composer.addFiles', desc: 'composer.addFilesDesc' }),
    canUpload: computed(() => p().upload !== undefined),
    extraAddItems: computed(() => p().addItems ?? []),
    pickAddItem: (id: string) => p().onAddItem?.(id),
    pickFiles: computed(() => p().pickFiles),
    runModes: computed(() => p().modes ?? []),
    modelMenuOptions: computed(() => (p().modelOptions ?? []).map((o) => ({ ...o, placement: 'actions' as const }))),
    pickModelOption: (id: string) => p().onModelOption?.(id),
    status,
    thinking: computed(() => p().effort),
    planMode: off,
    planArmed: off,
    swarmMode: off,
    towerMode: off,
    goalMode: off,
    goal: none,
    activationBadges: none,
    models,
    recentModelIds: computed(() => p().recentModelIds ?? []),
    skills,
    skillsLoaded: computed(() => p().skills !== undefined),
    chatGateVerdict: computed(() => (p().models === undefined ? 'hidden' : 'ok')),
    experimentalFlags: computed<Record<string, boolean>>(() => ({})),
    config: none,
    turns: computed(() => []),
    notify: (n: { severity: string; title: string; message?: string }) => p().onNotify?.(n),
    togglePlanMode: () => {},
    toggleSwarmMode: () => {},
    toggleTowerMode: () => {},
    toggleGoalMode: () => {},
    setThinking: (level: string) => p().onEffort?.(level),
    setSessionModel: async (_sid: string, id: string) => p().onModel?.(id),
    setPermission: (mode: string) => p().onMode?.(mode),
    selectModel: async (id: string) => {
      p().onModel?.(id);
      return true;
    },
    saveModelSelection: async () => true,
    refreshAllProviders: async () => ({ changed: [], unchanged: [], failed: [] }),
    sessionMentionsAvailable: off,
    sessionMentionCandidates: computed(() => []),
    searchSessionMentions: async () => [],
    sessionLinkTitle: () => undefined,
    loadSessionLinkTitle: async () => undefined,
    promptPrediction: none,
    promptPredictionHasTurn: off,
    promptPredictionPending: none,
    handlePromptPredictionInput: () => {},
    handlePromptPredictionSubmit: () => {},
    acceptPromptPrediction: () => null,
    cancelScheduledCompaction: () => {},
  };
}
