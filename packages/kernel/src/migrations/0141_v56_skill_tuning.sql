-- V56 D-522：某个技能的补充要求，本人看过、说了“不用”的时刻；此后新补的才再提示。只记本人，不随事项同步
CREATE TABLE skill_tuning (
  tenant_id text NOT NULL,
  user_id   text NOT NULL,
  -- 本人技能的编号（lrn…），或 skill:<内置技能编号>
  target    text NOT NULL,
  seen_at   text NOT NULL,
  PRIMARY KEY (tenant_id, user_id, target)
);
