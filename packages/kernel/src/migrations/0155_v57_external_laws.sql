-- 0155_v57_external_laws.sql — V57（D-692）：专业数据库按条号取回的法条登记，成果引用核对据此核本机法规库没有收录的法源。
--   查到的记条文、时效性与施行日期，没查到的也记一行（found = 0）；条文须在本机收存的原始返回里对得上才登记。
--   只在本机，不同步、不上云；事项删除时随行删除（services/matter-lifecycle.ts）。
CREATE TABLE external_laws (
  matter_id   text NOT NULL,
  ref_id      text NOT NULL,
  record_id   text NOT NULL,
  source      text NOT NULL,
  law_key     text NOT NULL,
  law_name    text NOT NULL,
  article     text NOT NULL,
  found       integer NOT NULL CHECK (found IN (0,1)),
  body        text,
  effect      text,
  effective   text,
  level       text,
  as_of       text,
  queried_at  text NOT NULL,
  raw_sha256  text,
  PRIMARY KEY (matter_id, ref_id, record_id, law_key, article)
);
CREATE INDEX external_laws_matter_idx ON external_laws (matter_id, article);
