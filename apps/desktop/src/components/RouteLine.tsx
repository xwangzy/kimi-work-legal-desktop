/**
 * 统一匹配的结果说给律师听（V56）：
 * - RouteInfo：开始面板那一行里补两件事——会查哪些库（和哪些现在用不上、为什么）、还可能是哪几种做法；
 * - RouteLine：去处不是方法时的一行（查一家企业、查法条原文、通用办公、随口问一句），同样由律师点了才开始。
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { nav } from "../App.tsx";
import { lawArticle, type LawArticle, type RouteResult, type RouteTarget } from "../api-home.ts";
import { articleMiss, sourceLine } from "../lib/route-text.ts";
import { handOver } from "../lib/handoff.ts";
import { otherSide } from "../lib/card-layout.ts";
import { BusyLabel } from "./Loading.tsx";
import { Icon } from "./Icons.tsx";
import { saveToKb } from "./KbSave.tsx";

export function RouteInfo({ route, stance, onAlt }: { route: RouteResult; stance?: string | null | undefined; onAlt: (t: RouteTarget) => void }) {
  const src = sourceLine(route.sources);
  const alts = route.alternatives.filter((a) => !otherSide(a.id, stance));
  if (!src && !route.then && alts.length === 0) return null;
  return (
    <div className="quick-route">
      {src && <p>{src}。</p>}
      {route.then && <p>你还要〈{route.then.title}〉：这一步做完，在成果页接着做。</p>}
      {alts.length > 0 && (
        <p>
          也可能是：
          {alts.map((a) => (
            <button key={a.id} type="button" className="chip" onClick={() => onAlt(a)}>
              {a.title}
            </button>
          ))}
        </p>
      )}
    </div>
  );
}

/** 问一句的：先直接答，要成稿的另点（V56 第八轮界面评审 S7）。 */
export function AnswerLine(p: { docs: number; matter: string | null; busy: boolean; /** 对得上的做法；没有的照原话写一份 */ file: string | null; onStart: () => void; onFile: () => void; onClose: () => void }) {
  const go = useRef<HTMLButtonElement>(null);
  useEffect(() => go.current?.focus(), []);
  return (
    <section className="quick ask-pop" aria-label="直接答" onKeyDown={(e) => e.key === "Escape" && p.onClose()}>
      <p className="quick-main">
        直接答你，不出文件{p.docs > 0 ? `；读${p.matter ? `〈${p.matter}〉的` : ""} ${p.docs} 份材料` : ""}。
      </p>
      <div className="quick-foot">
        <button ref={go} type="button" className="btn btn-primary btn-sm" disabled={p.busy} aria-busy={p.busy} onClick={p.onStart}>
          <BusyLabel busy={p.busy} busyText="正在开始…">
            开始 <span aria-hidden="true">⏎</span>
          </BusyLabel>
        </button>
        <button type="button" className="btn-ghost btn-sm" disabled={p.busy} onClick={p.onFile}>
          要一份 Word{p.file ? `：${p.file}` : ""}
        </button>
        <span className="spacer" />
        <button type="button" className="icon-btn" aria-label="收起" title="收起（Esc）" onClick={p.onClose}>
          <Icon.x />
        </button>
      </div>
    </section>
  );
}

