-- V56：搜文件名、算材料现行版本时按 supersedes 反查。原来没有索引，份数多了成倍变慢（8,000 份要占住内核一秒多）
CREATE INDEX document_versions_supersedes ON document_versions (supersedes) WHERE supersedes IS NOT NULL;
