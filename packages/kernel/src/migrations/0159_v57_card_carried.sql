-- V57 产品负责人第四轮：追问让助手重出一稿，先前定过的意见照进新稿，每一稿只照一次（律师之后放弃了这一稿的改动，是他反悔了）。
-- 记下照进了助手的哪一版（artifact_version_id）。原来记在 decided_batch 里写成“carried”，那一列已经装了批次、撤回、“稿子里还是原来定的”，不再加。
ALTER TABLE risk_cards ADD COLUMN carried_into text;
