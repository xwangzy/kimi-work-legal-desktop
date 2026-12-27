-- 0149_v57_learned_effects.sql — V57 三级学习闭环（个人一级，偏差 D-720）：学到的东西用了有没有用。
-- 都只存本机，不同步。
--
-- 每份助手写的稿子，本人处理完改了多少：一份稿子（同一次任务、同一份文件）一行，只有字数与部位，没有文字。
CREATE TABLE draft_edits (
  tenant_id     text NOT NULL,
  user_id       text NOT NULL,
  run_id        text NOT NULL,
  lineage       text NOT NULL,
  root_run      text NOT NULL,      -- 追问链的第一轮：写法与要点是那一轮带上的
  matter_id     text NOT NULL,
  doc_type      text NOT NULL,
  skill         text,
  skill_version text,
  chars         integer NOT NULL,   -- 助手那一版有多少字
  changed       integer NOT NULL,   -- 本人动过多少字（改、删、加都算）
  blocks        integer NOT NULL,
  touched       integer NOT NULL,   -- 动过几段
  parts         text NOT NULL DEFAULT '{}',  -- {部位: [字数, 动过的字数]}
  approved      integer NOT NULL DEFAULT 0,  -- 本人签发过
  at            text NOT NULL,
  PRIMARY KEY (tenant_id, user_id, run_id, lineage)
);
CREATE INDEX draft_edits_matter_idx ON draft_edits (matter_id);

-- 带上某一条写的稿子，处理完是什么结果：held 没再动那一处 / again 又改了同一处 / reverted 改回去了 / wrong 本人说用得不对。NULL = 稿子还没处理
ALTER TABLE learned_uses ADD COLUMN outcome text;
ALTER TABLE learned_uses ADD COLUMN outcome_at text;
-- 效果从什么时候起算：生效、改过文字、重新启用都重新起算
ALTER TABLE learned_items ADD COLUMN since text;
-- 自动暂停的，本人看到过没有
ALTER TABLE learned_items ADD COLUMN told_at text;
UPDATE learned_items SET since = created_at;

-- 改过的条目留着以前的写法，可以回到上一版。签名照抄当时那一行的，回到上一版时再核一遍
CREATE TABLE learned_versions (
  item_id     text NOT NULL,
  version     integer NOT NULL,
  body        text NOT NULL,
  scope       text NOT NULL,
  signature   text NOT NULL,
  replaced_at text NOT NULL,
  PRIMARY KEY (item_id, version)
);
