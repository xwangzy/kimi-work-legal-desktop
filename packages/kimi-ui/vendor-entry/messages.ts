/**
 * 覆盖原厂文案：编程语境（回合、子 agent、项目文件）改成律师语境。只改文字，不改组件。
 * 键与原厂 app-i18n/src/locales/zh 一致；构建时由 build-kimi-ui.mjs 核对每个键在原厂仍然存在，升级后改名会报错。
 */
export const zhOverrides = {
  composer: {
    inputLabel: '输入要办的事',
    placeholder: '说说要办的事…',
    placeholderHints: "说说要办的事，<kbd>/</kbd> 选技能，<kbd>{'@'}</kbd> 引用材料",
    addFiles: '材料',
    addFilesDesc: '合同、证据、图片等',
    dropToAttach: '松开，加入材料',
    mentionSearchPlaceholder: '搜索本事项材料或技能…',
    slashSearchPlaceholder: '搜索技能…',
    slashSheetTitle: '技能',
    slashCommandsGroup: '技能',
    noCommands: '没有匹配的技能',
    addSlash: '技能',
    addSlashDesc: '选一个法律技能',
    addMention: '引用材料',
    addMentionDesc: '引用本事项里的材料',
    starting: '正在交出…',
    uploading: '正在读入',
    uploadFailed: '没有读入',
    interrupt: '停止',
    interruptTitle: '停止正在做的事',
    interruptConfirm: '再按一次 Esc 停止',
  },
  mention: {
    skills: '技能',
    project: '本事项',
    global: '我的',
    builtin: '',
    plugin: '',
    noMatch: '没有找到',
    openSkill: '看技能说明',
    attachmentUploadFailed: '这份材料没有读入，删掉后重新加一次',
    attachmentUploadInterrupted: '读入中断了，删掉后重新加一次',
    mediaPreviewUploading: '正在读入，完成后可以预览',
    stateUploading: '正在读入',
    stateUploadFailed: '没有读入',
  },
} as const;
