/** 抽屉里的过程（V56 D-540）：一次任务的思考与步骤，和任务页同一套排法，只是不画确认、交稿这些另有位置的事。 */
import { useEffect, useMemo, useRef, useState } from "react";
import { api, type RunEvent, type RunProgress } from "../api.ts";
import { buildSteps, flowOf } from "../lib/timeline.ts";
import { restoreTokens, hasTokens } from "../lib/tokens.ts";
import { Flow, useLiveThought } from "./Activity.tsx";

/** 技能的中文名：抽屉里写“按《民事答辩状》的技能处理”，取一次、各处共用。 */
let titles: Promise<Record<string, string>> | null = null;
const skillTitles = (): Promise<Record<string, string>> =>
  (titles ??= api.listSkills().then(
    (r: any) => Object.fromEntries(((r?.skills ?? []) as any[]).map((k) => [String(k.id), String(k.title ?? k.id)])),
    () => ((titles = null), {}),
  ));

export function RunProcess({ matterId, runId, progress, running }: { matterId: string; runId: string; progress: RunProgress | null; running: boolean }) {
  const [events, setEvents] = useState<RunEvent[]>([]);
  const [byId, setById] = useState<Record<string, string>>({});
  useEffect(() => void skillTitles().then(setById), []);
  const [names, setNames] = useState<Map<string, string | null>>(() => new Map());
  const cursor = useRef(0);
  const busy = useRef(false);
  useEffect(() => {
    let on = true;
    const pull = async (): Promise<void> => {
      if (busy.current) return;
      busy.current = true;
      try {
        for (;;) {
          const r = await api.runEvents(runId, cursor.current);
          if (!on || r.events.length === 0 || r.next_cursor <= cursor.current) break;
          cursor.current = r.next_cursor;
          setEvents((prev) => [...prev, ...r.events]);
        }
      } catch {
        /* 过程取不到不挡回答：任务页仍可看 */
      } finally {
        busy.current = false;
      }
    };
    void pull();
    const t = running ? setInterval(() => void pull(), 1200) : undefined;
    return () => {
      on = false;
      clearInterval(t);
    };
  }, [runId, running]);
  const steps = useMemo(() => buildSteps(events, byId).filter((s) => s.level === "lawyer"), [events, byId]);
  const live = useLiveThought(progress?.thought, steps, running);
  const raw = `${steps.map((s) => [s.thought?.text, s.said, s.tool?.arg, s.detail].filter(Boolean).join("\n")).join("\n")}\n${live?.text ?? ""}`;
  useEffect(() => {
    if (hasTokens(raw)) restoreTokens(matterId, raw).then(setNames).catch(() => {});
  }, [matterId, raw]);
  const items = flowOf(steps).filter((x) => x.kind === "activity" || x.kind === "said" || x.kind === "asked");
  return <Flow items={items} names={names} running={running} live={live} row={() => null} />;
}
