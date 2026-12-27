/** 查法条、核引用。 */
import { lawGetVersion, lawSearch, lawGetArticle } from "../tools/law.ts";
import { citationsVerify } from "../tools/citations.ts";
import { materialCaseIndex, caseExternalOnly, caseSource } from "../../services/case-provenance.ts";
import { externalLawLookup, externalLawSource } from "../../services/external-laws.ts";
import { intToCn } from "../tools/cn-numerals.ts";
import { type ToolDef, dateSchema } from "../tool-def.ts";

export const LAW_TOOLS: readonly ToolDef[] = [
  {
    name: "law.get_version",
    title: "法规版本查询",
    description: "按法名与适用时点返回适用版本（现行与历史适用分开）；注册库没有的法源如实返回 found=false，不伪造。",
    sideEffect: "read",
    resource: "lawdb",
    version: "1",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["law", "as_of"],
      properties: { law: { type: "string" }, as_of: dateSchema, topic: { type: "string" } },
    },
    invoke: (p, ctx) => lawGetVersion(ctx.lawdb, p),
  },
  {
    name: "law.search",
    title: "法规检索（注册库内）",
    description: "在本所法规库内检索：按法名或简称找法规版本（results），并在已收录的条文里找相关的条（articles：法名、条号、片段；如“竞业限制”“违法解除 赔偿金”“劳动合同法 严重违反规章制度”；刑法可以直接按罪名找，如“职务侵占罪”）。点名了一部法的，先列那部法里的，再列相关的司法解释——片段对题的司法解释要一并看，它常常写着法律没写的那一步。as_of（YYYY-MM-DD）给了就只找该时点施行的版本（含后来已废止或修改的），不给是现行版本；分析过去某日的事项（尽调基准日、行为发生日）按那一天查。要引用的条再用 law.get_article 取原文。",
    sideEffect: "read",
    resource: "lawdb",
    version: "2",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["query"],
      properties: { query: { type: "string" }, as_of: dateSchema },
    },
    invoke: (p, ctx) => lawSearch(ctx.lawdb, p),
  },
  {
    name: "law.get_article",
    title: "取条文原文",
    description:
      "按法名（或简称）、条号与适用时点取法规库内该条原文，版本选择与 law.get_version 一致。article 可写 585、“第五百八十五条”或“第二百一十九条之一”；主条后面另有“之一”“之二”的，在 sub_articles 里一并给出。行为发生在过去的，as_of 写行为发生日；法名里写了版本（“公司法（2018年修正）”）又没给 as_of 的，取那一版。库外法源、该时点无适用版本、条号不存在或正文未采集时返回 found=false，不提供任何文本——不得凭记忆补写条文。reliability=demo_seed 为演示数据，不得作为正式引用。本工具只给原文，不判断是否支持结论。",
    sideEffect: "read",
    resource: "lawdb",
    version: "1",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["law", "article"],
      properties: {
        law: { type: "string" },
        article: { oneOf: [{ type: "integer", minimum: 1 }, { type: "string" }] },
        as_of: dateSchema,
      },
    },
    invoke: (p, ctx) => lawGetArticle(ctx.lawdb, p),
  },
  {
    name: "citations.verify",
    title: "引用核验",
    description: "抽取文本中的法条引用并做四态核验（来源已核/版本已核/支持待判；无法核实则拦截并可见），支持改引建议。",
    sideEffect: "read",
    resource: "lawdb",
    version: "1",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["as_of"],
      properties: {
        text: { type: "string" },
        citations: {
          type: "array",
          items: {
            type: "object",
            additionalProperties: false,
            required: ["law", "article"],
            properties: { law: { type: "string" }, article: { type: "integer" } },
          },
        },
        as_of: dateSchema,
        topic_hint: { type: "string" },
      },
    },
    // 给助手的口径说明（第 35 批真实走查 R3：助手把“支持待判”读成“核验未通过”，劳动争议意见书准备把结论全部降为“初步”）
    invoke: (p, ctx) => {
      const r0 = citationsVerify(ctx.lawdb, p);
      // 第 61 批（D-258）：案号对本事项材料溯源——材料里有的写明见哪份；没有的告诉助手不要用
      let r = r0;
      const mid = ctx.claims?.mid;
      if (mid && r0.verdicts.some((v) => v.kind === "case")) {
        try {
          const idx = materialCaseIndex(ctx.db, mid, ctx.claims?.rid ?? null);
          r = { ...r0, verdicts: r0.verdicts.map((v) => (v.kind !== "case" ? v : { ...v, material_source: caseExternalOnly(v.raw, idx) ? `${caseSource(v.raw, idx)}：只有检索要旨，没有判决原文——可以写案号并概括，不加引号，写明来源库与查询日` : (caseSource(v.raw, idx) ?? "本事项材料和外部检索记录里都没有这个案号：不要引用，或请律师补充这份裁判文书") })) };
        } catch {
          r = r0;
        }
      }
      // V57（D-692）：本机没收录、但本事项从专业数据库取回过的法条，把原文一并给助手
      if (mid && r.verdicts.some((v) => v.kind === "statute" && v.reasons.some((x) => x.startsWith("unknown_source:")))) {
        const find = externalLawLookup(ctx.db, mid);
        r = {
          ...r,
          verdicts: r.verdicts.map((v) => {
            const x = v.article !== null && v.reasons.some((y) => y.startsWith("unknown_source:")) ? find(v.law_input, `第${intToCn(v.article)}条`, p.as_of) : null;
            if (!x) return v;
            return x.found
              ? { ...v, suggestion: "专业数据库已取回这一条：照 external_text 引用，写明来源库与查询日", external_text: x.body, external_source: `《${x.law_name}》${x.article}（${externalLawSource(x)}；${x.effect ?? "时效性未注明"}${x.effective ? `，${x.effective} 起施行` : ""}）` }
              : { ...v, suggestion: `专业数据库里也没有查到这一条（${externalLawSource(x)}）：条号或法规名称可能写错了，查不准的删去条号` };
          }),
        };
      }
      return {
        ...r,
        note: "support_pending（支持待判）是正常结果：条文存在、适用版本现行有效，来源与版本已核；是否支持你的论点由你读 law.get_article 的原文判断后写明，不是核验失败。intercepted（拦截）表示没有核过：reasons 以 unknown_source: 开头的是法规库未收录这部法规（不是条文不存在，写“法规库未收录”，须律师查官方文本）；其余（条号超出、已改号、该时点无有效版本）不得照引，renumbered 时按 suggestion 改引；unverified_offline 是案号等无法离线核验的引用",
      };
    },
  },
];
