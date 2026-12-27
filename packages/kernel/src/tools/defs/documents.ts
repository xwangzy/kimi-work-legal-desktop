/** 读材料、出文书、改文书、遮盖。 */
import { extractParagraphs } from "@zr-legal/docx-engine";
import { DomainError } from "@zr-legal/domain";
import { redactScan } from "../tools/redact.ts";
import { materialsReadExcerpt } from "../tools/materials.ts";
import { docxApplyRevisions, docxCompare, normalizeTables, docxRenderReport, redactApply } from "../tools/docx.ts";
import { type PartNo, type PartSection, savePart, joinedSections, fileTitle, dropParts } from "../../services/draft-parts.ts";
import { docxRevise, docxAmendRevision } from "../tools/revise.ts";
import { docxEditDraft, sectionsOfDocx } from "../tools/edit-draft.ts";
import { askFirstNote } from "../../services/argument-brief.ts";
import { afterTableNote, restoreAfterTable } from "../../services/after-table.ts";
import { assertNotRewritten } from "../../services/rewrite-check.ts";
import { issueMarks, assertUndecidedMarked, noteMarks, materialsDigest } from "../tools/issues.ts";
import { assertMaterialInScope, registerToolArtifact, materialsList } from "../tools/review.ts";
import { assertOutlineSettled } from "../../services/argument-outlines.ts";
import { tidySections } from "../../services/text-tidy.ts";
import { numberRequests, dropRepeatedTitle, type DeliverableSection, scrubQualitySections, qualityScrubNote, factRefNos, isInternalDocument, type DeliverableCheck, checkDeliverable } from "../../services/deliverable-check.ts";
import { factSection, FACT_SHEET_NAME, factTableRows, unknownFactNote } from "../../services/fact-refs.ts";
import { sectionChars, shrinkCheck } from "../../services/version-shrink.ts";
import { partLengthNote, methodCapOf, asksToShorten, methodLengthNote } from "../../services/method-length.ts";
import { lengthNote, pageCountNote } from "../tools/length-note.ts";
import { styleNote } from "../../services/style-check.ts";
import { insideTalkNote } from "../../services/inside-talk.ts";
import { lostEditsNote } from "../../services/lost-edits.ts";
import { localToday } from "../../services/local-date.ts";
import { materialCaseIndex } from "../../services/case-provenance.ts";
import type { ToolDef, InvokeCtx } from "../tool-def.ts";

/** docx.revise 的一条修改（patches 与补交 amend 里同一结构）。 */
const REVISE_PATCH_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["anchor", "proposed_text"],
  properties: {
    anchor: { type: "string" },
    proposed_text: { type: "string" },
    occurrence: { type: "integer", minimum: 0 },
    paragraph_hint: { type: "string" },
    comment: { type: "string" },
    insert_after: { type: "boolean" },
    insert_after_table: { type: "boolean" },
    insert_row_after: { type: "boolean" },
    delete_row: { type: "boolean" },
  },
};

