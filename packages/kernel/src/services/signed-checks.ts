/** 签发时“你来核对”那几条勾了几条（签发人自己核对的，系统替不了）：从签发记录里取，给签发页、复核页照实写。纯函数。 */
export function signedChecks(checklist: Readonly<Record<string, unknown>>): { ticked: number; total: number } | null {
  const total = Number(checklist.lawyer_items);
  const list = Array.isArray(checklist.lawyer_checked) ? checklist.lawyer_checked : null;
  if (!Number.isInteger(total) || total <= 0 || !list) return null;
  return { ticked: new Set(list.filter((i) => Number.isInteger(i) && (i as number) >= 0 && (i as number) < total)).size, total };
}
