/**
 * 事项令牌存储（v9 第 02 篇 §8.3–§8.4：令牌化工作区；第 04 篇 §5.1）：
 *
 * - 每事项一把令牌密钥（32 字节随机，账本页级加密保存）；代号 = 类别 + HMAC 短编号（@zr-legal/tokenizer），跨轮、跨会话稳定；
 * - 事项令牌表只增不改（代号 → 首次出现的原文写法）；表的行序号即“令牌表版本”，闸门据此刷新缓存；
 * - 当事人词典 = 事项头（委托人、相对方）+ matter_parties（关联方、证人、别名）；
 * - 还原（restore）只给可信界面渲染与文书引擎导出；Agent、工作区、代码与模型上下文一律只见代号。
 */
import { deriveOrgAliases, extractDefinedAliases, givenOf, isGenericAlias, MatterTokenizer, nicknameSurname, reframeTokens, restoreTokens, tellingForms, tokenInitials, type PartyEntry, type TokenEntry, type TokenizeOptions, type TokenizeResult } from "@zr-legal/tokenizer";
import type { MatterEgressContext } from "@zr-legal/egress-gate";
import type { KernelDb } from "../db.ts";
import { dataLevelOf, headerPartyKind, newMatterTokenKey, partiesFromMatter } from "./gate-host.ts";
import { historyKeys, restoreEntries, tokenKeyFp } from "./matter-token-sync.ts";

interface MatterRow {
  tenant_id: string;
  client_name: string | null;
  counterparty: string | null;
  confidentiality: string;
  full_pseudonym: number;
}

interface TokenRow {
  seq: number;
  token: string;
  category: TokenEntry["category"];
  value: string;
  normalized: string;
  source: TokenEntry["source"];
}

/** 找名字用的令牌化器不出代号，给一把固定的占位钥匙。 */
const FIND_ONLY = Buffer.alloc(32, 1);

const SPAN_CACHE_MAX = 8;
interface Tokenized {
  text: string;
  replaced: number;
  counts: Partial<Record<TokenEntry["category"], number>>;
  given: NonNullable<TokenizeResult["given"]>;
}
export class MatterTokenStore {
  private readonly db: KernelDb;
  /** 每个事项已经从头到尾认过一遍的材料（解析版本号），和认完时令牌表的版本。只记在内存里：重启、换了认名规则以后重认一遍 */
  private readonly read = new Map<string, { seen: Set<string>; version: number; mode: string }>();
  /** 反复取片段的几份材料：代号在原文里的位置（不存原文） */
  private readonly spanCache = new Map<string, { start: number; end: number; token: string }[]>();

  constructor(db: KernelDb) {
    this.db = db;
  }

  private matter(matterId: string): MatterRow {
    const m = this.db.get<MatterRow>(`SELECT tenant_id, client_name, counterparty, confidentiality, full_pseudonym FROM matters WHERE matter_id = ?`, [matterId]);
    if (!m) throw new Error(`事项不存在：${matterId}`);
    return m;
  }

  /** 事项令牌密钥（首次使用时生成；之后不变——代号稳定的前提）。 */
  keyFor(matterId: string): Buffer {
    const row = this.db.get<{ key_b64: string }>(`SELECT key_b64 FROM matter_token_keys WHERE matter_id = ?`, [matterId]);
    if (row) return Buffer.from(row.key_b64, "base64");
    const m = this.matter(matterId);
    const key = newMatterTokenKey();
    // 并发首用：只有第一条生效，随后重读
    this.db.run(`INSERT OR IGNORE INTO matter_token_keys (matter_id, tenant_id, key_b64) VALUES (?,?,?)`, [matterId, m.tenant_id, key.toString("base64")]);
    const again = this.db.get<{ key_b64: string }>(`SELECT key_b64 FROM matter_token_keys WHERE matter_id = ?`, [matterId])!;
    return Buffer.from(again.key_b64, "base64");
  }

  /**
   * 当事人词典：事项头 + 词典表。别名 = 律师确认的 + 学得待确认的（待确认的照常参与匹配，偏向召回；复核 S4-20）；
   * 律师停用的写法（自动派生的字号、驳回的学得别名）不参与。
   */
  parties(matterId: string): PartyEntry[] {
    const m = this.matter(matterId);
    return partiesFromMatter(m, this.dictRows(matterId).map(dictParty));
  }

  /** 登记过的当事人名称与别名（不含派生的字号）。 */
  ownNames(matterId: string): string[] {
    return this.parties(matterId).flatMap((p) => [p.name, ...(p.aliases ?? [])]);
  }

