-- 0136_v56_internal_material.sql — V56 产品评审 P1-7：材料可以标“内部，不提交”。
-- kwl:managed-transaction（重建 document_roles 放开 role 的取值；中途失败整体回滚）
--
-- 内部材料（人事部门的情况说明、内部请示、会议纪要等）不进证据页、证据清单类审阅表与其导出，给 AI 的材料清单里写明“内部，不提交”。
-- 与“我方 / 对方 / 参考”同一列：一份材料只有一个用途，标了内部就不再是我方证据。

CREATE TABLE document_roles_new (
  document_version_id text PRIMARY KEY REFERENCES document_versions (document_version_id),
  matter_id text NOT NULL REFERENCES matters (matter_id),
  role text CHECK (role IS NULL OR role IN ('ours', 'theirs', 'reference', 'internal')),
  set_by text NOT NULL,
  set_at text NOT NULL DEFAULT CURRENT_TIMESTAMP
);
INSERT INTO document_roles_new (document_version_id, matter_id, role, set_by, set_at) SELECT document_version_id, matter_id, role, set_by, set_at FROM document_roles;
DROP TABLE document_roles;
ALTER TABLE document_roles_new RENAME TO document_roles;
CREATE INDEX document_roles_matter_idx ON document_roles (matter_id);
