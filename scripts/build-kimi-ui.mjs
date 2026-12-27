/**
 * 原厂组件包制品（V56：界面直接复用 Kimi Code Desktop 的组件，而不是照着样子重画）。
 * 输入：third_party/kimi-code（与引擎同一提交：Desktop 1.8.0 / CLI 2.11.0，MIT）里的 app-* 包 + packages/kimi-ui/vendor-entry。
 * 输出：packages/kimi-ui/vendor/{kimi-ui.js,kimi-ui.css,icons.js,BUILD.json,LICENSES.md}。制品进仓库，日常开发与打包不需要原厂源码。
 * 用法：node scripts/build-kimi-ui.mjs；KWL_KC 指定原厂源码目录（缺省 third_party/kimi-code，需已装 app-* 依赖）。
 *   加 --check 只核对文本（改动点、宿主接口、文案键）能不能对上，不装依赖、不出制品；对不上的逐条列出，退出码 1。升级检查用它。
 *
 * 对原厂源码只做三类改动，都在内存里做、逐条断言原文仍在，原厂升级后对不上就构建失败（不会悄悄失效）：
 *   1) 模块替换：useKimiWebClient.ts → vendor-entry/host.ts
 *   2) PATCHES：下表的文本替换（KU-n）
 *   3) SWAPS：活动组引用的几个模块换成我方的（步骤行、计数的说法、浏览器操作）
 */
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const KC = resolve(process.env.KWL_KC ?? resolve(root, "third_party/kimi-code"));
const entryDir = resolve(root, "packages/kimi-ui/vendor-entry");
const outDir = resolve(process.env.KWL_KIMI_UI_OUT ?? resolve(root, "packages/kimi-ui/vendor"));