  private dictRows(matterId: string): DictRow[] {
    return this.db.all<DictRow>(
      `SELECT name, kind, aliases, learned_aliases, excluded_aliases, role FROM matter_parties WHERE matter_id = ? ORDER BY created_at`,
      [matterId],
    );
  }

  /** 全部化名：L3a 强制；其余按事项开关。 */
  fullPseudonym(matterId: string): boolean {
    const m = this.matter(matterId);
    return dataLevelOf(m.confidentiality) === "L3a" || m.full_pseudonym === 1;
  }

  /** 已经认出、发出前会换成代号的人名；当事人名单里已有的不重复列。 */
  recognizedPeople(matterId: string): string[] {
    const listed = new Set(this.listParties(matterId).flatMap((p) => [p.name, ...p.aliases, ...p.learned]));
    return [...new Set(this.rows(matterId).filter((r) => r.category === "person").map((r) => r.value))].filter((v) => !listed.has(v)).slice(0, 200);
  }

  private rows(matterId: string): TokenRow[] {
    return this.db.all<TokenRow>(`SELECT seq, token, category, value, normalized, source FROM matter_tokens WHERE matter_id = ? ORDER BY seq`, [matterId]);
  }

  table(matterId: string): TokenEntry[] {
    return this.rows(matterId).map(({ token, category, value, normalized, source }) => ({ token, category, value, normalized, source }));
  }

  /** 令牌表版本（单调递增：最大行序号；空表为 0）。 */
  tableVersion(matterId: string): number {
    return this.db.get<{ v: number | null }>(`SELECT MAX(seq) AS v FROM matter_tokens WHERE matter_id = ?`, [matterId])?.v ?? 0;
  }

  /**
   * 本事项全部现行材料里的姓名、证号、地址，发任何东西之前都先认一遍、记进令牌表，以后每条路都从表里取（隐私第十三～十五轮）。
   * 原来每条发出的路各自带上“旁边那几份的开头”去认人，隔一轮就漏一条：只勾了聊天的、聊天排在起诉状前面的、助手只读一段的、超过 60 份的，
   * “宛青、若汐”都原样发过。一份只认一次；被扣下的不认；已经有新版的旧稿也认（全名可能只写在旧稿里，内容照旧不发）。
   */
  private readAll(matterId: string): void {
    // 换了钥匙（团队事项收下同事那一把）、清过表，或改成了全部化名（公司名、案号也要换，原来那遍没有认）：重认
    const mode = `${tokenKeyFp(this.keyFor(matterId))}|${this.fullPseudonym(matterId)}`;
    let had = this.read.get(matterId);
    if (!had || had.mode !== mode || this.tableVersion(matterId) < had.version) had = { seen: new Set<string>(), version: 0, mode };
    const { seen } = had;
    const left = this.db
      .all<{ id: string }>(
        `SELECT pv.parse_version_id AS id FROM document_versions dv
           JOIN parse_versions pv ON pv.parse_version_id = (SELECT x.parse_version_id FROM parse_versions x WHERE x.document_version_id = dv.document_version_id ORDER BY x.created_at DESC, x.rowid DESC LIMIT 1)
          WHERE dv.matter_id = ? AND dv.quarantined_at IS NULL
          ORDER BY dv.created_at, dv.rowid`,
        [matterId],
      )
      .filter((r) => !seen.has(r.id));
    if (left.length === 0) return;
    const tz = this.build(matterId);
    const before = new Set(tz.table().map((e) => e.token));
    for (const r of left) tz.tokenize(this.db.get<{ content: string }>(`SELECT content FROM parse_texts WHERE parse_version_id = ?`, [r.id])?.content ?? "");
    this.persist(matterId, tz.table().filter((e) => !before.has(e.token)));
    // 写进表里了才算认过：写的那一下出错，下次重认
    for (const r of left) seen.add(r.id);
    had.version = this.tableVersion(matterId);
    this.read.set(matterId, had);
  }

  /** 闸门的令牌化上下文（authorize 时下发；密钥材料只到闸门进程为止）。 */
  gateContext(matterId: string): MatterEgressContext["tokenizer"] {
    this.readAll(matterId);
    return {
      keyB64: this.keyFor(matterId).toString("base64"),
      parties: this.parties(matterId),
      table: this.table(matterId),
      fullPseudonym: this.fullPseudonym(matterId),
      tableVersion: this.tableVersion(matterId),
      others: this.others(matterId),
    };
  }

