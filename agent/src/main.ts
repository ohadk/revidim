// Revidim sync agent (agency PC). Runs as a Windows scheduled task at startup (SYSTEM), see agent/installer.nsi.
//
//   start → (setup page if not configured) → fetch state from the cloud → import if Revidim changed → push diffs
//         → upload new scans → wait 5 minutes → repeat
//
// The local database (PGlite, in <data dir>/db) is derived from the Revidim files only: it is rebuilt freely.
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import { TEXT_TYPES } from '../../scripts/lib/dbtypes.ts';
import { applySecrets, dataDir, loadConfig, unprotectSecrets } from './config.ts';
import { cycle, log, status, VERSION } from './sync.ts';
import { startServer, PORT } from './server.ts';

const here = dirname(fileURLToPath(import.meta.url));
const schemaPath = [join(here, 'schema.sql'), join(here, '..', '..', 'db', 'schema.sql')].find(existsSync)!;

let wake: (() => void) | null = null;
let configuredSignal: (() => void) | null = null;
startServer({ syncNow: () => wake?.(), configured: () => configuredSignal?.() });
console.log(`Revidim sync ${VERSION} — http://127.0.0.1:${PORT}  (data: ${dataDir})`);

let cfg = loadConfig();
if (!cfg) {
  status.state = 'not_configured';
  log('ממתין להגדרה בדף http://127.0.0.1:' + PORT);
  await new Promise<void>((res) => { configuredSignal = res; });
  cfg = loadConfig()!;
  log('ההגדרה נשמרה');
}
applySecrets(unprotectSecrets(cfg.secrets));

// local DB: rebuilt when the agent version changes (it only holds data read from Revidim)
const dbDir = join(dataDir, 'db');
const verFile = join(dataDir, 'db-version');
if (existsSync(dbDir) && (!existsSync(verFile) || readFileSync(verFile, 'utf8') !== VERSION)) {
  rmSync(dbDir, { recursive: true, force: true });
  rmSync(join(dataDir, 'state.json'), { force: true });
}
const db = await PGlite.create({ dataDir: dbDir, extensions: { pg_trgm }, parsers: TEXT_TYPES });
await db.exec(readFileSync(schemaPath, 'utf8'));
writeFileSync(verFile, VERSION);

const intervalMs = Math.max(1, cfg.intervalMin || 5) * 60_000;
for (;;) {
  try {
    await cycle(db, cfg);
  } catch (e: any) {
    status.state = 'error';
    status.lastError = String(e?.message ?? e).slice(0, 400);
    log('שגיאה: ' + status.lastError);
  }
  // after an error, try again sooner (1 minute)
  const wait = status.state === 'error' ? 60_000 : intervalMs;
  status.nextAt = new Date(Date.now() + wait).toISOString();
  await new Promise<void>((res) => { const t = setTimeout(res, wait); wake = () => { clearTimeout(t); res(); }; });
  wake = null;
}
