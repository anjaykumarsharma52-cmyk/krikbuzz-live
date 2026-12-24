import { Pool } from 'pg';
import path from 'path';
import { config } from '../config';

// Node 22.5+/25 built-in SQLite module for zero-setup local persistence
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { DatabaseSync } = require('node:sqlite');

export interface QueryResult<T = Record<string, any>> {
  rows: T[];
  rowCount: number;
}

class DatabaseAdapter {
  private pgPool: Pool | null = null;
  private sqliteDb: any = null;
  public readonly isPostgres: boolean;

  constructor() {
    this.isPostgres = Boolean(config.databaseUrl);
    if (this.isPostgres) {
      this.pgPool = new Pool({
        connectionString: config.databaseUrl,
        ssl: config.databaseUrl.includes('localhost') || config.databaseUrl.includes('127.0.0.1')
          ? false
          : { rejectUnauthorized: false },
      });
    } else {
      const dbPath = path.resolve(process.cwd(), 'krikbuzz.db');
      this.sqliteDb = new DatabaseSync(dbPath);
      this.sqliteDb.exec('PRAGMA journal_mode = WAL;');
      this.sqliteDb.exec('PRAGMA foreign_keys = ON;');
    }
  }

  /**
   * Executes parameterized SQL using $1, $2... placeholders.
   * Automatically translates $N placeholders to ? for SQLite when DATABASE_URL is unset.
   */
  async query<T = Record<string, any>>(sql: string, params: any[] = []): Promise<QueryResult<T>> {
    if (this.isPostgres && this.pgPool) {
      const res = await this.pgPool.query(sql, params);
      return { rows: res.rows as T[], rowCount: res.rowCount ?? res.rows.length };
    }

    // Translate $1, $2... to ? and expand repeated params in order for SQLite
    const orderedParams: any[] = [];
    const sqliteSql = sql.replace(/\$(\d+)/g, (_match, idxStr) => {
      const idx = parseInt(idxStr, 10) - 1;
      const val = params[idx];
      if (typeof val === 'boolean') {
        orderedParams.push(val ? 1 : 0);
      } else {
        orderedParams.push(val ?? null);
      }
      return '?';
    });

    const trimmed = sqliteSql.trim().toUpperCase();
    const stmt = this.sqliteDb.prepare(sqliteSql);

    if (trimmed.startsWith('SELECT') || trimmed.includes('RETURNING')) {
      const rows = stmt.all(...orderedParams) as T[];
      return { rows, rowCount: rows.length };
    } else {
      const info = stmt.run(...orderedParams);
      return { rows: [], rowCount: Number(info.changes ?? 0) };
    }
  }

  async execRaw(sql: string): Promise<void> {
    if (this.isPostgres && this.pgPool) {
      await this.pgPool.query(sql);
    } else {
      this.sqliteDb.exec(sql);
    }
  }

  async close(): Promise<void> {
    if (this.pgPool) {
      await this.pgPool.end();
    }
    if (this.sqliteDb) {
      this.sqliteDb.close();
    }
  }
}

export const db = new DatabaseAdapter();
