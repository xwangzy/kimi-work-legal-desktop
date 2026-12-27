-- V57 D-698：旧格式材料在本机转成新格式再存。登记原文件的名字与摘要：再导入同一份能认出来，界面能说明这份是转出来的。
ALTER TABLE document_versions ADD COLUMN origin_name text;
ALTER TABLE document_versions ADD COLUMN origin_sha256 text;