const COMPOSER = "packages/app-components/src/composer/Composer.vue";
const MODEL_MENU = "packages/app-components/src/composer/ModelSelectMenu.vue";
/** @type {{id: string, why: string, file: string, from: string, to: string}[]} */
const PATCHES = [
  {
    id: "KU-1",
    why: "「＋」菜单：去掉 Goal / Plan / Swarm 三个编程模式，换成宿主给的条目（材料、方法、事项）",
    file: COMPOSER,
    from: `  items.push({ id: 'goal', icon: 'target', nameKey: 'status.goalLabel', descKey: 'composer.addGoalDesc', action: onAddGoalMode });
  items.push({ id: 'plan', icon: 'file-edit', nameKey: 'status.planLabel', descKey: 'composer.addPlanDesc', action: onAddPlanMode });
  items.push({ id: 'swarm', icon: 'sparkles', nameKey: 'status.swarmLabel', descKey: 'composer.addSwarmDesc', action: onAddSwarmMode });
`,
    to: `  if (!isMobile.value) {
    if (client.canMention.value) items.push({ id: 'mention', icon: 'at', nameKey: 'composer.addMention', descKey: 'composer.addMentionDesc', action: onAddMentionMenu });
    if (skills.value.length > 0) items.push({ id: 'slash', icon: 'skill', nameKey: 'composer.addSlash', descKey: 'composer.addSlashDesc', action: onAddSlashMenu });
  }
  for (const extra of client.extraAddItems.value) {
    items.push({ id: extra.id, icon: extra.icon as IconName, nameKey: extra.label, descKey: extra.desc, action: () => { closeAddMenu(); client.pickAddItem(extra.id); } });
  }
`,
  },
  {
    id: "KU-2",
    why: "没有上传能力时不出现附件入口（原厂的上传函数恒在）",
    file: COMPOSER,
    from: "const hasUpload = computed(() => !!uploadImage);",
    to: "const hasUpload = computed(() => client.canUpload.value);",
  },
  {
    id: "KU-3",
    why: "不给运行方式时不出现该按钮（问答没有这一项）",
    file: COMPOSER,
    from: `<Tooltip v-if="status && !isSideChat" :text="toolbarLabelsCollapsed ? permLabel : null">`,
    to: `<Tooltip v-if="status && status.permission !== undefined && !isSideChat" :text="toolbarLabelsCollapsed ? permLabel : null">`,
  },
  {
    id: "KU-4",
    why: "运行方式的档位、说明由宿主给（随本所策略增减），不是危险等级，不用警示色",
    file: COMPOSER,
    from: `const PERM_MODES: { mode: PermissionMode; icon: IconName; color: string; labelKey: string; descKey: string }[] = [
  { mode: 'manual', icon: 'hand', color: 'var(--color-text)', labelKey: 'status.permissionManual', descKey: 'status.permissionManualDesc' },
  { mode: 'yolo', icon: 'shield-question', color: 'var(--color-warning)', labelKey: 'status.permissionYolo', descKey: 'status.permissionYoloDesc' },
  { mode: 'auto', icon: 'full-access', color: 'var(--color-danger)', labelKey: 'status.permissionAuto', descKey: 'status.permissionAutoDesc' },
];
`,
    to: `const PERM_MODES = computed<{ mode: PermissionMode; icon: IconName; color: string; labelKey: string; descKey: string }[]>(() =>
  client.runModes.value.map((m) => ({ mode: m.id as PermissionMode, icon: m.icon as IconName, color: 'var(--color-text)', labelKey: m.label, descKey: m.desc })));
`,
  },
  { id: "KU-5a", why: "同 KU-4", file: COMPOSER, from: "...PERM_MODES.map((opt) => measureTextWidth(", to: "...PERM_MODES.value.map((opt) => measureTextWidth(" },
  { id: "KU-5b", why: "同 KU-4", file: COMPOSER, from: "computed(() => PERM_MODES.find(", to: "computed(() => PERM_MODES.value.find(" },
  { id: "KU-5c", why: "同 KU-4", file: COMPOSER, from: "computed<NativeMenuItem[]>(() => PERM_MODES.map(", to: "computed<NativeMenuItem[]>(() => PERM_MODES.value.map(" },
  { id: "KU-5d", why: "同 KU-4", file: COMPOSER, from: "if (PERM_MODES.some(", to: "if (PERM_MODES.value.some(" },
  {
    id: "KU-6",
    why: "把正文与文件选择交给外壳（输入即匹配方法、别处的“上传”按钮）",
    file: COMPOSER,
    from: "defineExpose({ loadForEdit, rememberInHistory,",
    to: "defineExpose({ text, attached: activeAttachmentEntries, openFilePicker: onAddFiles, loadForEdit, rememberInHistory,",
  },
  {
    id: "KU-7",
    why: "「/」菜单只列法律方法，不列 /new /compact /undo 等编程命令",
    file: "packages/app-core/src/lib/slashCommands.ts",
    from: "export const SLASH_COMMANDS: SlashCommand[] = [",
    to: "export const SLASH_COMMANDS: SlashCommand[] = ([] as SlashCommand[]); export const VENDOR_SLASH_COMMANDS: SlashCommand[] = [",
  },
  {
    id: "KU-8",
    why: "同 KU-7：/plan /goal /swarm 单独输入时不切模式",
    file: "packages/app-core/src/lib/slashCommands.ts",
    from: "  return Object.hasOwn(MODE_COMMANDS, bare) ? MODE_COMMANDS[bare as keyof typeof MODE_COMMANDS] : undefined;",
    to: "  return undefined;",
  },
  {
    id: "KU-9",
    why: "同 KU-4：运行方式按钮不用警示色",
    file: COMPOSER,
    from: ".perm-pill.perm-yolo {\n  color: var(--color-warning);\n}\n.perm-pill.perm-auto {\n  color: var(--color-danger);\n}",
    to: ".perm-pill {\n  color: var(--color-text-muted);\n}",
  },
  {
    id: "KU-10",
    why: "只有一家供应商时：不列“最近使用”（与下面的列表重复）",
    file: COMPOSER,
    from: "  recentModels: recentModelsSnapshot.value,\n",
    to: "  recentModels: menuProviders.value.length > 1 ? recentModelsSnapshot.value : [],\n",
  },
  {
    id: "KU-11",
    why: "只有一家供应商时：不出现“切换供应商”",
    file: MODEL_MENU,
    from: "  if (props.payload.providers.length > 0) {\n    rows.push({ key: 'action:provider'",
    to: "  if (props.payload.providers.length > 1) {\n    rows.push({ key: 'action:provider'",
  },
  {
    id: "KU-12",
    why: "同 KU-11（模板）",
    file: MODEL_MENU,
    from: `          v-if="props.payload.providers.length > 0"\n          :ref="setRowElement('action:provider')"`,
    to: `          v-if="props.payload.providers.length > 1"\n          :ref="setRowElement('action:provider')"`,
  },
  {
    id: "KU-13",
    why: "模型没有可调的思考强度时，不留一行灰掉的“思考强度 不支持”",
    file: MODEL_MENU,
    from: "  rows.push({\n    key: 'action:effort',",
    to: "  if (effortExpandable.value) rows.push({\n    key: 'action:effort',",
  },
  {
    id: "KU-14",
    why: "同 KU-13（模板）；两行都没有时连分隔线一起收掉",
    file: MODEL_MENU,
    from: `    <template v-if="!searching">\n      <div class="mqm-divider" />\n\n      <div class="mqm-actions">`,
    to: `    <template v-if="!searching && (effortExpandable || props.payload.providers.length > 1 || actionOptions.length > 0)">\n      <div class="mqm-divider" />\n\n      <div class="mqm-actions">`,
  },
  {
    id: "KU-15",
    why: "同 KU-13（模板）",
    file: MODEL_MENU,
    from: `        <div\n          :ref="setRowElement('action:effort')"`,
    to: `        <div\n          v-if="effortExpandable"\n          :ref="setRowElement('action:effort')"`,
  },
  {
    id: "KU-16",
    why: "只有一家供应商、型号不多时不出现搜索框",
    file: MODEL_MENU,
    from: `    <div class="mqm-divider" />\n\n    <div class="mqm-search">`,
    to: `    <div v-if="props.payload.providers.length > 1 || props.payload.models.length > 8" class="mqm-divider" />\n\n    <div v-if="props.payload.providers.length > 1 || props.payload.models.length > 8" class="mqm-search">`,
  },
  {
    id: "KU-17",
    why: "模型菜单用原厂留好的选项位：暂时不能用的型号写明原因，目录没更新成功时可重试",
    file: COMPOSER,
    from: "  effortDescriptions: menuEffortDescriptions.value,\n}));",
    to: "  effortDescriptions: menuEffortDescriptions.value,\n  options: client.modelMenuOptions.value,\n}));",
  },
  {
    id: "KU-18",
    why: "同 KU-17：点选项交给宿主",
    file: COMPOSER,
    from: "  if (action.type === 'select-option') return;",
    to: "  if (action.type === 'select-option') { client.pickModelOption(action.optionId); return; }",
  },
  {
    id: "KU-19",
    why: "选文件走宿主的系统对话框（只拿一次性句柄，文件内容不进界面）；宿主没给时仍用原厂的选择框",
    file: COMPOSER,
    from: "    document.activeElement.blur();\n  }\n  closeAddMenu();\n  openFilePicker();\n}",
    to: "    document.activeElement.blur();\n  }\n  closeAddMenu();\n  const pick = client.pickFiles.value;\n  if (pick === undefined) { openFilePicker(); return; }\n  void pick().then((files) => { if (files.length > 0) addFiles(files); });\n}",
  },
  {
    id: "KU-20",
    why: "思考强度写中文（原厂直接显示接口里的英文档位）",
    file: "packages/app-core/src/lib/modelThinking.ts",
    from: "  return effort.length === 0 ? effort : effort.charAt(0).toUpperCase() + effort.slice(1);",
    to: "  const zh: Record<string, string> = { on: '深度思考', off: '快速回答', low: '低', medium: '中', high: '高', max: '最高' };\n  return zh[effort] ?? effort;",
  },
  {
    id: "KU-21",
    why: "附件入口的名字由宿主给：事项里是“材料”，问答里是“文件”",
    file: COMPOSER,
    from: "nameKey: 'composer.addFiles', descKey: 'composer.addFilesDesc', action: onAddFiles });",
    to: "nameKey: client.filesEntry.value.name, descKey: client.filesEntry.value.desc, action: onAddFiles });",
  },
  {
    id: "KU-22",
    why: "拖放已被页面别处接住（事项材料区、材料弹层）时，整窗拖放不再收一次，免得同一份文件导入两遍",
    file: "packages/app-client/src/composables/useAttachmentUpload.ts",
    from: "    resetAllDragOver();\n    if (dropSurfaceHidden()) return;",
    to: "    resetAllDragOver();\n    if (e.defaultPrevented || dropSurfaceHidden()) return;",
  },
  {
    id: "KU-23",
    why: "用时一种写法：全软件都写“4 分 12 秒”（原厂 1.8.0 起中文写“4 分钟 12 秒”）",
    file: "packages/app-core/src/lib/formatDuration.ts",
    from: "  minutes: '分钟',",
    to: "  minutes: '分',",
  },
  {
    id: "KU-23b",
    why: "同 KU-23：中文一律用上面这组单位，不经浏览器自带的格式化",
    file: "packages/app-core/src/lib/formatDuration.ts",
    from: "const formatter = getDurationFormatter(locale, chinese ? 'short' : 'narrow', display);",
    to: "const formatter = chinese ? null : getDurationFormatter(locale, 'narrow', display);",
  },
  {
    id: "KU-24",
    why: "过程行念给读屏软件的状态写中文（原厂直接念 running、done）",
    file: "packages/app-components/src/chat/ActivityRun.vue",
    from: `<span class="ar-sr-only" role="status">{{ runStatus }}</span>`,
    to: `<span class="ar-sr-only" role="status">{{ { running: '正在做', error: '有一步没做成', done: '做完了' }[runStatus] }}</span>`,
  },
  {
    id: "KU-25",
    why: "当前事项的标识由宿主给（1.8.0 起原厂改从自己的工作区列表里取，那份列表要连它的本机服务）",
    file: COMPOSER,
    from: "const { activeWorkspaceId, visibleWorkspace } = useWorkspaceViews();",
    to: "const activeWorkspaceId = client.activeWorkspaceId;\nconst visibleWorkspace = client.visibleWorkspace;",
  },
  {
    id: "KU-26",
    why: "同 KU-25：「@」搜的是本事项材料，由宿主给（原厂改从自己的工作区文件里搜）",
    file: COMPOSER,
    from: "const { searchFiles } = useWorkspaceFiles();",
    to: "const searchFiles = client.searchFiles;",
  },
  {
    id: "KU-27a",
    why: "不为粘贴的网址去读网页标题（1.8.0 新增；会让客户端直接去连律师粘贴的网站）",
    file: COMPOSER,
    from: "    resolveLinkTitle: resolveComposerLinkTitle,\n",
    to: "",
  },
  { id: "KU-27b", why: "同 KU-27a（引入）", file: COMPOSER, from: `import { resolveComposerLinkTitle } from ${"'./linkTitleResolver'"};\n`, to: "" },
  {
    id: "KU-28",
    why: "粘贴、拖入的网址照旧是普通文字（1.8.0 起变成一粒带名字的链接；从网页复制的公司名、案件名会悄悄带上网址，一起交给助手）",
    file: "packages/app-composer/src/runtime/createEditor.ts",
    from: "function clipboardLinkData(data: DataTransfer | null): ClipboardLink | null {\n  if (!data) return null;\n",
    to: "function clipboardLinkData(_data: DataTransfer | null): ClipboardLink | null {\n  const data = null as DataTransfer | null;\n  if (!data) return null;\n",
  },
  {
    id: "KU-29a",
    why: "活动组标题的提示只在被截断时出现：没截断时它与标题一字不差，还盖住上面的正文",
    file: "packages/app-components/src/chat/ActivityRun.vue",
    from: `<Tooltip v-if="showHead" :text="plainTitle">`,
    to: `<Tooltip v-if="showHead" :text="headClipped ? plainTitle : null">`,
  },
  {
    id: "KU-29b",
    why: "同 KU-29a（量一下有没有截断）",
    file: "packages/app-components/src/chat/ActivityRun.vue",
    from: "const headEl = ref<HTMLElement | null>(null);",
    to: "const headEl = ref<HTMLElement | null>(null);\nconst headClipped = ref(false);\nfunction measureHead(e: Event) {\n  const el = (e.currentTarget as HTMLElement).querySelector('.ar-sum');\n  headClipped.value = !!el && el.scrollWidth > el.clientWidth + 1;\n}",
  },
  {
    id: "KU-29c",
    why: "同 KU-29a（模板）",
    file: "packages/app-components/src/chat/ActivityRun.vue",
    from: `          @click="toggle"\n        >\n          <span class="ar-sr-only"`,
    to: `          @pointerenter="measureHead"\n          @focusin="measureHead"\n          @click="toggle"\n        >\n          <span class="ar-sr-only"`,
  },
];

