/**
 * 开始面板的日期栏（第 71 批，区域 6）：原生 `<input type="date">` 在英文系统或浏览器里显示“mm/dd/yyyy”，律师容易把月和日填反
 * （答辩期正是从这个日期起算）。改成中文写法的文字框：可以写“2026-12-15”“2026/12/15”“2026.12.15”“2026年12月15日”“20261215”，
 * 失焦时统一成 YYYY-MM-DD（存给方法参数的仍是这一种）；旁边的日历按钮仍可用系统日历选。纯函数。
 */

/** 把律师写的日期规整成 YYYY-MM-DD；不是有效日期返回 null（空串返回 ""）。 */
export function normalizeDateInput(raw: string): string | null {
  const s = String(raw ?? "").trim().replace(/\s+/g, "");
  if (!s) return "";
  const m = /^(\d{4})(?:[-/.年])(\d{1,2})(?:[-/.月])(\d{1,2})日?$/.exec(s) ?? /^(\d{4})(\d{2})(\d{2})$/.exec(s);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (y < 1900 || y > 2100 || mo < 1 || mo > 12 || d < 1) return null;
  const last = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  if (d > last) return null;
  return `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** “今天”“昨天”这类说法。 */
const DAY_WORD: Readonly<Record<string, number>> = { 大前天: -3, 前天: -2, 昨天: -1, 昨日: -1, 今天: 0, 今日: 0, 明天: 1, 明日: 1, 后天: 2 };
function wordDay(raw: string, today: string): string | null {
  const n = DAY_WORD[String(raw ?? "").trim()];
  return n === undefined ? null : new Date(Date.parse(`${today}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}

/** “12-10”“12月10日”没写年份：补成离得最近、又落在允许范围里的那一年。 */
function guessYear(raw: string, today: string, min?: string, max?: string): string | null {
  const m = /^(\d{1,2})[-/.月](\d{1,2})日?$/.exec(String(raw ?? "").trim().replace(/\s+/g, ""));
  if (!m) return null;
  const y = Number(today.slice(0, 4));
  const all = [y - 1, y, y + 1].map((x) => normalizeDateInput(`${x}-${m[1]}-${m[2]}`)).filter((x): x is string => !!x);
  const ok = all.filter((x) => (!min || x >= min) && (!max || x <= max));
  const far = (x: string): number => Math.abs(Date.parse(x) - Date.parse(today));
  return (ok.length > 0 ? ok : all).sort((a, b) => far(a) - far(b))[0] ?? null;
}

export interface DateRange {
  min?: string | undefined;
  max?: string | undefined;
}
/** 离开日期框时收下的写法：能认的规整成 YYYY-MM-DD，认不出的原样留着（由 dateWrong 说哪里不对）。 */
export const settleDate = (raw: string, today: string, r: DateRange = {}): string => normalizeDateInput(raw) ?? wordDay(raw, today) ?? guessYear(raw, today, r.min, r.max) ?? raw;

/** 日期框里现在的字哪里不对；空着、写对了返回空串。日期框与用到它的按钮按同一句判断，写错时不会存下旧日期（V56 界面评审 N3）。 */
export function dateWrong(v: string, r: DateRange = {}): string {
  if (!v) return "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || normalizeDateInput(v) !== v) return "日期没写对：写成“年-月-日”，例如 2026-12-15；“12-15”“昨天”也认";
  return r.min && v < r.min ? `不能早于 ${r.min}` : r.max && v > r.max ? `不能晚于 ${r.max}` : "";
}
export const timeWrong = (v: string): string => (v && !/^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? "时间没写对：写成 24 小时的几点几分，例如 09:00、14:30" : "");

/** 几点几分规整成 HH:MM（24 小时）：认“9:30”“0930”“9点半”“下午3点”；不是时间返回 null。 */
export function normalizeTimeInput(raw: string): string | null {
  const s = String(raw ?? "").trim().replace(/\s+/g, "").replace("：", ":");
  const m = /^(上午|早上|下午|晚上)?(\d{1,2})(?::(\d{2})|[点时](?:(\d{1,2})分?|(半))?)$/.exec(s) ?? /^()(\d{1,2})(\d{2})$/.exec(s);
  if (!m) return null;
  const h = Number(m[2]) + (/下午|晚上/.test(m[1] ?? "") && Number(m[2]) < 12 ? 12 : 0);
  const min = Number(m[3] ?? m[4] ?? (m[5] ? 30 : 0));
  return h < 24 && min < 60 ? `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}` : null;
}

const WEEK = ["日", "一", "二", "三", "四", "五", "六"];

/** YYYY-MM-DD → “2026 年 12 月 15 日（星期二）”；不是这种写法返回 null。 */
export function cnDateLabel(iso: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso ?? ""));
  if (!m) return null;
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  if (Number.isNaN(dt.getTime())) return null;
  return `${Number(m[1])} 年 ${Number(m[2])} 月 ${Number(m[3])} 日（星期${WEEK[dt.getUTCDay()]}）`;
}

/** 日期栏的占位（不出现 mm/dd/yyyy）。 */
export const DATE_PLACEHOLDER = "年-月-日，例如 2026-12-15";
