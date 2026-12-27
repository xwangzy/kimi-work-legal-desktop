/** 期限提醒：谁能设、随期限自动设（V56 从 createApi 里搬出，行为不变）。 */
import { DomainError, forbidden, validation } from "@zr-legal/domain";
import type { Identity } from "../../identity.ts";
import { localToday } from "../../services/local-date.ts";
import { parseReminderInput, remindAtOf, type ReminderService, workdayLead } from "../../services/reminders.ts";
import { assertNotSample } from "../../services/sample-matter.ts";
import type { ApiContext } from "../handlers/context.ts";
import { requireMatterAccess } from "../model.ts";

export function matterRemindersParts(cx: ApiContext) {
  const { db, deps } = cx;
  function requireReminders(): ReminderService {
    if (!deps.reminders) throw new DomainError("provider_unavailable", "提醒功能未启用", 503);
    return deps.reminders;
  }

  /**
   * 提醒的事项门禁：须是事项成员、事项进行中（结案与删除的不能设新提醒）；通知事项成员须有编辑权限（只读成员只能提醒自己）。
   */
  function reminderMatterGate(matterId: string, audience: "me" | "team", id: Identity, op: "create" | "update" = "create"): void {
    const m = requireMatterAccess(db, matterId, id);
    if ((m.lifecycle ?? "active") !== "active") throw validation(op === "update" ? "已结案的事项的提醒不能修改，可以撤销" : "已结案的事项不能设新提醒");
    assertNotSample(db, matterId, op === "update" ? "改提醒" : "设提醒");
    if (audience === "team") {
      // 律师语言的报错（复核 S10B-12）：只读成员只能提醒自己
      const role = db.get<{ matter_role: string }>(`SELECT matter_role FROM matter_members WHERE matter_id = ? AND user_id = ? AND removed_at IS NULL`, [matterId, id.userId])?.matter_role;
      if (role === "viewer") throw forbidden("你在这个事项里是只读成员：只能设“只提醒我”");
      cx.requireMatterWriter(db, matterId, id);
    }
  }

  /** 期限总表带出的提醒：提前三天（来不及的提前一天、当天），只提醒本人；期限改了改同一条，办完、作废、过期撤掉。 */
  function remindForDeadline(id: Identity, mid: string, d: { deadline_id: string; name: string; due: string | null; rule_kind: string | null }): void {
    const rs = deps.reminders;
    if (!rs) return;
    const cur = db.all<{ reminder_id: string; due_date: string }>(`SELECT reminder_id, due_date FROM reminders WHERE deadline_id = ? AND created_by = ? AND status = 'active' ORDER BY remind_at`, [d.deadline_id, id.userId]);
    if (d.due === null || d.due < localToday()) {
      for (const c of cur) rs.cancel(c.reminder_id);
      return;
    }
    if (cur.length > 0 && cur.every((c) => c.due_date === d.due)) return;
    const kind = /开庭/.test(d.name) ? "hearing" : /举证/.test(d.name) ? "evidence" : /^appeal|setaside|award_suit/.test(d.rule_kind ?? "") ? "appeal" : /limitation/.test(d.rule_kind ?? "") ? "limitation" : "filing";
    // 提醒两次：提前一周、前一个工作日；落在休息日的往前挪到工作日（V56 评审 P1-6：原来只提前 3 天一次，1 月 4 日届满的正好在元旦响）。
    // 两次都来不及的，当天提醒
    const left = [...new Set([7, 1].map((n) => workdayLead(d.due!, n)))].filter((n) => Date.parse(remindAtOf(d.due!, n, "09:00")) > Date.now());
    const plan = left.length > 0 ? left : [0];
    try {
      plan.forEach((days_before, i) => {
        const input = parseReminderInput({ matter_id: mid, kind, due_date: d.due, days_before, remind_time: "09:00", note: d.name, audience: "me" }, Date.now());
        const r = cur[i] ? rs.update(cur[i].reminder_id, input) : rs.create(input);
        db.run(`UPDATE reminders SET deadline_id = ? WHERE reminder_id = ?`, [d.deadline_id, r.reminder_id]);
      });
    } catch (e) {
      // 超过三年的期限（诉讼时效）提醒设不上：期限表里照常在
      if (!(e instanceof DomainError)) throw e;
      return;
    }
    for (const c of cur.slice(plan.length)) rs.cancel(c.reminder_id);
    void rs.tick().catch(() => {});
  }

  /** 提醒对外的字段（不含缓存的密文与指纹）。 */
  function reminderOut(r: object): Record<string, unknown> {
    const { cloud_body: _b, cloud_devices: _d, ...rest } = r as Record<string, unknown>;
    return rest;
  }

  return { requireReminders, reminderMatterGate, remindForDeadline, reminderOut };
}