export const DOCUMENT_TOOLS: readonly ToolDef[] = [
  {
    name: "redact.scan",
    title: "直接标识符扫描",
    description: "确定性扫描身份证/手机号/银行卡/统一社会信用代码/邮箱/车牌；未覆盖类别如实列出。",
    sideEffect: "read",
    resource: "pure",
    version: "1",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["text"],
      properties: { text: { type: "string" } },
    },
    invoke: (p) => redactScan(p),
  },
  {
    name: "materials.read_excerpt",
    title: "读取材料片段",
    description: "按解析版本与字符区间/锚点读取材料文本；令牌须绑定对应事项。律师发起时勾选了材料的，只能读勾选的那几份。",
    sideEffect: "read",
    resource: "matter_materials",
    version: "1",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["parse_version_id"],
      properties: {
        parse_version_id: { type: "string" },
        char_start: { type: "integer", minimum: 0 },
        char_end: { type: "integer", minimum: 0 },
        anchor_id: { type: "string" },
      },
    },
    invoke: async (p, ctx) => materialsReadExcerpt(ctx.db, ctx.claims.mid, p, (id) => assertMaterialInScope(ctx, id), ctx.tokens),
  },
  {
    name: "docx.apply_revisions",
    title: "写入原生修订",
    description: "在 DOCX 上按锚点写入 w:ins/w:del 与批注；基线或原文 hash 不符即整体停止，不覆盖原件。",
    sideEffect: "write_draft",
    resource: "matter_documents",
    version: "1",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["document_version_id", "baseline_hash", "ops"],
      properties: {
        document_version_id: { type: "string" },
        baseline_hash: { type: "string", pattern: "^[0-9a-f]{64}$" },
        ops: {
          type: "array",
          items: {
            type: "object",
            additionalProperties: false,
            required: ["opId", "anchor", "originalHash", "newText", "author"],
            properties: {
              opId: { type: "string" },
              anchor: {
                type: "object",
                additionalProperties: false,
                required: ["originalText"],
                properties: {
                  originalText: { type: "string" },
                  occurrence: { type: "integer", minimum: 0 },
                  paragraphHint: { type: "string" },
                },
              },
              originalHash: { type: "string", pattern: "^[0-9a-f]{64}$" },
              newText: { type: "string" },
              comment: { type: "string" },
              ruleId: { type: "string" },
              riskLevel: { type: "string", enum: ["high", "mid", "low"] },
              author: { type: "string" },
            },
          },
        },
      },
    },
    invoke: async (p, ctx) => (assertMaterialInScope(ctx, p?.document_version_id), docxApplyRevisions(ctx.db, ctx.blobs, ctx.claims.mid, p)),
  },
  {
    name: "docx.compare",
    title: "整稿比对（含静默改动检出）",
    description: "基线与回稿段落级比对；未被修订标记覆盖的改动判为静默改动。",
    sideEffect: "read",
    resource: "matter_documents",
    version: "1",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["baseline_document_version_id", "current_document_version_id"],
      properties: {
        baseline_document_version_id: { type: "string" },
        current_document_version_id: { type: "string" },
      },
    },
    invoke: async (p, ctx) => (assertMaterialInScope(ctx, p?.baseline_document_version_id), assertMaterialInScope(ctx, p?.current_document_version_id), docxCompare(ctx.db, ctx.blobs, ctx.claims.mid, p, ctx.tokens && ctx.claims.mid ? (s: string) => ctx.tokens!.restore(ctx.claims.mid!, s) : undefined)),
  },
  {
    name: "docx.sanitize",
    title: "受众净化（已停用）",
    description: "已停用：清洁稿与对外版由律师在成果页逐处处理修改、签发之后导出，任务里不能生成。调用会被拒绝。",
    sideEffect: "write_draft",
    resource: "matter_documents",
    version: "1",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["document_version_id"],
      properties: { document_version_id: { type: "string" } },
    },
    invoke: async () => {
      throw new DomainError("forbidden", "清洁稿与对外版不在任务里生成：律师在成果页逐处处理完修改并签发后，由系统导出。请在最终答复里这样告诉律师，不要另想办法生成", 403);
    },
  },
  {
    name: "docx.render_report",
    title: "生成文书（DOCX）",
    description:
      "按标题与段落结构生成 Word 文书（备忘录、意见书、函件、合同、诉状），登记为本任务的草稿成果交律师审阅；导出时按事项令牌表还原代号。" +
      "文书正文里要成表的内容（合同价款表、设备清单、付款节点、证据目录、当事人或股权结构表）用该节的 table 画成 Word 表格：columns 为表头，rows 每行格数与表头相同，画在本节段落之后；表后还有正文的，另起一节、heading 写空字符串。每节至多一张表、每表 1–10 列、最多 300 行；格内写文字，数量、序号可写整数；金额按文书写法写成文字（如“1,200,000.00”），不要传带小数的数字。" +
      "格数不符或超限时整份不生成并逐条说明，改正后重交。分析用的大表（争点矩阵、尽调清单等）仍用 xlsx.render_table 作附件。" +
      "每节可写 level 表示节标题层级（缺省 1）：按中文法律文书惯例，大节用 1（“一、”），大节下的小节用 2（“（一）”），再下一层用 3（“1.”）；小标题写成单独一节并标对层级，不要都写成 1 级。" +
      "返回的 quality_check 是交付前检查（工具用语或内部编号外露、正文夹杂英文、Markdown 符号、条款编号不连续、互引指向不存在的条款、大小写金额不一致、错误条号）：issues 不为空时用 docx.edit_draft 在这份文书上逐处改正（几秒完成），不要整份重新生成；确实不需要改的在最终答复里说明理由。" +
      "长文书按节交：正文预计超过约 1,500 字的，写好一两节就先交，part 写 first（律师马上能看到，不对会叫停），接着用同一个 title 只交后面的节，part 写 next，最后一次写 last，系统合成一份并做交付前检查；已经交过的节不要重交，要改的等合成后用 docx.edit_draft，整个思路要重来的 part 写 first 从头交（按独立复核意见修改时不收）。短文书不写 part，一次交完。生成后的局部修改一律用 docx.edit_draft。" +
      "律师要求“一页纸”的汇报用 layout: one_page（宋体五号、单倍行距），同时控制字数；" +
      "本任务有待律师确认的论点提纲（outline.submit）时拒绝生成，先等律师确认。",
    sideEffect: "write_draft",
    resource: "matter_work",
    // V18 首轮 B11：节标题层级 level（v5）
    // V55 B2b：按节交付 part（v7）
    // V57 G2：按复核意见修改时不收从头重交（v8）
    version: "8",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["title", "sections"],
      properties: {
        title: { type: "string" },
        // 第 58 批：one_page 为“一页纸”汇报的紧凑版式（宋体五号、单倍行距）
        layout: { type: "string", enum: ["standard", "one_page"] },
        part: { type: "string", enum: ["first", "next", "last"] },
        sections: {
          type: "array",
          items: {
            type: "object",
            additionalProperties: false,
            required: ["heading", "paragraphs"],
            properties: {
              heading: { type: "string" },
              // V18 首轮 B11：节标题层级（1 大节“一、”，2 小节“（一）”，3 再下一层“1.”）；缺省 1
              level: { type: "integer", minimum: 1, maximum: 3 },
              paragraphs: { type: "array", items: { type: "string" } },
              // 第 32 批：节内表格（v4）；格子接受文字或整数，内核再逐行核对格数与小数
              table: {
                type: "object",
                additionalProperties: false,
                required: ["columns", "rows"],
                properties: {
                  columns: { type: "array", items: { type: "string" } },
                  rows: { type: "array", items: { type: "array", items: {} } },
                },
              },
            },
          },
        },
      },
    },
    invoke: async (p, ctx) => {
      // 起草前的论点与依据还在等律师确认时不出文书（v9.4 第 19 批 C-04）
      assertOutlineSettled(ctx.db, typeof ctx.claims.rid === "string" ? ctx.claims.rid : null);
      // 事实对照（V16 第 41 批）：内部文书正文引用了“事实 N”的，文末自动加一节对照表；对外文书不加，由交付前检查报出改成证据名称
      // 质量说明（第 42 批）：“通用辅助 · 未经本所质量验收”“草稿 · 待律师复核”不进任何交付文件——独立成段的由内核直接删掉，不靠助手自觉
      // V55 B2a：段首的〖回应 N〗标记记成段落与主张的对应；律师还没定的项由内核换成占位，不管助手写了什么
      const rid = typeof ctx.claims.rid === "string" ? ctx.claims.rid : null;
      const part = rid ? (p.part as PartNo | undefined) : undefined;
      if (rid && part) {
        const given = { title: String(p.title), sections: normalizeTables(p.sections) as PartSection[], ...(p.layout ? { layout: p.layout } : {}) };
        if (part !== "last") {
          const v = savePart(ctx.db, rid, String(ctx.claims.aid ?? ""), given, part);
          return { saved_sections: v.sections.length, ...askFirstNote(ctx.db, rid), note: `已收到《${v.title}》前 ${v.sections.length} 节，律师现在就能看。${partLengthNote(methodCapOf(ctx.db, rid)?.cap ?? null, v.title, v.sections)}接着用同一个 title 只交后面的节；写完的那次 part 写 last。` };
        }
        p = { ...p, sections: joinedSections(ctx.db, rid, given.title, part, given.sections) };
      }
      if (Array.isArray(p.sections)) p = { ...p, sections: numberRequests(dropRepeatedTitle(String(p.title ?? ""), p.sections)) };
      const tail = rid && Array.isArray(p.sections) ? restoreAfterTable({ db: ctx.db, blobs: ctx.blobs }, rid, fileTitle(p.title), p.sections as DeliverableSection[]) : null;
      if (tail) p = { ...p, sections: tail.sections };
      const marks = issueMarks(ctx, p);
      if (marks) {
        assertUndecidedMarked(ctx, marks, String(p.title ?? ""));
        p = { ...p, sections: marks.sections };
      }
      if (Array.isArray(p.sections)) p = { ...p, sections: tidySections(p.sections as DeliverableSection[]) };
      const scrubbed = Array.isArray(p.sections) ? scrubQualitySections(p.sections as DeliverableSection[]) : { sections: p.sections, removed: 0 };
      if (scrubbed.removed > 0) p = { ...p, sections: scrubbed.sections };
      const facts = ctx.claims.rid && ctx.claims.mid ? factSectionFor(ctx, p) : null;
      if (facts?.section) p = { ...p, sections: [...p.sections, facts.section] };
      if (rid && Array.isArray(p.sections)) assertNotRewritten({ db: ctx.db, blobs: ctx.blobs }, rid, fileTitle(p.title), p.sections);
      const r = docxRenderReport(ctx.blobs, p, ctx.claims.mid);
      const auto_cleaned = qualityScrubNote(scrubbed.removed);
      // 交付前检查（第 35 批）：工具用语与内部编号外露、夹杂英文、条款编号与互引、大小写金额、错误条号——随结果交回助手当场改正
      const quality_check = deliverableQualityFor(ctx, p, r.storage_uri);
      // 任务内调用（Agent 经本机端点）：登记为草稿成果，律师在执行态与交付件页可见
      if (!ctx.claims.rid) return { ...r, ...(quality_check ? { quality_check } : {}), ...(auto_cleaned ? { auto_cleaned } : {}) };
      const title = fileTitle(p.title);
      const textChars = sectionChars(p.sections);
      const reg = registerToolArtifact(ctx, { kind: "agent_report", filename: `${title}.docx`, sha256: r.sha256, storage_uri: r.storage_uri, manifest: { tool: "docx.render_report", sections: Array.isArray(p.sections) ? p.sections.length : 0, tables: Array.isArray(p.sections) ? p.sections.filter((s: any) => s?.table).length : 0, text_chars: textChars, ...(facts?.section ? { fact_section: "auto" } : {}) } });
      dropParts(ctx.db, ctx.claims.rid, String(p.title));
      const issue_marks = marks ? noteMarks(ctx, marks, reg.artifact_version_id, String(p.title ?? "")) : null;
      // 版本缩水检查（第 35 批）：同一任务里重出的同名文书比上一版明显变短，提示助手核对是否漏了内容
      const cap = methodCapOf(ctx.db, rid)?.cap ?? null;
      const tooLong = asksToShorten(ctx.db, rid, reg.filename) ? methodLengthNote(cap, title, p.sections) : null;
      const shrink = reg.reused ? null : shrinkCheck(ctx.db, ctx.claims.rid, "agent_report", reg.filename, reg.artifact_version_id, textChars, cap);
      let texts: string[] | null = null;
      const written = (): string[] => (texts ??= extractParagraphs(ctx.blobs.read(r.storage_uri)).map((x) => x.text));
      return { ...r, ...reg, ...afterTableNote(tail?.moved ?? []), ...askFirstNote(ctx.db, rid), ...(tooLong ? { length: tooLong } : lengthNote(ctx, reg.artifact_version_id)), ...(await pageCountNote(ctx, reg.artifact_version_id)), ...styleNote(ctx.db, rid, written), ...insideTalkNote(reg.filename, written), ...(reg.reused ? {} : lostEditsNote(ctx, reg.artifact_version_id, "用 docx.edit_draft")), ...(quality_check ? { quality_check } : {}), ...(auto_cleaned ? { auto_cleaned } : {}), ...(shrink ? { shrink } : {}), ...(facts?.note ? { fact_table: facts.note } : {}), ...(issue_marks ? { issue_marks } : {}) };
    },
  },
  {
    name: "docx.revise",
    title: "在原件上修订（修订稿）",
    description:
      "按律师意见修改已上传的 Word 原件：每处给出要改的原文（anchor，逐字照抄材料原文、同一段落之内）与新文字（proposed_text，空串为删除；insert_after=true 为在该段之后插入新段落），" +
      "表格相关：insert_after_table=true 把新段落插在整张表格之后（“在第 6.1 款及其后表格之后新增一款”：anchor 写表格前紧挨着的那一段、或表格里任一格的原文，新款沿用表格前那一段的格式与自动编号）；insert_row_after=true 在 anchor 所在的表格行之后新增一行（proposed_text 各格用“｜”分隔，纵向合并的格子留空或不写；整行以修订痕迹显示）；delete_row=true 删除 anchor 所在的整行（proposed_text 为空串）。这四种落位一条修改只用一种。" +
      "表格里的格子：anchor 只写这一格的原文，paragraph_hint 写“行名｜列名”（如“定金｜比例”），行名、列名照原件写。" +
      "在原件副本上生成带修订痕迹的修订稿（保留原版式、编号、表格；内部稿），并由系统按实际写入的修改生成《修改对照表》（逐段修改前、修改后与理由），登记为本任务草稿成果；原件不变。清洁稿与发给对方的版本不在这里出：律师在成果页逐处处理并签发后由系统导出。" +
      "直接正式提交：写入后返回 changes（每个改到的段落改前与改后的整段文字），逐段读一遍。任一处找不到或有歧义时整体不写，逐条返回原因（index 是第几条，从 1 起）。" +
      "补交：内核记着本任务对这份原件上一次提交的完整清单（试写、被退回、已写入都算），更正时不要重发全部修改，只写 amend——replace 按 index 换掉几条、remove 去掉几条、add 在末尾加几条（amend: {} 即照上一次清单原样提交）；给了 amend 就不给 patches。只改几条的也可以用 docx.amend_revision（参数平铺，不带 patches）。内核合成新的完整清单后从原件重新生成，已写入过的生成新版本、旧版本保留。" +
      "dry_run=true 只试写、不生成文件（清单特别大或律师要先看预览时用），试写后正式写入用 amend: {}。" +
      "修订稿只在最新一版上改（第 76 批）：写成之后再改一律用 amend；每写一次，修订稿与修改对照表各多一版，要更正的攒齐了一次补交；清单与最新一版相同的不重出（status=unchanged）；同一处修改在同一段里写入后只能再改写一次，再改的不写入（held）；出修订稿那一段最后几分钟不再出新版本（status=wrap_up），把 not_written 列进最终答复。" +
      "页眉、页脚里的文字（材料正文里看不到，试写结果的 header_footer_text 会列出）也能改：该条 paragraph_hint 写“页眉”或“页脚”，anchor 照抄 header_footer_text 里的原文；页眉页脚不加批注，修改理由写在最终答复里。" +
      "comment 对方也会看到：只写对方看了也没关系的理由，写了底线、退让、待客户确认、对我方有利不利的不写入，退回来改。",
    sideEffect: "write_draft",
    resource: "matter_documents",
    version: "2",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["document_version_id"],
      properties: {
        document_version_id: { type: "string" },
        dry_run: { type: "boolean" },
        patches: { type: "array", items: REVISE_PATCH_SCHEMA },
        amend: {
          type: "object",
          additionalProperties: false,
          properties: {
            replace: {
              type: "array",
              items: { type: "object", additionalProperties: false, required: ["index", "patch"], properties: { index: { type: "integer", minimum: 1 }, patch: REVISE_PATCH_SCHEMA } },
            },
            remove: { type: "array", items: { type: "integer", minimum: 1 } },
            add: { type: "array", items: REVISE_PATCH_SCHEMA },
          },
        },
      },
    },
    invoke: async (p, ctx) => (assertMaterialInScope(ctx, p?.document_version_id), docxRevise(ctx, p)),
  },
  {
    // 第 76 批 L 第二轮真实回归：压缩上下文之后，主代理对 docx.revise 连发空 patches（思考里写着“改用 amend”），41 次没有一次改过来；
    // 子代理（新上下文）第一次就用 amend 写成。补交单设一个工具名、参数平铺，让陷在同一调用里的模型换一个调用重新写参数。
    name: "docx.amend_revision",
    title: "补交修订（只改几条）",
    description:
      "本任务已经用 docx.revise 对这份原件提交过修改清单（写成修订稿、试写或被退回都算）之后，要更正、去掉或补加几条时用本工具：只写这次要动的几条，其余各条内核记着，不用重发。" +
      "replace 按序号换掉几条：[{index, patch}]，index 是上一次清单里的第几条（从 1 起，以最近一次返回的清单为准），patch 与 docx.revise 的 patches 每条同一写法（anchor 逐字照抄原件原文、proposed_text、comment 等）；" +
      "remove 写要去掉的序号；add 在清单末尾加新的修改（同 patches 每条的写法）。三项至少写一项，同一条不要既换又删。" +
      "内核在上一次清单上合成新的完整清单，从原件重新生成：已写成过修订稿的出新版本（修订稿与修改对照表，旧版本保留），返回与 docx.revise 相同（changes 改后整段、amend 统计、dropped / retargeted、held、wrap_up），逐段读一遍。" +
      "要更正的攒齐了一次补交。试写过、要照试写的清单原样正式写入的，用 docx.revise 写 amend: {}。",
    sideEffect: "write_draft",
    resource: "matter_documents",
    version: "1",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["document_version_id"],
      properties: {
        document_version_id: { type: "string" },
        replace: {
          type: "array",
          items: { type: "object", additionalProperties: false, required: ["index", "patch"], properties: { index: { type: "integer", minimum: 1 }, patch: REVISE_PATCH_SCHEMA } },
        },
        remove: { type: "array", items: { type: "integer", minimum: 1 } },
        add: { type: "array", items: REVISE_PATCH_SCHEMA },
      },
    },
    invoke: async (p, ctx) => (assertMaterialInScope(ctx, p?.document_version_id), docxAmendRevision(ctx, p)),
  },
  {
    // 第 35 批真实走查 N1：自查改两个词要整份重出约 1 万字的协议（一次 2～6 分钟），5 次重出用完工作时限
    name: "docx.edit_draft",
    title: "修改本任务的文书草稿",
    description:
      "在本任务里你已用 docx.render_report 生成的 Word 文书上逐处修改（交付前检查报出的问题、自查发现的措辞、条号、金额、遗漏的款项等），几秒完成，登记为同名文书的新版本（旧版本保留）：" +
      "artifact_version_id 写 docx.render_report（或上一次本工具）返回的编号；每处给出要改的原文（anchor，逐字照抄这份文书里的文字、同一段落之内）与新文字（proposed_text，空串为删除；insert_after=true 为在该段之后插入新段落，按换行分段；新段落的样式用 style 写：body 正文，heading1/heading2/heading3 为第一行作一、二、三级标题、其余各行正文——不写时插在标题之后的按正文，插在正文之后的沿用锚点段落；新增一节或一个问题的，锚点选它在文中应在位置的前一段（按条号、问题序号排好），不要都插到文末）。" +
      "只改要改的地方，不要为改几处整份重新生成；整体结构要变（增删多条、重排章节）才用 docx.render_report 重出。律师上传的材料不能用本工具，用 docx.revise。" +
      "同一段文字在文书里出现几处（如同一金额既在某一格、又在另一格的算式里）：occurrence 写全文第几处（按先后，含表格格子，从 1 起），或 paragraph_hint 写位置（正文写条款号或该段独有的文字，表格格子写“行名｜列名”）；给了位置提示的，即使全文只有一处也要与提示相符才写。" +
      "能定位的各处先写入（status=partial），找不到或有歧义的逐条退回：conflicts 每条的 patch_no 是你提交的 patches 中的第几处（从 1 起，按提交顺序），anchor 是那一处的原文，有歧义的列出各处的位置与上下文（matches）；applied_patch_nos 是已写入的几处。改正后用新编号只重交退回的几处；dry_run=true 试写返回同样的逐条明细。改好后返回新版本的交付前检查 quality_check。",
    sideEffect: "write_draft",
    resource: "matter_work",
    version: "3",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["artifact_version_id", "patches"],
      properties: {
        artifact_version_id: { type: "string" },
        dry_run: { type: "boolean" },
        patches: {
          type: "array",
          items: {
            type: "object",
            additionalProperties: false,
            required: ["anchor", "proposed_text"],
            properties: {
              anchor: { type: "string" },
              proposed_text: { type: "string" },
              // 下限留 0：写 0 的由工具退回并说明“从 1 起、按全文先后”，比参数校验报“小于下限”更能让模型改对
              occurrence: { type: "integer", minimum: 0 },
              paragraph_hint: { type: "string" },
              insert_after: { type: "boolean" },
              // 第 58 批（D-242）：插入的新段落用什么样式；不给时插在标题之后按正文、插在正文之后沿用锚点段落
              style: { type: "string", enum: ["body", "heading1", "heading2", "heading3"] },
            },
          },
        },
      },
    },
    invoke: async (p, ctx) => {
      const r = { ...docxEditDraft(ctx, p) };
      const paged = "artifact_version_id" in r ? await pageCountNote(ctx, String(r.artifact_version_id)) : {};
      if (r.status !== "applied") return { ...r, ...paged };
      // 改后对新版本重做交付前检查（节结构按文书引擎的标题样式还原）
      const row = ctx.db.get<{ storage_uri: string }>(`SELECT storage_uri FROM artifact_versions WHERE artifact_version_id = ?`, [r.artifact_version_id]);
      const quality_check = row ? deliverableQualityFor(ctx, sectionsOfDocx(ctx.blobs.read(row.storage_uri)), row.storage_uri) : null;
      return { ...r, ...paged, ...(quality_check ? { quality_check } : {}) };
    },
  },
  {
    name: "redact.apply",
    title: "生成脱敏件与脱敏报告",
    description: "按确定性扫描结果遮盖直接标识符，产出脱敏件（不留修订痕迹）与替换统计；未覆盖类别如实声明。",
    sideEffect: "write_draft",
    resource: "matter_documents",
    version: "1",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["document_version_id"],
      properties: { document_version_id: { type: "string" } },
    },
    invoke: async (p, ctx) => (assertMaterialInScope(ctx, p?.document_version_id), redactApply(ctx.db, ctx.blobs, ctx.claims.mid, p)),
  },
  {
    name: "materials.digest",
    title: "逐份材料要点",
    description: "批量取材料要点：每份给出材料种类、一句话说明、带原文摘句的要点。没读过的由系统逐份读（约 40 份一批），到时间先交回读完的，其余在 pending 里再调一次。材料多于 5 份时先用它通读，再对关键处用 materials.read_excerpt 看原文。",
    sideEffect: "read",
    resource: "matter_materials",
    version: "1",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["document_version_ids"],
      properties: { document_version_ids: { type: "array", minItems: 1, maxItems: 40, items: { type: "string", minLength: 1, maxLength: 80 } } },
    },
    invoke: (p, ctx) => materialsDigest(ctx, p, (docId) => assertMaterialInScope(ctx, docId)),
  },
  {
    name: "materials.list",
    title: "材料目录",
    description:
      "列出本任务的材料：快照序号、解析版本、字数、页数与识别质量（partial/unreadable 表示有页未能识别，须在结论中写明哪几页没有读到，全部读到的不必说明）；律师发起时勾选了材料的，本事项里没勾的只列文件名（not_provided），不能读取；" +
      "另带系统按规则比出的金额不一致：amount_conflicts（这份材料里大写与小写金额对不上）、cross_material_conflicts（不同材料对同一天的付款写了不同金额），有的要列进交付件的矛盾或缺口、请律师核对原件。" +
      "这些是系统内部字段，交付件里用“序号”“能否读清”等律师的说法，不照抄字段名和取值。",
    sideEffect: "read",
    resource: "matter_materials",
    version: "1",
    inputSchema: { type: "object", additionalProperties: false, properties: {} },
    invoke: (_p, ctx) => materialsList(ctx),
  },
];

