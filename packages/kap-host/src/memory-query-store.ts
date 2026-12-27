/**
 * 内存查询库（审计 S3 第 1 步 1-6）：引擎的会话索引读模型（会话标题、提示词片段、工作目录等）自带实现把它写进 `home/database` 下的
 * SQLite 明文文件；它本是可重建的读模型——宿主进程内存持有即可，宿主重启后由会话索引从（已加密的）会话存储重建。
 * 引擎制品里已不带 SQLite 实现（ZP-29），必须由宿主提供本类。
 *
 * 过滤语义直接复用引擎的纯函数（`queryMatch`、`queryGetPath`），排序与分页口径与引擎自带实现一致；值按 JSON 语义存取（存入与取出都复制）。
 */
import { decodeGroupCursor, encodeGroupCursor, queryGetPath, queryMatch, QueryStoreRebuiltError, type GroupCursor } from "../vendor/kap-embed/kap-embed.mjs";

type Row = { key: string; value: unknown; columns: Record<string, number> | undefined };
type Bounds = { gt?: number; gte?: number; lt?: number; lte?: number };

const CHECKPOINT = "__checkpoint__";
const clone = <T>(v: T): T => (v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T));

/** 数值列：写入时显式给出的列优先，否则取值里的同名字段。 */
const columnOf = (row: Row, name: string): unknown => row.columns?.[name] ?? queryGetPath(row.value, name);

function inBounds(v: unknown, b: Bounds): boolean {
  if (Object.values(b).every((x) => x === undefined)) return true;
  if (typeof v !== "number") return false;
  if (b.gt !== undefined && !(v > b.gt)) return false;
  if (b.gte !== undefined && !(v >= b.gte)) return false;
  if (b.lt !== undefined && !(v < b.lt)) return false;
  if (b.lte !== undefined && !(v <= b.lte)) return false;
  return true;
}

function compare(a: unknown, b: unknown): number {
  if (a === b) return 0;
  if (a === undefined || a === null) return -1;
  if (b === undefined || b === null) return 1;
  return (a as number | string) < (b as number | string) ? -1 : 1;
}

/** 分组键：目录大小写不敏感的 Windows 路径（盘符或 UNC）按小写归并，其余原样。 */
function groupKeyOf(value: unknown, groupBy: string, fallback: string): string {
  const dir = String(queryGetPath(value, groupBy) || queryGetPath(value, fallback) || "");
  return /^[A-Za-z]:\/|^\/\//.test(dir) ? dir.toLowerCase() : dir;
}

function compareGroupCursor(a: GroupCursor, b: GroupCursor): number {
  return b.groupLatestAt - a.groupLatestAt || compare(a.groupKey, b.groupKey) || b.updatedAt - a.updatedAt || compare(a.id, b.id);
}

export class MemoryQueryStore {
  declare readonly _serviceBrand: undefined;
  private readonly data = new Map<string, Map<string, Row>>();

  private coll(name: string): Map<string, Row> {
    let c = this.data.get(name);
    if (!c) {
      c = new Map();
      this.data.set(name, c);
    }
    return c;
  }

  async put<T>(collection: string, key: string, value: T, options?: { columns?: Record<string, number> }): Promise<void> {
    this.coll(collection).set(key, { key, value: clone(value), columns: options?.columns ? { ...options.columns } : undefined });
  }

  async batch(ops: readonly ({ kind: "put"; collection: string; key: string; value: unknown; columns?: Record<string, number> } | { kind: "delete"; collection: string; key: string })[]): Promise<void> {
    for (const op of ops) {
      if (op.kind === "put") await this.put(op.collection, op.key, op.value, op.columns ? { columns: op.columns } : undefined);
      else await this.delete(op.collection, op.key);
    }
  }

  async delete(collection: string, key: string): Promise<void> {
    this.data.get(collection)?.delete(key);
  }

  async get<T>(collection: string, key: string): Promise<T | undefined> {
    return clone(this.data.get(collection)?.get(key)?.value as T | undefined);
  }

  async getMany<T>(collection: string, keys: readonly string[]): Promise<Map<string, T>> {
    const out = new Map<string, T>();
    const c = this.data.get(collection);
    for (const k of keys) {
      const r = c?.get(k);
      if (r) out.set(k, clone(r.value as T));
    }
    return out;
  }

  query<T>(collection: string): MemoryQuery<T> {
    return new MemoryQuery<T>(() => [...(this.data.get(collection)?.values() ?? [])]);
  }

  async count(collection: string, filter?: Record<string, unknown>): Promise<number> {
    return [...(this.data.get(collection)?.values() ?? [])].filter((r) => queryMatch(r.value, filter)).length;
  }

  async pageByColumn<T>(collection: string, q: { column: string; dir?: "asc" | "desc"; bounds?: Bounds; filter?: Record<string, unknown>; limit: number }): Promise<{ items: readonly T[] }> {
    const dir = q.dir === "desc" ? -1 : 1;
    const rows = [...(this.data.get(collection)?.values() ?? [])]
      .filter((r) => inBounds(columnOf(r, q.column), q.bounds ?? {}) && queryMatch(r.value, q.filter))
      .sort((a, b) => dir * (compare(columnOf(a, q.column), columnOf(b, q.column)) || compare(a.key, b.key)));
    return { items: rows.slice(0, Math.max(0, q.limit)).map((r) => clone(r.value as T)) };
  }

