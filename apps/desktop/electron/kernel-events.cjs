/**
 * 内核广播 → 界面：哪些类型、哪些字段可以到渲染进程，只在这一张表里定（V57）。
 *
 * 安装包主进程（main.cjs）、开发桥（dev/bridge.ts）、界面用例都用它——以前三处各写一份，新加的类型漏转过好几次，
 * 而界面用例直接接内核、看不出来。用例 v57-kernel-events 逐一核对：内核发出的每个类型不在这里就在 INTERNAL 里。
 * 不在表里的类型、字段不合格的一律不转（内核的诊断与内部状态不会自动到界面）。
 */
"use strict";
const { reviewNoticeOf } = require("./review-notify.cjs");

const str = (re) => (v) => typeof v === "string" && re.test(v);
const ID = str(/^[A-Za-z0-9_-]{1,120}$/);
const TEXT = (v) => typeof v === "string";
const INT = (v) => Number.isSafeInteger(v) && v >= 0;
const oneOf = (...xs) => (v) => xs.includes(v);
const maybe = (ok) => (v) => v === undefined || ok(v);

const PEOPLE = (v) => Array.isArray(v) && v.length <= 50 && v.every((x) => x && ID(x.user_id) && TEXT(x.name) && typeof x.view === "boolean" && typeof x.me === "boolean");
const FROZEN = (v) => v === null || (!!v && typeof v === "object" && typeof v.me === "boolean" && TEXT(v.text));

/** 任务状态的广播内容本来就是给任务页看的，原样给。 */
const WHOLE = ["run.updated", "run.settled", "kernel.event"];
/** 类型 → 字段与核对；maybe 的可以没有。 */
const FORWARD = {
  "chat.delta": { stream_id: TEXT, text: TEXT, conversation_id: maybe(str(/^[A-Za-z0-9_-]{4,80}$/)) },
  "chat.progress": { stream_id: TEXT, phase: oneOf("thinking", "writing"), thought_chars: INT, thought: maybe(TEXT), conversation_id: maybe(str(/^[A-Za-z0-9_-]{4,80}$/)) },
  // 登录失效：只带原因代码，界面据此出“请重新登录”
  "account.login_required": { reason: str(/^[a-z_]{1,40}$/) },
  "prodb.changed": { source: oneOf("pkulaw", "wkinfo") },
  "research.changed": { matter_id: ID, job_id: ID, status: ID },
  "office.changed": { job_id: str(/^ofc_[0-9a-f]{32}$/), status: oneOf("queued", "running", "ready", "failed", "closed") },
  // 文书编辑器：停笔后存好了一次；没存上；同一份文书里有谁、是不是请大家停一下；要换到新的内容上
  "editor.saved": { sid: ID, artifact_version_id: ID, rev: INT, pending: maybe((v) => typeof v === "boolean"), aside: maybe((v) => v === true) },
  "editor.failed": { sid: ID, message: TEXT },
  "editor.room": { sid: ID, people: PEOPLE, frozen: FROZEN, state: ID },
  "editor.moved": { sid: ID, why: ID, artifact_version_id: maybe(ID) },
  // 同事的改动、云端设置、定时任务、问题反馈有了新的：界面各自重读，不带内容
  "sync.applied": { segments: maybe(INT) },
  "cloud.synced": {},
  "governance.updated": {},
  "recurring.changed": {},
  "improve.updated": {},
  // 本人交给团队的条目，因为来源事项不能往外带了，停用了几条
  "library.source_stopped": { count: (v) => Number.isSafeInteger(v) && v > 0 },
  "reminder.due": { count: (v) => Number.isSafeInteger(v) && v > 0 },
};
/** 不给界面的：主进程自己处理，或界面用不着。 */
const INTERNAL = ["kernel.restart_for_identity", "kernel.switch_profile", "kernel.adopt_master_key", "kernel.departed_hint", "kernel.departed_due", "kernel.fatal", "matter.receipt_updated"];

/** 能给界面的返回清洗过的一份，不能给的返回 null。 */
function forUi(msg) {
  if (!msg || typeof msg !== "object" || typeof msg.type !== "string") return null;
  if (WHOLE.includes(msg.type)) return msg;
  if (msg.type === "review.notice") {
    const r = reviewNoticeOf(msg);
    return r && { type: "review.notice", kind: r.kind, count: r.count, from_name: r.from_name, artifact_version_id: r.artifact_version_id };
  }
  const spec = Object.hasOwn(FORWARD, msg.type) ? FORWARD[msg.type] : null;
  if (!spec) return null;
  const out = { type: msg.type };
  for (const [k, ok] of Object.entries(spec)) {
    if (!ok(msg[k])) return null;
    if (msg[k] !== undefined) out[k] = msg[k];
  }
  return out;
}

module.exports = { forUi, FORWARD: [...WHOLE, "review.notice", ...Object.keys(FORWARD)], INTERNAL };