  /**
   * 别的事项的当事人里，写到本事项的文字中也必须换成代号的（V56，D-561；第五轮安全评审 M1）：
   * 客户要求不上云或全部化名的，公司名与姓名都算；其余事项只算自然人（公司名本来就按原文发）。
   * 写的时候、发起的时候另有核对（other-matters.ts：不上云的直接拒绝，请律师改）；那些核对是一处一处列入口的，这里不列——
   * 请求里的每一段文字都过它，漏掉的入口最多是名字被换成代号，不会明文发出。
   */
  others(matterId: string): { value: string; category: "person" | "org" }[] {
    const rows = this.db.all<{ matter_id: string; client_name: string | null; counterparty: string | null; confidentiality: string; consent_status: string; full_pseudonym: number }>(
      `SELECT o.matter_id, o.client_name, o.counterparty, o.confidentiality, o.consent_status, o.full_pseudonym FROM matters o
         JOIN matters m ON m.matter_id = ? AND o.tenant_id = m.tenant_id AND o.matter_id <> m.matter_id`,
      [matterId],
    );
    if (rows.length === 0) return [];
    const dict = new Map<string, DictRow[]>();
    for (const r of this.db.all<DictRow & { matter_id: string }>(`SELECT matter_id, name, kind, aliases, learned_aliases, excluded_aliases, role FROM matter_parties`)) dict.set(r.matter_id, [...(dict.get(r.matter_id) ?? []), r]);
    const mine = new Set(new MatterTokenizer({ matterKey: FIND_ONLY, parties: this.parties(matterId) }).partyNames());
    const own = this.ownNames(matterId);
    const out = new Map<string, "person" | "org">();
    for (const o of rows) {
      const level = dataLevelOf(o.confidentiality, o.consent_status);
      const strict = level === "L3a" || level === "L3b" || o.full_pseudonym === 1;
      const parties = partiesFromMatter(o, (dict.get(o.matter_id) ?? []).map(dictParty)).filter((p) => strict || p.kind === "person");
      if (parties.length === 0) continue;
      for (const p of parties)
        for (const value of new MatterTokenizer({ matterKey: FIND_ONLY, parties: [p] }).partyNames()) {
          if (!mine.has(value) && (p.kind === "org" || nicknameSurname(value) === null) && !out.has(value)) out.set(value, p.kind);
          // 与本案某家公司简称相同：简称算本案的，写到能分清是那一家的（“粲禾餐饮”）仍要换
          if (p.kind === "org" && own.some((o) => o.includes(value))) for (const x of tellingForms(value, p.name, own)) if (!out.has(x)) out.set(x, "org");
        }
    }
    return [...out].map(([value, category]) => ({ value, category }));
  }

  /** 内核侧令牌化器（A1 材料快照与目标的令牌化视图）。用完调用 persist 把新条目写回。 */
  tokenizer(matterId: string): MatterTokenizer {
    this.readAll(matterId);
    return this.build(matterId);
  }

  private build(matterId: string): MatterTokenizer {
    // 案号与机构名称同一条件（L3a 或全部化名）令牌化：审计 P1-3，案号可在裁判文书网反查当事人
    const full = this.fullPseudonym(matterId);
    return new MatterTokenizer({ matterKey: this.keyFor(matterId), parties: this.parties(matterId), table: this.table(matterId), fullPseudonym: full, caseNumbers: full, others: this.others(matterId) });
  }

