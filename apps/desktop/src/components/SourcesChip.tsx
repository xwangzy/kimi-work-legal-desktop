/**
 * 输入框托盘里的“专业数据库”（V56）：这次能查哪些，一眼看到；没连的在这里直接去连。
 * 只列情况，不在这里开关——每次外部查询仍由律师在确认卡上同意。
 */
import { useEffect, useState } from "react";
import { nav } from "../App.tsx";
import { api, onKernelEvent, type ProdbStatus } from "../api.ts";
import { sourceRows, type SourceRow } from "../lib/sources.ts";
import { DbMark, type PlatformDbState } from "./ProDatabases.tsx";
import { Icon } from "./Icons.tsx";

export function useSources(): SourceRow[] | null {
  const [db, setDb] = useState<ProdbStatus[] | null>(null);
  const [platform, setPlatform] = useState<PlatformDbState>({ state: "loading" });
  useEffect(() => {
    const load = (): void => void api.prodbStatus().then((r) => setDb(r.items)).catch(() => setDb([]));
    load();
    void api
      .quotaStatus()
      .then((q) => setPlatform(q.mode === "control_plane" ? { state: "ready", sources: q.research?.sources ?? [] } : { state: "local" }))
      .catch(() => setPlatform({ state: "unreachable" }));
    return onKernelEvent((m) => (m?.type === "prodb.changed" ? load() : undefined));
  }, []);
  return db === null || platform.state === "loading" ? null : sourceRows(db, platform);
}

export function SourcesChip({ rows, open, onToggle }: { rows: SourceRow[]; open: boolean; onToggle: () => void }) {
  const on = rows.filter((r) => r.on && r.id !== "lawdb");
  return (
    <button type="button" className="tray-btn src-chip" onClick={onToggle} aria-haspopup="dialog" aria-expanded={open} title="这次能查的法规、案例和企业信息来源">
      {on.length > 0 ? (
        <>
          <span className="src-marks" aria-hidden="true">{on.slice(0, 4).map((r) => <DbMark key={r.id} id={r.id} />)}</span>
          专业数据库 · {on.length} 个可查
        </>
      ) : (
        <><Icon.book /> 连接专业数据库</>
      )}
    </button>
  );
}

export function SourcesPanel({ rows, onClose }: { rows: SourceRow[]; onClose: () => void }) {
  return (
    <div className="popover composer-menu src-pop" role="dialog" aria-label="这次能查的来源">
      <div className="menu-title">这次能查的来源</div>
      <ul className="srcp-list">
        {rows.map((r) => (
          <li key={r.id} className={`srcp-row${r.on ? "" : " is-off"}`}>
            {r.id === "lawdb" ? <span className="pdb-mark src-own" aria-hidden="true"><Icon.book /></span> : <DbMark id={r.id} />}
            <span className="src-t">
              <b>{r.name}</b>
              <small>{r.what}</small>
            </span>
            {r.fix ? (
              <button type="button" className="btn-ghost btn-sm" onClick={() => { onClose(); nav("/connections/databases"); }}>{r.fix}</button>
            ) : (
              <span className={`src-s${r.on ? " is-on" : ""}`}>{r.state}</span>
            )}
          </li>
        ))}
      </ul>
      <p className="src-foot"><Icon.lock /> 查外部数据库前会先给你看要发出去的查询词，你同意才发。</p>
    </div>
  );
}
