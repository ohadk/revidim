// Copies the local (plain) database to the hosted database with every personal field encrypted.
//
//   npm run push:cloud            uses NEON_DATABASE_URL_UNPOOLED (or CLOUD_DATABASE_URL) from .env.local
//
// - Data tables in the cloud DB are rebuilt from the local DB; policy_checks made in the hosted app are KEPT
//   (local checks are added only where the cloud has none).
// - Encryption: AES-256-GCM with DATA_KEY (see src/lib/crypto.ts). The key is never written to the database.
// - search_index holds keyed fingerprints (HMAC) of names / ID / phones / car numbers / email so search still works.
import { config } from 'dotenv';
import { readFileSync } from 'node:fs';
import pg from 'pg';
config({ path: '.env.local' });
pg.types.setTypeParser(1082, (v) => v); // dates as 'YYYY-MM-DD'
pg.types.setTypeParser(1700, (v) => v); // numeric as exact string
pg.types.setTypeParser(20, (v) => v);   // bigint as string
const { encrypt, encryptJson, indexTokens } = await import('../src/lib/crypto.ts');

const target = process.env.CLOUD_DATABASE_URL ?? process.env.NEON_DATABASE_URL_UNPOOLED;
if (!target) throw new Error('set NEON_DATABASE_URL_UNPOOLED (or CLOUD_DATABASE_URL) in .env.local');
if (!process.env.DATA_KEY) throw new Error('set DATA_KEY in .env.local');

// table → [encrypted text columns, encrypted json columns]
const ENC: Record<string, [string[], string[]]> = {
  customers: [['id_number', 'first_name', 'last_name', 'full_name', 'birth_date', 'profession', 'address', 'zip', 'mail_name',
    'mail_address', 'mail_zip', 'phone_home', 'phone_home2', 'phone_work', 'phone_work2', 'phone_mobile', 'phone_mobile2',
    'phone_mobile3', 'fax', 'email', 'website', 'workplace', 'work_address', 'remarks'],
    ['spouse', 'children', 'bank_accounts', 'driving_license', 'raw']],
  policies: [['car_number', 'insured_name', 'insured_id_number', 'insured_address'], []],
  policy_endorsements: [[], ['raw']],
  life_coverages: [[], ['raw']],
  claims: [['car_number', 'place', 'name', 'description'], ['raw']],
  communications: [['subject', 'sender', 'recipient', 'attachment', 'body', 'remarks'], ['raw']],
  contacts: [['name', 'phone_home', 'phone_work', 'phone_mobile', 'phone_mobile2', 'fax', 'email', 'address', 'remarks'], ['raw']],
  documents: [['file_key', 'description', 'file_path'], ['raw']],
  notes: [['text'], ['raw']],
  activity_log: [['params'], []],
};
// copied in this order (FK-safe); tables not in ENC are copied as-is
const TABLES = ['code_labels', 'companies', 'products', 'life_products', 'agents', 'employers', 'customers', 'policies',
  'policy_endorsements', 'life_policies', 'life_coverages', 'documents', 'claims', 'notes', 'communications', 'contacts',
  'activity_log', 'import_runs'];

const src = new pg.Client({ connectionString: process.env.DATABASE_URL });
const local = /@(127\.0\.0\.1|localhost)[:/]/.test(target);
const dst = new pg.Client({ connectionString: target, ssl: local ? false : { rejectUnauthorized: true } });
await src.connect();
await dst.connect();
const t0 = Date.now();

// ---- schema (same as local), then personal columns become text so they can hold ciphertext
await dst.query(`DROP TABLE IF EXISTS code_labels, companies, products, life_products, agents, employers, customers, policies,
  policy_endorsements, life_coverages, life_policies, documents, claims, notes, communications, contacts, activity_log,
  search_index, import_runs CASCADE`);
await dst.query(readFileSync('db/schema.sql', 'utf8'));
await dst.query(`DROP INDEX IF EXISTS customers_name_trgm; DROP INDEX IF EXISTS customers_idnum_idx;`);
for (const [t, [cols, jcols]] of Object.entries(ENC)) {
  for (const c of [...cols, ...jcols]) await dst.query(`ALTER TABLE ${t} ALTER COLUMN ${c} TYPE text USING ${c}::text`);
}
await dst.query(`CREATE TABLE search_index (lak_num int NOT NULL, token text NOT NULL);
  CREATE INDEX search_index_token_idx ON search_index(token);`);

// ---- copy
const jsonCols = new Map<string, Set<string>>(); // jsonb columns that are NOT encrypted need JSON.stringify
for (const r of (await src.query(`SELECT table_name, column_name FROM information_schema.columns
    WHERE table_schema='public' AND data_type IN ('jsonb','json')`)).rows) {
  if (!jsonCols.has(r.table_name)) jsonCols.set(r.table_name, new Set());
  jsonCols.get(r.table_name)!.add(r.column_name);
}

