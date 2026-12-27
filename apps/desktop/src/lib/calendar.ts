/** 日历的日期换算（components/CalendarPop.tsx 用）：全部按“年-月-日”字符串算，不经时区。 */
const pad = (n: number): string => String(n).padStart(2, "0");
const utc = (iso: string): Date => new Date(`${iso}T00:00:00Z`);
const isoOf = (d: Date): string => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;

export const WEEKDAYS = ["一", "二", "三", "四", "五", "六", "日"] as const;

export function addDays(iso: string, n: number): string {
  const d = utc(iso);
  d.setUTCDate(d.getUTCDate() + n);
  return isoOf(d);
}

/** 加减月：那个月没有这一天就取月末（1 月 31 日加一个月是 2 月 28 或 29 日） */
export function addMonths(iso: string, n: number): string {
  const d = utc(iso);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + n);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return isoOf(d);
}

/** 星期一为 0 */
export const weekdayOf = (iso: string): number => (utc(iso).getUTCDay() + 6) % 7;

/** 这一天所在月的六行七列，前后补上相邻月份的日子 */
export function monthGrid(iso: string): string[] {
  const first = `${iso.slice(0, 7)}-01`;
  const start = addDays(first, -weekdayOf(first));
  return Array.from({ length: 42 }, (_, i) => addDays(start, i));
}

export const outOfRange = (iso: string, min?: string, max?: string): boolean => Boolean((min && iso < min) || (max && iso > max));
export const clampDate = (iso: string, min?: string, max?: string): string => (min && iso < min ? min : max && iso > max ? max : iso);

/** 键盘在日历里怎么走；不是走动的键返回 null */
export function calendarMove(iso: string, key: string, shift = false): string | null {
  switch (key) {
    case "ArrowLeft":
      return addDays(iso, -1);
    case "ArrowRight":
      return addDays(iso, 1);
    case "ArrowUp":
      return addDays(iso, -7);
    case "ArrowDown":
      return addDays(iso, 7);
    case "Home":
      return addDays(iso, -weekdayOf(iso));
    case "End":
      return addDays(iso, 6 - weekdayOf(iso));
    case "PageUp":
      return addMonths(iso, shift ? -12 : -1);
    case "PageDown":
      return addMonths(iso, shift ? 12 : 1);
    default:
      return null;
  }
}
