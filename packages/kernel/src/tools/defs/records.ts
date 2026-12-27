/** 写进事项的记录：风险卡、表格、提纲、争点、规则、事实。 */
import { issuesSubmit, issuesGet, recordWriteBack } from "../tools/issues.ts";
import { riskcardsSubmit, riskcardsList, tableGet, tableFill, outlineSubmit, rulesPropose, outlineGet, factsSubmit, factsList } from "../tools/review.ts";
import type { ToolDef } from "../tool-def.ts";

export const RECORD_TOOLS: readonly ToolDef[] = [
  {
    name: "riskcards.submit",
    title: "提交风险卡",
    description:
      "把合同审查发现的问题作为结构化风险卡提交到律师的审查工作台（不要只写在正文里）。anchor_text 必须逐字摘自合同原文（与材料快照一致，含代号），便于定位与生成原生修订；basis 列法律依据（法名 + 条号，内核离线核验）。" +
      "nature 是给律师和客户看的唯一一套分级：must 必须改（无效或违法、碰到客户底线、对方不改会丢主要投入）/ should 尽量争 / negotiable 可以让；severity 只供工作台排序。谈判梯度三级：suggestion 首选（替换 anchor_text 的建议条款全文，不改则省略）→ fallback 可退让 → bottom_line 建议底线（供律师与客户商定的参考，最终由客户决定；不写“可签 / 不可签”结论）；商业条件尽量给全三级。" +
      "kind 分四类：risk 条款写了但不利（缺省）/ missing 该有的条款没有 / deviation 偏离本所或客户的审查规则 / consistency 定义、金额、日期、交叉引用前后不一致。" +
      "missing 卡：不写 anchor_text，改写 insert_after（逐字摘自建议插入位置之前那一段的原文，可省略）、suggestion（要补的条款全文），并在 searched_terms 列出查过的说法、searched_docs 列出查过的文件——内核会在材料里逐个复查，找得到的会标“可能误报”。" +
      "deviation 卡必须写 rule_ref（规则编号与要点）。rule_source 标明判断依据：law 法律强制 / firm_rule 本所或客户规则 / general 通用建议（没有规则时的意见，须律师判断）——不要把商业偏好写成法律强制。" +
      "跨文件审查：同一事项有补充协议、附件、附函的，先读全，按各文件合起来的有效约定判断；卡片挂在本合同的条款上，related 附另一份文件的逐字原文（document_version_id、quote，relation：amends 变更或补充了本条 / conflicts 与本条不一致 / refers 本条援引的内容），内核在那份文件里定位。" +
      "更正本任务已提交的某一张：写 replaces（riskcards.list 返回的 seq）并把那张卡写全，原位替换；律师已处理的不会改。",
    sideEffect: "write_draft",
    resource: "matter_work",
    version: "5",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["cards"],
      properties: {
        document_version_id: { type: "string" },
        cards: {
          type: "array",
          items: {
            type: "object",
            additionalProperties: false,
            required: ["severity", "issue"],
            properties: {
              replaces: { type: "integer", minimum: 1 },
              kind: { type: "string", enum: ["risk", "missing", "deviation", "consistency"] },
              clause_ref: { type: "string" },
              anchor_text: { type: "string" },
              insert_after: { type: "string" },
              rule_source: { type: "string", enum: ["law", "firm_rule", "general"] },
              rule_ref: { type: "string" },
              searched_terms: { type: "array", maxItems: 30, items: { type: "string" } },
              searched_docs: { type: "array", maxItems: 30, items: { type: "string" } },
              severity: { type: "string", enum: ["high", "mid", "low"] },
              category: { type: "string", enum: ["legal", "commercial", "both"] },
              issue: { type: "string" },
              basis: {
                type: "array",
                items: { type: "object", additionalProperties: false, required: ["law"], properties: { law: { type: "string" }, article: { type: "integer", minimum: 1 }, note: { type: "string" } } },
              },
              nature: { type: "string", enum: ["must", "should", "negotiable"] },
              suggestion: { type: "string" },
              fallback: { type: "string" },
              bottom_line: { type: "string" },
              needs_client_decision: { type: "boolean" },
              assumptions: { type: "string" },
              related: {
                type: "array",
                maxItems: 5,
                items: {
                  type: "object",
                  additionalProperties: false,
                  required: ["document_version_id", "quote"],
                  properties: { document_version_id: { type: "string" }, quote: { type: "string" }, relation: { type: "string", enum: ["amends", "conflicts", "refers"] } },
                },
              },
            },
          },
        },
      },
    },
    invoke: (p, ctx) => riskcardsSubmit(ctx, p),
  },
  {
    name: "riskcards.list",
    title: "读取风险卡",
    description: "读取本事项的风险卡及律师的处理结果（lawyer_status：proposed 待处理 / accepted 接受 / modified 修改后接受（lawyer_text 为律师改写的条款）/ rejected 不采纳）。写修订稿时只采用 accepted 与 modified；accepted 的卡按 chosen_level 用首选或可退让（adopted_text 即律师选用的文本）。",
    sideEffect: "read",
    resource: "matter_work",
    version: "2",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        document_version_id: { type: "string" },
        status: { type: "array", items: { type: "string", enum: ["proposed", "accepted", "modified", "rejected"] } },
        this_task_only: { type: "boolean" },
      },
    },
    invoke: (p, ctx) => riskcardsList(ctx, p),
  },
  {
    name: "table.get",
    title: "读取审阅表",
    description: "读取律师建的审阅表（表格审阅）：列（column 编号、列名、格式、填写说明）、材料（document_version_id）、每格状态。locked=true 的格子律师已核或已改，不要重填；unreadable 的材料读不出文字，不填。",
    sideEffect: "read",
    resource: "matter_work",
    version: "1",
    inputSchema: { type: "object", additionalProperties: false, required: ["table_id"], properties: { table_id: { type: "string" } } },
    invoke: (p, ctx) => tableGet(ctx, p),
  },
  {
    name: "table.fill",
    title: "填写审阅表",
    description:
      "逐格填写审阅表：每格写 document_version_id、column、value（按列格式：日期 YYYY-MM-DD 或 YYYY-MM，是否填“是 / 否”，选项列只填给定选项）与 quote（逐字摘自该材料，含代号原样，律师据此回原文核对）。" +
      "文件里确实没有的写 status=not_found（不写值）；同一份材料两处说法不一的写 status=conflict 并在 note 写明两处。律师已核、已改的格子不会被覆盖（回报 locked）；格式不对或没有引文的格子不收（回报 rejected）。",
    sideEffect: "write_draft",
    resource: "matter_work",
    version: "1",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["table_id", "cells"],
      properties: {
        table_id: { type: "string" },
        cells: {
          type: "array",
          maxItems: 400,
          items: {
            type: "object",
            additionalProperties: false,
            required: ["document_version_id", "column"],
            properties: {
              document_version_id: { type: "string" },
              column: { type: "string" },
              status: { type: "string", enum: ["found", "not_found", "conflict"] },
              value: { type: "string" },
              quote: { type: "string" },
              note: { type: "string" },
            },
          },
        },
      },
    },
    invoke: (p, ctx) => tableFill(ctx, p),
  },
  {
    name: "outline.submit",
    title: "提交论点与依据（起草前确认）",
    description:
      "文书类任务（起诉状、答辩状、代理词、上诉状、法律研究备忘录等）在起草之前调用：逐条列出拟写的论点，每条附依据（法名 + 条号 + note 写这条怎么支持该论点）与所用事实（优先引用 facts.list 里的 fact_id）；counter 写对方最可能提出的反驳或抗辩（律师据此判断论点撑不撑得住），不写我方的处理口径、待核事项或给律师的说明。每条依据可写 mode（direct 直接适用 / referral 依转介条款参照适用 / extensive 扩张解释 / analogy 类推适用，不写视为直接适用）、elements（这一条的构成要件逐项列出：element 写要件，status 写 fact 有事实（fact_ids 挂 facts.list 的 fact_id）/ to_prove 待证 / undisputed 双方无争议 / opponent_burden 对方举证）、exceptions（条文的但书、例外或“另有规定的除外”怎么处理）；主要依据都应列要件对照。" +
      "内核离线核验每条依据并附上法规库里的条文原文，交律师在任务页逐条确认（留 / 删 / 改写、去掉不用的依据）。确认之前本任务不能生成文书；确认后用 outline.get 读取确认版，只按确认版起草。再次提交会取代前一份待确认的提纲。",
    sideEffect: "write_draft",
    resource: "matter_work",
    version: "2",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["doc_kind", "arguments"],
      properties: {
        doc_kind: { type: "string" },
        title: { type: "string" },
        arguments: {
          type: "array",
          maxItems: 30,
          items: {
            type: "object",
            additionalProperties: false,
            required: ["claim"],
            properties: {
              claim: { type: "string" },
              basis: {
                type: "array",
                maxItems: 8,
                items: {
                  type: "object",
                  additionalProperties: false,
                  required: ["law"],
                  properties: {
                    law: { type: "string" },
                    article: { type: "integer", minimum: 1 },
                    note: { type: "string" },
                    // 第 61 批（D-263）：适用方式、要件—事实对照、但书与例外
                    mode: { type: "string", enum: ["direct", "referral", "extensive", "analogy"] },
                    elements: {
                      type: "array",
                      maxItems: 10,
                      items: {
                        type: "object",
                        additionalProperties: false,
                        required: ["element", "status"],
                        properties: {
                          element: { type: "string" },
                          status: { type: "string", enum: ["fact", "to_prove", "undisputed", "opponent_burden"] },
                          fact_ids: { type: "array", maxItems: 6, items: { type: "string" } },
                        },
                      },
                    },
                    exceptions: { type: "string" },
                  },
                },
              },
              facts: {
                type: "array",
                maxItems: 12,
                items: { type: "object", additionalProperties: false, properties: { fact_id: { type: "string" }, statement: { type: "string" } } },
              },
              counter: { type: "string" },
            },
          },
        },
      },
    },
    invoke: (p, ctx) => outlineSubmit(ctx, p),
  },
  {
    name: "issues.submit",
    title: "列出对方的主张与程序性事项",
    description:
      "答辩状、仲裁答辩书、代理词、质证意见起草之前调用：把对方文书里的诉讼（仲裁）请求与事实主张逐项列出来，交律师在争点页逐项决定怎么回应（承认、否认、部分承认、不知情）。程序性事项（管辖异议、时效抗辩、反诉等）由系统按程序列全，不用你列；有需要律师留意的（例如合同里有仲裁条款、最后一次付款距起诉已满三年）写进 procedural_hints。我方可以打的点写进 ours：一条一句话的抗辩理由，reason 写为什么站得住，evidence 写所依据的材料与原句；主打还是备用由律师选。" +
      "每一项写一句独立、完整的主张，不要把几个事实并成一项；事实里夹着评价的（“依约支付”“无故拖延”“恶意”），claim 只写事实本身（支付了多少、何时），评价另列一项——律师选“承认”时只认到事实；quote 逐字抄对方文书原句。你可以在 advice 里建议“deny 否认”或“unknown 不知情”，不要建议承认——应当承认的事实不写 advice，由律师定。对方主张的是我方自己做过、没做过、在场或收到的事（签订、收货、付款、收函、没有回复、我方员工说过的话）时 own_act 写 true——材料里没有记载不等于我方不知情；我方提交的书证能证实这一事实时 proved_by_our_documents 写 true：这两种情形系统不显示相应建议。" +
      "同一主张不会重复列，再次调用只补新的。返回每项的序号 no 与律师目前的决定；律师还没定的也可以先起草，那几段系统会留空。",
    sideEffect: "write_draft",
    resource: "matter_work",
    version: "3",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["doc_kind", "opponent"],
      properties: {
        doc_kind: { type: "string" },
        opponent: {
          type: "array",
          minItems: 1,
          maxItems: 60,
          items: {
            type: "object",
            additionalProperties: false,
            required: ["claim"],
            properties: {
              claim: { type: "string" },
              document_version_id: { type: "string" },
              quote: { type: "string" },
              advice: { type: "string", enum: ["deny", "unknown"] },
              reason: { type: "string" },
              own_act: { type: "boolean" },
              proved_by_our_documents: { type: "boolean" },
              evidence: {
                type: "array",
                maxItems: 12,
                items: { type: "object", additionalProperties: false, properties: { document_version_id: { type: "string" }, quote: { type: "string" }, note: { type: "string" } } },
              },
            },
          },
        },
        ours: {
          type: "array",
          maxItems: 30,
          items: {
            type: "object",
            additionalProperties: false,
            required: ["point"],
            properties: {
              point: { type: "string" },
              reason: { type: "string" },
              evidence: {
                type: "array",
                maxItems: 12,
                items: { type: "object", additionalProperties: false, properties: { document_version_id: { type: "string" }, quote: { type: "string" }, note: { type: "string" } } },
              },
            },
          },
        },
        procedural_hints: {
          type: "array",
          maxItems: 12,
          items: {
            type: "object",
            additionalProperties: false,
            required: ["key", "note"],
            properties: {
              key: { type: "string", enum: ["jurisdiction", "arb_agreement", "limitation", "counterclaim", "add_party", "appraisal", "investigate", "witness", "preservation", "arb_validity", "arbitrator"] },
              note: { type: "string" },
            },
          },
        },
      },
    },
    invoke: (p, ctx) => issuesSubmit(ctx, p),
  },
  {
    name: "issues.get",
    title: "读取律师定下的回应方式",
    description:
      "读取本事项的争点清单与律师的决定：对方主张逐项的回应方式（承认、否认、部分承认及承认到哪里、不知情、律师未定）、程序性事项提不提、法庭归纳的焦点。起草答辩类文书前读取：只按律师的决定写；“部分承认”的只承认到 scope 写明的范围；“律师未定”的项照常在对应段落段首标〖回应 N〗，系统会留出占位。",
    sideEffect: "read",
    resource: "matter_work",
    version: "1",
    inputSchema: { type: "object", additionalProperties: false, properties: {} },
    invoke: (_p, ctx) => issuesGet(ctx),
  },
  {
    name: "record.write_back",
    title: "把本次的指示、依据与理由记回事项",
    description:
      "任务结束前调用一次，把这次任务里以后还要用的四样写回事项记录——以后在这个事项里起草、修改的任务只看得到事项记录，看不到这次会话。四样都必填，某一样没有就写空数组 []，不要编。" +
      "instructions：律师对本案处理方式的要求（例如“维修迟延如实承认再解释”“不主动提时效”），lawyer_words 逐字抄律师在委托说明、填写、追问或作答里的原话，about 用几个字写明针对什么；只对这一次有效的格式、篇幅要求不写，材料里的话一律不能写。" +
      "authorities：这次文书实际采用的依据，法条写 law 与 article（系统在法规库里核过才保存，并自动取原文），外部检索到的类案写 case_no。" +
      "reasons：律师对对方第 no 项主张的回应说过理由、而争点页还没写理由的，lawyer_words 逐字抄。facts：这次新提交或新确认的事实编号（fact_id）。",
    sideEffect: "write_draft",
    resource: "matter_work",
    version: "1",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["instructions", "authorities", "reasons", "facts"],
      properties: {
        instructions: { type: "array", maxItems: 20, items: { type: "object", additionalProperties: false, required: ["lawyer_words"], properties: { lawyer_words: { type: "string" }, about: { type: "string" } } } },
        authorities: { type: "array", maxItems: 40, items: { type: "object", additionalProperties: false, properties: { law: { type: "string" }, article: { type: "integer" }, case_no: { type: "string" } } } },
        reasons: { type: "array", maxItems: 60, items: { type: "object", additionalProperties: false, required: ["no", "lawyer_words"], properties: { no: { type: "integer" }, lawyer_words: { type: "string" } } } },
        facts: { type: "array", maxItems: 500, items: { type: "string" } },
      },
    },
    invoke: (p, ctx) => recordWriteBack(ctx, p),
  },
  {
    name: "rules.propose",
    title: "起草本事项的审查要点（草稿）",
    description:
      "从本所或客户的范本（标准合同、采购标准、往来定稿）整理审查要点：每条写条款（topic）、我方标准（standard）、可退让（fallback，可省略）、不可谈（red_line，可省略），按范本原文概括，不添加范本里没有的立场。" +
      "写 red_line 的条目必须同时给 red_line_quote：范本里写明这条底线的原句，逐字照抄（含“不得 / 必须 / 不接受 / 红线”这类字眼）；给不出原句的不要写 red_line——系统会逐字核对，核对不上的不可谈不写入。" +
      "只存为草稿交律师在事项概览“审查要点”里审定；律师启用之前，任何任务都不会按它审查。同一任务再次提交取代本任务上一份草稿。",
    sideEffect: "write_draft",
    resource: "matter_work",
    version: "1",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["title", "rules"],
      properties: {
        title: { type: "string" },
        rules: {
          type: "array",
          maxItems: 40,
          items: {
            type: "object",
            additionalProperties: false,
            required: ["topic", "standard"],
            properties: { topic: { type: "string" }, standard: { type: "string" }, fallback: { type: "string" }, red_line: { type: "string" }, red_line_quote: { type: "string" } },
          },
        },
      },
    },
    invoke: (p, ctx) => rulesPropose(ctx, p),
  },
  {
    name: "outline.get",
    title: "读取律师确认的论点与依据",
    description:
      "读取本任务最新的论点提纲：status=proposed 表示律师还没确认（此时不要起草）；status=confirmed 时 confirmed_arguments 是确认版——只按它起草：律师删掉的论点不写，lawyer_edited=true 的论点按律师的写法，只引用留下的依据；lawyer_note 是律师的补充要求。",
    sideEffect: "read",
    resource: "matter_work",
    version: "1",
    inputSchema: { type: "object", additionalProperties: false, properties: {} },
    invoke: (_p, ctx) => outlineGet(ctx),
  },
  {
    name: "facts.submit",
    title: "提交事实",
    description:
      "把从材料中整理出的事实逐条提交到事实时间线（kind：claimed 材料声称 / inferred 推论 / to_confirm 待确认；不能标为已确认——由律师确认）。quote 逐字摘自 document_version_id 对应材料，occurred_on 为 YYYY-MM-DD（可只到年或月），amount_yuan 为金额（元）。提交后发现某条的日期、陈述、金额或引文写错的（律师尚未确认），带它的 fact_id 再提交一次即更正（整条按新值覆盖）。",
    sideEffect: "write_draft",
    resource: "matter_work",
    version: "2",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["facts"],
      properties: {
        facts: {
          type: "array",
          items: {
            type: "object",
            additionalProperties: false,
            required: ["statement"],
            properties: {
              statement: { type: "string" },
              // 第 61 批：更正本任务已提交、律师尚未确认的那条事实
              fact_id: { type: "string" },
              kind: { type: "string", enum: ["claimed", "inferred", "to_confirm"] },
              occurred_on: { type: "string" },
              amount_yuan: { type: "number" },
              party: { type: "string" },
              document_version_id: { type: "string" },
              quote: { type: "string" },
            },
          },
        },
      },
    },
    invoke: (p, ctx) => factsSubmit(ctx, p),
  },
  {
    name: "facts.list",
    title: "读取事实",
    description: "读取本事项的事实时间线及律师确认状态；起草文书与汇报时只把 lawyer_status=confirmed 的事实写成确定陈述。",
    sideEffect: "read",
    resource: "matter_work",
    version: "1",
    inputSchema: { type: "object", additionalProperties: false, properties: { confirmed_only: { type: "boolean" } } },
    invoke: (p, ctx) => factsList(ctx, p),
  },
];
