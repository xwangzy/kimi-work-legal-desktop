-- V57 另算一遍：起草的同时不看推演、只看委托与材料单独列出来的单子，复核时拿来对成品。
-- 与说理参考同一张表：只在本机，材料被移除或隔离、事项删除时随那一行删掉。
ALTER TABLE argument_briefs ADD COLUMN look text;