  /**
   * 写回新条目（只增：同一代号或同一“类别+规范化值”已存在即跳过）。条目须属于本事项密钥：
   * 代号由 HMAC 派生，内核按同一密钥重算校验——外来条目（例如被篡改的闸门消息）不能把任意代号映射到任意原文。
   */
  persist(matterId: string, entries: readonly TokenEntry[]): number {
    if (entries.length === 0) return 0;
    const check = new MatterTokenizer({ matterKey: this.keyFor(matterId), table: this.table(matterId) });
    // 第 74 批（D-326）：团队事项换成团队那一把钥匙之前已在跑的闸门令牌化器仍按本机历史钥匙出代号——这些代号按历史钥匙核过的
    // 进历史代号表（只供还原），不登记为冲突（否则这一单的成果在本机也还原不了）
    const cache: { olds?: { fp: string; tz: MatterTokenizer }[] } = {};
    const oldKeyOf = (e: TokenEntry): string | null => {
      const olds = (cache.olds ??= historyKeys(this.db, matterId).map((h) => ({ fp: h.fp, tz: new MatterTokenizer({ matterKey: h.key }) })));
      const normalized = check.tokenFor(e.category, e.value, e.source).normalized;
      return olds.find((o) => o.tz.verifies({ token: e.token, category: e.category, value: e.value, normalized }))?.fp ?? null;
    };
    let added = 0;
    let conflicts = 0;
    this.db.tx(() => {
      for (const e of entries) {
        if (!e || typeof e.token !== "string" || typeof e.value !== "string" || typeof e.category !== "string") continue;
        const expect = check.tokenFor(e.category, e.value, e.source);
        if (expect.token !== e.token) {
          const oldFp = oldKeyOf(e);
          if (oldFp) {
            this.db.run(`INSERT OR IGNORE INTO matter_token_history (matter_id, key_fp, token, category, value, normalized, source) VALUES (?,?,?,?,?,?,?)`, [
              matterId,
              oldFp,
              e.token,
              e.category,
              e.value,
              expect.normalized,
              String(e.source ?? "pattern"),
            ]);
            continue;
          }
          // 分叉（审查 S4-08）：闸门已用 e.token 指代 e.value 发出，而内核表里该代号（或该值）另有所指——登记为冲突代号，
          // 此后一律不还原（不会还原成另一个值）；递增策略版本让闸门重建令牌化器
          if (/^〔.+·[0-9A-Z]+〕$/.test(e.token)) {
            conflicts += this.db.run(`INSERT OR IGNORE INTO matter_token_conflicts (matter_id, token) VALUES (?,?)`, [matterId, e.token]).changes;
          }
          continue;
        }
        const r = this.db.run(
          `INSERT OR IGNORE INTO matter_tokens (matter_id, token, category, value, normalized, source) VALUES (?,?,?,?,?,?)`,
          [matterId, expect.token, expect.category, expect.value, expect.normalized, String(e.source ?? "pattern")],
        );
        added += r.changes;
        // 原先只在文件名里见过的，材料里也认出来了：改成全案替换（D-597）
        if (r.changes === 0 && e.source !== "file_name") this.db.run(`UPDATE matter_tokens SET source = ? WHERE matter_id = ? AND category = ? AND normalized = ? AND source = 'file_name'`, [String(e.source ?? "pattern"), matterId, expect.category, expect.normalized]);
      }
      if (conflicts > 0) this.db.run(`UPDATE matters SET policy_version = policy_version + 1 WHERE matter_id = ?`, [matterId]);
    });
    for (const o of cache.olds ?? []) o.tz.dispose();
    return added;
  }

  /** 另一位客户的名字，那个客户要求全部化名：登记成代号，以后本事项发出的文字里一律换掉（D-524）。早先按普通名字登记过的改过来。 */
  mustReplace(matterId: string, names: readonly { value: string; category: "person" | "org" }[]): void {
    const tz = this.tokenizer(matterId);
    this.db.tx(() => {
      this.persist(matterId, names.map((n) => ({ ...tz.tokenFor(n.category, n.value), source: "other_matter" as const })));
      let raised = 0;
      for (const n of names) raised += this.db.run(`UPDATE matter_tokens SET source = 'other_matter' WHERE matter_id = ? AND category = ? AND normalized = ? AND source <> 'other_matter'`, [matterId, n.category, tz.tokenFor(n.category, n.value).normalized]).changes;
      // 闸门按策略版本重建令牌化器，改过来的才生效
      if (raised > 0) this.db.run(`UPDATE matters SET policy_version = policy_version + 1 WHERE matter_id = ?`, [matterId]);
    });
  }

  /** 冲突代号（审查 S4-08）：不得还原。 */
  conflicts(matterId: string): Set<string> {
    return new Set(this.db.all<{ token: string }>(`SELECT token FROM matter_token_conflicts WHERE matter_id = ?`, [matterId]).map((r) => r.token));
  }

  /** 令牌化一段文本并写回新条目（内核侧调用的便捷形式）。 */
  tokenize(matterId: string, text: string, o: TokenizeOptions = {}): { text: string; replaced: number; counts: Partial<Record<TokenEntry["category"], number>> } {
    const [r] = this.tokenizeAll(matterId, [text], o);
    return r!;
  }

  /**
   * 几份一起换。聊天记录排在起诉状前面的，姓名是后一份才认识的：回头把前面那几份再认一遍。预跑和真正发出走同一段——
   * 原来只有预跑有第二遍，核对表说没有要核对的，“宛青”却原样发了出去（隐私第十四轮 M1）。
   */
  private together(tz: MatterTokenizer, texts: readonly string[], o: TokenizeOptions): Tokenized[] {
    const run = (t: string): Tokenized => {
      const r = tz.tokenize(t, o);
      return { text: r.text, replaced: r.replaced, counts: r.counts, given: r.given ?? [] };
    };
    const known: number[] = [];
    const out = texts.map((t) => {
      const r = run(t);
      known.push(tz.personForms().size);
      return r;
    });
    if (o.knownOnly === true) return out;
    const names = [...tz.personForms()];
    const sure = new Set(tz.knownPersons());
    // 同一份里前面拿不准、后面说清了的（“志明和宛青都在场……志明说”）也再认一遍，免得白问律师一次
    return out.map((r, i) => (names.slice(known[i]).some((n) => r.text.includes(n)) || r.given.some((g) => sure.has(g.value)) ? run(texts[i]!) : r));
  }

