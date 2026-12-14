import { createPool } from "mysql2/promise";
import type { ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { env } from "../config/env.js";

// A pool keeps a few connections open and reuses them.
export const pool = createPool({
  host: env.db.host,
  port: env.db.port,
  user: env.db.user,
  password: env.db.password,
  database: env.db.name,
  dateStrings: true, // dates come back as text like "2026-10-07"
  connectionLimit: 10,
});

export type Params = unknown[];

// The two things every module needs: read rows, and change data.
export interface Db {
  query<T>(sql: string, params?: Params): Promise<T[]>;
  run(sql: string, params?: Params): Promise<ResultSetHeader>;
}

export const db: Db = {
  async query<T>(sql: string, params: Params = []): Promise<T[]> {
    const [rows] = await pool.query<RowDataPacket[]>(sql, params);
    return rows as unknown as T[];
  },
  async run(sql: string, params: Params = []): Promise<ResultSetHeader> {
    const [result] = await pool.query<ResultSetHeader>(sql, params);
    return result;
  },
};

// Short names for the most common use.
export const query = db.query;
export const run = db.run;

// Runs several statements as one unit: all succeed, or none is kept.
export async function withTransaction<T>(work: (tx: Db) => Promise<T>): Promise<T> {
  const conn = await pool.getConnection();
  const tx: Db = {
    async query<R>(sql: string, params: Params = []): Promise<R[]> {
      const [rows] = await conn.query<RowDataPacket[]>(sql, params);
      return rows as unknown as R[];
    },
    async run(sql: string, params: Params = []): Promise<ResultSetHeader> {
      const [result] = await conn.query<ResultSetHeader>(sql, params);
      return result;
    },
  };
  try {
    await conn.beginTransaction();
    const result = await work(tx);
    await conn.commit();
    return result;
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
}