const str = (v: string | string[] | undefined): string => (typeof v === "string" ? v : "");
/** 法条原文：本机法规库里取，当场显示。 */
function Article({ law, article, onMiss }: { law: string; article: string; onMiss: (v: boolean) => void }) {
  const [a, setA] = useState<LawArticle | { err: string } | null>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    lawArticle(law, article).then(
      (r) => {
        setA(r);
        onMiss(!r.found);
      },
      (e) => {
        setA({ err: (e as Error).message });
        onMiss(true);
      },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [law, article]);
  if (!a) return <p className="quick-main">正在查法条…</p>;
  if ("err" in a || !a.found) return <p className="quick-main">没有查到《{law}》{article}：{"err" in a ? a.err : articleMiss(a)}。</p>;
  const head = `《${a.law_name}》${a.whole_text ? "" : article}`;
  return (
    <div className="quick-law">
      <p className="quick-main">
        <b>{head}</b>
        <span className="quick-time">{a.effective} 起施行 · 本机法规库原文{a.reliability === "demo_seed" ? "（演示数据，不能引用）" : a.reliability === "inferred_from_amendment_decision" ? "（按修改决定推定，引用前请对照官方文本）" : ""}</span>
      </p>
      <blockquote>{a.text}</blockquote>
      {a.sub_articles?.map((x) => <blockquote key={x.article}><b>{x.article}</b> {x.text}</blockquote>)}
      <button type="button" className="btn-ghost btn-sm" onClick={() => void navigator.clipboard.writeText(`${head}：${a.text}`).then(() => setCopied(true))}>
        {copied ? "已复制" : "复制"}
      </button>
      {!a.whole_text && a.law_name && a.article_no && <button type="button" className="btn-link" onClick={() => saveToKb({ source: { law: a.law_name!, article: a.article_no! } })}>写一条相关的知识</button>}
    </div>
  );
}

export function RouteLine(p: { route: RouteResult; text: string; busy: boolean; matterId?: string | null; noMatter?: boolean; onDirect: () => void; onAlt: (t: RouteTarget) => void; onClose: () => void; note?: ReactNode }) {
  const { lead, available, reason } = p.route;
  const go = useRef<HTMLButtonElement>(null);
  const law = lead.id === "law-lookup" ? { law: str(p.route.params.law_title), article: str(p.route.params.article_number) } : null;
  const shown = !!law?.law && !!law.article;
  const [miss, setMiss] = useState(false);
  useEffect(() => go.current?.focus(), [lead.id]);
  const main =
    lead.channel === "office"
      ? { label: "去通用办公", run: () => { handOver(`office:${lead.office_mode}`, p.text); nav(`/office/new/${lead.office_mode}`); } }
      : lead.channel === "qa" || (law && p.noMatter)
        ? { label: law ? "去问答里问（会发给 AI）" : "去问答里问", run: () => { handOver("chat", p.text); nav("/chat"); } }
        : { label: law ? "让助手找（会发给 AI）" : "开始查", run: p.onDirect };
  const src = available && lead.channel === "lookup" ? "" : sourceLine(p.route.sources);
  return (
    <section className="quick ask-pop" aria-label={lead.title} onKeyDown={(e) => e.key === "Escape" && p.onClose()}>
      {shown ? <Article law={law!.law} article={law!.article} onMiss={setMiss} /> : <p className="quick-main">{reason}</p>}
      {src && src !== reason && available && <div className="quick-route"><p>{src}。</p></div>}
      <div className="quick-foot">
        {available && (!shown || miss) && (
          <button ref={law ? null : go} type="button" className={law ? "btn-ghost btn-sm" : "btn btn-primary btn-sm"} disabled={p.busy} aria-busy={p.busy} onClick={main.run}>
            <BusyLabel busy={p.busy} busyText="正在开始…">
              {main.label}{!law && <span aria-hidden="true"> ⏎</span>}
            </BusyLabel>
          </button>
        )}
        {!available && p.matterId && /依据|授权/.test(reason) && (
          <button ref={go} type="button" className="btn btn-primary btn-sm" onClick={() => nav(`/matter/${p.matterId}`)}>
            去事项里补齐
          </button>
        )}
        {lead.channel !== "lookup" && (
          <button type="button" className="btn-link" disabled={p.busy} onClick={p.onDirect}>
            {p.noMatter ? "选一个事项来做" : "在这个事项里，按我写的做"}
          </button>
        )}
        {p.route.alternatives.map((a) => (
          <button key={a.id} type="button" className="btn-link" onClick={() => p.onAlt(a)}>
            改用〈{a.title}〉
          </button>
        ))}
        <span className="spacer" />
        <button type="button" className="icon-btn" aria-label="收起" title="收起（Esc）" onClick={p.onClose}>
          <Icon.x />
        </button>
      </div>
      {p.note && <p className="quick-err" role="alert">{p.note}</p>}
    </section>
  );
}
