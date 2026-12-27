-- V56 D-617：上一件还在做时律师写下的下一句话。只在这台电脑，不随事项同步；随事项删除一并删除
CREATE TABLE asked_next (
  queue_id   text PRIMARY KEY,
  tenant_id  text NOT NULL,
  user_id    text NOT NULL,
  matter_id  text NOT NULL,
  -- 律师的原话
  words      text NOT NULL,
  -- 带哪些材料、接不接着说、目标篇幅、正在看哪一项（只有编号和选项，没有正文）
  body       text NOT NULL,
  -- go：上一件做完直接接着做；card：做完给他看一眼再开始
  mode       text NOT NULL CHECK (mode IN ('go','card')),
  -- waiting 排着 / starting 正在接上 / ready 等他看一眼 / done 已经开始 / withdrawn 撤回了
  state      text NOT NULL CHECK (state IN ('waiting','starting','ready','done','withdrawn')),
  -- 为什么改成要他看一眼
  note       text,
  run_id     text,
  created_at text NOT NULL,
  updated_at text NOT NULL
);
CREATE INDEX asked_next_open ON asked_next (matter_id, user_id, state);
