// Applies customer bundles (built and encrypted on the agency PC / the Mac, see scripts/lib/bundles.ts) to the hosted database.
// Used by POST /api/agent/push and by `npm run push:cloud`.
//
// Per customer, the Revidim-owned rows are replaced as a whole. Kept untouched:
//   - policy_checks (verdicts made in the web app, keyed by policy_key)
//   - rows with origin = 'cloud' (notes / documents added in the web app)
//   - doc_links (OCR links) and doc_storage (uploaded files), re-attached by the document's stable doc_ref
//   - agency_tasks
// Nothing here ever writes to the agency PC: changes made in the web app become agency_tasks cards.

import { decryptDeep } from './crypto';

export type Db = { query(sql: string, params?: unknown[]): Promise<{ rows: any[] }> };
type Row = Record<string, unknown>;
export type PushBundle = {
  lak_num: number; hash: string; customer: Row; search_tokens: string[];
  policies: Row[]; policy_endorsements: Row[]; life_policies: Row[]; life_coverages: Row[]; documents: Row[];
  claims: Row[]; notes: Row[]; communications: Row[]; contacts: Row[]; activity_log: Row[];
};
export type LookupPush = Record<string, { hash: string; rows: Row[] }>;
export const LOOKUPS = ['code_labels', 'companies', 'products', 'life_products', 'agents', 'employers'];

const colCache = new WeakMap<Db, Map<string, Map<string, string>>>();
async function columns(db: Db, table: string): Promise<Map<string, string>> {
  let m = colCache.get(db);
  if (!m) { m = new Map(); colCache.set(db, m); }
  if (!m.has(table)) {
    const { rows } = await db.query(`SELECT column_name, data_type FROM information_schema.columns
      WHERE table_schema = current_schema() AND table_name = $1`, [table]);
    m.set(table, new Map(rows.map((r) => [r.column_name, r.data_type])));
  }
  return m.get(table)!;
}

/** Multi-row insert of plain objects; keys that aren't columns of the table are ignored. */
async function insertRows(db: Db, table: string, rows: Row[], opts: { returning?: string; upsertKey?: string } = {}): Promise<any[]> {
  if (!rows.length) return [];
  const cols = await columns(db, table);
  const names = [...new Set(rows.flatMap((r) => Object.keys(r)))].filter((c) => cols.has(c));
  const out: any[] = [];
  const chunk = Math.max(1, Math.min(1000, Math.floor(30000 / names.length)));
  for (let i = 0; i < rows.length; i += chunk) {
    const params: unknown[] = [];
    const values = rows.slice(i, i + chunk).map((r) => '(' + names.map((c) => {
      let v = r[c] ?? null;
      if (v !== null && (cols.get(c) === 'jsonb' || cols.get(c) === 'json')) v = JSON.stringify(v);
      params.push(v);
      return '$' + params.length;
    }).join(',') + ')').join(',');
    const conflict = opts.upsertKey
      ? ` ON CONFLICT (${opts.upsertKey}) DO UPDATE SET ${names.filter((c) => c !== opts.upsertKey).map((c) => `"${c}" = EXCLUDED."${c}"`).join(', ')}`
      : '';
    const ret = opts.returning ? ` RETURNING ${opts.returning}` : '';
    const res = await db.query(`INSERT INTO ${table} (${names.map((c) => `"${c}"`).join(',')}) VALUES ${values}${conflict}${ret}`, params);
    out.push(...res.rows);
  }
  return out;
}

/** Remove the Revidim-owned rows of these customers (cloud-owned rows stay). */
async function clearRevidimRows(db: Db, laks: number[]) {
  for (const t of ['policies', 'life_policies', 'claims', 'communications', 'contacts', 'activity_log', 'search_index']) // endorsements / coverages cascade
    await db.query(`DELETE FROM ${t} WHERE lak_num = ANY($1)`, [laks]);
  await db.query(`DELETE FROM documents WHERE lak_num = ANY($1) AND origin = 'revidim'`, [laks]);
  await db.query(`DELETE FROM notes WHERE lak_num = ANY($1) AND origin = 'revidim'`, [laks]);
}

