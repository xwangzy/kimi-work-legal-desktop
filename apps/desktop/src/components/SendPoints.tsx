/**
 * “发送什么、发给谁”（第 27 批，评审 U3-01）：开始前确认与场景卡开始面板共用同一块——同一份数据（内核 runs.estimate 的
 * bullets + bullet_kinds + preview_rows），同一套记号（→ 去向、✓ 换成代号、橙点 按原文、灰点 检索与留存）。
 * 原来卡片路径只有一段折叠的长句，“没认出的姓名也按原文”埋在括号里；输入框路径是五条记号要点——两条入口披露不一致。
 */
import type { ReactNode } from "react";
import { sendPointShort } from "../lib/sheet-text.ts";

export interface DataWhereView {
  preview?: string;
  preview_rows?: { label: string; text: string }[];
  bullets?: string[];
  bullet_kinds?: string[];
}

/** 本次打开应用以来，每个事项里已经点过“开始”的那一份说明；一字不差的下一次收成一行（重新打开应用、内容有变都整段再出）。 */
const confirmed = new Map<string, string>();
const wordsOf = (d: DataWhereView | undefined): string => (d?.bullets?.length ? JSON.stringify([d.bullets, d.preview ?? ""]) : "");
export const markSendSeen = (matterId: string, d: DataWhereView | undefined): void => void (wordsOf(d) && confirmed.set(matterId, wordsOf(d)));
export const sendSeen = (matterId: string, d: DataWhereView | undefined): boolean => !!wordsOf(d) && confirmed.get(matterId) === wordsOf(d);

/** 发出去的内容里还有几处像姓名、没换成代号的。 */
export const namesLeft = (d: { send_summary?: { suspects: { unreviewed: number } } | null | undefined } | undefined | null): number => d?.send_summary?.suspects.unreviewed ?? 0;
/** 点一下就开始的那几条路：没有像姓名的，或者同一份说明先前确认过，才直接发（隐私第十三轮 S1）。 */
export const namesClear = (matterId: string, d: (DataWhereView & { send_summary?: { suspects: { unreviewed: number } } | null | undefined }) | undefined): boolean => namesLeft(d) === 0 || sendSeen(matterId, d);

export function SendPoints({ dataWhere, children, seen }: { dataWhere: DataWhereView | undefined; children?: ReactNode; /** 和这个事项上一次确认时一字不差 */ seen?: boolean }) {
  const bullets = dataWhere?.bullets ?? [];
  if (seen)
    return (
      <section className="sheet-privacy" aria-label="发送什么、发给谁">
        <details className="sheet-detail">
          <summary>发送什么、发给谁：和你上一次确认的一样</summary>
          <ul className="sheet-points">
            {bullets.map((b, i) => (
              <li key={i} data-kind={dataWhere?.bullet_kinds?.[i] ?? undefined}>
                {sendPointShort(b)}
              </li>
            ))}
          </ul>
        </details>
        {children}
      </section>
    );
  return (
    <section className="sheet-privacy" aria-label="发送什么、发给谁">
      <div className="sheet-privacy-title">发送什么、发给谁</div>
      {bullets.length ? (
        <ul className="sheet-points">
          {bullets.map((b, i) => (
            <li key={i} data-kind={dataWhere?.bullet_kinds?.[i] ?? undefined}>
              {sendPointShort(b)}
            </li>
          ))}
        </ul>
      ) : (
        <p>{dataWhere?.preview ?? "—"}</p>
      )}
      {children}
      {bullets.length && dataWhere?.preview ? (
        <details className="sheet-detail">
          <summary>完整说明</summary>
          {/* 第 27 批（评审 U2-25）：内核给了分行就一项一行排成表（文字与整段相同）；没给时照旧显示整段 */}
          {dataWhere.preview_rows?.length ? (
            <dl className="sheet-detail-rows">
              {dataWhere.preview_rows.map((r) => (
                <div key={r.label} className="sheet-detail-row">
                  <dt>{r.label}</dt>
                  <dd>{r.text}</dd>
                </div>
              ))}
            </dl>
          ) : (
            <p>{dataWhere.preview}</p>
          )}
        </details>
      ) : null}
    </section>
  );
}
