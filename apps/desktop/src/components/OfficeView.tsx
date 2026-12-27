/**
 * 只看的文件预览（V57）：成果、材料原件、对外版成品、通用办公的产出都按真实版面显示（ONLYOFFICE），与导出的、对方打开的一样。
 * 引用与事实的核对结果不往版面里塞记号，收成上方一行；点其中一条，版面跳到那几个字并选中。
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { docApi, type DiffView } from "../api-doc.ts";
import type { EditorSource } from "../api-editor.ts";
import type { PreviewCite } from "../lib/marks.ts";
import { diffSummary } from "../lib/doc-page.ts";
import { changedCells, isSheet, keepPlace, markRows, marksLine } from "../lib/office-view.ts";
import { restoredPlain } from "../lib/tokens.ts";
import { MenuButton, type MenuItem } from "./ArtifactRow.tsx";
import { Icon } from "./Icons.tsx";
import { KimiPulse } from "./Loading.tsx";
import { OfficeEditor, type EditorHandle } from "./OfficeEditor.tsx";

interface OfficeViewProps {
  source: EditorSource;
  title: string;
  marks?: PreviewCite[] | undefined;
  /** 核对记录里的代号换回名称（版面里显示的是真实名称） */
  tokenMap?: Map<string, string | null> | undefined;
  /** 连着换文件时等停下来再打开（毫秒） */
  settle?: number;
  /** 点了“看改了什么”：跳到改动的第一处，把改动清单展开（每点一次加一） */
  showDiff?: number;
}

export function OfficeView({ source, title, marks, tokenMap, settle = 0, showDiff = 0 }: OfficeViewProps): ReactNode {
  const ed = useRef<EditorHandle>(null);
  const turns = useRef(new Map<string, number>());
  const what = JSON.stringify(source);
  const [shown, setShown] = useState<string | null>(settle ? null : what);
  const [miss, setMiss] = useState(false);
  const [more, setMore] = useState(0);
  useEffect(() => {
    setMiss(false);
    setMore(0);
    const t = setTimeout(() => setShown(what), settle);
    return () => clearTimeout(t);
  }, [what, settle]);
  // 改过的表格：和上次看过的那一版比，改了哪几格。Word 有逐段对照和逐处修订，不在这里列；比不出来就不列
  const [diff, setDiff] = useState<DiffView | null>(null);
  const sheetId = "artifact_version_id" in source && /\.xlsx$/i.test(title) ? source.artifact_version_id : null;
  useEffect(() => {
    setDiff(null);
    if (!sheetId) return;
    let live = true;
    docApi.diff(sheetId, "last").then((d) => live && d.from && d.changes.length > 0 && setDiff(d)).catch(() => undefined);
    return () => void (live = false);
  }, [sheetId]);
  const [opened, setOpened] = useState(0);
  useEffect(() => {
    if (!showDiff || !diff || shown !== what || opened === showDiff) return;
    setOpened(showDiff);
    const to = changedCells(diff.changes.slice(0, 60)).find((c) => c.to)?.to;
    if (to) void ed.current?.goto(to).then((ok) => setMiss(!ok));
  }, [showDiff, diff, shown, what, opened]);
  const go = async (m: PreviewCite): Promise<void> => {
    const at = m.go ?? m;
    const ok = !!(await ed.current?.goto({ find: at.raw, nth: at.nth - 1, ...(m.fact === "wider" && !m.go ? { bare: true } : {}) }));
    setMiss(!ok);
    if (ok && "artifact_version_id" in source) keepPlace(source.artifact_version_id, at.raw, at.nth - 1);
  };
  const groups = marksLine(tokenMap ? (marks ?? []).map((m) => ({ ...m, raw: restoredPlain(m.raw, tokenMap), ...(m.go ? { go: { ...m.go, raw: restoredPlain(m.go.raw, tokenMap) } } : {}), ...(m.label ? { label: restoredPlain(m.label, tokenMap) } : {}) })) : (marks ?? []), isSheet(title));
  return (
    <div className="office-view">
      {(groups.length > 0 || more > 0 || diff) && (
        <div className="office-marks">
          {diff && (
            <MenuButton
              label="改了哪几格"
              title={`和第 ${diff.from!.version ?? "上一"} 版比`}
              className="office-mark"
              align="left"
              openAt={opened}
              items={changedCells(diff.changes.slice(0, 60)).map((c): MenuItem => ({
                label: tokenMap ? restoredPlain(c.label, tokenMap) : c.label,
                title: c.title,
                under: c.hint,
                disabled: !c.to,
                onSelect: () => void (c.to && ed.current?.goto(c.to).then((ok) => setMiss(!ok))),
              }))}
            >
              {Icon.pen()}
              <span>比第 {diff.from!.version ?? "上一"} 版{diffSummary(diff.changes)}{(diff.total ?? 0) > diff.changes.length ? "以上" : ""}</span>
              {Icon.down()}
            </MenuButton>
          )}
          {groups.map((g) => (
            <MenuButton
              key={g.label}
              label={g.label}
              className={`office-mark${g.warn ? " warn" : ""}`}
              align="left"
              items={markRows(g.list, isSheet(title)).map((r): MenuItem => ({
                label: r.label,
                title: r.title,
                hint: r.hint,
                onSelect: () => {
                  // 用在几处的，点一次去下一处
                  const at = turns.current.get(r.title) ?? 0;
                  turns.current.set(r.title, at + 1);
                  void go(r.marks[at % r.marks.length]!);
                },
              }))}
            >
              {g.warn ? Icon.alert() : g.info ? Icon.question() : Icon.check()}
              <span>{g.label}</span>
              {Icon.down()}
            </MenuButton>
          ))}
          {more > 0 && <span className="office-more">右边还有 {more} 列，左右滑动看</span>}
          {miss && <span className="muted" role="status">这几个字分在两行或表格里，没能直接定位，请在正文里查找。</span>}
        </div>
      )}
      {shown === null || shown !== what ? (
        <div className="office-box office-cover-only">
          <KimiPulse label="正在打开文件" />
        </div>
      ) : (
        <OfficeEditor ref={ed} source={source} title={title} view onColumns={setMore} />
      )}
    </div>
  );
}
