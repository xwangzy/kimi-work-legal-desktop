import type { ComposerHandle, KimiComposerProps, VendorViews, ViewHandle } from "../vendor-entry/types.ts";
export declare function mountKimiComposer(el: HTMLElement, initial: KimiComposerProps): ComposerHandle;
/** 只管显示的原厂组件：活动组、思考块、处理中的动效 */
export declare function mountKimiView<K extends keyof VendorViews>(el: HTMLElement, name: K, initial: VendorViews[K]): ViewHandle<VendorViews[K]>;
export declare function kimiIconSvg(name: string, size?: "sm" | "md" | "lg"): string;
export declare const kimiIconNames: readonly string[];
/** 清掉所有草稿（只在内存里）：换账号、退出登录时调用 */
export declare function forgetDrafts(): void;
