/** 文字类成果的预览（答复摘要、复核意见等 .md / .txt）：只生成元素，不注入 HTML。办公文件按真实版面看（OfficeView）。 */
import type { ReactNode } from "react";
import type { PreviewCite } from "../lib/marks.ts";
import { Markdown } from "./Markdown.tsx";
import "../styles-preview.css";

export function TextPreview({ filename, text, tokenMap, cites }: { filename: string; text: string; tokenMap?: Map<string, string | null>; cites?: PreviewCite[] }): ReactNode {
  if (!/\.(md|markdown|txt)$/i.test(filename)) return <p className="muted">这种文件不能在应用内预览，请下载后用本机软件打开。</p>;
  return (
    <div className="safe-preview sp-md">
      <Markdown text={text} tokenMap={tokenMap} {...(cites ? { cites } : {})} />
    </div>
  );
}

/** 没取到内容：说清原因并给重试。 */
export function PreviewError({ message, onRetry }: { message: string; onRetry: () => void }): ReactNode {
  return (
    <div className="safe-preview sp-error" role="alert">
      <p>预览没有打开：{message || "没有给出具体原因"}</p>
      <p className="muted">文件本身不受影响，仍可下载。</p>
      <button type="button" className="btn-ghost btn-sm" onClick={onRetry}>
        重新打开
      </button>
    </div>
  );
}
