// One sync cycle, Revidim → cloud (never the other way):
//   1. fingerprint the Revidim database folder (name/size/time of every file); re-import into the local DB only if it changed
//   2. ask the cloud for its fingerprints (per customer, lookup tables, unassigned rows)
//   3. send only what differs — encrypted here, before it leaves the PC
//   4. upload scans that aren't in storage yet (encrypted here too), time-boxed so data stays fresh
// Changes made in the web app are NOT written to Revidim: they appear as cards ("עדכונים לרבידים") for the agency.
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PGlite } from '@electric-sql/pglite';
import { runImport } from '../../scripts/lib/importer.ts';
import { buildBundles, bundleHash, docRef, encryptBundle, lookupTables, buildOrphans, orphansHash, encryptOrphans } from '../../scripts/lib/bundles.ts';
import { putEncrypted } from '../../src/lib/filestore.ts';
import { dataDir, type Config } from './config.ts';

export const VERSION = '1.0.0';
const MAX_BODY = 3_000_000;          // Vercel accepts 4.5 MB per request
const UPLOAD_BUDGET_MS = Number(process.env.REVIDIM_SYNC_UPLOAD_SECONDS ?? 180) * 1000; // per cycle, so a large backlog never delays data sync for long
const UPLOAD_CONCURRENCY = 4;

export type Status = {
  version: string; state: 'starting' | 'idle' | 'syncing' | 'error' | 'not_configured';
  step: string; startedAt: string; lastCycleAt: string | null; lastOkAt: string | null; nextAt: string | null;
  lastError: string | null; lastImportAt: string | null;
  customers: number; lastChanged: number; totalPushed: number;
  files: { total: number; inCloud: number; pending: number; uploadedThisRun: number; failed: number };
  cloud: { openTasks: number | null; reachable: boolean };
  log: string[];
};
export const status: Status = {
  version: VERSION, state: 'starting', step: '', startedAt: new Date().toISOString(), lastCycleAt: null, lastOkAt: null, nextAt: null,
  lastError: null, lastImportAt: null, customers: 0, lastChanged: 0, totalPushed: 0,
  files: { total: 0, inCloud: 0, pending: 0, uploadedThisRun: 0, failed: 0 }, cloud: { openTasks: null, reachable: false }, log: [],
};
export function log(msg: string) {
  const line = `${new Date().toLocaleString('he-IL')}  ${msg}`;
  status.log.unshift(line);
  status.log.length = Math.min(status.log.length, 200);
  console.log(line);
}

// ---------- persisted agent state (outside the DB) ----------
type Saved = { fingerprint?: string; importedAt?: string };
const savedPath = join(dataDir, 'state.json');
const loadSaved = (): Saved => (existsSync(savedPath) ? JSON.parse(readFileSync(savedPath, 'utf8')) : {});
const save = (s: Saved) => writeFileSync(savedPath, JSON.stringify(s, null, 2));

/** Fingerprint of the Revidim database folder: any edit in Revidim changes a file's size or time. */
export function folderFingerprint(root: string): string {
  const dir = join(root, 'rtwinba', 'db1');
  const h = createHash('sha256');
  for (const name of readdirSync(dir).sort()) {
    try { const s = statSync(join(dir, name)); if (s.isFile()) h.update(`${name}|${s.size}|${Math.floor(s.mtimeMs)}\n`); } catch { /* file being written */ }
  }
  return h.digest('hex');
}

// ---------- cloud API ----------
async function api<T>(cfg: Config, path: string, body?: unknown): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const r = await fetch(cfg.cloudUrl.replace(/\/$/, '') + path, {
        method: body ? 'POST' : 'GET',
        headers: { authorization: `Bearer ${process.env.AGENT_TOKEN}`, ...(body ? { 'content-type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(280_000),
      });
      if (r.status === 401) throw Object.assign(new Error('הענן דחה את מפתח הסנכרון (401)'), { fatal: true });
      if (!r.ok) throw new Error(`${path}: HTTP ${r.status} ${(await r.text()).slice(0, 200)}`);
      status.cloud.reachable = true;
      return (await r.json()) as T;
    } catch (e: any) {
      lastErr = e;
      if (e?.fatal) break;
      await new Promise((res) => setTimeout(res, 2000 * 2 ** attempt));
    }
  }
  status.cloud.reachable = false;
  throw lastErr;
}
type CloudState = { customers: Record<string, string>; lookups: Record<string, string>; open_tasks: number; stored_count: number };