/** 我方入口按名字取的原厂组件。 */
const CHAT = "packages/app-components/src/chat";
const VENDOR = { Composer: COMPOSER, ActivityRun: `${CHAT}/ActivityRun.vue`, ThinkingBlock: `${CHAT}/ThinkingBlock.vue`, WorkingIndicator: `${CHAT}/WorkingIndicator.vue`, ToolDisclosure: `${CHAT}/tool-calls/ToolDisclosure.vue` };
/**
 * 活动组（ActivityRun）引用的几个模块换成我方的：编程工具卡换成一种中文步骤行，计数的说法换成律师的步骤名，
 * 浏览器操作与调试行我方没有。其余（折叠、动效、计时、思考块）全是原厂的。
 */
const SWAPS = {
  "./ToolCall.vue": "activity/StepRow.vue",
  "../lib/activitySummary": "activity/summary.ts",
  "./ContextCueRow.vue": "activity/Empty.vue",
  "./RequestDebugRow.vue": "activity/Empty.vue",
  "./tool-calls/browser/BrowserReceiptStrip.vue": "activity/Empty.vue",
  "./tool-calls/browser/BrowserLiveEntry.vue": "activity/Empty.vue",
  "./tool-calls/browser/BrowserRetryRun.vue": "activity/Empty.vue",
  "./tool-calls/browserToolPresentation": "activity/browser-off.ts",
  "./tool-calls/browserRetries": "activity/browser-off.ts",
};

