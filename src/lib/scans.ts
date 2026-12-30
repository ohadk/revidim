// Scans in the Revidim folder that no Revidim record points to (filled by `npm run scans` on the Mac).
// The agency assigns each to a customer (→ a document on the site + a card to file it in Revidim) or deletes it.
import { q } from './db';
import { encrypt, encryptedDb } from './crypto';
import { createTask } from './tasks';

export type Suggestion = { lak_num: number; score: number; reasons: { kind: 'id' | 'policy' | 'car' | 'phone'; value: string; policy_key?: string }[];
  full_name?: string | null; id_number?: string | null; status?: string | null };
export type Scan = { id: number; file_path: string; file_size: number | null; file_date: string | null; pages: number | null; in_storage: boolean;
  suggestions: Suggestion[]; status: string; note: string | null; assigned_lak: number | null; document_id: number | null;
  resolved_by: string | null; resolved_at: string | null; assigned_name?: string | null };
export type ScanView = 'suggested' | 'unsuggested' | 'done';

const parse = (v: unknown) => { try { return (typeof v === 'string' ? JSON.parse(v) : v ?? []) as Suggestion[]; } catch { return []; } };

export async function scanCounts() {
  const [r] = await q<{ open: number; suggested: number; done: number }>(`SELECT count(*) FILTER (WHERE status = 'open')::int open,
      count(*) FILTER (WHERE status = 'open' AND suggestions IS NOT NULL AND suggestions <> '[]')::int suggested,
      count(*) FILTER (WHERE status IN ('assigned', 'deleted'))::int done FROM unassigned_scans`).catch(() => [{ open: 0, suggested: 0, done: 0 }]);
  return r;
}

/** On the hosted DB suggestions are ciphertext, so "has a suggestion" is decided after decrypting (q does it). */
export async function listScans(view: ScanView, page = 1, pageSize = 60) {
  const where = view === 'done' ? `status IN ('assigned', 'deleted')` : `status = 'open'`; // prefixed with s. below
  const all = (await q<any>(`SELECT s.*, c.full_name AS assigned_name FROM unassigned_scans s LEFT JOIN customers c ON c.lak_num = s.assigned_lak
     WHERE s.${where} ORDER BY ${view === 'done' ? 's.resolved_at DESC' : 's.file_date DESC NULLS LAST, s.id DESC'}`)).map((r) => ({ ...r, suggestions: parse(r.suggestions) })) as Scan[];
  let rows = view === 'done' ? all : all.filter((s) => (view === 'suggested') === s.suggestions.length > 0);
  if (view === 'suggested') rows.sort((a, b) => (b.suggestions[0]?.score ?? 0) - (a.suggestions[0]?.score ?? 0));
  const total = rows.length;
  rows = rows.slice((page - 1) * pageSize, page * pageSize);
  // names of suggested customers
  const laks = [...new Set(rows.flatMap((s) => s.suggestions.map((g) => g.lak_num)))];
  if (laks.length) {
    const people = new Map((await q<any>(`SELECT lak_num, full_name, id_number, status FROM customers WHERE lak_num = ANY($1)`, [laks])).map((c) => [c.lak_num, c]));
    for (const s of rows) s.suggestions = s.suggestions.filter((g) => people.has(g.lak_num)).map((g) => ({ ...g, ...people.get(g.lak_num) }));
  }
  return { rows, total, page, pageSize };
}

export async function getScan(id: number) {
  const [s] = await q<any>(`SELECT * FROM unassigned_scans WHERE id = $1`, [id]);
  return s ? ({ ...s, suggestions: parse(s.suggestions) } as Scan & { scan_ref: string }) : null;
}

const e = (v: string | null) => (v && encryptedDb() ? encrypt(v) : v);

export async function assignScan(id: number, lak: number, by: string, description: string | null, policyKey: string | null) {
  const s = await getScan(id);
  if (!s || s.status !== 'open') throw new Error('הסריקה כבר טופלה');
  const [c] = await q(`SELECT lak_num FROM customers WHERE lak_num = $1`, [lak]);
  if (!c) throw new Error('לקוח לא קיים');
  const name = s.file_path.split('/').pop()!;
  const desc = description?.trim().slice(0, 300) || 'סריקה ששויכה באתר';
  const [d] = await q<{ id: number }>(`INSERT INTO documents (lak_num, file_key, description, doc_date, file_path, file_size, policy_key, link_source,
      in_storage, origin, doc_ref) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'cloud', $10) RETURNING id`,
    [lak, e(name), e(desc), s.file_date, e(s.file_path), s.file_size, policyKey, policyKey ? 'cloud' : null, s.in_storage, s.scan_ref]);
  await q(`UPDATE unassigned_scans SET status = 'assigned', assigned_lak = $2, document_id = $3, resolved_by = $4, resolved_at = now() WHERE id = $1`,
    [id, lak, d.id, by]);
  await createTask({ lak_num: lak, kind: 'document', created_by: by, document_id: d.id, policy_key: policyKey,
    payload: { file_name: name, description: desc, size: s.file_size, date: s.file_date, revidim_path: s.file_path, from_unassigned: true } });
  return d.id;
}

export async function deleteScan(id: number, by: string, note: string | null) {
  await q(`UPDATE unassigned_scans SET status = 'deleted', note = $3, resolved_by = $2, resolved_at = now() WHERE id = $1 AND status = 'open'`,
    [id, by, note && encryptedDb() ? encrypt(note) : note]);
}

/** Undo assign / delete: the document added on the site (and its open card) are removed. */
export async function reopenScan(id: number) {
  const s = await getScan(id);
  if (!s) return;
  if (s.document_id) {
    await q(`DELETE FROM agency_tasks WHERE document_id = $1 AND status = 'open'`, [s.document_id]);
    await q(`DELETE FROM documents WHERE id = $1 AND origin = 'cloud'`, [s.document_id]);
  }
  await q(`UPDATE unassigned_scans SET status = 'open', assigned_lak = NULL, document_id = NULL, note = NULL, resolved_by = NULL, resolved_at = NULL WHERE id = $1`, [id]);
}
