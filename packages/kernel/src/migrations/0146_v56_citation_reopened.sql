-- V56（D-622）：新版沿用上次确认的引用，律师点“撤回”之后不再沿用，这里记下是哪一处。
-- 只在本机：不随团队同步（同事各自看自己电脑上的稿子）。
CREATE TABLE citation_reopened (
  artifact_version_id text NOT NULL REFERENCES artifact_versions(artifact_version_id),
  cite_key            text NOT NULL,
  at                  text NOT NULL,
  PRIMARY KEY (artifact_version_id, cite_key)
);
