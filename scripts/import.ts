// Import Revidim (read-only) → local Postgres.   npm run import
import { config } from 'dotenv';
import pg from 'pg';
import { runImport } from './lib/importer.ts';
config({ path: '.env.local' });

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
try {
  const stats = await runImport(client, process.env.REVIDIM_ROOT!);
  console.log('\nDone.', stats);
} catch (e) {
  console.error(e);
  try { await client.query('ROLLBACK'); } catch {}
  process.exitCode = 1;
} finally {
  await client.end();
}
