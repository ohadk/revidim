// Rebuilds the schema. Imported data tables are dropped (the importer reloads them);
// policy_checks (manual verification) and import_runs are kept.
import { config } from 'dotenv';
import { readFileSync } from 'node:fs';
import pg from 'pg';
config({ path: '.env.local' });
const c = new pg.Client({ connectionString: process.env.DATABASE_URL });
await c.connect();
await c.query(`DROP TABLE IF EXISTS companies, products, life_products, agents, employers, customers, policies, policy_endorsements,
  life_coverages, life_policies, documents, claims, notes, communications, contacts, activity_log, users CASCADE`);
await c.query(readFileSync('db/schema.sql', 'utf8'));
await c.end();
console.log('schema applied (policy_checks preserved)');
