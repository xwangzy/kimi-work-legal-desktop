-- V56（第十一轮技术评审）：撤回引用确认也随团队同步，同事那里留着的“已核对”一并收回。谁撤回的记在这里；旧行没有这一项，不同步。
ALTER TABLE citation_reopened ADD COLUMN by_user text;
