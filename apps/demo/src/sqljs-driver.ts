import {
  normalizeSqlParams,
  type SqlDriver,
  type SqlRunResult,
  type SqlStatement,
  type SqlValue,
} from '@opentelematics/storage';
import type { Database, SqlValue as SqlJsValue } from 'sql.js';

/** In-memory SQLite for the browser. Everything is gone when the page is closed or reloaded. */
export class SqlJsDriver implements SqlDriver {
  constructor(private readonly db: Database) {
    this.db.run('PRAGMA foreign_keys = ON;');
  }

  async execute(sql: string, params?: readonly SqlValue[]): Promise<SqlRunResult> {
    return this.run(sql, params);
  }

  async query<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params?: readonly SqlValue[],
  ): Promise<T[]> {
    const stmt = this.db.prepare(sql);
    try {
      stmt.bind(normalizeSqlParams(params) as SqlJsValue[]);
      const rows: T[] = [];
      while (stmt.step()) rows.push(stmt.getAsObject() as T);
      return rows;
    } finally {
      stmt.free();
    }
  }

  async batch(statements: readonly SqlStatement[]): Promise<SqlRunResult[]> {
    if (statements.length === 0) return [];
    this.db.run('BEGIN IMMEDIATE');
    try {
      const results = statements.map((s) => this.run(s.sql, s.params));
      this.db.run('COMMIT');
      return results;
    } catch (err) {
      this.db.run('ROLLBACK');
      throw err;
    }
  }

  private run(sql: string, params?: readonly SqlValue[]): SqlRunResult {
    this.db.run(sql, normalizeSqlParams(params) as SqlJsValue[]);
    return { changes: this.db.getRowsModified() };
  }
}