// ---------- the cycle ----------
let storedLoaded = false;

export async function cycle(db: PGlite, cfg: Config) {
  const saved = loadSaved();
  status.state = 'syncing';
  status.lastCycleAt = new Date().toISOString();
  const heartbeat = () => ({ agent: cfg.agentName, version: VERSION, info: { customers: status.customers, files: status.files, lastImportAt: status.lastImportAt } });

  // 1. first the cloud: what it holds (after the PC was off, this is how we know what changed meanwhile)
  status.step = 'בודק מה יש בענן';
  const cloud = await api<CloudState>(cfg, '/api/agent/state');
  status.cloud.openTasks = cloud.open_tasks;
  if (!storedLoaded) await loadCloudStored(db, cfg);

  // 2. local import, only when Revidim's files changed
  const fp = folderFingerprint(cfg.revidimRoot);
  const empty = (await db.query<{ n: number }>(`SELECT count(*)::int n FROM customers`)).rows[0].n === 0;
  if (fp !== saved.fingerprint || empty) {
    status.step = 'קורא את נתוני רבידים';
    const t0 = Date.now();
    await runImport(db, cfg.revidimRoot, () => {});
    saved.fingerprint = fp; saved.importedAt = new Date().toISOString(); save(saved);
    log(`נקראו נתוני רבידים (${((Date.now() - t0) / 1000).toFixed(0)} שניות)`);
  }
  status.lastImportAt = saved.importedAt ?? null;

  // 3. data: lookups, customers, unassigned rows — only what differs from the cloud
  status.step = 'משווה טביעות אצבע';
  const lookups = await lookupTables(db);
  const changedLookups = Object.fromEntries(Object.entries(lookups).filter(([t, v]) => cloud.lookups[t] !== v.hash));
  const bundles = await buildBundles(db);
  status.customers = bundles.size;
  const changed = [...bundles.values()].map((b) => ({ b, hash: bundleHash(b) })).filter(({ b, hash }) => cloud.customers[b.lak_num] !== hash);
  const removed = Object.keys(cloud.customers).map(Number).filter((k) => !bundles.has(k));
  status.lastChanged = changed.length;
  if (changed.length || removed.length || Object.keys(changedLookups).length) {
    status.step = `שולח ${changed.length} לקוחות שהשתנו`;
    let batch: unknown[] = [], size = 0, sent = 0, first = true;
    const flush = async (final = false) => {
      if (!batch.length && !(final && (removed.length || first))) return;
      await api(cfg, '/api/agent/push', { ...heartbeat(), bundles: batch,
        ...(first ? { lookups: changedLookups } : {}), ...(final ? { removed } : {}) });
      sent += batch.length; status.totalPushed += batch.length; batch = []; size = 0; first = false;
      status.step = `שולח לקוחות ${sent}/${changed.length}`;
    };
    for (const { b, hash } of changed) {
      const e = { ...encryptBundle(b), hash };
      const n = JSON.stringify(e).length;
      if (size + n > MAX_BODY && batch.length) await flush();
      batch.push(e); size += n;
    }
    await flush(true);
    log(`נשלחו ${changed.length} לקוחות${removed.length ? `, ${removed.length} נמחקו` : ''}`);
  }
  const orphans = await buildOrphans(db);
  const oh = orphansHash(orphans);
  if (cloud.lookups.orphans !== oh || removed.length) {
    status.step = 'שולח רשומות כלליות (ללא לקוח)';
    const data = JSON.stringify({ orphans: { ...encryptOrphans(orphans), hash: oh } });
    const id = randomUUID(), parts = Math.ceil(data.length / MAX_BODY);
    for (let i = 0; i < parts; i++)
      await api(cfg, '/api/agent/push', { ...heartbeat(), stage: { id, index: i, total: parts, data: data.slice(i * MAX_BODY, (i + 1) * MAX_BODY) } });
    log('נשלחו רשומות כלליות (אנשי קשר, הערות ופקסים ללא לקוח)');
  }

  // 4. scans → encrypted file storage
  await uploadFiles(db, cfg, heartbeat);

  await api(cfg, '/api/agent/push', heartbeat());
  status.state = 'idle'; status.step = ''; status.lastError = null; status.lastOkAt = new Date().toISOString();
}

