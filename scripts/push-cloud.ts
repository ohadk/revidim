// Sends the local (plain) database to the hosted database, encrypted — the same way the agency PC's sync agent does,
// plus the Mac-only extras (OCR links, uploaded-file records, policy checks).
//
//   npm run push:cloud               only customers whose fingerprint changed
//   (once the agency PC's agent has connected, only OCR links / uploads / policy checks are sent: --force-data overrides)
//   npm run push:cloud -- --rebuild  first time / schema change: recreate the data tables (refused if the web app
//                                    already holds its own notes, documents or agency cards; add --force to override)
//
// Target: CLOUD_DATABASE_URL or NEON_DATABASE_URL_UNPOOLED from .env.local. Encryption: AES-256-GCM with DATA_KEY
// (src/lib/crypto.ts); the key is never written to the database.
import { config } from 'dotenv';
import { readFileSync } from 'node:fs';
import pg from 'pg';
config({ path: '.env.local' });
const { usePgTextTypes } = await import('./lib/dbtypes.ts');
usePgTextTypes();
const { buildBundles, bundleHash, encryptBundle, lookupTables, docRef, ENC, buildOrphans, orphansHash, encryptOrphans } = await import('./lib/bundles.ts');
const { applyBundles, applyOrphans, applyLookups, removeCustomers, recordStored, replaceDocLinks, agentState, storedPage } =
  await import('../src/lib/agent-apply.ts');
const { encrypt } = await import('../src/lib/crypto.ts');

const target = process.env.CLOUD_DATABASE_URL ?? process.env.NEON_DATABASE_URL_UNPOOLED;
if (!target) throw new Error('set NEON_DATABASE_URL_UNPOOLED (or CLOUD_DATABASE_URL) in .env.local');
if (!process.env.DATA_KEY) throw new Error('set DATA_KEY in .env.local');
const args = process.argv.slice(2);
const rebuild = args.includes('--rebuild'), force = args.includes('--force'), forceData = args.includes('--force-data');

