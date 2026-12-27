/**
 * 从材料开头认出双方是谁（V56 第十轮界面评审：事项头一直是“客户 —、相对方 —”）。
 * 客户与相对方填了，查对方工商、核当事人名称、判断“替我方自认”都用得上，但律师建事项时多半不填。
 * 只读合同、诉状开头写明的“甲方：某某”“原告：某某”；哪一边是客户，立场对得上才认，对不上的交律师点一下，不猜。
 */
import { isOrgName } from "@zr-legal/research-contract";
import { recognizeNames } from "@zr-legal/tokenizer";
import type { KernelDb } from "../db.ts";

export interface PartyGuess {
  a: string;
  b: string;
  /** 哪一边是我方客户；null = 看不出，要律师点 */
  ours: "a" | "b" | null;
}

const PAIRS: readonly (readonly [string, string])[] = [
  ["原告", "被告"],
  ["申请人", "被申请人"],
  ["上诉人", "被上诉人"],
  ["甲方", "乙方"],
  ["买方|需方|买受人|采购方", "卖方|供方|出卖人|供货方"],
  ["出租方|出租人", "承租方|承租人"],
  ["委托方|委托人", "受托方|受托人"],
  ["发包人|发包方", "承包人|承包方"],
  ["定作人|定作方", "承揽人|承揽方"],
  ["出借人|贷款人", "借款人"],
  ["转让方", "受让方"],
  ["用人单位", "劳动者|员工|职工"],
];
const HEAD_CHARS = 2000;

function nameOf(raw: string): string | null {
  const t = raw.replace(/[（(](?:以下|下称|简称|统一|身份|盖章|签章|签字|公章).*$/, "").split(/[，,；;。\t]|\s{2,}|\s(?=统一|法定|住所|地址|身份)/)[0]!.trim().replace(/\s+/g, "");
  if (t.length < 2 || t.length > 40 || /【|_{2,}|×|某某/.test(t)) return null;
  if (isOrgName(t)) return t;
  return t.length <= 4 && recognizeNames(`原告：${t}，男`).has(t) ? t : null;
}

/** 一段文字开头写明的一对当事人。纯函数。 */
export function pairIn(text: string): { a: string; b: string; la: string; lb: string } | null {
  const head = text.slice(0, HEAD_CHARS);
  const find = (label: string): { names: string[]; label: string } | null => {
    const names: string[] = [];
    let l = "";
    for (const m of head.matchAll(new RegExp(`(?:^|\\n)[\\s#*]*((?:${label})[一二三四五\\d]?(?:\\s*[（(][^（）()\\n]{1,20}[）)])?)[\\s*]*[：:]\\s*([^\\n]{2,80})`, "g"))) {
      const n = nameOf(m[2]!.replace(/\*/g, ""));
      if (n && !names.includes(n)) names.push(n);
      l ||= m[1]!;
    }
    return names.length > 0 ? { names, label: l } : null;
  };
  for (const [x, y] of PAIRS) {
    const [a, b] = [find(x), find(y)];
    if (a && b && a.names.join() !== b.names.join()) return { a: a.names.slice(0, 4).join("、"), b: b.names.slice(0, 4).join("、"), la: a.label, lb: b.label };
  }
  return null;
}

/** 立场写的是哪一边：“出租人”对“甲方（出租方）”也算。 */
function sideOf(stance: string, la: string, lb: string): "a" | "b" | null {
  const st = stance.replace(/[（(].*$/, "").trim();
  if (st.length < 2) return null;
  const root = (t: string): string => t.replace(/[人方]$/, "");
  const hit = (l: string): boolean => l.split(/[（()）\s]/).some((w) => w.length >= 2 && (w === st || (root(w).length >= 2 && root(w) === root(st))) ) || (/^(?:劳动者|员工|职工)$/.test(st) && /劳动者|员工|职工/.test(l));
  const [a, b] = [hit(la), hit(lb)];
  return a === b ? null : a ? "a" : "b";
}

/** 同一对当事人：一边少列了一位共同被告的也算。 */
function samePair(x: PartyGuess, y: PartyGuess): boolean {
  const within = (p: string, q: string): boolean => {
    const [s, t] = [p.split("、"), q.split("、")];
    return s.every((n) => t.includes(n)) || t.every((n) => s.includes(n));
  };
  return (within(x.a, y.a) && within(x.b, y.b)) || (within(x.a, y.b) && within(x.b, y.a));
}

/** 几份材料里认出来的合成一个：立场对得上的优先，再按出现的次数。纯函数。 */
export function guessParties(texts: readonly string[], stance: string | null): PartyGuess | null {
  const seen = new Map<string, { g: PartyGuess; n: number }>();
  for (const t of texts) {
    const p = pairIn(t);
    if (!p) continue;
    const key = [p.a, p.b].sort().join("|");
    const ours = sideOf(stance ?? "", p.la, p.lb);
    const cur = seen.get(key);
    if (!cur) seen.set(key, { g: { a: p.a, b: p.b, ours }, n: 1 });
    else {
      cur.n++;
      if (cur.g.ours === null && ours) cur.g.ours = (ours === "a" ? p.a : p.b) === cur.g.a ? "a" : "b";
    }
  }
  const all = [...seen.values()].sort((x, y) => Number(y.g.ours !== null) - Number(x.g.ours !== null) || y.n - x.n).map((x) => x.g);
  const best = all[0];
  if (!best) return null;
  // 几份材料写的双方对不上（对方另案的起诉状、与别人签的合同）：说不准是哪一对，只问，不写明谁是客户（第十四轮技术评审建议 7）
  return all.every((g) => samePair(best, g)) ? best : { ...best, ours: null };
}

export function partyGuessOf(db: KernelDb, m: { matter_id: string; stance: string | null; client_name: string | null; counterparty: string | null }): PartyGuess | null {
  if (m.client_name || m.counterparty) return null;
  const rows = db.all<{ t: string }>(
    `SELECT substr(pt.content, 1, ${HEAD_CHARS}) AS t FROM document_versions dv JOIN parse_versions pv ON pv.document_version_id = dv.document_version_id JOIN parse_texts pt ON pt.parse_version_id = pv.parse_version_id
      WHERE dv.matter_id = ? AND dv.quarantined_at IS NULL AND NOT EXISTS (SELECT 1 FROM document_versions n WHERE n.supersedes = dv.document_version_id) ORDER BY dv.created_at, pv.created_at DESC LIMIT 60`,
    [m.matter_id],
  );
  return guessParties(rows.map((r) => String(r.t ?? "")), m.stance);
}
