/** 一次数据库查询的结果：企业按项目分表，法条给原文，案例给要点；没查到的合成一行。 */
import { useState, type ReactNode } from "react";
import { caseCopy, cellText, columnsOf, groupRecords, lawCopy, overview, recordTitle, riskyValue, type AskRecord, type AskSection } from "../lib/research-ask.ts";
import { Icon } from "./Icons.tsx";

const s = (v: unknown): string => (v === null || v === undefined ? "" : String(v).trim());

export function CopyButton({ text, label = "复制" }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button type="button" className="db-copy" onClick={() => void navigator.clipboard.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1600); })}>
      {done ? <Icon.check /> : <Icon.copy />}
      {done ? "已复制" : label}
    </button>
  );
}

export function LawText({ title, text, state, from, copy }: { title: string; text: string; state: string; from: string; copy: string }) {
  return (
    <article className="db-law">
      <header>
        <b>{title}</b>
        {state && <span className={`db-tag${riskyValue("时效性", state) ? " is-bad" : ""}`}>{state}</span>}
        <span className="db-dim">{from}</span>
        <CopyButton text={copy} />
      </header>
      <blockquote>{text.replace(/\s*\n\s*/g, "\n")}</blockquote>
    </article>
  );
}

/** 只有一行的登记类信息：左名右值；经营范围这类长的占整行。 */
function Facts({ row }: { row: Record<string, unknown> }) {
  return (
    <dl className="db-facts">
      {Object.entries(row).filter(([k, v]) => s(v) && k !== "链接" && k !== "企业名称").map(([k, v]) => (
        <div key={k} className={s(v).length > 42 ? "is-long" : undefined}>
          <dt>{k}</dt>
          <dd className={riskyValue(k, s(v)) ? "is-bad" : undefined}>{cellText(k, v)}</dd>
        </div>
      ))}
    </dl>
  );
}

