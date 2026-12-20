export type SqlValue = string | number | boolean | null | Uint8Array;

export interface SqlStatement {
  sql: string;
  params?: readonly SqlValue[];
}

export interface SqlRunResult {
  changes: number;
  lastInsertRowid?: number | bigint;
}

/**
 * Minimal async SQLite driver interface shared across:
 * - Cloudflare D1 (`D1SqlDriver`)
 * - Cloudflare Durable Object SQLite (`DoSqliteSqlDriver`)
 * - Node.js 24 `node:sqlite` (`NodeSqliteSqlDriver` via `@opentelematics/storage/node`)
 */
export interface SqlDriver {
  execute(sql: string, params?: readonly SqlValue[]): Promise<SqlRunResult>;
  query<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params?: readonly SqlValue[],
  ): Promise<T[]>;
  batch(statements: readonly SqlStatement[]): Promise<SqlRunResult[]>;
}

export function normalizeSqlParams(params?: readonly SqlValue[]): (string | number | null | Uint8Array)[] {
  if (!params || params.length === 0) return [];
  return params.map((value) => {
    if (value === undefined || value === null) return null;
    if (typeof value === 'boolean') return value ? 1 : 0;
    if (typeof value === 'number' && !Number.isFinite(value)) return null;
    return value;
  });
}

// ---------------------------------------------------------------------------
// Cloudflare D1 structural types (avoids hard dependency on @cloudflare/workers-types)
// ---------------------------------------------------------------------------

export interface D1PreparedStatementLike {
  bind(...values: unknown[]): D1PreparedStatementLike;
  run(): Promise<{ meta?: { changes?: number; last_row_id?: number } }>;
  all<T = Record<string, unknown>>(): Promise<{ results?: T[] }>;
}

export interface D1DatabaseLike {
  prepare(query: string): D1PreparedStatementLike;
  batch<T = unknown>(statements: D1PreparedStatementLike[]): Promise<
    Array<{
      results?: T[];
      meta?: { changes?: number; last_row_id?: number };
    }>
  >;
}

export class D1SqlDriver implements SqlDriver {
  constructor(private readonly db: D1DatabaseLike) {}

  async execute(sql: string, params?: readonly SqlValue[]): Promise<SqlRunResult> {
    const normalized = normalizeSqlParams(params);
    const stmt =
      normalized.length > 0 ? this.db.prepare(sql).bind(...normalized) : this.db.prepare(sql);
    const res = await stmt.run();
    return {
      changes: res.meta?.changes ?? 0,
      lastInsertRowid: res.meta?.last_row_id,
    };
  }

  async query<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params?: readonly SqlValue[],
  ): Promise<T[]> {
    const normalized = normalizeSqlParams(params);
    const stmt =
      normalized.length > 0 ? this.db.prepare(sql).bind(...normalized) : this.db.prepare(sql);
    const res = await stmt.all<T>();
    return res.results ?? [];
  }

  async batch(statements: readonly SqlStatement[]): Promise<SqlRunResult[]> {
    if (statements.length === 0) return [];
    const prepared = statements.map((s) => {
      const normalized = normalizeSqlParams(s.params);
      return normalized.length > 0
        ? this.db.prepare(s.sql).bind(...normalized)
        : this.db.prepare(s.sql);
    });
    const results = await this.db.batch(prepared);
    return results.map((r) => ({
      changes: r.meta?.changes ?? 0,
      lastInsertRowid: r.meta?.last_row_id,
    }));
  }
}

// ---------------------------------------------------------------------------
// Cloudflare Durable Object SqlStorage structural types
// ---------------------------------------------------------------------------

export interface DoSqlCursorLike<T = Record<string, unknown>> {
  toArray(): T[];
  rowsWritten?: number;
}

export interface DoSqlStorageLike {
  exec<T = Record<string, unknown>>(query: string, ...bindings: unknown[]): DoSqlCursorLike<T>;
}

export class DoSqliteSqlDriver implements SqlDriver {
  constructor(private readonly sqlStorage: DoSqlStorageLike) {}

  async execute(sql: string, params?: readonly SqlValue[]): Promise<SqlRunResult> {
    const normalized = normalizeSqlParams(params);
    const cursor = this.sqlStorage.exec(sql, ...normalized);
    return {
      changes: cursor.rowsWritten ?? 0,
    };
  }

  async query<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params?: readonly SqlValue[],
  ): Promise<T[]> {
    const normalized = normalizeSqlParams(params);
    const cursor = this.sqlStorage.exec<T>(sql, ...normalized);
    return cursor.toArray();
  }

  async batch(statements: readonly SqlStatement[]): Promise<SqlRunResult[]> {
    const results: SqlRunResult[] = [];
    for (const stmt of statements) {
      results.push(await this.execute(stmt.sql, stmt.params));
    }
    return results;
  }
}
