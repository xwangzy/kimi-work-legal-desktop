import type { ComposerCommandPayload, ComposerSubmitPayload } from '@kwl-vendor/Composer.vue';
import type { ComposerSkill, ComposerSubmission } from './types';

/** 输入框里的引用在提交文本中写成 [名称](目标)；材料的目标是 kwl-doc:<文档号>（括号与空格已被原厂转义） */
const DOC_LINK = /\[((?:\\.|[^\]\\])*)\]\(<?kwl-doc(?::|%3A)([A-Za-z0-9_-]+)>?\)/g;
const SKILL_LINK = /\[((?:\\.|[^\]\\])*)\]\(kimi-code:\/\/skill\/[^)\s]*\)/g;
const ATTACHMENT_LINK = /\[((?:\\.|[^\]\\])*)\]\(kimi-code-composer:\/\/attachments\/[^)\s]*\)/g;
const unescape = (s: string): string => s.replace(/\\(.)/g, '$1');

/** 输入框里的标记改写成律师读得懂的正文：材料、附件写成《名称》，方法引用只留名字 */
export function plainText(raw: string, mentioned: string[] = []): string {
  return raw
    .replace(DOC_LINK, (_, name: string, id: string) => {
      mentioned.push(id);
      return `《${unescape(name).replace(/\.[A-Za-z0-9]{1,5}$/, '')}》`;
    })
    .replace(ATTACHMENT_LINK, (_, name: string) => `《${unescape(name).replace(/\.[A-Za-z0-9]{1,5}$/, '')}》`)
    .replace(SKILL_LINK, (_, name: string) => unescape(name))
    .trim();
}

export function toSubmission(
  payload: ComposerSubmitPayload | ComposerCommandPayload,
  skills: readonly ComposerSkill[],
): ComposerSubmission {
  let raw = 'text' in payload ? payload.text : payload.cmd;
  const picked: { name: string; path?: string }[] = [];
  if ('cmd' in payload) {
    const m = /^\/(?:skill:)?(\S+)\s?/.exec(raw);
    const name = payload.skillName ?? m?.[1];
    if (name !== undefined) picked.push({ name, path: payload.skillPath });
    // 「/审合同 正文」里的命令头不是正文；单个方法引用（skill-activation）的正文里还留着它的链接，下面统一去掉
    const head = name === undefined ? null : [`/skill:${name}`, `/${name}`].find((h) => raw === h || raw.startsWith(`${h} `));
    if (head) raw = raw.slice(head.length).trimStart();
  }
  if (payload.skills) picked.push(...payload.skills);
  const ids = picked
    .map((s) => skills.find((k) => k.id === s.path)?.id ?? skills.find((k) => k.name === s.name)?.id)
    .filter((id): id is string => id !== undefined);

  const mentioned: string[] = [];
  const text = plainText(raw, mentioned);

  return {
    text,
    skillIds: [...new Set(ids)],
    mentionedDocumentIds: [...new Set(mentioned)],
    attachments: payload.attachments
      .filter((a) => a.fileId)
      .map((a) => ({ fileId: a.fileId, kind: a.kind, name: a.name ?? '', mediaType: a.mediaType, size: a.size })),
    draft: payload.snapshot ?? payload.restoreText ?? text,
  };
}