async function insert(table: string, cols: string[], rows: unknown[][]) {
  const per = Math.max(1, Math.floor(60000 / cols.length));
  const chunk = Math.min(per, 1000);
  for (let i = 0; i < rows.length; i += chunk) {
    const part = rows.slice(i, i + chunk);
    const params: unknown[] = [];
    const values = part.map((r) => '(' + r.map((v) => { params.push(v); return '$' + params.length; }).join(',') + ')').join(',');
    await dst.query(`INSERT INTO ${table} (${cols.map((c) => `"${c}"`).join(',')}) VALUES ${values}`, params);
  }
}

const counts: Record<string, number> = {};
for (const t of TABLES) {
  const res = await src.query(`SELECT * FROM ${t}`);
  const cols = res.fields.map((f) => f.name);
  const [enc, jenc] = ENC[t] ?? [[], []];
  const encSet = new Set(enc), jencSet = new Set(jenc), plainJson = jsonCols.get(t) ?? new Set();
  const rows = res.rows.map((r) => cols.map((c) => {
    const v = r[c];
    if (encSet.has(c)) return encrypt(v);
    if (jencSet.has(c)) return encryptJson(v);
    if (plainJson.has(c) && v != null) return JSON.stringify(v);
    return v;
  }));
  await insert(t, cols, rows);
  counts[t] = rows.length;
  process.stdout.write(`  ${t}: ${rows.length}\n`);
}

// ---- search index (from the plain local data)
{
  const tokens: [number, string][] = [];
  const cust = await src.query(`SELECT lak_num, full_name, first_name, last_name, mail_name, email, id_number, phone_home, phone_home2,
      phone_work, phone_work2, phone_mobile, phone_mobile2, phone_mobile3, fax FROM customers`);
  for (const c of cust.rows) {
    for (const tk of indexTokens([c.full_name, c.first_name, c.last_name, c.mail_name],
      [c.id_number, c.phone_home, c.phone_home2, c.phone_work, c.phone_work2, c.phone_mobile, c.phone_mobile2, c.phone_mobile3, c.fax], c.email))
      tokens.push([c.lak_num, tk]);
  }
  const pol = await src.query(`SELECT lak_num, insured_name, insured_id_number, car_number FROM policies WHERE lak_num IS NOT NULL`);
  for (const p of pol.rows) for (const tk of indexTokens([p.insured_name], [p.insured_id_number, p.car_number])) tokens.push([p.lak_num, tk]);
  const con = await src.query(`SELECT lak_num, name, phone_home, phone_work, phone_mobile, phone_mobile2, email FROM contacts WHERE lak_num IS NOT NULL`);
  for (const c of con.rows) for (const tk of indexTokens([c.name], [c.phone_home, c.phone_work, c.phone_mobile, c.phone_mobile2], c.email)) tokens.push([c.lak_num, tk]);
  const uniq = [...new Map(tokens.map((x) => [x[0] + ':' + x[1], x])).values()];
  await insert('search_index', ['lak_num', 'token'], uniq);
  counts.search_index = uniq.length;
  console.log(`  search_index: ${uniq.length}`);
}

// ---- policy checks: keep the cloud's, add local ones the cloud doesn't have
{
  const local = await src.query(`SELECT policy_key, verdict, note, checked_by, checked_at FROM policy_checks`);
  for (const r of local.rows) {
    await dst.query(`INSERT INTO policy_checks (policy_key, verdict, note, checked_by, checked_at) VALUES ($1,$2,$3,$4,$5)
      ON CONFLICT (policy_key) DO NOTHING`, [r.policy_key, r.verdict, encrypt(r.note), r.checked_by, r.checked_at]);
  }
}

// ---- sequences, statuses, stats
for (const r of (await dst.query(`SELECT table_name, column_name, pg_get_serial_sequence(table_name, column_name) seq
    FROM information_schema.columns WHERE table_schema='public' AND column_default LIKE 'nextval%'`)).rows) {
  if (r.seq) await dst.query(`SELECT setval('${r.seq}', coalesce((SELECT max(${r.column_name}) FROM ${r.table_name}), 0) + 1, false)`);
}
await dst.query(`SELECT refresh_customer_status(NULL)`);
await dst.query('ANALYZE');
const size = (await dst.query(`SELECT pg_size_pretty(pg_database_size(current_database())) s`)).rows[0].s;
await src.end();
await dst.end();
console.log(`done in ${((Date.now() - t0) / 1000).toFixed(0)}s, cloud DB size ${size}`);
