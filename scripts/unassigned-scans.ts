// Scans in the Revidim folder (rtpic) that no Revidim document record points to.
//
//   npm run scans                 find → OCR → suggest customers → upload encrypted → send the list to the cloud
//   npm run scans -- --no-cloud   local only (find / OCR / suggestions / upload)
//
// On the site they appear under לבדיקה → "סריקות ללא שיוך", where the agency assigns each one to a customer (an OCR
// suggestion, or by search) or deletes it. OCR text never leaves this Mac; the cloud gets only the suggested customers.
// A scan that Revidim itself later points to is closed automatically ("filed_in_revidim").
import { config } from 'dotenv'; config({ path: '.env.local' });
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { cpus } from 'node:os';
import { join, relative, sep } from 'node:path';
import pg from 'pg';
const { usePgTextTypes } = await import('./lib/dbtypes.ts'); usePgTextTypes();
const { ocrScan } = await import('./lib/ocr.ts');
const { token, encrypt } = await import('../src/lib/crypto.ts');
const { putEncrypted, storageConfigured } = await import('../src/lib/filestore.ts');

const ROOT = process.env.REVIDIM_ROOT!;
const noCloud = process.argv.includes('--no-cloud');
const concurrency = Math.max(2, cpus().length - 2);
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
const t0 = Date.now();
const log = (s: string) => console.log(`[${Math.round((Date.now() - t0) / 1000)}s] ${s}`);
const pool = async <T>(items: T[], fn: (x: T) => Promise<void>, label: string) => {
  let next = 0, done = 0;
  await Promise.all(Array.from({ length: concurrency }, async () => {
    while (next < items.length) {
      const x = items[next++];
      try { await fn(x); } catch (e) { console.warn(`  ! ${String(e).slice(0, 120)}`); }
      if (++done % 250 === 0) log(`  ${label} ${done}/${items.length}`);
    }
  }));
};

// 1. find
const referenced = new Set((await db.query(`SELECT DISTINCT file_path FROM documents WHERE file_path IS NOT NULL`)).rows.map((r) => r.file_path));
const found: { path: string; size: number; date: string }[] = [];
const walk = (d: string) => {
  for (const e of readdirSync(d, { withFileTypes: true })) {
    const p = join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.tiff?$/i.test(e.name)) {
      const rel = relative(ROOT, p).split(sep).join('/');
      if (referenced.has(rel)) continue;
      const st = statSync(p);
      const fax = /inFax\/(\d{4})\/(\d{2})\//.exec(rel); // fax folders carry the date
      found.push({ path: rel, size: st.size, date: fax ? `${fax[1]}-${fax[2]}-01` : st.mtime.toISOString().slice(0, 10) });
    }
  }
};
walk(join(ROOT, 'rtpic'));
log(`${found.length} scans without a Revidim record`);

// 2. OCR (stored in document_ocr like the other scans; only new / changed files)
const haveOcr = new Map((await db.query(`SELECT file_path, file_size FROM document_ocr WHERE numbers IS NOT NULL`)).rows.map((r) => [r.file_path, String(r.file_size)]));
const toOcr = found.filter((f) => haveOcr.get(f.path) !== String(f.size));
log(`OCR: ${toOcr.length} to read (${concurrency} at a time)`);
await pool(toOcr, async (f) => {
  const r = await ocrScan(join(ROOT, f.path), 3);
  await db.query(`INSERT INTO document_ocr (file_path, file_size, pages, compact, numbers, text) VALUES ($1,$2,$3,$4,$5,$6)
    ON CONFLICT (file_path) DO UPDATE SET file_size = $2, pages = $3, compact = $4, numbers = $5, text = $6, ran_at = now()`,
    [f.path, f.size, r.pages, r.compact, r.numbers, r.text]);
}, 'OCR');

// 3. suggestions: numbers in the scan that identify exactly one (or very few) customers
type Hit = { lak: number; kind: 'id' | 'policy' | 'car' | 'phone'; value: string; policy_key?: string };
const keys = new Map<string, Hit[]>();
const addKey = (raw: string | null, h: Omit<Hit, 'value'>, min: number) => {
  const k = (raw ?? '').replace(/\D/g, '').replace(/^0+/, '');
  if (k.length < min) return;
  const list = keys.get(k) ?? []; list.push({ ...h, value: raw!.trim() } as Hit); keys.set(k, list);
};
for (const c of (await db.query(`SELECT lak_num, id_number, phone_home, phone_home2, phone_work, phone_work2, phone_mobile, phone_mobile2, phone_mobile3 FROM customers`)).rows) {
  addKey(c.id_number, { lak: c.lak_num, kind: 'id' }, 7);
  for (const ph of [c.phone_home, c.phone_home2, c.phone_work, c.phone_work2, c.phone_mobile, c.phone_mobile2, c.phone_mobile3]) addKey(ph, { lak: c.lak_num, kind: 'phone' }, 8);
}
for (const p of (await db.query(`SELECT lak_num, policy_key, policy_number, car_number, insured_id_number FROM policies WHERE status <> 'deleted'
    UNION ALL SELECT lak_num, policy_key, policy_number, NULL, NULL FROM life_policies`)).rows) {
  addKey(p.policy_number, { lak: p.lak_num, kind: 'policy', policy_key: p.policy_key }, 6);
  addKey(p.car_number, { lak: p.lak_num, kind: 'car', policy_key: p.policy_key }, 7);
  addKey(p.insured_id_number, { lak: p.lak_num, kind: 'id' }, 7);
}
const ocrRows = new Map((await db.query(`SELECT file_path, pages, numbers FROM document_ocr WHERE file_path = ANY($1)`, [found.map((f) => f.path)])).rows
  .map((r) => [r.file_path, r]));
