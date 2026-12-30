// Customer "bundles": everything the hosted app stores about one customer, built from an imported database.
// Shared by the Windows sync agent and `npm run push:cloud`, so both compute identical fingerprints.
//
//   buildBundles(db)        → Map<lak_num, Bundle>   (plain data, no database ids)
//   bundleHash(bundle)      → keyed fingerprint (HMAC) of the canonical JSON
//   encryptBundle(bundle)   → same shape with personal fields encrypted (what is sent to the cloud)
//   lookupTables(db)        → small shared tables (companies, products, labels, …) with their fingerprints
import { createHmac } from 'node:crypto';
import { encrypt, encryptJson, indexTokens, token } from '../../src/lib/crypto.ts';
import type { Queryable } from './importer.ts';

/** table → [encrypted text columns, encrypted JSON columns] on the hosted database */
export const ENC: Record<string, [string[], string[]]> = {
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

export const CHILD_TABLES = ['policies', 'policy_endorsements', 'life_policies', 'life_coverages', 'documents', 'claims', 'notes',
  'communications', 'contacts', 'activity_log'] as const;
export type ChildTable = typeof CHILD_TABLES[number];
export const LOOKUP_TABLES = ['code_labels', 'companies', 'products', 'life_products', 'agents', 'employers'] as const;

export type Row = Record<string, unknown>;
export type Bundle = { lak_num: number; customer: Row } & { [K in ChildTable]: Row[] };

// columns never sent: database ids / foreign keys / values the cloud recomputes or owns
const DROP: Record<string, string[]> = {
  // status depends on the policy checks made in the cloud → the cloud recomputes it
  customers: ['status', 'status_reason', 'needs_check_count'],
  policies: ['id', 'renewed_by'],
  policy_endorsements: ['id', 'policy_id'],
  life_policies: ['id', 'status'],
  life_coverages: ['id', 'life_policy_id'],
  documents: ['id', 'origin', 'in_storage'],
  claims: ['id'], notes: ['id', 'origin', 'created_by'], communications: ['id'], contacts: ['id'], activity_log: ['id'],
};

const strip = (t: string, r: Row) => { for (const c of DROP[t] ?? []) delete r[c]; return r; };

/** Stable id of a Revidim document record across syncs (database ids change on every import). */
export const docRef = (d: Row) => token('doc', `${d.lak_num}|${d.rt_num ?? ''}|${d.file_key ?? ''}|${d.doc_date ?? ''}`);

export async function buildBundles(db: Queryable, onlyLak?: number[]): Promise<Map<number, Bundle>> {
  const where = (alias = '') => (onlyLak ? `WHERE ${alias}lak_num = ANY($1)` : '');
  const params = onlyLak ? [onlyLak] : [];
  const out = new Map<number, Bundle>();
  const custs = (await db.query(`SELECT * FROM customers ${where()} ORDER BY lak_num`, params)).rows;
  for (const c of custs) {
    strip('customers', c);
    out.set(c.lak_num, { lak_num: c.lak_num, customer: c, policies: [], policy_endorsements: [], life_policies: [], life_coverages: [],
      documents: [], claims: [], notes: [], communications: [], contacts: [], activity_log: [] } as Bundle);
  }
  const add = (t: ChildTable, rows: Row[]) => { for (const r of rows) out.get(r.lak_num as number)?.[t].push(strip(t, r)); };
  add('policies', (await db.query(`SELECT * FROM policies ${where()} ORDER BY policy_key COLLATE "C"`, params)).rows);
  add('policy_endorsements', (await db.query(`SELECT e.*, p.policy_key, p.lak_num FROM policy_endorsements e JOIN policies p ON p.id = e.policy_id
    ${where('p.')} ORDER BY p.policy_key COLLATE "C", e.endorsement_no, e.rt_num, e.id`, params)).rows);
  add('life_policies', (await db.query(`SELECT * FROM life_policies ${where()} ORDER BY policy_key COLLATE "C"`, params)).rows);
  add('life_coverages', (await db.query(`SELECT c.*, l.policy_key, l.lak_num FROM life_coverages c JOIN life_policies l ON l.id = c.life_policy_id
    ${where('l.')} ORDER BY l.policy_key COLLATE "C", c.line_no, c.id`, params)).rows);
  const docs = (await db.query(`SELECT * FROM documents ${where()} ORDER BY rt_num, id`, params)).rows;
  for (const d of docs) {
    d.doc_ref = docRef(d);
    // OCR links are made on the Mac and kept by the cloud (matched by doc_ref); never part of the agent's data
    if (d.link_source === 'ocr') { d.policy_key = null; d.link_source = null; }
  }
  add('documents', docs);
  for (const t of ['claims', 'notes', 'communications', 'contacts', 'activity_log'] as const) {
    const extra = t === 'notes' ? `${where() ? 'AND' : 'WHERE'} origin = 'revidim'` : '';
    add(t, (await db.query(`SELECT * FROM ${t} ${where()} ${extra} ORDER BY id`, params)).rows);
  }
  for (const b of out.values()) b.notes.forEach((n) => delete (n as Row).origin);
  return out;
}

/** Rows that belong to no (existing) customer: the agency's general contacts, notes, faxes/e-mails, scans. */
export const ORPHAN_TABLES = ['documents', 'claims', 'notes', 'communications', 'contacts', 'activity_log'] as const;
export type Orphans = { [K in typeof ORPHAN_TABLES[number]]: Row[] };
const ORPHAN_WHERE = `(lak_num IS NULL OR NOT EXISTS (SELECT 1 FROM customers c WHERE c.lak_num = t.lak_num))`;
export async function buildOrphans(db: Queryable): Promise<Orphans> {
  const out = {} as Orphans;
  for (const t of ORPHAN_TABLES) {
    const extra = t === 'notes' ? `AND origin = 'revidim'` : t === 'documents' ? `AND origin = 'revidim'` : '';
    const rows = (await db.query(`SELECT * FROM ${t} t WHERE ${ORPHAN_WHERE} ${extra}`)).rows;
    for (const r of rows) {
      if (t === 'documents') { r.doc_ref = docRef(r); if (r.link_source === 'ocr') { r.policy_key = null; r.link_source = null; } }
      strip(t, r);
      if (t === 'notes') delete r.origin;
    }
    out[t] = rows;
  }
  return out;
}
export const orphansHash = (o: Orphans) => bundleHash(o as unknown as Bundle);
export const encryptOrphans = (o: Orphans) =>
  Object.fromEntries(ORPHAN_TABLES.map((t) => [t, o[t].map((r) => encRow(t, r))])) as Orphans;

// ---------- fingerprints ----------
function canonical(v: unknown): string {
  if (v === null || v === undefined) return 'null';
  if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
  if (v instanceof Date) return JSON.stringify(v.toISOString());
  if (typeof v === 'object') return '{' + Object.keys(v as object).sort().map((k) => JSON.stringify(k) + ':' + canonical((v as Row)[k])).join(',') + '}';
  return JSON.stringify(typeof v === 'number' ? v : String(v));
}
function hmac(s: string) {
  const key = Buffer.from(process.env.DATA_KEY ?? '', 'base64');
  return createHmac('sha256', key).update('revidim/bundle/v1\n').update(s).digest('base64url').slice(0, 32);
}
/** Order-independent: every child table's rows are sorted by their own canonical form, so collation/insert order never matters. */
export const bundleHash = (b: Bundle) => {
  const o: Row = {};
  for (const [k, v] of Object.entries(b)) o[k] = Array.isArray(v) ? v.map(canonical).sort() : v;
  return hmac(canonical(o));
};

// ---------- encryption for transport / storage ----------
function encRow(t: string, r: Row): Row {
  const [cols, jcols] = ENC[t] ?? [[], []];
  const o: Row = { ...r };
  for (const c of cols) if (c in o) o[c] = encrypt(o[c]);
  for (const c of jcols) if (c in o) o[c] = encryptJson(o[c]);
  return o;
}

/** Bundle with personal fields encrypted, plus the search fingerprints for this customer. */
export function encryptBundle(b: Bundle) {
  const c = b.customer as any;
  const tokens = new Set(indexTokens([c.full_name, c.first_name, c.last_name, c.mail_name],
    [c.id_number, c.phone_home, c.phone_home2, c.phone_work, c.phone_work2, c.phone_mobile, c.phone_mobile2, c.phone_mobile3, c.fax], c.email));
  for (const p of b.policies as any[]) for (const t of indexTokens([p.insured_name], [p.insured_id_number, p.car_number])) tokens.add(t);
  for (const k of b.contacts as any[]) for (const t of indexTokens([k.name], [k.phone_home, k.phone_work, k.phone_mobile, k.phone_mobile2], k.email)) tokens.add(t);
  const out: any = { lak_num: b.lak_num, customer: encRow('customers', b.customer), search_tokens: [...tokens] };
  for (const t of CHILD_TABLES) out[t] = b[t].map((r) => encRow(t, r));
  return out as { lak_num: number; customer: Row; search_tokens: string[] } & { [K in ChildTable]: Row[] };
}
export type EncryptedBundle = ReturnType<typeof encryptBundle>;

export async function lookupTables(db: Queryable) {
  const out: Record<string, { hash: string; rows: Row[] }> = {};
  for (const t of LOOKUP_TABLES) {
    const rows = (await db.query(`SELECT * FROM ${t}`)).rows.map((r) => [canonical(r), r] as const)
      .sort((x, y) => (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0)).map((x) => x[1]);
    out[t] = { hash: hmac(canonical(rows)), rows };
  }
  return out;
}
