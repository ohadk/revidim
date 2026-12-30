import pg from 'pg';

// numeric → number, date → 'YYYY-MM-DD' string (no timezone shifting)
pg.types.setTypeParser(1700, (v) => (v == null ? null : Number(v)));
pg.types.setTypeParser(1082, (v) => v);

const g = globalThis as unknown as { __pool?: pg.Pool };
export const pool = g.__pool ?? new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 8 });
if (process.env.NODE_ENV !== 'production') g.__pool = pool;

export async function q<T = any>(sql: string, params: unknown[] = []): Promise<T[]> {
  return (await pool.query(sql, params)).rows as T[];
}
