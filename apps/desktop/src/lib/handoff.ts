/** 把写好的一句话带到另一页的输入框（首页 → 通用办公、问答）：只放进输入框，不替律师发出；只在内存里，取过即清。 */
let carried: { to: string; text: string } | null = null;
export function handOver(to: string, text: string): void {
  carried = { to, text };
}
export function takeOver(to: string): string {
  if (carried?.to !== to) return "";
  const { text } = carried;
  // 开发形态下初始化会跑两遍：这一轮结束再清
  setTimeout(() => (carried = null), 0);
  return text;
}
