/** 选事项的次序与筛选：最近动过的在前；搜名称、客户、相对方。 */
interface Choice {
  title: string;
  client_name?: string | null;
  counterparty?: string | null;
  created_at?: string | null;
  activity?: { last_at?: string };
}
const when = (m: Choice): string => m.activity?.last_at ?? m.created_at ?? "";
export function matterChoices<T extends Choice>(matters: readonly T[], q: string): T[] {
  const w = q.trim().toLowerCase();
  const hit = (m: T): boolean => [m.title, m.client_name, m.counterparty].some((x) => !!x && x.toLowerCase().includes(w));
  return matters.filter((m) => !w || hit(m)).sort((a, b) => when(b).localeCompare(when(a)));
}
