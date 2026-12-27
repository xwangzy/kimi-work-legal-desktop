/**
 * 成果页（V55 06 §5）：一份 Word 成果的主页面。看谁改了什么、逐处取舍、直接改字、说意见让 AI 改、比较与合并、从 Word 导回。
 * 改的字停 1 秒存下；离开这一页、点“保存为新版本”或空闲 10 分钟才成为一个版本。写入排成一队，后一次总用前一次回来的结果。
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { nav } from "../App.tsx";
import { carriedText } from "../lib/risk-ladder.ts";
import { reviewPath } from "../lib/signoff-page.ts";
import { toast as tellShell } from "../lib/toast.ts";
import { api, KernelError, matterMembers, type MaterialFile, type RelayStatus } from "../api.ts";
import { AI_NOTICE_DECLINED, ensureAiNotice } from "../lib/ai-notice.ts";
import { ownNextId } from "../lib/own-next.ts";
import { docWords, keep, peek } from "../lib/carry-words.ts";
import { stageImportView, takeStagedImport } from "../lib/word-offer.ts";
import { AiBlockLine } from "../components/AiBlockLine.tsx";
import { aiStopped, type AiBlock } from "../lib/ai-block.ts";
import { docApi, wordImport, type DiffView, type DocChange, type DocPage as Page, type DocOp, type DocRequest, type DocStatus, type ImportView } from "../api-doc.ts";
import { learnedApi } from "../api-learned.ts";
import { scopeText } from "../lib/learned-page.ts";
import { Breadcrumb } from "../components/Breadcrumb.tsx";
import { MenuButton, type MenuItem } from "../components/ArtifactRow.tsx";
import { DocBody, type BodyApi, type Mode } from "../components/DocBody.tsx";
import { OfficeEditor, type EditorHandle } from "../components/OfficeEditor.tsx";
import type { EditorRoom } from "../api-editor.ts";
import { editorApi } from "../api-editor.ts";
import { editorChange, keysOfTexts, notThere, nthOfText, saveDocView, savedDocView, type DocView, type ParaSpot } from "../lib/doc-layout.ts";
import { DocCompare } from "../components/DocCompare.tsx";
import { DocImport } from "../components/DocImport.tsx";
import { DocMerge } from "../components/DocMerge.tsx";
import { DocSide, type SideActs, type SideTab } from "../components/DocSide.tsx";
import { Icon } from "../components/Icons.tsx";
import { LoadError, WaitBlock } from "../components/Loading.tsx";
import { Modal } from "../components/Modal.tsx";
import type { LengthTarget } from "../api-matter-ask.ts";
import { lengthText, overText } from "../lib/length-target.ts";
import { DictateButton } from "../components/Dictate.tsx";
import { LengthPick } from "../components/LengthPick.tsx";
import { Select } from "../components/Select.tsx";
import { CiteOverview } from "../components/CiteOverview.tsx";
import { fixText } from "../lib/cite-groups.ts";
import type { ArtifactCitations, CitationItem } from "../lib/citation-review.ts";
import { ago, whenOf, articleIn, blockOfCite, blockOfMark, blocksLabel, carried, diffSummary, editBlock, holesOf, isVisible, nextAfter, othersIn, pasteOps, pendingList, placeOf, PASTE_MAX, rangeKeys, runBlocked, runningText, runResult, shareBlocks, sourcesOf, splitOps, syncText, trackRun, versionWho, type DocTarget, type RunBatch, type SourceItem } from "../lib/doc-page.ts";
import { takePlace } from "../lib/office-view.ts";
import { restoredPlain, restoreTokens, hasTokens } from "../lib/tokens.ts";
import { isSendEnter } from "../lib/send-key.ts";
import { DOC_SIDE_QUERY } from "../lib/sidebar-state.ts";
import { useNarrow } from "../lib/use-narrow.ts";
import { bindSaver, reportUnsaved } from "../lib/unsaved-guard.ts";
import { saveToKb } from "../components/KbSave.tsx";

/** 离开时合成的新版本：从别处用旧地址回来时，打开的是新的那一版。从“版本”里特意打开旧版的除外。 */
const moved = new Map<string, string>();
/** 没存上、人已经离开那份稿子的段（按版本编号、段落键） */
const unsaved = new Map<string, Map<string, { text: string; base: string; lost: boolean }>>();
/** 连续打字时最多攒这么久就存一次（不等停顿）。 */
const MAX_HOLD_MS = 4_000;
/** 打开过的稿子当时叫第几版：两人几乎同时存版本的，同步后编号会往后挪，要告诉人一声。 */
const numbered = new Map<string, number>();
/** 跳到新版本后要说的那一句。 */
let carry: string | null = null;
/** 跳到新版本后要问的：这次改的措辞以后都这样吗（06 §7：措辞须本人点了才算）。 */
let offer: { item_id: string; text: string } | null = null;

const replaceHash = (path: string): void => window.location.replace(`#${path}`);
/** 没连上后台服务（不是内核不同意）：恢复后可以原样再来一次。 */
const unreachable = (e: unknown): boolean => ["", "internal", "kernel_unavailable"].includes((e as KernelError).code ?? "");
const codeOf = (e: unknown): { code: string; reason: string | null; message: string } => {
  const k = e as KernelError;
  return { code: k.code ?? "", reason: (k.detail as { reason?: string } | undefined)?.reason ?? null, message: !k.code ? "后台服务没有回应" : k.message || "没有给出原因" };
};
interface Note {
  text: string;
  bad?: boolean;
  act?: { label: string; run: () => void };
}