/** Replace these customers' data. Runs in one transaction. */
export async function applyBundles(db: Db, bundles: PushBundle[]): Promise<number> {
  if (!bundles.length) return 0;
  const laks = bundles.map((b) => b.lak_num);
  await db.query('BEGIN');
  try {
    await clearRevidimRows(db, laks);
    await insertRows(db, 'customers', bundles.map((b) => ({ ...b.customer, lak_num: b.lak_num })), { upsertKey: 'lak_num' });

    const pol = await insertRows(db, 'policies', bundles.flatMap((b) => b.policies), { returning: 'id, policy_key' });
    const polId = new Map(pol.map((r) => [r.policy_key, r.id]));
    await insertRows(db, 'policy_endorsements', bundles.flatMap((b) => b.policy_endorsements)
      .map((e) => ({ ...e, policy_id: polId.get(e.policy_key) })).filter((e) => e.policy_id != null));

    const life = await insertRows(db, 'life_policies', bundles.flatMap((b) => b.life_policies), { returning: 'id, policy_key' });
    const lifeId = new Map(life.map((r) => [r.policy_key, r.id]));
    await insertRows(db, 'life_coverages', bundles.flatMap((b) => b.life_coverages)
      .map((c) => ({ ...c, life_policy_id: lifeId.get(c.policy_key) })).filter((c) => c.life_policy_id != null));

    await insertRows(db, 'documents', bundles.flatMap((b) => b.documents).map((d) => ({ ...d, origin: 'revidim', in_storage: false })));
    for (const t of ['claims', 'notes', 'communications', 'contacts', 'activity_log'] as const)
      await insertRows(db, t, bundles.flatMap((b) => b[t]));
    const tokens = [...new Map(bundles.flatMap((b) => b.search_tokens.map((token) => [b.lak_num + ':' + token, { lak_num: b.lak_num, token }]))).values()];
    await insertRows(db, 'search_index', tokens);

    await relinkDocuments(db, laks);
    await db.query(`UPDATE policies p SET renewed_by = (
        SELECT n.id FROM policies n WHERE n.lak_num = p.lak_num AND n.subtype = p.subtype AND n.id <> p.id
          AND n.status NOT IN ('deleted','quote') AND n.start_date BETWEEN p.end_date - 60 AND p.end_date + 60
          AND n.end_date > p.end_date ORDER BY n.start_date LIMIT 1)
      WHERE p.end_date IS NOT NULL AND p.status <> 'deleted' AND p.lak_num = ANY($1)`, [laks]);
    await db.query(`SELECT refresh_customer_status(x) FROM unnest($1::int[]) x`, [laks]);
    await closeArrivedPolicies(db, laks);
    await insertRows(db, 'agent_sync_state', bundles.map((b) => ({ lak_num: b.lak_num, hash: b.hash, updated_at: new Date().toISOString() })), { upsertKey: 'lak_num' });
    await db.query('COMMIT');
  } catch (e) {
    await db.query('ROLLBACK');
    throw e;
  }
  return bundles.length;
}

/** Cards for policies added on the site close by themselves once Revidim has a policy with that number for the customer. */
async function closeArrivedPolicies(db: Db, laks: number[]) {
  const open = (await db.query(`SELECT id, lak_num, payload FROM agency_tasks WHERE kind = 'policy_new' AND status = 'open' AND lak_num = ANY($1)`, [laks])).rows;
  if (!open.length) return;
  const norm = (v: unknown) => String(v ?? '').replace(/\D/g, '').replace(/^0+/, '');
  const have = new Set((await db.query(`SELECT lak_num, policy_number FROM policies WHERE lak_num = ANY($1)
    UNION ALL SELECT lak_num, policy_number FROM life_policies WHERE lak_num = ANY($1)`, [open.map((t) => t.lak_num)])).rows
    .map((r) => `${r.lak_num}|${norm(r.policy_number)}`));
  for (const t of open) {
    const p = decryptDeep(t.payload) as unknown;
    const payload = (typeof p === 'string' ? JSON.parse(p) : p) as { policy_number?: string };
    if (norm(payload?.policy_number).length >= 3 && have.has(`${t.lak_num}|${norm(payload.policy_number)}`))
      await db.query(`UPDATE agency_tasks SET status = 'done', resolved_by = 'revidim', resolved_at = now(),
        resolution_note = 'הפוליסה הגיעה מרבידים' WHERE id = $1`, [t.id]);
  }
}

/** Re-attach cloud-owned facts (OCR links, uploaded copies) to freshly replaced document rows. */
async function relinkDocuments(db: Db, laks: number[] | null) {
  const scope = laks ? 'AND d.lak_num = ANY($1)' : '';
  const p = laks ? [laks] : [];
  await db.query(`UPDATE documents d SET policy_key = l.policy_key, link_source = l.link_source FROM doc_links l
    WHERE l.doc_ref = d.doc_ref AND d.policy_key IS NULL ${scope}`, p);
  await db.query(`UPDATE documents d SET in_storage = true FROM doc_storage s
    WHERE s.doc_ref = d.doc_ref AND s.file_size IS NOT DISTINCT FROM d.file_size AND NOT d.in_storage ${scope}`, p);
}

