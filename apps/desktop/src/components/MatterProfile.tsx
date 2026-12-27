/**
 * 事项资料（V56 产品评审：原来的“看板”撤掉）：不常改、但影响文书怎么写的几样——当前阶段、当事人信息、关键日期、审查要点、常用技能。
 * 期限、待办、任务记录、待核清单各有自己的页，这里不再重复一遍。
 */
import type { Matter } from "../api.ts";
import { PartiesInfoRow, StageStrip } from "./MatterOverview.tsx";
import { ReviewRulesWidget, TemplateMethods } from "./MatterSetup.tsx";
import type { PartiesDocRow } from "./PartiesInfo.tsx";
import { AS_OF_LABEL } from "../lib/labels.ts";
import { matterLine } from "../lib/scenarios.ts";

export function MatterProfile({ matter, docs, onChanged, readOnly }: { matter: Matter; docs: PartiesDocRow[]; onChanged: () => void; readOnly: boolean }) {
  const dates = Object.entries(matter.key_dates ?? {}).filter(([, v]) => !!v);
  return (
    <div className="mprof">
      <StageStrip matter={matter} readOnly={readOnly} onChanged={onChanged} />
      <PartiesInfoRow matter={matter} docs={docs} readOnly={readOnly} onChanged={onChanged} />
      {dates.length > 0 && (
        <dl className="mprof-dates">
          {dates.map(([k, v]) => (
            <div key={k}>
              <dt>{k === "analysis_as_of" ? AS_OF_LABEL : k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
      )}
      <TemplateMethods matter={matter} readOnly={readOnly} />
      {/* 审合同按它判“偏离”；诉讼事项不显示 */}
      {matterLine(matter) !== "litigation" && (
        <section className="widget">
          <h2 className="widget-title">审查要点</h2>
          <div className="widget-body">
            <ReviewRulesWidget matter={matter} readOnly={readOnly} />
          </div>
        </section>
      )}
    </div>
  );
}
