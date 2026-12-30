// OCR scanned documents that have no policy link yet, then link them to the customer's policies.
//
//   npm run ocr                                  active customers
//   npm run ocr -- --status active,needs_check   more statuses
//   npm run ocr -- --limit 200 --concurrency 8
//
// Runs locally (Tesseract, Hebrew + English); nothing leaves the machine. Results are stored in document_ocr,
// keyed by file path, so they survive re-imports and a scan is only processed once (again if its size changes).
// A document is linked only when the scan contains exactly one of *that customer's* policy numbers.
import { config } from 'dotenv';
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { cpus, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import pg from 'pg';
import sharp from 'sharp';
config({ path: '.env.local' });

const run = promisify(execFile);
const arg = (k: string, d?: string) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const statuses = (arg('status', 'active') as string).split(',');
const limit = Number(arg('limit', '0'));
const concurrency = Number(arg('concurrency', String(Math.max(2, cpus().length - 2))));
const validate = Number(arg('validate', '0')); // OCR N already-linked scans to measure accuracy
const MAX_PAGES = Number(arg('pages', '4'));
const ROOT = process.env.REVIDIM_ROOT!;
const TESSDATA = resolve('.tessdata');

const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
const { rows: docs } = await db.query(`
  SELECT DISTINCT ON (d.file_path) d.file_path, d.file_size FROM documents d JOIN customers c ON c.lak_num = d.lak_num
   WHERE NOT d.is_deleted AND NOT c.is_deleted AND d.file_path ~* '\\.tiff?$'
     AND ${validate ? "d.link_source = 'revidim'" : 'd.policy_key IS NULL'}
     AND c.status = ANY($1)
     AND EXISTS (SELECT 1 FROM policies p WHERE p.lak_num = d.lak_num UNION ALL SELECT 1 FROM life_policies l WHERE l.lak_num = d.lak_num)
     AND NOT EXISTS (SELECT 1 FROM document_ocr o WHERE o.file_path = d.file_path AND o.file_size IS NOT DISTINCT FROM d.file_size AND o.numbers IS NOT NULL)
   ORDER BY d.file_path ${validate ? 'DESC' : ''} ${limit || validate ? `LIMIT ${validate || limit}` : ''}`, [statuses]);
console.log(`${docs.length} scans to OCR (statuses: ${statuses.join(',')}, ${concurrency} workers)`);

async function ocr(path: string): Promise<{ pages: number; text: string; numbers: string[]; compact: string }> {
  const dir = mkdtempSync(join(tmpdir(), 'revidim-ocr-'));
  try {
    const meta = await sharp(path, { failOn: 'none' }).metadata();
    const pages = meta.pages ?? 1;
    let text = '';
    for (let i = 0; i < Math.min(pages, MAX_PAGES); i++) {
      const img = sharp(path, { page: i, failOn: 'none' });
      const m = await img.metadata();
      let h = m.height!;
      if (m.width === 1728 && h < 1400) h *= 2; // low-res fax: non-square pixels
      const scale = m.width! < 2400 ? 1.5 : 1;
      const png = join(dir, `p${i}.png`);
      await img.resize(Math.round(m.width! * scale), Math.round(h * scale), { fit: 'fill' }).greyscale().normalise().png().toFile(png);
      const { stdout } = await run('tesseract', [png, 'stdout', '-l', 'heb+eng', '--tessdata-dir', TESSDATA],
        { env: { ...process.env, OMP_THREAD_LIMIT: '1' }, maxBuffer: 20 * 1024 * 1024 });
      text += stdout + '\n';
    }
    // whole numbers: digit groups separated by a single space / dash / slash are joined (e.g. "1087 172 476")
    const runs = text.match(/\d+(?:[ \-/]\d+)*/g) ?? [];
    const numbers = [...new Set([...runs, ...runs.flatMap((r) => r.split(/[ \-/]/))]
      .map((x) => x.replace(/\D/g, '').replace(/^0+/, '')).filter((x) => x.length >= 6))];
    return { pages, text, numbers, compact: text.replace(/[\s\-/]+/g, '') };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

let done = 0, failed = 0;
const t0 = Date.now();
let next = 0;
async function worker() {
  while (next < docs.length) {
    const d = docs[next++];
    try {
      const r = await ocr(join(ROOT, d.file_path));
      await db.query(`INSERT INTO document_ocr (file_path, file_size, pages, compact, numbers, text) VALUES ($1, $2, $3, $4, $5, $6)
        ON CONFLICT (file_path) DO UPDATE SET file_size = $2, pages = $3, compact = $4, numbers = $5, text = $6, ran_at = now()`,
        [d.file_path, d.file_size, r.pages, r.compact, r.numbers, r.text]);
    } catch (e) {
      failed++;
      if (failed <= 5) console.warn(`  ! ${d.file_path}: ${String(e).slice(0, 120)}`);
    }
    if (++done % 100 === 0 || done === docs.length) {
      const rate = done / ((Date.now() - t0) / 1000);
      console.log(`  ${done}/${docs.length}  (${rate.toFixed(1)}/s, ~${Math.round((docs.length - done) / rate / 60)} min left)`);
    }
  }
}
await Promise.all(Array.from({ length: concurrency }, worker));

if (validate) {
  // what would OCR alone have linked, compared with Revidim's own link?
  const { rows: [v] } = await db.query(`
    WITH pol AS (SELECT lak_num, policy_key, ltrim(regexp_replace(policy_number,'\\D','','g'),'0') n FROM policies WHERE status<>'deleted'
                 UNION ALL SELECT lak_num, policy_key, ltrim(regexp_replace(policy_number,'\\D','','g'),'0') FROM life_policies),
    x AS (SELECT d.id, d.policy_key truth, array_agg(DISTINCT p.policy_key) FILTER (WHERE length(p.n)>=6 AND p.n = ANY(o.numbers)) found
            FROM documents d JOIN document_ocr o ON o.file_path=d.file_path JOIN pol p ON p.lak_num=d.lak_num
           WHERE d.link_source='revidim' AND d.file_path = ANY($1) GROUP BY d.id, d.policy_key)
    SELECT count(*)::int total,
      count(*) FILTER (WHERE cardinality(found)=1 AND found[1]=truth)::int correct,
      count(*) FILTER (WHERE cardinality(found)=1 AND found[1]<>truth)::int wrong,
      count(*) FILTER (WHERE cardinality(found)>1)::int ambiguous,
      count(*) FILTER (WHERE found IS NULL)::int not_found FROM x`, [docs.map((d) => d.file_path)]);
  console.log('validation (OCR vs Revidim link):', v);
}
await db.query('SELECT link_documents()');
const { rows } = await db.query(`SELECT link_source, count(*)::int n FROM documents WHERE NOT is_deleted GROUP BY 1 ORDER BY 2 DESC`);
console.log(`done in ${Math.round((Date.now() - t0) / 1000)}s, ${failed} failed. Links:`, Object.fromEntries(rows.map((r) => [r.link_source ?? 'none', r.n])));
await db.end();