  /** 预跑（发送前“将发送什么”与发送视图，v9.2 §3.3）：与出站同一套令牌化器，不写回令牌表、不出站。 */
  preview(matterId: string, texts: readonly string[]): Tokenized[] {
    return this.together(this.tokenizer(matterId), texts, {});
  }

  /** 批量令牌化（同一令牌化器，跨文本稳定）并一次写回新条目。`knownOnly`：模型写的文字只替换已知名单（D-157）。 */
  tokenizeAll(matterId: string, texts: readonly string[], o: TokenizeOptions = {}): Tokenized[] {
    const tz = this.tokenizer(matterId);
    const before = new Set(tz.table().map((e) => e.token));
    const out = this.together(tz, texts, o);
    this.persist(matterId, tz.table().filter((e) => !before.has(e.token)));
    return out;
  }

  /**
   * 一份长文字只发其中几段的，代号按整份认（隐私第九轮 P2）：先切段再认，银行流水、名册的第二段没有列头，对方户名、出生年月原样发了出去。
   * ranges 是原文里的位置，从前到后、不重叠；切口落在一个代号中间的，整个代号归前一段。key 是这份文字的编号：同一份反复取片段时不重认，
   * 之后新认识的名字由出站那一道补上（令牌表里有的一律会换）。
   */
  tokenizeRanges(matterId: string, full: string, ranges: readonly { start: number; end: number }[], key?: string): string[] {
    this.readAll(matterId);
    // 又认过新放进来的材料，位置就重算：原来不认识的人，现在认识了
    const id = key ? `${matterId}|${key}|${full.length}|${this.read.get(matterId)?.seen.size ?? 0}` : null;
    let spans = id ? this.spanCache.get(id) : undefined;
    if (!spans) {
      const tz = this.tokenizer(matterId);
      const before = new Set(tz.table().map((e) => e.token));
      spans = tz.tokenize(full).spans.map(({ start, end, token }) => ({ start, end, token }));
      this.persist(matterId, tz.table().filter((e) => !before.has(e.token)));
      if (id) {
        this.spanCache.set(id, spans);
        for (const k of this.spanCache.keys()) if (this.spanCache.size > SPAN_CACHE_MAX) this.spanCache.delete(k);
      }
    }
    let used = 0;
    return ranges.map((r) => {
      let out = "";
      let at = Math.max(r.start, used);
      for (const s of spans!) {
        if (s.end <= at || s.start >= r.end) continue;
        out += full.slice(Math.min(at, s.start), s.start) + s.token;
        at = s.end;
      }
      out += full.slice(at, Math.max(at, r.end));
      used = Math.max(at, r.end);
      return out;
    });
  }

  /** 从一张表里单独取出来的几格：连着列头的整张先认，再换。姓名认过就到处都换；出生日期单独一格没有依据，按整张里认出来的换（隐私第九轮 P2）。 */
  tokenizeCells(matterId: string, sheets: readonly string[], cells: readonly string[]): string[] {
    const tz = this.tokenizer(matterId);
    const before = new Set(tz.table().map((e) => e.token));
    const born = new Map<string, string>();
    for (const sheet of sheets) for (const s of tz.tokenize(sheet).spans) if (s.category === "birth_date") born.set(sheet.slice(s.start, s.end).trim(), s.token);
    const out = cells.map((c) => born.get(c.trim()) ?? tz.tokenize(c).text);
    this.persist(matterId, tz.table().filter((e) => !before.has(e.token)));
    return out;
  }

  /** 还原（只给可信界面渲染与文书引擎导出）；冲突代号不还原，按“未知”报告（零错名：宁可不还原，不还原成另一个值）。 */
  restore(matterId: string, text: string): { text: string; restored: number; unknown: string[] } {
    const table = this.restoreTable(matterId);
    return restoreTokens(reframeTokens(text, table).text, table);
  }

