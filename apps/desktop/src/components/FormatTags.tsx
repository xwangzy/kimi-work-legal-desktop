/** 交出来的文件是什么格式：Word、Excel、PPT 小标（首页卡片、技能目录、成果列表同一种写法）。 */
import { cardFormats, type FileFormat } from "../lib/scenarios.ts";

const MARK: Record<FileFormat, string> = { Word: "W", Excel: "X", PPT: "P", PDF: "P" };

/** compact：只留图标（首页卡片窄，把地方让给“要什么材料”），格式名在悬停提示与读屏里。 */
export function FormatTags({ gets, compact }: { gets: readonly string[]; compact?: boolean }) {
  return (
    <>
      {cardFormats(gets).map((f) => (
        <span key={f} className={`fmt fmt-${f.toLowerCase()}${compact ? " fmt-mini" : ""}`} {...(compact ? { title: f, role: "img", "aria-label": f } : {})}>
          <i aria-hidden="true">{MARK[f]}</i>
          {compact ? null : f}
        </span>
      ))}
    </>
  );
}