const src = new pg.Client({ connectionString: process.env.DATABASE_URL });
const local = /@(127\.0\.0\.1|localhost)[:/]/.test(target);
const dst = new pg.Client({ connectionString: target, ssl: local ? false : { rejectUnauthorized: true } });
await src.connect();
await dst.connect();
const t0 = Date.now();
const log = (s: string) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s] ${s}`);

const DATA_TABLES = ['code_labels', 'companies', 'products', 'life_products', 'agents', 'employers', 'customers', 'policies',
  'policy_endorsements', 'life_policies', 'life_coverages', 'documents', 'claims', 'notes', 'communications', 'contacts',
  'activity_log', 'search_index', 'import_runs', 'agent_sync_state', 'agent_lookup_state', 'doc_links'];

if (rebuild) {
  const has = async (sql: string) => { try { return (await dst.query(sql)).rows[0].n > 0; } catch { return false; } };
  const cloudOwned = await has(`SELECT count(*)::int n FROM agency_tasks`) || await has(`SELECT count(*)::int n FROM notes WHERE origin = 'cloud'`)
    || await has(`SELECT count(*)::int n FROM documents WHERE origin = 'cloud'`);
  if (cloudOwned && !force) throw new Error('the hosted DB holds notes/documents/cards made in the web app — refusing --rebuild (use --force only after exporting them)');
  log('rebuilding data tables (policy checks, agency cards and uploaded-file records are kept)');
  await dst.query(`DROP TABLE IF EXISTS ${DATA_TABLES.join(', ')} CASCADE`);
}
// schema: CREATE ... IF NOT EXISTS (+ cloud specifics: personal columns hold ciphertext, no plaintext search indexes)
await dst.query(readFileSync('db/schema.sql', 'utf8'));
await dst.query(`DROP INDEX IF EXISTS customers_name_trgm; DROP INDEX IF EXISTS customers_idnum_idx;`);
const types = new Map((await dst.query(`SELECT table_name || '.' || column_name k, data_type FROM information_schema.columns
  WHERE table_schema = current_schema()`)).rows.map((r) => [r.k, r.data_type]));
for (const [t, [cols, jcols]] of Object.entries(ENC)) for (const c of [...cols, ...jcols])
  if (types.get(`${t}.${c}`) && types.get(`${t}.${c}`) !== 'text') await dst.query(`ALTER TABLE ${t} ALTER COLUMN ${c} TYPE text USING ${c}::text`);
await dst.query(`CREATE TABLE IF NOT EXISTS search_index (lak_num int NOT NULL, token text NOT NULL);
  CREATE INDEX IF NOT EXISTS search_index_token_idx ON search_index(token);
  CREATE INDEX IF NOT EXISTS search_index_lak_idx ON search_index(lak_num);`);

const state = await agentState(dst);
// Once the agency PC's agent is syncing, its data is newer than this Mac's copy: send only the Mac-only extras.
const agentLive = !forceData && !rebuild && (await dst.query(`SELECT count(*)::int n FROM agent_heartbeat WHERE agent <> 'mac'`)).rows[0].n > 0;
if (agentLive) log('the agency PC agent is connected: customer data is left to it (OCR links, uploads and policy checks only; --force-data overrides)');

if (!agentLive) {
// ---- lookup tables
const lookups = await lookupTables(src);
const changedLookups = Object.fromEntries(Object.entries(lookups).filter(([t, v]) => state.lookups[t] !== v.hash));
await applyLookups(dst, changedLookups);
log(`lookup tables: ${Object.keys(changedLookups).length} changed`);

// ---- customers
const bundles = await buildBundles(src);
const changed = [...bundles.values()].map((b) => ({ b, hash: bundleHash(b) })).filter(({ b, hash }) => state.customers[b.lak_num] !== hash);
const removed = Object.keys(state.customers).map(Number).filter((k) => !bundles.has(k));
log(`customers: ${bundles.size} local, ${changed.length} changed, ${removed.length} removed`);
for (let i = 0; i < changed.length; i += 250) {
  await applyBundles(dst, changed.slice(i, i + 250).map(({ b, hash }) => ({ ...encryptBundle(b), hash })));
  process.stdout.write(`\r  ${Math.min(i + 250, changed.length)}/${changed.length}`);
}
if (changed.length) process.stdout.write('\n');
await removeCustomers(dst, removed);
{ // rows without a customer — after the customers, so "no existing customer" is evaluated on the new set
  const o = await buildOrphans(src);
  const hash = orphansHash(o);
  if (state.lookups.orphans !== hash || removed.length) await applyOrphans(dst, { ...encryptOrphans(o), hash });
  log(`unassigned rows: ${Object.values(o).reduce((n, r) => n + r.length, 0)} (${state.lookups.orphans === hash ? 'unchanged' : 'sent'})`);
}
}

// ---- uploaded files (document_uploads, by doc_ref) and OCR links
{
  const cloud = new Map<string, number | null>();
  for (let after = ''; ;) {
    const page = await storedPage(dst, after);
    for (const [r, s] of page) cloud.set(r, s);
    if (page.length < 20000) break;
    after = page[page.length - 1][0];
  }
  const { rows } = await src.query(`SELECT d.lak_num, d.rt_num, d.file_key, d.doc_date, u.file_size FROM documents d
    JOIN document_uploads u ON u.file_path = d.file_path AND u.file_size IS NOT DISTINCT FROM d.file_size`);
  const items = rows.map((r) => ({ doc_ref: docRef(r), file_size: r.file_size == null ? null : Number(r.file_size) }))
    .filter((i) => !cloud.has(i.doc_ref) || cloud.get(i.doc_ref) !== i.file_size);
  for (let i = 0; i < items.length; i += 5000) await recordStored(dst, items.slice(i, i + 5000));
  log(`uploaded files: ${rows.length} local, ${items.length} new to the cloud`);

  const links = (await src.query(`SELECT lak_num, rt_num, file_key, doc_date, policy_key FROM documents WHERE link_source = 'ocr'`)).rows
    .map((r) => ({ doc_ref: docRef(r), policy_key: r.policy_key }));
  await replaceDocLinks(dst, links);
  log(`OCR links: ${links.length}`);
}

// ---- policy checks: keep the cloud's, add local ones the cloud doesn't have
for (const r of (await src.query(`SELECT policy_key, verdict, note, checked_by, checked_at FROM policy_checks`)).rows) {
  await dst.query(`INSERT INTO policy_checks (policy_key, verdict, note, checked_by, checked_at) VALUES ($1,$2,$3,$4,$5)
    ON CONFLICT (policy_key) DO NOTHING`, [r.policy_key, r.verdict, encrypt(r.note), r.checked_by, r.checked_at]);
}
await dst.query(`SELECT refresh_customer_status(NULL)`);

// ---- last import run (shown on the sync page)
{
  const { rows } = await src.query(`SELECT started_at, finished_at, stats FROM import_runs ORDER BY id DESC LIMIT 1`);
  if (rows[0]) await dst.query(`INSERT INTO import_runs (started_at, finished_at, stats) VALUES ($1, $2, $3)`,
    [rows[0].started_at, rows[0].finished_at, JSON.stringify(rows[0].stats)]);
}
await dst.query('ANALYZE');
const size = (await dst.query(`SELECT pg_size_pretty(pg_database_size(current_database())) s`)).rows[0].s;
await src.end();
await dst.end();
log(`done, cloud DB size ${size}`);