  /** 助手交来的文字（工具参数）：写掉外框的代号补全；截短了的列出来，让它写完整。 */
  reframeArgs<T>(matterId: string, args: T): { args: T; short: { written: string; token: string; sample?: string }[] } {
    const table = this.restoreTable(matterId);
    const short = new Map<string, string>();
    const initials = new Map<string, { token: string; count: number; sample: string }>();
    const walk = (v: unknown): unknown => {
      if (typeof v === "string") {
        const r = reframeTokens(v, table);
        for (const x of r.short) short.set(x.written, x.token);
        for (const x of tokenInitials(v, table)) initials.set(x.written, { token: x.tokens.join("或"), count: x.count + (initials.get(x.written)?.count ?? 0), sample: x.sample });
        return r.text;
      }
      if (Array.isArray(v)) return v.map(walk);
      if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
      return v;
    };
    if (table.length === 0) return { args, short: [] };
    const walked = walk(args) as T;
    // 只出现一次的单个字母多半是编号或变量，不拦
    const letters = [...initials].filter(([, x]) => x.count >= 2).map(([written, x]) => ({ written, token: x.token, sample: x.sample }));
    return { args: walked, short: [...[...short].map(([written, token]) => ({ written, token })), ...letters] };
  }

  /**
   * 还原用的代号表（第 74 批，D-326）：现用令牌表 + 历史代号表（本机历史钥匙下的旧代号、同一原文的另一种代号形态），
   * 去掉冲突代号与“同一代号两处所指不同”的（零错名）。令牌化仍只用 table()。
   */
  restoreTable(matterId: string): TokenEntry[] {
    return restoreEntries(this.db, matterId, this.table(matterId), this.conflicts(matterId));
  }

  /** 本机现用令牌钥匙的指纹（诊断与用例；不能反推钥匙）。 */
  keyFingerprint(matterId: string): string {
    return tokenKeyFp(this.keyFor(matterId));
  }

  /** 当事人词典维护（事项负责人；L3a 事项须人工核对词典）。 */
  upsertParty(matterId: string, p: { name: string; kind: "person" | "org"; aliases?: readonly string[]; role?: string | null }, by: string): void {
    const name = String(p.name ?? "").trim();
    if (name.length < 2 || name.length > 64) throw new Error("当事人名称须为 2–64 字");
    if (p.kind !== "person" && p.kind !== "org") throw new Error("当事人类型须为 person 或 org");
    const aliases = [...new Set((p.aliases ?? []).map((a) => String(a).trim()).filter((a) => a.length >= 2 && a.length <= 64))].slice(0, 20);
    // 常用词与泛称不能作别名（复核 S4-20：“本人”“张某”“明天”会在全部材料中误替换、使一般性检索被误拒）
    const generic = aliases.filter((a) => isGenericAlias(a));
    if (generic.length > 0) throw new Error(`以下写法是常用词或泛称，不能作为别名：${generic.join("、")}`);
    this.matter(matterId);
    this.db.run(
      `INSERT INTO matter_parties (matter_id, name, kind, aliases, role, added_by) VALUES (?,?,?,?,?,?)
       ON CONFLICT (matter_id, name) DO UPDATE SET kind = excluded.kind, aliases = excluded.aliases, role = excluded.role`,
      [matterId, name, p.kind, JSON.stringify(aliases), p.role ?? null, by],
    );
    // 律师明确写入的别名不再是“待确认”
    const row = this.db.get<{ learned_aliases: string }>(`SELECT learned_aliases FROM matter_parties WHERE matter_id = ? AND name = ?`, [matterId, name]);
    if (row) {
      const learned = safeList(row.learned_aliases).filter((a) => !aliases.includes(a));
      this.db.run(`UPDATE matter_parties SET learned_aliases = ? WHERE matter_id = ? AND name = ?`, [JSON.stringify(learned), matterId, name]);
    }
  }

  /**
   * 律师在核对表里说“平安”是姓名、指的是樊平安：记成那一位的别名，不另立一个叫“平安”的人——否则“樊平安”会被拆成“樊〔代号〕”，
   * 两个志明并成一个，还会带到别的事项去（隐私第十四轮 M3）。叫这个名的几位都记。
   */
  confirmGiven(matterId: string, given: string, fulls: readonly string[], by: string): void {
    this.db.tx(() => {
      for (const full of fulls) {
        const row = this.db.get<{ aliases: string }>(`SELECT aliases FROM matter_parties WHERE matter_id = ? AND name = ?`, [matterId, full]);
        if (!row) this.db.run(`INSERT INTO matter_parties (matter_id, name, kind, aliases, role, added_by) VALUES (?,?,'person',?,NULL,?)`, [matterId, full, JSON.stringify([given]), by]);
        else this.db.run(`UPDATE matter_parties SET aliases = ? WHERE matter_id = ? AND name = ?`, [JSON.stringify([...new Set([...safeList(row.aliases), given])]), matterId, full]);
      }
    });
  }
  /** 本事项认识的人里叫这个名的全名。 */
  fullsOf(matterId: string, given: string): string[] {
    return this.tokenizer(matterId).knownPersons().filter((v) => givenOf(v) === given);
  }

