/**
 * 随安装包分发、但不是 npm 包的第三方组件（V57）：npm 依赖由 third-party-notices.mjs 从打包清单里列，下面这些清单里没有。
 * 换版本时改这里：`file` 是许可原文在仓库或制品目录里的位置，打包时读不到就停下，不出没有许可原文的安装包。
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const BUNDLED_COMPONENTS = [
  { name: "Kimi Code（助手引擎与界面包）", source: "https://github.com/MoonshotAI/kimi-code", license: "MIT", file: "packages/kimi-ui/vendor/LICENSES.md" },
  { name: "PP-OCRv6 small（文字检测与识别模型、字典）", source: "https://github.com/PaddlePaddle/PaddleOCR", license: "Apache-2.0", file: "content/skills/THIRD_PARTY_LICENSES/Apache-2.0-LICENSE" },
  { name: "ONLYOFFICE Docs 与 Document Builder（文档编辑与转换）", source: "https://www.onlyoffice.com", license: "按与 Ascensio System SIA 的商业授权使用；组件自带许可见 runtime/office/web/LICENSE.txt 与 license/ 目录", file: "vendor-office/web/license/Hunspell.license" },
  { name: "Microsoft Visual C++ 运行库（仅 Windows 安装包）", source: "https://visualstudio.microsoft.com", license: "Visual Studio 可再发行代码", file: "scripts/notices/msvc-runtime.txt", only: "win32" },
];

export function bundledNotice(root, platform) {
  const out = ["Kimi Work 法律版 —— 随包分发的模型与程序", ""];
  for (const c of BUNDLED_COMPONENTS) {
    if (c.only && c.only !== platform) continue;
    const f = join(root, c.file);
    if (!existsSync(f)) throw new Error(`第三方许可原文缺失：${c.name}（${c.file}）`);
    out.push("=".repeat(72), c.name, `来源：${c.source}`, `许可证：${c.license}`, "", readFileSync(f, "utf8").trim(), "");
  }
  return out.join("\n");
}
