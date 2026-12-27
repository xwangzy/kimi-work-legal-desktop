/**
 * 方法库（第 55 批重做；第 03 篇 §4.1、v9.2 §4.4 / Y4 ME-1～ME-4 的口径保留）：与首页同一数据源（lib/scenarios.ts），
 * 卡片写“得到什么 / 需要什么”，不出现内部标识。
 *
 * V56：按办什么事分六类（合同、诉讼仲裁、检索研究、尽调、公司合规、文书起草），与首页的分类入口同一份目录（lib/method-catalog.ts）。
 * V57：看全部时每类平铺，不再一步一行（很多步只有一个技能，半页是空的）；进到某一类、搜索时才按先后分步。会查天眼查、华宇元典的标出来。
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { nav } from "../App.tsx";
import { api } from "../api.ts";
import { keepListPlace, takeListPlace } from "../lib/start-origin.ts";
import { cardGets, cardGives } from "../lib/scenarios.ts";
import { AREA_LABELS, AREAS, buildCatalog, catalogCounts, SOURCE_NAMES, sourcesOfSkill, type Area } from "../lib/method-catalog.ts";
import { FirmTemplates } from "../components/FirmTemplates.tsx";
import { useWorkspace } from "../components/WorkspaceSwitch.tsx";
import { templatesLabel } from "../lib/workspace.ts";
import { FilterChips } from "../components/FilterChips.tsx";
import { Icon } from "../components/Icons.tsx";
import { scenarioIcon } from "./Home.tsx";
import { MethodShelf, type MethodSource } from "../components/MethodShelf.tsx";
import { Select } from "../components/Select.tsx";
import "../styles-methods.css";

type Tab = "all" | Area | "templates";

export function MethodsPage({ source, area }: { source?: MethodSource; area?: Area }) {
  const ws = useWorkspace();
  const tplLabel = templatesLabel(ws.kind);
  // 关掉刚点开的技能回到这里：分类、搜索词、滚动位置都还在
  const [was] = useState(takeListPlace);
  const page = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (was && page.current) page.current.scrollTop = was.top;
  }, [was]);
  const [tab, setTab] = useState<Tab>((was?.tab as Tab | undefined) ?? area ?? "all");
  const [query, setQuery] = useState(was?.query ?? "");
  const [skillsNote, setSkillsNote] = useState("");
  useEffect(() => {
    // 方法模板读不到时如实说（任务仍可在首页直接描述）；读到了不用展示——模板与下面的方法是同一批东西
    api
      .listSkills()
      .then((r) => {
        if (!r.ok) setSkillsNote("技能暂时用不了，可以照常在首页描述任务。");
      })
      .catch(() => setSkillsNote("技能暂不可用。可以照常在首页描述任务。"));
  }, []);
  const counts = useMemo(() => catalogCounts(), []);
  const q = query.trim();
  // 搜索时跨全部分类找（律师不一定记得方法归在哪一类）
  const sections = useMemo(() => buildCatalog({ area: q || tab === "templates" ? "all" : tab, query: q }), [tab, q]);
  const found = sections.reduce((n, s) => n + s.count, 0);
  const showTemplates = tab === "templates" && !q;
  const sources: [string, string][] = [["", "内置技能"], ["mine", "我的技能"], ...(ws.kind === "personal" ? [] : ([["team", "团队的技能"], ["firm", "本所的技能"]] as [string, string][]))];

  const whose = <Select className="mc-source" aria-label="谁的技能" value={source ?? ""} onChange={(k) => nav(k ? `/methods/${k}` : "/methods")} options={sources.map(([k, label]) => ({ value: k, label }))} />;

  return (
    <main className="main" ref={page}>
      <div className="main-wide mc-page">
        <header className="mc-head">
          <div className="mc-head-text">
            <h1 className="page-title">技能</h1>
          </div>
          <div className="mc-head-tools">
          {!source && <label className="dl-search mc-search">
            <span className="dl-search-icon" aria-hidden="true"><Icon.search /></span>
            <input type="search" aria-label="搜索技能" placeholder="搜索技能、文书或材料，如“起诉状”“回稿”" value={query} onChange={(e) => setQuery(e.target.value)} />
          </label>}
          {/* 三个来源切来切去，下拉始终在这一处 */}
          {whose}
          </div>
        </header>
        {source ? <>
        <MethodShelf key={source} source={source} />
        </> : <>
        <p className="mc-sub lk-sub">{counts.all} 个内置的法律技能，按办什么事分类。结果都是草稿，须律师核对后使用。</p>

        <FilterChips
          label="工作类别"
          className="mc-filters"
          items={[...(["all", ...AREAS] as const).map((l) => ({ key: l, label: l === "all" ? "全部" : AREA_LABELS[l], n: counts[l] })), { key: "templates" as const, label: tplLabel.short, icon: <Icon.book /> }]}
          value={q ? null : tab}
          onChange={(k) => { setTab(k); setQuery(""); }}
        />

        {skillsNote && <div className="banner banner-orange">{skillsNote}</div>}

        {showTemplates ? (
          <div className="mc-templates">
            <FirmTemplates />
            {/* 第 72 批评分 C17：路线图不放进“我的范本”页（原“即将推出 · 个人模板”与“范本”两个概念并排，律师分不清） */}
          </div>
        ) : (
          <>
            {q && (
              <p className="mc-found" role="status">
                {found > 0 ? `找到 ${found} 个技能` : `没有找到“${q}”`}
              </p>
            )}
            {sections.map((s) => (
              <section key={s.area} className="mc-line" aria-label={s.label}>
                {/* 只看一类时类名已在上面，不再重复 */}
                {(q || tab === "all") && (
                  <h2 className="mc-line-title">
                    {s.label}
                    <span className="mc-line-n">{s.count}</span>
                  </h2>
                )}
                {(tab === "all" || q ? [{ step: "", cards: s.groups.flatMap((g) => g.cards) }] : s.groups).map((g) => (
                  <div key={g.step} className="mc-group">
                    {g.step && <h3 className="mc-stage">{g.step}</h3>}
                    <div className="mc-grid">
                      {g.cards.map((c) => (
                        // 整行可点（Y4 V-5：要么整卡可点、要么只有一个明确按钮），与首页场景行一致
                        <button key={c.id} className="mc-row" aria-label={`开始：${c.title}。得到 ${c.gets.join("、")}；需要 ${c.gives}`} onClick={() => { keepListPlace({ tab, query, top: page.current?.scrollTop ?? 0 }); nav(`/start/${c.id}`); }}>
                          <span className="mc-row-icon" aria-hidden="true">{scenarioIcon(c)}</span>
                          <span className="mc-row-title">{c.title}{sourcesOfSkill(c.skill).map((x) => <span key={x} className="mc-src" title={`需要时查${SOURCE_NAMES[x]}，每次查询前由你确认`}>{SOURCE_NAMES[x]}</span>)}</span>
                          <span className="mc-row-go" aria-hidden="true">开始 <Icon.right /></span>
                          <span className="mc-row-gets">{cardGets(c)}</span>
                          <span className="mc-row-gives">需要：{cardGives(c)}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </section>
            ))}
            {/* 自由描述：原先是页首一张整宽卡片，抢在目录前面；现在收成目录后的一行出口，搜不到时也是它 */}
            <div className={`mc-free${q && found === 0 ? " mc-free-empty" : ""}`}>
              <span className="mc-free-icon" aria-hidden="true"><Icon.sparkle /></span>
              <span className="mc-free-text">
                <strong>{q && found === 0 ? "换个说法，或者直接描述任务" : "没有合适的技能？"}</strong>
                在首页输入框写下要做的事，例如“审查这份股权转让协议，我方为受让方”，助手会选用合适的技能。
              </span>
              <button className="btn-ghost btn-sm" onClick={() => nav("/")}>去首页描述</button>
            </div>
          </>
        )}
        </>}
      </div>
    </main>
  );
}