if (!existsSync(resolve(KC, COMPOSER))) throw new Error(`没有原厂界面源码：${resolve(KC, COMPOSER)}`);
const mismatches = textMismatches();
if (process.argv.includes("--check")) {
  console.log(mismatches.length === 0 ? `界面改动 ${PATCHES.length} 条、宿主接口与文案键都对得上` : mismatches.join("\n"));
  process.exit(mismatches.length === 0 ? 0 : 1);
}
if (mismatches.length > 0) throw new Error(`原厂界面变了，先改对再构建：\n${mismatches.join("\n")}`);
// 往仓库里出制品时，源码必须和引擎同一个提交（拿错目录会悄悄退回旧版界面；试新版请用 KWL_KIMI_UI_OUT 出到别处）
const git = (...a) => execFileSync("git", ["-C", KC, ...a], { encoding: "utf8" }).trim();
const pinned = JSON.parse(readFileSync(resolve(root, "packages/kap-host/vendor/kap-embed/BUILD.json"), "utf8")).upstream_commit;
if (!process.env.KWL_KIMI_UI_OUT && git("rev-parse", "HEAD") !== pinned) throw new Error(`源码不是引擎用的那个提交：引擎 ${pinned.slice(0, 9)}，${KC} 是 ${git("rev-parse", "HEAD").slice(0, 9)}`);