// numbers seen in very many scans are letterheads (agency / company fax numbers), not the customer
const seen = new Map<string, number>();
for (const r of ocrRows.values()) for (const n of new Set<string>(r.numbers ?? [])) seen.set(n, (seen.get(n) ?? 0) + 1);
const WEIGHT = { id: 5, policy: 4, car: 3, phone: 2 } as const;
const suggestionsFor = (numbers: string[]) => {
  const per = new Map<number, { score: number; reasons: Map<string, Omit<Hit, 'lak'>> }>();
  for (const n of new Set(numbers)) {
    const hits = keys.get(n);
    if (!hits || (seen.get(n) ?? 0) > 25) continue;
    const laks = new Set(hits.map((h) => h.lak));
    if (laks.size > 3) continue; // shared number (company / agency), says nothing about the customer
    for (const h of hits) {
      const s = per.get(h.lak) ?? { score: 0, reasons: new Map() };
      const rk = h.kind + ':' + n;
      if (!s.reasons.has(rk)) { s.reasons.set(rk, { kind: h.kind, value: h.value, policy_key: h.policy_key }); s.score += WEIGHT[h.kind] / laks.size; }
      per.set(h.lak, s);
    }
  }
  return [...per.entries()].map(([lak_num, s]) => ({ lak_num, score: Math.round(s.score * 10) / 10, reasons: [...s.reasons.values()] }))
    .sort((a, b) => b.score - a.score).slice(0, 3);
};

// 4. upload (encrypted), recorded in document_uploads like the other scans
const uploaded = new Map((await db.query(`SELECT file_path, file_size FROM document_uploads`)).rows.map((r) => [r.file_path, String(r.file_size)]));
const toUpload = storageConfigured() ? found.filter((f) => uploaded.get(f.path) !== String(f.size)) : [];
log(`upload: ${toUpload.length} to send`);
await pool(toUpload, async (f) => {
  const key = await putEncrypted(f.path, readFileSync(join(ROOT, f.path)));
  await db.query(`INSERT INTO document_uploads (file_path, file_size, object_key) VALUES ($1,$2,$3)
    ON CONFLICT (file_path) DO UPDATE SET file_size = $2, object_key = $3, uploaded_at = now()`, [f.path, f.size, key]);
  uploaded.set(f.path, String(f.size));
}, 'upload');

// 5. local table (plain) and the cloud (encrypted); resolution fields are never overwritten
const rows = found.map((f) => {
  const o = ocrRows.get(f.path);
  return { scan_ref: token('scan', f.path), file_path: f.path, file_size: f.size, file_date: f.date, pages: o?.pages ?? null,
    in_storage: uploaded.get(f.path) === String(f.size), suggestions: JSON.stringify(suggestionsFor(o?.numbers ?? [])) };
});
const withSuggestion = rows.filter((r) => r.suggestions !== '[]').length;
log(`suggestions: ${withSuggestion} of ${rows.length} scans have a likely customer`);

async function upsert(target: pg.Client, enc: boolean) {
  const e = (v: string) => (enc ? encrypt(v)! : v);
  for (let i = 0; i < rows.length; i += 500) {
    const part = rows.slice(i, i + 500);
    const params: unknown[] = [];
    const values = part.map((r) => '(' + [r.scan_ref, e(r.file_path), r.file_size, r.file_date, r.pages, r.in_storage, r.suggestions === "[]" ? null : e(r.suggestions)]
      .map((v) => { params.push(v); return '$' + params.length; }).join(',') + ')').join(',');
    await target.query(`INSERT INTO unassigned_scans (scan_ref, file_path, file_size, file_date, pages, in_storage, suggestions) VALUES ${values}
      ON CONFLICT (scan_ref) DO UPDATE SET file_size = EXCLUDED.file_size, file_date = EXCLUDED.file_date, pages = EXCLUDED.pages,
        in_storage = EXCLUDED.in_storage, suggestions = EXCLUDED.suggestions`, params);
  }
  // scans Revidim now points to: closed automatically
  await target.query(`UPDATE unassigned_scans SET status = 'filed_in_revidim', resolved_at = now(), resolved_by = 'revidim'
    WHERE status = 'open' AND NOT (scan_ref = ANY($1))`, [rows.map((r) => r.scan_ref)]);
}
await db.query(readFileSync('db/schema.sql', 'utf8').match(/CREATE TABLE IF NOT EXISTS unassigned_scans[\s\S]*?unassigned_scans_status_idx[^;]*;/)![0]);
await upsert(db, false);
if (!noCloud) {
  const target = process.env.CLOUD_DATABASE_URL ?? process.env.NEON_DATABASE_URL_UNPOOLED!;
  const local = /@(127\.0\.0\.1|localhost)[:/]/.test(target);
  const cloud = new pg.Client({ connectionString: target, ssl: local ? false : { rejectUnauthorized: true } });
  await cloud.connect();
  await cloud.query(readFileSync('db/schema.sql', 'utf8').match(/CREATE TABLE IF NOT EXISTS unassigned_scans[\s\S]*?unassigned_scans_status_idx[^;]*;/)![0]);
  await upsert(cloud, true);
  await cloud.end();
  log('sent to the cloud');
}
await db.end();
log('done');