/** First cycle after start: which files are already in storage (by the scan's stable doc_ref). */
async function loadCloudStored(db: PGlite, cfg: Config) {
  status.step = 'טוען רשימת קבצים מהענן';
  await db.exec(`CREATE TABLE IF NOT EXISTS cloud_stored (doc_ref text PRIMARY KEY, file_size bigint)`);
  await db.exec(`DELETE FROM cloud_stored`);
  let n = 0;
  for (let after = ''; ;) {
    const page = await api<[string, number | null][]>(cfg, `/api/agent/stored?after=${encodeURIComponent(after)}`);
    if (page.length) {
      await db.query(`INSERT INTO cloud_stored (doc_ref, file_size) SELECT * FROM unnest($1::text[], $2::bigint[]) ON CONFLICT DO NOTHING`,
        [page.map((p) => p[0]), page.map((p) => p[1])]);
    }
    n += page.length;
    if (page.length < 20000) break;
    after = page[page.length - 1][0];
  }
  storedLoaded = true;
  log(`בענן ${n.toLocaleString('he-IL')} קבצים`);
}

async function uploadFiles(db: PGlite, cfg: Config, heartbeat: () => object) {
  status.step = 'בודק קבצים חדשים';
  const docs = (await db.query<any>(`SELECT DISTINCT ON (file_path) lak_num, rt_num, file_key, doc_date, file_path, file_size FROM documents
    WHERE NOT is_deleted AND file_path IS NOT NULL ORDER BY file_path, doc_date DESC NULLS LAST`)).rows;
  const inCloud = new Map((await db.query<any>(`SELECT doc_ref, file_size FROM cloud_stored`)).rows.map((r) => [r.doc_ref, r.file_size]));
  const pending = docs.map((d) => ({ ...d, doc_ref: docRef(d) }))
    .filter((d) => !inCloud.has(d.doc_ref) || String(inCloud.get(d.doc_ref)) !== String(d.file_size));
  status.files.total = docs.length; status.files.pending = pending.length; status.files.inCloud = docs.length - pending.length;
  if (!pending.length) return;

  const until = Date.now() + UPLOAD_BUDGET_MS;
  let next = 0;
  let stored: { doc_ref: string; file_size: number | null }[] = [];
  const report = async () => {
    if (!stored.length) return;
    const items = stored; stored = [];
    await api(cfg, '/api/agent/push', { ...heartbeat(), stored: items });
    await db.query(`INSERT INTO cloud_stored (doc_ref, file_size) SELECT * FROM unnest($1::text[], $2::bigint[])
      ON CONFLICT (doc_ref) DO UPDATE SET file_size = EXCLUDED.file_size`, [items.map((i) => i.doc_ref), items.map((i) => i.file_size)]);
  };
  const worker = async () => {
    while (next < pending.length && Date.now() < until) {
      const d = pending[next++];
      status.step = `מעלה קבצים מוצפנים (${status.files.pending.toLocaleString('he-IL')} נותרו)`;
      try {
        await putEncrypted(d.file_path, readFileSync(join(cfg.revidimRoot, ...d.file_path.split('/'))));
        stored.push({ doc_ref: d.doc_ref, file_size: d.file_size == null ? null : Number(d.file_size) });
        status.files.uploadedThisRun++; status.files.inCloud++; status.files.pending--;
        if (stored.length >= 200) await report();
      } catch (e) {
        status.files.failed++;
        if (status.files.failed <= 5) log(`העלאת קובץ נכשלה: ${String(e).slice(0, 120)}`);
      }
    }
  };
  await Promise.all(Array.from({ length: UPLOAD_CONCURRENCY }, worker));
  await report();
  if (status.files.pending) log(`הועלו קבצים; נותרו ${status.files.pending.toLocaleString('he-IL')} להמשך`);
}