/** 只看文本，列出全部对不上的地方。 */
function textMismatches() {
  const out = [];
  const source = (file) => (existsSync(resolve(KC, file)) ? readFileSync(resolve(KC, file), "utf8") : null);
  for (const p of PATCHES) if (source(p.file)?.split(p.from).length !== 2) out.push(`${p.id} 对不上（${p.file}）：${p.why}`);

  // host.ts 顶替原厂的 useKimiWebClient：输入框从它身上取的每个成员都要有，少了要到运行时才报错。
  // 制品里只有输入框用到它（vendor.test.ts 核对），别的文件里的那些调用没有进制品
  const given = new Set([...readFileSync(resolve(entryDir, "host.ts"), "utf8").split("\n  return {\n").at(-1).matchAll(/^    (\w+)(?=[:,])/gm)].map((m) => m[1]));
  const { vendorFiles } = JSON.parse(readFileSync(resolve(root, "packages/kimi-ui/vendor/BUILD.json"), "utf8"));
  const used = [source(COMPOSER) ?? "", ...PATCHES.filter((p) => p.file === COMPOSER).map((p) => p.to)].join("\n");
  for (const name of new Set([...used.matchAll(/\bclient\.(\w+)/g)].map((m) => m[1]))) if (!given.has(name)) out.push(`host.ts 缺 ${name}（输入框要用）`);
  for (const file of vendorFiles) if (source(file) === null) out.push(`制品用到的原厂文件不在了：${file}`);

  for (const [name, file] of Object.entries(VENDOR)) if (source(file) === null) out.push(`原厂没有 ${name}（${file}）`);
  for (const id of Object.keys(SWAPS)) if (!source(VENDOR.ActivityRun)?.includes(`from '${id}'`)) out.push(`活动组不再引用 ${id}：替换表要改`);

  // 文案覆盖的每个键都要在原厂中文文案里找得到，否则改名后会悄悄失效
  const overrides = readFileSync(resolve(entryDir, "messages.ts"), "utf8");
  for (const [, section, body] of overrides.matchAll(/^  (\w+): \{\n([\s\S]*?)^  \},$/gm)) {
    const vendorText = source(`packages/app-i18n/src/locales/zh/${section}.ts`) ?? "";
    for (const [, key] of body.matchAll(/^    (\w+):/gm)) if (!new RegExp(`^\\s+${key}:`, "m").test(vendorText)) out.push(`文案键 ${section}.${key} 在原厂已不存在`);
  }
  return out;
}

