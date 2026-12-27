/** 整份文件的引用核对（V56）：结论一行，四组各自展开；成果页可跳到那一段、让 AI 改或合用，材料只看不改。 */
import type { ReactNode } from "react";
import type { ArtifactCitations, CitationItem } from "../lib/citation-review.ts";
import { CiteLookup } from "./CiteLookup.tsx";
import { citeGroups, citeHeadline, whyOf, type CiteVerdict } from "../lib/cite-groups.ts";

export function CiteOverview(p: {
  citations: ArtifactCitations;
  plain?: (t: string) => string;
  busy?: boolean;
  goto?: (i: CitationItem) => void;
  /** 没写明出处的条号，去它所在的那一段 */
  gotoRef?: (r: { raw: string; nth: number }) => void;
  onFix?: (i: CitationItem) => void;
  onDecide?: (i: CitationItem, d: "supported" | "unsupported" | null) => void;
  /** 记在哪个事项、核完怎么刷新：给了才出现“用华宇元典核对” */
  lookup?: { matterId: string; onDone: () => void };
}): ReactNode {
  const { citations: c, plain = (t: string) => t } = p;
  const groups = citeGroups(c.items);
  const first = groups[0]?.id;
  const acts = (i: CitationItem, g: CiteVerdict): ReactNode => (
    <div className="doc-card-acts">
      {p.goto && (
        <button type="button" className="btn-link" onClick={() => p.goto!(i)}>
          看这一段
        </button>
      )}
      {g === "bad" && p.onFix && (
        <button type="button" className="btn-link" disabled={p.busy} onClick={() => p.onFix!(i)}>
          让 AI 改这处
        </button>
      )}
      {i.kind === "ok" && i.key && p.onDecide && (
        <>
          {i.decision ? (
            <button type="button" className="btn-link" disabled={p.busy} onClick={() => p.onDecide!(i, null)}>
              撤销
            </button>
          ) : (
            <>
              <button type="button" className="btn-link" disabled={p.busy} onClick={() => p.onDecide!(i, "supported")}>
                合用
              </button>
              <button type="button" className="btn-link" disabled={p.busy} onClick={() => p.onDecide!(i, "unsupported")}>
                不合用
              </button>
            </>
          )}
        </>
      )}
    </div>
  );
  return (
    <section className="cite-ov" aria-label="引用核对">
      <p className="cite-ov-head">{citeHeadline(c)}</p>
      {groups.map((g) => (
        <details key={g.id} className={`cite-ov-group is-${g.id}`} open={g.id === first && g.id !== "ok"}>
          <summary>
            {g.label} <b>{g.items.length}</b>
          </summary>
          {g.id === "unknown" && p.lookup && <CiteLookup key={c.items.filter((i) => i.ask).length} items={g.items} {...p.lookup} />}
          {g.items.map((i, n) => (
            <div key={`${i.key ?? i.raw}:${n}`} className="doc-card">
              <p className="doc-card-text">
                <b>{plain(i.raw)}</b>
              </p>
              <p className={`doc-card-sub${g.id === "bad" ? " warn" : ""}`}>{plain(whyOf(i))}</p>
              {i.claim && <p className="doc-card-quote">{plain(i.claim)}</p>}
              {i.article_text && (
                <details className="cite-ov-law">
                  <summary>{i.law_name ?? "条文原文"}{i.effective ? `（${i.effective} 起施行）` : ""}</summary>
                  <p>{i.article_text}</p>
                </details>
              )}
              {acts(i, g.id)}
            </div>
          ))}
        </details>
      ))}
      {(c.unrecognized_refs?.length ?? 0) > 0 && (
        <details className="cite-ov-group is-unknown">
          <summary>
            没写明出处 <b>{c.unrecognized_refs!.length}</b>
          </summary>
          <p className="doc-sub">写了“第几条”，没写是哪部法规或哪份合同，系统没法核。是合同自己的条就不用管；是法条的，补上法规名。</p>
          {c.unrecognized_refs!.map((r) => (
            <div key={`${r.raw}#${r.nth}`} className="doc-card-acts">
              <b>{r.raw}</b>
              {p.gotoRef && (
                <button type="button" className="btn-link" onClick={() => p.gotoRef!(r)}>
                  看这一段
                </button>
              )}
            </div>
          ))}
        </details>
      )}
      {typeof c.total === "number" && c.items.length < c.total && <p className="doc-sub">只列出前 {c.items.length} 处，其余请对照原文。</p>}
    </section>
  );
}
