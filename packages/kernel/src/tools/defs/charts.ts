/** 案件图示：时间轴、关系图、证据图。 */
import { vizCaseChartTool } from "../tools/case-chart.ts";
import { vizCaseBoardTool } from "../tools/case-board.ts";
import type { ToolDef } from "../tool-def.ts";

const CHART_SOURCE_SCHEMA = { type: "object", additionalProperties: false, required: ["document", "quote"], properties: { document: { type: "string" }, page: { type: "string" }, quote: { type: "string" }, exhibit: { type: "string" } } };

export const CHART_TOOLS: readonly ToolDef[] = [
  {
    // 第 78 批 D-381：诉讼可视化（金额敞口、时间线、逐案一览、大事记与来源），内核核对来源与日期、计算合计、画成零脚本的单文件 HTML
    name: "viz.case_board",
    title: "生成诉讼可视化图表（时间线与金额敞口）",
    description:
      "把多个案件（诉讼、仲裁、执行、调解）的程序节点与金额画成一份可打印的单文件图表：管理层要点、金额敞口图（诉请与裁判 / 和解对照）、诉讼时间线（每案一条、标截至日）、逐案一览、大事记与来源，登记为本任务的草稿成果。" +
      "律师要求时间线、金额图、案件全景图、可视化，或汇报涉及 3 件以上案件时用。只交数据、不要自己写 HTML：" +
      "cases 每件写 name（案件简称）、case_no、counterparty、role（我方地位，如原告、被上诉人、申请执行人）、stage（未起诉 / 一审 / 二审 / 再审 / 仲裁 / 执行 / 调解 / 已结）、status（现状一句话）、direction（receivable 我方收款，payable 我方付款；一案有本诉反诉两个方向的拆成两条）、" +
      "amounts（元：claimed 诉请、adjudicated 裁判、settled 调解或和解、paid 已付或已收；材料没显示的不写该项，不要写 0；诉请被全部驳回的 adjudicated 写 0，驳回是结果、不是未显示）、risk（high / medium / low）、next_step（截至日之后的下一节点：date、item）、note；" +
      "events 逐个写有材料支撑的节点：date（YYYY-MM-DD，照原件落款、签署或送达日写，不用文件名里的日期；只知道年月写 YYYY-MM，图上画成一段，不得晚于 as_of）、event、kind（filing 起诉申请 / hearing 开庭 / judgment 判决裁定裁决 / settlement 调解和解 / enforcement 执行 / payment 付款收款 / preservation 保全 / other）、amount、source（document 照材料清单写文件名，page 页码，quote 该材料里的原文短句，逐字照抄、略去的写“……”，抄不到就不写——图上会加引号，系统逐条核对）。" +
      "summary 写给读者先看的结论（至多 10 条，结论加依据，不写评价性夸大用语），limits 写材料限制（如没有付款凭证、某份扫描件看不清）。" +
      "来源不是本事项材料、引文在材料里找不到、日期格式不对或晚于截至日、金额不是数字时整份不生成并逐条说明，改正后重交。返回的 stats 是系统算出的分方向合计，正文引用合计数逐字照抄。",
    sideEffect: "write_draft",
    resource: "matter_work",
    version: "1",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["title", "as_of", "cases"],
      properties: {
        title: { type: "string" },
        as_of: { type: "string" },
        subject: { type: "string" },
        audience: { type: "string", enum: ["management", "client", "internal", "court"] },
        summary: { type: "array", maxItems: 10, items: { type: "string" } },
        limits: { type: "array", maxItems: 10, items: { type: "string" } },
        cases: {
          type: "array",
          minItems: 1,
          maxItems: 40,
          items: {
            type: "object",
            additionalProperties: false,
            required: ["name", "role", "stage", "status", "direction", "events"],
            properties: {
              name: { type: "string" },
              case_no: { type: "string" },
              counterparty: { type: "string" },
              role: { type: "string" },
              stage: { type: "string", enum: ["未起诉", "一审", "二审", "再审", "仲裁", "执行", "调解", "已结"] },
              status: { type: "string" },
              direction: { type: "string", enum: ["receivable", "payable"] },
              amounts: {
                type: "object",
                additionalProperties: false,
                properties: {
                  claimed: { type: "number", minimum: 0 },
                  adjudicated: { type: "number", minimum: 0 },
                  settled: { type: "number", minimum: 0 },
                  paid: { type: "number", minimum: 0 },
                },
              },
              risk: { type: "string", enum: ["high", "medium", "low"] },
              next_step: { type: "object", additionalProperties: false, required: ["item"], properties: { date: { type: "string" }, item: { type: "string" } } },
              note: { type: "string" },
              events: {
                type: "array",
                minItems: 1,
                maxItems: 60,
                items: {
                  type: "object",
                  additionalProperties: false,
                  required: ["date", "event", "source"],
                  properties: {
                    date: { type: "string" },
                    event: { type: "string" },
                    kind: { type: "string", enum: ["filing", "hearing", "judgment", "settlement", "enforcement", "payment", "preservation", "other"] },
                    amount: { type: "number", minimum: 0 },
                    source: {
                      type: "object",
                      additionalProperties: false,
                      required: ["document"],
                      properties: { document: { type: "string" }, page: { type: "string" }, quote: { type: "string" } },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
    invoke: (p, ctx) => vizCaseBoardTool(ctx, p),
  },
  {
    name: "viz.case_chart",
    title: "画案件图示（时间轴、法律关系图、证据关系图）",
    description:
      "把一件案子画成一张能看懂的图，存成可以直接拖改的演示稿（.pptx）。chart 三选一：" +
      "timeline 时间轴（先后、隔了多久、哪些有争议；不给 events 时用事项里已整理的事实）；" +
      "relations 法律关系图（谁和谁、什么关系：合同、借款、担保、持股、代持、委托、债权转让；多方当事人、连环合同、担保链的案子用）；" +
      "proof 证据关系图（请求 → 要件 → 事实 → 证据与反证，标出缺证据的；律师在分析台列过要件的，用列好的，不用另给数据；没列过的给 claims）。" +
      "律师要求画图、时间线、关系图、可视化时用；几件案件放在一起汇报用 viz.case_board。" +
      "events（timeline 用）写 date、event、source；对方否认过的写 disputed: true；保证期间、诉讼时效、举证期限这类按规则推算出来的届满日写 reckoned: true。" +
      "要拿到庭上、给法官看的时间轴写 for_court: true：一次出两张——庭审用的（一页、至多 10 格、大字，不带有争议的标记和推算的届满日）和内部用的（全画）。" +
      "每个节点可写 court（上庭那张换成的说法，只写我方证据载明的事）或 inside: true（只在内部那张画：对我方不利的、不说明争点的）；有争议的节点不写 court 就不上庭。headline 是标题下的一行大字，例如“应付 960 万元，已付 672 万元，尚欠 288 万元”，数要在材料里有。" +
      "relations：parties 写 id、name（照材料写全称）、role（在案里是什么人：出借人、保证人、被告二……）、side（ours 我方 / theirs 对方 / third 第三方）；" +
      "relations 写 from、to（主体 id；借款从出借人指向借款人，担保从担保人指向债权人，持股从股东指向公司，转让从转让人指向受让人）、label（关系、金额、日期，至多 60 字）、" +
      "state（active 现行有效 / ended 已经结束 / disputed 双方有争议 / claimed 只有一方这样说）、source。" +
      "claims（proof 用）逐项写 side（ours 我方的请求或抗辩 / theirs 对方的）、text、elements：每个要件写 text（要证明什么）、burden（对方举证的写 them）、facts（text、date、source）、evidence 与 counter（证据、反证的来源）、gap（还缺什么）、rebut（对反证怎么答）；整项请求怎么写都站不住的（保证期间已过又没有期间内起诉的凭证），在这一项写 doubt：三十来字说明为什么，图上标红；换个写法就能站住的不写 doubt，写 rewrite：该改写成什么请求、依据哪条；分了几页的，系统在前面加一页总览，每项请求够不够各一行；图上会写明还没有经律师确认，不必先请律师确认。" +
      "proof 给合议庭或对方看的也写 for_court: true（缺口、反证、没有材料的要件、写了 doubt 的都不画，在 left_out 里逐条返回，由你告诉律师）；律师要一页的写 one_page: true。" +
      "庭审用的，source 再写 exhibit：证据目录里的编号与名称（“证据 5 微信记录”），图上写它，不写材料文件名。" +
      "source 都要写 document（材料文件名）、page、quote（材料原话）：来源不是本事项材料、原话逐字找不到、图上的金额在那份材料里没有的，整张不画并逐条说明。" +
      "只画和争点有关的：主体至多 14 个、关系至多 20 条、节点至多 42 个。用同一个 title 重新调用就是改图（新版本）。",
    sideEffect: "write_draft",
    resource: "matter_work",
    version: "2",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["chart", "title"],
      properties: {
        chart: { type: "string", enum: ["timeline", "relations", "proof"] },
        title: { type: "string" },
        as_of: { type: "string" },
        for_court: { type: "boolean" },
        one_page: { type: "boolean" },
        events: {
          type: "array",
          maxItems: 42,
          items: { type: "object", additionalProperties: false, required: ["date", "event", "source"], properties: { date: { type: "string" }, event: { type: "string" }, disputed: { type: "boolean" }, reckoned: { type: "boolean" }, court: { type: "string" }, inside: { type: "boolean" }, source: CHART_SOURCE_SCHEMA } },
        },
        headline: { type: "string" },
        parties: {
          type: "array",
          maxItems: 14,
          items: { type: "object", additionalProperties: false, required: ["id", "name", "side"], properties: { id: { type: "string" }, name: { type: "string" }, role: { type: "string" }, side: { type: "string", enum: ["ours", "theirs", "third"] } } },
        },
        relations: {
          type: "array",
          maxItems: 20,
          items: { type: "object", additionalProperties: false, required: ["from", "to", "label", "source"], properties: { from: { type: "string" }, to: { type: "string" }, label: { type: "string" }, state: { type: "string", enum: ["active", "ended", "disputed", "claimed"] }, source: CHART_SOURCE_SCHEMA } },
        },
        claims: {
          type: "array",
          maxItems: 10,
          items: {
            type: "object",
            additionalProperties: false,
            required: ["side", "text", "elements"],
            properties: {
              side: { type: "string", enum: ["ours", "theirs"] },
              text: { type: "string" },
              doubt: { type: "string" },
              rewrite: { type: "string" },
              elements: {
                type: "array",
                minItems: 1,
                maxItems: 8,
                items: {
                  type: "object",
                  additionalProperties: false,
                  required: ["text"],
                  properties: {
                    text: { type: "string" },
                    burden: { type: "string", enum: ["us", "them"] },
                    facts: { type: "array", maxItems: 12, items: { type: "object", additionalProperties: false, required: ["text", "source"], properties: { text: { type: "string" }, date: { type: "string" }, source: CHART_SOURCE_SCHEMA } } },
                    evidence: { type: "array", maxItems: 12, items: CHART_SOURCE_SCHEMA },
                    counter: { type: "array", maxItems: 8, items: CHART_SOURCE_SCHEMA },
                    gap: { type: "string" },
                    rebut: { type: "string" },
                  },
                },
              },
            },
          },
        },
      },
    },
    invoke: (p, ctx) => vizCaseChartTool(ctx, p),
  },
];
