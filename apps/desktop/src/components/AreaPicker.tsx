/**
 * 首页输入框下方：按律师办什么事列技能（V56）。六类法律工作各一枚带图标的标签，选中的一类先列六张；
 * 每张写明交出什么（Word / Excel）、要给什么，点开是开始面板。
 * 有自己存下或团队共用的技能时，最前面多一枚“我的”；做 PPT、海报这些不挂事项的，页脚一个链接去 Chat。
 */
import { useEffect, useState } from "react";
import { nav } from "../App.tsx";
import { learnedApi } from "../api-learned.ts";
import { scenarioIcon } from "./ScenarioIcon.tsx";
import { FormatTags } from "./FormatTags.tsx";
import { Icon } from "./Icons.tsx";
import { AREA_ICONS, AREA_LABELS, AREAS, topCards, type Area } from "../lib/method-catalog.ts";
import { methodStart } from "../lib/learned-page.ts";
import { cardGets, cardGives, cardNeeds, sceneRowTitle, type ScenarioCard } from "../lib/scenarios.ts";

type Pick = Area | "own";
interface OwnSkill {
  id: string;
  title: string;
  purpose: string;
  from: string;
}

/** 自己的在前，团队与本所知识库里批准过的在后；读不到就不出这一枚。 */
function useOwnSkills(): OwnSkill[] {
  const [own, setOwn] = useState<OwnSkill[]>([]);
  useEffect(() => {
    void learnedApi
      .methods()
      .then((r) =>
        setOwn([
          ...r.mine.filter((m) => m.status === "active").map((m) => ({ id: m.item_id, title: m.body.title, purpose: m.body.purpose, from: m.uses > 0 ? `用过 ${m.uses} 次` : "还没用过" })),
          ...r.shared.map((m) => ({ id: m.item_id, title: m.body.title, purpose: m.body.purpose, from: `来自〈${m.library.name}〉` })),
        ]),
      )
      .catch(() => undefined);
  }, []);
  return own;
}

export function AreaPicker({ initial, stance, onPick }: { initial: Area; stance?: string | null; onPick: (c: ScenarioCard) => void }) {
  const [chosen, setChosen] = useState<Pick | null>(null);
  const own = useOwnSkills();
  const at = chosen ?? initial;
  const label = at === "own" ? "我的" : AREA_LABELS[at];
  const tabs: [Pick, string, keyof typeof Icon][] = [
    ...(own.length > 0 ? ([["own", "我的", "sparkle"]] as [Pick, string, keyof typeof Icon][]) : []),
    ...AREAS.map((a): [Pick, string, keyof typeof Icon] => [a, AREA_LABELS[a], AREA_ICONS[a]]),
  ];
  return (
    <section className="areas" aria-label="从一种工作开始" data-tour="scenarios">
      <div className="area-tabs" role="tablist" aria-label="工作类别">
        {tabs.map(([k, text, icon]) => (
          <button key={k} type="button" role="tab" aria-selected={at === k} className={`area-tab${at === k ? " active" : ""}`} onClick={() => setChosen(k)}>
            <span className="area-tab-ico" aria-hidden="true">{Icon[icon]()}</span>
            {text}
          </button>
        ))}
      </div>
      <div className="area-grid" role="tabpanel" aria-label={label}>
        {at === "own" &&
          own.slice(0, 6).map((m) => (
            <button key={m.id} type="button" className="area-card" onClick={() => nav(methodStart(m.id))}>
              <span className="area-card-icon" aria-hidden="true">{Icon.sparkle()}</span>
              <span className="area-card-title">{m.title}</span>
              <span className="area-card-gets">{m.purpose || "自己存下来的步骤与核对事项"}</span>
              <span className="area-card-foot"><span className="area-card-needs">{m.from}</span></span>
            </button>
          ))}
        {at !== "own" &&
          topCards(at, undefined, stance).map((c) => (
            <button key={c.id} type="button" className="area-card" title={sceneRowTitle(c)} aria-label={`${c.title}：给 ${cardGives(c)}；得到 ${c.gets.join("、")}`} onClick={() => onPick(c)}>
              <span className="area-card-icon" aria-hidden="true">{scenarioIcon(c)}</span>
              <span className="area-card-title">{c.title}</span>
              <span className="area-card-gets">{cardGets(c)}</span>
              <span className="area-card-foot">
                <FormatTags gets={c.gets} compact />
                {/* 卡片也写要给什么（V56 产品评审 P2-6） */}
                <span className="area-card-needs">要：{cardNeeds(c)}</span>
              </span>
            </button>
          ))}
      </div>
      <p className="area-foot">
        <button type="button" className="btn-link" onClick={() => nav(at === "own" ? "/methods/mine" : `/methods/${at}`)}>
          {at === "own" ? "管理我的技能" : `${label}的全部技能`} <Icon.right />
        </button>
        <button type="button" className="btn-link" onClick={() => nav("/chat")}>
          做 PPT、表格、海报，去 Chat <Icon.right />
        </button>
      </p>
    </section>
  );
}
