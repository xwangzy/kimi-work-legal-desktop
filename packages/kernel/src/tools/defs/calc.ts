/** 利息、欠款、期限、劳动补偿、诉讼费等计算，以及证据规则核对。 */
import { calcAnnualLeave, calcLabor } from "../tools/labor.ts";
import { calcLeaveDays, calcPartMonth } from "../tools/labor-days.ts";
import { calcOvertime } from "../tools/labor-overtime.ts";
import { calcCourtFee } from "../tools/court-fee.ts";
import { calcLitigationBudgetTool } from "../tools/litigation-budget.ts";
import { calcInterest } from "../tools/calc.ts";
import { calcLedgerTool } from "../tools/ledger-table.ts";
import { PROCEDURAL_PERIOD_TYPES, calcDeadline } from "../tools/deadline.ts";
import { EVIDENCE_KINDS, evidenceRulesCheck } from "../tools/evidence-rules.ts";
import { dateSchema, type ToolDef } from "../tool-def.ts";

/** calc.ledger 的利率口径（顶层与各笔债务共用）。 */
const LEDGER_RATE_SCHEMA = {
  oneOf: [
    { type: "object", additionalProperties: false, required: ["kind", "per_10k"], properties: { kind: { const: "daily" }, per_10k: { type: "number", exclusiveMinimum: 0, maximum: 100 } } },
    { type: "object", additionalProperties: false, required: ["kind", "annual_pct"], properties: { kind: { const: "fixed" }, annual_pct: { type: "number", exclusiveMinimum: 0, maximum: 100 } } },
    { type: "object", additionalProperties: false, required: ["kind", "plus_bp"], properties: { kind: { const: "lpr_plus" }, lpr_term: { const: "1Y" }, plus_bp: { type: "number" } } },
    { type: "object", additionalProperties: false, required: ["kind", "multiple"], properties: { kind: { const: "lpr_times" }, lpr_term: { const: "1Y" }, multiple: { type: "number", exclusiveMinimum: 0, maximum: 4 } } },
    { type: "object", additionalProperties: false, required: ["kind"], properties: { kind: { const: "none" } } },
  ],
};
/** calc.labor 加班费的一个月（第 58 批）：小时照考勤原样逐月抄，基数由调用方声明。 */
const OVERTIME_MONTH_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["month", "base_yuan"],
  properties: {
    month: { type: "string", pattern: "^\\d{4}-(0[1-9]|1[0-2])$" },
    workday_hours: { type: "number", minimum: 0, maximum: 400 },
    restday_hours: { type: "number", minimum: 0, maximum: 400 },
    holiday_hours: { type: "number", minimum: 0, maximum: 400 },
    base_yuan: { type: "number", exclusiveMinimum: 0 },
    paid_yuan: { type: "number", minimum: 0 },
    note: { type: "string" },
  },
};
/** calc.ledger 的待核日期区间（第 58 批）：只知道最早、最晚的付款日或起算日。 */
const LEDGER_DATE_RANGE_SCHEMA = { type: "object", additionalProperties: false, required: ["earliest", "latest"], properties: { earliest: dateSchema, latest: dateSchema, note: { type: "string" } } };

