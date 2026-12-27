/** 原厂组件包的入口（V56）。产物 vendor/kimi-ui.js 由 scripts/build-kimi-ui.mjs 构建，改这里要重新构建。 */
import { createApp, h, shallowRef, type App, type Component } from 'vue';
import { IconResolverKey } from '@moonshot-ai/app-ui';
import { getIcon, iconSvg, ICONS, type IconName } from '@moonshot-ai/app-ui/icons';
import { createKimiI18n, KimiI18nKey, type KimiI18nApi } from '@moonshot-ai/app-i18n';
import { clientPinia } from '@moonshot-ai/app-client/stores';
import { initClientApi, setKimiClientDeps } from '@moonshot-ai/app-client/client';
import '@moonshot-ai/app-ui/style.css';
import './shell.css';
import ActivityRun from '@kwl-vendor/ActivityRun.vue';
import ThinkingBlock from '@kwl-vendor/ThinkingBlock.vue';
import WorkingIndicator from '@kwl-vendor/WorkingIndicator.vue';
import KimiComposer from './KimiComposer.vue';
import { ComposerHostKey, createHost } from './host';
import { zhOverrides } from './messages';
import type { ComposerHandle, KimiComposerProps, VendorViews, ViewHandle } from './types';

export type * from './types';

const i18n = createKimiI18n({ locale: 'zh' });
i18n.global.mergeLocaleMessage('zh', zhOverrides as never);
setKimiClientDeps({ t: (key, params) => (params === undefined ? i18n.global.t(key) : i18n.global.t(key, params as never)) });

/** 原厂取附件预览时会问客户端接口；我方附件只在本机，预览用本地 blob，这里一律回答“没有” */
const noRemote = new Proxy({}, {
  get: (_t, key) => (key === 'then' ? undefined : String(key).endsWith('Url') ? () => '' : async () => {
    throw new Error(`输入框不支持的远程调用：${String(key)}`);
  }),
});
initClientApi(noRemote as never);

function provideBase(app: App): void {
  app.use(i18n).use(clientPinia);
  app.provide(KimiI18nKey, { t: (key, params) => i18n.global.t(key, params as never) } as KimiI18nApi);
  app.provide(IconResolverKey, (name) => getIcon(name as IconName)?.component);
}

const sayNoMatch = (text?: string): void => {
  const say = text ?? zhOverrides.mention.noMatch;
  if (i18n.global.t('mention.noMatch') !== say) i18n.global.mergeLocaleMessage('zh', { mention: { noMatch: say } } as never);
};

export function mountKimiComposer(el: HTMLElement, initial: KimiComposerProps): ComposerHandle {
  const host = createHost(initial);
  sayNoMatch(initial.mentionEmpty);
  const footer = document.createElement('div');
  footer.className = 'kwl-composer-footer-slot';
  const app = createApp({ render: () => h(KimiComposer, { host, footerEl: footer, ref: 'root' }) });
  provideBase(app);
  app.provide(ComposerHostKey, host);
  const vm = app.mount(el) as unknown as { $refs: { root: { inner: ExposedComposer | null } } };
  const inner = (): ExposedComposer | null => vm.$refs.root?.inner ?? null;
  return {
    footer,
    update: (next) => { host.props = next; sayNoMatch(next.mentionEmpty); },
    focus: () => inner()?.focus(),
    setText: (text) => inner()?.loadForEdit(text),
    getText: () => inner()?.text ?? '',
    openFilePicker: () => inner()?.openFilePicker(),
    addFiles: (files) => inner()?.addFiles(files),
    restore: (draft) => {
      if (typeof draft === 'string') inner()?.loadForEdit(draft);
      else if (draft) inner()?.loadForEdit('', draft);
    },
    clear: () => inner()?.clearAfterDispatch(),
    unmount: () => app.unmount(),
  };
}

const VIEWS: { [K in keyof VendorViews]: Component } = { activity: ActivityRun, thinking: ThinkingBlock, working: WorkingIndicator };
/** 挂一个只管显示的原厂组件；属性整份替换 */
export function mountKimiView<K extends keyof VendorViews>(el: HTMLElement, name: K, initial: VendorViews[K]): ViewHandle<VendorViews[K]> {
  const props = shallowRef(initial);
  const app = createApp({ render: () => h(VIEWS[name], props.value as never) });
  provideBase(app);
  app.mount(el);
  return { update: (next) => { props.value = next; }, unmount: () => app.unmount() };
}

interface ExposedComposer {
  text: string;
  focus(): void;
  loadForEdit(text: string, snapshot?: unknown): void;
  openFilePicker(): void;
  addFiles(files: File[]): void;
  clearAfterDispatch(): void;
}

/** 原厂图标（Kimi 图标集）：React 侧按名字取 SVG 原文，与输入框里的图标同源 */
export function kimiIconSvg(name: string, size: 'sm' | 'md' | 'lg' = 'md'): string {
  return iconSvg(name as IconName, size);
}
export const kimiIconNames: readonly string[] = Object.keys(ICONS);

declare const __kwlStore: { clear(): void };
/** 清掉所有草稿（换账号、退出登录时调用）；草稿本来就只在内存里 */
export function forgetDrafts(): void {
  __kwlStore.clear();
}
