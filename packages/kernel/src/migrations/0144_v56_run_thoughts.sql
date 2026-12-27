-- V56 D-540：AI 做任务时的思考过程，与调用工具之前写的话（换成代号之后的原文）。只在这台电脑，不随事项同步；随事项、随材料移除一并删除
CREATE TABLE run_thoughts (
  run_id     text NOT NULL,
  attempt_id text NOT NULL,
  -- 与 run_events 里那条事件的序号相同
  seq        integer NOT NULL,
  matter_id  text NOT NULL,
  body       text NOT NULL,
  created_at text NOT NULL,
  PRIMARY KEY (run_id, attempt_id, seq)
);
CREATE INDEX run_thoughts_matter ON run_thoughts (matter_id);
-- 问答里每条回答的思考过程（同一会话的代号形态）与用时，随会话删除
ALTER TABLE qa_messages ADD COLUMN thinking text;
ALTER TABLE qa_messages ADD COLUMN thinking_ms integer;