/** 内部文书引用了“事实 N”时文末要加的那一节（助手已写了同名节的不加）；对外文书与没有引用的返回 null。 */
function factSectionFor(ctx: InvokeCtx, p: { title?: unknown; sections?: unknown }): { section: ReturnType<typeof factSection> | null; note: string } | null {
  try {
    const sections = Array.isArray(p.sections) ? (p.sections as { heading?: unknown; paragraphs?: unknown; table?: { columns?: unknown[]; rows?: unknown[][] } }[]) : [];
    const text = sections
      .map((s) => [String(s?.heading ?? ""), ...(Array.isArray(s?.paragraphs) ? s.paragraphs.map(String) : []), ...(Array.isArray(s?.table?.rows) ? s.table!.rows!.map((r) => (Array.isArray(r) ? r.map((c) => String(c ?? "")).join("｜") : "")) : [])].join("\n"))
      .join("\n");
    const nos = factRefNos(text);
    if (nos.length === 0 || !isInternalDocument(String(p.title ?? ""))) return null;
    if (sections.some((s) => String(s?.heading ?? "").trim() === FACT_SHEET_NAME)) return { section: null, note: `文书里已有你写的“${FACT_SHEET_NAME}”一节，系统没有另加；请核对它列全了正文引用的 ${nos.length} 个事实序号` };
    const t = factTableRows({ db: ctx.db, tokens: ctx.tokens }, ctx.claims.mid!, nos);
    // 引用的序号在事实清单里一个都对不上：不附空的对照，只告诉助手改正引用
    if (t.rows.length === 0) return { section: null, note: unknownFactNote(t.unknown) };
    return { section: factSection(t.rows, t.omitted), note: `正文引用了 ${nos.length} 个事实序号，系统已在文末自动加了一节“${FACT_SHEET_NAME}”（序号、事实陈述、发生日期、来源材料、是否已确认），读者离开产品也能对上——不要再手工写一节；之后用 docx.edit_draft 改文书时这一节会随引用自动更新${t.unknown.length > 0 ? `。${unknownFactNote(t.unknown)}` : ""}` };
  } catch {
    return null;
  }
}