export const CALC_TOOLS: readonly ToolDef[] = [
  {
    name: "calc.interest",
    title: "利息计算（LPR 分段）",
    description:
      "确定性利息计算：分段保存起止日、日数、利率、年日数与舍入假设。rate 三种：fixed 固定年利率；lpr_plus 一年期 LPR 加基点；lpr_times 一年期 LPR 的倍数（如逾期付款违约金按 LPR 上浮 30%～50% 写 1.3～1.5，民间借贷保护上限四倍写 4）。warnings 非空时须原样告知律师。",
    sideEffect: "read",
    resource: "pure",
    version: "2",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["principal_yuan", "start_date", "end_date", "rate"],
      properties: {
        principal_yuan: { type: "number", minimum: 0 },
        start_date: dateSchema,
        end_date: dateSchema,
        year_days: { type: "integer", enum: [360, 365] },
        rate: {
          oneOf: [
            {
              type: "object",
              additionalProperties: false,
              required: ["kind", "annual_pct"],
              properties: { kind: { const: "fixed" }, annual_pct: { type: "number" } },
            },
            {
              type: "object",
              additionalProperties: false,
              required: ["kind", "lpr_term", "plus_bp"],
              properties: { kind: { const: "lpr_plus" }, lpr_term: { const: "1Y" }, plus_bp: { type: "number" } },
            },
            {
              type: "object",
              additionalProperties: false,
              required: ["kind", "lpr_term", "multiple"],
              properties: { kind: { const: "lpr_times" }, lpr_term: { const: "1Y" }, multiple: { type: "number", exclusiveMinimum: 0, maximum: 4 } },
            },
          ],
        },
      },
    },
    invoke: (p) => calcInterest(p),
  },
  {
    // 第 57 批（D-228）：第 56 批十三卡真实验收里的金额错误都出在“段与段之间”——抵充、余额、各口径合计由模型心算后手敲进表格
    name: "calc.ledger",
    title: "债权台账（分段计息、还款抵充、汇总）",
    description:
      "一次算完一笔或几笔欠款到某日为止的全部金额：本金随每笔付款变动自动分段计息或计违约金，每笔付款按抵充顺序逐笔冲抵，给出本金余额、已冲与未付的利息、违约金、费用和未清偿合计；你只给事实与口径，不做任何加减乘除，也不用自己分段（每笔款项只在自己的基数或利率变化时分段）。每个口径的 premise 写这个口径成立的前提（一句话），表里汇总页会单列一行“口径前提”——表是工具算出来的，之后不能逐格改，前提要在调用时写全。" +
      "scenarios 里每个口径独立计算（最多 4 个，有争议的口径各写一个并列）：as_of 暂计截止日（含当日，不要自己加一天）；debts 每笔款项写 label、amount_yuan，起算写 due_date（最后履行日，系统自次日起算）或 accrue_from（起算日，含当日）二选一，计到某日为止的写 accrue_to（含当日，如逾期交货的违约金主位计到实际交付日；对方可能主张交付当日不计的，另设一个口径计到前一日）。" +
      "kind：principal（缺省，本金；按 rate 计得的是利息还是违约金用 accrual 写明——逾期付款违约金写 accrual: penalty，借款利息、资金占用费写 interest，可在口径上统一写）；penalty 是违约金的计算基数（如逾期交付货物的价款、迟延履行部分的价款），amount_yuan 填实际基数，基数本身不计入欠款合计、不参与抵充，只计出违约金；" +
      "penalty_fixed 是数额已经确定的违约金；interest 是数额已经确定的利息；cost 是实现债权的费用或应由对方负担的诉讼费。cap_yuan 写在口径上是利息或违约金的总上限，写在某一笔上是这一笔的上限（各部分分别适用上限时逐笔写）。" +
      "payments 逐笔写 date、amount_yuan；付款日或起算日只知道区间的，改写 date_range / due_date_range / accrue_from_range { earliest, latest }，系统按最早、最晚各算一个口径并列，并标出哪几段依赖待核日期——不要因为一个日期不明就放弃其他确定的期间。" +
      "rate 写 daily（per_10k：日万分之五写 5）、fixed（annual_pct）、lpr_plus（plus_bp）或 lpr_times（multiple）。" +
      "allocation 抵充顺序：cost_interest_principal（缺省，费用 → 利息 → 本金，没有约定时民法典第五百六十一条的顺序）、principal_only（付款只冲本金，利息、违约金另行全额计——双方对账确认了本金余额或约定付款即还本时用）、principal_first。" +
      "违约金不当然适用第五百六十一条的“利息”顺序：缺省 penalty_order: after_principal（违约金排在本金之后、另行主张）；律师明确选择“违约金按利息顺序先冲”时写 as_interest（有争议的口径，答复里写明）。payment_day 缺省 not_counted（付款当日不计）。" +
      "有违约金的口径可写 penalty_check：律师给出或材料载明的损失数额写 loss_yuan，或损失的计算标准写 loss_rate（如资金占用损失按一年期 LPR），系统按合同编通则解释第六十五条给出“损失 × 130%”的参照比较；都没有的只返回需要的证据，不要自己编损失数额。" +
      "申请执行算迟延履行期间的加倍部分债务利息：加 doubled { due_date: 履行期间最后一日 }（系统自次日起按日万分之一点七五计，基数随清偿减少，清偿时排在判决确定的金钱债务之后）；哪几笔计入基数用各笔的 in_doubled_base 标注（缺省本金、费用、已确定的违约金计入，利息不计入）。" +
      "给了 title 就把结果直接生成 Excel 计算表并登记为本任务成果（汇总、分段计算、付款与抵扣、参数与假设；数字由系统写入并带公式，日期是日期格）：notes 逐行写参数的出处与确认状态（item、value、source、status），extra_sheets 可附加你自己写的表（如诉讼费预估）。" +
      "返回各口径的 summary（一句话结论，可照抄进文书）、totals、segments、payments、penalty_check、pending_dates；文书和答复里用到的金额逐字照抄返回值。warnings 用自己的话向律师说明它影响哪个数。",
    sideEffect: "write_draft",
    resource: "matter_work",
    version: "2",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["scenarios"],
      properties: {
        title: { type: "string" },
        scenarios: {
          type: "array",
          minItems: 1,
          maxItems: 4,
          items: {
            type: "object",
            additionalProperties: false,
            required: ["as_of", "debts"],
            properties: {
              name: { type: "string" },
              // 第 58 批：这个口径成立的前提，写进汇总表“口径前提”一行
              premise: { type: "string", maxLength: 300 },
              as_of: dateSchema,
              debts: {
                type: "array",
                minItems: 1,
                maxItems: 60,
                items: {
                  type: "object",
                  additionalProperties: false,
                  required: ["label", "amount_yuan"],
                  properties: {
                    label: { type: "string" },
                    amount_yuan: { type: "number", minimum: 0 },
                    kind: { type: "string", enum: ["principal", "cost", "interest", "penalty", "penalty_fixed"] },
                    due_date: dateSchema,
                    accrue_from: dateSchema,
                    due_date_range: LEDGER_DATE_RANGE_SCHEMA,
                    accrue_from_range: LEDGER_DATE_RANGE_SCHEMA,
                    accrue_to: dateSchema,
                    accrual: { type: "string", enum: ["interest", "penalty"] },
                    rate: LEDGER_RATE_SCHEMA,
                    in_doubled_base: { type: "boolean" },
                    cap_yuan: { type: "number", minimum: 0 },
                  },
                },
              },
              payments: {
                type: "array",
                maxItems: 200,
                items: { type: "object", additionalProperties: false, required: ["amount_yuan"], properties: { date: dateSchema, date_range: LEDGER_DATE_RANGE_SCHEMA, amount_yuan: { type: "number", exclusiveMinimum: 0 }, note: { type: "string" } } },
              },
              rate: LEDGER_RATE_SCHEMA,
              year_days: { type: "integer", enum: [360, 365] },
              payment_day: { type: "string", enum: ["not_counted", "counted"] },
              allocation: { type: "string", enum: ["cost_interest_principal", "principal_only", "principal_first"] },
              accrual: { type: "string", enum: ["interest", "penalty"] },
              penalty_order: { type: "string", enum: ["after_principal", "as_interest"] },
              cap_yuan: { type: "number", minimum: 0 },
              penalty_check: { type: "object", additionalProperties: false, properties: { loss_yuan: { type: "number", minimum: 0 }, loss_rate: LEDGER_RATE_SCHEMA, loss_basis: { type: "string" } } },
              doubled:{ type: "object", additionalProperties: false, properties: { due_date: dateSchema, accrue_from: dateSchema, per_10k: { type: "number", exclusiveMinimum: 0, maximum: 100 } } },
            },
          },
        },
        notes: {
          type: "array",
          maxItems: 200,
          items: { type: "object", additionalProperties: false, required: ["item"], properties: { scenario: { type: "string" }, item: { type: "string" }, value: {}, source: { type: "string" }, status: { type: "string" } } },
        },
        extra_sheets: {
          type: "array",
          maxItems: 3,
          items: { type: "object", additionalProperties: false, required: ["name", "columns", "rows"], properties: { name: { type: "string" }, columns: { type: "array", items: { type: "string" } }, rows: { type: "array", items: { type: "array", items: {} } } } },
        },
      },
    },
    invoke: (p, ctx) => calcLedgerTool(ctx, p),
  },
  {
    name: "calc.deadline",
    title: "期间计算（法定期间与工作日）",
    description:
      "确定性计算期间届满日并给出逐步过程、所用法条与节假日数据来源。start 为起算事实发生日（YYYY-MM-DD；只知道月份时写 YYYY-MM，只返回区间、deadline 为 null）。rule=civil：民法典第二百至二百零四条（开始当日不计入；按月、年以到期月对应日为末日，无对应日取月末；末日为周末或法定节假日顺延，调休上班日不顺延），period.unit 用 day / month / year；rule=workday：法律明确规定按工作日计算的期间（如行政处罚法第八十五条），period.unit 用 workday。不处理中止、中断与在途时间；warnings 非空时须原样告知律师。 诉讼程序期间（第 61 批）写 type、不写 period 与 rule：期间长度、起算事实与依据条号由程序期间目录给出——appeal_judgment 判决上诉期 / appeal_ruling 裁定上诉期 / defense_first_instance 一审答辩期 / defense_appeal 二审答辩期（以上境内没有住所的加 foreign_domicile: true 按三十日）/ labor_arbitration_defense 劳动仲裁答辩期 / labor_award_suit 不服劳动仲裁裁决起诉 / labor_award_setaside_employer 用人单位申请撤销终局裁决 / arbitration_award_setaside 申请撤销仲裁裁决（按收到日适用新旧仲裁法）/ pre_action_preservation_suit 诉前保全后起诉 / enforcement_application 申请执行期间 / retrial_application 申请再审 / preservation_expiry 保全期限与续行截止（须写 asset）/ preservation_renewal 按法院告知的届满日算续行截止 / civil_limitation 诉讼时效 / labor_arbitration_limitation 劳动仲裁时效；start 写目录说明的起算事实日期（返回 procedural.start_means）。；第 65 批新增：preservation_reconsideration 保全或先予执行裁定申请复议（五日，保全裁定不能上诉）/ enforcement_objection_review 执行异议裁定申请复议（十日）/ third_party_objection_suit 案外人异议裁定后起诉（十五日）/ payment_order_objection 支付令异议（十五日）/ third_party_revocation_suit 第三人撤销之诉（六个月）；行政机关来文：penalty_hearing_request 申请听证（告知后五日内，工作日；另给自然日的稳妥口径）/ penalty_fine_payment 缴纳罚款（十五日）/ admin_reconsideration 申请行政复议（六十日）/ admin_suit 直接提起行政诉讼（六个月）/ admin_suit_after_reconsideration 不服复议决定起诉（十五日）。向前数的期限（“期满前三十日书面通知”“届满前一个月提出”）写 direction: before、period 与 rule，start 写期满日或续约日：返回 before.arrive_by（最晚哪天送达对方，不顺延）与 before.send_by（最晚哪天发出，delivery_workdays 为寄送余量，缺省 3 个工作日）。",
    sideEffect: "read",
    resource: "pure",
    version: "4",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["start"],
      properties: {
        start: { type: "string", pattern: "^\\d{4}-\\d{2}(-\\d{2})?$" },
        period: {
          type: "object",
          additionalProperties: false,
          required: ["unit", "n"],
          properties: {
            unit: { type: "string", enum: ["day", "month", "year", "workday"] },
            n: { type: "integer", minimum: 1 },
          },
        },
        rule: { type: "string", enum: ["civil", "workday"] },
        type: { type: "string", enum: [...PROCEDURAL_PERIOD_TYPES] },
        foreign_domicile: { type: "boolean" },
        asset: { type: "string", enum: ["deposit", "movable", "immovable_or_rights"] },
        direction: { type: "string", enum: ["before"] },
        delivery_workdays: { type: "integer", minimum: 0, maximum: 30 },
      },
    },
    invoke: (p) => calcDeadline(p),
  },
  {
    name: "calc.labor",
    title: "劳动经济补偿与赔偿金",
    description:
      "确定性计算解除或终止劳动合同的经济补偿 N（kind=compensation，劳动合同法第四十七条）或违法解除赔偿金 2N（kind=unlawful，第八十七条、实施条例第二十五条），逐步写出年限、基数、三倍封顶与代通知金。start_date 写入职日（用工之日），end_date 写劳动关系的最后一日（含当日）。" +
      "月工资三种给法（只给一种）：①有工资台账的写 wage_table——months 把台账逐月各项目原样抄一次（month 如 2026-08，items 写“项目名: 金额”，扣款写负数），include 写本口径计入月工资的项目名；工资构成有争议（加班费、年终奖计不计入，扣款加不加回）时每个口径调用一次、只改 include，不要自己把数剔除或加回后再传；②只有逐月合计数的写 monthly_wages_yuan；③只有一个平均数的写 avg_monthly_wage_yuan。当地上年度职工月平均工资、最低工资由律师或材料给出，不要凭记忆填；没给时结果带 warnings。2008 年以前的工作年限按当时规定另算，不在结果里。" +
      "未休年休假工资报酬用 kind=annual_leave：给月工资（剔除加班工资后的月平均，同上两种给法）与 unused_days（应休未休天数），leave_multiple 缺省 2（正常工资已发，另付 200%）、全额 300% 写 3；end_date 写劳动关系最后一日（在职的写支付日），不满一年的同时写 start_date；系统据此核对工资期间是不是它之前的十二个月、首尾是不是整月——各年度未休的天数都用这同一个期间，不按年度分别取平均；不需要 start_date。是否应当支付由律师判断，本工具只算数额；warnings 用自己的话向律师说明。" +
      "**应休几天不要自己算**，先用 kind=leave_days：start_date 入职日、end_date 离职日（在职的写算到哪天并写 still_employed: true）、prior_service_months 入职前累计工作的月数（社保记录、履历，在别的单位的也算）、leave_taken 各年已休；返回每年应休、已休、未休，入职与离职当年的折算式，以及累计满 10 年、20 年换档的日期。" +
      "不满整月的工资用 kind=part_month：start_date、end_date 写这个月里有工资的那一段，avg_monthly_wage_yuan 写月工资，unpaid_days 写其中不付工资的天数；计薪日由工具数，法定节假日不要另加。" +
      "加班费与加班费差额用 kind=overtime（第 58 批）：months 逐月写 month（YYYY-MM）、base_yuan（当月加班费计算基数，口径在 base_basis 写明）、workday_hours（工作日延长工作时间）、restday_hours（休息日加班又不能安排补休的；已安排补休的不填）、holiday_hours（法定休假日）、paid_yuan（当月已付加班费）——小时数照考勤或台账原样逐月抄，不要自己合计；" +
      "divisor_days 缺省 21.75、hours_per_day 缺省 8，倍数缺省 150% / 200% / 300%（劳动法第四十四条，multiples 可改）。工具逐月算小时工资、各类加班费、应付、差额（已付超过应付的该月按 0 计）与合计。要成表的，把同一组参数放进 xlsx.render_table 的 computed（tool 写 calc.labor），表由内核写入并带公式，不要自己抄数。",
    sideEffect: "read",
    resource: "pure",
    version: "5",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["kind"],
      properties: {
        start_date: dateSchema,
        end_date: dateSchema,
        kind: { type: "string", enum: ["compensation", "unlawful", "annual_leave", "leave_days", "part_month", "overtime"] },
        months: { type: "array", minItems: 1, maxItems: 60, items: OVERTIME_MONTH_SCHEMA },
        divisor_days: { type: "number", exclusiveMinimum: 0, maximum: 31 },
        hours_per_day: { type: "number", exclusiveMinimum: 0, maximum: 24 },
        multiples: { type: "object", additionalProperties: false, properties: { workday: { type: "number", exclusiveMinimum: 0, maximum: 10 }, restday: { type: "number", exclusiveMinimum: 0, maximum: 10 }, holiday: { type: "number", exclusiveMinimum: 0, maximum: 10 } } },
        base_basis: { type: "string" },
        avg_monthly_wage_yuan: { type: "number", minimum: 0 },
        monthly_wages_yuan: { type: "array", minItems: 1, maxItems: 12, items: { type: "number", minimum: 0 } },
        wage_table: {
          type: "object",
          additionalProperties: false,
          required: ["months", "include"],
          properties: {
            months: { type: "array", minItems: 1, maxItems: 12, items: { type: "object", additionalProperties: false, required: ["month", "items"], properties: { month: { type: "string" }, items: { type: "object", additionalProperties: { type: "number" } } } } },
            include: { type: "array", minItems: 1, maxItems: 30, items: { type: "string" } },
          },
        },
        unused_days: { type: "number", exclusiveMinimum: 0, maximum: 60 },
        leave_multiple: { type: "integer", enum: [2, 3] },
        prior_service_months: { type: "integer", minimum: 0, maximum: 720 },
        still_employed: { type: "boolean" },
        leave_taken: { type: "array", maxItems: 40, items: { type: "object", additionalProperties: false, required: ["year", "days"], properties: { year: { type: "integer", minimum: 1990, maximum: 2100 }, days: { type: "number", minimum: 0, maximum: 60 } } } },
        unpaid_days: { type: "number", minimum: 0, maximum: 31 },
        local_avg_monthly_wage_yuan: { type: "number", minimum: 0 },
        local_min_wage_yuan: { type: "number", minimum: 0 },
        notice_in_lieu: { type: "boolean" },
        last_month_wage_yuan: { type: "number", minimum: 0 },
      },
    },
    invoke: (p) => (p?.kind === "leave_days" ? calcLeaveDays(p) : p?.kind === "part_month" ? calcPartMonth(p) : p?.kind === "annual_leave" ? calcAnnualLeave(p) : p?.kind === "overtime" ? calcOvertime(p) : calcLabor(p)),
  },
  {
    name: "evidence.rules_check",
    title: "证据形式规则核对",
    description:
      "按每份证据的属性给出民事证据规定（2019 修正）的形式规则与法定后果并附条号：复制件无原件、视听资料无原始载体、电子数据只有打印件或截图、境外或港澳台形成、外文、证人不出庭或有利害关系、当事人陈述、对方控制的书证（书证提出命令）。" +
      "rows 逐份写 name 与 kind（书证 / 物证 / 视听资料 / 电子数据 / 证人证言 / 当事人陈述 / 鉴定意见 / 勘验笔录），已知的再写 original（原件 / 复制件可核对 / 复制件无原件）、carrier（原始载体 / 打印件或截图 / 公证保全 / 第三方平台）、formed（境内 / 境外 / 港澳台）、official_document、identity_relation、foreign_language、witness_interested、witness_will_appear、held_by（我方 / 对方 / 第三方）；不知道的不写。" +
      "每条提示分举证方该补什么（for_offering）与质证方可抓什么（for_challenging）。起草证据目录、争点—证据矩阵、质证意见时用；只给规则提示，不判断证明力高低与真伪。",
    sideEffect: "read",
    resource: "pure",
    version: "1",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["rows"],
      properties: {
        rows: {
          type: "array",
          minItems: 1,
          maxItems: 80,
          items: {
            type: "object",
            additionalProperties: false,
            required: ["name", "kind"],
            properties: {
              name: { type: "string" },
              kind: { type: "string", enum: [...EVIDENCE_KINDS] },
              original: { type: "string", enum: ["原件", "复制件可核对", "复制件无原件"] },
              carrier: { type: "string", enum: ["原始载体", "打印件或截图", "公证保全", "第三方平台"] },
              formed: { type: "string", enum: ["境内", "境外", "港澳台"] },
              official_document: { type: "boolean" },
              identity_relation: { type: "boolean" },
              foreign_language: { type: "boolean" },
              witness_interested: { type: "boolean" },
              witness_will_appear: { type: "boolean" },
              held_by: { type: "string", enum: ["我方", "对方", "第三方"] },
            },
          },
        },
      },
    },
    invoke: (p) => evidenceRulesCheck(p),
  },
  {
    name: "calc.court_fee",
    title: "诉讼费用",
    description:
      "确定性计算诉讼费用（《诉讼费用交纳办法》）：kind=case_property 财产案件受理费（分段累计，第十三条；上诉按不服一审判决部分的上诉请求数额）、enforcement 申请执行费、preservation 保全申请费（按实际保全的财产数额，最多 5000 元）、payment_order 支付令申请费（受理费标准的 1/3）、labor 劳动争议案件（每件 10 元）。" +
      "reductions 写减半情形（mediation_or_withdrawal 调解或撤诉、simple_procedure 简易程序、counterclaim 反诉或第三人请求合并审理），只减半一次。逐段写出过程；结果是预估，以法院交费通知为准；warnings 非空时须原样告知律师。",
    sideEffect: "read",
    resource: "pure",
    version: "1",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["kind"],
      properties: {
        kind: { type: "string", enum: ["case_property", "enforcement", "preservation", "payment_order", "labor"] },
        amount_yuan: { type: "number", minimum: 0 },
        reductions: { type: "array", maxItems: 3, items: { type: "string", enum: ["mediation_or_withdrawal", "simple_procedure", "counterclaim"] } },
      },
    },
    invoke: (p) => calcCourtFee(p),
  },
  // 第 65 批（V39，D-279）：诉讼成本与回收测算——情景并列、不给概率（外部技能 billing-and-litigation-budget 的诉讼经济性分析改造）
  {
    name: "calc.litigation_budget",
    title: "诉讼成本与回收测算",
    description:
      "把一审受理费（简易程序减半）、保全申请费、二审受理费（我方就不利部分上诉）、被告被强制执行时的申请执行费按《诉讼费用交纳办法》算出，连同律师给的律师费、鉴定费、担保费，" +
      "按情景并列算出原告的判决应收、预计收回与净回收（或被告的总支出），并算出“和解金额达到多少时与各情景持平”、拟比较的和解金额比各情景多得或少付多少。" +
      "side 写 plaintiff（我方原告、申请人）或 defendant（我方被告、被申请人）；claims 逐项写金钱请求（名称与金额，被告视角写对方的请求）；scenarios 每个写 label 与 support（统一支持比例 0～1）或 items（按请求项目名逐项比例，没列的按 0），缺省“全部支持”“全部驳回”；" +
      "collection 是执行回收比例情景（0～1，原告用，缺省全部收回）；costs 是我方自付的其他成本（stage：first_instance / appeal / enforcement；incurred=true 表示已发生、和解也省不下）；preservation 写保全财产数额与担保费报价；filed 表示已立案；settlement_offers 写拟比较的和解金额。履行期尚未届满的请求（如未到期的质保金）照样写进 claims 并标 not_yet_due: true（可写 due_on）：它不进本次诉讼的请求、受理费与情景，和解一并了结它的（缺省），比较时按“现在起诉 + 到期后另行主张”算（到期后能收回多少随情景的认定：情景 items 里写了它的比例按所写，统一 support 的按同一比例）；和解不含它的写 settlement_covers_not_due: false。" +
      "情景是“如果法院支持这些”的测算，不是胜诉概率，不加权求期望；律师费、担保费、仲裁费本工具不估，律师没给的按 0 计并在 warnings 提示。给 title 时由系统直接写成 Excel（情景测算、请求与支持比例、费用明细、和解持平点、口径与假设）并登记为成果。",
    sideEffect: "read",
    resource: "pure",
    version: "1",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["side", "claims"],
      properties: {
        title: { type: "string" },
        side: { type: "string", enum: ["plaintiff", "defendant"] },
        forum: { type: "string", enum: ["court", "arbitration"] },
        claims: { type: "array", minItems: 1, maxItems: 20, items: { type: "object", additionalProperties: false, required: ["label", "amount_yuan"], properties: { label: { type: "string" }, amount_yuan: { type: "number", minimum: 0 }, not_yet_due: { type: "boolean" }, due_on: { type: "string" } } } },
        simple_procedure: { type: "boolean" },
        filed: { type: "boolean" },
        preservation: { type: "object", additionalProperties: false, required: ["amount_yuan"], properties: { amount_yuan: { type: "number", minimum: 0 }, guarantee_fee_yuan: { type: "number", minimum: 0 }, fee_in_claims: { type: "boolean" } } },
        appeal: { type: "boolean" },
        forced_enforcement: { type: "boolean" },
        costs: { type: "array", maxItems: 20, items: { type: "object", additionalProperties: false, required: ["label", "amount_yuan"], properties: { label: { type: "string" }, amount_yuan: { type: "number", minimum: 0 }, stage: { type: "string", enum: ["first_instance", "appeal", "enforcement"] }, incurred: { type: "boolean" } } } },
        contingency_rate: { type: "number", minimum: 0 },
        scenarios: { type: "array", maxItems: 6, items: { type: "object", additionalProperties: false, required: ["label"], properties: { label: { type: "string" }, support: { type: "number", minimum: 0 }, items: { type: "object" } } } },
        collection: { type: "array", maxItems: 3, items: { type: "number", minimum: 0 } },
        settlement_offers: { type: "array", maxItems: 6, items: { type: "number", minimum: 0 } },
        settlement_covers_not_due: { type: "boolean" },
        arbitration_fee_yuan: { type: "number", minimum: 0 },
      },
    },
    invoke: (p, ctx) => calcLitigationBudgetTool(ctx, p),
  },
];
