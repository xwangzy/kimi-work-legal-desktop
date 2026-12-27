/** 只为取出图标原文（构建时在 Node 里执行一次），产物是纯数据 vendor/icons.js。 */
import { ICONS } from '@moonshot-ai/app-ui/icons';

export default Object.fromEntries(Object.entries(ICONS).map(([name, e]) => [name, (e as { svg: string }).svg]));
