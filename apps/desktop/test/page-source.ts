/** 页面拆成几个文件之后（V56），按整页核对文字与接线的用例仍按原来的文件名读：把拆出去的几块接在后面，“不许出现”的断言也照样管到它们。 */
import { readFileSync as read } from "node:fs";
import { fileURLToPath } from "node:url";

const PARTS: Readonly<Record<string, readonly string[]>> = {
  "Connections.tsx": ["SettingsPolicy.tsx", "SettingsDiagnostics.tsx", "SettingsVisibility.tsx"],
  "RunView.tsx": ["RunParts.tsx", "../components/RunChat.tsx"],
};

export function readFileSync(path: string | URL, encoding: "utf8"): string {
  const file = typeof path === "string" ? path : fileURLToPath(path);
  const name = /[\\/]pages[\\/]([^\\/]+)$/.exec(file)?.[1];
  const own = read(file, encoding);
  return name && PARTS[name] ? [own, ...PARTS[name].map((p) => read(file.slice(0, -name.length) + p, encoding))].join("\n") : own;
}
