/**
 * 角标扫描（预览与 Markdown 共用；v9.4 第 21 批，复核 Q3-04）：在一段文字里按“最早出现、同位置最长写法优先、从左到右不重叠”找出每处，
 * 并按写法累计第几次出现（seen 跨段累计）。内核 artifact-facts 按同一规则编号，两边对得上。
 */
export function scanMarks(text: string, raws: readonly string[], seen: Map<string, number>): { start: number; end: number; raw: string; nth: number }[] {
  const sorted = [...raws].filter(Boolean).sort((a, b) => b.length - a.length);
  const out: { start: number; end: number; raw: string; nth: number }[] = [];
  let from = 0;
  for (;;) {
    let at = -1;
    let hit = "";
    for (const r of sorted) {
      const i = text.indexOf(r, from);
      if (i >= 0 && (at < 0 || i < at)) [at, hit] = [i, r];
    }
    if (at < 0) return out;
    const nth = (seen.get(hit) ?? 0) + 1;
    seen.set(hit, nth);
    out.push({ start: at, end: at + hit.length, raw: hit, nth });
    from = at + hit.length;
  }
}

/**
 * 事实上标放到这一小句的末尾（第 56 批 P2-18：“认可经济补偿差额未确认10,667.47元”会读成“未确认”是正文）。
 * 事实处照旧加下划线；上标挪到其后第一个句读之前（没有句读就放在这段文字末尾）。法条角标仍紧跟引用。纯函数。
 */
export type MarkPiece<T> = { k: "text"; s: string } | { k: "at"; s: string; c: T } | { k: "sup"; c: T; glue: { s: string; at: T | undefined } | null; tail?: string };
/** 落在同一处、确认状态相同的几枚并成一枚（V56 真实成果：一句里两处事实，句末叠成“已确认已确认”），悬停说明接着写。 */
function mergeSame<T extends { fact?: unknown; title?: string }>(sups: { pos: number; c: T; seq: number }[]): { pos: number; c: T; seq: number }[] {
  const out: { pos: number; c: T; seq: number }[] = [];
  for (const s of sups) {
    const same = s.c.fact ? out.find((x) => x.pos === s.pos && x.c.fact === s.c.fact) : undefined;
    if (!same) out.push({ ...s });
    else if (s.c.title && !same.c.title?.includes(s.c.title)) same.c = { ...same.c, title: [same.c.title, s.c.title].filter(Boolean).join("\n") };
  }
  return out;
}

export function placeMarks<T extends { fact?: unknown; title?: string }>(text: string, hits: readonly { start: number; end: number; c: T | undefined }[]): MarkPiece<T>[] {
  const clauseEnd = (end: number): number => {
    const m = text.slice(end).search(/[，。；：！？!?\n]/);
    return m < 0 ? text.length : end + m;
  };
  const sups = mergeSame(hits.flatMap((h, seq) => (h.c ? [{ pos: h.c.fact ? clauseEnd(h.end) : h.end, c: h.c, seq }] : [])).sort((a, b) => a.pos - b.pos || a.seq - b.seq));
  const out: MarkPiece<T>[] = [];
  let i = 0;
  let si = 0;
  const text_ = (to: number): void => {
    if (to > i) out.push({ k: "text", s: text.slice(i, to) });
    i = Math.max(i, to);
  };
  const emitTo = (pos: number): void => {
    while (si < sups.length && sups[si]!.pos <= pos) {
      text_(sups[si]!.pos);
      // 上标和它前面一个字绑在一起（不折行）：上标不会单独落到下一行行首
      const prev = out[out.length - 1];
      let glue: { s: string; at: T | undefined } | null = null;
      if (prev && prev.k !== "sup" && prev.s) {
        const cs = [...prev.s];
        glue = { s: cs.pop()!, at: prev.k === "at" ? prev.c : undefined };
        prev.s = cs.join("");
        if (!prev.s) out.pop();
      }
      // 后面紧跟的句读也绑在一起，不会单独落到下一行行首
      const next = sups[si + 1]?.pos === sups[si]!.pos ? "" : (/^[，。；：！？、]/.exec(text.slice(i))?.[0] ?? "");
      out.push({ k: "sup", c: sups[si++]!.c, glue, ...(next ? { tail: next } : {}) });
      i += next.length;
    }
    text_(pos);
  };
  for (const h of hits) {
    if (!h.c?.fact) continue;
    emitTo(h.start);
    out.push({ k: "at", s: text.slice(h.start, h.end), c: h.c });
    i = h.end;
  }
  emitTo(text.length);
  return out;
}
