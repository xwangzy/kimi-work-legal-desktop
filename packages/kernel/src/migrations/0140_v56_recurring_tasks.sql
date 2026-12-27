-- 0140_v56_recurring_tasks.sql — V56（D-520）：律师把做过的一件任务设成定时再做。
--   以一次已完成的任务为样子（方法、参数、说明都从那次任务的快照取，不另存一份）；只在建它的这台电脑上到点发起，不同步、不上云。
--   事项删除时随行删除（services/matter-lifecycle.ts）。
CREATE TABLE recurring_tasks (
  recurring_id   text PRIMARY KEY,
  tenant_id      text NOT NULL,
  user_id        text NOT NULL,
  device_id      text NOT NULL,
  matter_id      text NOT NULL,
  source_run_id  text NOT NULL,
  title          text NOT NULL,
  cadence        text NOT NULL,
  materials      text NOT NULL DEFAULT 'current' CHECK (materials IN ('current','same')),
  status         text NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','ended')),
  next_at        text,
  missed_at      text,
  last_at        text,
  last_run_id    text,
  last_error     text,
  times          integer NOT NULL DEFAULT 0,
  created_at     text NOT NULL,
  updated_at     text NOT NULL
);
CREATE INDEX recurring_tasks_due_idx ON recurring_tasks (status, next_at);
CREATE INDEX recurring_tasks_matter_idx ON recurring_tasks (matter_id);
