/** 共性问题反馈的接口（V57，偏差 D-723）。逻辑在 improve-feedback.ts。 */
import { DomainError } from "@zr-legal/domain";
import type { Identity } from "../identity.ts";
import { improveDict, type ImproveService, type NoteCheck } from "./improve-feedback.ts";

export interface ImproveApiDeps {
  service: ImproveService | null;
  requireRun: (runId: string, who: Identity) => { matter_id: string };
  tokenize: (matterId: string, text: string) => string;
  /** 像案情、带着本人哪件事项的当事人：返回哪里不行 */
  general: (who: Identity, text: string) => string | null;
}

export function createImproveApi(d: ImproveApiDeps): Record<string, (p: any, id: Identity) => unknown> {
  const svc = (): ImproveService => {
    if (!d.service) throw new DomainError("conflict", "这台电脑没有连云端账号，用不了共性问题反馈", 409, { reason: "improve_unavailable" });
    return d.service;
  };
  const check = (p: any, id: Identity): { runId: string; note: NoteCheck } => {
    const runId = String(p?.run_id ?? "");
    const run = d.requireRun(runId, id);
    return { runId, note: svc().checkNote(p?.text, { tokenize: (t) => d.tokenize(run.matter_id, t), general: (t) => d.general(id, t) }) };
  };
  return {
    "improve.state": () => (d.service ? { available: true, firm: d.service.firm(), on_at: d.service.mine(), active: d.service.since() !== null, ...d.service.counts(), outcomes: d.service.outcomes(), dict: improveDict() } : { available: false }),
    "improve.refresh": async () => {
      await svc().refresh();
      return { outcomes: svc().outcomes() };
    },
    "improve.set": (p) => {
      svc().setConsent(p?.on === true);
      return { on_at: svc().mine() };
    },
    "improve.items": () => {
      svc().collect();
      return { tasks: svc().items(), notes: svc().notes() };
    },
    "improve.of_run": (p, id) => {
      d.requireRun(String(p?.run_id ?? ""), id);
      return { active: svc().since() !== null, tasks: svc().ofRun(String(p.run_id)) };
    },
    "improve.check_note": (p, id) => check(p, id).note,
    "improve.send_note": async (p, id) => {
      const { runId, note } = check(p, id);
      return { state: await svc().sendNote(runId, p?.issue, note, p?.sha) };
    },
    "improve.erase": async () => await svc().erase(),
    "improve.seen": () => {
      svc().seen();
      return { ok: true };
    },
  };
}