  /**
   * 别名的人工处置（复核 S4-20；界面 W1 的词典页）：
   * confirm = 学得的别名转为确认；reject = 驳回学得的别名或停用自动派生的字号（此后不再学回、不参与匹配）；restore = 撤销停用。
   * 事项头里的当事人在词典中没有行时自动建行（以词典为准）。返回是否有变化。
   */
  aliasAction(matterId: string, name: string, alias: string, action: "confirm" | "reject" | "restore", by: string): boolean {
    const n = String(name ?? "").trim();
    const a = String(alias ?? "").trim();
    if (!n || !a) throw new Error("缺少当事人或别名");
    const listed = this.listParties(matterId).find((p) => p.name === n);
    if (!listed) throw new Error(`当事人不存在：${n}`);
    let row = this.db.get<DictRow>(`SELECT name, kind, aliases, learned_aliases, excluded_aliases, role FROM matter_parties WHERE matter_id = ? AND name = ?`, [matterId, n]);
    if (!row) {
      this.db.run(`INSERT INTO matter_parties (matter_id, name, kind, aliases, role, added_by) VALUES (?,?,?,?,?,?)`, [matterId, n, listed.kind, "[]", "事项头", by]);
      row = this.db.get<DictRow>(`SELECT name, kind, aliases, learned_aliases, excluded_aliases, role FROM matter_parties WHERE matter_id = ? AND name = ?`, [matterId, n])!;
    }
    const aliases = new Set(safeList(row.aliases));
    const learned = new Set(safeList(row.learned_aliases));
    const excluded = new Set(safeList(row.excluded_aliases));
    const before = JSON.stringify([...aliases, "|", ...learned, "|", ...excluded]);
    if (action === "confirm") {
      if (!learned.has(a)) throw new Error("只能确认学得的别名");
      learned.delete(a);
      aliases.add(a);
    } else if (action === "reject") {
      aliases.delete(a);
      learned.delete(a);
      excluded.add(a);
    } else {
      excluded.delete(a);
    }
    if (JSON.stringify([...aliases, "|", ...learned, "|", ...excluded]) === before) return false;
    this.db.run(`UPDATE matter_parties SET aliases = ?, learned_aliases = ?, excluded_aliases = ? WHERE matter_id = ? AND name = ?`, [
      JSON.stringify([...aliases]),
      JSON.stringify([...learned]),
      JSON.stringify([...excluded].slice(0, 50)),
      matterId,
      n,
    ]);
    return true;
  }

  /**
   * 从材料中学习当事人简称（审查 S4-02）：“全称（以下简称“X”）”中的全称是已知当事人时，X 作为别名写入词典；
   * 有新增即递增事项策略版本（闸门据此重建令牌化器）。返回新增的别名数。
   */
  learnAliases(matterId: string, texts: readonly string[], by: string): number {
    const parties = this.parties(matterId);
    const names = [...new Set(parties.map((p) => p.name))];
    if (names.length === 0) return 0;
    const found = texts.flatMap((t) => extractDefinedAliases(t, names));
    if (found.length === 0) return 0;
    let added = 0;
    this.db.tx(() => {
      for (const { name, alias } of found) {
        const kind = parties.find((p) => p.name === name)?.kind ?? "org";
        const row = this.db.get<DictRow>(`SELECT name, kind, aliases, learned_aliases, excluded_aliases, role FROM matter_parties WHERE matter_id = ? AND name = ?`, [matterId, name]);
        const confirmed = row ? safeList(row.aliases) : [];
        const learned = row ? safeList(row.learned_aliases) : [];
        const excluded = row ? safeList(row.excluded_aliases) : [];
        // 已确认、已学得或被律师驳回的写法都不再写入（复核 S4-20：学得的别名标“待确认”，界面提示律师确认）
        if (confirmed.includes(alias) || learned.includes(alias) || excluded.includes(alias)) continue;
        const next = [...learned, alias].slice(0, 20);
        if (row) this.db.run(`UPDATE matter_parties SET learned_aliases = ? WHERE matter_id = ? AND name = ?`, [JSON.stringify(next), matterId, name]);
        else {
          this.db.run(`INSERT INTO matter_parties (matter_id, name, kind, aliases, learned_aliases, role, added_by) VALUES (?,?,?,?,?,?,?)`, [
            matterId,
            name,
            kind,
            "[]",
            JSON.stringify(next),
            "材料中的简称定义",
            by,
          ]);
        }
        added += 1;
      }
      if (added > 0) this.db.run(`UPDATE matters SET policy_version = policy_version + 1 WHERE matter_id = ?`, [matterId]);
    });
    return added;
  }

