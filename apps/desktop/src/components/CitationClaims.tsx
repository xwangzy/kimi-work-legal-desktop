/**
 * 论断—依据对照（v9.4 第 20 批 C-03；评审 C1 §4.2 ③、§4.4）：成果里每处引用一行——左边是成果里的那句话，右边是依据原文，
 * 下面是三层状态（来源 / 版本 / 支持）；系统核到来源与版本的，律师逐条点“合用 / 标为不合用 / 只作已知悉”。
 * 系统核验与律师确认分开显示：系统核过的不显示成律师认可的绿色。
 */
import { useState } from "react";
import { api } from "../api.ts";
import { citedLines, citeLayers, citeTone, claimsSummary, lawGroups, markOf, sortClaims, verbatimCitation, type ArtifactCitations, type CitationItem, type CitedArticle, type CitedUse } from "../lib/citation-review.ts";
import { tokens } from "./Markdown.tsx";
import { SeenConfirm } from "./SeenConfirm.tsx";
import { toast } from "../lib/toast.ts";

const TONE_TEXT = { red: "不合用", gray: "没法核对", orange: "合不合用待你定", confirmed: "合用", ack: "律师已知悉" } as const;
const DECIDED: Readonly<Record<NonNullable<CitationItem["decision"]>, string>> = { supported: "合用", unsupported: "不合用", acknowledged: "只作已知悉" };