  /** 按目录分组翻页：组按最近更新倒序，组内按更新时间倒序、编号升序。 */
  async pageByGroup<T>(
    collection: string,
    q: { groupBy: string; groupFallback: string; filter?: Record<string, unknown>; limit: number; cursor?: string },
  ): Promise<{ items: { value: T; groupKey: string; groupLatestAt: number; groupTotal: number; cursor: GroupCursor }[]; total: number; nextCursor?: string }> {
    const groups = new Map<string, { rows: { row: Row; updatedAt: number }[]; latestAt: number }>();
    let total = 0;
    for (const row of this.data.get(collection)?.values() ?? []) {
      if (!queryMatch(row.value, q.filter)) continue;
      total += 1;
      const key = groupKeyOf(row.value, q.groupBy, q.groupFallback);
      const updatedAt = Number(queryGetPath(row.value, "updatedAt") ?? 0);
      const g = groups.get(key) ?? { rows: [], latestAt: updatedAt };
      g.rows.push({ row, updatedAt });
      g.latestAt = Math.max(g.latestAt, updatedAt);
      groups.set(key, g);
    }
    const after = q.cursor === undefined ? undefined : decodeGroupCursor(q.cursor);
    const all = [...groups].flatMap(([groupKey, g]) =>
      g.rows.map(({ row, updatedAt }) => ({ row, groupKey, groupLatestAt: g.latestAt, groupTotal: g.rows.length, cursor: { groupLatestAt: g.latestAt, groupKey, updatedAt, id: row.key } })),
    );
    const page = all
      .sort((a, b) => compareGroupCursor(a.cursor, b.cursor))
      .filter((x) => after === undefined || compareGroupCursor(x.cursor, after) > 0);
    const limit = Math.max(0, q.limit);
    const items = page.slice(0, limit).map(({ row, ...rest }) => ({ value: clone(row.value as T), ...rest }));
    const last = items.at(-1);
    return { items, total, ...(page.length > limit && last ? { nextCursor: encodeGroupCursor(last.cursor) } : {}) };
  }

  async ensureIndex(collection: string, def: { kind: string; name: string }): Promise<void> {
    if (def.kind === "text") {
      throw new Error(`query-store is a structural read model: text index "${def.name}" on collection "${collection}" is rejected`);
    }
  }

  async listKeys(collection: string): Promise<readonly string[]> {
    return [...(this.data.get(collection)?.keys() ?? [])].sort();
  }

  async dropCollection(collection: string): Promise<void> {
    this.data.delete(collection);
  }

  async getCheckpoint(source: string): Promise<({ seq: number } & Record<string, unknown>) | undefined> {
    return this.get(CHECKPOINT, source);
  }

  async setCheckpoint(source: string, checkpoint: { seq: number } & Record<string, unknown>, expectedStoreEpoch?: number): Promise<void> {
    if (expectedStoreEpoch !== undefined && expectedStoreEpoch !== 0) throw new QueryStoreRebuiltError();
    await this.put(CHECKPOINT, source, checkpoint);
  }

  storeEpoch(): number {
    return 0;
  }

  async close(): Promise<void> {
    this.data.clear();
  }
}

class MemoryQuery<T> {
  private filter: Record<string, unknown> = {};
  private column?: { name: string; bounds: Bounds };
  private sortField?: string;
  private sortDir: "asc" | "desc" = "asc";
  private lim?: number;
  private skip = 0;

  private readonly rows: () => Row[];

  constructor(rows: () => Row[]) {
    this.rows = rows;
  }

  where(filter: Record<string, unknown>): this {
    this.filter = { ...this.filter, ...filter };
    return this;
  }

  whereColumn(column: string, bounds: Bounds): this {
    this.column = { name: column, bounds };
    return this;
  }

  orderBy(field: string, dir: "asc" | "desc" = "asc"): this {
    this.sortField = field;
    this.sortDir = dir;
    return this;
  }

  limit(n: number): this {
    this.lim = n;
    return this;
  }

  cursor(cursor: string | undefined): this {
    this.skip = cursor !== undefined && cursor.length > 0 ? Number(cursor) : 0;
    return this;
  }

  async execute(): Promise<{ items: readonly T[]; nextCursor?: string }> {
    const dir = this.sortField !== undefined && this.sortDir === "desc" ? -1 : 1;
    const sortKey = (r: Row) => (this.sortField === undefined ? undefined : columnOf(r, this.sortField));
    let rows = this.rows()
      .filter((r) => queryMatch(r.value, this.filter) && (!this.column || inBounds(columnOf(r, this.column.name), this.column.bounds)))
      .sort((a, b) => dir * (compare(sortKey(a), sortKey(b)) || compare(a.key, b.key)));
    rows = rows.slice(this.skip);
    let nextCursor: string | undefined;
    if (this.lim !== undefined && rows.length > this.lim) {
      rows = rows.slice(0, this.lim);
      nextCursor = String(this.skip + this.lim);
    }
    return { items: rows.map((r) => clone(r.value as T)), ...(nextCursor ? { nextCursor } : {}) };
  }
}
