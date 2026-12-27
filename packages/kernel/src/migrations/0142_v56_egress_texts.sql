-- V56 D-529：任务发给 AI 的文字（换成代号之后、逐字）。只在这台电脑，不随事项同步；同一任务里重发的内容只存一次；随事项删除
CREATE TABLE egress_texts (
  run_id     text NOT NULL,
  -- 这段文字的 SHA-256
  sha        text NOT NULL,
  matter_id  text NOT NULL,
  -- 第一次发出它的那次请求（egress_records.request_id）与在其中的先后
  request_id text NOT NULL,
  seq        integer NOT NULL,
  -- system（软件自带的说明）/ user / assistant / tool / tools（工具清单）
  role       text NOT NULL,
  chars      integer NOT NULL,
  -- 压缩后的文字（deflate）
  body       blob NOT NULL,
  created_at text NOT NULL,
  PRIMARY KEY (run_id, sha)
);
CREATE INDEX egress_texts_request ON egress_texts (request_id, seq);
CREATE INDEX egress_texts_matter ON egress_texts (matter_id);
