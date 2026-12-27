/**
 * 没补完的空逐处列出：在哪一段、是什么、怎么办；点一下到稿子里那一段（V56 产品评审：带着【待填】“（原文待核）”交出去是事故）。
 * 签发页与导出页共用。
 */
import { Fragment, type ReactNode } from "react";
import type { Blank } from "../api-casework.ts";
import { nav } from "../App.tsx";
import type { CitationItem } from "../lib/citation-review.ts";
import { between, blankHint, blankRows, blankWhere, docPath } from "../lib/signoff-page.ts";

export function BlankList({ artifactId, items, cites }: { artifactId: string; items: readonly Blank[]; cites: readonly CitationItem[] }): ReactNode {
  return (
    <ul className="blank-list">
      {blankRows(items).map((row, i) => {
        const b = row[0]!;
        const hint = blankHint(b, cites);
        return (
          <li key={`${b.block}${i}`}>
            <span className="cw-ev-label">{b.block_no ? `第 ${b.block_no} 段` : "稿中"}</span>
            <span className="blank-where">
              {row.map((x, k) => (
                <Fragment key={k}>
                  {k === 0 ? blankWhere(x) : between(row[k - 1]!, x)}
                  <mark>{x.mark}</mark>
                </Fragment>
              ))}
              {hint && <small className="muted">{hint}</small>}
            </span>
            {b.block && (
              <button type="button" className="btn-link" onClick={() => nav(docPath(artifactId, b.block, b.mark))}>
                去改
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}