mkdirSync(outDir, { recursive: true });
// 图标集（@iconify-json/*）由 unplugin-icons 从当前目录找
process.chdir(resolve(KC, "apps/desktop"));
const need = createRequire(resolve(KC, "packages/vite-preset/package.json"));
const vite = await import(pathToFileURL(need.resolve("vite")).href);
const presetBuild = await vite.build({
  // 预设本身是 ts：先打成一个临时模块再用（不引入另一套构建工具）
  configFile: false, logLevel: "error", root: resolve(KC, "packages/vite-preset"),
  build: { ssr: resolve(KC, "packages/vite-preset/src/index.ts"), write: false, rollupOptions: { external: [/^[^./]/] } },
});
const presetPath = resolve(KC, "packages/vite-preset/node_modules/.kwl-preset.mjs");
writeFileSync(presetPath, (Array.isArray(presetBuild) ? presetBuild[0] : presetBuild).output[0].code);
const { kimiRendererViteConfig } = await import(`${pathToFileURL(presetPath).href}?t=${Date.now()}`);

const applied = new Map(PATCHES.map((p) => [p.id, false]));
const clientFile = resolve(KC, "packages/app-client/src/client/useKimiWebClient.ts");
const appImporter = resolve(KC, "apps/desktop/src/renderer/main.ts");

const overlay = {
  name: "kwl-overlay",
  enforce: "pre",
  async resolveId(id, importer) {
    const own = /^@kwl-vendor\/(\w+)\.vue$/.exec(id)?.[1];
    if (own) return resolve(KC, VENDOR[own]);
    if (SWAPS[id] && importer?.split("?")[0] === resolve(KC, VENDOR.ActivityRun)) return resolve(entryDir, SWAPS[id]);
    if (importer?.startsWith(`${entryDir}/`) && !id.startsWith(".") && !id.startsWith("/") && !id.startsWith("\0")) {
      return this.resolve(id, appImporter, { skipSelf: true });
    }
    if (importer?.startsWith(KC) && id.includes("useKimiWebClient")) {
      const r = await this.resolve(id, importer, { skipSelf: true });
      if (r?.id === clientFile) return resolve(entryDir, "host.ts");
    }
    return null;
  },
  load(id) {
    const rel = relative(KC, id).replaceAll("\\", "/");
    const mine = PATCHES.filter((p) => p.file === rel);
    if (mine.length === 0) return null;
    let code = readFileSync(id, "utf8");
    for (const p of mine) {
      code = code.replace(p.from, () => p.to);
      applied.set(p.id, true);
    }
    return code;
  },
};