export function DocPage({ target }: { target: DocTarget }): ReactNode {
  const [page, setPage] = useState<Page | null>(null);
  const [err, setErr] = useState("");
  const [current, setCurrent] = useState<string | null>(null);
  const [chips, setChips] = useState<string[]>([]);
  const [quote, setQuote] = useState<string | null>(null);
  const currentRef = useRef<string | null>(null);
  currentRef.current = current;
  const [selected, setSelected] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [tab, pickTab] = useState<SideTab>("todo");
  // 窗口窄时右栏是抽屉：点“下一处”不弹出来挡正文，要看意见、依据时才拉开
  const slim = useNarrow(DOC_SIDE_QUERY);
  const [drawer, setDrawer] = useState(false);
  useEffect(() => {
    if (!slim || !drawer) return;
    const on = (e: KeyboardEvent): void => {
      if (e.key === "Escape" && !e.defaultPrevented) setDrawer(false);
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [slim, drawer]);
  const setTab = useCallback((t: SideTab): void => {
    pickTab(t);
    setDrawer(true);
  }, []);
  const [marks, setMarks] = useState(true);
  const [mine, setMine] = useState(false);
  const [second, setSecond] = useState(false);
  const [saving, setSaving] = useState<"" | "wait" | "saving" | "bad">("");
  const [failures, setFailures] = useState<Record<string, string>>({});
  const [hint, setHint] = useState<{ key: string; text: string } | null>(null);
  const [note, setNote] = useState<Note | null>(null);
  const [busy, setBusy] = useState("");
  const [compare, setCompare] = useState<{ from: string; to: string } | null>(null);
  const [importing, setImporting] = useState<ImportView | null>(null);
  const [importErr, setImportErr] = useState<{ text: string; other?: string } | null>(null);
  const [reopenAsk, setReopenAsk] = useState<((ok: boolean) => void) | null>(null);
  const [peers, setPeers] = useState<DocStatus["editing"]>([]);
  const [fresh, setFresh] = useState<string | null>(null);
  const [relay, setRelay] = useState<RelayStatus | null>(null);
  const [away, setAway] = useState(false);
  const [drag, setDrag] = useState(false);
  const [news, setNews] = useState<DiffView | null>(null);
  const [later, setLater] = useState<readonly string[]>([]);
  const [renumbered, setRenumbered] = useState<{ id: string; was: number } | null>(null);
  const [kept, setKept] = useState<readonly string[]>([]);

  // ── 版面（编辑器）与逐段两种看法 ──
  const [view, setView] = useState<DocView>(savedDocView);
  const [engine, setEngine] = useState<boolean | null>(null);
  useEffect(() => void editorApi.capabilities().then((c) => setEngine(c.available)), []);
  /** 编辑器开着哪一份：自己存出来的新版本接着用，不重开 */
  const [sheet, setSheet] = useState<{ id: string; n: number } | null>(null);
  const edRef = useRef<EditorHandle>(null);
  const edRev = useRef(0);
  const edOwn = useRef(new Set<string>());
  /** 和同事一起编辑：谁在、连着没有 */
  const [room, setRoom] = useState<EditorRoom | null>(null);
  const roomRef = useRef(room);
  roomRef.current = room;
  const layout = useRef(false);

  const pageRef = useRef<Page | null>(null);
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  const pending = useRef(new Map<string, { text: string; base: string }>());
  const failed = useRef(new Set<string>());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** 这一口气从什么时候开始打的；存过就清 */
  const since = useRef(0);
  const reopen = useRef(false);
  const caret: Mode["caret"] = useRef(null);
  const shown = useRef(true);
  const bodyRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const records = useRef(-1);
  /** 刚点过“停”：任务结束时不再另报结果 */
  const stopped = useRef(false);
  const batch = useRef<RunBatch | null>(null);
  const targetRef = useRef(target);
  targetRef.current = target;

  const put = useCallback((next: Page): void => {
    const old = pageRef.current;
    const p = { ...next, blocks: shareBlocks(old?.blocks ?? [], next.blocks), names: old && JSON.stringify(old.names) === JSON.stringify(next.names) ? old.names : next.names };
    pageRef.current = p;
    setPage(p);
    // 每存一次修改的编号就重排：选中的、正在改的那一条跟着换到新编号
    if (old) {
      const to = (id: string): string | null => carried(pendingList(old), id, pendingList(p));
      setSelected((s) => s && to(s));
      setEditing((c) => (c && to(`c:${c}`)?.slice(2)) || null);
    }
    const was = numbered.get(p.artifact_version_id);
    if (was !== undefined && was !== p.version) setRenumbered((x) => ({ id: p.artifact_version_id, was: x?.id === p.artifact_version_id ? x.was : was }));
    numbered.set(p.artifact_version_id, p.version);
  }, []);
  /** 被移出或事项结案时没存上的字：留一份可以复制的 */
  const keepWriting = useCallback((): void => {
    const texts = [...pending.current.values()].map((x) => x.text).filter((x) => x.trim());
    pending.current.clear();
    failed.current.clear();
    lost.current.clear();
    setFailures({});
    setSaving("");
    if (texts.length > 0) setKept(texts);
  }, []);
  const [epoch, setEpoch] = useState(0);
  const dropUnsaved = (): void => {
    pending.current.clear();
    failed.current.clear();
    lost.current.clear();
    if (pageRef.current) unsaved.delete(pageRef.current.artifact_version_id);
    setFailures({});
    setSaving("");
    setEpoch((n) => n + 1);
  };
  /** 写入一件接一件：每次都用上一次回来的页面。 */
  const serial = useCallback(<T,>(job: () => Promise<T>): Promise<T> => {
    const run = chain.current.then(job, job);
    chain.current = run.catch(() => undefined);
    return run;
  }, []);
  /** 先前在审查工作台定的照进了这一稿几条 */
  const [came, setCame] = useState<{ id: string; text: string } | null>(null);
  const say = useCallback((text: string, o: Omit<Note, "text"> = {}) => setNote({ text, ...o }), []);
  useEffect(() => {
    if (!note) return;
    const t = setTimeout(() => setNote(null), note.act || note.bad ? 12_000 : 6_000);
    return () => clearTimeout(t);
  }, [note]);

  // ── 直接改字 ──

  /** 因为没连上才没存上的段，连上后自动再存 */
  const lost = useRef(new Set<string>());
  const fail = useCallback((key: string, text: string) => {
    failed.current.add(key);
    setFailures((f) => ({ ...f, [key]: text }));
    setSaving("bad");
  }, []);
  const unfail = useCallback((key: string) => {
    if (!failed.current.delete(key)) return;
    setFailures((f) => Object.fromEntries(Object.entries(f).filter(([k]) => k !== key)));
  }, []);
  /** 离开、换稿时还没存上的段：留着，回到这份稿子时摆回原处。 */
  const stash = useCallback((p: Page | null) => {
    const left = [...failed.current].flatMap((key) => ((it) => (it ? [[key, { ...it, lost: lost.current.has(key) }] as const] : []))(pending.current.get(key)));
    if (p && left.length > 0) unsaved.set(p.artifact_version_id, new Map(left));
  }, []);
  /** 这一版之后的最新版如果是我自己存的、上面又没有同事的版本，就是它；否则 null。 */
  const ownNext = useCallback(async (p: Page): Promise<Page | null> => {
    const cur = await docApi.open(p.artifact_version_id).catch(() => null);
    const to = cur ? ownNextId(cur.versions, p.artifact_version_id, cur.latest_artifact_version_id, cur.me) : null;
    if (!to) return null;
    return docApi.open(to).catch(() => null);
  }, []);
  const saveOne = useCallback(
    async (key: string, again = false): Promise<void> => {
      const it = pending.current.get(key);
      const p = pageRef.current;
      if (!it || !p) return;
      const b = p.blocks.find((x) => x.key === key);
      if (b && b.text === it.text) {
        pending.current.delete(key);
        return;
      }
      setSaving("saving");
      const ops: DocOp[] = [it.text.trim() === "" ? { op: "delete", block: key } : { op: "replace", block: key, text: it.text }];
      const send = async (rev: number): Promise<Page> => (await docApi.edit(p.artifact_version_id, rev, ops, reopen.current)).page;
      let got: Page;
      try {
        got = await send(p.rev);
      } catch (e) {
        const c = codeOf(e);
        if (unreachable(e)) lost.current.add(key);
        if (c.code === "stale_baseline" && !again) {
          const to = await ownNext(p);
          if (to) {
            // 新版本是我自己空闲时自动存的：转到新版本，把这几个字带过去
            put(to);
            moved.set(p.artifact_version_id, to.artifact_version_id);
            replaceHash(`/doc/${to.artifact_version_id}`);
            if (to.blocks.find((x) => x.key === key)?.text === it.base) return saveOne(key, true);
            return fail(key, "没有存上：这一段刚刚被改过。你写的还在这里，可以复制后对照着再改。");
          }
        }
        if (c.reason !== "rev") return fail(key, c.code === "stale_baseline" ? "没有存上：已经有更新的版本。看页面上方的提示，先合并再改。" : `没有存上：${c.message}`);
        // 另一个窗口或 AI 刚写过：取最新的，这一段没被别人动过就接着存
        try {
          const now = await docApi.open(p.artifact_version_id);
          put(now);
          if (now.blocks.find((x) => x.key === key)?.text !== it.base) return fail(key, "没有存上：这一段刚刚被改过。你写的还在这里，可以复制后对照着再改。");
          got = await send(now.rev);
        } catch (e2) {
          if (unreachable(e2)) lost.current.add(key);
          return fail(key, `没有存上：${codeOf(e2).message}`);
        }
      }
      const now = pending.current.get(key);
      if (now && now.text === it.text) pending.current.delete(key);
      else if (now) pending.current.set(key, { text: now.text, base: it.text });
      unfail(key);
      put(got);
    },
    [fail, ownNext, put, unfail],
  );
  const flush = useCallback(
    (): Promise<void> =>
      serial(async () => {
        if (timer.current) clearTimeout(timer.current);
        timer.current = null;
        since.current = 0;
        const here = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>(".doc-b")?.dataset.key;
        for (const [key, it] of [...pending.current]) {
          if (failed.current.has(key)) continue;
          // 整段清空又还停在这一段里：多半是要重写，等离开这一段再算删掉
          if (it.text.trim() === "" && key === here && shown.current) continue;
          await saveOne(key);
        }
        setSaving(failed.current.size > 0 ? "bad" : [...pending.current.values()].some((x) => x.text.trim() !== "") ? "wait" : "");
        if ([...pending.current.keys()].some((k) => !failed.current.has(k))) timer.current ??= setTimeout(() => void flushRef.current(), 1000);
      }),
    [saveOne, serial],
  );
  const flushRef = useRef(flush);
  flushRef.current = flush;

  /** 编辑器里手头的字先存下，再做别的；存不上就不往下做。 */
  const settle = useCallback(async (): Promise<boolean> => {
    await flush();
    if (!layout.current || !edRef.current) return true;
    try {
      const r = await edRef.current.flush();
      if (r) {
        edRev.current = r.rev;
        edOwn.current.add(r.artifact_version_id);
      }
      setSaving("");
      return true;
    } catch (e) {
      setSaving("bad");
      say(`没有存上：${codeOf(e).message}`, { bad: true, act: { label: "重新打开", run: () => setSheet((x) => x && { ...x, n: x.n + 1 }) } });
      return false;
    }
  }, [flush, say]);
  /** 工作副本不是编辑器写的那一份了（处理了修改、助手改过）：重开编辑器取最新的 */
  const reopenIfMoved = useCallback((p: Page): void => {
    if (!layout.current || p.rev === edRev.current) return;
    edRev.current = p.rev;
    // 和同事一起编辑时由房间换底稿、通知每个窗口接上，这里不另外重开
    if (roomRef.current) return;
    setSheet((x) => x && { id: p.artifact_version_id, n: x.n + 1 });
  }, []);

  /** 关窗、退出之前：光标先离开正文（整段清空的也算定了），没连上才没存上的再试一次，然后报还剩几段。 */
  const unsavedNow = useCallback((): number => [...unsaved.values()].reduce((n, m) => n + m.size, 0) + pending.current.size, []);
  useEffect(() => reportUnsaved(unsavedNow()), [saving, failures, unsavedNow]);
  useEffect(
    () =>
      bindSaver(async () => {
        (document.activeElement as HTMLElement | null)?.blur();
        for (const k of lost.current) unfail(k);
        lost.current.clear();
        await flushRef.current();
        return unsavedNow();
      }),
    [unfail, unsavedNow],
  );

  const fresher = useCallback(async (id: string): Promise<Page> => {
    const p = await docApi.open(id);
    put(p);
    return p;
  }, [put]);

  /** 除打字以外的写入：先把打的字存了，再做这一件；页面变过就取新的再试一次。 */
  const act = useCallback(
    async (job: (p: Page) => Promise<{ page?: Page } | unknown>): Promise<boolean> => {
      if (!(await settle())) return false;
      return serial(async () => {
        let p = pageRef.current;
        if (!p) return false;
        if (layout.current && p.rev !== edRev.current) p = await fresher(p.artifact_version_id);
        const go = async (cur: Page): Promise<void> => {
          const r = (await job(cur)) as { page?: Page } | null;
          reopenIfMoved(r && typeof r === "object" && r.page ? (put(r.page), r.page) : await fresher(cur.artifact_version_id));
        };
        try {
          await go(p);
          return true;
        } catch (e) {
          const c = codeOf(e);
          if (c.reason === "rev") {
            try {
              await go(await fresher(p.artifact_version_id));
              return true;
            } catch (e2) {
              say(codeOf(e2).message, { bad: true });
              return false;
            }
          }
          say(c.message, { bad: true });
          if (c.code === "stale_change" || c.code === "stale_baseline" || c.code === "conflict") await fresher(p.artifact_version_id).catch(() => undefined);
          return false;
        }
      });
    },
    [reopenIfMoved, fresher, put, say, serial, settle],
  );
  /** 存成一版；返回现在该看的那一版。 */
  const commit = useCallback(async (leaving = false): Promise<{ id: string; saved: boolean; learned: string[]; asks?: { item_id: string; text: string }[]; paused?: string[] } | null> => {
    if (!(await settle())) return null;
    if (failed.current.size > 0) {
      say("有一段没有存上，先处理那一段。", { bad: true });
      return null;
    }
    return serial(async () => {
      const p = pageRef.current;
      if (!p) return null;
      if (!p.can_write || (!p.dirty && !p.running && !(layout.current && edRev.current > 0))) return { id: p.artifact_version_id, saved: false, learned: [] };
      try {
        const r = await docApi.commit(p.artifact_version_id, leaving);
        if (r.saved) {
          moved.set(p.artifact_version_id, r.artifact_version_id);
          edOwn.current.add(r.artifact_version_id);
        }
        edRev.current = 0;
        return { id: r.artifact_version_id, saved: r.saved, learned: (r.learned?.learned ?? []).map((x) => x.text), asks: r.learned?.candidates ?? [], paused: (r.learned?.paused ?? []).map((x) => `${x.text.replace(/[。；]$/, "")}（${x.why}）`) };
      } catch (e) {
        say(codeOf(e).message, { bad: true });
        return null;
      }
    });
  }, [say, serial, settle]);

  // 打开、切换版本
  const [nonce, setNonce] = useState(0);
  const [ask, setAsk] = useState<{ item_id: string; text: string } | null>(null);
  const said = useRef<Said | null>(null);
  useEffect(() => {
    let live = true;
    const id = target.artifactId;
    const prev = pageRef.current;
    if (prev?.artifact_version_id === id) return;
    const to = moved.get(id);
    if (to && to !== prev?.artifact_version_id) return replaceHash(`/doc/${to}${target.block ? `?block=${encodeURIComponent(target.block)}` : ""}`);
    void (async () => {
      setErr("");
      if (prev) await commit(true);
      try {
        const p = await docApi.open(id);
        if (!live) return;
        if (pageRef.current && pageRef.current.matter_id !== p.matter_id) pageRef.current = null;
        stash(prev);
        reopen.current = false;
        records.current = -1;
        pending.current.clear();
        failed.current.clear();
        lost.current.clear();
        setFailures({});
        setSaving("");
        setCompare(null);
        setEditing(null);
        setFresh(null);
        setPeers(p.editing.map((e) => ({ ...e, name: p.names[e.user_id] ?? "同事" })));
        put(p);
        for (const v of p.versions) {
          const k = unsaved.get(v.artifact_version_id);
          if (!k) continue;
          unsaved.delete(v.artifact_version_id);
          for (const [key, it] of k) {
            if (!p.blocks.some((b) => b.key === key)) {
              say(`上次有一段没有存上，这一版里已经没有那一段了。你写的是：${it.text}`, { bad: true });
              continue;
            }
            pending.current.set(key, { text: it.text, base: it.base });
            if (it.lost) lost.current.add(key);
            fail(key, "上次没有存上：你写的还在这里，改一下会再存一次。");
          }
        }
        // 换了一份稿子（不是同一份的另一版）：从头看起，上一份选中的、打了一半的意见不带过来
        if (prev && !p.versions.some((v) => v.artifact_version_id === prev.artifact_version_id)) {
          batch.current = null;
          setCurrent(null);
          setChips([]);
          setQuote(null);
          setSelected(null);
          setHint(null);
          pickTab("todo");
          bodyRef.current?.scrollTo(0, 0);
        }
        // 审合同的修订稿：改动都是我接受过的审查意见，打开就要看得见改了哪里
        if (!prev || !p.versions.some((v) => v.artifact_version_id === prev.artifact_version_id)) setMine(p.kind === "revision_draft");
        setImportErr(null);
        setNote((n) => (carry ? null : n));
        if (carry) {
          say(carry);
          carry = null;
        }
        // 照进几条、哪条没照进、为什么：留在页上，点了“知道了”才收（V57 产品负责人第三轮：六秒就没了，没看到）
        if (p.carried || p.carried_left?.length) setCame({ id, text: carriedText(p.carried ?? 0, p.carried_left, "已照进这份修订稿") });
        setAsk(offer);
        offer = null;
        const at = target.block ? { block: target.block, mark: target.mark } : takePlace(id, p.blocks);
        if (at) setTimeout(() => goto(at.block, false, at.mark), 60);
      } catch (e) {
        if (live) {
          const why = codeOf(e);
          // 表格、演示稿、PDF 不在这一页看：直接带到它们自己的核对页，不让人对着“重试”干等
          if (why.code === "unsupported_file") return window.location.replace(`#/review/${id}`);
          pageRef.current = null;
          setPage(null);
          setErr(why.message);
        }
      }
    })();
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target.artifactId, nonce]);
  useEffect(() => {
    if (target.block && pageRef.current?.artifact_version_id === target.artifactId) goto(target.block, false, target.mark);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target.block]);
  // 离开这一页：改过的合成一个版本
  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
      const left = pageRef.current;
      if (left) void commit(true).then((r) => {
        // 离开时自动存成了新的一版：说一声，免得回来发现版本多了一个不知道哪来的
        if (r?.saved) tellShell(`《${left.filename.replace(/\.docx$/i, "")}》改过的地方存成了第 ${left.versions.length + 1} 版`, { label: "回去看", run: () => nav(`/doc/${r.id}`) });
      }).finally(() => {
        stash(pageRef.current);
        reportUnsaved([...unsaved.values()].reduce((n, m) => n + m.size, 0));
      });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 导入稿：地址里带着编号，刷新后还在
  useEffect(() => {
    const id = target.importId;
    if (!id) return setImporting(null);
    if (importing?.import_id === id) return;
    const ready = takeStagedImport(id);
    if (ready) return setImporting(ready);
    wordImport.view(id).then(setImporting).catch((e) => {
      setImporting(null);
      say(codeOf(e).message, { bad: true });
      replaceHash(`/doc/${targetRef.current.artifactId}`);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target.importId]);

  // ── 轮询：另一个窗口、AI、同事同步过来的变化 ──
  const running = page?.running ?? null;
  /** 助手改稿时换到逐段看，看得见它改到哪一段；改完自动回到版面 */
  const sheeting = view === "layout" && engine === true && !!page && !running && !compare && !importing && !target.merge;
  layout.current = sheeting;
  useEffect(() => {
    if (!page) return;
    setSheet((x) => (x && (x.id === page.artifact_version_id || edOwn.current.has(page.artifact_version_id)) ? x : { id: page.artifact_version_id, n: 0 }));
  }, [page?.artifact_version_id]);
  const step = useCallback(async (): Promise<void> => {
    const p = pageRef.current;
    if (!p || document.hidden) return;
    let s: DocStatus;
    try {
      s = await docApi.status(p.artifact_version_id);
      setAway(false);
    } catch (e) {
      const { code, message } = codeOf(e);
      if (code !== "forbidden" && code !== "not_found") {
        setAway(true);
        return;
      }
      // 已经看不到这个事项了：正文收起来，没存上的字留给他
      if (pageRef.current?.artifact_version_id !== p.artifact_version_id) return;
      keepWriting();
      pageRef.current = null;
      setPage(null);
      setErr(message);
      return;
    }
    if (pageRef.current?.artifact_version_id !== p.artifact_version_id) return;
    setPeers(s.editing);
    if (lost.current.size > 0) {
      for (const k of lost.current) unfail(k);
      lost.current.clear();
      void flushRef.current();
    }
    const first = records.current < 0;
    const changed = s.can_write !== pageRef.current.can_write || (s.writing ?? null) !== (pageRef.current.writing ?? null) || s.rev !== pageRef.current.rev || JSON.stringify(s.running) !== JSON.stringify(pageRef.current.running) || s.latest_artifact_version_id !== pageRef.current.latest_artifact_version_id || (!first && s.records !== records.current);
    records.current = s.records;
    if (!changed) return;
    await serial(async () => {
      const before = pageRef.current;
      if (!before || before.artifact_version_id !== p.artifact_version_id) return;
      const next = await docApi.open(p.artifact_version_id).catch(() => null);
      if (!next || pageRef.current?.artifact_version_id !== p.artifact_version_id) return;
      if (before.can_write && !next.can_write) keepWriting();
      const finished = before.running !== null && next.running === null;
      const newest = next.versions.find((v) => v.artifact_version_id === next.latest_artifact_version_id);
      const follow = newest && newest.artifact_version_id !== next.artifact_version_id && newest.by === next.me && before.latest_artifact_version_id === before.artifact_version_id && !next.dirty && pending.current.size === 0;
      batch.current = trackRun(batch.current, before, next);
      // 有新版就直接换过去：先摆一下已经不能改的旧版，下面的输入框会收掉一瞬，写了一半的话跟着没了（V57 第八轮界面评审必改 3）
      const last = follow ? await docApi.open(newest.artifact_version_id).catch(() => null) : null;
      // 任务刚做完：先前在审查工作台定的这时照进来
      const came = [next, last].find((x) => x?.carried || x?.carried_left?.length);
      if (came) setCame({ id: came.artifact_version_id, text: carriedText(came.carried ?? 0, came.carried_left, "已照进这份修订稿") });
      if (!follow || !last) {
        put(next);
        if (!next.running && next.rev !== before.rev) reopenIfMoved(next);
      } else {
        moved.set(next.artifact_version_id, newest.artifact_version_id);
        // 编辑器里这份存成的，编辑器接着写；助手在追问里出的、导入合并来的，内容不一样，编辑器要重开
        if (newest.how === "draft.save") edOwn.current.add(newest.artifact_version_id);
        edRev.current = 0;
        put(last);
        replaceHash(`/doc/${newest.artifact_version_id}`);
      }
      if (finished && batch.current) {
        const r = runResult(batch.current, pageRef.current!);
        batch.current = null;
        if (stopped.current) stopped.current = false;
        else say(r.text, { ...(r.bad ? { bad: true } : {}), ...(r.go ? { act: { label: "去看", run: () => pick(r.go!) } } : {}) });
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [put, say, serial, unfail]);
  useEffect(() => {
    if (!page) return;
    const t = setInterval(() => void step(), running ? 2000 : 5000);
    // 切走再回来：马上看一眼有没有变（空闲 10 分钟会自动存成新版本），不等下一拍
    const back = (): void => void (!document.hidden && step());
    document.addEventListener("visibilitychange", back);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", back);
    };
  }, [page?.artifact_version_id, running !== null, step]);
  useEffect(() => {
    if (!page?.team) return;
    const read = (): void => void api.relayStatus().then(setRelay).catch(() => {});
    read();
    const t = setInterval(read, 30_000);
    return () => clearInterval(t);
  }, [page?.team]);

  // 从签发页“看这一版改了什么”过来：打开就和那一版比
  const cameFrom = useRef<string | null>(target.from ?? null);
  useEffect(() => {
    const from = cameFrom.current;
    if (!page || !from) return;
    cameFrom.current = null;
    if (from !== page.artifact_version_id && page.versions.some((v) => v.artifact_version_id === from)) setCompare({ from, to: page.artifact_version_id });
  }, [page]);

  // 哪几节看过（签发前要按节看过）：看得见的节累计时间，每 5 秒记一次
  useEffect(() => {
    if (!page || compare || importing || target.merge) return;
    const root = bodyRef.current;
    if (!root && !layout.current) return;
    const vis = new Set<string>();
    const io = new IntersectionObserver((es) => es.forEach((e) => ((k) => k && (e.isIntersecting ? vis.add(k) : vis.delete(k)))((e.target as HTMLElement).dataset.key)), { root, threshold: 0.5 });
    root?.querySelectorAll(".doc-b[data-key]").forEach((x) => io.observe(x));
    const ms = new Map<number, number>();
    const tick = setInterval(() => {
      if (document.hidden || !document.hasFocus()) return;
      const at = new Map(pageRef.current?.blocks.map((b) => [b.key, b.section]));
      for (const s of new Set([...(layout.current ? inSight.current : vis)].map((k) => at.get(k)).filter((x): x is number => x !== undefined))) ms.set(s, (ms.get(s) ?? 0) + 1000);
    }, 1000);
    const send = setInterval(() => {
      const p = pageRef.current;
      if (!p || ms.size === 0) return;
      const items = [...ms].flatMap(([s, t]) => (p.sections[s] && !p.sections[s]!.seen ? [{ key: p.sections[s]!.key, hash: p.sections[s]!.hash, ms: t }] : []));
      ms.clear();
      if (items.length > 0) void docApi.viewed(p.artifact_version_id, items).catch(() => {});
    }, 5000);
    return () => {
      io.disconnect();
      clearInterval(tick);
      clearInterval(send);
    };
  }, [page?.artifact_version_id, page?.blocks.length, !!compare, !!importing, !!target.merge, sheeting]);

  // 同事存的最新版：说清改了几段
  const colleague = page && page.created_by !== page.me && page.previous_artifact_version_id && page.latest_artifact_version_id === page.artifact_version_id ? page.artifact_version_id : page && !page.editable && page.latest_artifact_version_id !== page.artifact_version_id && page.versions.find((v) => v.artifact_version_id === page.latest_artifact_version_id)?.by !== page.me ? page.latest_artifact_version_id : null;
  useEffect(() => {
    setNews(null);
    if (!colleague) return;
    let live = true;
    // 和自己上次看到的那一版比：退回以后又改过几版的，只和上一版比会说成“文字没有变化”
    docApi.diff(colleague, colleague === page?.artifact_version_id ? (page.last_seen_version_id ?? undefined) : page?.artifact_version_id).then((d) => live && setNews(d)).catch(() => {});
    return () => {
      live = false;
    };
  }, [colleague]);

  // 依据：打开那一栏时才取
  const [sources, setSources] = useState<{ id: string; of: (p: Page) => Map<string, SourceItem[]>; cites: ArtifactCitations | null; plain: (t: string) => string } | null>(null);
  const [sourcesErr, setSourcesErr] = useState<string | null>(null);
  useEffect(() => {
    if (tab !== "basis" || !page || sources?.id === page.artifact_version_id) return;
    let live = true;
    setSourcesErr(null);
    void (async () => {
      const [c, i] = await Promise.all([api.artifactCitations(page.artifact_version_id), docApi.issues(page.matter_id)]);
      const items = c.citations?.items ?? [];
      const facts = c.facts ?? [];
      const all = [...items.map((x) => `${x.raw}\n${x.article_text ?? ""}\n${x.reason ?? ""}\n${x.claim ?? ""}`), ...facts.flatMap((m) => [m.raw, ...m.facts.flatMap((f) => [f.statement, f.quote ?? "", f.filename ?? ""])])].join("\n");
      const map = hasTokens(all) ? await restoreTokens(page.matter_id, all) : new Map<string, string | null>();
      const plain = (t: string): string => restoredPlain(t, map);
      if (live) setSources({ id: page.artifact_version_id, of: (p) => sourcesOf(p.blocks, items, facts, i.issues, plain), cites: c.citations, plain });
    })().catch((e) => live && setSourcesErr(codeOf(e).message));
    return () => {
      live = false;
    };
  }, [tab, page, sources]);
  const sourceMap = useMemo(() => (page && sources?.id === page.artifact_version_id ? sources.of(page) : null), [page, sources]);

  const items = useMemo(() => (page ? pendingList(page) : []), [page]);
  const changeItems = useMemo(() => items.filter((i) => i.type === "change"), [items]);
  const asked = useMemo(() => {
    const m = new Map<string, number>();
    for (const i of items) if (i.type === "request") for (const k of i.request.blocks) m.set(k, (m.get(k) ?? 0) + 1);
    return m;
  }, [items]);
  const advice = useMemo(() => new Set((page?.suggestions ?? []).map((s) => s.block)), [page]);
  const basisKeys = useMemo(() => (second && sourceMap ? new Set(sourceMap.keys()) : new Set<string>()), [second, sourceMap]);
  const holes = useMemo(() => holesOf(page?.blocks ?? []), [page]);
  const canEdit = !!page && page.can_write && page.editable && !importing && !target.merge;

  // ── 定位 ──
  const elOf = (key: string): HTMLElement | null => bodyRef.current?.querySelector<HTMLElement>(`.doc-b[data-key="${CSS.escape(key)}"]`) ?? null;
  function goto(key: string | null, withCaret: boolean, mark?: string, show?: string): void {
    if (!key) return;
    if (layout.current) {
      const blocks = pageRef.current?.blocks ?? [];
      const at = nthOfText(blocks, key);
      if (at)
        void edRef.current?.goto({ ...at, hand: withCaret || !!mark, ...(mark ? { pick: mark } : {}), ...(show ? { show } : {}) }).then((ok) => {
          if (!ok && mark && shown.current) say(notThere(blocks, key, mark), { bad: true });
        });
    } else {
      const to = (): void => elOf(key)?.scrollIntoView({ block: "center" });
      to();
      requestAnimationFrame(to);
    }
    setCurrent(key);
    setChips([key]);
    setQuote(null);
    if (withCaret) caret.current = { key, at: "end" };
  }
  function pick(id: string | null): void {
    setSelected(id);
    if (!id) return;
    pickTab("todo");
    const it = pendingList(pageRef.current ?? { blocks: [], outside: [], requests: [], suggestions: [] }).find((x) => x.id === id);
    const key = it?.type === "change" ? it.block?.key : it?.type === "request" ? it.request.blocks[0] : it?.suggestion.block;
    const change = layout.current && it?.type === "change" ? changeIn(it.change) : null;
    if (change) void edRef.current?.goto({ change });
    else if (layout.current && key) void edRef.current?.goto(nthOfText(pageRef.current?.blocks ?? [], key) ?? {});
    else if (key) {
      const r = elOf(key)?.getBoundingClientRect();
      const box = bodyRef.current?.getBoundingClientRect();
      if (!r || !box || r.top < box.top || r.bottom > box.bottom) {
        elOf(key)?.scrollIntoView({ block: "center" });
        requestAnimationFrame(() => elOf(key)?.scrollIntoView({ block: "center" }));
      }
    }
    setTimeout(() => listRef.current?.querySelector(`[data-item="${CSS.escape(id)}"]`)?.scrollIntoView({ block: "nearest" }), 0);
  }
  const walk = (d: 1 | -1): void => {
    if (changeItems.length === 0) return;
    const i = changeItems.findIndex((x) => x.id === selected);
    pick(changeItems[i < 0 ? (d > 0 ? 0 : changeItems.length - 1) : (i + d + changeItems.length) % changeItems.length]!.id);
  };

  // ── 版面视图 ──
  const onSaved = useCallback(
    (m: { artifact_version_id: string; rev: number }): void => {
      edRev.current = m.rev;
      edOwn.current.add(m.artifact_version_id);
      setSaving("");
      void serial(async () => {
        const was = pageRef.current;
        if (!was) return;
        const p = await fresher(m.artifact_version_id);
        if (p.artifact_version_id !== was.artifact_version_id) {
          moved.set(was.artifact_version_id, p.artifact_version_id);
          replaceHash(`/doc/${p.artifact_version_id}`);
        }
      }).catch(() => undefined);
    },
    [fresher, serial],
  );
  const onSelection = useCallback((paras: string[], q: string, spots?: (ParaSpot | null)[]): void => {
    const bs = pageRef.current?.blocks ?? [];
    const keys = keysOfTexts(bs, paras, Math.max(0, bs.findIndex((b) => b.key === currentRef.current)), spots);
    // 认不准是哪一段（空行、刚写还没存的一段）：说的意见算对整份稿子的，不留着上一次那段
    if (keys.length === 0) return setChips([]), setQuote(null);
    setCurrent(keys[0]!);
    setChips(keys);
    setQuote(keys.length === 1 && q.length > 1 && q.length < (paras[0]?.length ?? 0) ? q : null);
  }, []);
  /** 编辑器里眼下看得见的段 */
  const inSight = useRef<readonly string[]>([]);
  const onVisible = useCallback((texts: string[]): void => {
    inSight.current = keysOfTexts(pageRef.current?.blocks ?? [], texts);
  }, []);
  const switchView = async (v: DocView): Promise<void> => {
    if (v === view || !(await settle())) return;
    if (layout.current && pageRef.current) await serial(() => fresher(pageRef.current!.artifact_version_id)).catch(() => undefined);
    setView(v);
    saveDocView(v);
  };

  // ── 已签发：再改之前问一次 ──
  const mayWrite = async (): Promise<boolean> => {
    const p = pageRef.current;
    if (!p || !["approved", "issued"].includes(p.status) || p.dirty || reopen.current) return true;
    const ok = await new Promise<boolean>((res) => setReopenAsk(() => res));
    setReopenAsk(null);
    if (ok) reopen.current = true;
    return ok;
  };
  const write = async (job: (p: Page) => Promise<unknown>): Promise<boolean> => (await mayWrite()) && act(job);

  const changesNow = (): DocChange[] => (pageRef.current?.blocks ?? []).flatMap((b) => b.changes);
  const changeIn = (c: DocChange): ReturnType<typeof editorChange> => editorChange(pageRef.current?.blocks ?? [], c);
  /** 版面视图里在编辑器中就地处理，不重开；没对上就交给内核按段处理。 */
  const inEditor = async (id: string, action: "accept" | "reject"): Promise<boolean> => {
    if (!layout.current || !edRef.current || !(await mayWrite())) return false;
    // 手头刚写的先存下，两边才是同一份字
    if (!(await settle())) return false;
    if (pageRef.current!.rev !== edRev.current) await serial(() => fresher(pageRef.current!.artifact_version_id)).catch(() => undefined);
    const c = changesNow().find((x) => x.id === id);
    const at = c && changeIn(c);
    if (!at || !(await edRef.current.decide(at, action))) return false;
    if (!(await settle())) return true;
    await serial(() => fresher(pageRef.current!.artifact_version_id)).catch(() => undefined);
    return true;
  };

  /** 这次已处理的记到哪一条了：之后多出来的就是刚处理的 */
  const handledTo = (): number => Math.max(-1, ...(pageRef.current?.disposed ?? []).map((d) => d.i));
  /** 做完说一声，并给一次反悔的机会。inPlace：在编辑器里做的，先用编辑器自己的撤销，不用重开 */
  const offerUndo = (text: string, was: number, inPlace: boolean): void => {
    const items = (pageRef.current?.disposed ?? []).filter((d) => d.i > was).map((d) => d.i);
    if (items.length === 0 && !inPlace) return;
    const undo = async (): Promise<void> => {
      if (inPlace && layout.current && (await edRef.current?.undo())) {
        if (await settle()) await serial(() => fresher(pageRef.current!.artifact_version_id)).catch(() => undefined);
        return say("已撤销，这处修改又回到待处理。");
      }
      await reopenItems(items);
    };
    say(text, { act: { label: "撤销", run: () => void undo() } });
  };
  const reopenItems = async (items: number[]): Promise<void> => {
    if (items.length > 0 && (await write((p) => docApi.reopen(p.artifact_version_id, p.rev, items)))) say(items.length > 1 ? `${items.length} 处修改又回到待处理。` : "这处修改又回到待处理。");
  };

  const resolve = async (ids: string[], action: "accept" | "reject"): Promise<void> => {
    const before = pendingList(pageRef.current!);
    const where = pageRef.current!.blocks.find((b) => b.changes.some((c) => c.id === ids[0]));
    const was = handledTo();
    const there = ids.length === 1 && (await inEditor(ids[0]!, action));
    const ok = there || await write((p) => docApi.resolve(p.artifact_version_id, p.rev, { decisions: ids.map((id) => ({ id, action })) }, reopen.current));
    if (!ok) return;
    const at = where ? placeOf(where) : "";
    // 一条被拆成几处取舍，取一处舍一处可能不成句：同一条里还有没定的，说一声
    const rest = ids.length === 1 && where ? (pageRef.current?.blocks.find((b) => b.key === where.key)?.changes.length ?? 0) : 0;
    offerUndo(`已${action === "accept" ? "接受" : "拒绝"}${ids.length > 1 ? ` ${ids.length} 处` : at ? `${at}的修改` : "这处修改"}${rest > 0 ? `。同一${at.endsWith("条") ? "条" : "段"}还有 ${rest} 处没定，定完合起来读一遍` : ""}`, was, there);
    if (selected && ids.some((id) => `c:${id}` === selected)) pick(nextAfter(before, selected, pendingList(pageRef.current!)));
  };

  const bodyApi: BodyApi = {
    mayType: () => {
      const p = pageRef.current;
      if (p && ["approved", "issued"].includes(p.status) && !p.dirty && !reopen.current) {
        void mayWrite();
        return false;
      }
      return true;
    },
    typed: (key, text) => {
      const b = pageRef.current?.blocks.find((x) => x.key === key);
      const was = pending.current.get(key);
      if (b && b.text === text && !was) return;
      pending.current.set(key, { text, base: was?.base ?? b?.text ?? "" });
      unfail(key);
      setHint((h) => (h?.key === key ? null : h));
      setSaving("wait");
      if (timer.current) clearTimeout(timer.current);
      since.current ||= Date.now();
      timer.current = setTimeout(() => void flushRef.current(), Math.max(0, Math.min(1000, since.current + MAX_HOLD_MS - Date.now())));
    },
    left: () => setTimeout(() => void flushRef.current(), 0),
    hasPending: (key) => pending.current.has(key),
    pendingText: (key) => pending.current.get(key)?.text ?? null,
    enter: (key, text, at) => {
      if (at >= text.length) {
        void flushRef.current();
        setFresh(key);
        return;
      }
      pending.current.delete(key);
      void write((p) => docApi.edit(p.artifact_version_id, p.rev, splitOps(key, text, at), reopen.current)).then((ok) => ok && afterKey(key, 0));
    },
    joinUp: (key, text) => {
      const p = pageRef.current!;
      const i = p.blocks.findIndex((b) => b.key === key);
      let j = i - 1;
      while (j >= 0 && !isVisible(p.blocks[j]!)) j--;
      const up = p.blocks[j];
      if (!up) return;
      const cur = p.blocks[i]!;
      if (editBlock(up) || up.cell || othersIn(cur).length > 0) return setHint({ key, text: up.cell ? "上面是表格，不能和它并成一段。" : othersIn(cur).length > 0 ? "这一段还有没处理的修改：先接受或拒绝，再并到上一段。" : `不能并到上一段：${editBlock(up)}。` });
      const head = pending.current.get(up.key)?.text ?? up.text;
      pending.current.delete(key);
      void write((q) => docApi.edit(q.artifact_version_id, q.rev, [...(text ? [{ op: "replace" as const, block: up.key, text: head + text }] : []), { op: "delete", block: key }], reopen.current)).then((ok) => {
        if (!ok) return;
        caret.current = { key: up.key, at: head.length };
        setCurrent(up.key);
        setChips([up.key]);
      });
    },
    paste: (key, text, from, to, pasted) => {
      const r = pasteOps(key, text, from, to, pasted);
      if (!Array.isArray(r)) return "tooMany" in r ? setHint({ key, text: `一次最多粘贴 ${PASTE_MAX} 段，这里有 ${r.tooMany} 段。请分几次，或在 Word 里改好再导回来。` }) : bodyApi.typed(key, r.text);
      pending.current.delete(key);
      void write((p) => docApi.edit(p.artifact_version_id, p.rev, r, reopen.current)).then((ok) => {
        if (!ok) return;
        const lines = (r[1] as { lines: string[] }).lines;
        const bs = pageRef.current?.blocks ?? [];
        const last = bs[bs.findIndex((x) => x.key === key) + lines.length];
        if (last) {
          caret.current = { key: last.key, at: lines[lines.length - 1]!.length - (text.length - to) };
          setCurrent(last.key);
          setChips([last.key]);
        }
      });
    },
    hint: (key, text) => setHint({ key, text }),
    current: (key) => {
      setCurrent(key);
      setChips([key]);
      setQuote(null);
      setHint(null);
    },
    shift: (key) => {
      if (!pageRef.current) return;
      setChips(rangeKeys(pageRef.current.blocks, current ?? key, key));
      setQuote(null);
    },
    toList: () => {
      setTab("todo");
      if (!selected || !items.some((i) => i.id === selected)) {
        const here = items.find((i) => (i.type === "change" ? i.block?.key === current : i.type === "request" ? i.request.blocks.includes(current ?? "") : i.suggestion.block === current));
        setSelected((here ?? items[0])?.id ?? null);
      }
      setTimeout(() => listRef.current?.focus({ preventScroll: true }), 0);
    },
    move: (key, dir, x) => {
      const list = (pageRef.current?.blocks ?? []).filter(isVisible);
      const to = list[list.findIndex((b) => b.key === key) + dir];
      if (!to) return;
      const el = elOf(to.key)?.querySelector<HTMLElement>(".doc-t");
      el?.scrollIntoView({ block: "nearest" });
      const r = el?.getBoundingClientRect();
      caret.current = { key: to.key, at: x !== null && x > 0 && r ? { x: Math.min(Math.max(x, r.left + 1), r.right - 1), y: dir > 0 ? r.top + 8 : r.bottom - 8 } : dir > 0 ? 0 : "end" };
      setCurrent(to.key);
      setChips([to.key]);
      setQuote(null);
    },
    pickChange: (id) => {
      setSelected(`c:${id}`);
      pickTab("todo");
      setTimeout(() => listRef.current?.querySelector(`[data-item="${CSS.escape(`c:${id}`)}"]`)?.scrollIntoView({ block: "nearest" }), 0);
    },
    hole: () => page && void leaveTo(`/matter/${page.matter_id}/issues`),
    resolve: (ids, action) => void resolve(ids, action),
    editAccept: (id) => {
      pick(`c:${id}`);
      setEditing(id);
    },
    stop: () => void stop(),
    retry: (key) => {
      unfail(key);
      void flushRef.current();
    },
    dropText: (key) => {
      pending.current.delete(key);
      unfail(key);
      setSaving(failed.current.size > 0 ? "bad" : "");
    },
    showStale: (key) => {
      setCurrent(key);
      setTab("basis");
    },
    showSuggestion: (key) => {
      const s = pageRef.current?.suggestions.find((x) => x.block === key);
      if (s) pick(`s:${s.suggestion_id}`);
    },
  };
  const bodyApiRef = useRef(bodyApi);
  bodyApiRef.current = bodyApi;
  /** 新分出来的那一段：排在 key 后面的第一段 */
  const afterKey = (key: string, at: number | "end"): void => {
    const bs = pageRef.current?.blocks ?? [];
    const b = bs[bs.findIndex((x) => x.key === key) + 1];
    if (!b) return;
    caret.current = { key: b.key, at };
    setCurrent(b.key);
    setChips([b.key]);
  };
  const onFresh = (after: string, text: string, at: number | "end", focus: boolean): void => {
    void write((p) => docApi.edit(p.artifact_version_id, p.rev, [{ op: "insert_after", block: after, lines: [text] }], reopen.current)).then((ok) => {
      if (!ok) return say(`新加的一段没有存上，文字已复制：${text.slice(0, 40)}`, { bad: true }), void navigator.clipboard.writeText(text).catch(() => {});
      setFresh(null);
      if (focus) afterKey(after, at);
    });
  };

  // ── 意见 ──
  const [people, setPeople] = useState<{ value: string; label: string }[]>([]);
  useEffect(() => {
    setPeople([]);
    if (!page?.team || !page.can_write) return;
    matterMembers
      .list(page.matter_id)
      .then((r) => setPeople(r.members.filter((m) => m.user_id !== page.me && m.name).map((m) => ({ value: m.user_id, label: `${m.name}（代录）` }))))
      .catch(() => {});
  }, [page?.team, page?.matter_id, page?.can_write, page?.me]);
  /** 这位律师头一次用 AI：先看一眼数据去哪、结果都是草稿（和发起任务、问答同一份告知，看过就不再出）。 */
  const noticed = async (): Promise<boolean> => {
    const ok = await ensureAiNotice(api.aiNotice, api.ackAiNotice);
    if (!ok) say(AI_NOTICE_DECLINED);
    return ok;
  };
  const runIds = async (ids: string[]): Promise<void> => {
    const p = pageRef.current!;
    const keys = p.requests.filter((r) => ids.includes(r.request_id)).flatMap((r) => r.blocks);
    const no = runBlocked(keys, p);
    if (no) return say(no, { bad: true });
    if (!(await noticed())) return;
    await write((q) => docApi.run(q.artifact_version_id, ids));
  };
  /** 就这一段记一条意见，接着让 AI 改（引用核对、依据变了这两处） */
  const askAiAbout = async (key: string, text: string): Promise<void> => {
    if (!(await noticed())) return;
    await write(async (p) => {
      const r = await docApi.addRequest(p.artifact_version_id, { blocks: [key], text });
      return docApi.run(p.artifact_version_id, [r.request_id]);
    });
  };
  const sending = useRef(false);
  const submit = async (words: string, by: string, ai: boolean, length: LengthTarget | null): Promise<boolean> => {
    const p = pageRef.current;
    // busy 要等重画才生效：回车连按两下、说明窗口开着时再按，会记成两条一样的意见、改两遍
    if (!p || !words || busy || sending.current) return false;
    sending.current = true;
    try {
      return await send(p, words, by, ai, length);
    } finally {
      sending.current = false;
    }
  };
  const send = async (p: NonNullable<typeof pageRef.current>, words: string, by: string, ai: boolean, length: LengthTarget | null): Promise<boolean> => {
    const no = ai ? runBlocked(chips, p) : null;
    if (no) return say(no, { bad: true }), false;
    if (ai && !(await noticed())) return false;
    setBusy("say");
    let rid = "";
    const ok = await write(async (q) => {
      rid = (await docApi.addRequest(q.artifact_version_id, { blocks: chips, text: words, ...(quote ? { quote } : {}), ...(by ? { raised_by: by } : {}) })).request_id;
      return null;
    });
    if (ok) {
      setQuote(null);
      if (ai) await write((q) => docApi.run(q.artifact_version_id, [rid], length));
      else pick(`r:${rid}`);
    }
    setBusy("");
    return ok;
  };
  const stop = async (): Promise<void> => {
    const p = pageRef.current;
    if (!p) return;
    try {
      stopped.current = (await docApi.stop(p.artifact_version_id)).stopped;
      say("已停止。已经改好的留着，没做的意见还在右侧。");
    } catch (e) {
      say(codeOf(e).message, { bad: true });
    }
    setTimeout(() => void step(), 400);
  };

  const keyOfCite = (i: CitationItem): string | null => blockOfCite(pageRef.current!.blocks, { raw: sources!.plain(i.raw), nth: Number(/#(\d+)$/.exec(i.key ?? "")?.[1] ?? 1) }, sources!.plain(i.claim ?? ""));
  const citesEl = sources?.cites && page && sources.id === page.artifact_version_id && (
    <CiteOverview
      citations={sources.cites}
      plain={sources.plain}
      busy={!!busy}
      {...(page.can_write ? { lookup: { matterId: page.matter_id, onDone: () => void api.artifactCitations(page.artifact_version_id).then((r) => setSources((s) => (s ? { ...s, cites: r.citations } : s))) } } : {})}
      goto={(i) => {
        const key = keyOfCite(i);
        if (key) goto(key, false, undefined, articleIn(sources.plain(i.raw)));
        else say("正文里没有找到这处引用，可能刚改掉了。");
      }}
      gotoRef={(r) => {
        const key = blockOfMark(pageRef.current!.blocks, r);
        if (key) goto(key, false, undefined, r.raw);
        else say("正文里没有找到这处条号，可能刚改掉了。");
      }}
      {...(page.can_write && page.editable
        ? {
            onFix: (i: CitationItem) => {
              const key = keyOfCite(i);
              if (!key) return say("正文里没有找到这处引用，可能刚改掉了。");
              const no = runBlocked([key], pageRef.current!);
              if (no) return say(no, { bad: true });
              setTab("todo");
              void askAiAbout(key, fixText(i, sources.plain));
            },
            onDecide: (i: CitationItem, d: "supported" | "unsupported" | null) =>
              void api
                .decideCitation(page.artifact_version_id, i.key!, d)
                .then((r) => setSources((s) => (s ? { ...s, cites: r.citations } : s)))
                .catch((e) => say(codeOf(e).message, { bad: true })),
          }
        : {})}
    />
  );

  const acts: SideActs = {
    resolve: (ids, action) => void resolve(ids, action),
    scope: (s) => {
      const was = handledTo();
      void write((p) => docApi.resolve(p.artifact_version_id, p.rev, { scope: s }, reopen.current)).then((ok) => ok && offerUndo(`已${s.action === "accept" ? "接受" : "拒绝"} ${(pageRef.current?.disposed ?? []).filter((d) => d.i > was).length} 处`, was, false));
    },
    reopen: (i) => void reopenItems([i]),
    discard: () => {
      // 没存上的字也不要了（V57 产品负责人评审：放弃以后那几个字还在，接着改就混进正文）
      dropUnsaved();
      void write((p) => docApi.discard(p.artifact_version_id)).then((ok) => {
        setEpoch((n) => n + 1);
        if (ok) say("已回到打开时的样子。");
      });
    },
    restore: (id, version) =>
      void (async () => {
        if (!(await settled())) return;
        try {
          jump((await docApi.restore(id)).artifact_version_id, `已恢复成第 ${version} 版的内容，存成了新的一版。中间的版本都还在。`);
        } catch (e) {
          say(codeOf(e).message, { bad: true });
        }
      })(),
    acceptEdited: (id, next) => {
      setEditing(null);
      const before = pendingList(pageRef.current!);
      const no = pageRef.current?.blocks.find((x) => x.changes.some((c) => c.id === id))?.no;
      const was = handledTo();
      void write((p) => docApi.resolve(p.artifact_version_id, p.rev, { decisions: [{ id, action: "accept", text: next }] }, reopen.current)).then((ok) => {
        if (!ok) return;
        offerUndo(`已按你改的接受${no ? `第 ${no} 段的修改` : "这处修改"}`, was, false);
        pick(nextAfter(before, `c:${id}`, pendingList(pageRef.current!)));
      });
    },
    askAi: (ids) => void runIds(ids),
    unqueue: (id) =>
      void write(async (p) => {
        if (!(await docApi.unqueue(p.artifact_version_id, id)).removed) say("这条已经开始改了，要停就点正文上方的“停止”。");
        return null;
      }),
    stale: (key, rewrite) => {
      const b = pageRef.current?.blocks.find((x) => x.key === key);
      if (!b?.stale) return;
      const { reasons, state } = b.stale;
      if (!rewrite) return void write((p) => docApi.staleAck(p.artifact_version_id, key, state));
      const no = runBlocked([key], pageRef.current!);
      if (no) return say(no, { bad: true });
      void askAiAbout(key, `这一段的依据变了，按新的改：${reasons.join("；")}`);
    },
    byMe: (r: DocRequest) => (r.blocks[0] ? goto(r.blocks[0], true) : say("这条意见没有指到哪一段，直接在正文里改就行。")),
    setRequest: (id, s) => {
      const before = items;
      void write((p) => docApi.setRequest(p.artifact_version_id, id, s)).then((ok) => ok && s !== "open" && selected === `r:${id}` && setSelected(nextAfter(before, `r:${id}`, pendingList(pageRef.current!))));
    },
    adopt: (id, yes) => void write((p) => docApi.adopt(p.artifact_version_id, [id], yes)),
    suggestion: (id, use) => void write((p) => (use ? docApi.useSuggestion(p.artifact_version_id, id) : docApi.declineSuggestion(p.artifact_version_id, id))),
    goto,
    select: pick,
    openVersion: (id) => {
      moved.delete(id);
      void leaveTo(`/doc/${id}`);
    },
    compare: (from, to) => void openCompare(from, to),
    issues: () => page && void leaveTo(`/matter/${page.matter_id}/issues`),
  };
  // 卡片只在自己的内容变了才重画：动作用不变的外壳
  const actsRef = useRef(acts);
  actsRef.current = acts;
  const stableActs = useMemo(() => Object.fromEntries(Object.keys(actsRef.current).map((k) => [k, (...a: unknown[]) => (actsRef.current as unknown as Record<string, (...x: unknown[]) => unknown>)[k]!(...a)])) as unknown as SideActs, []);
  const openCompare = async (from: string, to: string): Promise<void> => {
    await flush();
    setCompare({ from, to });
  };

  // ── 页头上的动作 ──
  const leaveTo = async (path: string): Promise<void> => {
    const r = await commit();
    if (r) nav(path);
  };
  /** 先存成一版再做；新版本替换当前地址。 */
  const settled = async (): Promise<string | null> => {
    const r = await commit();
    if (!r) return null;
    if (r.saved) replaceHash(`/doc/${r.id}`);
    return r.id;
  };
  const save = async (): Promise<void> => {
    setBusy("save");
    const r = await commit();
    setBusy("");
    if (!r) return;
    if (!r.saved) return say("没有新的改动，不用再存一版。");
    carry = `已保存为第 ${(pageRef.current?.versions.length ?? 0) + 1} 版${r.learned.length > 0 ? `。记下了你的写法：${r.learned.slice(0, 2).join("；")}` : ""}${r.paused?.length ? `。这条写法停了：${r.paused[0]}` : ""}`;
    offer = r.asks?.[0] ?? null;
    replaceHash(`/doc/${r.id}`);
  };
  const file = async (kind: "download" | "office" | "pdf"): Promise<void> => {
    if (busy || !page) return;
    setBusy(kind);
    try {
      const id = await settled();
      if (!id) return;
      const ok = kind === "download" ? await api.downloadArtifact(id, page.filename) : kind === "pdf" ? !!(await api.exportArtifactPdf(id, page.filename)) : (await api.openArtifactInOffice(id, page.filename)).saved;
      if (!ok) return;
      void api.deliver({ artifact_version_id: id, action: "download" }).catch(() => {});
      carry = null;
      say(kind === "pdf" ? "已保存内部稿的 PDF，每页标着内部稿，没处理的修改按修订显示。" : "已保存内部稿，里面带着没处理的修改和批注。在 Word 里改完，把文件拖回这一页。");
    } catch (e) {
      say(codeOf(e).message, { bad: true });
    } finally {
      setBusy("");
    }
  };
  const importFile = async (f: MaterialFile | undefined): Promise<void> => {
    if (!f || busy) return;
    setImportErr(null);
    setBusy("import");
    try {
      await flush();
      const v = await wordImport.open(pageRef.current!.artifact_version_id, f);
      if (v.artifact_version_id !== pageRef.current!.artifact_version_id) moved.set(pageRef.current!.artifact_version_id, v.artifact_version_id);
      stageImportView(v);
      setCompare(null);
      setNote(null);
      nav(`/doc/${v.artifact_version_id}?import=${v.import_id}`);
    } catch (e) {
      const c = codeOf(e);
      const other = ((e as KernelError).detail as { artifact_version_id?: string } | undefined)?.artifact_version_id;
      setImportErr(/读不开/.test(c.message) ? { text: "这个文件打不开（可能有密码或已损坏）。" } : { text: c.message, ...(c.reason === "other_artifact" && other ? { other } : {}) });
    } finally {
      setBusy("");
    }
  };
  const pickImport = (): void => {
    const pickFiles = window.zrKernel?.pickFiles;
    if (pickFiles) void pickFiles({ extensions: ["docx"], multiple: false }).then((fs) => importFile(fs?.[0])).catch((e) => setImportErr({ text: codeOf(e).message }));
    else fileRef.current?.click();
  };
  const mergeNow = async (): Promise<void> => {
    setBusy("merge");
    const r = await commit();
    setBusy("");
    if (r) (pageRef.current = null), replaceHash(`/doc/${r.id}?merge=1`);
  };
  const jump = (id: string, words: string): void => {
    carry = words;
    moved.delete(id);
    setImporting(null);
    replaceHash(`/doc/${id}`);
  };
  const sayQuote = (): void => {
    const s = window.getSelection();
    if (!s || s.isCollapsed || !page || !bodyRef.current?.contains(s.anchorNode)) return;
    const r = s.getRangeAt(0);
    const keys = [...bodyRef.current.querySelectorAll<HTMLElement>(".doc-b[data-key]")].filter((x) => r.intersectsNode(x.querySelector(".doc-t")!)).map((x) => x.dataset.key!);
    if (keys.length === 0) return;
    setChips(keys);
    const t = s.toString().trim();
    setQuote(keys.length === 1 && t.length > 1 ? t.slice(0, 300) : null);
  };

  if (!page)
    return (
      <main className="main">
        <div className="main-narrow">
          {err ? (
            <>
              <LoadError page what="这份稿子" message={err} onRetry={() => setNonce((n) => n + 1)} to={{ label: "看全部成果", href: "#/deliverables" }} />
              {kept.length > 0 && (
                <label className="field doc-kept">
                  <span>你刚写的 {kept.length} 段没有存上，可以从这里复制</span>
                  <textarea readOnly rows={6} value={kept.join("\n")} onFocus={(e) => e.target.select()} />
                </label>
              )}
            </>
          ) : (
            <WaitBlock title="正在打开稿子…" />
          )}
        </div>
      </main>
    );

  const title = page.filename.replace(/\.docx$/i, "");
  // 图例只列稿子里真有的几种，没有修改就不放
  const origins = new Set([...page.blocks, ...page.outside].flatMap((b) => b.changes.map((c) => c.origin)));
  const signedNow = ["approved", "issued"].includes(page.status);
  const state = [`第 ${page.version} 版`, lengthText(page.length, { short: true, since: page.length_since ?? null }), page.status === "approved" ? "已签发" : page.status === "issued" ? "已发出" : page.status === "pending_review" ? "等签发" : "草稿", !page.can_write ? null : saving === "wait" || saving === "saving" ? "保存中" : saving === "bad" ? "还没存上" : page.dirty ? "已保存，还没成为新版本" : "已保存", syncText({ team: page.team, held: page.held, blocked: !!relay?.blocked, pending: relay?.pending_upload ?? 0, at: relay?.push_last_ok_at ?? null })].filter(Boolean).join(" · ");
  const newest = page.versions.find((v) => v.artifact_version_id === page.latest_artifact_version_id);
  const old = !page.editable && newest && newest.artifact_version_id !== page.artifact_version_id;
  const nameOf = (u: string): string => (u === page.me ? "我" : (page.names[u] ?? "同事"));
  const exportItems: MenuItem[] = [
    { label: "下载内部稿（Word）", hint: "带修改和批注", onSelect: () => void file("download") },
    { label: "用 Word 打开内部稿", hint: "存到你选的位置再打开", onSelect: () => void file("office") },
    { label: "下载内部稿（PDF）", hint: "修改痕迹照样看得见", onSelect: () => void file("pdf") },
    { label: "存进知识库…", hint: "删改后留着以后用", onSelect: () => saveToKb({ source: { artifact_version_id: page.artifact_version_id } }) },
    ...(page.can_write ? [{ label: "导出对外版", hint: "清洁稿或对外修订稿", onSelect: () => void settled().then((id) => id && nav(`/export/${id}`)) }] : []),
  ];
  const compareItems: MenuItem[] = [...page.versions].reverse().filter((v) => v.artifact_version_id !== page.artifact_version_id).map((v) => ({ label: `和第 ${v.version} 版比`, hint: `${versionWho(v, page.names, page.me)} · ${ago(v.at)}${v.unadopted ? " · 未采用" : ""}`, onSelect: () => void openCompare(v.version < page.version ? v.artifact_version_id : page.artifact_version_id, v.version < page.version ? page.artifact_version_id : v.artifact_version_id) }));

  const notes: { key: string; tone: "" | "warn"; text: ReactNode; acts?: ReactNode }[] = [];
  const link = (label: string, run: () => void): ReactNode => (
    <button key={label} type="button" className="btn-link" disabled={!!busy} onClick={run}>
      {label}
    </button>
  );
  const answer = (how: "always" | "matter" | "no"): void => {
    if (!ask) return;
    const id = ask.item_id;
    setAsk(null);
    void (how === "no" ? learnedApi.setStatus(id, "retired") : learnedApi.keepStyle(id, how === "matter"))
      .then((r) => say(how === "always" ? `记下了，用于：${("item" in r && r.item && scopeText(r.item.scope)) || "所有文书"}。范围可以在“知识库 → 我的写法与要点”里改。` : how === "matter" ? "记为这个案子的指示，别的案子不受影响。" : "好，不记。"))
      .catch((e) => say(codeOf(e).message, { bad: true }));
  };
  if (ask) notes.push({ key: "learn", tone: "", text: `这次改的措辞以后都这样吗：${ask.text}`, acts: [link("以后都这样", () => answer("always")), link("只这个案子", () => answer("matter")), link("不用记", () => answer("no"))] });
  if (away) notes.push({ key: "away", tone: "warn", text: "后台服务没有回应。打的字先留在这里，恢复后会接着存。" });
  if (importErr) notes.push({ key: "import", tone: "warn", text: importErr.text, acts: [importErr.other ? link("打开那份稿子", () => void leaveTo(`/doc/${importErr.other}`)) : link("换一个文件", pickImport), link("关闭", () => setImportErr(null))] });
  if (renumbered?.id === page.artifact_version_id && renumbered.was !== page.version) notes.push({ key: "renum", tone: "warn", text: `这一版原来叫第 ${renumbered.was} 版，现在是第 ${page.version} 版：同事几乎同时也存了一版，按时间排在前面。`, acts: link("知道了", () => setRenumbered(null)) });
  if (kept.length > 0) notes.push({ key: "kept", tone: "warn", text: `你刚写的 ${kept.length} 段没有存上，先留在这里：${kept.map((t) => `“${[...t].slice(0, 40).join("")}${[...t].length > 40 ? "…" : ""}”`).join("、")}`, acts: [link("复制全文", () => void navigator.clipboard.writeText(kept.join("\n")).then(() => say("已复制"))), link("不要了", () => setKept([]))] });
  if (came && came.id === page.artifact_version_id) notes.push({ key: "came", tone: "", text: came.text, acts: link("知道了", () => setCame(null)) });
  if (page.writing) {
    const run = page.writing;
    const desk = page.kind === "revision_draft" ? page.source_document_version_id : null;
    notes.push({ key: "writing", tone: "", text: `助手还没做完这件事，这一稿可能还要再改一版，先只能看。${desk ? "想先定几处，可以在审查工作台定，做完后会照进来。" : ""}`, acts: [...(desk ? [link("去审查工作台", () => void leaveTo(reviewPath(page.matter_id, desk)))] : []), link("看进度", () => void leaveTo(`/run/${run}/${page.matter_id}`))] });
  }
  if (page.read_only) notes.push({ key: "ro", tone: "", text: page.closed ? `${page.read_only}${/[。！？]$/.test(page.read_only) ? "" : "。"}稿子可以看、可以下载。` : page.read_only });
  if (old && newest.by !== page.me) {
    notes.push({ key: "new", tone: "warn", text: `${nameOf(newest.by)}${whenOf(newest.at)}保存了新版本${news ? `（${diffSummary(news.changes)}）` : ""}。${page.dirty || pending.current.size > 0 ? "你在这一版上的修改还没合进去。" : ""}`, acts: [link(`看${nameOf(newest.by)}改了什么`, () => void openCompare(news?.from?.artifact_version_id ?? newest.baseline_id ?? page.artifact_version_id, newest.artifact_version_id)), page.dirty ? link("保存我的修改并合并", () => void mergeNow()) : link("打开新版本", () => nav(`/doc/${newest.artifact_version_id}`))] });
  } else if (old) notes.push({ key: "old", tone: "", text: `这是第 ${page.version} 版，最新是第 ${newest.version} 版。旧版本只能看和复制。`, acts: link("打开最新版", () => nav(`/doc/${newest.artifact_version_id}`)) });
  else if (colleague && news && page.editable && !(room && edOwn.current.has(page.artifact_version_id)) && page.concurrent.length === 0 && !page.imported && !later.includes(page.artifact_version_id)) notes.push({ key: "seen", tone: "", text: `${nameOf(page.created_by)}${whenOf(page.versions.find((v) => v.artifact_version_id === page.artifact_version_id)?.at)}保存了新版本（${news.from && news.from.artifact_version_id !== page.previous_artifact_version_id ? `和你上次看的第 ${news.from.version} 版比：` : ""}${diffSummary(news.changes)}）。`, acts: [link(`看${nameOf(page.created_by)}改了什么`, () => void openCompare(news.from?.artifact_version_id ?? page.previous_artifact_version_id!, page.artifact_version_id)), link("稍后", () => setLater((l) => [...l, page.artifact_version_id]))] });
  if (page.concurrent.length > 0 && page.editable) {
    const who = [...new Set(page.concurrent.map((c) => c.by))].filter((u) => u !== page.me).map(nameOf).join("、");
    notes.push({ key: "two", tone: "warn", text: page.concurrent.some((c) => c.by === page.me) || page.created_by === page.me ? (who ? `你和${who}各改出了一个版本。` : "同一版上改出了两个版本。") : `${nameOf(page.created_by)}和${who || "你"}各改出了一个版本。`, acts: page.can_write ? link("比较并合并", () => void commit().then((r) => r && replaceHash(`/doc/${r.id}?merge=1`))) : undefined });
  }
  if (page.lost && !old) {
    const { version, artifact_version_id: from, more = 0 } = page.lost;
    const list = (xs: readonly { text: string }[]): string => `${xs.slice(0, 3).map((x) => `“${[...x.text].slice(0, 40).join("")}${[...x.text].length > 40 ? "…" : ""}”`).join("、")}${xs.length > 3 ? "等" : ""}`;
    const [wrote, back] = [page.lost.items.filter((x) => !x.back), page.lost.items.filter((x) => x.back)];
    notes.push({ key: "lost", tone: "warn", text: `${wrote.length > 0 ? `你在第 ${version} 版写过的 ${wrote.length} 处，这一版里没有：${list(wrote)}。要保留的请补回来。` : ""}${back.length > 0 ? `你在第 ${version} 版删掉的 ${back.length} 处，这一版又写上了：${list(back)}。不要的请再删掉。` : ""}${more > 0 ? `另有 ${more} 处没有列出来，请对着第 ${version} 版看。` : ""}`, acts: link(`看第 ${version} 版`, () => void leaveTo(`/doc/${from}`)) });
  }
  if (overText(page.length)) notes.push({ key: "length", tone: "warn", text: `这一稿${overText(page.length)}。` });
  if (page.returned) notes.push({ key: "back", tone: "warn", text: `${page.returned.name}退回：${page.returned.note || "没有写理由"}${/[。！？]$/.test(page.returned.note ?? "") ? "" : "。"}` });
  if (signedNow) notes.push({ key: "signed", tone: "", text: `这一版已${page.signed ? `由${page.signed.name}` : ""}签发。继续修改会产生新版本，需要重新签发。` });
  if (page.held) notes.push({ key: "held", tone: "", text: "这是外部回稿，只在你这台电脑上，同事还看不到。", acts: page.can_write && page.team ? link("给同事看", () => void act(async (p) => (await wordImport.share(p.artifact_version_id), null)).then((ok) => ok && say("已经给同事看了，随事项同步。"))) : undefined });
  if (room && (room.state === "local" || room.state === "offline")) notes.push({ key: "cut", tone: "warn", text: room.state === "local" ? "连不上同事那边了。你接着写，先存在这台电脑上，连上后自动并回去。" : "和同事那边断开了，正在重连。" });
  if (peers.length > 0 && engine && !sheeting && !running && page.can_write) notes.push({ key: "peer", tone: "", text: `${peers.map((e) => e.name).join("、")}正在改这份稿子。换到“版面”可以和他一起改，在这里改的会另成一版。`, acts: link("换到版面", () => void switchView("layout")) });
  else if (peers.length > 0 && !room) notes.push({ key: "peer", tone: "", text: `${peers.map((e) => `${e.name}正在改（${ago(e.at) === "刚刚" ? "" : "约 "}${ago(e.at)}）`).join("，")}。可能有延迟，等他保存后再改，可以少一次合并。` });
  if (holes.open > 0 && !old && page.can_write && !signedNow) notes.push({ key: "open", tone: "warn", text: `还有 ${holes.open} 处没定怎么回应，定完才能签发。`, acts: [link("看第一处", () => goto(holes.firstOpen, false)), link("去定", () => void leaveTo(`/matter/${page.matter_id}/issues`))] });
  if (holes.decided > 0 && canEdit && !running) notes.push({ key: "write", tone: "", text: `有 ${holes.decided} 处已经定了，还没写进稿子。`, acts: aiStopped(page.ai_block) ? undefined : link("按已定的写出来", () => void write((p) => docApi.writeDecided(p.artifact_version_id))) });

  const others = (room?.people ?? []).filter((x) => !x.me);
  const sub = target.merge ? "merge" : importing ? "import" : compare ? "compare" : "";
  const blocked = chips.length > 0 ? runBlocked(chips, page) : null;
  const toast = note && (
    <div className={`doc-toast${note.bad ? " bad" : ""}`} role={note.bad ? "alert" : "status"}>
      <span>{note.text}</span>
      {note.act && (
        <button
          type="button"
          className="btn-link"
          onClick={() => {
            note.act!.run();
            setNote(null);
          }}
        >
          {note.act.label}
        </button>
      )}
      <button type="button" className="doc-toast-x" aria-label="关闭" onClick={() => setNote(null)}>
        ×
      </button>
    </div>
  );
  return (
    <main
      className={`main doc-main${drag ? " dropping" : ""}`}
      onDragOver={(e) => {
        if (!canEdit || !e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        setDrag(true);
      }}
      onDragLeave={(e) => e.currentTarget === e.target && setDrag(false)}
      onDrop={(e) => {
        if (!e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        setDrag(false);
        if (canEdit) void importFile(e.dataTransfer.files[0]);
      }}
    >
      <header className="doc-top">
        <Breadcrumb items={[{ label: page.matter_title || "事项", href: `/matter/${page.matter_id}` }, { label: title }]} />
        <div className="doc-top-row">
          <div className="doc-top-name">
            <h1 className="page-title" title={page.filename}>
              {title}
            </h1>
            <span className={`doc-state${saving === "bad" ? " bad" : ""}`} role="status" title={typeof state === "string" ? state : undefined}>
              {state}
            </span>
          </div>
          {!sub && (
            <div className="doc-top-acts">
              {compareItems.length > 0 && (
                <MenuButton label="比较版本" items={compareItems} className="btn-ghost">
                  比较版本 <Icon.down />
                </MenuButton>
              )}
              <MenuButton label="导出" items={exportItems} className="btn-ghost">
                导出 <Icon.down />
              </MenuButton>
              {page.can_write && page.editable && (
                <>
                  <button type="button" className="btn-ghost" disabled={!!busy || !!running} title={running ? "AI 正在改，等它改完或先停止" : "也可以把 Word 文件拖到这一页"} onClick={pickImport}>
                    {busy === "import" ? "正在比对…" : "从 Word 导回"}
                  </button>
                  <button type="button" className="btn-ghost" disabled={!!busy || !!running || (!page.dirty && saving === "")} title={page.dirty ? "不点也会在离开这一页时存成一版" : "没有新的改动"} onClick={() => void save()}>
                    保存为新版本
                  </button>
                  {!signedNow && page.awaiting && !page.dirty && saving === "" ? (
                    <button type="button" className="btn-primary" onClick={() => nav(`/signoff/${page.artifact_version_id}`)}>
                      {page.awaiting.me ? "去签发" : "看签发进度"}
                    </button>
                  ) : !signedNow && (
                    <button type="button" className="btn-primary" disabled={!!busy || !!running || page.concurrent.length > 0} title={running ? "AI 正在改，等它改完或先停止" : page.concurrent.length > 0 ? "先合并两个版本" : undefined} onClick={() => void commit().then((r) => r && nav(`/signoff/${r.id}`))}>
                      送签发
                    </button>
                  )}
                </>
              )}
              {signedNow && (
                <button type="button" className={page.status === "approved" ? "btn-primary" : "btn-ghost"} onClick={() => nav(`/signoff/${page.artifact_version_id}`)}>
                  看签发记录
                </button>
              )}
            </div>
          )}
        </div>
        {notes.length > 0 && !sub && (
          <ul className="doc-notes">
            {notes.map((n) => (
              <li key={n.key} className={n.tone} role={n.tone ? "alert" : undefined}>
                <span>{n.text}</span>
                {n.acts && <span className="doc-notes-acts">{n.acts}</span>}
              </li>
            ))}
          </ul>
        )}
      </header>
      {sub === "merge" && <DocMerge page={page} onClose={() => replaceHash(`/doc/${page.artifact_version_id}`)} onDone={jump} />}
      {sub === "import" && <DocImport key={importing!.import_id} view={importing!} page={page} onView={setImporting} onClose={() => replaceHash(`/doc/${page.artifact_version_id}`)} onDone={jump} />}
      {sub === "compare" && <DocCompare page={page} from={compare!.from} to={compare!.to} onClose={() => setCompare(null)} onOpen={(id) => acts.openVersion(id)} onGo={(id, key) => (id === page.artifact_version_id ? (setCompare(null), setTimeout(() => goto(key, false), 30)) : nav(`/doc/${id}?block=${encodeURIComponent(key)}`))} />}
      <div className={`doc-grid${slim ? " slim" : ""}${drawer ? " side-out" : ""}`} hidden={sub !== ""}>
        <div className="doc-left">
          <div className="doc-bar">
            {engine && (
              <span className="seg doc-view" role="radiogroup" aria-label="怎么看这份稿子">
                {([["layout", "版面"], ["blocks", "逐段"]] as const).map(([v, l]) => (
                  <button key={v} type="button" role="radio" aria-checked={view === v} className={`seg-btn${view === v ? " on" : ""}`} title={v === "layout" ? "按纸面样子看，直接编辑" : "一段一段看，对着依据核"} onClick={() => void switchView(v)}>
                    {l}
                  </button>
                ))}
              </span>
            )}
            <span className="doc-legend" aria-label="图例">
              {([["ai", "AI"], ["member", "同事"], ["external", "外部"], ["self", "我"]] as const).filter(([o]) => origins.has(o)).map(([o, l]) => (
                <span key={o}>
                  <i className={`doc-dot o-${o}`} />
                  {l}
                </span>
              ))}
            </span>
            {!sheeting && (
            <>
            <label>
              <input type="checkbox" checked={marks} onChange={(e) => setMarks(e.target.checked)} /> 显示修改
            </label>
            <label>
              <input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} /> 我改的
            </label>
            <label>
              <input
                type="checkbox"
                checked={second}
                onChange={(e) => {
                  setSecond(e.target.checked);
                  if (e.target.checked) setTab("basis");
                }}
              />{" "}
              有依据的段
            </label>
            </>
            )}
            {sheeting && signedNow && canEdit && !reopen.current && (
              <button type="button" className="btn-link" onClick={() => void mayWrite().then((ok) => ok && setSheet((x) => x && { ...x, n: x.n + 1 }))}>
                继续修改
              </button>
            )}
            {sheeting && others.length > 0 && (
              <span className="doc-people" role="group" aria-label={`一起编辑：${others.map((x) => x.name).join("、")}`}>
                {others.slice(0, 4).map((x) => (
                  <span key={x.user_id} className={x.view ? "doc-person look" : "doc-person"} title={x.view ? `${x.name}在看` : `${x.name}也在改`}>
                    {[...x.name][0]}
                  </span>
                ))}
                <span>{others.length === 1 ? `${others[0]!.name}${others[0]!.view ? "在看" : "也在改"}` : `${others.length} 位同事也在`}</span>
              </span>
            )}
            {slim && (
              <button type="button" className="btn-ghost btn-sm doc-side-open" aria-expanded={drawer} aria-controls="doc-side" onClick={() => setDrawer(!drawer)}>
                {drawer ? "收起右栏" : `修改与意见${items.length > 0 ? ` ${items.length}` : ""}`}
              </button>
            )}
            {changeItems.length > 0 && (
              <span className="doc-walk">
                {slim && !drawer && selected?.startsWith("c:") && canEdit && !running && (
                  <>
                    <button type="button" className="btn-ghost btn-sm" onClick={() => void resolve([selected.slice(2)], "accept")}>
                      接受
                    </button>
                    <button type="button" className="btn-ghost btn-sm" onClick={() => void resolve([selected.slice(2)], "reject")}>
                      拒绝
                    </button>
                  </>
                )}
                {changeItems.length} 处没处理
                <button type="button" className="btn-ghost btn-sm" onClick={() => walk(-1)}>
                  上一处
                </button>
                <button type="button" className="btn-ghost btn-sm" onClick={() => walk(1)}>
                  下一处
                </button>
              </span>
            )}
          </div>
          {sheeting && sheet ? (
            <OfficeEditor
              key={`${sheet.id}:${sheet.n}`}
              ref={edRef}
              source={{ artifact_version_id: sheet.id }}
              title={title}
              view={!page.editable || (signedNow && !reopen.current)}
              reopen={reopen.current}
              onReady={(o) => {
                if (o.artifact_version_id && o.artifact_version_id !== pageRef.current?.artifact_version_id) onSaved({ artifact_version_id: o.artifact_version_id, rev: o.rev });
                else edRev.current = o.rev;
                // 重开过的：回到手头这一条，不让版面跳回第 1 页
                if (sheet.n > 0) (selected ? pick(selected) : goto(currentRef.current, false));
                if (o.kept?.length) say("你单独写的另存成了一版，可以和同事的比较并合并。");
              }}
              onRoom={setRoom}
              onDirty={(d) => d && setSaving("wait")}
              onSaved={onSaved}
              onSaveFailed={() => setSaving("bad")}
              onSelection={onSelection}
              onVisible={onVisible}
              onNotice={say}
            />
          ) : (
          <div className="doc-scroll" ref={bodyRef} onMouseUp={sayQuote}>
            <article className="doc-paper" aria-label={title}>
              <DocBody epoch={epoch} blocks={page.blocks} names={page.names} current={current} target={chips} selected={selected?.startsWith("c:") ? selected.slice(2) : null} busy={running ? { blocks: running.blocks, since: running.started_at } : null} failures={failures} hint={hint} basis={basisKeys} asked={asked} advice={advice} canWrite={canEdit} mode={{ canEdit, marks, mine, caret }} api={bodyApiRef} fresh={fresh} onFresh={onFresh} onFreshDrop={(k, f) => {
                  setFresh(null);
                  if (f) {
                    caret.current = { key: k, at: "end" };
                    setCurrent(k);
                  }
                }} />
              {page.format_changes > 0 && <p className="doc-end">另有 {page.format_changes} 处格式调整，在 Word 里看。</p>}
            </article>
          </div>
          )}
          {running && <RunLine running={running} onStop={() => void stop()} />}
          <div className="doc-below">
          {!sub && toast}
          {canEdit ? (
            <Say key={page.versions[0]?.artifact_version_id}
              held={said}
              line={page.versions[0]?.artifact_version_id ?? page.artifact_version_id}
              artifactId={page.artifact_version_id}
              label={chips.length > 0 ? blocksLabel(chips, page.blocks) || "这一段" : null}
              quote={quote}
              blocked={blocked}
              aiBlock={page.ai_block}
              offCloud={page.off_cloud}
              matterId={page.matter_id}
              people={people}
              busy={!!busy}
              queueing={!!running}
              onClear={() => {
                setChips([]);
                setQuote(null);
              }}
              onSend={submit}
              onKeep={() => saveToKb({ source: { artifact_version_id: page.artifact_version_id }, body: quote ?? page.blocks.filter((b) => chips.includes(b.key)).map((b) => `${b.label ?? ""}${b.text}`).join("\n\n") })}
            />
          ) : null}
          </div>
        </div>
        <DocSide page={page} items={items} selected={selected} editing={editing} setEditing={setEditing} tab={tab} setTab={setTab} {...(slim ? { onHide: () => setDrawer(false) } : {})} sources={sourceMap} sourcesError={sourcesErr} cites={citesEl} current={current} running={running} acts={stableActs} listRef={listRef} />
      </div>
      <input ref={fileRef} type="file" accept=".docx" hidden aria-hidden="true" onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          void importFile(f);
        }} />
      {drag && <div className="doc-drop">松开，作为修改稿导回</div>}
      {sub && toast}
      {reopenAsk && (
        <Modal title="这一版已经签发" onClose={() => reopenAsk(false)}>
          <p>这一版已{page.signed ? `由${page.signed.name}` : ""}签发。继续修改会产生新版本，需要重新签发。</p>
          <div className="modal-actions">
            <button type="button" className="btn-ghost" onClick={() => reopenAsk(false)}>
              取消
            </button>
            <button type="button" className="btn-primary" onClick={() => reopenAsk(true)}>
              继续修改
            </button>
          </div>
        </Modal>
      )}
    </main>
  );
}

/** 底部唯一的输入框：对着选中的段（或整份稿子）说意见。 */
interface Said { line: string; text: string; by: string; length: LengthTarget | null }
function Say(p: { held: { current: Said | null }; line: string; artifactId: string; label: string | null; quote: string | null; blocked: string | null; onKeep: () => void; aiBlock: AiBlock | null; offCloud: boolean; matterId: string; people: { value: string; label: string }[]; busy: boolean; queueing: boolean; onClear: () => void; onSend: (words: string, by: string, ai: boolean, length: LengthTarget | null) => Promise<boolean> }): ReactNode {
  // 事项页里写好、接不上才转过来的那句话（V56 T6）；取过就清掉
  // 导入对照、送签发这些时候输入框会收起来再出现：同一份稿子写了一半的话还在
  const was = p.held.current?.line === p.line ? p.held.current : null;
  const [text, setText] = useState(() => peek<string>(docWords(p.artifactId)) ?? was?.text ?? "");
  useEffect(() => keep(docWords(p.artifactId), null), [p.artifactId]);
  const [by, setBy] = useState(was?.by ?? "");
  const [length, setLength] = useState<LengthTarget | null>(was?.length ?? null);
  p.held.current = { line: p.line, text, by, length };
  const ref = useRef<HTMLTextAreaElement>(null);
  const canAi = !aiStopped(p.aiBlock) && !by;
  const words = text.trim();
  const send = async (ai: boolean): Promise<void> => {
    if (!words || p.busy) return;
    if (!(await p.onSend(words, by, ai, length))) return;
    setText("");
    setBy("");
  };
  return (
    <div className={`doc-say${words || p.label || p.aiBlock ? "" : " is-bare"}`}>
      {p.label && (
        <div className="doc-chips">
          <span className="doc-chip">
            {p.label}
            <button
              type="button"
              aria-label="不针对这几段，对整份稿子说"
              onClick={() => {
                p.onClear();
                ref.current?.focus();
              }}
            >
              ×
            </button>
          </span>
          {p.quote && <span className="doc-chip-quote">“{p.quote}”</span>}
          {/* 攒的是条款，不是整份合同：选中几段或几个字就能存（V57 产品负责人评审） */}
          <button type="button" className="btn-link doc-chip-keep" title={p.quote ? "把选中的字存进知识库，存之前可以删改" : `把${p.label}存进知识库，存之前可以删改`} onMouseDown={(e) => e.preventDefault()} onClick={p.onKeep}>存进知识库</button>
          {p.blocked && canAi && <span className="doc-warn">{p.blocked}</span>}
        </div>
      )}
      <textarea
        ref={ref}
        value={text}
        rows={Math.min(5, Math.max(1, text.split("\n").length))}
        aria-label={p.label ? `对${p.label}说意见` : "对整份稿子说意见"}
        placeholder={p.label ? "对这一段说意见…" : "对整份稿子说意见…"}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (!isSendEnter(e)) return;
          e.preventDefault();
          void send(canAi && !p.blocked);
        }}
      />
      <div className="doc-say-acts">
        {p.aiBlock && <span className="doc-sub"><AiBlockLine block={p.aiBlock} matterId={p.matterId} /></span>}
        <DictateButton target={ref} offCloud={p.offCloud} />
        {canAi && <LengthPick compact keep value={length} onChange={setLength} />}
        {p.people.length > 0 && <Select value={by} options={[{ value: "", label: "我提的" }, ...p.people]} aria-label="提出人" className="doc-say-who" onChange={setBy} />}
        {canAi && (
          <button type="button" className="btn-ghost btn-sm" disabled={!words || p.busy} onClick={() => void send(false)}>
            只记下意见
          </button>
        )}
        <button type="button" className="btn-primary btn-sm" disabled={!words || p.busy || (canAi && !!p.blocked)} onClick={() => void send(canAi)}>
          {!canAi ? "记下意见" : p.queueing ? "排队让 AI 改" : "让 AI 改"}
        </button>
      </div>
    </div>
  );
}

function RunLine({ running, onStop }: { running: NonNullable<Page["running"]>; onStop: () => void }): ReactNode {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);
  return (
    <div className="doc-run" role="status">
      <span>{runningText(running)}。其他段照常可以改，也可以接着说意见。</span>
      <button type="button" className="btn-ghost btn-sm" onClick={onStop}>
        停
      </button>
    </div>
  );
}
