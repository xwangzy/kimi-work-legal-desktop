-- V56（D-623）：计算工具算出来的日期（届满日、分段起止日、抵扣日）和金额一样留底，文书里写到时标“由计算得出”，不当成没确认的事实。
ALTER TABLE calc_results ADD COLUMN days text;
