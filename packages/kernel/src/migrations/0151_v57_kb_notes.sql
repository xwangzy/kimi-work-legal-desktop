-- V57 本地知识库（D-742）：一条知识就是一页正文加少量属性，只在本人的账本里；要给团队用时提交到知识库（团队事项），走原来的批准与同步。
CREATE TABLE kb_notes (
  -- 全文索引的行号
  seq integer PRIMARY KEY AUTOINCREMENT,
  note_id text NOT NULL UNIQUE,
  tenant_id text NOT NULL,
  user_id text NOT NULL,
  title text NOT NULL,
  -- 去掉空白、大小写与全半角之后的标题：双链按它找，同一个人不许重
  title_key text NOT NULL,
  -- 别的叫法与改名之前的旧名（JSON 数组）
  aliases text NOT NULL DEFAULT '[]',
  kind text NOT NULL CHECK (kind IN ('rule', 'case', 'practice', 'clause', 'other')),
  area text NOT NULL DEFAULT '',
  body text NOT NULL,
  basis text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'doubt', 'old')),
  -- 本人最近一次核对“还能不能用”的日子：法条有没有变，从这天比到今天
  checked_on text NOT NULL,
  source_kind text NOT NULL CHECK (source_kind IN ('own', 'import', 'artifact', 'answer', 'material', 'law', 'team')),
  source_matter_id text,
  -- 出处的说明与编号（JSON：文件名、成果或材料编号、任务编号、法条、导入时的路径）
  source_ref text NOT NULL DEFAULT '{}',
  -- 能用在哪里：any 哪个案件都能用；client 只用在同一客户的事项；matter 只用在来源事项（没有来源事项的 = 只供自己查，不带进任务）
  reach text NOT NULL DEFAULT 'any' CHECK (reach IN ('any', 'client', 'matter')),
  library_matter_id text,
  library_item_id text,
  rev integer NOT NULL DEFAULT 1,
  created_at text NOT NULL,
  updated_at text NOT NULL
);
CREATE UNIQUE INDEX kb_notes_title ON kb_notes (tenant_id, user_id, title_key);
CREATE INDEX kb_notes_source ON kb_notes (source_matter_id);

-- 正文里连到了什么：条目按标题记（还没建的也记着，建了就通），法条按“哪部法 + 第几条”记，案例按案号记
CREATE TABLE kb_links (
  note_id text NOT NULL REFERENCES kb_notes (note_id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('note', 'law', 'case', 'matter', 'artifact')),
  target text NOT NULL,
  label text NOT NULL,
  PRIMARY KEY (note_id, kind, target)
);
CREATE INDEX kb_links_target ON kb_links (kind, target);

-- 哪次任务带过哪条
CREATE TABLE kb_uses (
  note_id text NOT NULL,
  run_id text NOT NULL,
  matter_id text NOT NULL,
  title text NOT NULL,
  at text NOT NULL,
  PRIMARY KEY (note_id, run_id)
);
CREATE INDEX kb_uses_matter ON kb_uses (matter_id);

-- 全文索引：只存切开的词，不另存一份正文；和账本在同一个加密文件里
CREATE VIRTUAL TABLE kb_fts USING fts5(title, tags, refs, body, content='', tokenize="unicode61 remove_diacritics 0");
-- 删掉的条目，索引里的词立即去掉，不等以后合并
INSERT INTO kb_fts(kb_fts, rank) VALUES ('secure-delete', 1);
-- 索引按哪一版取词规则建的；规则变了整份重建
CREATE TABLE kb_index_state (one integer PRIMARY KEY CHECK (one = 1), text_v integer NOT NULL);