/**
 * 文书的交付前检查（第 35 批）：法条按事项的分析截止日（缺省今天）离线核验；检查本身出错不影响文书生成（返回 null）。
 */
function deliverableQualityFor(ctx: InvokeCtx, p: { title?: unknown; sections?: unknown }, storageUri: string): DeliverableCheck | null {
  try {
    const kd = ctx.claims.mid ? ctx.db.get<{ key_dates: string | null }>(`SELECT key_dates FROM matters WHERE matter_id = ?`, [ctx.claims.mid])?.key_dates : null;
    let asOf = localToday();
    try {
      const v = kd ? JSON.parse(kd)?.analysis_as_of : null;
      if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v)) asOf = v;
    } catch {}
    const sections = Array.isArray(p.sections) ? (p.sections as any[]) : [];
    // V32：律师作为材料导入了官方文本的规范，库外也照常写条号（交付前检查不报“库外不写条号”）
    const materialTitles = ctx.claims.mid ? ctx.db.all<{ filename: string }>(`SELECT filename FROM document_versions WHERE matter_id = ? AND quarantined_at IS NULL`, [ctx.claims.mid]).map((r) => r.filename) : [];
    // 第 61 批（D-258）：案号对本事项材料溯源
    const caseIndex = ctx.claims?.mid ? materialCaseIndex(ctx.db, ctx.claims.mid, ctx.claims.rid ?? null) : undefined;
    return checkDeliverable(String(p.title ?? ""), sections, { lawdb: ctx.lawdb, asOf, docx: ctx.blobs.read(storageUri), materialTitles, ...(caseIndex ? { caseIndex } : {}) });
  } catch {
    return null;
  }
}
