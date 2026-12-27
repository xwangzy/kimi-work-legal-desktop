-- 0135_v56_qa_attachments.sql — V56（D-500）：问答可以附文件。
--   只存本机抽出、按该问答的令牌表换过代号的文字（JSON：[{name, chars, text}]），不存原文件；随问答一起删除。
ALTER TABLE qa_messages ADD COLUMN attachments text;
