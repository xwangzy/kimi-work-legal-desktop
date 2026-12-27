/**
 * calc.labor 里算“天数”的两种（V57 律师评审：劳动仲裁答辩书的钱都算对了，天数错了两处——
 * 入职时已满 8 年、在职第三年累计满 10 年，年休假该从 5 天变 10 天，正文仍写 5 天；不满整月的计薪日又把落在周末的法定节假日另加了一天）：
 * - `leave_days` 每年应休几天年休假：按累计工作时间定档，入职当年、离职当年按日历天数折算，中途满 10 年、20 年的点出来；
 * - `part_month` 不满整月的工资按几个计薪日算。
 * 只算天数与数额，是否应付、已休怎么认由律师定。
 */
import { DomainError } from "@zr-legal/domain";
import { roundHalfUpCents as round2 } from "./court-fee.ts";

const DAY = 86_400_000;
const at = (d: string): number => Date.parse(`${d}T00:00:00Z`);
const iso = (t: number): string => new Date(t).toISOString().slice(0, 10);
/** 含首尾两日。 */
const span = (a: string, b: string): number => (b < a ? 0 : Math.round((at(b) - at(a)) / DAY) + 1);
const before = (d: string): string => iso(at(d) - DAY);
const bad = (m: string): never => {
  throw new DomainError("validation", m, 422);
};
function day(v: unknown, name: string): string {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(at(v)) || iso(at(v)) !== v) return bad(`${name} 须为 YYYY-MM-DD`);
  return v;
}
/** 往后若干个月的同一天；没有那一天的取月末。 */
function plusMonths(d: string, n: number): string {
  const [y, m, dd] = d.split("-").map(Number) as [number, number, number];
  const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();
  return iso(Date.UTC(y, m - 1 + n, Math.min(dd, last)));
}

export interface LeaveDaysParams {
  kind: "leave_days";
  start_date: string;
  end_date: string;
  /** 入职前已累计工作的月数（社保记录、以前的劳动合同）；没有材料的不写，按 0 算并提示。 */
  prior_service_months?: number;
  /** 还在职：end_date 只是算到哪天，当年不按离职折算。 */
  still_employed?: boolean;
  /** 各年已经休的天数。 */
  leave_taken?: { year: number; days: number }[];
}

const TIERS = [
  { months: 240, days: 15, name: "20 年" },
  { months: 120, days: 10, name: "10 年" },
  { months: 12, days: 5, name: "1 年" },
] as const;

export interface LeaveYear {
  year: number;
  full_days: number;
  entitled_days: number;
  taken_days: number;
  unused_days: number;
  formula: string;
  split_days?: number;
}

export function calcLeaveDays(p: LeaveDaysParams): { years: LeaveYear[]; unused_total: number; milestones: { date: string; reached: string }[]; steps: string[]; basis: string[]; warnings: string[] } {
  const start = day(p.start_date, "start_date");
  const end = day(p.end_date, "end_date");
  if (end <= start) bad("end_date 须晚于 start_date");
  if (Number(end.slice(0, 4)) - Number(start.slice(0, 4)) > 40) bad("期间太长：最多算四十年");
  const prior = p.prior_service_months ?? 0;
  if (!Number.isInteger(prior) || prior < 0 || prior > 720) bad("prior_service_months 须为 0～720 的整数（入职前累计工作的月数）");
  const taken = new Map<number, number>();
  for (const t of p.leave_taken ?? []) {
    if (!Number.isInteger(t?.year) || typeof t.days !== "number" || t.days < 0 || t.days > 60) bad("leave_taken 每项写 year（年份）与 days（已休天数）");
    taken.set(t.year, (taken.get(t.year) ?? 0) + t.days);
  }
  /** 累计工作满若干个月的那一天；入职前就满了的为 null。 */
  const reach = (months: number): string | null => (months <= prior ? null : plusMonths(start, months - prior));
  const milestones = [...TIERS].reverse().flatMap((t) => ((d) => (d && d <= end ? [{ date: d, reached: `累计工作满 ${t.name}，全年应休 ${t.days} 天` }] : []))(reach(t.months)));
  const tierOn = (d: string): number => TIERS.find((t) => ((r) => r === null || r <= d)(reach(t.months)))?.days ?? 0;

  const warnings: string[] = [];
  const years: LeaveYear[] = [];
  const y0 = Number(start.slice(0, 4));
  const y1 = Number(end.slice(0, 4));
  const first = reach(12);
  for (let y = y0; y <= y1; y++) {
    const jan = `${y}-01-01`;
    const dec = `${y}-12-31`;
    const leaving = y === y1 && !p.still_employed && end < dec;
    const to = leaving ? end : dec;
    // 当年能算进来的起点：入职当年从入职日起；到当年才满一年的，从满一年那天起
    const from = [jan, y === y0 ? start : jan, first && first > jan ? first : jan].sort().at(-1)!;
    if (from > to) {
      years.push({ year: y, full_days: 0, entitled_days: 0, taken_days: taken.get(y) ?? 0, unused_days: 0, formula: "累计工作不满 1 年，不享受年休假" });
      continue;
    }
    const days = span(from, to);
    const whole = from === jan && !leaving;
    const full = tierOn(to);
    const step = TIERS.map((t) => reach(t.months)).find((d) => d !== null && d > from && d <= to) ?? null;
    const entitled = whole ? full : Math.floor((days / 365) * full + 1e-9);
    const used = taken.get(y) ?? 0;
    const formula = whole ? `全年应休 ${full} 天` : `${from} 至 ${to} 共 ${days} 天 ÷ 365 × ${full} 天 = ${((days / 365) * full).toFixed(2)}，不足 1 天的不算，${entitled} 天`;
    const row: LeaveYear = { year: y, full_days: full, entitled_days: entitled, taken_days: used, unused_days: Math.max(0, entitled - used), formula };
    if (step) {
      const low = tierOn(before(step));
      const split = Math.floor((span(from, before(step)) / 365) * low + (span(step, to) / 365) * full + 1e-9);
      if (split !== entitled) row.split_days = split;
      warnings.push(`${y} 年内（${step}）累计工作年限换档，全年应休从 ${low} 天变成 ${full} 天：上面按换档后的 ${full} 天算出 ${entitled} 天${split !== entitled ? `；分段折算是 ${split} 天` : ""}。替单位一方起草的，不要仍按 ${low} 天写——对方拿同一份社保记录就能算出来；两种口径差多少钱、按哪种写，请律师定`);
    }
    if (used > entitled) warnings.push(`${y} 年已休 ${used} 天，多于应休 ${entitled} 天：多休的不能倒扣工资（实施办法第十二条第三款）`);
    years.push(row);
  }
  const outside = [...taken].filter(([y, d]) => d > 0 && (y < y0 || y > y1)).map(([y, d]) => `${y} 年 ${d} 天`);
  if (outside.length > 0) warnings.push(`已休天数里有劳动关系期间以外的年份（${outside.join("、")}），没有算进去：核对年份是不是写错了`);
  if (p.prior_service_months === undefined) warnings.push("没有给入职前累计工作的月数（prior_service_months）：年休假按累计工作时间算，包括在别的单位的年限。先查社保缴费记录、履历和以前的劳动合同，查不到的列为要向当事人核实的事");
  warnings.push("职工请病假、事假较多的年份可能不享受年休假（条例第四条），职工书面提出不休的只付正常工资（实施办法第十条第二款），这里没有算进去；跨年度安排与仲裁时效由律师判断");
  const shown = years.filter((y) => y.full_days > 0);
  return {
    years,
    unused_total: years.reduce((n, y) => n + y.unused_days, 0),
    milestones,
    steps: [
      `累计工作时间：入职前 ${prior} 个月，${start} 入职`,
      ...milestones.map((m) => `${m.date} ${m.reached}`),
      ...shown.map((y) => `${y.year} 年：${y.formula}；已休 ${y.taken_days} 天，未休 ${y.unused_days} 天`),
    ],
    basis: ["《职工带薪年休假条例》第三条", "《企业职工带薪年休假实施办法》第三条、第四条、第五条、第十二条"],
    warnings,
  };
}