export function CitationClaims({ artifactVersionId, citations, tokenMap, readOnly, onChanged, onLocate }: {
  artifactVersionId: string;
  citations: ArtifactCitations | null | undefined;
  tokenMap?: Map<string, string | null>;
  /** 已签发、已退回或没有权限：只看不改。 */
  readOnly?: boolean;
  onChanged?: (c: ArtifactCitations | null) => void;
  /** 在 Word 中找到这句（v9.4 第 21 批）：上层保存并打开成果，把这句话复制到剪贴板。 */
  onLocate?: (claim: string) => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState("");
  // 这次定过的留在原位，不跳到别处去；离开这一页再归到该在的地方（V57 界面评审第二轮第 23 条）
  const [held, setHeld] = useState<ReadonlySet<string>>(new Set());
  if (!citations) return <p className="muted">没有这份成果的引用核验结果。</p>;
  if (!citations.checked) return <p className="muted">系统读不出这份文件的文字，没有逐条列出引用：请对照原文人工核对。</p>;
  const items = citations.items ?? [];
  if (items.length === 0) return <p className="muted">这份成果里没有认出法条或案号引用。</p>;
  // 角标序号按成果里出现的先后（与预览一致），列表按要处理的先后排
  const id = (i: CitationItem): string => i.key ?? i.raw;
  const order = new Map(items.map((i, n) => [id(i), n + 1]));
  const nowOf = new Map(items.map((i) => [id(i), i.decision ?? null]));
  const decide = async (i: CitationItem, decision: CitationItem["decision"]) => {
    if (!i.key) return;
    const was = nowOf.get(id(i)) ?? null;
    setHeld((s) => new Set([...s, i.key!]));
    setBusy(i.key);
    setErr("");
    try {
      const r = await api.decideCitation(artifactVersionId, i.key, decision ?? null);
      onChanged?.(r.citations);
      if (decision) toast(`${i.raw}：已定为${DECIDED[decision]}`, { label: "撤销", run: () => void api.decideCitation(artifactVersionId, i.key!, was).then((x) => onChanged?.(x.citations), (e: Error) => setErr(e.message)) });
      else toast("已撤销，回到待你定");
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const { groups, rest } = readOnly ? { groups: [], rest: sortClaims(items) } : lawGroups(items.map((i) => (i.key && held.has(i.key) ? { ...i, decision: null } : i)));
  const uses = groups.flatMap((g) => g.articles.flatMap((a) => a.uses));
  const red = rest.filter((i) => citeTone(i) === "red");
  const after = rest.filter((i) => citeTone(i) !== "red");
  /** 一处用法连着跟它一起定的几处 */
  const keysOf = (u: CitedUse): string[] => [u.item, ...u.also].map((i) => i.key!);
  const together = async (id: string, keys: readonly string[], decision: "supported" | "unsupported" | "acknowledged" = "supported") => {
    setHeld((s) => new Set([...s, ...keys]));
    setBusy(id);
    setErr("");
    try {
      onChanged?.((await api.decideCitations(artifactVersionId, keys, decision)).citations);
      toast(`${keys.length} 处已定为${DECIDED[decision]}`, { label: "撤销", run: () => void back(keys) });
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const back = async (keys: readonly string[]): Promise<void> => {
    try {
      onChanged?.((await api.decideCitations(artifactVersionId, keys, null)).citations);
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const row = (i: CitationItem) => {
    const tone = citeTone(i);
    const l = citeLayers(i);
    return (
      <div key={i.key ?? i.raw} className={`claim claim-${tone}`} data-seen={i.key}>
        <div className="claim-head">
          <span className={`cite-mark cite-tone-${tone}`} aria-hidden="true">{markOf(order.get(id(i)) ?? 0)}</span>
          <span className={`claim-tone claim-tone-${tone}`}>{TONE_TEXT[tone]}</span>
          <span className="claim-raw">{i.raw}</span>
          {verbatimCitation(i) && <span className="muted">照抄条文，逐字比对一致</span>}
        </div>
        <div className="claim-cols">
          <div className="claim-text">
            <div className="claim-k">成果里这样写</div>
            {i.claim ? tokens(i.claim, tokenMap) : <span className="muted">（没有取到原句）</span>}
            {i.claim && onLocate && (
              <button className="btn-link claim-locate" onClick={() => onLocate(i.claim!)} title="保存并用 Word 打开这份成果，这句话复制到剪贴板，Ctrl+F 粘贴即可找到">
                在 Word 中找到这句
              </button>
            )}
          </div>
          <div className="claim-basis">
            <div className="claim-k">{i.law_name ? `${i.law_name}${i.effective ? `（${i.effective} 施行版）` : ""}` : "依据"}</div>
            {i.article_text ? <span className="claim-article" tabIndex={0} role="group" aria-label="法条原文"><ArticleText text={i.article_text} raws={[i.raw]} /></span> : <span className="muted">{i.kind === "ok" ? "法规库没有这一条的正文：请对照官方文本判断是否支持" : (i.reason ?? "系统没法核对")}</span>}
          </div>
        </div>
        <div className="claim-layers muted">
          来源 {l.source} · 版本 {l.version} · 支持 {l.support}
        </div>
        {i.kind === "ok" && !readOnly && (
          <div className="claim-actions">
            <button className={`btn-ghost btn-sm${i.decision === "supported" ? " on" : ""}`} aria-pressed={i.decision === "supported"} disabled={busy === i.key} onClick={() => void decide(i, i.decision === "supported" ? null : "supported")}>
              合用
            </button>
            <button className={`btn-ghost btn-sm${i.decision === "unsupported" ? " on" : ""}`} aria-pressed={i.decision === "unsupported"} disabled={busy === i.key} onClick={() => void decide(i, i.decision === "unsupported" ? null : "unsupported")}>
              不合用
            </button>
            <button className={`btn-ghost btn-sm${i.decision === "acknowledged" ? " on" : ""}`} aria-pressed={i.decision === "acknowledged"} disabled={busy === i.key} onClick={() => void decide(i, i.decision === "acknowledged" ? null : "acknowledged")}>
              只作已知悉
            </button>
          </div>
        )}
      </div>
    );
  };
  /** 一条法条一张：条文只列一遍，下面是用到它的每一句；有一句不合用，在那一句上单独标 */
  const article = (a: CitedArticle) => (
    <div key={`${a.title}${a.effective ?? ""}`} className="claim claim-orange">
      <div className="claim-head">
        <span className="claim-raw">{a.title}</span>
        <span className="muted">
          {a.effective ? `${a.effective} 施行版 · ` : ""}用在 {a.items.length} 处
        </span>
      </div>
      {a.text ? <span className="claim-article" tabIndex={0} role="group" aria-label={`${a.title}原文`}><ArticleText text={a.text} raws={a.items.map((x) => x.raw)} /></span> : <span className="muted">法规库没有这一条的正文，请对照官方文本。</span>}
      <ul className="claim-uses">
        {a.uses.map((u) => ((i, now) => (
          <li key={i.key} data-seen={i.key} className={now ? "is-done" : undefined}>
            <span className="cite-mark cite-tone-orange" aria-hidden="true">{markOf(order.get(id(i)) ?? 0)}</span>
            <div>
              <p>{i.claim ? tokens(i.claim, tokenMap) : <span className="muted">（没有取到原句）</span>}</p>
              {u.also.length > 0 && (
                <details className="claim-also">
                  <summary>另 {u.also.length} 处跟着这一句一起定</summary>
                  {u.also.map((x) => <p key={x.key}>{markOf(order.get(id(x)) ?? 0)} {x.claim ? tokens(x.claim, tokenMap) : "（没有取到原句）"}</p>)}
                </details>
              )}
              <p className="claim-use-acts">
                {i.section && <span className="muted">{i.section}</span>}
                {i.claim && onLocate && (
                  <button type="button" className="btn-link claim-locate" onClick={() => onLocate(i.claim!)} title="保存并用 Word 打开这份成果，这句话复制到剪贴板，Ctrl+F 粘贴即可找到">
                    在 Word 中找到这句
                  </button>
                )}
                {now ? (
                  <>
                    <span className="claim-done">已定为{DECIDED[now]}</span>
                    <button type="button" className="btn-link" disabled={busy !== null} onClick={() => void back(keysOf(u))}>撤销</button>
                  </>
                ) : (
                  <>
                    <button type="button" className="btn-ghost btn-sm" disabled={busy !== null} onClick={() => void together(i.key!, keysOf(u))}>
                      合用
                    </button>
                    <button type="button" className="btn-link" disabled={busy !== null} onClick={() => void together(i.key!, keysOf(u), "unsupported")}>
                      不合用
                    </button>
                    <button type="button" className="btn-link" disabled={busy !== null} onClick={() => void together(i.key!, keysOf(u), "acknowledged")}>
                      只作已知悉
                    </button>
                  </>
                )}
              </p>
            </div>
          </li>
        ))(u.item, nowOf.get(id(u.item)) ?? null))}
      </ul>
    </div>
  );
  return (
    <div className="claims" aria-label="论断与依据">
      <div className="claims-summary">{claimsSummary(items)}</div>
      {err && <div className="banner banner-red">{err}</div>}
      {red.map(row)}
      {groups.length > 0 && (
        // 逐处点“合用”，或看完一起定：只定看过的那几处（V57 界面评审 21）
        <SeenConfirm some ids={uses.filter((u) => !nowOf.get(id(u.item))).map((u) => u.item.key!)} busy={busy !== null} label="看过的都合用" onConfirm={(keys) => void together("all", uses.filter((u) => keys.includes(u.item.key!)).flatMap(keysOf))}>
          {groups.map((g) => (
            <section key={g.law} className="claim-group">
              <h3 className="claim-group-title">
                《{g.law}》
                <span className="muted">{g.articles.length} 条，用在 {g.articles.reduce((n, a) => n + a.items.length, 0)} 处</span>
              </h3>
              {g.articles.map(article)}
            </section>
          ))}
        </SeenConfirm>
      )}
      {after.map(row)}
      {typeof citations.total === "number" && items.length < citations.total && (
        <p className="muted">只列出前 {items.length} 处，其余请对照成果原文核对。</p>
      )}
    </div>
  );
}

/** 条文原文，标出引到的那一款、那一项；写到不同款项的一起标。 */
function ArticleText({ text, raws }: { text: string; raws: readonly string[] }) {
  const cited = raws.map((r) => citedLines(text, r));
  const first = cited.find((x) => x !== null);
  // 有一处只引到条的，整条都要看，不标
  if (!first || cited.some((x) => x === null)) return <>{text}</>;
  return (
    <>
      {first.map((l, i) => (
        <span key={i} className="article-line">
          {cited.some((c) => c![i]!.hit) ? <mark className="article-hit">{l.text}</mark> : l.text}
        </span>
      ))}
    </>
  );
}