const preset = kimiRendererViteConfig({
  // plugin-vue 对 vue 去重时按 root 解析：root 必须落在原厂依赖树里
  root: resolve(KC, "apps/desktop"),
  iconsDir: resolve(KC, "packages/app-ui/src/icons/kimi"),
  defines: { __KIMI_DEV_PROXY_TARGET__: '""', __KIMI_CLIENT_VERSION__: '"kwl"', __KIMI_CODE_DESKTOP__: "false", "process.env.NODE_ENV": '"production"', __VUE_OPTIONS_API__: "true", __VUE_PROD_DEVTOOLS__: "false" },
});
/**
 * 原厂把草稿、附件记录明文写进 localStorage。律师写的是案情，不能这样留在磁盘上：
 * 制品里所有浏览器存储一律换成本进程内存，退出即无；换账号时由 forgetDrafts() 清空。
 */
const MEMORY_STORE = `const __kwlStore = (() => { const m = new Map(); return { getItem: (k) => m.get(String(k)) ?? null, setItem: (k, v) => void m.set(String(k), String(v)), removeItem: (k) => void m.delete(String(k)), clear: () => m.clear(), key: (i) => [...m.keys()][i] ?? null, get length() { return m.size; } }; })();\n`;
const STORE_USE = /(?:\b(?:globalThis|window)\??\.)?\b(?:localStorage|sessionStorage)\b(?=\??\.|\s*;|\s*\)|\s*===)/g;
const modules = new Set();
await vite.build({
  ...preset,
  configFile: false,
  logLevel: "warn",
  plugins: [overlay, ...preset.plugins, { name: "kwl-memory-store", renderChunk: (code) => MEMORY_STORE + code.replace(STORE_USE, "__kwlStore") }, { name: "kwl-modules", generateBundle(_o, bundle) { for (const c of Object.values(bundle)) for (const m of Object.entries(c.modules ?? {})) if (m[1].renderedLength > 0) modules.add(m[0].split("?")[0]); } }],
  define: { ...preset.define, __KIMI_BUILD_TIME__: '""', __KIMI_COMMIT_SHA__: '""', __KIMI_BRANCH__: '""' },
  build: {
    target: "es2022", outDir, emptyOutDir: false, minify: false, cssMinify: false, sourcemap: false, assetsInlineLimit: 0,
    lib: { entry: resolve(entryDir, "index.ts"), formats: ["es"], fileName: () => "kimi-ui.js", cssFileName: "kimi-ui" },
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
});
for (const [id, ok] of applied) if (!ok) throw new Error(`${id} 没有用上：目标文件没进制品`);

// 图标：React 侧只要图形数据，不该为几个图标把整个输入框包拉进来
const iconBuild = await vite.build({
  ...preset, configFile: false, logLevel: "error", plugins: [overlay, ...preset.plugins],
  build: { ssr: resolve(entryDir, "icons.ts"), write: false, target: "es2022", rollupOptions: { output: { inlineDynamicImports: true } } },
  ssr: { noExternal: true },
});
const iconChunk = (Array.isArray(iconBuild) ? iconBuild[0] : iconBuild).output.find((c) => c.type === "chunk");
for (const m of Object.keys(iconChunk.modules)) modules.add(m.split("?")[0]);
const iconTmp = resolve(KC, "packages/vite-preset/node_modules/.kwl-icons.mjs");
writeFileSync(iconTmp, iconChunk.code);
const svgs = (await import(`${pathToFileURL(iconTmp).href}?t=${Date.now()}`)).default;
// ft-*（各编程语言的文件类型标志）用不上，不带
const iconRows = Object.entries(svgs).filter(([name]) => !name.startsWith("ft-")).sort(([a], [b]) => a.localeCompare(b)).map(([name, svg]) => {
  const m = /^\s*(?:<\?xml[^>]*>\s*)?<svg\b([^>]*)>([\s\S]*)<\/svg>\s*$/.exec(svg);
  if (!m) throw new Error(`图标 ${name} 不是一段 svg`);
  if (/<script|\son\w+=|href=/i.test(m[2])) throw new Error(`图标 ${name} 里有脚本或外链`);
  const attr = (k, d) => new RegExp(`\\s${k}="([^"]*)"`).exec(m[1])?.[1] ?? d;
  const stroke = attr("stroke") ? `, stroke: ${JSON.stringify([attr("stroke"), attr("stroke-width", "2"), attr("stroke-linecap", "butt"), attr("stroke-linejoin", "miter")])}` : "";
  return `  ${JSON.stringify(name)}: { box: ${JSON.stringify(attr("viewBox", "0 0 24 24"))}, fill: ${JSON.stringify(attr("fill", "currentColor"))}, body: ${JSON.stringify(m[2].trim())}${stroke} },`;
});
writeFileSync(resolve(outDir, "icons.js"), `/** 原厂图标集的图形数据，由 scripts/build-kimi-ui.mjs 生成，不要手改。 */\nexport const ICONS = {\n${iconRows.join("\n")}\n};\n`);

const left = readFileSync(resolve(outDir, "kimi-ui.js"), "utf8").split("\n").filter((l) => /\b(localStorage|sessionStorage|indexedDB)\b/.test(l) && !/^\s*\w+: "/.test(l));
if (left.length > 0) throw new Error(`制品里还有浏览器存储：\n${left.slice(0, 5).join("\n")}`);

// 随制品分发的开源许可：原厂（MIT）与实际打进制品的每个依赖
const pkgDirs = new Map();
for (const m of modules) {
  const hit = /^(.*\/node_modules\/((?:@[^/]+\/)?[^/]+))\//.exec(m.replace(/^\0/, ""));
  if (hit && existsSync(resolve(hit[1], "package.json"))) pkgDirs.set(hit[2], hit[1]);
}
for (const set of new Set([...modules].map((m) => /~icons\/([a-z0-9-]+)\//.exec(m)?.[1]).filter(Boolean))) {
  const dir = resolve(KC, "node_modules/@iconify-json", set);
  if (existsSync(dir)) pkgDirs.set(`@iconify-json/${set}`, realpathSync(dir));
}
const licenses = [["Kimi Code（app-* 界面包）", "", readFileSync(resolve(KC, "LICENSE"), "utf8")]];
for (const [name, dir] of [...pkgDirs].sort(([a], [b]) => a.localeCompare(b))) {
  const pkg = JSON.parse(readFileSync(resolve(dir, "package.json"), "utf8"));
  const file = readdirSync(dir).find((f) => /^(licen[cs]e|copying)/i.test(f));
  licenses.push([name, `${pkg.version}，${typeof pkg.license === "string" ? pkg.license : "许可见原文"}`, file ? readFileSync(resolve(dir, file), "utf8") : "（包内未附许可原文）"]);
}
writeFileSync(resolve(outDir, "LICENSES.md"), `# 随输入框制品分发的开源组件\n\n由 scripts/build-kimi-ui.mjs 生成，不要手改。\n\n${licenses.map(([n, v, t]) => `## ${n}${v ? ` ${v}` : ""}\n\n\`\`\`\n${t.trim()}\n\`\`\`\n`).join("\n")}`);

// git 按 LF 存：先统一换行再算摘要，检出后才对得上
for (const f of ["kimi-ui.js", "kimi-ui.css", "icons.js", "LICENSES.md"]) writeFileSync(resolve(outDir, f), readFileSync(resolve(outDir, f), "utf8").replace(/\r\n?/g, "\n"));
const sha = (f) => createHash("sha256").update(readFileSync(resolve(outDir, f))).digest("hex");
const vendorFiles = [...modules].filter((m) => m.startsWith(KC) && !m.includes("/node_modules/")).map((m) => relative(KC, m)).sort();
const deps = [...new Set([...modules].map((m) => /\/node_modules\/(?:\.pnpm\/[^/]+\/node_modules\/)?((?:@[^/]+\/)?[^/]+)\//.exec(m)?.[1]).filter(Boolean))].sort();
writeFileSync(resolve(outDir, "BUILD.json"), `${JSON.stringify({
  upstreamCommit: git("rev-parse", "HEAD"),
  patches: PATCHES.map(({ id, why, file }) => ({ id, why, file })),
  swaps: SWAPS,
  artifacts: { "kimi-ui.js": sha("kimi-ui.js"), "kimi-ui.css": sha("kimi-ui.css"), "icons.js": sha("icons.js") },
  vendorFiles, dependencies: deps,
}, null, 2)}\n`);
console.log(`原厂文件 ${vendorFiles.length} 个，依赖 ${deps.length} 个；制品在 ${relative(root, outDir)}`);
