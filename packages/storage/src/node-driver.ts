import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import {
  normalizeSqlParams,
  type SqlDriver,
  type SqlRunResult,
  type SqlStatement,
  type SqlValue,
} from './driver.js';

export interface NodeSqliteOptions {
  /** Path to SQLite file, or `':memory:'` for an in-memory database. */
  filename: string;
  /** Enable WAL journal mode for file-backed databases (default true). */
  walMode?: boolean;
  /** Busy timeout in milliseconds (default 5000). */
  busyTimeoutMs?: number;
}

/**
 * Node.js 24 built-in `node:sqlite` (`DatabaseSync`) driver.
 * Zero native compilation (`node-gyp`) required on macOS, Linux, or Raspberry Pi ARM64.
 *
 * Exported exclusively from `@opentelematics/storage/node` so Cloudflare Workers
 * bundles never import `node:sqlite`.
 */
export class NodeSqliteSqlDriver implements SqlDriver {
  private readonly db: DatabaseSync;

  constructor(options: NodeSqliteOptions | string) {
    const opts: NodeSqliteOptions =
      typeof options === 'string' ? { filename: options } : options;

    this.db = new DatabaseSync(opts.filename);
    this.db.exec('PRAGMA foreign_keys = ON;');

    const busyTimeout = opts.busyTimeoutMs ?? 5000;
    this.db.exec(`PRAGMA busy_timeout = ${Math.max(0, Math.floor(busyTimeout))};`);

    if (opts.filename !== ':memory:' && (opts.walMode ?? true)) {
      this.db.exec('PRAGMA journal_mode = WAL;');
    }
  }

  async execute(sql: string, params?: readonly SqlValue[]): Promise<SqlRunResult> {
    const stmt = this.db.prepare(sql);
    const normalized = normalizeSqlParams(params) as SQLInputValue[];
    const res = stmt.run(...normalized);
    return {
      changes: Number(res.changes),
      lastInsertRowid: res.lastInsertRowid,
    };
  }

  async query<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params?: readonly SqlValue[],
  ): Promise<T[]> {
    const stmt = this.db.prepare(sql);
    const normalized = normalizeSqlParams(params) as SQLInputValue[];
    return stmt.all(...normalized) as T[];
  }

  async batch(statements: readonly SqlStatement[]): Promise<SqlRunResult[]> {
    if (statements.length === 0) return [];
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const results: SqlRunResult[] = [];
      for (const s of statements) {
        const stmt = this.db.prepare(s.sql);
        const normalized = normalizeSqlParams(s.params) as SQLInputValue[];
        const res = stmt.run(...normalized);
        results.push({
          changes: Number(res.changes),
          lastInsertRowid: res.lastInsertRowid,
        });
      }
      this.db.exec('COMMIT');
      return results;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  close(): void {
    this.db.close();
  }
}