const SHOW = 5;
/** 日期、案号、金额、比例折行就没法看 */
const whole = (t: string): boolean => /^[\d.,%-]+$|^\d{4}-\d{2}-\d{2}|^[（(]\d{4}[）)]\S{2,18}号$/.test(t);
function Table({ rows, subject }: { rows: Record<string, unknown>[]; subject: string }) {
  const [all, setAll] = useState(false);
  const cols = columnsOf(rows, subject);
  return (
    <>
      <div className="db-scroll">
        <table className="data">
          <thead><tr>{cols.map((c) => <th key={c} className={/（元）/.test(c) ? "is-num" : undefined}>{c}</th>)}</tr></thead>
          <tbody>
            {(all ? rows : rows.slice(0, SHOW)).map((r, i) => (
              <tr key={i}>{cols.map((c) => {
                const t = cellText(c, r[c]);
                return <td key={c} className={[riskyValue(c, t) ? "is-bad" : "", whole(t) ? "is-whole" : "", /（元）/.test(c) ? "is-num" : ""].filter(Boolean).join(" ") || undefined}><span title={t.length > 40 ? t : undefined}>{t || "—"}</span></td>;
              })}</tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length > SHOW && <button type="button" className="btn-link db-more" onClick={() => setAll(!all)}>{all ? "收起" : `展开全部 ${rows.length} 条`}</button>}
    </>
  );
}

function Case({ it }: { it: Record<string, unknown> }) {
  const [open, setOpen] = useState(false);
  const texts = Object.entries(it).filter(([k, v]) => /摘录|要旨|结果|意义|认为|观点/.test(k) && s(v));
  const meta = [s(it.法院), s(it.案号), s(it.裁判日期), s(it.案由), s(it.案例库)].filter(Boolean);
  const long = texts.reduce((n, [, v]) => n + s(v).length, 0) > 160;
  return (
    <article className="db-case">
      <header>
        <b>{s(it.标题) || s(it.案号)}</b>
        <CopyButton text={caseCopy(it)} label="复制出处" />
      </header>
      <p className="db-dim">{meta.join(" · ")}</p>
      {!s(it.案号) && <p className="db-warn">这条没有给案号，写进文书前要查到案号。</p>}
      {texts.length > 0 && <div className={`db-case-text${open || !long ? "" : " is-clip"}`}>{texts.map(([k, v]) => <p key={k}><b>{k}</b>{s(v)}</p>)}</div>}
      {long && <button type="button" className="btn-link db-more" onClick={() => setOpen(!open)}>{open ? "收起" : "展开"}</button>}
    </article>
  );
}

function Rec({ r, subject }: { r: AskRecord; subject: string }) {
  if (r.kind === "law") {
    return (
      <>
        {r.params.检索词 ? <h4>{recordTitle(r)}</h4> : null}
        {r.items.map((it, i) => (
          <LawText key={i} title={`《${s(it.法规名称)}》${s(it.条号)}`} text={s(it.条文)} state={s(it.时效性)} from={[s(it.施行日期) && `${s(it.施行日期)} 起施行`, s(it.发文字号)].filter(Boolean).join(" · ")} copy={lawCopy(it)} />
        ))}
      </>
    );
  }
  if (r.kind === "case") {
    return (
      <>
        <h4>{recordTitle(r)}<span className="db-n">{r.items.length}</span></h4>
        {r.items.map((it, i) => <Case key={i} it={it} />)}
      </>
    );
  }
  const one = r.items.length === 1 && Object.keys(r.items[0]!).length > 6;
  return (
    <section className="db-rec" id={`db-${r.id}`}>
      <h4>
        {recordTitle(r)}
        {!one && <span className="db-n">{r.items.length}{r.more ? "+" : ""}</span>}
        {r.more && <span className="db-dim">数据库里还有更多，这里只取了最前面的 {r.items.length} 条</span>}
      </h4>
      {one ? <Facts row={r.items[0]!} /> : <Table rows={r.items} subject={subject} />}
    </section>
  );
}

export function ResearchSections({ records, foot, onPick }: { records: readonly AskRecord[]; foot?: ReactNode; /** 没有同名的，改查相近的这一家 */ onPick?: (creditCode: string) => void }) {
  const sections: AskSection[] = groupRecords(records);
  return (
    <>
      {sections.map((sec) => (
        <section key={sec.title} className="db-sec" aria-label={sec.title}>
          <h3>{sec.title}</h3>
          {sec.records.some((r) => r.params.企业) && (
            <div className="db-over">
              {overview(sec).map((o) => (
                <button key={o.id} type="button" className={o.bad ? "is-bad" : undefined} onClick={() => document.getElementById(`db-${o.id}`)?.scrollIntoView({ block: "start", behavior: "smooth" })}>
                  <b>{o.value}</b>
                  {o.label}
                </button>
              ))}
            </div>
          )}
          {sec.near && (
            <>
              <p className="db-empty"><b>天眼查里没有名称完全一致的企业，各项都没有查。</b>{sec.near.length > 0 ? "名称相近的有下面几家，核对后可以改查其中一家：" : "核对一下全称，或改用统一社会信用代码。"}</p>
              {sec.near.map((it, i) => (
                <div key={i} className="db-near">
                  <b>{s(it.企业名称)}</b>
                  <span className="db-dim">{[s(it.登记状态), s(it.法定代表人) && `法定代表人 ${s(it.法定代表人)}`, s(it.成立日期) && `${s(it.成立日期)} 成立`, s(it.所在地), s(it.统一社会信用代码)].filter(Boolean).join(" · ")}</span>
                  {onPick && s(it.统一社会信用代码) && <button type="button" className="btn-link" onClick={() => onPick(s(it.统一社会信用代码))}>查这一家</button>}
                </div>
              ))}
            </>
          )}
          {sec.empty.length > 0 && <p className="db-empty"><b>没有查到记录：</b>{sec.empty.join("、")}<span className="db-dim">{sec.title === "法条" ? "条号可能写错了，或这部法规改过条号" : "只说明库里没有，不等于没有"}</span></p>}
          {sec.records.map((r) => <Rec key={r.id} r={r} subject={sec.title} />)}
        </section>
      ))}
      {foot}
    </>
  );
}
