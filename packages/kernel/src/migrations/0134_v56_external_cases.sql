-- 0134_v56_external_cases.sql — V56（D-490）：外部检索真实取回的案例登记，交付前检查据此认案号的出处。
--   只记这几项：案号、法院、裁判日期、要旨（至多 300 字）、来源库、查询日、原始返回的摘要；不存判决全文。
--   平台库（research）的案号须在本机收存的原始返回里对得上才登记；订阅库（prodb）只登记案例检索、没有报错的结果。
--   只在本机，不同步、不上云；事项删除时随行删除（services/matter-lifecycle.ts）。
CREATE TABLE external_cases (
  matter_id   text NOT NULL,
  origin      text NOT NULL CHECK (origin IN ('research','prodb')),
  ref_id      text NOT NULL,
  record_id   text NOT NULL DEFAULT '',
  source      text NOT NULL,
  case_key    text NOT NULL,
  case_no     text NOT NULL,
  court       text,
  decided_on  text,
  gist        text,
  queried_at  text NOT NULL,
  raw_sha256  text NOT NULL,
  run_id      text,
  created_at  text NOT NULL,
  PRIMARY KEY (matter_id, origin, ref_id, record_id, case_key)
);
CREATE INDEX external_cases_matter_idx ON external_cases (matter_id, case_key);
-- 升级前已取回的检索任务由内核启动后补登记一次（要读加密存储里的原始文件，迁移脚本做不了）。
ALTER TABLE research_jobs ADD COLUMN cases_indexed_at text;