/** Rows that belong to no existing customer (general contacts, notes, faxes, scans): replaced as one set. */
export const ORPHAN_TABLES = ['documents', 'claims', 'notes', 'communications', 'contacts', 'activity_log'] as const;
export type OrphansPush = { hash: string } & { [K in typeof ORPHAN_TABLES[number]]: Row[] };
export async function applyOrphans(db: Db, o: OrphansPush) {
  await db.query('BEGIN');
  try {
    for (const t of ORPHAN_TABLES) {
      const own = t === 'documents' || t === 'notes' ? `AND origin = 'revidim'` : '';
      await db.query(`DELETE FROM ${t} t WHERE (lak_num IS NULL OR NOT EXISTS (SELECT 1 FROM customers c WHERE c.lak_num = t.lak_num)) ${own}`);
      await insertRows(db, t, t === 'documents' ? o[t].map((d) => ({ ...d, origin: 'revidim', in_storage: false })) : o[t]);
    }
    await db.query(`UPDATE documents d SET policy_key = l.policy_key, link_source = l.link_source FROM doc_links l
      WHERE l.doc_ref = d.doc_ref AND d.policy_key IS NULL AND NOT EXISTS (SELECT 1 FROM customers c WHERE c.lak_num = d.lak_num)`);
    await db.query(`UPDATE documents d SET in_storage = true FROM doc_storage s WHERE s.doc_ref = d.doc_ref
      AND s.file_size IS NOT DISTINCT FROM d.file_size AND NOT EXISTS (SELECT 1 FROM customers c WHERE c.lak_num = d.lak_num)`);
    await insertRows(db, 'agent_lookup_state', [{ name: 'orphans', hash: o.hash, updated_at: new Date().toISOString() }], { upsertKey: 'name' });
    await db.query('COMMIT');
  } catch (e) { await db.query('ROLLBACK'); throw e; }
}

/** Customers that no longer exist in Revidim. A customer with notes/documents added in the web app keeps its row. */
export async function removeCustomers(db: Db, laks: number[]) {
  if (!laks.length) return;
  await db.query('BEGIN');
  try {
    await clearRevidimRows(db, laks);
    await db.query(`DELETE FROM customers c WHERE c.lak_num = ANY($1)
      AND NOT EXISTS (SELECT 1 FROM notes n WHERE n.lak_num = c.lak_num)
      AND NOT EXISTS (SELECT 1 FROM documents d WHERE d.lak_num = c.lak_num)`, [laks]);
    await db.query(`DELETE FROM agent_sync_state WHERE lak_num = ANY($1)`, [laks]);
    await db.query('COMMIT');
  } catch (e) { await db.query('ROLLBACK'); throw e; }
}

export async function applyLookups(db: Db, lookups: LookupPush) {
  for (const [t, { hash, rows }] of Object.entries(lookups)) {
    if (!LOOKUPS.includes(t)) continue;
    await db.query('BEGIN');
    try {
      await db.query(`DELETE FROM ${t}`);
      await insertRows(db, t, rows);
      await insertRows(db, 'agent_lookup_state', [{ name: t, hash, updated_at: new Date().toISOString() }], { upsertKey: 'name' });
      await db.query('COMMIT');
    } catch (e) { await db.query('ROLLBACK'); throw e; }
  }
}

/** Files now in storage (uploaded by the agent / the Mac). */
export async function recordStored(db: Db, items: { doc_ref: string; file_size: number | string | null }[]) {
  if (!items.length) return;
  await insertRows(db, 'doc_storage', items.map((i) => ({ ...i, uploaded_at: new Date().toISOString() })), { upsertKey: 'doc_ref' });
  await db.query(`UPDATE documents d SET in_storage = true FROM doc_storage s
    WHERE s.doc_ref = d.doc_ref AND s.file_size IS NOT DISTINCT FROM d.file_size AND d.doc_ref = ANY($1)`, [items.map((i) => i.doc_ref)]);
}

/** OCR links from the Mac (replaces the whole set). */
export async function replaceDocLinks(db: Db, links: { doc_ref: string; policy_key: string }[]) {
  await db.query('BEGIN');
  try {
    await db.query(`DELETE FROM doc_links`);
    await insertRows(db, 'doc_links', links.map((l) => ({ ...l, link_source: 'ocr' })));
    await db.query(`UPDATE documents SET policy_key = NULL, link_source = NULL WHERE link_source = 'ocr'`);
    await relinkDocuments(db, null);
    await db.query('COMMIT');
  } catch (e) { await db.query('ROLLBACK'); throw e; }
}

/** What the cloud holds, so the agent sends only what changed. */
export async function agentState(db: Db) {
  // sequential: works on a single client as well as a pool
  const cust = await db.query(`SELECT lak_num, hash FROM agent_sync_state`);
  const look = await db.query(`SELECT name, hash FROM agent_lookup_state`);
  const tasks = await db.query(`SELECT count(*)::int n FROM agency_tasks WHERE status = 'open'`);
  const stored = await db.query(`SELECT count(*)::int n FROM doc_storage`);
  return {
    customers: Object.fromEntries(cust.rows.map((r) => [r.lak_num, r.hash])),
    lookups: Object.fromEntries(look.rows.map((r) => [r.name, r.hash])),
    open_tasks: tasks.rows[0].n,
    stored_count: stored.rows[0].n,
  };
}

/** Uploaded files, in pages (doc_ref order) — the agent's first run uses it to skip files that are already in storage. */
export async function storedPage(db: Db, after: string, limit = 20000) {
  const { rows } = await db.query(`SELECT doc_ref, file_size FROM doc_storage WHERE doc_ref COLLATE "C" > $1 ORDER BY doc_ref COLLATE "C" LIMIT $2`, [after, limit]);
  return rows.map((r) => [r.doc_ref, r.file_size == null ? null : Number(r.file_size)] as [string, number | null]);
}
