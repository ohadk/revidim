// Field-level encryption for the hosted copy of the data.
//
// Personal fields are encrypted with AES-256-GCM *before* they are written to the cloud database, so the
// database (and its backups) only ever hold ciphertext. The key lives in the DATA_KEY env var (Vercel encrypted
// env / local .env.local), never in the database.
//
//   enc:v1:<base64(iv | ciphertext | tag)>   an encrypted string (dates are stored as their 'YYYY-MM-DD' string)
//   enc:j1:<base64(...)>                     an encrypted JSON value (jsonb columns)
//
// Search works through "blind index" tokens: HMAC-SHA256 of normalized words/numbers with a separate derived key,
// stored in search_index(lak_num, token). Equal inputs give equal tokens, so the DB can match without seeing values.
import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from 'node:crypto';

const PREFIX = 'enc:v1:';
const JPREFIX = 'enc:j1:';

let keys: { enc: Buffer; mac: Buffer } | null | undefined;
function getKeys() {
  if (keys !== undefined) return keys;
  const raw = process.env.DATA_KEY;
  if (!raw) return (keys = null);
  const master = Buffer.from(raw, 'base64');
  if (master.length !== 32) throw new Error('DATA_KEY must be 32 bytes, base64-encoded');
  const derive = (info: string) => Buffer.from(hkdfSync('sha256', master, Buffer.alloc(0), info, 32));
  return (keys = { enc: derive('revidim/enc/v1'), mac: derive('revidim/search/v1') });
}

/** True when the app talks to an encrypted database (the hosted copy). */
export const encryptedDb = () => process.env.ENCRYPTED_DB === '1';

function seal(prefix: string, plain: string): string {
  const k = getKeys();
  if (!k) throw new Error('DATA_KEY is not set');
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', k.enc, iv);
  const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return prefix + Buffer.concat([iv, ct, c.getAuthTag()]).toString('base64');
}

function open(b64: string): string {
  const k = getKeys();
  if (!k) throw new Error('DATA_KEY is not set');
  const buf = Buffer.from(b64, 'base64');
  const d = createDecipheriv('aes-256-gcm', k.enc, buf.subarray(0, 12));
  d.setAuthTag(buf.subarray(buf.length - 16));
  return Buffer.concat([d.update(buf.subarray(12, buf.length - 16)), d.final()]).toString('utf8');
}

/** Encrypt a scalar (string / number / date string). null/empty stays null. */
export function encrypt(v: unknown): string | null {
  if (v == null || v === '') return null;
  return seal(PREFIX, String(v));
}

/** Encrypt a JSON value (for jsonb columns). */
export function encryptJson(v: unknown): string | null {
  if (v == null) return null;
  return seal(JPREFIX, JSON.stringify(v));
}

/** Decrypt every enc:* string inside a value (rows, nested json_agg objects, arrays). Plain values pass through. */
export function decryptDeep<T>(v: T): T {
  if (typeof v === 'string') {
    if (v.startsWith(PREFIX)) return open(v.slice(PREFIX.length)) as T;
    if (v.startsWith(JPREFIX)) return JSON.parse(open(v.slice(JPREFIX.length)));
    return v;
  }
  if (Array.isArray(v)) return v.map(decryptDeep) as T;
  if (v && typeof v === 'object' && !(v instanceof Date) && !Buffer.isBuffer(v)) {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) out[k] = decryptDeep(x);
    return out as T;
  }
  return v;
}

// ---------- blind index ----------
/** Normalize a word for matching: lowercase, drop quotes/punctuation (Hebrew geresh, gershayim, dots). */
export function normWord(s: string): string {
  return s.toLowerCase().replace(/["'`׳״.,()\-_/\\]/g, '').trim();
}
export function normDigits(s: string): string {
  return s.replace(/\D/g, '').replace(/^0+/, '');
}

export function token(kind: string, value: string): string {
  const k = getKeys();
  if (!k) throw new Error('DATA_KEY is not set');
  return createHmac('sha256', k.mac).update(kind + ':' + value).digest('base64url').slice(0, 22);
}

/** Tokens a search string should match: each word (name prefixes ≥2 chars are indexed) and the digits. */
export function queryTokens(q: string): { words: string[]; digits: string | null } {
  const words = q.split(/\s+/).map(normWord).filter((w) => w.length >= 2 && !/^\d+$/.test(w)).map((w) => token('w', w));
  const d = normDigits(q);
  return { words, digits: d.length >= 3 ? token('d', d) : null };
}

/** Build the index tokens for a set of name-like texts and number-like values. */
export function indexTokens(names: (string | null | undefined)[], numbers: (string | null | undefined)[], email?: string | null): string[] {
  const out = new Set<string>();
  for (const n of names) {
    if (!n) continue;
    for (const w of n.split(/\s+/).map(normWord)) {
      if (w.length < 2 || /^\d+$/.test(w)) continue;
      for (let i = 2; i <= Math.min(w.length, 20); i++) out.add(token('w', w.slice(0, i))); // prefixes → typeahead
    }
  }
  for (const n of numbers) {
    const d = n ? normDigits(n) : '';
    if (d.length >= 3) out.add(token('d', d));
  }
  if (email) {
    const e = email.trim().toLowerCase();
    if (e) { out.add(token('w', normWord(e))); const local = e.split('@')[0]; if (local) out.add(token('w', normWord(local))); }
  }
  return [...out];
}

/** Stable id of a Revidim document record across syncs (database ids change on every import). */
export const docRef = (d: { lak_num?: unknown; rt_num?: unknown; file_key?: unknown; doc_date?: unknown }) =>
  token('doc', `${d.lak_num}|${d.rt_num ?? ''}|${d.file_key ?? ''}|${d.doc_date ?? ''}`);
