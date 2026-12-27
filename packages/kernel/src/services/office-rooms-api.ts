/**
 * 一起编辑时，成果页上那些会写工作副本的动作（助手改稿、合并、写回 Word、准备签发……）怎么和房间配合：
 * 先请大家停一下、拿到此刻的内容，照原来的做，做完拿结果当新底稿重开一轮。没有人在一起编辑时原样放行。
 */
import type { Identity } from "../identity.ts";
import { type ArtRow, artOf, type PageDeps } from "./doc-page.ts";
import { editRunEnded } from "./edit-run.ts";
import type { OfficeRooms } from "./office-rooms.ts";

type Handler = (p: any, id: Identity) => unknown;

/** why：给在场的人看的原因；remote：本机没开着编辑器时，也要看看同事是不是开着。 */
const PAUSED: Readonly<Record<string, { why: string; remote: boolean }>> = {
  "requests.run": { why: "ai", remote: true },
  "drafts.write_decided": { why: "ai", remote: true },
  "drafts.choose": { why: "merge", remote: true },
  "versions.merge": { why: "merge", remote: true },
  "imports.apply": { why: "import", remote: true },
  "signoff.prepare": { why: "signoff", remote: true },
  "drafts.edit": { why: "edit", remote: false },
  "drafts.resolve": { why: "edit", remote: false },
  "drafts.discard": { why: "edit", remote: false },
  "drafts.reopen": { why: "edit", remote: false },
  "drafts.restore": { why: "merge", remote: true },
  "drafts.parts_save": { why: "edit", remote: false },
  "suggestions.use": { why: "edit", remote: false },
};

export interface RoomGuardDeps {
  rooms: OfficeRooms;
  depsOf: (id: Identity) => PageDeps;
  requireArtifact: (id: string, who: Identity) => ArtRow;
  requireMatterWriter: (matterId: string, who: Identity) => void;
  importArtifact: (importId: string, who: Identity) => ArtRow | null;
  onError: (e: unknown) => void;
}

export function guardRooms(api: Record<string, Handler>, d: RoomGuardDeps): void {
  const nameOf = (id: Identity): string => (d.depsOf(id).memberName(id.userId) ?? `同事（${id.userId.slice(-4)}）`).slice(0, 40);
  const subject = (p: any, id: Identity): ArtRow | null => (p?.artifact_version_id ? d.requireArtifact(String(p.artifact_version_id), id) : p?.import_id ? d.importArtifact(String(p.import_id), id) : null);
  /** to 是不是 from 往后改出来的 */
  const later = (deps: PageDeps, from: string, to: string): boolean => {
    for (let a = artOf(deps, to); a; a = a.baseline_id ? artOf(deps, a.baseline_id) : null) if (a.artifact_version_id === from) return true;
    return false;
  };

  for (const [method, { why, remote }] of Object.entries(PAUSED)) {
    const run = api[method];
    if (!run) throw new Error(`没有这个接口：${method}`);
    api[method] = (p, id) => {
      const a = subject(p, id);
      if (!a || (!remote && !d.rooms.at(a)) || !d.rooms.possible(a)) return run(p, id);
      d.requireMatterWriter(a.matter_id, id);
      return (async () => {
        const s = await d.rooms.pause(a, id, nameOf(id), why);
        if (!s) return run(p, id);
        const deps = d.depsOf(id);
        const at = p?.artifact_version_id && a.artifact_version_id !== s.target && later(deps, a.artifact_version_id, s.target) ? { ...p, artifact_version_id: s.target } : p;
        let done: any;
        try {
          done = await run(at, id);
        } catch (e) {
          await d.rooms.release(s);
          throw e;
        }
        const made = typeof done?.artifact_version_id === "string" ? done.artifact_version_id : undefined;
        // 修改任务在后台跑：跑完再放开；其余的马上接上
        void editRunEnded(s.target, id.userId)
          .then(() => d.rooms.resume(s, made))
          .catch(d.onError);
        return done;
      })();
    };
  }

  const commit = api["drafts.commit"]!;
  api["drafts.commit"] = (p, id) => {
    const a = subject(p, id);
    const s = a && d.rooms.at(a);
    if (!s || s.freezeId || !later(d.depsOf(id), a.artifact_version_id, s.target)) return commit(p, id);
    d.requireMatterWriter(a.matter_id, id);
    // 离开页面、同事还在改：内容留在房间里，不为每次进出各存一版
    if (p?.leaving === true && s.others > 0) return { artifact_version_id: a.artifact_version_id, saved: false };
    return s.commit().then((r) => ({ artifact_version_id: r.id, saved: r.saved, ...(r.learned ? { learned: r.learned } : {}) }));
  };
  const open = api["imports.open"]!;
  api["imports.open"] = (p, id) => {
    const a = subject(p, id);
    const s = a && d.rooms.at(a);
    if (!s || s.freezeId) return open(p, id);
    d.requireMatterWriter(a.matter_id, id);
    return s.commit().then(() => open(p, id));
  };
  const idle = api["drafts.commit_idle"]!;
  api["drafts.commit_idle"] = async (p, id) => {
    const r = await idle(p, id);
    await d.rooms.settle(id).catch(d.onError);
    return r;
  };
}
