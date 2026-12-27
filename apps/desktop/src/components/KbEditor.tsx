/**
 * 知识条目的正文框（V57 D-742）：CodeMirror 6（MIT）。写 Markdown；打 [[ 或 @ 出备选（条目、法条、事项、成果），选中即成链接。
 * 只在本机查备选，不联网。样式见 styles-kb.css，颜色只取设计变量。
 */
import { useEffect, useRef } from "react";
import { autocompletion, completionKeymap, type Completion, type CompletionContext, type CompletionResult } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { EditorState, RangeSetBuilder } from "@codemirror/state";
import { Decoration, EditorView, keymap, placeholder, ViewPlugin, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import { kbApi, type LinkOption } from "../api-kb.ts";
import { shortLawLabel } from "../lib/kb-href.ts";
import { NODE_TEXT } from "../lib/kb-graph.ts";

const WIKI = Decoration.mark({ class: "kb-ed-link" });
const HEAD = Decoration.line({ class: "kb-ed-head" });
/** 只给看得见的行上样子：标题加粗，链接换色。 */
const paint = (view: EditorView): DecorationSet => {
  const b = new RangeSetBuilder<Decoration>();
  for (const { from, to } of view.visibleRanges)
    for (let at = from; at <= to; ) {
      const line = view.state.doc.lineAt(at);
      if (/^#{1,6}\s/.test(line.text)) b.add(line.from, line.from, HEAD);
      for (const m of line.text.matchAll(/\[\[[^\[\]\n]{1,240}\]\]|\[[^\[\]\n]{0,120}\]\(kwl:\/\/[a-z]+\/[A-Za-z0-9_-]+\)/g)) b.add(line.from + m.index, line.from + m.index + m[0].length, WIKI);
      at = line.to + 1;
    }
  return b.finish();
};
const looks = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(v: EditorView) {
      this.decorations = paint(v);
    }
    update(u: ViewUpdate): void {
      if (u.docChanged || u.viewportChanged) this.decorations = paint(u.view);
    }
  },
  { decorations: (v) => v.decorations },
);

/** 选中一项：把打的 [[ 或 @ 连同后面的字换成链接；已经写了 ]] 的一起换掉。 */
const put = (o: LinkOption, from: number) => (view: EditorView, _c: Completion, _f: number, to: number): void => {
  const end = view.state.sliceDoc(to, to + 2) === "]]" ? to + 2 : to;
  view.dispatch({ changes: { from, to: end, insert: o.insert }, selection: { anchor: from + o.insert.length }, userEvent: "input.complete" });
};
const source =
  (except: () => string | undefined) =>
  async (cx: CompletionContext): Promise<CompletionResult | null> => {
    const m = cx.matchBefore(/\[\[[^\[\]\n]{0,60}$|(?:^|[^A-Za-z0-9_.])@[^\s@[\]]{0,30}$/);
    if (!m) return null;
    const from = m.text.startsWith("[[") ? m.from : m.from + m.text.indexOf("@");
    const q = cx.state.sliceDoc(from, cx.pos).replace(/^(\[\[|@)/, "");
    const { options } = await kbApi.linkOptions(q, except());
    if (cx.aborted) return null;
    return { from, filter: false, options: options.map((o, i) => ({ label: o.kind === "law" ? shortLawLabel(o.label) : o.label, detail: o.kind === "artifact" || o.kind === "matter" ? o.detail : `${NODE_TEXT[o.kind]}${o.detail ? ` · ${o.detail}` : ""}`, boost: -i, apply: put(o, from) })) };
  };

export function KbEditor({ value, onChange, noteId, label = "正文", autoFocus, invalid }: { value: string; onChange: (v: string) => void; noteId?: string; label?: string; autoFocus?: boolean; invalid?: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const change = useRef(onChange);
  change.current = onChange;
  const id = useRef(noteId);
  id.current = noteId;
  useEffect(() => {
    const v = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: value,
        extensions: [
          history(),
          EditorView.lineWrapping,
          keymap.of([...completionKeymap, ...defaultKeymap, ...historyKeymap]),
          autocompletion({ override: [source(() => id.current)], icons: false, activateOnTypingDelay: 120, maxRenderedOptions: 20 }),
          placeholder("写要点、做法、出处。打 [[ 或 @ 连到别的条目、法条、事项、成果；写“《民法典》第五百八十五条”会自动认出来。"),
          looks,
          EditorView.contentAttributes.of({ "aria-label": label, spellcheck: "false" }),
          EditorView.updateListener.of((u) => u.docChanged && change.current(u.state.doc.toString())),
        ],
      }),
    });
    view.current = v;
    if (autoFocus) v.focus();
    return () => {
      view.current = null;
      v.destroy();
    };
    // 只在挂上时建一次；外面换了内容由下面那段同步
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    const v = view.current;
    if (v && v.state.doc.toString() !== value) v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: value } });
  }, [value]);
  return <div ref={host} className={`kb-editor${invalid ? " is-bad" : ""}`} />;
}
