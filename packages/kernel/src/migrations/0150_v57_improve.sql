-- 0150_v57_improve.sql — V57 三级学习闭环（平台一级，偏差 D-723）：共性问题反馈。
-- 都只存本机、不随事项同步。发出去的只有 body 里那段代码、版本号与次数（格式见 packages/firm-trust/src/improve-signals.ts）；run_id 只在本机，给本人看是哪次任务。
CREATE TABLE improve_consent (
  tenant_id text NOT NULL,
  user_id   text NOT NULL,
  on_at     text,            -- 本人什么时候开的；NULL = 没开。只收这之后开始的任务
  changed_at text NOT NULL,
  PRIMARY KEY (tenant_id, user_id)
);
CREATE TABLE improve_outbox (
  task_id    text PRIMARY KEY,   -- 本机随机钥算出来的编号，看不出是哪次任务
  tenant_id  text NOT NULL,
  user_id    text NOT NULL,
  run_id     text,
  body       text NOT NULL,      -- 发出去的原文，一个字不差
  created_at text NOT NULL,
  sent_at    text,
  dropped    text,
  attempts   integer NOT NULL DEFAULT 0,
  erased_at  text
);
CREATE INDEX improve_outbox_user_idx ON improve_outbox (tenant_id, user_id, created_at);
CREATE TABLE improve_notes (
  note_id   text PRIMARY KEY,
  tenant_id text NOT NULL,
  user_id   text NOT NULL,
  run_id    text,
  body      text NOT NULL,       -- 本人逐字看过、点了发送的
  sent_at   text NOT NULL,
  erased_at text
);
-- 平台对这几类问题处理到哪一步（控制面签名发回）
CREATE TABLE improve_outcomes (
  tenant_id text NOT NULL,
  user_id   text NOT NULL,
  key       text NOT NULL,
  body      text NOT NULL,
  seen_at   text,
  PRIMARY KEY (tenant_id, user_id, key)
);