export interface PartMonthParams {
  kind: "part_month";
  /** 这个月里有工资的那一段，头尾都算。 */
  start_date: string;
  end_date: string;
  /** 月工资。 */
  avg_monthly_wage_yuan: number;
  /** 其中不付工资的计薪日（旷工、事假），可带半天。 */
  unpaid_days?: number;
}

/** 某一段里的星期一到星期五：月计薪天数 21.75 =（365 − 104）÷ 12，落在工作日的法定节假日已经在里面，落在周末的不另加。 */
function paidDays(a: string, b: string): number {
  let n = 0;
  for (let t = at(a); t <= at(b); t += DAY) if (![0, 6].includes(new Date(t).getUTCDay())) n += 1;
  return n;
}

export function calcPartMonth(p: PartMonthParams): { paid_days: number; daily_wage_yuan: number; compensation_yuan: number; other_method_yuan: number; steps: string[]; basis: string[]; warnings: string[] } {
  const start = day(p.start_date, "start_date");
  const end = day(p.end_date, "end_date");
  if (end < start || start.slice(0, 7) !== end.slice(0, 7)) bad("part_month 一次只算一个月里的一段：start_date、end_date 要在同一个月");
  const wage = p.avg_monthly_wage_yuan;
  if (typeof wage !== "number" || !Number.isFinite(wage) || wage < 0) bad("avg_monthly_wage_yuan 写月工资（元）");
  const unpaid = p.unpaid_days ?? 0;
  const inSpan = paidDays(start, end);
  if (typeof unpaid !== "number" || unpaid < 0 || unpaid > inSpan || Math.abs(unpaid * 2 - Math.round(unpaid * 2)) > 1e-9) bad(`unpaid_days 须在 0～${inSpan} 之间，可带半天`);
  const days = inSpan - unpaid;
  const [y, m] = start.split("-").map(Number) as [number, number];
  const whole = paidDays(`${start.slice(0, 7)}-01`, iso(Date.UTC(y, m, 0)));
  const pay = round2((wage / 21.75) * days);
  const other = round2(Math.max(0, wage - (wage / 21.75) * (whole - days)));
  return {
    paid_days: days,
    daily_wage_yuan: round2(wage / 21.75),
    compensation_yuan: pay,
    other_method_yuan: other,
    steps: [
      `${start} 至 ${end} 的计薪日：星期一到星期五共 ${inSpan} 天（落在这几天的法定节假日已经在内，落在周末的不另加）${unpaid ? `，减去不付工资的 ${unpaid} 天，剩 ${days} 天` : ""}`,
      `工资 = ${wage} 元 ÷ 21.75 × ${days} 天 = ${pay} 元`,
      `另一种算法（整月工资减去没上班的计薪日）= ${wage} − ${wage} ÷ 21.75 × ${whole - days} 天 = ${other} 元`,
    ],
    basis: ["《中华人民共和国劳动法》第五十一条（法定休假日依法支付工资）", "月计薪天数 21.75 天（人社部发〔2025〕2 号）"],
    warnings: ["两种算法实务里都有人用，差几百元：全案用同一种，给对方看的文书里写明是哪一种", "综合计算工时、不定时工作制或约定大小周的，计薪日要另算"],
  };
}
