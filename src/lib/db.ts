import pg from 'pg';
import { decryptDeep } from './crypto';

// numeric → number, date → 'YYYY-MM-DD' string (no timezone shifting)
pg.types.setTypeParser(1700, (v) => (v == null ? null : Number(v)));
pg.types.setTypeParser(1082, (v) => v);

const g = globalThis as unknown as { __pool?: pg.Pool };
export const pool = g.__pool ?? new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 8 });
if (process.env.NODE_ENV !== 'production') g.__pool = pool;

// On the hosted (encrypted) database every enc:* value is decrypted here, so the rest of the app sees plain data.
const decrypting = !!process.env.DATA_KEY;

export async function q<T = any>(sql: string, params: unknown[] = []): Promise<T[]> {
  const rows = (await pool.query(sql, params)).rows as T[];
  return decrypting ? rows.map(decryptDeep) : rows;
}
