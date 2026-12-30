// Upload document files (scans / Word docs) to file storage, encrypted on this machine first.
//
//   npm run push:files                                 documents of active customers
//   npm run push:files -- --status active,needs_check  more statuses
//   npm run push:files -- --limit 50 --concurrency 6
//
// Each file is encrypted with its own key (see src/lib/filestore.ts) and stored under an opaque name.
// Progress is kept in document_uploads (survives re-imports); a file is uploaded again only if its size changed.
// Afterwards run `npm run push:cloud` so the hosted app knows which files are available.
import { config } from 'dotenv';
import { readFile } from 'node:fs/promises';
import { cpus } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
config({ path: '.env.local' });
const { putEncrypted, getDecrypted, storageConfigured } = await import('../src/lib/filestore.ts');

const arg = (k: string, d?: string) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const statuses = (arg('status', 'active') as string).split(',');
const limit = Number(arg('limit', '0'));
const concurrency = Number(arg('concurrency', String(Math.min(8, cpus().length))));
if (!storageConfigured()) throw new Error('S3_BUCKET / S3_ACCESS_KEY_ID / S3_SECRET_ACCESS_KEY missing in .env.local');
const ROOT = process.env.REVIDIM_ROOT!;

const db = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 4 });
const { rows: files } = await db.query(`
  SELECT DISTINCT ON (d.file_path) d.file_path, d.file_size FROM documents d JOIN customers c ON c.lak_num = d.lak_num
   WHERE NOT d.is_deleted AND NOT c.is_deleted AND d.file_path IS NOT NULL AND c.status = ANY($1)
     AND NOT EXISTS (SELECT 1 FROM document_uploads u WHERE u.file_path = d.file_path AND u.file_size IS NOT DISTINCT FROM d.file_size)
   ORDER BY d.file_path ${limit ? `LIMIT ${limit}` : ''}`, [statuses]);
const totalBytes = files.reduce((s, f) => s + Number(f.file_size ?? 0), 0);
console.log(`${files.length} files to upload (${(totalBytes / 1e9).toFixed(2)} GB), statuses: ${statuses.join(',')}, ${concurrency} at a time`);

let done = 0, bytes = 0, failed = 0, next = 0, verified = false;
const t0 = Date.now();
async function worker() {
  while (next < files.length) {
    const f = files[next++];
    try {
      const plain = await readFile(join(ROOT, f.file_path));
      const key = await putEncrypted(f.file_path, plain);
      if (!verified) { // round-trip the first file: download, decrypt, compare
        verified = true;
        const back = await getDecrypted(f.file_path);
        if (!back || !back.equals(plain)) throw new Error('round-trip check failed');
        console.log('  ✓ round-trip check passed (upload → download → decrypt → identical)');
      }
      await db.query(`INSERT INTO document_uploads (file_path, file_size, object_key) VALUES ($1, $2, $3)
        ON CONFLICT (file_path) DO UPDATE SET file_size = $2, object_key = $3, uploaded_at = now()`, [f.file_path, f.file_size, key]);
      bytes += plain.length;
    } catch (e) {
      failed++;
      if (failed <= 5) console.warn(`  ! ${f.file_path}: ${String(e).slice(0, 160)}`);
      if (String(e).includes('round-trip')) process.exit(1);
    }
    if (++done % 200 === 0 || done === files.length) {
      const s = (Date.now() - t0) / 1000;
      console.log(`  ${done}/${files.length}  ${(bytes / 1e6).toFixed(0)} MB  (${(bytes / 1e6 / s).toFixed(1)} MB/s, ~${Math.round((totalBytes - bytes) / (bytes / s) / 60)} min left)`);
    }
  }
}
await Promise.all(Array.from({ length: concurrency }, worker));

await db.query(`UPDATE documents d SET in_storage = true FROM document_uploads u
  WHERE u.file_path = d.file_path AND u.file_size IS NOT DISTINCT FROM d.file_size`);
const { rows: [s] } = await db.query(`SELECT count(*) FILTER (WHERE in_storage)::int uploaded, count(*)::int total FROM documents WHERE NOT is_deleted`);
console.log(`done in ${Math.round((Date.now() - t0) / 1000)}s, ${failed} failed. Documents in storage: ${s.uploaded} of ${s.total}`);
await db.end();