  removeParty(matterId: string, name: string): boolean {
    return this.db.run(`DELETE FROM matter_parties WHERE matter_id = ? AND name = ?`, [matterId, String(name)]).changes > 0;
  }

  /**
   * 词典视图（界面 W1）：确认的别名、学得待确认的别名、自动派生的字号（机构）与律师停用的写法分别列出。
   * 事项头里的当事人若在词典中另有行，只列一次（以词典为准）。
   */
  listParties(matterId: string): PartyView[] {
    const m = this.matter(matterId);
    const dict = this.dictRows(matterId).map((r): PartyView => {
      const excluded = safeList(r.excluded_aliases);
      return {
        name: r.name,
        kind: r.kind,
        aliases: safeList(r.aliases),
        learned: safeList(r.learned_aliases).filter((a) => !excluded.includes(a)),
        derived: r.kind === "org" ? deriveOrgAliases(r.name).filter((d) => !excluded.includes(d)) : [],
        excluded,
        role: r.role,
        source: "dictionary",
      };
    });
    const names = new Set(dict.map((p) => p.name));
    const header: PartyView[] = partiesFromMatter(m)
      .filter((p) => !names.has(p.name))
      .map((p) => ({
        name: p.name,
        kind: headerPartyKind(p.name),
        aliases: [],
        learned: [],
        derived: headerPartyKind(p.name) === "org" ? deriveOrgAliases(p.name) : [],
        excluded: [],
        role: null,
        source: "matter_header",
      }));
    return [...header, ...dict];
  }

  /** 文本中命中的本事项当事人（无事项问答的当事人词典检查用；容忍写法变体）。 */
  partiesIn(matterId: string, text: string): string[] {
    return [...new Set(this.spansIn(matterId, text).map((h) => h.value))];
  }
  /** 同上，带位置与类别（自然人 / 机构）。名单没变就用同一个查找器：一句话要对着本人的全部事项各找一遍。 */
  spansIn(matterId: string, text: string): { start: number; end: number; value: string; category: "person" | "org" }[] {
    const parties = this.parties(matterId);
    const key = JSON.stringify(parties);
    let f = this.finders.get(matterId);
    if (f?.key !== key) {
      // 只用来找名字，不出代号，不需要事项的密钥
      f = { key, tz: new MatterTokenizer({ matterKey: FIND_ONLY, parties }) };
      this.finders.delete(matterId);
      if (this.finders.size >= 1000) this.finders.delete(this.finders.keys().next().value!);
      this.finders.set(matterId, f);
    }
    return f.tz.findParties(text);
  }
  private readonly finders = new Map<string, { key: string; tz: MatterTokenizer }>();

  /** 这个事项里与某个写法同属一方的全部写法（全称、别名、派生的字号）。 */
  spellingsOf(matterId: string, value: string): { value: string; category: "person" | "org" }[] {
    for (const p of this.parties(matterId)) {
      const all = new MatterTokenizer({ matterKey: FIND_ONLY, parties: [p] }).partyNames();
      if (all.includes(value)) return all.map((x) => ({ value: x, category: p.kind }));
    }
    return [];
  }

  /** 这个事项当事人（含简称、别名）的查找器：返回文本里命中的位置（本所范本库放入时查客户信息用；一个事项只建一次，复核 Q6-11）。 */
  partyFinder(matterId: string): (text: string) => { start: number; end: number }[] {
    const t = new MatterTokenizer({ matterKey: this.keyFor(matterId), parties: this.parties(matterId) });
    return (text) => t.findParties(text).map((h) => ({ start: h.start, end: h.end }));
  }
}

/** 词典的一行 → 当事人条目：停用的写法不算。 */
function dictParty(r: DictRow): PartyEntry {
  const excluded = new Set(safeList(r.excluded_aliases));
  const aliases = [...safeList(r.aliases), ...safeList(r.learned_aliases)].filter((a) => !excluded.has(a));
  return { name: r.name, kind: r.kind, aliases: [...new Set(aliases)], exclude: [...excluded] };
}

interface DictRow {
  name: string;
  kind: "person" | "org";
  aliases: string;
  learned_aliases: string;
  excluded_aliases: string;
  role: string | null;
}

export interface PartyView {
  name: string;
  kind: "person" | "org";
  /** 律师确认的别名。 */
  aliases: string[];
  /** 从材料“以下简称”学得、待律师确认的别名（照常参与匹配）。 */
  learned: string[];
  /** 机构名称自动派生的字号别名（未停用的）。 */
  derived: string[];
  /** 律师停用或驳回的写法。 */
  excluded: string[];
  role: string | null;
  source: "matter_header" | "dictionary";
}

export function safeList(s: string): string[] {
  try {
    const v = JSON.parse(s) as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}
